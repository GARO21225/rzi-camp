"""Inventaires du warehouse (lot 5) : SEUL endroit qui change le statut d'un inventaire ou une ligne comptée.

Circuit : comptage en cours → à valider → clôturé (ou renvoyé au comptage) ; annulé tant qu'il n'est pas clôturé.
- Le magasin reste ouvert. La quantité du journal est figée au moment où CHAQUE ligne est comptée ; la clôture applique l'écart, donc ce
  qui entre ou sort après le comptage n'est pas perdu.
- Celui qui compte ne voit pas la quantité attendue avant d'avoir saisi la sienne.
- Celui qui valide n'a ni compté ni envoyé cet inventaire.
- Une ligne pas comptée ne change rien au stock. Un écart doit être expliqué.
- Deux inventaires ouverts ne comptent jamais la même chose, et un stock rectifié entre-temps se recompte.
Verrous : l'inventaire, puis les objets, puis les articles, chacun par identifiant."""
import datetime
from decimal import Decimal

from django.contrib.auth.models import User
from django.db import IntegrityError, transaction
from django.db.models import Count, F, Q
from django.utils import timezone

from . import biens as _biens
from .reglages import reglage
from .demandes_stock import PasLeDroit
from .droits_warehouse import comptes_ayant, droits_de
from .lots import dans_lot, quantites, sans_date, trouver_lot
from .models import ArticleStockGH, BienGH, CategorieGH, FamilleGH, InventaireGH, LigneInventaireGH, StockEmplacementGH
from .warehouse import MouvementRefuse, _nom, _quantite, corrige_depuis, emplacement_principal, enregistrer, nombre, trouver_emplacement

OUVERTS = ("en_cours", "a_valider")
ZERO = Decimal(0)
MAX_LIGNES = 5000


def _etape(i, action, user, detail=""):
    i.etapes = [*i.etapes, {"action": action, "par": _nom(user), "le": timezone.now().isoformat(), "detail": detail[:300]}]


def _prevenir(comptes, i, sujet, message):
    from evenements.models import SimpleNotification
    from .notifications import PREFIXE
    ids = sorted({u.pk for u in comptes if u})
    titre = f"{PREFIXE} · Warehouse · {sujet} {i.numero}"[:200]
    transaction.on_commit(lambda: [SimpleNotification.objects.create(user_id=k, titre=titre, message=message, type_notif="demande") for k in ids], robust=True)


# ── Périmètre ──
def _stock(articles=None, emplacement=None):
    """[(article, emplacement, lot)] de tout ce qui a une quantité."""
    qs = StockEmplacementGH.objects.filter(quantite__gt=0)
    qs = qs if articles is None else qs.filter(article__in=articles)
    qs = qs if emplacement is None else qs.filter(emplacement=emplacement)
    lots, suivis = {}, set(ArticleStockGH.objects.filter(par_lot=True).values_list("pk", flat=True))
    if suivis:
        from .models import LotStockGH
        article = dict(LotStockGH.objects.values_list("pk", "article"))
        for (lot, e), q in quantites().items():
            if q > 0:
                lots.setdefault((article[lot], e), []).append(lot)
        for k in sans_date():
            lots.setdefault(k, []).append(None)
    return [(a, e, lot) for a, e in qs.order_by("emplacement__nom", "article__nom").values_list("article", "emplacement") for lot in (lots.get((a, e)) or [None])]


def _du_parc():
    return BienGH.objects.exclude(statut__in=_biens.HORS_PARC).filter(manquant_depuis=None).select_related("emplacement", "batiment", "niveau__batiment", "appartement", "piece")


def _perimetre(donnees):
    """(nom, lieu, lignes d'articles, objets)."""
    genre, avec_lieu = donnees.get("perimetre"), ~Q(emplacement=None, batiment=None, niveau=None, appartement=None, piece=None)
    if genre == "general":
        return "Tout le warehouse, linge, équipements et meubles", "", _stock(), list(_du_parc().filter(avec_lieu))
    if genre == "famille":
        f = FamilleGH.objects.filter(pk=donnees.get("famille")).first() if str(donnees.get("famille") or "").isdigit() else None
        if not f:
            raise MouvementRefuse("Choisissez une famille.")
        q = Q(pk__in=[])
        for n in CategorieGH.objects.filter(famille=f).values_list("nom", flat=True):
            q |= Q(categorie__iexact=n)
        arts = list(ArticleStockGH.objects.filter(q).values_list("pk", flat=True))
        return f.nom, "", _stock(arts), list(_du_parc().filter(avec_lieu, article__in=arts))
    if genre == "emplacement":
        e = trouver_emplacement(donnees.get("emplacement"))
        return e.nom, f"emplacement:{e.pk}", _stock(emplacement=e.pk), list(_du_parc().filter(emplacement=e))
    if genre == "articles":
        ids = donnees.get("articles")
        if not isinstance(ids, list) or not ids or not all(str(x).isdigit() for x in ids):
            raise MouvementRefuse("Choisissez au moins un article.")
        arts = list(ArticleStockGH.objects.filter(pk__in=ids, actif=True).order_by("nom"))
        l = _stock([a.pk for a in arts])
        vides = [(a.pk, a.emplacement_id or emplacement_principal().pk, None) for a in arts if a.pk not in {x[0] for x in l}]
        return f"{len(arts)} article(s) : {', '.join(a.nom for a in arts[:4])}"[:150], "", l + vides, []
    if genre == "lieu":
        lieu = _biens.lire_lieu(donnees.get("lieu"))
        k, o = next((k, o) for k, o in lieu.items() if o)
        filtre = {"batiment": lambda: _biens.dans_batiment(o), "appartement": lambda: _biens.dans_appartement(o)}.get(k, lambda: BienGH.objects.filter(**{k: o}))()
        vide = BienGH(**{k: o})
        return _biens.nom_lieu(vide)[:150], f"{k}:{o.pk}", [], list(_du_parc().filter(pk__in=filtre.values("pk")))
    raise MouvementRefuse("Choisissez ce qu'il faut compter.")


def candidats():
    """Comptes qui peuvent compter : ceux qui ont une fonction dans le warehouse."""
    from .models import FonctionWarehouseGH
    from accounts.perimetres import comptes_admin_guesthouse, comptes_super_admin
    ids = {*comptes_admin_guesthouse().values_list("pk", flat=True), *FonctionWarehouseGH.objects.values_list("user_id", flat=True), *comptes_super_admin().values_list("pk", flat=True)}
    return [u for u in User.objects.filter(pk__in=ids, is_active=True).order_by("last_name", "first_name") if droits_de(u)]


def _agents(ids):
    if not isinstance(ids, list) or not ids:
        raise MouvementRefuse("Choisissez au moins une personne pour compter.")
    l = [u for u in candidats() if u.pk in {int(i) for i in ids if str(i).isdigit()}]
    if not l:
        raise MouvementRefuse("Choisissez au moins une personne pour compter.")
    return l


def _deja_ouvert(cles, ids, sauf=None):
    """Numéro d'un inventaire ouvert qui compte déjà une de ces lignes."""
    qs = LigneInventaireGH.objects.filter(inventaire__statut__in=OUVERTS).exclude(inventaire=sauf)
    x = qs.filter(bien__in=ids).select_related("inventaire").first()
    if x:
        return x.inventaire.numero
    cles = set(cles)
    for a, e, lot, i in qs.filter(article__in={c[0] for c in cles}).values_list("article", "emplacement", "lot", "inventaire"):
        if (a, e, lot) in cles:
            return InventaireGH(pk=i).numero
    return None


def creer(donnees, user):
    """{perimetre, famille? emplacement? articles? lieu?, agents: [id], cle?}"""
    if "gerer" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Gérer » dans le warehouse.")
    cle = str(donnees.get("cle") or "")[:64] or None
    connu = InventaireGH.objects.filter(cle=cle, createur=user).first() if cle else None
    if connu:
        return connu, False
    nom, lieu, l, objets = _perimetre(donnees)
    if not l and not objets:
        raise MouvementRefuse(f"Il n'y a rien à compter dans « {nom} ».")
    if len(l) + len(objets) > MAX_LIGNES:
        raise MouvementRefuse(f"{len(l) + len(objets)} lignes à compter : partagez par famille ou par emplacement.")
    agents = _agents(donnees.get("agents"))
    try:
        with transaction.atomic():
            i = InventaireGH.objects.create(perimetre=donnees["perimetre"], perimetre_nom=nom, lieu=lieu, createur=user, createur_nom=_nom(user), cle=cle)
            occupe = _deja_ouvert(l, [b.pk for b in objets], sauf=i)
            if occupe:
                raise MouvementRefuse(f"{occupe} compte déjà une partie de ces articles ou objets : terminez-le ou annulez-le d'abord.")
            i.agents.set(agents)
            LigneInventaireGH.objects.bulk_create([*(LigneInventaireGH(inventaire=i, article_id=a, emplacement_id=e, lot_id=lot) for a, e, lot in l),
                                                   *(LigneInventaireGH(inventaire=i, bien=b, attendu=_biens.nom_lieu(b)[:150]) for b in objets)])
            _etape(i, "cree", user, f"{len(l) + len(objets)} lignes. À compter par {', '.join(_nom(u) for u in agents)}")
            i.save()
            _prevenir([u for u in agents if u.pk != user.pk], i, "Inventaire à compter :", f"{nom}. {len(l) + len(objets)} lignes.")
            return i, True
    except IntegrityError:
        connu = InventaireGH.objects.filter(cle=cle, createur=user).first() if cle else None
        if connu:
            return connu, False
        raise


# ── Droits ──
def est_agent(i, user):
    return any(u.pk == user.pk for u in i.agents.all())


def a_participe(i, user):
    return i.soumis_par_id == user.pk or i.lignes.filter(compte_par=user).exists()


def actions_possibles(i, user, droits=None):
    droits = droits_de(user) if droits is None else droits
    compte, out = est_agent(i, user) or "gerer" in droits, []
    if i.statut == "en_cours" and compte:
        out += ["compter", "ajouter", "soumettre"]
    if i.statut == "a_valider" and "valider" in droits and not a_participe(i, user):
        out += ["valider"]
    if i.statut == "a_valider" and ("valider" in droits or "gerer" in droits):
        out += ["renvoyer"]
    if i.statut in OUVERTS and "gerer" in droits:
        out += ["annuler"]
    if i.statut == "en_cours" and "gerer" in droits:
        out += ["agents"]
    return out


def _ouvrir(pk, user, action):
    i = InventaireGH.objects.select_for_update().get(pk=pk)
    if action not in actions_possibles(i, user):
        if action == "valider" and i.statut == "a_valider" and "valider" in droits_de(user):
            raise PasLeDroit("Vous avez participé à ce comptage : une autre personne doit le valider.")
        if i.statut in OUVERTS and (action != "valider" or i.statut == "a_valider") and not (action in ("compter", "ajouter", "soumettre", "agents") and i.statut == "a_valider"):
            raise PasLeDroit("Votre compte ne peut pas faire cela sur cet inventaire.")
        raise MouvementRefuse(f"Action impossible : {i.numero} est « {i.get_statut_display().lower()} ».")
    return i


# ── Comptage ──
def _compter(l, quantite, user):
    """Écrit la quantité et fige celle du journal au même instant, article verrouillé."""
    if l.bien_id:
        q = str(quantite)
        if q not in ("0", "1"):
            raise MouvementRefuse("Indiquez présent ou absent.")
        l.comptee, l.theorique = Decimal(q), Decimal(1 if l.prevu else 0)
    else:
        art = ArticleStockGH.objects.select_for_update().get(pk=l.article_id)
        l.comptee, l.theorique = _quantite(art, "correction", quantite), dans_lot(art, l.lot, l.emplacement_id)
    l.nb_comptages, l.compte_par, l.compte_par_nom, l.compte_le = l.nb_comptages + 1, user, _nom(user), timezone.now()


@transaction.atomic
def compter(pk, donnees, user):
    """{lignes: [{id, quantite?, justification?}]}. quantite null = effacer ce comptage. Renvoie les lignes changées."""
    i = _ouvrir(pk, user, "compter")
    saisies = donnees.get("lignes")
    if not isinstance(saisies, list) or not saisies or len(saisies) > 500 or not all(isinstance(s, dict) and str(s.get("id") or "").isdigit() for s in saisies):
        raise MouvementRefuse("Comptage invalide.")
    par_id = {int(s["id"]): s for s in saisies}
    lignes = list(i.lignes.select_related("lot").filter(pk__in=par_id).order_by("article_id", "pk"))
    if len(lignes) != len(par_id):
        raise MouvementRefuse("Une ligne n'appartient pas à cet inventaire. Rouvrez-le.")
    for l in lignes:
        s = par_id[l.pk]
        if "quantite" in s:
            if s["quantite"] in (None, ""):
                l.comptee = l.theorique = l.compte_par = l.compte_le = None
                l.compte_par_nom = ""
            else:
                _compter(l, s["quantite"], user)
        if "justification" in s:
            l.justification = str(s["justification"] or "").strip()[:250]
        l.save()
    return i, [l.pk for l in lignes]


@transaction.atomic
def ajouter(pk, donnees, user):
    """Trouvé sur place mais absent de la liste. {code} (étiquette) ou {article, emplacement?, lot?}, quantite pour un article."""
    i = _ouvrir(pk, user, "ajouter")
    code = str(donnees.get("code") or "").strip().upper()
    b = BienGH.objects.filter(code__iexact=code).first() if code else None
    if b:
        l = i.lignes.filter(bien=b).first()
        if not l:
            if b.statut in _biens.HORS_PARC:
                raise MouvementRefuse(f"{b.code} ({b.designation}) est « {b.get_statut_display().lower()} » : mettez-le de côté et prévenez le responsable.")
            occupe = _deja_ouvert([], [b.pk], sauf=i)
            if occupe:
                raise MouvementRefuse(f"{b.code} est déjà dans {occupe}.")
            l = LigneInventaireGH(inventaire=i, bien=b, prevu=False, attendu=_biens.nom_lieu(b)[:150])
        _compter(l, 1, user)
        l.save()
        return i, [l.pk]
    art = ArticleStockGH.objects.filter(**({"code__iexact": code} if code else {"pk": donnees.get("article") if str(donnees.get("article") or "").isdigit() else 0})).first()
    if not art or not art.actif:
        raise MouvementRefuse(f"Code « {code} » inconnu." if code else "Article introuvable ou retiré du catalogue.")
    if i.perimetre == "lieu":
        raise MouvementRefuse(f"« {art.nom} » est un article du stock : cet inventaire ne compte que les objets suivis à l'unité.")
    if i.perimetre == "emplacement":
        e = trouver_emplacement(i.lieu.split(":")[1])
    else:
        e = trouver_emplacement(donnees["emplacement"]) if donnees.get("emplacement") not in (None, "") else art.emplacement or emplacement_principal()
    lot = trouver_lot(art, donnees.get("lot"))
    l = i.lignes.filter(article=art, emplacement=e, lot=lot).first()
    if l:
        raise MouvementRefuse(f"« {art.nom} » est déjà dans la liste.")
    occupe = _deja_ouvert([(art.pk, e.pk, lot.pk if lot else None)], [], sauf=i)
    if occupe:
        raise MouvementRefuse(f"« {art.nom} » est déjà compté dans {occupe}.")
    l = LigneInventaireGH(inventaire=i, article=art, emplacement=e, lot=lot, prevu=False)
    if donnees.get("quantite") not in (None, ""):
        _compter(l, donnees["quantite"], user)
    l.save()
    return i, [l.pk]


@transaction.atomic
def soumettre(pk, donnees, user):
    """{explication?, incomplet?} : l'explication s'applique aux écarts qui n'en ont pas."""
    i = _ouvrir(pk, user, "soumettre")
    n = i.lignes.aggregate(total=Count("id"), restent=Count("id", filter=Q(comptee=None)))
    if n["restent"] == n["total"]:
        raise MouvementRefuse("Rien n'a encore été compté.")
    if n["restent"] and not donnees.get("incomplet"):
        raise MouvementRefuse(f"{n['restent']} ligne(s) pas encore comptée(s).")
    explication = str(donnees.get("explication") or "").strip()[:250]
    ecarts = i.lignes.exclude(comptee=None).exclude(comptee=F("theorique"))
    muets = ecarts.filter(justification="")
    if muets.exists():
        if not explication:
            raise MouvementRefuse(f"{muets.count()} écart(s) sans explication.")
        muets.update(justification=explication)
    i.statut, i.soumis_par = "a_valider", user
    _etape(i, "soumis", user, f"{ecarts.count()} écart(s)" + (f", {n['restent']} ligne(s) pas comptée(s)" if n["restent"] else ""))
    i.save()
    _prevenir([u for u in comptes_ayant("valider", sauf=user) if not a_participe(i, u)], i, "Inventaire à valider :", f"{i.perimetre_nom}. {ecarts.count()} écart(s). Envoyé par {_nom(user)}.")
    return i


@transaction.atomic
def renvoyer(pk, donnees, user):
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez ce qu'il faut recompter.")
    i = _ouvrir(pk, user, "renvoyer")
    i.statut, i.soumis_par = "en_cours", None
    _etape(i, "renvoye", user, raison)
    i.save()
    _prevenir([u for u in i.agents.all() if u.pk != user.pk], i, "Inventaire à recompter :", f"{_nom(user)} : {raison}")
    return i


@transaction.atomic
def annuler(pk, donnees, user):
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi l'inventaire est annulé.")
    i = _ouvrir(pk, user, "annuler")
    i.statut = "annule"
    _etape(i, "annule", user, raison)
    i.save()
    _prevenir([u for u in i.agents.all() if u.pk != user.pk], i, "Inventaire annulé :", f"{_nom(user)} : {raison}")
    return i


@transaction.atomic
def agents(pk, donnees, user):
    i = _ouvrir(pk, user, "agents")
    l, avant = _agents(donnees.get("agents")), set(i.agents.values_list("pk", flat=True))
    i.agents.set(l)
    _etape(i, "agents", user, ", ".join(_nom(u) for u in l))
    i.save()
    _prevenir([u for u in l if u.pk not in avant and u.pk != user.pk], i, "Inventaire à compter :", i.perimetre_nom)
    return i


# ── Clôture ──
def _regler_objets(i, user):
    """Absent → déclaré manquant ; trouvé en plus → sa fiche est remise là où il est. Renvoie ce qui n'a pas pu être réglé."""
    a_voir, absents = [], []
    lignes = list(i.lignes.exclude(bien=None).exclude(comptee=None).order_by("bien_id"))
    objets = {b.pk: b for b in BienGH.objects.select_for_update().filter(pk__in=[l.bien_id for l in lignes]).order_by("pk")}
    reformes = _biens.en_reforme(list(objets))
    for l in lignes:
        b = objets[l.bien_id]
        if b.statut in _biens.HORS_PARC:
            continue
        if not l.comptee:
            if b.manquant_depuis:
                continue
            if b.pk in reformes or b.journal.filter(le__gt=i.date_creation).exists():      # déplacé pendant l'inventaire : on ne conclut rien
                a_voir.append(f"{b.code} absent, mais sa fiche a changé pendant l'inventaire")
            else:
                absents.append((b, l.justification))
            continue
        ailleurs = i.lieu and not l.prevu and not _au_lieu(b, i.lieu)
        if not b.manquant_depuis and not ailleurs:
            continue
        if b.pk in reformes:
            a_voir.append(f"{b.code} trouvé, mais dans une demande de réforme")
            continue
        action = "retrouver" if b.manquant_depuis else next((a for a in (("ranger", "deplacer", "revenir") if i.lieu.startswith("emplacement:") else ("affecter",)) if b.statut in _biens.ACTIONS[b.genre].get(a, ((),))[0]), None)
        if not action:
            a_voir.append(f"{b.code} trouvé ici alors qu'il est « {b.get_statut_display().lower()} »")
            continue
        _biens.appliquer({"action": action, "biens": [b.pk], "lieu": i.lieu or None, "commentaire": f"Trouvé à l'inventaire {i.numero}"}, user)
    for texte_ in dict.fromkeys(j for _, j in absents):
        _biens.appliquer({"action": "manquer", "biens": [b.pk for b, j in absents if j == texte_], "commentaire": f"Absent à l'inventaire {i.numero} : {texte_}"[:250]}, user)
    return a_voir


def _au_lieu(b, lieu):
    k, _, pk = lieu.partition(":")
    if k == "appartement" and b.piece_id:
        return b.piece.appartement_id == int(pk)
    if k == "batiment":
        return _biens.dans_batiment(int(pk)).filter(pk=b.pk).exists()
    return getattr(b, f"{k}_id") == int(pk)


@transaction.atomic
def valider(pk, donnees, user):
    """Clôture : les écarts deviennent des corrections du journal. Tout ou rien."""
    i = _ouvrir(pk, user, "valider")
    a_voir = _regler_objets(i, user)
    lignes = list(i.lignes.filter(bien=None).exclude(comptee=None).select_related("emplacement", "lot").order_by("article_id", "pk"))
    ecarts = [l for l in lignes if l.comptee != l.theorique]
    arts = {a.pk: a for a in ArticleStockGH.objects.select_for_update().filter(pk__in={l.article_id for l in lignes}).order_by("pk")}
    refaits = sorted({arts[l.article_id].nom for l in ecarts if corrige_depuis(l.article_id, l.emplacement_id, l.lot_id, l.compte_le)})
    if refaits:
        raise MouvementRefuse(f"Le stock a été corrigé depuis le comptage : {', '.join(refaits[:6])}. Renvoyez l'inventaire pour les recompter.")
    for l in ecarts:
        a, ecart = arts[l.article_id], l.comptee - l.theorique
        if not a.actif:
            raise MouvementRefuse(f"« {a.nom} » a été retiré du catalogue. Remettez-le au catalogue, puis validez.")
        ici = StockEmplacementGH.objects.filter(article=a, emplacement=l.emplacement).values_list("quantite", flat=True).first() or ZERO
        if ici + ecart < 0 or dans_lot(a, l.lot, l.emplacement_id) + ecart < 0:
            raise MouvementRefuse(f"« {a.nom} » : le stock de « {l.emplacement.nom} » a trop changé depuis le comptage. Renvoyez l'inventaire pour le recompter.")
        l.mouvement = enregistrer(a.pk, "correction", ici + ecart, user, "inventaire", cle=f"inv{l.pk}", emplacement=l.emplacement, lot=l.lot_id, reference=i.numero,
                                  commentaire=f"{l.justification} ({i.numero}, comptage de {l.compte_par_nom})")
    for l in lignes:
        l.cout = l.mouvement.cout_unitaire if l.mouvement_id else arts[l.article_id].cmp
    LigneInventaireGH.objects.bulk_update(lignes, ["mouvement", "cout"], batch_size=500)
    i.statut, i.cloture_le = "cloture", timezone.now()
    _etape(i, "cloture", user, f"{len(ecarts)} correction(s) de stock" + (f". À vérifier : {' ; '.join(a_voir)}" if a_voir else ""))
    i.save()
    _prevenir([u for u in [i.createur, i.soumis_par] if u and u.pk != user.pk], i, "Inventaire clôturé :", f"Par {_nom(user)}. {len(ecarts)} correction(s) de stock." + ("\nÀ vérifier :\n" + "\n".join(f"• {x}" for x in a_voir[:12]) if a_voir else ""))
    return i


ACTIONS = {"soumettre": soumettre, "valider": valider, "renvoyer": renvoyer, "annuler": annuler, "agents": agents}


# ── Lecture ──
def bilan(i):
    """Écarts d'un inventaire, en quantités et en valeur (au coût moyen ; sans coût connu : compté à part)."""
    out = {"lignes": 0, "comptees": 0, "ecarts": 0, "moins": ZERO, "plus": ZERO, "sans_cout": 0, "absents": 0}
    for bien, theo, compte, cout, cmp in i.lignes.values_list("bien", "theorique", "comptee", "cout", "article__cmp"):
        out["lignes"] += 1
        if compte is None:
            continue
        out["comptees"] += 1
        e = compte - (theo or ZERO)
        if not e:
            continue
        out["ecarts"] += 1
        if bien:
            out["absents"] += e < 0
            continue
        c = cout if i.statut == "cloture" else cmp
        if c is None:
            out["sans_cout"] += 1
        else:
            out["moins" if e < 0 else "plus"] += abs(e) * c
    return {**out, "moins": round(out["moins"]), "plus": round(out["plus"])}


def rappeler_inventaires():
    """Planificateur, une fois par jour dès 8 h : UN récapitulatif par personne des inventaires qui attendent depuis le délai réglé."""
    from django.core.cache import cache
    from evenements.models import SimpleNotification
    from .notifications import PREFIXE
    m = timezone.localtime()
    if m.hour < reglage("gh_heure_rappels") or not cache.add(f"gh_inventaires_{m.date().isoformat()}", 1, 26 * 3600):
        return 0
    a_dire = {}
    for i in InventaireGH.objects.filter(statut__in=OUVERTS, date_creation__lt=m - datetime.timedelta(days=reglage("gh_jours_rappel_inventaire"))).prefetch_related("agents"):
        for u in (i.agents.all() if i.statut == "en_cours" else [u for u in comptes_ayant("valider") if not a_participe(i, u)]):
            a_dire.setdefault(u.pk, []).append(f"• {i.numero}, {i.perimetre_nom} : {i.get_statut_display().lower()}")
    for u, l in a_dire.items():
        SimpleNotification.objects.create(user_id=u, titre=f"{PREFIXE} · Warehouse · Inventaires en attente ({len(l)})", message="\n".join(l[:12]), type_notif="demande")
    return len(a_dire)


def ligne_json(l):
    compte = l.comptee is not None
    ecart = l.comptee - (l.theorique or ZERO) if compte else None
    base = {"id": l.pk, "prevu": l.prevu, "comptee": nombre(l.comptee), "theorique": nombre(l.theorique) if compte else None, "ecart": nombre(ecart), "nb_comptages": l.nb_comptages, "par": l.compte_par_nom, "le": l.compte_le, "justification": l.justification}
    if l.bien_id:
        return {**base, "bien": l.bien_id, "code": l.bien.code, "nom": l.bien.designation, "genre": l.bien.genre, "ou": l.attendu, "manquant": bool(l.bien.manquant_depuis)}
    c = l.cout if l.inventaire.statut == "cloture" else l.article.cmp
    return {**base, "article": l.article_id, "code": l.article.code, "nom": l.article.nom, "reference": l.article.reference, "unite": l.article.unite, "fractionnable": l.article.fractionnable, "ou": l.emplacement.nom,
            "lot": f"{l.lot.code}, {l.lot.peremption:%d/%m/%Y}" if l.lot else "sans date" if l.article.par_lot else "", "valeur": round(ecart * c) if ecart and c is not None else None, "mouvement": l.mouvement.numero if l.mouvement_id else ""}


