"""Demandes de sortie et de correction du warehouse (lot 1b) : SEUL endroit qui change leur statut.

Sortie : brouillon → en attente → validée (ou rejetée) → en préparation → délivrée en partie ou en totalité → reçue.
Correction d'inventaire : brouillon → en attente → délivrée (appliquée dès la validation) ou rejetée.

- Le demandeur ne valide pas sa propre demande, sauf un Super Admin (`valide_la_sienne`, 25/12/2026).
- Celui qui remet les articles n'est ni le demandeur, ni celui qui a validé (`empechement`, 23/12/2026), sauf un Super Admin (25/12/2026).
- Celui qui valide change la quantité en plus ou en moins, dans la limite du disponible (Edgar, 25/12/2026) ; le changement est noté.
- Le stock ne bouge qu'à la délivrance, par warehouse.enregistrer().
- Disponible = stock − quantités validées pas encore remises : deux demandes ne se promettent pas le même article.
- Modifier une demande validée annule sa validation.
- Correction : on compte UN emplacement. À la validation on applique l'ÉCART constaté au comptage : ce qui est entré ou
  sorti entre le comptage et la validation n'est pas perdu.
Verrous toujours pris dans le même ordre : la demande, puis les articles par identifiant."""
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import F, Q, Sum
from django.utils import timezone

from .destinations import normaliser
from .droits_warehouse import comptes_ayant, droits_de, personnes_sortie, qui_peut, valide_la_sienne
from .models import ArticleStockGH, DemandeStockGH, EmplacementStockGH, EtapeDemandeStockGH, LigneDemandeStockGH, StockEmplacementGH
from .lots import dans_lot, inutilisables, repartir, trouver_lot
from .warehouse import MOTIFS_PAR_TYPE, MouvementRefuse, _nom, _quantite, corrige_depuis, emplacement_principal, enregistrer, texte, trouver_emplacement

RESERVENT = ("validee", "en_preparation", "partielle")


class PasLeDroit(MouvementRefuse):
    pass


def reserves(articles=None, sauf=None):
    """{article: quantité validée pas encore délivrée}."""
    qs = LigneDemandeStockGH.objects.filter(demande__statut__in=RESERVENT, demande__genre="sortie")
    if articles is not None:
        qs = qs.filter(article__in=articles)
    if sauf:
        qs = qs.exclude(demande=sauf)
    return {a: q for a, q in qs.order_by().values_list("article").annotate(q=Sum(F("validee") - F("delivree"))) if q}


def _etape(d, action, user, detail=""):
    EtapeDemandeStockGH.objects.create(demande=d, action=action, detail=detail[:300], par=user, par_nom=_nom(user))


def _prevenir(comptes, d, sujet, message):
    from evenements.models import SimpleNotification
    from .notifications import PREFIXE
    ids = [u.pk for u in comptes if u]

    def envoyer():
        for pk in ids:
            SimpleNotification.objects.create(user_id=pk, titre=f"{PREFIXE} · Warehouse · {sujet} {d.numero}"[:200], message=message, type_notif="demande")
    transaction.on_commit(envoyer, robust=True)


def _resume(d):
    l = [f"• {x.article.nom} : {texte(x.validee if x.validee is not None else x.quantite)} {x.article.unite}" for x in d.lignes.select_related("article")[:12]]
    return "\n".join([*([f"Pour : {d.destination}"] if d.destination else []), *l, *([d.justification] if d.justification else [])])


def empechement(d, user, personnes=None):
    """Pourquoi ce compte ne peut pas remettre CETTE demande, ou ''. Le contrôle de la remise est la seconde validation."""
    if user.pk in (d.demandeur_id, d.valide_par_id) and valide_la_sienne(user):
        return ""
    if d.demandeur_id == user.pk:
        return "Vous avez fait cette demande : une autre personne doit vous remettre les articles."
    if d.valide_par_id == user.pk and (personnes or personnes_sortie()) == 3:
        return "Vous avez validé cette demande : une autre personne doit remettre les articles."
    return ""


def peut_depasser(d, user, droits=None):
    """Remettre plus que validé = valider le supplément : réservé à qui pourrait valider CETTE demande (Edgar, 25/12/2026)."""
    return "valider" in (droits_de(user) if droits is None else droits) and (d.demandeur_id != user.pk or valide_la_sienne(user))


def peuvent_remettre(d):
    return comptes_ayant("delivrer", exclus={d.demandeur_id, *([d.valide_par_id] if personnes_sortie() == 3 else [])} - {None})


def attend(d):
    """Étape qui bloque la demande et qui peut la faire (25/12/2026 : « on dit validation, je ne vois rien »)."""
    if d.statut == "en_attente":
        return {"etape": "validation", **qui_peut("valider", {d.demandeur_id} - {None})}
    if d.genre == "sortie" and d.statut in RESERVENT:
        return {"etape": "remise", **qui_peut("delivrer", {d.demandeur_id, *([d.valide_par_id] if personnes_sortie() == 3 else [])} - {None})}
    return None


def actions_possibles(d, user, droits=None, personnes=None):
    droits = droits_de(user) if droits is None else droits
    sien, s, sortie = d.demandeur_id == user.pk, d.statut, d.genre == "sortie"
    rien_remis = s in ("brouillon", "en_attente", "validee", "en_preparation")
    out = []
    if sien and rien_remis and s != "en_preparation" and "demander" in droits:
        out += ["modifier", "soumettre"] if s == "brouillon" else ["modifier"]
    if s == "en_attente" and "valider" in droits and (not sien or valide_la_sienne(user)):
        out += ["valider", "rejeter"]
    if sortie and "delivrer" in droits:
        out += ["preparer"] if s == "validee" else []
        out += ["delivrer"] if s in RESERVENT and not empechement(d, user, personnes) else []
        out += ["solder"] if s == "partielle" else []
    if rien_remis and (sien or "valider" in droits):
        out.append("annuler")
    if sortie and sien and s == "delivree" and not d.recue_le:
        out.append("recevoir")
    return out


def _ouvrir(pk, user, action):
    d = DemandeStockGH.objects.select_for_update().get(pk=pk)
    if action not in actions_possibles(d, user):
        if action in ("valider", "rejeter") and d.demandeur_id == user.pk and d.statut == "en_attente":
            raise PasLeDroit("Vous ne pouvez pas valider votre propre demande : une autre personne doit le faire.")
        if action == "delivrer" and d.statut in RESERVENT and "delivrer" in droits_de(user) and empechement(d, user):
            raise PasLeDroit(empechement(d, user))
        if action in ("valider", "rejeter", "preparer", "delivrer", "solder") and not droits_de(user) & {"valider", "delivrer"}:
            raise PasLeDroit("Votre compte n'a pas cette fonction dans le warehouse.")
        raise MouvementRefuse(f"Action impossible : la demande {d.numero} est « {d.get_statut_display().lower()} ».")
    return d


def _ecrire_lignes(d, lignes):
    if not isinstance(lignes, list) or not lignes:
        raise MouvementRefuse("Ajoutez au moins un article.")
    if len(lignes) > 100:
        raise MouvementRefuse("100 articles au plus par demande.")
    vus, a_creer = set(), []
    for l in lignes:
        art = ArticleStockGH.objects.filter(pk=(l or {}).get("article") if isinstance(l, dict) else None, actif=True).first()
        if not art:
            raise MouvementRefuse("Article introuvable ou retiré du catalogue.")
        lot = trouver_lot(art, l.get("lot"))
        if (art.pk, lot) in vus or (d.genre == "sortie" and any(a == art.pk and (lot is None or x is None) for a, x in vus)):
            raise MouvementRefuse(f"« {art.nom} » figure deux fois dans la demande.")
        vus.add((art.pk, lot))
        a_creer.append(LigneDemandeStockGH(demande=d, article=art, lot=lot, quantite=_quantite(art, d.genre, l.get("quantite")),
                                           theorique=dans_lot(art, lot, d.emplacement_id) if d.genre == "correction" else None))
    d.lignes.all().delete()
    LigneDemandeStockGH.objects.bulk_create(a_creer)


def _dans(article_id, emplacement_id):
    return StockEmplacementGH.objects.filter(article=article_id, emplacement=emplacement_id).values_list("quantite", flat=True).first() or Decimal(0)


def _entete(d, donnees):
    d.motif = donnees.get("motif") or d.motif
    if d.genre == "correction":
        d.motif = "inventaire"
        if donnees.get("emplacement") not in (None, ""):
            d.emplacement = trouver_emplacement(donnees["emplacement"])
        elif not d.emplacement:
            if EmplacementStockGH.objects.filter(actif=True, principal=False).exists():
                raise MouvementRefuse("Indiquez l'emplacement que vous avez compté.")
            d.emplacement = emplacement_principal()
    if d.motif not in MOTIFS_PAR_TYPE[d.genre]:
        raise MouvementRefuse("Motif incompatible.")
    d.destination = normaliser(donnees.get("destination", d.destination))
    d.justification = str(donnees.get("justification", d.justification) or "").strip()[:250]


def _controler_avant_envoi(d):
    if d.genre == "correction" and not d.justification:
        raise MouvementRefuse("Expliquez l'écart constaté : une correction d'inventaire doit être justifiée.")
    if d.genre == "sortie" and not d.destination:
        raise MouvementRefuse("Indiquez la destination : chambre, bureau, appartement ou service.")


def _envoyer(d, user, detail=""):
    _controler_avant_envoi(d)
    d.statut = "en_attente"
    d.save()
    _etape(d, "soumise", user, detail)
    _prevenir(comptes_ayant("valider", sauf=user), d, "À valider :", f"{_nom(user)} demande une {d.get_genre_display().lower()}.\n{_resume(d)}")


def creer(donnees, user):
    if "demander" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Demander » dans le warehouse.")
    genre = donnees.get("genre") or "sortie"
    if genre not in ("sortie", "correction"):
        raise MouvementRefuse("Type de demande inconnu.")
    cle = str(donnees.get("cle") or "")[:64] or None
    try:
        with transaction.atomic():
            d = DemandeStockGH(genre=genre, demandeur=user, demandeur_nom=_nom(user), cle=cle)
            _entete(d, donnees)
            d.save()
            _ecrire_lignes(d, donnees.get("lignes"))
            _etape(d, "creee", user)
            if donnees.get("soumettre"):
                _envoyer(d, user)
            return d, True
    except IntegrityError:
        d = DemandeStockGH.objects.filter(cle=cle, demandeur=user).first() if cle else None   # même envoi répété
        if d:
            return d, False
        raise


@transaction.atomic
def modifier(pk, donnees, user):
    d = _ouvrir(pk, user, "modifier")
    avant = d.statut
    _entete(d, donnees)
    if "lignes" in donnees:
        _ecrire_lignes(d, donnees["lignes"])
    if avant == "brouillon" and not donnees.get("soumettre"):
        d.save()
        _etape(d, "modifiee", user)
    else:
        d.lignes.update(validee=None)
        d.valide_par = None
        _envoyer(d, user, {"validee": "Modifiée après validation : nouvelle validation nécessaire", "en_attente": "Modifiée"}.get(avant, ""))
    return d


@transaction.atomic
def soumettre(pk, donnees, user):
    d = _ouvrir(pk, user, "soumettre")
    _envoyer(d, user)
    return d


@transaction.atomic
def valider(pk, donnees, user):
    d = _ouvrir(pk, user, "valider")
    lignes = list(d.lignes.select_related("article").order_by("article_id"))
    choix = donnees.get("quantites") or {}
    if not isinstance(choix, dict):
        raise MouvementRefuse("Quantités invalides.")
    arts = {a.pk: a for a in ArticleStockGH.objects.select_for_update().filter(pk__in=[l.article_id for l in lignes]).order_by("pk")}
    if d.genre == "correction":
        compte_le = d.etapes.filter(Q(action__in=("creee", "modifiee")) | Q(detail__startswith="Modifiée")).order_by("-id").values_list("le", flat=True).first() or d.date_creation
        for l in lignes:
            if l.theorique is not None and corrige_depuis(l.article_id, (d.emplacement or emplacement_principal()).pk, l.lot_id, compte_le):
                raise MouvementRefuse(f"« {arts[l.article_id].nom} » a déjà été corrigé depuis ce comptage. Rejetez la demande et refaites compter.")
        for l in lignes:
            ou = d.emplacement or emplacement_principal()
            if dans_lot(arts[l.article_id], l.lot, ou.pk) + l.quantite - (l.theorique or 0) < 0:
                raise MouvementRefuse(f"« {arts[l.article_id].nom} » : ce lot a trop changé depuis le comptage. Rejetez la demande et refaites compter.")
            cible = l.quantite if l.theorique is None else _dans(l.article_id, ou.pk) + l.quantite - l.theorique
            if cible < 0:
                raise MouvementRefuse(f"« {arts[l.article_id].nom} » : le stock de « {ou.nom} » a trop changé depuis le comptage. Rejetez la demande et refaites compter.")
            enregistrer(l.article_id, "correction", cible, user, "inventaire", cle=f"ds{l.pk}-c",
                        commentaire=f"{d.justification} ({d.numero}, comptage de {d.demandeur_nom})", ligne_demande=l, emplacement=ou, lot=l.lot_id)
            LigneDemandeStockGH.objects.filter(pk=l.pk).update(validee=l.quantite, delivree=l.quantite)
        d.statut = "delivree"
        detail = "Stock corrigé"
    else:
        pris, changees, perdus = reserves(arts), [], inutilisables(arts) if d.motif != "perte" else {}
        for l in lignes:
            a = arts[l.article_id]
            q = l.quantite
            if str(l.pk) in choix:
                q = Decimal(0) if str(choix[str(l.pk)]).strip() in ("0", "") else _quantite(a, "sortie", choix[str(l.pk)])
            dispo = a.stock - pris.get(a.pk, Decimal(0)) - perdus.get(a.pk, Decimal(0))      # périmé ou isolé : ne se consomme pas
            if q > dispo:
                raise MouvementRefuse(f"« {a.nom} » : {texte(max(dispo, Decimal(0)))} {a.unite} disponible(s) pour {texte(q)} demandé(s). "
                                      "Réduisez la quantité ou rejetez la demande.")
            if q != l.quantite:
                changees.append(f"{a.nom} : {texte(q)} au lieu de {texte(l.quantite)}")
            l.validee = q
        if not any(l.validee for l in lignes):
            raise MouvementRefuse("Aucune quantité validée : rejetez plutôt la demande.")
        LigneDemandeStockGH.objects.bulk_update(lignes, ["validee"])
        d.statut, d.valide_par = "validee", user
        detail = "Quantités modifiées. " + " ; ".join(changees) if changees else ""
    d.save()
    _etape(d, "validee", user, detail)
    _prevenir([d.demandeur] if d.demandeur_id != user.pk else [], d, "Validée :", f"Par {_nom(user)}.\n{detail or _resume(d)}")
    if d.genre == "sortie":
        _prevenir([u for u in peuvent_remettre(d) if u.pk != user.pk], d, "À préparer :", _resume(d))
    return d


@transaction.atomic
def rejeter(pk, donnees, user):
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi la demande est rejetée.")
    d = _ouvrir(pk, user, "rejeter")
    d.statut = "rejetee"
    d.save()
    _etape(d, "rejetee", user, raison)
    _prevenir([d.demandeur] if d.demandeur_id != user.pk else [], d, "Rejetée :", f"Par {_nom(user)} : {raison}")
    return d


@transaction.atomic
def preparer(pk, donnees, user):
    d = _ouvrir(pk, user, "preparer")
    d.statut = "en_preparation"
    d.save()
    _etape(d, "en_preparation", user)
    return d


@transaction.atomic
def delivrer(pk, donnees, user):
    """Remise physique : c'est ICI que le stock diminue. Sans quantités : tout ce qui reste. Moins que validé : le reste attend, ou
    `solder` le clôt aussitôt. Plus que validé : seulement `peut_depasser`, dans la limite du disponible."""
    cle = str(donnees.get("cle") or "")[:40]
    d = DemandeStockGH.objects.select_for_update().get(pk=pk)
    if cle and d.etapes.filter(action="delivrance", detail__startswith=f"[{cle}]").exists():
        return d   # même envoi répété
    d = _ouvrir(pk, user, "delivrer")
    choix = donnees.get("quantites") or {}
    ou = donnees.get("emplacements") or {}
    par_lots = donnees.get("lots") or {}
    if not isinstance(choix, dict) or not isinstance(ou, dict) or not isinstance(par_lots, dict):
        raise MouvementRefuse("Quantités invalides.")
    remis = []
    for l in d.lignes.select_related("article").order_by("article_id"):
        reste = (l.validee or Decimal(0)) - l.delivree
        q = choix.get(str(l.pk), reste if not choix else 0)
        if reste <= 0 or str(q).strip() in ("0", "0.0", ""):
            continue
        q = _quantite(l.article, "sortie", q)
        a = ArticleStockGH.objects.select_for_update().get(pk=l.article_id)
        note = ""
        if q > reste:
            if not peut_depasser(d, user):
                raise MouvementRefuse(f"« {l.article.nom} » : il ne reste que {texte(reste)} à délivrer.")
            dispo = a.stock - reserves([a.pk], sauf=d).get(a.pk, Decimal(0)) - (inutilisables([a.pk]).get(a.pk, Decimal(0)) if d.motif != "perte" else 0)
            if q > dispo:
                raise MouvementRefuse(f"« {a.nom} » : {texte(max(dispo, Decimal(0)))} {a.unite} disponible(s) pour {texte(q)} à remettre.")
            LigneDemandeStockGH.objects.filter(pk=l.pk).update(validee=l.delivree + q)
            note = f" au lieu de {texte(reste)}"
        for lot, lieu, n in repartir(l.article, q, ou.get(str(l.pk)), d.motif, l.lot, par_lots.get(str(l.pk))):
            enregistrer(l.article_id, "sortie", n, user, d.motif, destination=d.destination, reference=d.numero,
                        commentaire=d.justification, ligne_demande=l, emplacement=lieu, lot=lot)
        LigneDemandeStockGH.objects.filter(pk=l.pk).update(delivree=F("delivree") + q)
        remis.append(f"{l.article.nom} : {texte(q)}{note}")
    if not remis:
        raise MouvementRefuse("Indiquez au moins une quantité remise.")
    fini = not d.lignes.filter(validee__gt=F("delivree")).exists()
    d.statut = "delivree" if fini else "partielle"
    d.save()
    _etape(d, "delivrance", user, (f"[{cle}] " if cle else "") + " ; ".join(remis))
    if not fini and donnees.get("solder"):
        fini = True
        _solder(d, user)
    _prevenir([d.demandeur] if d.demandeur_id != user.pk else [], d, "Délivrée :" if fini else "Délivrée en partie :", "\n".join(remis) + "\nConfirmez la réception dans le warehouse.")
    return d


def _solder(d, user):
    reste = [f"{l.article.nom} : {texte(l.validee - l.delivree)}" for l in d.lignes.select_related("article") if (l.validee or 0) > l.delivree]
    d.lignes.update(validee=F("delivree"))
    d.statut = "delivree"
    d.save()
    _etape(d, "soldee", user, "Reliquat abandonné. " + " ; ".join(reste))


@transaction.atomic
def solder(pk, donnees, user):
    d = _ouvrir(pk, user, "solder")
    _solder(d, user)
    return d


@transaction.atomic
def annuler_demande(pk, donnees, user):
    d = _ouvrir(pk, user, "annuler")
    raison = str(donnees.get("raison") or "").strip()
    if d.statut != "brouillon" and not raison:
        raise MouvementRefuse("Indiquez pourquoi la demande est annulée.")
    d.statut = "annulee"
    d.save()
    _etape(d, "annulee", user, raison)
    if d.demandeur_id != user.pk:
        _prevenir([d.demandeur], d, "Annulée :", f"Par {_nom(user)} : {raison}")
    return d


@transaction.atomic
def recevoir(pk, donnees, user):
    d = _ouvrir(pk, user, "recevoir")
    d.recue_le = timezone.now()
    d.save()
    _etape(d, "recue", user, str(donnees.get("commentaire") or "").strip())
    return d


def mouvement_annule(m, user):
    """Une remise annulée depuis le journal : la quantité redevient « à délivrer »."""
    l = m.ligne_demande
    if not l or m.type_mouvement != "sortie":
        return
    if l.mouvements.filter(motif="retour_sejour", annulation__isnull=True).exists():
        raise MouvementRefuse("Une partie de ces articles a été rendue après le séjour : annulez d'abord ce retour.")
    LigneDemandeStockGH.objects.filter(pk=l.pk).update(delivree=F("delivree") + m.quantite)   # quantite < 0
    DemandeStockGH.objects.filter(pk=l.demande_id).update(statut="partielle", recue_le=None)
    _etape(l.demande, "remise_annulee", user, f"{l.article.nom} : {texte(abs(m.quantite))} ({m.numero})")


ACTIONS = {"modifier": modifier, "soumettre": soumettre, "valider": valider, "rejeter": rejeter, "preparer": preparer, "delivrer": delivrer,
           "solder": solder, "annuler": annuler_demande, "recevoir": recevoir}
