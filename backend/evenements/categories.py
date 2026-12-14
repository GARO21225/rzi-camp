"""Catégories de destinataires des événements, choisies dans Paramétrage (demande d'Edgar, 02/12/2026).

Une catégorie = un code : « admin » (tous les comptes administrateurs, même sans fiche Personnel)
ou un profil métier (Personnel.profil / rôle de compte : securite, medical, hse, manager…, y compris
les rôles personnalisés créés dans Paramétrage → Rôles & Accès).
Utilisé par :
  - GroupeDiffusion.categories : qui reçoit les événements envoyés à ce groupe ;
  - le paramètre « evenements_copie_categories » : qui reçoit une COPIE de TOUS les événements.
"""
from django.contrib.auth.models import User
from django.db.models import Q
import logging
logger = logging.getLogger(__name__)

CLE_COPIE = "evenements_copie_categories"
COPIE_DEFAUT = "admin"


def categories_disponibles():
    """[(code, libellé)] : administrateurs + profils métier connus + rôles personnalisés."""
    from residences.models import Personnel
    liste = [("admin", "Administrateurs")]
    vus = {"admin"}
    for code, lib in Personnel.PROFIL_CHOICES:
        if code not in vus:
            liste.append((code, lib)); vus.add(code)
    try:
        from accounts.models import RoleCustom
        for code, lib in RoleCustom.objects.values_list("code", "label"):
            if code not in vus:
                liste.append((code, lib)); vus.add(code)
    except Exception:
        logger.warning("categories_disponibles : échec ignoré (non bloquant)", exc_info=True)
    return liste


def lire_codes(texte):
    return [c.strip() for c in (texte or "").split(",") if c.strip()]


def comptes_des_categories(codes):
    """Comptes actifs appartenant à au moins une des catégories."""
    codes = [c for c in codes if c]
    if not codes:
        return User.objects.none()
    q = Q(personnel__profil__in=codes) | Q(profile__role__in=codes)
    if "admin" in codes:
        q |= Q(is_staff=True) | Q(is_superuser=True)
    return User.objects.filter(is_active=True).filter(q).distinct()


def codes_copie():
    from accounts.models import Parametre
    valeur = Parametre.get(CLE_COPIE, None)
    return lire_codes(COPIE_DEFAUT if valeur is None else valeur)
