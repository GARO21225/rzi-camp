"""Préparation des chambres et contrôle au départ (lot 4) : relie un séjour au warehouse, sans jamais toucher au stock directement.

- Articles comptés : UNE demande de sortie, validée par une autre personne puis remise (demandes_stock.py). Réserver ne sort rien.
- Linge et objets suivis : posés un par un dans la chambre (biens.agir).
- « Prête » : tout est remis et posé, sinon il faut dire pourquoi on passe outre.
- Au départ : le linge passe « à récupérer » tout seul ; une personne contrôle la chambre, rend au stock ce qui n'a pas servi (à son coût
  de sortie, dans son lot), déclare ce qui manque ou est abîmé, et clôture."""
import datetime
import logging
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Count, Q, Sum
from django.utils import timezone

from . import biens as _biens
from .reglages import reglage
from .demandes_stock import PasLeDroit, actions_possibles, annuler_demande, creer as creer_demande, reserves
from .droits_warehouse import comptes_ayant, droits_de
from .lots import inutilisables
from .models import ArticleStockGH, BienGH, JournalBienGH, LigneModeleGH, LignePreparationGH, ModelePreparationGH, OccupationGH, PreparationChambreGH
from .warehouse import MouvementRefuse, _nom, _quantite, en_decimal, enregistrer, nombre, texte

logger = logging.getLogger(__name__)
ZERO = Decimal(0)
PRESENTS = ("disponible", "en_stock")
RESULTATS = {"linge": {"laver": "blanchir", "plus_tard": None, "abime": "endommager", "manquant": "manquer"}, "durable": {"bon": None, "panne": "reparation", "abime": "indisponible", "manquant": "manquer"}}


def _exiger(user, *fonctions):
    if not droits_de(user) & set(fonctions or ("gerer", "delivrer")):
        raise PasLeDroit("Votre compte n'a pas la fonction nécessaire dans le warehouse.")


# ── Lignes (modèle ou préparation) ──
def lire_lignes(lignes):
    """[(article ou None, désignation, quantité, suivi)] : un article dont des pièces sont suivies à l'unité se prépare pièce par pièce."""
    if not isinstance(lignes, list) or not all(isinstance(l, dict) for l in lignes) or len(lignes) > 100:
        raise MouvementRefuse("Liste d'articles invalide.")
    out, vus = [], set()
    suivis = _biens.suivis_par_article()
    for l in lignes:
        a, des = l.get("article"), " ".join(str(l.get("designation") or "").split())[:150]
        art = ArticleStockGH.objects.filter(pk=a, actif=True).first() if str(a or "").isdigit() else None
        if a not in (None, "") and not art:
            raise MouvementRefuse("Article introuvable ou retiré du catalogue.")
        if not art and not BienGH.objects.filter(designation__iexact=des, article=None).exclude(statut__in=_biens.HORS_PARC).exists():
            raise MouvementRefuse(f"Aucun objet suivi ne s'appelle « {des} »." if des else "Choisissez un article.")
        suivi, nom = not art or art.pk in suivis, art.nom if art else des
        if nom.lower() in vus:
            raise MouvementRefuse(f"« {nom} » figure deux fois.")
        vus.add(nom.lower())
        q = _quantite(art, "sortie", l.get("quantite")) if art and not suivi else en_decimal(l.get("quantite"), 0)
        if not q or (suivi and q > 100):
            raise MouvementRefuse(f"« {nom} » : quantité invalide.")
        out.append((art, nom, q, suivi))
    return out


def ecrire_modele(m, donnees, user):
    _exiger(user, "gerer")
    nom = " ".join(str(donnees.get("nom", m.nom) or "").split())[:80]
    if not nom:
        raise MouvementRefuse("Donnez un nom à ce modèle.")
    if ModelePreparationGH.objects.filter(nom__iexact=nom).exclude(pk=m.pk).exists():
        raise MouvementRefuse(f"Un modèle s'appelle déjà « {nom} ».")
    bornes = []
    for k in ("jours_min", "jours_max"):
        v = donnees.get(k, getattr(m, k))
        v = None if v in (None, "") else en_decimal(v, 0)
        if v is not None and not 1 <= v <= 3650:
            raise MouvementRefuse("Durée invalide.")
        bornes.append(None if v is None else int(v))
    if donnees.get("jours_min") not in (None, "") and bornes[0] is None or donnees.get("jours_max") not in (None, "") and bornes[1] is None or None not in bornes and bornes[0] > bornes[1]:
        raise MouvementRefuse("Durée invalide.")
    lignes = lire_lignes(donnees["lignes"]) if "lignes" in donnees or not m.pk else None
    if lignes == []:
        raise MouvementRefuse("Ajoutez au moins un article.")
    with transaction.atomic():
        m.nom, (m.jours_min, m.jours_max) = nom, bornes
        m.consignes = str(donnees.get("consignes", m.consignes) or "").strip()[:2000]
        m.actif = bool(donnees.get("actif", m.actif))
        m.save()
        if lignes is not None:
            m.lignes.all().delete()
            LigneModeleGH.objects.bulk_create([LigneModeleGH(modele=m, article=a, designation="" if a else n, quantite=q) for a, n, q, _ in lignes])
    return m


# ── Disponibilité ──
def _objets(article, designation, statuts=PRESENTS):
    qs = BienGH.objects.filter(statut__in=statuts, manquant_depuis=None)
    return qs.filter(article=article) if article else qs.filter(article=None, designation__iexact=designation)


def disponibilites(lignes):
    """lignes : [(article, désignation, quantité, suivi)] → [{…, disponible, assez}]"""
    ids = [a.pk for a, _, _, s in lignes if a and not s]
    pris, perdus, out = reserves(ids), inutilisables(ids), []
    for a, n, q, suivi in lignes:
        dispo = Decimal(_objets(a, n).count()) if suivi else max(a.stock - pris.get(a.pk, ZERO) - perdus.get(a.pk, ZERO), ZERO)
        out.append({"article": a.pk if a else None, "designation": n, "unite": a.unite if a else "pièce", "fractionnable": bool(a and a.fractionnable and not suivi), "suivi": suivi, "quantite": nombre(q), "disponible": nombre(dispo), "assez": dispo >= q})
    return out


def duree(o):
    return (o.date_depart - o.date_arrivee).days if o.date_depart else None


def modele_propose(o):
    """Le modèle dont la durée réglée correspond au séjour ; aucun si rien n'est réglé : jamais deviné."""
    d = duree(o)
    for m in ModelePreparationGH.objects.filter(actif=True).exclude(jours_min=None, jours_max=None):
        if d is not None and (m.jours_min or 0) <= d <= (m.jours_max or 10 ** 6):
            return m
        if d is None and m.jours_max is None:      # sans date de départ : séjour long
            return m
    return None


# ── Préparation ──
def creer(donnees, user):
    """{sejour, modele?, lignes: [{article | designation, quantite}], cle?}"""
    _exiger(user)
    o = OccupationGH.objects.select_related("piece").filter(pk=donnees.get("sejour") if str(donnees.get("sejour") or "").isdigit() else None).first()
    if not o or not o.piece_id:
        raise MouvementRefuse("Séjour introuvable, ou sans chambre attribuée.")
    if o.statut not in ("prevue", "en_cours"):
        raise MouvementRefuse("Ce séjour est clos.")
    lignes = lire_lignes(donnees.get("lignes"))
    if not lignes:
        raise MouvementRefuse("Ajoutez au moins un article.")
    m = ModelePreparationGH.objects.filter(pk=donnees.get("modele") if str(donnees.get("modele") or "").isdigit() else None).first()
    try:
        with transaction.atomic():
            ancienne = PreparationChambreGH.objects.select_for_update().filter(sejour=o).first()
            if ancienne and ancienne.statut != "annulee":
                return ancienne, False
            comptes = [{"article": a.pk, "quantite": texte(q)} for a, _, q, s in lignes if not s]
            demande = creer_demande({"genre": "sortie", "motif": "consommation", "destination": o.piece.code, "justification": f"Préparation de la chambre, arrivée le {o.date_arrivee:%d/%m/%Y}", "soumettre": True, "lignes": comptes}, user)[0] if comptes else None
            p = ancienne or PreparationChambreGH(sejour=o)
            p.statut, p.modele_nom, p.demande, p.par_nom, p.remarque = "en_cours", m.nom if m else "", demande, _nom(user), ""
            p.save()
            p.lignes.all().delete()
            LignePreparationGH.objects.bulk_create([LignePreparationGH(preparation=p, article=a, designation=n, quantite=q, suivi=s) for a, n, q, s in lignes])
            return p, True
    except IntegrityError:      # deux personnes au même instant : une seule préparation par séjour
        p = PreparationChambreGH.objects.filter(sejour=o).first()
        if p:
            return p, False
        raise


def _ouvrir(pk, statuts):
    p = PreparationChambreGH.objects.select_for_update().get(pk=pk)
    if p.statut not in statuts:
        raise MouvementRefuse(f"Cette préparation est « {p.get_statut_display().lower()} ».")
    return p


def etat_lignes(p):
    """[(ligne, fait, biens posés)] : fait = quantité réellement remise ou posée dans LA chambre du séjour."""
    remis = {}
    if p.demande_id:
        for l in p.demande.lignes.all():
            remis[l.article_id] = remis.get(l.article_id, ZERO) + l.delivree
    out = []
    for l in p.lignes.select_related("article").prefetch_related("biens"):
        poses = [b for b in l.biens.all() if b.piece_id == p.sejour.piece_id and not b.manquant_depuis and b.statut not in _biens.HORS_PARC]
        out.append((l, Decimal(len(poses)) if l.suivi else remis.get(l.article_id, ZERO), poses))
    return out


@transaction.atomic
def poser(pk, donnees, user):
    """{ligne, biens: [id]} : ces objets vont dans la chambre."""
    _exiger(user)
    p = _ouvrir(pk, ("en_cours", "prete"))
    l = p.lignes.filter(pk=donnees.get("ligne") if str(donnees.get("ligne") or "").isdigit() else None, suivi=True).first()
    if not l:
        raise MouvementRefuse("Ligne introuvable.")
    choisis = _biens._choisis(donnees.get("biens"))
    for b in choisis:
        if (b.article_id != l.article_id) if l.article_id else b.designation.lower() != l.designation.lower():
            raise MouvementRefuse(f"{b.code} ({b.designation}) ne correspond pas à « {l.designation} ».")
        if b.statut not in PRESENTS:
            raise MouvementRefuse(f"{b.code} n'est pas disponible en magasin : il est « {b.get_statut_display().lower()} ».")
    faits = _biens.agir({"action": "affecter", "biens": [b.pk for b in choisis], "lieu": f"piece:{p.sejour.piece_id}", "commentaire": f"Préparation pour {p.sejour.occupant_nom}".strip()}, user)
    l.biens.add(*faits)
    return p


@transaction.atomic
def prete(pk, donnees, user):
    _exiger(user)
    p = _ouvrir(pk, ("en_cours",))
    manque = [f"{l.designation} : {texte(fait)} sur {texte(l.quantite)}" for l, fait, _ in etat_lignes(p) if fait < l.quantite]
    remarque = str(donnees.get("remarque") or "").strip()[:250]
    if manque and not remarque:
        raise MouvementRefuse(f"Il manque : {' ; '.join(manque[:5])}. Terminez, ou expliquez pourquoi la chambre est prête quand même.")
    maintenant = timezone.now()
    p.statut, p.remarque, p.prete_par, p.prete_le = "prete", remarque, _nom(user), maintenant
    p.save()
    OccupationGH.objects.filter(pk=p.sejour_id).update(preparee=True, preparee_le=maintenant, preparee_par=user)
    return p


@transaction.atomic
def annuler(pk, donnees, user):
    """Avant que rien ne soit remis. Le linge déjà posé revient en magasin."""
    _exiger(user)
    p = _ouvrir(pk, ("en_cours", "prete"))
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi cette préparation est annulée.")
    if any(fait and not l.suivi for l, fait, _ in etat_lignes(p)):
        raise MouvementRefuse("Des articles ont déjà été remis : faites plutôt le contrôle de la chambre pour les rendre au stock.")
    if p.demande and p.demande.statut in ("en_attente", "validee", "en_preparation", "brouillon"):
        if "annuler" not in actions_possibles(p.demande, user):
            raise MouvementRefuse(f"La demande {p.demande.numero} est en cours : la personne qui l'a faite, ou celle qui valide, doit d'abord l'annuler.")
        annuler_demande(p.demande_id, {"raison": f"Préparation annulée : {raison}"}, user)
    poses = [b.pk for _, _, l in etat_lignes(p) for b in l if "ranger" in _biens.actions_de(b, {"gerer"})]
    if poses:
        _biens.agir({"action": "ranger", "biens": poses, "commentaire": "Préparation annulée"}, user)
    p.statut, p.remarque = "annulee", raison[:250]
    p.save()
    OccupationGH.objects.filter(pk=p.sejour_id).update(preparee=False, preparee_le=None, preparee_par=None)
    return p


# ── Arrivée et départ (sejours.py, après enregistrement) ──
def sejour_change(pk, moment):
    try:
        o = OccupationGH.objects.select_related("piece").get(pk=pk)
        _biens.suivre_sejour(o.piece, moment)
        if moment == "depart":
            p = PreparationChambreGH.objects.filter(sejour=o).first()
            if not p and _biens.BienGH.objects.filter(piece=o.piece).exists():      # chambre jamais préparée ici, mais il y a des objets à contrôler
                p = PreparationChambreGH.objects.create(sejour=o, statut="prete")
            if p and p.statut in ("en_cours", "prete"):
                from evenements.models import SimpleNotification
                from .notifications import PREFIXE
                for u in comptes_ayant("delivrer"):
                    SimpleNotification.objects.create(user=u, type_notif="demande", titre=f"{PREFIXE} · Warehouse · Chambre à contrôler : {o.piece.code}", message=f"{o.occupant_nom or 'Le résident'} est parti le {o.date_depart:%d/%m/%Y}. Comptez le linge, vérifiez les équipements et rendez ce qui n'a pas servi.")
    except Exception:
        logger.warning("sejour_change : échec ignoré (non bloquant)", exc_info=True)


# ── Contrôle au départ ──
def remis(p):
    """[(ligne de demande, remis, déjà rendu)]"""
    out = []
    for l in p.demande.lignes.select_related("article", "lot").order_by("article_id", "id") if p.demande_id else []:
        rendu = l.mouvements.filter(motif="retour_sejour", annulation__isnull=True).aggregate(q=Sum("quantite"))["q"] or ZERO
        if l.delivree:
            out.append((l, l.delivree, rendu))
    return out


def _rendre(l, q, code, user):
    """Rend q au stock : chaque part retourne dans son lot, son emplacement, et à son coût de sortie."""
    rendus = {}
    for lot, e, n in l.mouvements.filter(motif="retour_sejour", annulation__isnull=True).order_by().values_list("lot", "emplacement").annotate(n=Sum("quantite")):
        rendus[(lot, e)] = n
    for m in l.mouvements.filter(type_mouvement="sortie", annulation__isnull=True).order_by("-id"):
        if not q:
            return
        k = (m.lot_id, m.emplacement_id)
        deja = min(rendus.get(k, ZERO), -m.quantite)
        rendus[k] = rendus.get(k, ZERO) - deja
        n = min(q, -m.quantite - deja)
        if n > 0:
            enregistrer(l.article_id, "entree", n, user, "retour_sejour", emplacement=m.emplacement if m.emplacement and m.emplacement.actif else None, lot=m.lot_id, cout=m.cout_unitaire, reference=l.demande.numero, commentaire=f"Non utilisé, chambre {code}", ligne_demande=l)
            q -= n


@transaction.atomic
def controler(pk, donnees, user):
    """{biens: [{id, resultat, commentaire?}], retours: [{ligne, quantite}], note?} : tous les objets de la chambre doivent être vus."""
    _exiger(user)
    p = _ouvrir(pk, ("en_cours", "prete"))
    o = p.sejour
    if o.statut not in ("terminee", "annulee"):
        raise MouvementRefuse("Le résident est encore attendu ou présent : confirmez d'abord son départ.")
    vus, retours = donnees.get("biens") or [], donnees.get("retours") or []
    if not isinstance(vus, list) or not isinstance(retours, list) or not all(isinstance(x, dict) for x in [*vus, *retours]):
        raise MouvementRefuse("Contrôle invalide.")
    ici = {b.pk: b for b in a_controler(p)}
    choix = {int(x["id"]): x for x in vus if str(x.get("id") or "").isdigit()}
    oublies = [b.code for i, b in ici.items() if i not in choix]
    if oublies:
        raise MouvementRefuse(f"Il reste à contrôler : {', '.join(oublies[:8])}.")
    par_action, resume, lignes = {}, [], []
    for i, x in sorted(choix.items()):
        b = ici.get(i)
        if not b:
            raise MouvementRefuse("Un objet n'est plus dans cette chambre. Rouvrez le contrôle.")
        table = RESULTATS["linge" if b.genre == "linge" else "durable"]
        if x.get("resultat") not in table:
            raise MouvementRefuse(f"{b.code} : indiquez son état.")
        note = str(x.get("commentaire") or "").strip()[:250]
        if x["resultat"] in ("abime", "manquant", "panne"):
            if not note:
                raise MouvementRefuse(f"{b.code} ({b.designation}) : expliquez ce qui s'est passé.")
            resume.append(f"{b.code} {b.designation} : {dict(abime='abîmé', manquant='manquant', panne='en panne')[x['resultat']]}, {note}")
        action = table[x["resultat"]]
        if action:
            par_action.setdefault((action, note), []).append(i)
        else:
            lignes.append(b)
    if choix:
        _biens._choisis(list(choix))      # tous verrouillés dans le même ordre avant d'agir
    for (action, note), ids in par_action.items():
        _biens.agir({"action": action, "biens": ids, "commentaire": note or f"Départ, chambre {o.piece.code}"}, user)
    JournalBienGH.objects.bulk_create([_biens._journal(b, "controler", user, b.statut, _biens.nom_lieu(b), "Contrôle de départ") for b in lignes])
    par_ligne = {l.pk: (l, n - r) for l, n, r in remis(p)}
    for x in sorted(retours, key=lambda x: str(x.get("ligne"))):
        l, possible = par_ligne.get(int(x["ligne"]) if str(x.get("ligne") or "").isdigit() else None, (None, None))
        if not l:
            raise MouvementRefuse("Un article rendu ne fait pas partie de cette chambre.")
        if str(x.get("quantite") or "0").strip() in ("0", ""):
            continue
        q = _quantite(l.article, "entree", x["quantite"])
        if q > possible:
            raise MouvementRefuse(f"« {l.article.nom} » : {texte(possible)} au plus peuvent être rendus.")
        _rendre(l, q, o.piece.code, user)
        resume.append(f"{l.article.nom} : {texte(q)} rendu au stock")
    p.statut, p.controle_par, p.controle_le, p.controle, p.controle_note = "cloturee", _nom(user), timezone.now(), resume, str(donnees.get("note") or "").strip()[:250]
    p.save()
    return p


def a_controler(p):
    """Objets encore dans la chambre, hors ceux déjà déclarés manquants. Le linge d'une préparation SUIVANTE n'est pas concerné."""
    autres = BienGH.objects.filter(preparations__preparation__statut__in=("en_cours", "prete"), statut__in=("affecte", "en_utilisation"), piece=p.sejour.piece).exclude(preparations__preparation=p)
    return list(BienGH.objects.filter(piece=p.sejour.piece, manquant_depuis=None).exclude(pk__in=autres).exclude(pk__in=_biens.en_reforme()).order_by("genre", "designation", "pk"))


# ── Liste de travail, consommations, rappel ──
def travail(jour=None):
    """(à préparer, en préparation ou prêtes, à contrôler)"""
    j = jour or timezone.localdate()
    qs = OccupationGH.objects.exclude(piece=None).select_related("piece", "personnel", "preparation__demande")
    a_faire = list(qs.filter(statut="prevue", preparee=False, date_arrivee__lte=j + datetime.timedelta(days=reglage("gh_jours_preparation"))).filter(Q(preparation=None) | Q(preparation__statut="annulee")).order_by("date_arrivee", "pk"))
    en_cours = list(qs.filter(preparation__statut__in=("en_cours", "prete"), statut="prevue").order_by("date_arrivee", "pk")) + list(qs.filter(preparation__statut="en_cours", statut="en_cours").order_by("date_arrivee", "pk"))
    controle = list(qs.filter(preparation__statut__in=("en_cours", "prete"), statut__in=("terminee", "annulee")).order_by("date_depart", "pk"))
    return a_faire, en_cours, controle


def consommations(debut, fin):
    """Ce que chaque chambre a consommé : remis moins rendu, au coût du moment."""
    from .models import MouvementStockGH
    out = {}
    qs = MouvementStockGH.objects.filter(ligne_demande__demande__genre="sortie", ligne_demande__demande__motif="consommation", annulation__isnull=True, type_mouvement__in=("sortie", "entree"), date_reelle__range=(debut, fin))
    for dest, a, unite, q, c in qs.values_list("ligne_demande__demande__destination", "article__nom", "article__unite", "quantite", "cout_unitaire"):
        x = out.setdefault(dest or "Sans destination", {"articles": {}, "valeur": ZERO, "sans_cout": 0})
        x["articles"][(a, unite)] = x["articles"].get((a, unite), ZERO) - q
        x["valeur"] -= q * (c or 0)
        x["sans_cout"] += c is None
    return [{"destination": d, "valeur": round(x["valeur"]), "sans_cout": x["sans_cout"], "articles": [{"nom": n, "unite": u, "quantite": nombre(q)} for (n, u), q in sorted(x["articles"].items()) if q]} for d, x in sorted(out.items(), key=lambda i: -i[1]["valeur"])]


def rappeler_preparations():
    """Planificateur, une fois par jour dès 8 h : chambres pas encore prêtes des prochains jours, et contrôles en attente."""
    from django.core.cache import cache
    from evenements.models import SimpleNotification
    from .notifications import PREFIXE
    m = timezone.localtime()
    if m.hour < reglage("gh_heure_rappels") or not cache.add(f"gh_preparations_{m.date().isoformat()}", 1, 26 * 3600):
        return 0
    limite = m.date() + datetime.timedelta(days=reglage("gh_jours_rappel_chambre"))
    a_faire, en_cours, controle = travail(m.date())
    chambres = [o for o in [*a_faire, *en_cours] if o.statut == "prevue" and not o.preparee and o.date_arrivee <= limite]
    if not chambres and not controle:
        return 0
    message = "\n".join([*[f"• {o.piece.code}, {o.occupant_nom or 'résident'}, arrivée le {o.date_arrivee:%d/%m/%Y}" for o in chambres[:12]], *([f"À contrôler après un départ : {', '.join(o.piece.code for o in controle[:12])}"] if controle else [])])
    for u in comptes_ayant("delivrer"):
        SimpleNotification.objects.create(user=u, type_notif="demande", titre=f"{PREFIXE} · Warehouse · Chambres : {len(chambres)} à préparer, {len(controle)} à contrôler", message=message)
    return len(chambres) + len(controle)


def designations():
    """Objets suivis sans article, regroupés par nom : ce qu'on peut mettre dans un modèle."""
    return [{"designation": d, "disponible": n} for d, n in BienGH.objects.filter(article=None, genre="linge").exclude(statut__in=_biens.HORS_PARC).order_by("designation").values_list("designation").annotate(n=Count("id", filter=Q(statut__in=PRESENTS, manquant_depuis=None)))]
