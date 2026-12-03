"""Accès temporaires : fin automatique des comptes sous-traitants créés en masse (« accès 72 h »).

Avant le 03/12/2026, la durée annoncée à l'écran n'était enregistrée nulle part : ces comptes restaient
actifs indéfiniment. Appelé chaque minute par le planificateur d'asgi.py, et par l'action admin
/api/demandes/desactiver_expires/.
"""
from django.utils import timezone


def desactiver_acces_expires(maintenant=None):
    """Désactive les fiches dont l'accès a expiré + leur compte de connexion (le jeton est alors refusé).
    Renvoie le nombre de fiches désactivées."""
    from django.contrib.auth.models import User
    from .models import Personnel
    maintenant = maintenant or timezone.now()
    expires = Personnel.objects.filter(actif=True, acces_expire_le__isnull=False, acces_expire_le__lte=maintenant)
    ids_users = list(expires.exclude(user__isnull=True).values_list("user_id", flat=True))
    n = expires.update(actif=False)
    if ids_users:
        User.objects.filter(id__in=ids_users, is_staff=False, is_superuser=False).update(is_active=False)
    return n
