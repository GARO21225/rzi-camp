"""Warehouse de la Guest House : SEUL point qui modifie le stock (18/12/2026).

Entrée (+q), sortie (−q, refusée au-delà du stock : on corrige d'abord l'inventaire), correction d'inventaire
(stock compté = q). La ligne de l'article est verrouillée (select_for_update) le temps du calcul : deux
mouvements simultanés ne s'écrasent jamais."""
from django.db import transaction

from .models import ArticleStockGH, MouvementStockGH

# Catégories proposées par défaut (modifiables : toute autre catégorie saisie est gardée)
CATEGORIES_PAR_DEFAUT = ["Boissons", "Vivres", "Entretien", "Hygiène", "Linge", "Fournitures", "Petit équipement"]
MOTIFS_PAR_TYPE = {
    "entree": ("achat", "retour", "transfert", "autre"),
    "sortie": ("consommation", "perte", "transfert", "autre"),
    "correction": ("inventaire",),
}


class MouvementRefuse(ValueError):
    pass


def _nom(user):
    if user is not None and getattr(user, "is_authenticated", False):
        return (user.get_full_name() or user.username)[:150]
    return ""


def enregistrer(article_id, type_mouvement, quantite, user=None, motif=None, **details):
    """Applique un mouvement et le journalise. quantite = nombre d'unités (entier ≥ 0 ; > 0 hors correction).
    details : prix_unitaire, fournisseur, reference, destination, commentaire. Renvoie le MouvementStockGH."""
    if type_mouvement not in MOTIFS_PAR_TYPE:
        raise MouvementRefuse("Type de mouvement inconnu.")
    try:
        q = int(str(quantite).strip())
    except (TypeError, ValueError):
        raise MouvementRefuse("Quantité invalide (nombre entier).") from None
    if q < 0 or q > 1_000_000 or (q == 0 and type_mouvement != "correction"):
        raise MouvementRefuse("Quantité invalide.")
    motif = motif or MOTIFS_PAR_TYPE[type_mouvement][0]
    if motif not in MOTIFS_PAR_TYPE[type_mouvement]:
        raise MouvementRefuse("Motif incompatible avec ce type de mouvement.")
    with transaction.atomic():
        art = ArticleStockGH.objects.select_for_update().get(pk=article_id)
        avant = art.stock
        if type_mouvement == "entree":
            apres = avant + q
        elif type_mouvement == "sortie":
            if q > avant:
                raise MouvementRefuse(f"Stock insuffisant : {avant} {art.unite} en stock pour « {art.nom} ». "
                                      "Si le stock réel est différent, faites d'abord une correction d'inventaire.")
            apres = avant - q
        else:
            apres = q
        ArticleStockGH.objects.filter(pk=art.pk).update(stock=apres)
        return MouvementStockGH.objects.create(
            article=art, type_mouvement=type_mouvement, motif=motif, quantite=apres - avant,
            stock_avant=avant, stock_apres=apres, par=user if _nom(user) else None, par_nom=_nom(user),
            prix_unitaire=details.get("prix_unitaire") or None,
            fournisseur=(details.get("fournisseur") or "")[:150], reference=(details.get("reference") or "")[:80],
            destination=(details.get("destination") or "")[:80], commentaire=details.get("commentaire") or "")
