"""Journal des mouvements de stock du bar / Warehouse (MouvementStock). Ne bloque JAMAIS l'opération
qui l'appelle (vente, ajustement) : point de sauvegarde + journal en cas d'échec."""
import logging

from django.db import transaction

logger = logging.getLogger(__name__)


def enregistrer_mouvement(article_id, type_mouvement, quantite, stock_avant=None, stock_apres=None,
                          motif="", user=None, vente_id=None):
    from .models import MouvementStock
    if not quantite and type_mouvement != "correction":
        return None
    try:
        with transaction.atomic():
            nom = ""
            if user is not None and getattr(user, "is_authenticated", False):
                nom = (user.get_full_name() or user.username)[:150]
            return MouvementStock.objects.create(
                article_id=article_id, type_mouvement=type_mouvement, quantite=int(quantite),
                stock_avant=stock_avant, stock_apres=stock_apres, motif=(motif or "")[:255],
                par=user if nom else None, par_nom=nom, vente_id=vente_id)
    except Exception:
        logger.warning("enregistrer_mouvement : échec ignoré (non bloquant)", exc_info=True)
        return None
