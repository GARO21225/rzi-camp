"""Passage en production (02/12/2026) : effacer les plaintes, la maintenance et les événements PASSÉS
saisis pendant les essais. Réservé aux ADMINS (écran Diagnostic → « Passage en production ») ;
aussi en ligne de commande : python manage.py vider_avant_production [--confirmer].

Effacé : toutes les plaintes ; tout l'historique des DEMANDES (résidence, voyage, maintenance —
demande du 05/12/2026 ; un voyage déjà créé depuis une demande est gardé, son lien passe à vide) ; tous les incidents de maintenance et leurs messages ; les événements
terminés (fin passée, ou début avant aujourd'hui sans fin) avec leurs notifications et QR codes ;
les notifications de la cloche sur les plaintes / la maintenance / les demandes (🧹, 🔧, 💬 Maintenance, 📋).
Jamais touché : personnel, comptes, chambres, voyages, restauration, inductions, paramètres, SOS.
Exige une sauvegarde automatique de moins de 3 h (pour pouvoir tout récupérer) ; une seule transaction.
"""
import json
import os
from datetime import datetime, timezone as tz
from pathlib import Path

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

AGE_MAX_SAUVEGARDE_H = 3
PHRASE = "EFFACER"
ORDRE = ("notifications", "demandes", "plaintes", "incidents", "evenements")
LIBELLES = {
    "demandes": "Historique des demandes",
    "plaintes": "Plaintes",
    "incidents": "Incidents de maintenance",
    "commentaires": "Messages / commentaires de maintenance",
    "evenements": "Événements passés",
    "notifications": "Notifications de la cloche (plaintes / maintenance / demandes)",
}


def _est_admin(u):
    return bool(u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin")


def age_derniere_sauvegarde_h():
    try:
        d = Path(os.environ.get("SAUVEGARDES_DIR", "/sauvegardes"))
        etat = json.loads((d / "controle" / "etat.json").read_text(encoding="utf-8"))
        date = datetime.strptime(etat["sauvegardes"][0]["date"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=tz.utc)
        return round((datetime.now(tz.utc) - date).total_seconds() / 3600, 1)
    except Exception:
        return None


def selections():
    from evenements.models import Evenement, SimpleNotification
    from maintenance.models import CommentaireIncident, Incident
    from residences.models import Demande, Plainte
    maintenant = timezone.now()
    debut_jour = timezone.localtime(maintenant).replace(hour=0, minute=0, second=0, microsecond=0)
    return {
        "demandes": Demande.objects.all(),
        "plaintes": Plainte.objects.all(),
        "incidents": Incident.objects.all(),
        "commentaires": CommentaireIncident.objects.all(),
        "evenements": Evenement.objects.filter(Q(date_fin__lt=maintenant) | Q(date_fin__isnull=True, date_debut__lt=debut_jour)),
        "notifications": SimpleNotification.objects.filter(
            Q(titre__startswith="🧹") | Q(titre__startswith="🔧") | Q(titre__startswith="💬 Maintenance")
            | Q(titre__startswith="📋")),
    }


def compter():
    return {k: qs.count() for k, qs in selections().items()}


def effacer():
    """Efface dans UNE transaction ; renvoie les nombres effacés (avant suppression)."""
    with transaction.atomic():
        avant = compter()
        for cle in ORDRE:      # commentaires : en cascade avec les incidents
            selections()[cle].delete()
    return avant


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def vider_avant_production(request):
    if not _est_admin(request.user):
        return Response({"detail": "Réservé aux administrateurs."}, status=403)
    age = age_derniere_sauvegarde_h()
    if request.method == "GET":
        return Response({"a_effacer": compter(), "libelles": LIBELLES, "phrase": PHRASE,
                         "age_sauvegarde_h": age, "sauvegarde_ok": age is not None and age <= AGE_MAX_SAUVEGARDE_H})
    if (request.data.get("confirmation") or "").strip().upper() != PHRASE:
        return Response({"detail": f"Tapez {PHRASE} pour confirmer."}, status=400)
    if age is None or age > AGE_MAX_SAUVEGARDE_H:
        return Response({"detail": "Faites d'abord « Sauvegarder maintenant » (sauvegarde de moins de 3 h exigée) : "
                                   "elle permet de tout récupérer en cas d'erreur."}, status=409)
    efface = effacer()
    import logging
    logging.getLogger(__name__).warning("Passage en production : %s effacé par %s", efface, request.user.username)
    return Response({"efface": efface, "detail": "Demandes, plaintes, maintenance et événements passés effacés."})
