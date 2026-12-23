"""Warehouse de la Guest House : SEUL point qui modifie le stock (18/12/2026, sécurisé le 23/12/2026, lot 1a du
cahier des charges, docs/WAREHOUSE-AUDIT-CONCEPTION.md).

Entrée (+q), sortie (−q, refusée au-delà du stock), correction d'inventaire (stock compté = q, justification
obligatoire), annulation (contre-mouvement : rien n'est jamais modifié ni effacé). La ligne de l'article est
verrouillée (select_for_update) le temps du calcul : deux mouvements simultanés ne s'écrasent jamais. Une clé
d'envoi (`cle`) empêche de compter deux fois la même saisie. Lot 1c : chaque mouvement a un emplacement, une entrée peut être
saisie en cartons (convertie dans l'unité de l'article), transferer() déplace sans changer le total. Lot 2b : chaque mouvement
garde le coût utilisé, et l'article son coût moyen pondéré (valorisation.py)."""
import datetime
import logging
from decimal import Decimal, InvalidOperation

from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

from .valorisation import cmp_du_journal, cout_entree, nouveau_cmp
from .models import ArticleStockGH, ConditionnementGH, EmplacementStockGH, MouvementStockGH, StockEmplacementGH

logger = logging.getLogger(__name__)

# Catégories proposées par défaut (modifiables : toute autre catégorie saisie est gardée)
CATEGORIES_PAR_DEFAUT = ["Boissons", "Vivres", "Entretien", "Hygiène", "Linge", "Fournitures", "Petit équipement"]
MOTIFS_PAR_TYPE = {
    "entree": ("achat", "don", "retour", "transfert", "autre", "retour_sejour"),
    "sortie": ("consommation", "perte", "transfert", "autre", "retour_fourn", "suivi_unite"),
    "correction": ("inventaire",),
}
UNITES_PAR_DEFAUT = ["unité", "pièce", "paire", "bouteille", "paquet", "rouleau", "bidon", "boîte", "sac", "kg", "litre"]
MAXIMUM = 1_000_000


class MouvementRefuse(ValueError):
    pass


def _nom(user):
    if user is not None and getattr(user, "is_authenticated", False):
        return (user.get_full_name() or user.username)[:150]
    return ""


def en_decimal(valeur, decimales):
    """« 2,5 », 2.5, « 1 500 » → Decimal ; None si illisible, négatif ou trop précis."""
    t = str(valeur if valeur is not None else "").replace("\u00a0", "").replace("\u202f", "").replace(" ", "").replace(",", ".")
    try:
        d = Decimal(t)
    except InvalidOperation:
        return None
    if not d.is_finite() or d < 0 or d != d.quantize(Decimal(1).scaleb(-decimales)):
        return None
    return d


def nombre(d):
    """Decimal → entier s'il est rond, sinon nombre à virgule (réponses de l'API, textes)."""
    if d is None:
        return None
    return int(d) if d == int(d) else float(d)


def texte(d):
    return f"{nombre(d)}".replace(".", ",")


def meme_unite(a, b, strict=False):
    """« Bouteilles » = « bouteille ». Sans strict, les mots neutres (unité, pièce, pcs, u) se valent entre eux."""
    from .import_tableau import normaliser
    x, y = (normaliser(v) if len(normaliser(v)) <= 3 else normaliser(v).rstrip("sx") for v in (a, b))
    neutres = {"", "u", "un", "pc", "pcs", "pce", "unite", "piece"}
    return x == y or (not strict and x in neutres and y in neutres)


def _quantite(art, type_mouvement, quantite):
    q = en_decimal(quantite, 3)
    if q is None or q > MAXIMUM or (q == 0 and type_mouvement != "correction"):
        raise MouvementRefuse("Quantité invalide.")
    if q != int(q) and not art.fractionnable:
        raise MouvementRefuse(f"« {art.nom} » se compte en nombres entiers. Si cet article se pèse ou se mesure, "
                              "indiquez-le dans sa fiche.")
    return q


def _date_reelle(valeur):
    if valeur in (None, ""):
        return timezone.localdate()
    if not isinstance(valeur, datetime.date):
        try:
            valeur = datetime.date.fromisoformat(str(valeur)[:10])
        except ValueError:
            raise MouvementRefuse("Date invalide.") from None
    if valeur > timezone.localdate():
        raise MouvementRefuse("La date ne peut pas être dans le futur.")
    if valeur.year < 2000:
        raise MouvementRefuse("Date invalide.")
    return valeur


def _deja_enregistre(cle):
    m = MouvementStockGH.objects.select_related("article").filter(cle=cle).first() if cle else None
    if m:
        m.deja = True
    return m


# ── Emplacements (lot 1c) ──
def emplacement_principal():
    e = EmplacementStockGH.objects.filter(principal=True).first()
    if e:
        return e
    libre = "Magasin principal" if not EmplacementStockGH.objects.filter(nom="Magasin principal").exists() else "Magasin principal (Guest House)"
    return EmplacementStockGH.objects.get_or_create(principal=True, defaults={"nom": libre})[0]


def journal_par_emplacement(article_ids=None):
    """{article: {emplacement: quantité}} recalculé depuis le journal, seule source de vérité."""
    principal, out = emplacement_principal().pk, {}
    qs = MouvementStockGH.objects.all() if article_ids is None else MouvementStockGH.objects.filter(article__in=article_ids)
    for a, e, q in qs.order_by().values_list("article", "emplacement").annotate(q=Sum("quantite")):
        d = out.setdefault(a, {})
        d[e or principal] = d.get(e or principal, 0) + q
    return {a: {e: q for e, q in d.items() if q} for a, d in out.items()}


def _repartition(art):
    """{emplacement: quantité} d'un article DÉJÀ verrouillé. Si le total ne tombe pas juste (mouvement écrit par l'ancienne
    version pendant une mise à jour), la répartition est refaite depuis le journal."""
    r = dict(StockEmplacementGH.objects.filter(article=art).values_list("emplacement", "quantite"))
    if sum(r.values()) != art.stock:
        logger.warning("Warehouse GH : répartition de %s refaite depuis le journal", art.code)
        r = journal_par_emplacement([art.pk]).get(art.pk, {})
        if sum(r.values()) != art.stock or any(q < 0 for q in r.values()):
            r = {emplacement_principal().pk: art.stock}   # stock ≠ journal : signalé par controler_journal
        StockEmplacementGH.objects.filter(article=art).delete()
        StockEmplacementGH.objects.bulk_create([StockEmplacementGH(article=art, emplacement_id=e, quantite=q) for e, q in r.items()])
    return r


def trouver_emplacement(valeur):
    try:
        e = EmplacementStockGH.objects.filter(pk=int(getattr(valeur, "pk", valeur))).first()
    except (TypeError, ValueError):
        e = None
    if not e:
        raise MouvementRefuse("Emplacement introuvable.")
    return e


def _choisir_emplacement(art, valeur, type_mouvement, q, r):
    """Emplacement indiqué, sinon le seul possible. Jamais de choix au hasard : on demande."""
    if valeur not in (None, ""):
        e = trouver_emplacement(valeur)
        if type_mouvement != "sortie" and not e.actif and not r.get(e.pk):
            raise MouvementRefuse(f"L'emplacement « {e.nom} » n'est plus utilisé.")
        return e
    habituel = art.emplacement if art.emplacement and art.emplacement.actif else emplacement_principal()
    pleins = {e: x for e, x in r.items() if x}
    if type_mouvement == "entree" or not pleins:
        return habituel
    if len(pleins) == 1:
        return EmplacementStockGH.objects.get(pk=next(iter(pleins)))
    if type_mouvement == "sortie" and pleins.get(habituel.pk, 0) >= q:
        return habituel
    raise MouvementRefuse(f"« {art.nom} » est rangé à plusieurs endroits ({_ou(pleins)}) : choisissez l'emplacement.")


def _ou(r):
    noms = dict(EmplacementStockGH.objects.filter(pk__in=r).values_list("pk", "nom"))
    return ", ".join(f"{noms[e]} : {texte(q)}" for e, q in r.items() if q)


def _convertir(art, details, nb):
    """Saisie en cartons, packs… → quantité en unités de stock. Le contenu affiché à l'écran (`coefficient`) doit être celui
    de la fiche : s'il a changé entre-temps, on refuse plutôt que de compter faux."""
    c = ConditionnementGH.objects.filter(pk=details["conditionnement"], article=art).first() if str(details["conditionnement"]).isdigit() else None
    if not c:
        raise MouvementRefuse(f"Ce conditionnement n'existe plus pour « {art.nom} ». Rouvrez le formulaire.")
    if details.get("coefficient") not in (None, "") and en_decimal(details["coefficient"], 3) != c.quantite:
        raise MouvementRefuse(f"Le contenu a changé : 1 {c.nom} = {texte(c.quantite)} {art.unite}. Rouvrez le formulaire.")
    n = en_decimal(nb, 3)
    if not n:
        raise MouvementRefuse("Quantité invalide.")
    q = n * c.quantite
    if q != q.quantize(Decimal("0.001")) or (q != int(q) and not art.fractionnable):
        raise MouvementRefuse(f"{texte(n)} {c.nom} de {texte(c.quantite)} ne donne pas un nombre entier de « {art.unite} ».")
    return q, {"conditionnement": c.nom, "conditionnement_nb": n, "conditionnement_quantite": c.quantite}


def _argent(valeur):
    if valeur in (None, ""):
        return None
    prix = en_decimal(valeur, 2)
    if prix is None:
        raise MouvementRefuse("Prix d'achat invalide.")
    return prix or None


def enregistrer(article_id, type_mouvement, quantite, user=None, motif=None, **details):
    """Applique un mouvement et le journalise. details : emplacement, conditionnement (id) et coefficient (alors `quantite` =
    nombre de cartons), prix_conditionnement ou prix_unitaire, fournisseur, reference, destination, commentaire, date_reelle,
    cle, import_achat. Article suivi par lot (lots.py) : lot (id, sortie ou correction), peremption et reference_lot (entrée). Réservés à receptions.py et biens.py : fournisseur_fiche, montant (prix total exact), cout (retour au fournisseur, article rendu après un séjour). Correction : `quantite` = quantité comptée DANS L'EMPLACEMENT.
    Renvoie le MouvementStockGH (celui déjà enregistré si `cle` est connue)."""
    if type_mouvement not in MOTIFS_PAR_TYPE:
        raise MouvementRefuse("Type de mouvement inconnu.")
    motif = motif or MOTIFS_PAR_TYPE[type_mouvement][0]
    if motif not in MOTIFS_PAR_TYPE[type_mouvement]:
        raise MouvementRefuse("Motif incompatible avec ce type de mouvement.")
    commentaire = (details.get("commentaire") or "").strip()
    if type_mouvement == "correction" and not commentaire:
        raise MouvementRefuse("Expliquez l'écart constaté : une correction d'inventaire doit être justifiée.")
    prix, prix_cond = _argent(details.get("prix_unitaire")), _argent(details.get("prix_conditionnement"))
    date_reelle = _date_reelle(details.get("date_reelle"))
    cle = str(details.get("cle") or "")[:64] or None
    try:
        with transaction.atomic():
            art = ArticleStockGH.objects.select_for_update().get(pk=article_id)
            cond, montant = {}, details.get("montant")
            if details.get("conditionnement") not in (None, ""):
                quantite, cond = _convertir(art, details, quantite)
                if prix_cond:
                    prix, montant = (prix_cond / cond["conditionnement_quantite"]).quantize(Decimal("0.01")), prix_cond * cond["conditionnement_nb"]
            q = _quantite(art, type_mouvement, quantite)
            connu = _deja_enregistre(cle)
            if connu:
                compte = connu.stock_apres if connu.emplacement_apres is None else connu.emplacement_apres
                if (connu.article_id, connu.type_mouvement) != (art.pk, type_mouvement) or q != (compte if type_mouvement == "correction" else abs(connu.quantite)):
                    raise MouvementRefuse("Cette saisie a déjà été enregistrée avec d'autres valeurs. Rouvrez le formulaire.")
                return connu
            if not art.actif:
                raise MouvementRefuse(f"« {art.nom} » est retiré du catalogue. Remettez-le au catalogue avant d'enregistrer un mouvement.")
            if type_mouvement == "sortie" and q > art.stock:
                raise MouvementRefuse(f"Stock insuffisant : {texte(art.stock)} {art.unite} en stock pour « {art.nom} ». "
                                      "Si le stock réel est différent, faites d'abord une correction d'inventaire.")
            r = _repartition(art)
            e = _choisir_emplacement(art, details.get("emplacement"), type_mouvement, q, r)
            ici = r.get(e.pk, Decimal(0))
            if type_mouvement == "sortie" and q > ici:
                raise MouvementRefuse(f"Il n'y a que {texte(ici)} {art.unite} de « {art.nom} » dans « {e.nom} » ({_ou(r)}).")
            ecart = {"entree": q, "sortie": -q}.get(type_mouvement, q - ici)
            fiche = details.get("fournisseur_fiche")
            if not fiche and type_mouvement == "entree" and details.get("fournisseur"):
                from .achats import fiche_fournisseur
                fiche = fiche_fournisseur(details["fournisseur"])      # nouveau nom = nouvelle fiche, à compléter
            from .lots import pour_mouvement
            lot = pour_mouvement(art, type_mouvement, motif, ecart, e, ici, {**details, "date_reelle": date_reelle, "fiche": fiche})
            return _ecrire(art, type_mouvement, motif, ecart, e, ici, user, lot=lot, prix_unitaire=prix, montant=montant, date_reelle=date_reelle, cle=cle,
                           fournisseur=fiche.nom if fiche else (details.get("fournisseur") or "")[:150], fournisseur_fiche=fiche, reference=(details.get("reference") or "")[:80],
                           destination=(details.get("destination") or "")[:80], commentaire=commentaire,
                           import_achat=details.get("import_achat"), ligne_demande=details.get("ligne_demande"), cout=details.get("cout"), **cond)
    except IntegrityError:
        connu = _deja_enregistre(cle)   # même clé enregistrée au même instant, sur un autre article
        if connu:
            raise MouvementRefuse("Cette saisie a déjà été enregistrée. Rouvrez le formulaire.") from None
        raise


def transferer(article_id, de, vers, quantite, user=None, commentaire="", date_reelle=None, cle=None, lot=None):
    """Déplace du stock : deux lignes liées (départ −q, arrivée +q). Le stock total ne change pas. Renvoie la ligne de départ."""
    cle, date_reelle = str(cle or "")[:64] or None, _date_reelle(date_reelle)
    de, vers = trouver_emplacement(de), trouver_emplacement(vers)
    if de == vers:
        raise MouvementRefuse("Choisissez deux emplacements différents.")
    try:
        with transaction.atomic():
            art = ArticleStockGH.objects.select_for_update().get(pk=article_id)
            q = _quantite(art, "transfert", quantite)
            connu = _deja_enregistre(cle)
            if connu:
                if connu.type_mouvement != "transfert" or (connu.article_id, connu.emplacement_id, connu.transfert_vers.emplacement_id, -connu.quantite) != (art.pk, de.pk, vers.pk, q):
                    raise MouvementRefuse("Cette saisie a déjà été enregistrée avec d'autres valeurs. Rouvrez le formulaire.")
                return connu
            if not vers.actif:
                raise MouvementRefuse(f"L'emplacement « {vers.nom} » n'est plus utilisé.")
            r = _repartition(art)
            if q > r.get(de.pk, 0):
                raise MouvementRefuse(f"Il n'y a que {texte(r.get(de.pk, 0))} {art.unite} de « {art.nom} » dans « {de.nom} ».")
            from .lots import a_deplacer
            champs = {"lot": a_deplacer(art, lot, de, q, r), "date_reelle": date_reelle, "commentaire": (commentaire or "").strip()}
            depart = _ecrire(art, "transfert", "transfert", -q, de, r[de.pk], user, total=False, cle=cle, **champs)
            _ecrire(art, "transfert", "transfert", q, vers, r.get(vers.pk, Decimal(0)), user, total=False, transfert_de=depart, **champs)
            return depart
    except IntegrityError:
        if _deja_enregistre(cle):
            raise MouvementRefuse("Cette saisie a déjà été enregistrée. Rouvrez le formulaire.") from None
        raise


def _valoriser(art, type_mouvement, motif, ecart, cout, champs, total):
    """(coût figé sur le mouvement, CMP après). `cout` : coût d'origine d'un retour au fournisseur ou d'un mouvement annulé."""
    if type_mouvement == "annulation":
        # Le mouvement annulé rend sa valeur d'origine : le CMP est refait comme s'il n'avait pas eu lieu
        restants = MouvementStockGH.objects.filter(article=art, annulation__isnull=True).exclude(type_mouvement="annulation").exclude(pk=champs["annule_de"].pk)
        return cout, cmp_du_journal(restants.order_by("id").values_list("type_mouvement", "motif", "quantite", "prix_unitaire", "montant", "cout_unitaire")) if total else art.cmp
    propre = cout_entree(ecart, champs.get("prix_unitaire"), champs.get("montant")) if type_mouvement == "entree" and motif != "retour_sejour" else cout
    return art.cmp if propre is None else propre, nouveau_cmp(art.stock, art.cmp, ecart, propre)


def _ecrire(art, type_mouvement, motif, ecart, emplacement, ici, user, total=True, cout=None, **champs):
    """Article déjà verrouillé par l'appelant. `ici` = quantité dans l'emplacement avant. total=False : transfert."""
    avant = art.stock
    apres = avant + ecart if total else avant
    if apres > MAXIMUM * 100:
        raise MouvementRefuse("Quantité invalide.")
    cout, cmp = _valoriser(art, type_mouvement, motif, ecart, cout, champs, total)
    if total:
        ArticleStockGH.objects.filter(pk=art.pk).update(stock=apres, cmp=cmp)
        art.stock, art.cmp = apres, cmp
    StockEmplacementGH.objects.update_or_create(article=art, emplacement=emplacement, defaults={"quantite": ici + ecart})
    if apres < avant and motif != "suivi_unite":      # passé en suivi à l'unité : toujours là, compté autrement
        _alerter_seuil(art, avant, apres)
    return MouvementStockGH.objects.create(article=art, type_mouvement=type_mouvement, motif=motif, quantite=ecart, emplacement=emplacement,
                                           emplacement_apres=ici + ecart, stock_avant=avant, stock_apres=apres, cout_unitaire=cout, cmp_apres=cmp,
                                           par=user if _nom(user) else None, par_nom=_nom(user), **champs)


def _alerter_seuil(art, avant, apres):
    """Une seule alerte, au moment où le stock PASSE sous le seuil ou tombe à zéro (pas à chaque sortie suivante)."""
    epuise = apres <= 0 < avant
    if not epuise and not (art.seuil_alerte > 0 and apres <= art.seuil_alerte < avant):
        return

    def envoyer():
        from evenements.models import SimpleNotification
        from .droits_warehouse import comptes_ayant
        from .notifications import PREFIXE
        titre = f"{PREFIXE} · Warehouse · {'Épuisé' if epuise else 'Stock bas'} : {art.nom}"[:200]
        for u in comptes_ayant("gerer"):
            SimpleNotification.objects.create(user=u, titre=titre, type_notif="demande",
                                              message=f"Il reste {texte(apres)} {art.unite} (seuil d'alerte : {texte(art.seuil_alerte)}).")
    transaction.on_commit(envoyer, robust=True)


def annuler(mouvement_id, justification, user=None):
    """Annule un mouvement par un contre-mouvement de sens inverse. Les deux lignes restent dans le journal."""
    justification = (justification or "").strip()
    if not justification:
        raise MouvementRefuse("Indiquez pourquoi ce mouvement est annulé.")
    from .receptions import apres_annulation, avant_annulation
    with transaction.atomic():
        article_id = MouvementStockGH.objects.values_list("article_id", flat=True).get(pk=mouvement_id)
        commande = avant_annulation(mouvement_id)      # verrou de la commande AVANT celui de l'article, comme à la réception
        art = ArticleStockGH.objects.select_for_update().get(pk=article_id)
        m = MouvementStockGH.objects.get(pk=mouvement_id)
        if m.type_mouvement == "annulation":
            raise MouvementRefuse("Une annulation ne s'annule pas : enregistrez un nouveau mouvement.")
        if MouvementStockGH.objects.filter(annule_de=m).exists():
            raise MouvementRefuse("Ce mouvement est déjà annulé.")
        if user is not None and m.par_id == getattr(user, "pk", None):
            raise MouvementRefuse("Vous ne pouvez pas annuler votre propre mouvement : une autre personne doit le faire.")
        # Transfert : les deux lignes s'annulent ensemble, d'abord celle qui rend la marchandise
        lignes = [m]
        if m.type_mouvement == "transfert":
            depart = m.transfert_de or m
            lignes = [depart.transfert_vers, depart]
            m = depart
        r, faits = _repartition(art), []
        for x in lignes:
            e = x.emplacement or emplacement_principal()
            ici = r.get(e.pk, Decimal(0))
            if ici - x.quantite < 0:
                raise MouvementRefuse(f"Annulation impossible : il ne reste que {texte(ici)} {art.unite} de « {art.nom} » dans « {e.nom} », "
                                      f"une partie de ces {texte(abs(x.quantite))} est déjà sortie ou déplacée.")
            r[e.pk] = ici - x.quantite
            faits.append((x, e, ici))
        if m.motif == "suivi_unite":
            from .biens import annuler_identification
            annuler_identification(m, justification, user)
        from .lots import verifier_annulation
        verifier_annulation(art, lignes)
        from .demandes_stock import mouvement_annule
        mouvement_annule(m, user)
        for x, e, ici in faits:
            fait = _ecrire(art, "annulation", "annulation", -x.quantite, e, ici, user, total=x.type_mouvement != "transfert", annule_de=x, lot=x.lot, cout=x.cout_unitaire, prix_unitaire=x.prix_unitaire,
                           montant=x.montant, date_reelle=timezone.localdate(), reference=x.numero, commentaire=justification)
        if commande:
            apres_annulation(commande, m, justification, user)
        return fait


def corrige_depuis(article_id, emplacement_id, lot_id, depuis):
    """Vrai si le stock a été RECTIFIÉ après un comptage (autre correction, ou annulation d'un mouvement d'avant) : appliquer encore
    l'écart de ce comptage le compterait deux fois. Les entrées et sorties ordinaires ne gênent pas."""
    ici = Q(emplacement=emplacement_id) | (Q(emplacement=None) if emplacement_id == emplacement_principal().pk else Q(pk__in=[]))
    return MouvementStockGH.objects.filter(ici, article=article_id, lot=lot_id, date__gt=depuis).filter(
        Q(type_mouvement="correction", annulation=None) | Q(type_mouvement="annulation", annule_de__date__lte=depuis)).exists()


def controler_journal():
    """Planificateur (asgi.py), une fois par jour dès 6 h : le stock affiché doit être la somme du journal. Un écart est
    SIGNALÉ, jamais corrigé tout seul."""
    from django.core.cache import cache
    from django.db.models import DecimalField, F, Value
    from django.db.models.functions import Coalesce
    from .notifications import notifier_guesthouse
    maintenant, deplaces = timezone.localtime(), []
    if maintenant.hour < 6 or not cache.add(f"gh_controle_stock_{maintenant.date().isoformat()}", 1, 26 * 3600):
        return 0
    zero = Value(Decimal(0), output_field=DecimalField(max_digits=14, decimal_places=3))
    journal = journal_par_emplacement()
    for a in ArticleStockGH.objects.prefetch_related("par_emplacement"):
        if {x.emplacement_id: x.quantite for x in a.par_emplacement.all() if x.quantite} != journal.get(a.pk, {}):
            logger.error("Warehouse GH : répartition par emplacement différente du journal pour %s", a.code)
            deplaces.append(a)
    ecarts = list(ArticleStockGH.objects.annotate(journal=Coalesce(Sum("mouvements__quantite"), zero)).exclude(stock=F("journal"))[:50])
    if ecarts:
        logger.error("Warehouse GH : stock différent du journal pour %s", [a.code for a in ecarts])
        notifier_guesthouse("Écart de stock à vérifier", "\n".join(
            [f"• {a.nom} : {texte(a.stock)} affiché, {texte(a.journal)} selon le journal" for a in ecarts[:10]] + ["Rien n'a été corrigé automatiquement."]), lien="/warehouse")
    vus = {a.pk for a in ecarts}
    deplaces = [a for a in deplaces if a.pk not in vus]
    if deplaces:
        notifier_guesthouse("Emplacements à vérifier", "La répartition ne correspond pas au journal pour :\n" + "\n".join(f"• {a.nom}" for a in deplaces[:10]), lien="/warehouse")
    return len(ecarts) + len(deplaces)
