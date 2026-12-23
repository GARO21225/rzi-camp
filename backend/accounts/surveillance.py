"""Surveillance de l'exploitation (07/12/2026, phase pilote) — lancée par le planificateur d'asgi.py.

- alerter_si_erreurs() : rafale d'erreurs serveur (500) → UNE alerte aux admins (cloche + push + copie
  WhatsApp « alertes »), au plus une par heure. Les 500 sont comptées par JsonErrorMiddleware
  (compter_erreur), par tranche de 10 minutes, dans le cache partagé (Redis).
- relancer_dossiers_en_attente() : chaque jour dès 8 h, UN récapitulatif aux admins des demandes,
  pannes et plaintes restées sans réponse depuis plus de 24 h.
Un serveur complètement à l'arrêt ne peut pas prévenir lui-même : voir deploy/SURVEILLANCE.md
(sonde externe gratuite).
"""
import time

from django.core.cache import cache
from django.utils import timezone

SEUIL_ERREURS = 20          # erreurs 500 sur ~10-20 minutes
TRANCHE_S = 600
DELAI_RELANCE_H = 24


def _tranche(t=None):
    return int((t or time.time()) // TRANCHE_S)


def compter_erreur():
    """Appelée à chaque erreur 500 (JsonErrorMiddleware). Ne lève jamais."""
    try:
        cle = f"erreurs500_{_tranche()}"
        cache.add(cle, 0, TRANCHE_S * 3)
        cache.incr(cle)
    except Exception:
        pass


def erreurs_recentes():
    t = _tranche()
    return sum(int(cache.get(f"erreurs500_{x}") or 0) for x in (t, t - 1))


def _prevenir_admins(titre, message, lien=""):
    from accounts.destinataires import comptes_admin
    from evenements.models import SimpleNotification
    champs = {"lien": lien} if lien and "lien" in {f.name for f in SimpleNotification._meta.get_fields()} else {}
    for u in comptes_admin():
        SimpleNotification.objects.create(user=u, titre=titre, message=message, type_notif="alerte", **champs)


def alerter_si_erreurs():
    n = erreurs_recentes()
    if n < SEUIL_ERREURS or not cache.add("alerte_erreurs500", 1, 3600):
        return False
    _prevenir_admins("⚠️ Serveur : erreurs en série",
                     f"{n} erreurs serveur ces 20 dernières minutes. Des utilisateurs peuvent être bloqués. "
                     "Journal : docker compose logs backend --since 30m | grep -i error")
    return True


def dossiers_en_attente(maintenant=None):
    from maintenance.models import Incident
    from residences.models import Demande, Plainte
    limite = (maintenant or timezone.now()) - timezone.timedelta(hours=DELAI_RELANCE_H)
    return {
        "demandes": Demande.objects.filter(statut__in=Demande.A_VALIDER, date_creation__lt=limite).count(),
        "pannes": Incident.objects.filter(statut="declare", date_creation__lt=limite).count(),
        "plaintes": Plainte.objects.filter(statut="nouvelle", date_creation__lt=limite).count(),
    }


def relancer_dossiers_en_attente():
    maintenant = timezone.localtime()
    if maintenant.hour < 8:
        return None
    if not cache.add(f"relance_attente_{maintenant.date().isoformat()}", 1, 26 * 3600):
        return None
    n = dossiers_en_attente()
    if not any(n.values()):
        return n
    morceaux = [f"{v} {lib}" for v, lib in ((n["demandes"], "demande(s)"), (n["pannes"], "panne(s) non prise(s) en charge"),
                                            (n["plaintes"], "plainte(s)")) if v]
    _prevenir_admins("⏳ Dossiers sans réponse depuis plus de 24 h", " · ".join(morceaux) + ". Ouvrez Demandes pour les traiter.")
    return n
