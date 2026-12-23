"""Warehouse de la Guest House : SEUL point qui modifie le stock (18/12/2026, sécurisé le 23/12/2026, lot 1a du
cahier des charges, docs/WAREHOUSE-AUDIT-CONCEPTION.md).

Entrée (+q), sortie (−q, refusée au-delà du stock), correction d'inventaire (stock compté = q, justification
obligatoire), annulation (contre-mouvement : rien n'est jamais modifié ni effacé). La ligne de l'article est
verrouillée (select_for_update) le temps du calcul : deux mouvements simultanés ne s'écrasent jamais. Une clé
d'envoi (`cle`) empêche de compter deux fois la même saisie."""
import datetime
import logging
from decimal import Decimal, InvalidOperation

from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import ArticleStockGH, MouvementStockGH

logger = logging.getLogger(__name__)

# Catégories proposées par défaut (modifiables : toute autre catégorie saisie est gardée)
CATEGORIES_PAR_DEFAUT = ["Boissons", "Vivres", "Entretien", "Hygiène", "Linge", "Fournitures", "Petit équipement"]
MOTIFS_PAR_TYPE = {
    "entree": ("achat", "retour", "transfert", "autre"),
    "sortie": ("consommation", "perte", "transfert", "autre"),
    "correction": ("inventaire",),
}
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


def enregistrer(article_id, type_mouvement, quantite, user=None, motif=None, **details):
    """Applique un mouvement et le journalise. details : prix_unitaire, fournisseur, reference, destination,
    commentaire, date_reelle, cle, import_achat. Renvoie le MouvementStockGH (celui déjà enregistré si `cle` est connue)."""
    if type_mouvement not in MOTIFS_PAR_TYPE:
        raise MouvementRefuse("Type de mouvement inconnu.")
    motif = motif or MOTIFS_PAR_TYPE[type_mouvement][0]
    if motif not in MOTIFS_PAR_TYPE[type_mouvement]:
        raise MouvementRefuse("Motif incompatible avec ce type de mouvement.")
    commentaire = (details.get("commentaire") or "").strip()
    if type_mouvement == "correction" and not commentaire:
        raise MouvementRefuse("Expliquez l'écart constaté : une correction d'inventaire doit être justifiée.")
    prix = details.get("prix_unitaire")
    if prix not in (None, ""):
        prix = en_decimal(prix, 2)
        if prix is None:
            raise MouvementRefuse("Prix d'achat invalide.")
    date_reelle = _date_reelle(details.get("date_reelle"))
    cle = str(details.get("cle") or "")[:64] or None
    try:
        with transaction.atomic():
            art = ArticleStockGH.objects.select_for_update().get(pk=article_id)
            q = _quantite(art, type_mouvement, quantite)
            connu = _deja_enregistre(cle)
            if connu:
                if (connu.article_id, connu.type_mouvement) != (art.pk, type_mouvement) or \
                        q != (connu.stock_apres if type_mouvement == "correction" else abs(connu.quantite)):
                    raise MouvementRefuse("Cette saisie a déjà été enregistrée avec d'autres valeurs. Rouvrez le formulaire.")
                return connu
            if not art.actif:
                raise MouvementRefuse(f"« {art.nom} » est retiré du catalogue. Remettez-le au catalogue avant d'enregistrer un mouvement.")
            avant = art.stock
            if type_mouvement == "entree":
                apres = avant + q
            elif type_mouvement == "sortie":
                if q > avant:
                    raise MouvementRefuse(f"Stock insuffisant : {texte(avant)} {art.unite} en stock pour « {art.nom} ». "
                                          "Si le stock réel est différent, faites d'abord une correction d'inventaire.")
                apres = avant - q
            else:
                apres = q
            return _ecrire(art, type_mouvement, motif, apres, user, prix_unitaire=prix or None, date_reelle=date_reelle, cle=cle,
                           fournisseur=(details.get("fournisseur") or "")[:150], reference=(details.get("reference") or "")[:80],
                           destination=(details.get("destination") or "")[:80], commentaire=commentaire,
                           import_achat=details.get("import_achat"), ligne_demande=details.get("ligne_demande"))
    except IntegrityError:
        connu = _deja_enregistre(cle)   # même clé enregistrée au même instant, sur un autre article
        if connu:
            raise MouvementRefuse("Cette saisie a déjà été enregistrée. Rouvrez le formulaire.") from None
        raise


def _ecrire(art, type_mouvement, motif, apres, user, **champs):
    """Article déjà verrouillé par l'appelant."""
    avant = art.stock
    if apres > MAXIMUM * 100:
        raise MouvementRefuse("Quantité invalide.")
    ArticleStockGH.objects.filter(pk=art.pk).update(stock=apres)
    if apres < avant:
        _alerter_seuil(art, avant, apres)
    return MouvementStockGH.objects.create(article=art, type_mouvement=type_mouvement, motif=motif, quantite=apres - avant,
                                           stock_avant=avant, stock_apres=apres, par=user if _nom(user) else None, par_nom=_nom(user), **champs)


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
    with transaction.atomic():
        article_id = MouvementStockGH.objects.values_list("article_id", flat=True).get(pk=mouvement_id)
        art = ArticleStockGH.objects.select_for_update().get(pk=article_id)
        m = MouvementStockGH.objects.get(pk=mouvement_id)
        if m.type_mouvement == "annulation":
            raise MouvementRefuse("Une annulation ne s'annule pas : enregistrez un nouveau mouvement.")
        if MouvementStockGH.objects.filter(annule_de=m).exists():
            raise MouvementRefuse("Ce mouvement est déjà annulé.")
        if user is not None and m.par_id == getattr(user, "pk", None):
            raise MouvementRefuse("Vous ne pouvez pas annuler votre propre mouvement : une autre personne doit le faire.")
        apres = art.stock - m.quantite
        if apres < 0:
            raise MouvementRefuse(f"Annulation impossible : il ne reste que {texte(art.stock)} {art.unite} en stock pour « {art.nom} », "
                                  f"une partie de ces {texte(abs(m.quantite))} est déjà sortie.")
        from .demandes_stock import mouvement_annule
        mouvement_annule(m, user)
        return _ecrire(art, "annulation", "annulation", apres, user, annule_de=m, prix_unitaire=m.prix_unitaire,
                       date_reelle=timezone.localdate(), reference=m.numero, commentaire=justification)


def controler_journal():
    """Planificateur (asgi.py), une fois par jour dès 6 h : le stock affiché doit être la somme du journal. Un écart est
    SIGNALÉ, jamais corrigé tout seul."""
    from django.core.cache import cache
    from django.db.models import DecimalField, F, Sum, Value
    from django.db.models.functions import Coalesce
    from .notifications import notifier_guesthouse
    maintenant = timezone.localtime()
    if maintenant.hour < 6 or not cache.add(f"gh_controle_stock_{maintenant.date().isoformat()}", 1, 26 * 3600):
        return 0
    zero = Value(Decimal(0), output_field=DecimalField(max_digits=14, decimal_places=3))
    ecarts = list(ArticleStockGH.objects.annotate(journal=Coalesce(Sum("mouvements__quantite"), zero)).exclude(stock=F("journal"))[:50])
    if ecarts:
        logger.error("Warehouse GH : stock différent du journal pour %s", [a.code for a in ecarts])
        notifier_guesthouse("Écart de stock à vérifier", "\n".join(
            [f"• {a.nom} : {texte(a.stock)} affiché, {texte(a.journal)} selon le journal" for a in ecarts[:10]] + ["Rien n'a été corrigé automatiquement."]))
    return len(ecarts)
