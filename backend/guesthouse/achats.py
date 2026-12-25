"""Achats du warehouse (lot 2a) : SEUL endroit qui change le statut d'une demande d'achat ou d'une commande.

Demande : brouillon → en attente → validée (ou rejetée) → commandée en partie / commandée → clôturée.
Commande : brouillon → en attente d'autorisation → achat autorisé → commandée → reçue en partie → reçue (receptions.py), ou clôturée (le reste n'est plus attendu), ou annulée.

- Le demandeur ne valide pas sa propre demande, sauf un Super Admin (`valide_la_sienne`, 25/12/2026).
- Une commande ne porte que sur des demandes VALIDÉES, jamais au-delà de ce qui a été validé (brouillons de commande compris).
- Personne ne commande sans l'accord d'une AUTRE personne, qui a la fonction « Autoriser un achat » et n'a pas demandé ces articles
  (étape 5 du plan validé, 23/12/2026), sauf un Super Admin, qui autorise et passe aussi les siennes (Edgar, 25/12/2026). Modifier une commande autorisée annule l'autorisation.
- Une commande passée ne se modifie plus : on l'annule, avec une raison, et les quantités redeviennent à commander.
- RIEN ici ne touche au stock : l'entrée se fait à la réception (receptions.py).
Verrous toujours dans le même ordre : la commande, puis les demandes par identifiant."""
import datetime
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

from .reglages import reglage
from .demandes_stock import PasLeDroit, _prevenir
from .droits_warehouse import comptes_ayant, droits_de, valide_la_sienne
from .models import ArticleStockGH, CommandeAchatGH, DemandeAchatGH, EtapeAchatGH, FournisseurGH, LigneCommandeGH, LigneDemandeAchatGH, LigneFactureGH, LigneReceptionGH, MouvementStockGH, RetourFournisseurGH
from .warehouse import MouvementRefuse, _argent, _convertir, _nom, _quantite, texte

A_COMMANDER = ("validee", "commandee_partie")
LIGNES_MAX = 100
PREPAREES = ("brouillon", "attente", "autorisee")             # pas encore envoyée au fournisseur
ATTENDUES = ("passee", "partielle")                          # il reste quelque chose à livrer
PASSEES = ("passee", "partielle", "recue", "cloturee")       # réellement commandé


# ── Fournisseurs ──
def fiche_fournisseur(nom, creer=True):
    """Fiche du fournisseur nommé sur une entrée en stock ou un import, sans tenir compte des majuscules ni des accents."""
    from .import_tableau import normaliser
    nom = " ".join((nom or "").split())[:150]
    if not nom:
        return None
    n = normaliser(nom)
    f = FournisseurGH.objects.filter(nom__iexact=nom).first() or next((x for x in FournisseurGH.objects.only("id", "nom") if normaliser(x.nom) == n), None)
    return f or (FournisseurGH.objects.create(nom=nom) if creer else None)


# ── Quantités ──
def suivi(lignes):
    """{ligne de commande: {recu, refuse, rendu, remplace, garde, facture}}, dans l'unité de l'article. Ce qui a été annulé dans le
    journal ne compte plus. garde = accepté et pas rendu : c'est ce que le fournisseur doit facturer."""
    ids = [l.pk for l in lignes]
    out = {i: dict.fromkeys(("recu", "refuse", "rendu", "remplace", "facture"), Decimal(0)) for i in ids}
    for i, a, r in LigneReceptionGH.objects.filter(Q(mouvement=None) | Q(mouvement__annulation=None), ligne_commande__in=ids).values_list("ligne_commande", "acceptee", "refusee"):
        out[i]["recu"] += a
        out[i]["refuse"] += r
    for i, q, rempl in RetourFournisseurGH.objects.filter(statut="valide", ligne__ligne_commande__in=ids).values_list("ligne__ligne_commande", "quantite", "remplacement"):
        out[i]["rendu"] += q
        out[i]["remplace"] += q if rempl else 0
    for i, q in LigneFactureGH.objects.filter(facture__annulee=False, ligne_commande__in=ids).values_list("ligne_commande", "quantite"):
        out[i]["facture"] += q
    for x in out.values():
        x["garde"] = x["recu"] - x["rendu"]
    return out


def reste(ligne, s):
    """Encore attendu du fournisseur : ce qu'il n'a pas livré, plus ce qu'il doit remplacer."""
    return max(ligne.quantite - s["recu"] + s["remplace"], Decimal(0))


def en_commande():
    """{article: quantité encore attendue}."""
    lignes, out = list(LigneCommandeGH.objects.filter(commande__statut__in=ATTENDUES)), {}
    s = suivi(lignes)
    for l in lignes:
        out[l.article_id] = out.get(l.article_id, Decimal(0)) + reste(l, s[l.pk])
    return out


def deja_commande(lignes, statuts=PASSEES, sauf=None):
    """{ligne de demande: quantité}."""
    qs = LigneCommandeGH.objects.filter(ligne_demande__in=lignes, commande__statut__in=statuts)
    return dict((qs.exclude(commande=sauf) if sauf else qs).order_by().values_list("ligne_demande").annotate(q=Sum("quantite")))


# ── Outils ──
def _etape(action, user, detail="", demande=None, commande=None):
    EtapeAchatGH.objects.create(demande=demande, commande=commande, action=action, detail=detail[:300], par=user, par_nom=_nom(user))


def _date(valeur, quoi, future=True):
    if valeur in (None, ""):
        return None
    try:
        d = valeur if isinstance(valeur, datetime.date) else datetime.date.fromisoformat(str(valeur)[:10])
    except ValueError:
        raise MouvementRefuse(f"{quoi} : date invalide.") from None
    if future and d < timezone.localdate():
        raise MouvementRefuse(f"{quoi} : la date est déjà passée.")
    return d


def _resume(d):
    return "\n".join([*[f"• {l.article.nom} : {texte(l.validee if l.validee is not None else l.quantite)} {l.article.unite}" for l in d.lignes.select_related("article")[:12]],
                      *([f"Pour le {d.date_souhaitee:%d/%m/%Y}"] if d.date_souhaitee else []), *([d.motif] if d.motif else [])])


def _articles(lignes, quoi):
    if not isinstance(lignes, list) or not lignes or not all(isinstance(l, dict) for l in lignes):
        raise MouvementRefuse("Ajoutez au moins un article.")
    if len(lignes) > LIGNES_MAX:
        raise MouvementRefuse(f"{LIGNES_MAX} articles au plus par {quoi}.")


# ── Demande d'achat ──
def actions_demande(d, user, droits=None):
    droits = droits_de(user) if droits is None else droits
    sien, s = d.demandeur_id == user.pk, d.statut
    ouverte = s in ("brouillon", "en_attente", "validee")
    out = []
    if sien and ouverte and "demander" in droits:
        out += ["modifier", "soumettre"] if s == "brouillon" else ["modifier"]
    if s == "en_attente" and "valider" in droits and (not sien or valide_la_sienne(user)):
        out += ["valider", "rejeter"]
    if s in A_COMMANDER and "approvisionner" in droits:
        out.append("commander")
    if s == "commandee_partie" and droits & {"approvisionner", "valider"}:
        out.append("cloturer")
    if ouverte and (sien or "valider" in droits):
        out.append("annuler")
    if s in ("brouillon", "en_attente", *A_COMMANDER) and (sien or "approvisionner" in droits):
        out.append("joindre")
    return out


def _ouvrir(pk, user, action):
    d = DemandeAchatGH.objects.select_for_update().get(pk=pk)
    if action not in actions_demande(d, user):
        if action in ("valider", "rejeter") and d.demandeur_id == user.pk and d.statut == "en_attente":
            raise PasLeDroit("Vous ne pouvez pas valider votre propre demande d'achat : une autre personne doit le faire.")
        if action in ("valider", "rejeter") and "valider" not in droits_de(user):
            raise PasLeDroit("Votre compte n'a pas la fonction « Valider » dans le warehouse.")
        raise MouvementRefuse(f"Action impossible : la demande {d.numero} est « {d.get_statut_display().lower()} ».")
    return d


def _ecrire(d, donnees):
    d.motif = str(donnees.get("motif", d.motif) or "").strip()[:250]
    d.priorite = donnees.get("priorite") or d.priorite
    if d.priorite not in dict(DemandeAchatGH.PRIORITES):
        raise MouvementRefuse("Priorité inconnue.")
    if "date_souhaitee" in donnees:
        nouvelle = _date(donnees["date_souhaitee"], "Livraison souhaitée", future=False)
        if nouvelle and nouvelle != d.date_souhaitee and nouvelle < timezone.localdate():
            raise MouvementRefuse("Livraison souhaitée : la date est déjà passée.")
        d.date_souhaitee = nouvelle
    d.save()
    if "lignes" not in donnees and d.lignes.exists():
        return
    lignes = donnees.get("lignes")
    _articles(lignes, "demande")
    vus, a_creer = set(), []
    for l in lignes:
        art = ArticleStockGH.objects.filter(pk=l.get("article") if str(l.get("article") or "").isdigit() else None, actif=True).first()
        if not art:
            raise MouvementRefuse("Article introuvable ou retiré du catalogue.")
        if art.pk in vus:
            raise MouvementRefuse(f"« {art.nom} » figure deux fois dans la demande.")
        vus.add(art.pk)
        q = _convertir(art, l, l.get("quantite"))[0] if l.get("conditionnement") not in (None, "") else l.get("quantite")
        a_creer.append(LigneDemandeAchatGH(demande=d, article=art, quantite=_quantite(art, "entree", q)))
    d.lignes.all().delete()
    LigneDemandeAchatGH.objects.bulk_create(a_creer)


def _envoyer(d, user, detail=""):
    if not d.motif:
        raise MouvementRefuse("Indiquez pourquoi cet achat est nécessaire.")
    d.statut = "en_attente"
    d.save()
    _etape("soumise", user, detail, demande=d)
    _prevenir(comptes_ayant("valider", sauf=user), d, "Achat urgent à valider :" if d.priorite == "urgente" else "Achat à valider :", f"{_nom(user)} demande un achat.\n{_resume(d)}")


def creer_demande(donnees, user):
    if "demander" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Demander » dans le warehouse.")
    cle = str(donnees.get("cle") or "")[:64] or None
    try:
        with transaction.atomic():
            d = DemandeAchatGH(demandeur=user, demandeur_nom=_nom(user), cle=cle)
            _ecrire(d, donnees)
            _etape("creee", user, demande=d)
            if donnees.get("soumettre"):
                _envoyer(d, user)
            return d, True
    except IntegrityError:
        d = DemandeAchatGH.objects.filter(cle=cle, demandeur=user).first() if cle else None      # même envoi répété
        if d:
            return d, False
        raise


@transaction.atomic
def modifier(pk, donnees, user):
    d = _ouvrir(pk, user, "modifier")
    avant = d.statut
    if LigneCommandeGH.objects.filter(ligne_demande__demande=d).exclude(commande__statut="annulee").exists():
        raise MouvementRefuse("Une commande est en préparation pour cette demande : elle ne se modifie plus. Faites une nouvelle demande.")
    if "lignes" in donnees and LigneCommandeGH.objects.filter(ligne_demande__demande=d).exists():
        raise MouvementRefuse("Une commande annulée se réfère à ces articles : faites une nouvelle demande.")
    _ecrire(d, donnees)
    if avant == "brouillon" and not donnees.get("soumettre"):
        _etape("modifiee", user, demande=d)
    else:
        d.lignes.update(validee=None)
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
    choix, changees = donnees.get("quantites") or {}, []
    if not isinstance(choix, dict):
        raise MouvementRefuse("Quantités invalides.")
    lignes = list(d.lignes.select_related("article"))
    for l in lignes:
        l.validee = l.quantite
        if str(l.pk) in choix:
            v = choix[str(l.pk)]
            l.validee = Decimal(0) if str(v).strip() in ("0", "") else _quantite(l.article, "entree", v)
        if l.validee != l.quantite:
            changees.append(f"{l.article.nom} : {texte(l.validee)} au lieu de {texte(l.quantite)}")
    if not any(l.validee for l in lignes):
        raise MouvementRefuse("Aucune quantité validée : rejetez plutôt la demande.")
    LigneDemandeAchatGH.objects.bulk_update(lignes, ["validee"])
    d.statut = "validee"
    d.save()
    detail = "Quantités modifiées. " + " ; ".join(changees) if changees else ""
    _etape("validee", user, detail, demande=d)
    _prevenir([d.demandeur] if d.demandeur_id != user.pk else [], d, "Achat validé :", f"Par {_nom(user)}.\n{detail or _resume(d)}")
    _prevenir([u for u in comptes_ayant("approvisionner") if u.pk not in (d.demandeur_id, user.pk)], d, "À commander :", _resume(d))
    return d


@transaction.atomic
def rejeter(pk, donnees, user):
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi la demande est rejetée.")
    d = _ouvrir(pk, user, "rejeter")
    d.statut = "rejetee"
    d.save()
    _etape("rejetee", user, raison, demande=d)
    _prevenir([d.demandeur] if d.demandeur_id != user.pk else [], d, "Achat rejeté :", f"Par {_nom(user)} : {raison}")
    return d


@transaction.atomic
def annuler(pk, donnees, user):
    d = _ouvrir(pk, user, "annuler")
    raison = str(donnees.get("raison") or "").strip()
    if d.statut != "brouillon" and not raison:
        raise MouvementRefuse("Indiquez pourquoi la demande est annulée.")
    if LigneCommandeGH.objects.filter(ligne_demande__demande=d, commande__statut__in=PREPAREES).exists():
        raise MouvementRefuse("Une commande est en préparation pour cette demande : supprimez-la d'abord.")
    d.statut = "annulee"
    d.save()
    _etape("annulee", user, raison, demande=d)
    if d.demandeur_id != user.pk:
        _prevenir([d.demandeur], d, "Achat annulé :", f"Par {_nom(user)} : {raison}")
    return d


@transaction.atomic
def cloturer(pk, donnees, user):
    """Le reste ne sera pas commandé."""
    d = _ouvrir(pk, user, "cloturer")
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi le reste ne sera pas commandé.")
    if LigneCommandeGH.objects.filter(ligne_demande__demande=d, commande__statut__in=PREPAREES).exists():
        raise MouvementRefuse("Une commande est en préparation pour cette demande : passez-la ou supprimez-la d'abord.")
    faites = deja_commande(d.lignes.all())
    for l in d.lignes.all():
        LigneDemandeAchatGH.objects.filter(pk=l.pk).update(validee=faites.get(l.pk, Decimal(0)))
    _etape("soldee", user, raison, demande=d)
    _recalculer([d.pk], user)
    d.refresh_from_db()
    if d.demandeur_id != user.pk:
        _prevenir([d.demandeur], d, "Achat clôturé :", f"Le reste ne sera pas commandé. {raison}")
    return d


def _recalculer(ids, user):
    """Statut des demandes d'après leurs commandes. Demandes DÉJÀ verrouillées."""
    for d in DemandeAchatGH.objects.filter(pk__in=ids, statut__in=(*A_COMMANDER, "commandee", "cloturee")).order_by("pk"):
        lignes = [l for l in d.lignes.all() if l.validee]
        faites = deja_commande(lignes)
        tout, un = all(faites.get(l.pk, 0) >= l.validee for l in lignes), any(faites.values())
        en_cours = LigneCommandeGH.objects.filter(ligne_demande__in=lignes, commande__statut__in=ATTENDUES).exists()
        s = "validee" if not un else "commandee_partie" if not tout else "commandee" if en_cours else "cloturee"
        if s != d.statut:
            d.statut = s
            d.save(update_fields=["statut"])
            if s == "cloturee":
                _etape("cloturee", user, demande=d)


ACTIONS_DEMANDE = {"modifier": modifier, "soumettre": soumettre, "valider": valider, "rejeter": rejeter, "annuler": annuler, "cloturer": cloturer}


# ── Commande fournisseur ──
def actions_commande(c, user, droits=None):
    droits = droits_de(user) if droits is None else droits
    out, s = [], c.statut
    if "gerer" in droits:
        out += ["recevoir"] if s in ATTENDUES else []
        out += ["retourner"] if s in ("partielle", "recue", "cloturee") else []
    if droits & {"gerer", "approvisionner"} and s in PASSEES:
        out += ["facturer", "joindre", "annulerfacture"]
    if droits & {"valider", "approvisionner"} and s in PASSEES:
        out.append("justifier")
    if s == "attente" and "autoriser" in droits and not empeche_d_autoriser(c, user):
        out += ["autoriser", "refuser"]
    if "approvisionner" in droits:
        out += {"brouillon": ["modifier", "soumettre", "supprimer"], "attente": ["modifier", "supprimer"], "autorisee": ["passer", "modifier", "supprimer"], "passee": ["cloturer", "annuler"], "partielle": ["cloturer"]}.get(s, [])
    if s == "autorisee" and c.autorisee_par_id == user.pk and "passer" in out and not valide_la_sienne(user):
        out.remove("passer")      # la fonction « Autoriser » reçue entre-temps : celui qui autorise ne commande pas
    return out


def empeche_d_autoriser(c, user):
    if valide_la_sienne(user):
        return ""
    if c.par_id == user.pk:
        return "Vous avez préparé cette commande : une autre personne doit autoriser l'achat."
    if any(l.ligne_demande.demande.demandeur_id == user.pk for l in c.lignes.all()):
        return "Vous avez demandé ces articles : une autre personne doit autoriser l'achat."
    return ""


def _ouvrir_commande(pk, user, action):
    c = CommandeAchatGH.objects.select_for_update().get(pk=pk)
    decide = action in ("autoriser", "refuser")
    if ("autoriser" if decide else "approvisionner") not in droits_de(user):
        raise PasLeDroit(f"Votre compte n'a pas la fonction « {'Autoriser un achat' if decide else 'Acheter'} » dans le warehouse.")
    if action not in actions_commande(c, user):
        if decide and c.statut == "attente":
            raise PasLeDroit(empeche_d_autoriser(c, user))
        if action == "passer" and c.statut in ("brouillon", "attente"):
            raise MouvementRefuse("L'achat n'est pas encore autorisé.")
        if action == "passer" and c.statut == "autorisee":
            raise PasLeDroit("Vous avez autorisé cet achat : une autre personne doit passer la commande.")
        raise MouvementRefuse(f"Action impossible : la commande {c.numero} est « {c.get_statut_display().lower()} ».")
    return c


def _demandes_de(c):
    ids = sorted(set(c.lignes.values_list("ligne_demande__demande", flat=True)))
    list(DemandeAchatGH.objects.select_for_update().filter(pk__in=ids).order_by("pk"))
    return ids


def _controler_restes(c):
    """Verrouille les demandes, puis vérifie que chaque ligne reste dans ce qui a été validé."""
    ids = _demandes_de(c)
    if DemandeAchatGH.objects.filter(pk__in=ids).exclude(statut__in=A_COMMANDER).exists():
        raise MouvementRefuse("Une des demandes n'est plus à commander (annulée, modifiée ou déjà commandée). Rouvrez la commande.")
    lignes = list(c.lignes.select_related("ligne_demande__demande", "article"))
    autres = deja_commande([l.ligne_demande_id for l in lignes], (*PREPAREES, *PASSEES), sauf=c)
    for l in lignes:
        reste = (l.ligne_demande.validee or Decimal(0)) - autres.get(l.ligne_demande_id, Decimal(0))
        if l.quantite > reste:
            raise MouvementRefuse(f"« {l.article.nom} » : il reste {texte(max(reste, Decimal(0)))} {l.article.unite} à commander sur {l.ligne_demande.demande.numero}, pas {texte(l.quantite)}. "
                                  "Pour en commander davantage, faites une nouvelle demande d'achat.")
    return ids


def _ecrire_commande(c, donnees):
    if "fournisseur" in donnees or not c.fournisseur_id:
        f = FournisseurGH.objects.filter(pk=donnees.get("fournisseur") if str(donnees.get("fournisseur") or "").isdigit() else None).first()
        if not f or (not f.actif and f.pk != c.fournisseur_id):
            raise MouvementRefuse("Choisissez un fournisseur en activité.")
        if f.pk != c.fournisseur_id and "conditions" not in donnees:
            c.conditions = f.conditions
        c.fournisseur = f
    if "date_livraison_prevue" in donnees:
        c.date_livraison_prevue = _date(donnees["date_livraison_prevue"], "Livraison prévue")
    if "conditions" in donnees:
        c.conditions = str(donnees["conditions"] or "").strip()[:2000]
    c.notes = str(donnees.get("notes", c.notes) or "").strip()[:250]
    c.save()
    if "lignes" not in donnees and c.lignes.exists():
        return
    lignes = donnees.get("lignes")
    _articles(lignes, "commande")
    vus, a_creer = set(), []
    for l in lignes:
        ld = LigneDemandeAchatGH.objects.select_related("article").filter(pk=l.get("ligne_demande") if str(l.get("ligne_demande") or "").isdigit() else None).first()
        if not ld:
            raise MouvementRefuse("Une commande porte sur des articles d'une demande d'achat validée.")
        if ld.pk in vus:
            raise MouvementRefuse(f"« {ld.article.nom} » figure deux fois pour la même demande.")
        vus.add(ld.pk)
        cond, nb = {}, None
        if l.get("conditionnement") not in (None, ""):
            q, cond = _convertir(ld.article, l, l.get("quantite"))
            nb = cond["conditionnement_nb"]
        else:
            q = l.get("quantite")
        q, prix = _quantite(ld.article, "entree", q), _argent(l.get("prix"))
        a_creer.append(LigneCommandeGH(commande=c, ligne_demande=ld, article=ld.article, quantite=q, prix=prix, montant=(prix * (nb or q)).quantize(Decimal("0.01")) if prix else None, **cond))
    c.lignes.all().delete()
    LigneCommandeGH.objects.bulk_create(a_creer)
    _controler_restes(c)


def _controler_complete(c):
    ids = _controler_restes(c)
    sans = [l.article.nom for l in c.lignes.select_related("article") if not l.prix]
    if sans:
        raise MouvementRefuse(f"Indiquez le prix de : {', '.join(sans[:5])}.")
    if not c.date_livraison_prevue:
        raise MouvementRefuse("Indiquez la date de livraison prévue.")
    if c.date_livraison_prevue < timezone.localdate():
        raise MouvementRefuse("La date de livraison prévue est passée : modifiez la commande.")
    return ids


def _total(c):
    return f"{sum(l.montant or 0 for l in c.lignes.all()):,.0f}".replace(",", " ") + " FCFA"


def _soumettre(c, user):
    """La commande est complète : elle part à la personne qui autorise l'achat, prix et fournisseur sous les yeux."""
    _controler_complete(c)
    c.statut, c.autorisee_par = "attente", None
    c.save(update_fields=["statut", "autorisee_par"])
    _etape("a_autoriser", user, f"{c.fournisseur.nom}, {_total(c)}", commande=c)
    demandeurs = {l.ligne_demande.demande.demandeur_id for l in c.lignes.select_related("ligne_demande__demande")}
    _prevenir(comptes_ayant("autoriser", sauf=user, exclus={c.par_id, *demandeurs} - {None}), c, "Achat à autoriser :", f"{_nom(user)} veut commander chez {c.fournisseur.nom}, {_total(c)}.\n"
              + "\n".join(f"• {l.article.nom} : {texte(l.quantite)} {l.article.unite}" for l in c.lignes.select_related("article")[:12]))


def _passer(c, user):
    ids = _controler_complete(c)
    c.statut, c.date_commande = "passee", timezone.localdate()
    c.save()
    _etape("passee", user, commande=c)
    for d in DemandeAchatGH.objects.filter(pk__in=ids).order_by("pk"):
        _etape("commandee", user, f"{c.numero}, {c.fournisseur.nom}", demande=d)
        if d.demandeur_id != user.pk:
            _prevenir([d.demandeur], d, "Achat commandé :", f"{c.numero} chez {c.fournisseur.nom}. Livraison prévue le {c.date_livraison_prevue:%d/%m/%Y}.")
    _recalculer(ids, user)


def creer_commande(donnees, user):
    if "approvisionner" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Acheter » dans le warehouse.")
    cle = str(donnees.get("cle") or "")[:64] or None
    try:
        with transaction.atomic():
            c = CommandeAchatGH(par=user, par_nom=_nom(user), cle=cle)
            _ecrire_commande(c, donnees)
            _etape("creee", user, commande=c)
            if donnees.get("soumettre") or donnees.get("passer"):      # « passer » : écran d'avant l'autorisation
                _soumettre(c, user)
            return c, True
    except IntegrityError:
        c = CommandeAchatGH.objects.filter(cle=cle).first() if cle else None
        if c:
            return c, False
        raise


@transaction.atomic
def modifier_commande(pk, donnees, user):
    c = _ouvrir_commande(pk, user, "modifier")
    avant = c.statut
    c.statut, c.autorisee_par = "brouillon", None
    _ecrire_commande(c, donnees)
    _etape("modifiee", user, "Autorisation à redemander" if avant == "autorisee" else "", commande=c)
    if donnees.get("soumettre") or donnees.get("passer"):
        _soumettre(c, user)
    return c


@transaction.atomic
def soumettre_commande(pk, donnees, user):
    c = _ouvrir_commande(pk, user, "soumettre")
    _soumettre(c, user)
    return c


@transaction.atomic
def autoriser(pk, donnees, user):
    """Accord donné sur le fournisseur, les quantités et les prix affichés. La commande reste à passer par celui qui achète."""
    c = _ouvrir_commande(pk, user, "autoriser")
    _controler_complete(c)
    c.statut, c.autorisee_par = "autorisee", user
    c.save(update_fields=["statut", "autorisee_par"])
    _etape("autorisee", user, _total(c), commande=c)
    acheteurs = [c.par] if c.par and "approvisionner" in droits_de(c.par) else comptes_ayant("approvisionner", sauf=user)
    _prevenir([u for u in acheteurs if u.pk != user.pk], c, "Achat autorisé :", f"Par {_nom(user)} : {c.fournisseur.nom}, {_total(c)}. Vous pouvez commander.")
    return c


@transaction.atomic
def refuser(pk, donnees, user):
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi l'achat n'est pas autorisé.")
    c = _ouvrir_commande(pk, user, "refuser")
    c.statut = "brouillon"
    c.save(update_fields=["statut"])
    _etape("non_autorisee", user, raison, commande=c)
    _prevenir([c.par] if c.par_id != user.pk else [], c, "Achat non autorisé :", f"Par {_nom(user)} : {raison}. Modifiez la commande ou supprimez-la.")
    return c


@transaction.atomic
def passer(pk, donnees, user):
    c = _ouvrir_commande(pk, user, "passer")
    _passer(c, user)
    return c


@transaction.atomic
def cloturer_commande(pk, donnees, user):
    """Le reste n'est plus attendu du fournisseur. Ne change PAS le stock."""
    from .receptions import actualiser_commande
    c = _ouvrir_commande(pk, user, "cloturer")
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi le reste n'est plus attendu.")
    ids = _demandes_de(c)
    c.statut = "cloturee"
    c.save(update_fields=["statut"])
    _etape("cloturee", user, raison, commande=c)
    actualiser_commande(c, user, ids)
    return c


@transaction.atomic
def annuler_commande(pk, donnees, user):
    c = _ouvrir_commande(pk, user, "annuler")
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi la commande est annulée.")
    ids = _demandes_de(c)
    if c.factures.filter(annulee=False).exists():
        raise MouvementRefuse("Une facture est enregistrée pour cette commande : annulez-la d'abord.")
    c.statut, c.rapprochee = "annulee", True
    c.save(update_fields=["statut", "rapprochee"])
    _etape("annulee", user, raison, commande=c)
    for d in DemandeAchatGH.objects.filter(pk__in=ids).order_by("pk"):
        _etape("commande_annulee", user, f"{c.numero} : {raison}", demande=d)
        if d.demandeur_id != user.pk:
            _prevenir([d.demandeur], d, "Commande annulée :", f"{c.numero} : {raison}. Les articles sont de nouveau à commander.")
    _recalculer(ids, user)
    return c


@transaction.atomic
def supprimer_commande(pk, donnees, user):
    """Seule une commande jamais envoyée au fournisseur peut disparaître."""
    c = _ouvrir_commande(pk, user, "supprimer")
    c.delete()


ACTIONS_COMMANDE = {"modifier": modifier_commande, "soumettre": soumettre_commande, "autoriser": autoriser, "refuser": refuser, "passer": passer, "cloturer": cloturer_commande, "annuler": annuler_commande, "supprimer": supprimer_commande}


def rappeler_commandes():
    """Planificateur, une fois par jour dès 8 h : UN récapitulatif des livraisons en retard à ceux qui achètent."""
    from django.core.cache import cache
    from evenements.models import SimpleNotification
    from .notifications import PREFIXE
    m = timezone.localtime()
    if m.hour < reglage("gh_heure_rappels") or not cache.add(f"gh_commandes_{m.date().isoformat()}", 1, 26 * 3600):
        return 0
    l = list(CommandeAchatGH.objects.filter(statut__in=ATTENDUES, date_livraison_prevue__lt=m.date()).select_related("fournisseur").order_by("date_livraison_prevue"))
    if l:
        texte_ = "\n".join(f"• {c.numero}, {c.fournisseur.nom}, prévue le {c.date_livraison_prevue:%d/%m/%Y}" for c in l[:15])
        for u in comptes_ayant("approvisionner"):
            SimpleNotification.objects.create(user=u, titre=f"{PREFIXE} · Warehouse · Livraisons en retard ({len(l)})", message=texte_, type_notif="demande")
    return len(l)


def historique_fournisseur(f):
    """Achats réellement entrés en stock (non annulés) chez ce fournisseur."""
    return MouvementStockGH.objects.filter(fournisseur_fiche=f, type_mouvement="entree", annulation__isnull=True)
