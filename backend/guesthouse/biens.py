"""Linge, équipements et mobilier suivis à l'unité (lot 3a) : SEUL endroit qui change le statut ou le lieu d'un objet.

- Un objet est à UN seul endroit à la fois (contrainte en base). Chaque changement laisse une ligne de journal : d'où, vers où, état, qui.
- Un objet suivi n'est plus compté dans le stock de l'article : `identifier` le SORT du stock compté (motif « suivi_unite »), à son
  coût du moment, qui devient SON coût d'acquisition. Pas de double compte.
- Une action porte sur un ou plusieurs objets, tout ou rien, objets verrouillés par identifiant.
- Réforme : justifiée, puis validée par une AUTRE personne. Un objet manquant garde sa fiche jusqu'à ce qu'il soit retrouvé ou réformé."""
import datetime
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.utils import timezone

from .demandes_stock import PasLeDroit, _prevenir
from .droits_warehouse import comptes_ayant, droits_de
from .models import AppartementGH, ArticleStockGH, BatimentGH, BienGH, FournisseurGH, JournalBienGH, NiveauGH, PieceGH, ReformeBienGH
from .warehouse import MouvementRefuse, _argent, _nom, emplacement_principal, en_decimal, enregistrer, trouver_emplacement

LOT_MAX = 200
HORS_PARC = ("reforme", "annule")
MAGASIN = {"linge": "disponible", "equipement": "en_stock", "mobilier": "en_stock"}
CHAMPS_LIEU = ("emplacement", "batiment", "niveau", "appartement", "piece")
ESPACES = {"batiment": BatimentGH, "niveau": NiveauGH, "appartement": AppartementGH, "piece": PieceGH}

# action : (statuts de départ, statut d'arrivée, lieu). Lieu : « espace » = lieu de la Guest House obligatoire ; « magasin » = emplacement
# (le principal si rien n'est indiqué) ; « aucun » = plus de lieu ; None = ne bouge pas. Statut None = inchangé.
LINGE = {
    "affecter": (("disponible", "affecte"), "affecte", "espace"),
    "utiliser": (("affecte",), "en_utilisation", None),
    "recuperer": (("affecte", "en_utilisation"), "a_recuperer", None),
    "blanchir": (("affecte", "en_utilisation", "a_recuperer", "propre", "endommage"), "blanchisserie", "aucun"),
    "revenir": (("blanchisserie",), "propre", "magasin"),
    "ranger": (("affecte", "propre", "endommage"), "disponible", "magasin"),
    "endommager": (("disponible", "affecte", "en_utilisation", "a_recuperer", "blanchisserie", "propre"), "endommage", "magasin"),
    "deplacer": (("disponible", "endommage"), None, "magasin"),
}
DURABLE = {      # l'ordre est celui des boutons : le premier est le geste attendu
    "remettre": (("maintenance", "reparation", "indisponible"), "remis", None),
    "affecter": (("en_stock", "affecte"), "affecte", "espace"),
    "ranger": (("affecte", "maintenance", "reparation", "indisponible"), "en_stock", "magasin"),
    "maintenance": (("en_stock", "affecte", "reparation", "indisponible"), "maintenance", None),
    "reparation": (("en_stock", "affecte", "maintenance", "indisponible"), "reparation", None),
    "indisponible": (("en_stock", "affecte", "maintenance", "reparation"), "indisponible", None),
    "deplacer": (("en_stock",), None, "magasin"),
}
ACTIONS = {"linge": LINGE, "equipement": DURABLE, "mobilier": DURABLE}
A_EXPLIQUER = ("endommager", "reparation", "indisponible", "manquer")


# ── Lieux ──
def nom_lieu(b):
    if b.piece_id:
        return f"{b.piece.code}{f' {b.piece.nom}' if b.piece.nom else ''}"
    if b.appartement_id:
        return f"Appartement {b.appartement.code}"
    if b.niveau_id:
        return f"{b.niveau}, {b.niveau.batiment.nom}"
    if b.batiment_id:
        return b.batiment.nom
    return b.emplacement.nom if b.emplacement_id else ""


def lire_lieu(valeur):
    """« piece:12 », « appartement:3 », « niveau:2 », « batiment:1 » ou « emplacement:4 » → {champ: objet}, les autres à None."""
    genre, _, pk = str(valeur or "").partition(":")
    if genre == "emplacement":
        o = trouver_emplacement(pk)
        if not o.actif:
            raise MouvementRefuse(f"L'emplacement « {o.nom} » n'est plus utilisé.")
    else:
        o = ESPACES[genre].objects.filter(pk=pk).first() if genre in ESPACES and pk.isdigit() else None
        if not o:
            raise MouvementRefuse("Choisissez un lieu.")
        if not getattr(o, "actif", True):
            raise MouvementRefuse("Ce lieu n'est plus en service.")
    return {**dict.fromkeys(CHAMPS_LIEU), genre: o}


def _poser(b, lieu):
    for k, v in lieu.items():
        setattr(b, k, v)


def dans_batiment(bat):
    return BienGH.objects.filter(Q(batiment=bat) | Q(niveau__batiment=bat) | Q(appartement__niveau__batiment=bat) | Q(piece__appartement__niveau__batiment=bat))


def dans_appartement(a):
    return BienGH.objects.filter(Q(appartement=a) | Q(piece__appartement=a))


def suivis_par_article():
    """{article: {total, disponibles}} : pièces suivies à l'unité, en plus du stock compté."""
    qs = BienGH.objects.exclude(article=None).exclude(statut__in=HORS_PARC).order_by().values_list("article")
    return {a: {"total": t, "disponibles": d} for a, t, d in qs.annotate(t=Count("id"), d=Count("id", filter=Q(statut__in=("disponible", "en_stock"), manquant_depuis=None)))}


# ── Droits et actions possibles ──
def _agit(droits):
    return bool(droits & {"gerer", "delivrer"})


def actions_de(b, droits, en_reforme=False):
    """Ce que CETTE personne peut faire de CET objet maintenant."""
    if b.statut in HORS_PARC or en_reforme or not _agit(droits):
        return []
    if b.manquant_depuis:
        return ["retrouver", "reformer"]
    return [a for a, (depart, *_) in ACTIONS[b.genre].items() if b.statut in depart] + ["manquer", "reformer"]


def en_reforme(ids=None):
    qs = ReformeBienGH.biens.through.objects.filter(reformebiengh__statut="en_attente")
    return dict((qs if ids is None else qs.filter(biengh__in=ids)).values_list("biengh", "reformebiengh"))


def _journal(b, action, user, de_statut="", de_lieu="", commentaire="", incident=None):
    return JournalBienGH(bien=b, action=action, de_statut=de_statut, statut=b.statut, de_lieu=de_lieu[:150], lieu=nom_lieu(b)[:150], etat=b.etat, commentaire=commentaire[:300], incident=incident, par=user, par_nom=_nom(user))


def _choisis(ids):
    if not isinstance(ids, list) or not ids or not all(str(i).isdigit() for i in ids):
        raise MouvementRefuse("Choisissez au moins un objet.")
    ids = sorted({int(i) for i in ids})
    if len(ids) > LOT_MAX:
        raise MouvementRefuse(f"{LOT_MAX} objets au plus à la fois.")
    l = list(BienGH.objects.select_for_update().filter(pk__in=ids).order_by("pk"))
    if len(l) != len(ids):
        raise MouvementRefuse("Un objet est introuvable.")
    return l


def _refuser_action(b, action):
    if b.manquant_depuis:
        raise MouvementRefuse(f"{b.code} est déclaré manquant : indiquez d'abord qu'il est retrouvé.")
    raise MouvementRefuse(f"Action impossible : {b.code} ({b.designation}) est « {b.get_statut_display().lower()} ».")


def _incident(valeur, b, user):
    """L'incident vient du module Maintenance (déclaré par la même personne, pour le lieu où se trouve l'objet)."""
    if valeur in (None, ""):
        return None
    from maintenance.models import Incident
    code = b.piece.code if b.piece_id else b.appartement.code if b.appartement_id else None
    i = Incident.objects.filter(pk=valeur, auteur=user, residence=code, guesthouse=True).first() if str(valeur).isdigit() and code else None
    if not i:
        raise MouvementRefuse("Cette panne ne correspond pas au lieu de l'objet.")
    return i


@transaction.atomic
def agir(donnees, user):
    """{action, biens: [id], lieu?, etat?, commentaire?, incident?} : tout ou rien. Renvoie les objets."""
    if not _agit(droits_de(user)):
        raise PasLeDroit("Votre compte n'a pas la fonction « Gérer » ou « Préparer et délivrer » dans le warehouse.")
    return appliquer(donnees, user)


@transaction.atomic
def appliquer(donnees, user):
    """agir() sans contrôle de fonction : aussi appelé à la clôture d'un inventaire, validé par ailleurs."""
    action, commentaire, etat = str(donnees.get("action") or ""), str(donnees.get("commentaire") or "").strip(), donnees.get("etat") or None
    if etat and etat not in dict(BienGH.ETATS):
        raise MouvementRefuse("État inconnu.")
    if action in A_EXPLIQUER and not commentaire:
        raise MouvementRefuse("Expliquez ce qui s'est passé.")
    biens = _choisis(donnees.get("biens"))
    bloques, lignes = en_reforme([b.pk for b in biens]), []
    cible = lire_lieu(donnees["lieu"]) if donnees.get("lieu") not in (None, "") else None
    for b in biens:
        if b.pk in bloques:
            raise MouvementRefuse(f"{b.code} est dans une demande de réforme : attendez la décision.")
        de_statut, de_lieu, incident = b.statut, nom_lieu(b), None
        if action in ("manquer", "retrouver"):
            if b.statut in HORS_PARC or bool(b.manquant_depuis) == (action == "manquer"):
                raise MouvementRefuse(f"Action impossible : {b.code} est {'déjà déclaré manquant' if b.manquant_depuis else 'présent'}.")
            b.manquant_depuis = timezone.localdate() if action == "manquer" else None
            if action == "retrouver" and cible:      # retrouvé ailleurs : il est là où on l'a trouvé
                _poser(b, cible)
                b.statut = MAGASIN[b.genre] if cible["emplacement"] and b.statut in ("affecte", "en_utilisation", "a_recuperer", *MAGASIN.values()) else "affecte" if not cible["emplacement"] and b.statut in MAGASIN.values() else b.statut
        else:
            regle = ACTIONS[b.genre].get(action)
            if not regle:
                raise MouvementRefuse(f"Cette action ne concerne pas {b.code} ({b.get_genre_display().lower()}).")
            depart, arrivee, ou = regle
            if b.manquant_depuis or b.statut not in depart:
                _refuser_action(b, action)
            if ou == "espace":
                if not cible or cible["emplacement"]:
                    raise MouvementRefuse("Choisissez le lieu : bâtiment, niveau, appartement ou pièce.")
                _poser(b, cible)
            elif ou == "magasin":
                if cible and not cible["emplacement"]:
                    raise MouvementRefuse("Choisissez un emplacement du warehouse.")
                _poser(b, cible or {**dict.fromkeys(CHAMPS_LIEU), "emplacement": emplacement_principal()})
            elif ou == "aucun":
                _poser(b, dict.fromkeys(CHAMPS_LIEU))
            incident = _incident(donnees.get("incident"), b, user) if action in ("maintenance", "reparation", "indisponible") else None
            if arrivee == "remis":
                arrivee = "en_stock" if b.emplacement_id or not nom_lieu(b) else "affecte"
            b.statut = arrivee or b.statut
            if action == "revenir":
                b.nb_cycles += 1
            if action == "endommager":
                b.etat = "abime"
        if etat:
            b.etat = etat
        b.save()
        lignes.append(_journal(b, action, user, de_statut, de_lieu, commentaire, incident))
    JournalBienGH.objects.bulk_create(lignes)
    if action == "manquer":
        prevenir_manquants(biens, commentaire, user)
    return biens


def prevenir_manquants(biens, commentaire, user):
    from evenements.models import SimpleNotification
    from .notifications import PREFIXE
    ids = [u.pk for u in comptes_ayant("gerer") if u.pk != user.pk]
    titre, texte_ = f"{PREFIXE} · Warehouse · {len(biens)} objet(s) manquant(s)", "\n".join([f"• {b}" for b in biens[:12]] + [f"{commentaire} ({_nom(user)})"])
    transaction.on_commit(lambda: [SimpleNotification.objects.create(user_id=i, titre=titre, message=texte_, type_notif="demande") for i in ids], robust=True)


def suivre_sejour(piece, moment):
    """Linge de la chambre : en utilisation à l'arrivée, à récupérer au départ. Appelé après l'enregistrement du séjour."""
    depart, action = (("affecte",), "utiliser") if moment == "arrivee" else (("affecte", "en_utilisation"), "recuperer")
    with transaction.atomic():
        lignes = []
        for b in BienGH.objects.select_for_update().filter(piece=piece, genre="linge", statut__in=depart, manquant_depuis=None).order_by("pk"):
            de, b.statut = b.statut, LINGE[action][1]
            b.save()
            x = _journal(b, action, None, de, nom_lieu(b), "Arrivée du résident" if moment == "arrivee" else "Départ du résident")
            x.par_nom = "Suivi du séjour"
            lignes.append(x)
        JournalBienGH.objects.bulk_create(lignes)
    return len(lignes)


# ── Création ──
def _date(v, quoi, passee=False):
    if v in (None, ""):
        return None
    try:
        d = v if isinstance(v, datetime.date) else datetime.date.fromisoformat(str(v)[:10])
    except ValueError:
        raise MouvementRefuse(f"{quoi} : date invalide.") from None
    if d.year < 1950 or (passee and d > timezone.localdate()):
        raise MouvementRefuse(f"{quoi} : date invalide.")
    return d


def _fiche(donnees):
    """Champs descriptifs, communs à la création et à la modification."""
    out = {}
    for k, n in (("designation", 150), ("marque", 80), ("modele", 80), ("numero_serie", 80), ("notes", 250)):
        if k in donnees:
            out[k] = " ".join(str(donnees[k] or "").split())[:n]
    if "designation" in out and not out["designation"]:
        raise MouvementRefuse("Indiquez ce que c'est.")
    if "date_acquisition" in donnees:
        out["date_acquisition"] = _date(donnees["date_acquisition"], "Date d'acquisition", passee=True)
    if "garantie_fin" in donnees:
        out["garantie_fin"] = _date(donnees["garantie_fin"], "Fin de garantie")
    if "cout_acquisition" in donnees:
        out["cout_acquisition"] = _argent(donnees["cout_acquisition"])
    if "fournisseur" in donnees:
        v = donnees["fournisseur"]
        out["fournisseur"] = FournisseurGH.objects.filter(pk=v).first() if str(v or "").isdigit() else None
        if v not in (None, "") and not out["fournisseur"]:
            raise MouvementRefuse("Fournisseur introuvable.")
    if donnees.get("etat"):
        if donnees["etat"] not in dict(BienGH.ETATS):
            raise MouvementRefuse("État inconnu.")
        out["etat"] = donnees["etat"]
    return out


def _numero_libre(serie, sauf=None):
    x = BienGH.objects.filter(numero_serie__iexact=serie).exclude(pk=sauf).exclude(statut="annule").first() if serie else None
    if x:
        raise MouvementRefuse(f"Ce numéro de série est déjà celui de {x.code} ({x.designation}).")


def _nombre(v):
    n = en_decimal(v, 0)
    if not n or n > LOT_MAX:
        raise MouvementRefuse(f"Indiquez un nombre entre 1 et {LOT_MAX}.")
    return int(n)


def _ajouter(n, genre, lieu, champs, user, action, commentaire="", cle=None, **liens):
    statut = MAGASIN[genre] if lieu["emplacement"] else "affecte"
    biens = []
    for i in range(n):
        b = BienGH(genre=genre, statut=statut, cle=cle if not i else None, **champs, **liens)
        _poser(b, lieu)
        b.save()
        b.code = f"{BienGH.PREFIXES[genre]}-{b.pk:05d}"
        b.save(update_fields=["code"])
        biens.append(b)
    JournalBienGH.objects.bulk_create([_journal(b, action, user, commentaire=commentaire) for b in biens])
    return biens


def _deja(cle, user):
    """Même saisie envoyée deux fois : les objets déjà créés ce coup-là."""
    b = BienGH.objects.filter(cle=cle).first() if cle else None
    if not b:
        return None
    premier = b.journal.order_by("id").first()
    return list(BienGH.objects.filter(journal__action=premier.action, journal__par=user, pk__gte=b.pk, genre=b.genre, designation=b.designation, date_creation__lte=b.date_creation + datetime.timedelta(minutes=1)).distinct().order_by("pk")[:LOT_MAX])


def creer(donnees, user):
    """Objet qui n'est PAS dans le stock compté (meubles déjà en place, par exemple). {genre, designation, quantite?, lieu, …}"""
    if "gerer" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Gérer » dans le warehouse.")
    genre, cle = donnees.get("genre"), str(donnees.get("cle") or "")[:64] or None
    if genre not in dict(BienGH.GENRES):
        raise MouvementRefuse("Choisissez : linge, équipement ou mobilier.")
    n, champs = _nombre(donnees.get("quantite") or 1), _fiche({"designation": "", **donnees})
    if n > 1 and champs.get("numero_serie"):
        raise MouvementRefuse("Un numéro de série ne va qu'avec un seul objet.")
    _numero_libre(champs.get("numero_serie"))
    lieu = lire_lieu(donnees.get("lieu"))
    try:
        with transaction.atomic():
            return _ajouter(n, genre, lieu, champs, user, "creer", cle=cle), True
    except IntegrityError:
        connus = _deja(cle, user)
        if connus:
            return connus, False
        raise


def identifier(donnees, user):
    """Pièces du stock compté → objets suivis. {article, quantite, genre, emplacement?, date_acquisition?, fournisseur?, etat?, cle?}"""
    if "gerer" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Gérer » dans le warehouse.")
    genre, cle = donnees.get("genre"), str(donnees.get("cle") or "")[:64] or None
    if genre not in dict(BienGH.GENRES):
        raise MouvementRefuse("Choisissez : linge, équipement ou mobilier.")
    connus = _deja(cle, user)
    if connus:
        return connus, False
    art = ArticleStockGH.objects.filter(pk=donnees.get("article") if str(donnees.get("article") or "").isdigit() else None).first()
    if not art:
        raise MouvementRefuse("Article introuvable.")
    if art.fractionnable:
        raise MouvementRefuse(f"« {art.nom} » se pèse ou se mesure : il ne se suit pas pièce par pièce.")
    n = _nombre(donnees.get("quantite"))
    champs = _fiche({k: v for k, v in donnees.items() if k in ("marque", "modele", "date_acquisition", "garantie_fin", "fournisseur", "etat", "notes")})
    with transaction.atomic():
        m = enregistrer(art.pk, "sortie", n, user, "suivi_unite", emplacement=donnees.get("emplacement"), cle=f"suivi-{cle}"[:64] if cle else None, commentaire="Passé en suivi à l'unité")
        if getattr(m, "deja", False):      # double envoi arrivé pendant l'enregistrement du premier
            return list(m.biens.order_by("pk")), False
        cout = m.cout_unitaire.quantize(Decimal("0.01")) if m.cout_unitaire else None
        return _ajouter(n, genre, {**dict.fromkeys(CHAMPS_LIEU), "emplacement": m.emplacement}, {"designation": art.nom, **champs}, user, "identifier", commentaire=f"Sorti du stock compté ({m.numero})", cle=cle,
                        article=art, mouvement=m, cout_acquisition=cout), True


def annuler_identification(m, justification, user):
    """Annulation du mouvement depuis le journal du stock : les fiches créées par erreur sont annulées, si elles n'ont pas servi."""
    biens = list(BienGH.objects.select_for_update().filter(mouvement=m).order_by("pk"))
    for b in biens:
        if b.journal.count() > 1 or en_reforme([b.pk]):
            raise MouvementRefuse(f"{b.code} a déjà été utilisé : cette mise en suivi ne s'annule plus.")
    for b in biens:
        de, b.statut = b.statut, "annule"
        lieu = nom_lieu(b)
        _poser(b, dict.fromkeys(CHAMPS_LIEU))
        b.save()
        _journal(b, "annuler", user, de, lieu, justification).save()


@transaction.atomic
def modifier(pk, donnees, user):
    """Description seulement. Le lieu et le statut ne changent que par une action."""
    if "gerer" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Gérer » dans le warehouse.")
    b = BienGH.objects.select_for_update().get(pk=pk)
    if b.statut in HORS_PARC:
        raise MouvementRefuse("Cette fiche est close.")
    champs = _fiche(donnees)
    _numero_libre(champs.get("numero_serie"), sauf=b.pk)
    for k, v in champs.items():
        setattr(b, k, v)
    b.save()
    return b


# ── Réforme ──
@transaction.atomic
def demander_reforme(donnees, user):
    if not _agit(droits_de(user)):
        raise PasLeDroit("Votre compte n'a pas la fonction nécessaire dans le warehouse.")
    motif = str(donnees.get("motif") or "").strip()[:250]
    if not motif:
        raise MouvementRefuse("Indiquez pourquoi ces objets sont réformés.")
    biens = _choisis(donnees.get("biens"))
    pris = en_reforme([b.pk for b in biens])
    for b in biens:
        if b.statut in HORS_PARC or b.pk in pris:
            raise MouvementRefuse(f"{b.code} est déjà {'dans une demande de réforme' if b.pk in pris else b.get_statut_display().lower()}.")
    r = ReformeBienGH.objects.create(motif=motif, demandeur=user, demandeur_nom=_nom(user))
    r.biens.set(biens)
    JournalBienGH.objects.bulk_create([_journal(b, "demander_reforme", user, b.statut, nom_lieu(b), f"{r.numero}. {motif}") for b in biens])
    _prevenir(comptes_ayant("valider", sauf=user), r, "Réforme à valider :", f"{_nom(user)} demande la réforme de {len(biens)} objet(s).\n" + "\n".join(f"• {b}" for b in biens[:12]) + f"\n{motif}")
    return r


def actions_reforme(r, user, droits=None):
    droits = droits_de(user) if droits is None else droits
    if r.statut != "en_attente":
        return []
    return ["annuler"] if r.demandeur_id == user.pk else ["valider", "rejeter"] if "valider" in droits else []


@transaction.atomic
def decider_reforme(pk, action, donnees, user):
    ids = list(ReformeBienGH.biens.through.objects.filter(reformebiengh=pk).order_by("biengh").values_list("biengh", flat=True))
    biens = list(BienGH.objects.select_for_update().filter(pk__in=ids).order_by("pk"))      # les objets d'abord, comme partout
    r = ReformeBienGH.objects.select_for_update().get(pk=pk)
    if action not in actions_reforme(r, user):
        if r.statut == "en_attente" and r.demandeur_id == user.pk:
            raise PasLeDroit("Vous ne pouvez pas valider votre propre demande de réforme : une autre personne doit le faire.")
        if r.statut == "en_attente":
            raise PasLeDroit("Votre compte n'a pas la fonction « Valider » dans le warehouse.")
        raise MouvementRefuse(f"Cette demande est déjà « {r.get_statut_display().lower()} ».")
    raison = str(donnees.get("raison") or "").strip()[:250]
    if action == "rejeter" and not raison:
        raise MouvementRefuse("Indiquez pourquoi la réforme est rejetée.")
    r.statut, r.raison, r.decideur_nom, r.decidee_le = {"valider": "validee", "rejeter": "rejetee", "annuler": "annulee"}[action], raison, _nom(user), timezone.now()
    r.save()
    lignes = []
    for b in biens:
        de, lieu = b.statut, nom_lieu(b)
        if action == "valider":
            b.statut, b.manquant_depuis = "reforme", None
            _poser(b, dict.fromkeys(CHAMPS_LIEU))
            b.save()
        lignes.append(_journal(b, f"{action}_reforme", user, de, lieu, f"{r.numero}{f'. {raison}' if raison else ''}"))
    JournalBienGH.objects.bulk_create(lignes)
    if action != "annuler":
        _prevenir([r.demandeur], r, "Réforme validée :" if action == "valider" else "Réforme rejetée :", f"Par {_nom(user)}.{f' {raison}' if raison else ''}")
    return r
