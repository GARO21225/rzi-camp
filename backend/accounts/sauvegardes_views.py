"""État des sauvegardes automatiques, vu depuis l'appli (admin).

Les sauvegardes sont faites par le service « sauvegarde » de docker-compose.yml
(deploy/sauvegarde-auto.sh), qui écrit son état dans <dossier>/controle/etat.json.
Le backend monte ce dossier (SAUVEGARDES_DIR, /sauvegardes par défaut) : lecture de
l'état, demande de sauvegarde immédiate (fichier controle/demande), téléchargement
d'une copie (.dump restaurable par deploy/restore.sh) pour la garder hors du serveur.
Le fichier .env (clé secrète) n'est JAMAIS téléchargeable par l'appli.
"""
import json
import os
import re
from datetime import datetime, timezone as tz
from pathlib import Path

from django.contrib.auth.models import User
from django.http import FileResponse
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
import logging
logger = logging.getLogger(__name__)

MOTIF_DUMP = re.compile(r"^rzi_camp_\d{8}_\d{6}\.dump$")
AGE_MAX_H = 26   # au-delà : la sauvegarde quotidienne n'a pas tourné


def _dossier():
    return Path(os.environ.get("SAUVEGARDES_DIR", "/sauvegardes"))


def _est_admin(u):
    return u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"


def etat_sauvegardes():
    d = _dossier()
    try:
        etat = json.loads((d / "controle" / "etat.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"installe": False, "alerte": True,
                "message": "Sauvegarde automatique non installée sur le serveur (service « sauvegarde » absent)."}
    except Exception:
        return {"installe": True, "alerte": True, "message": "État des sauvegardes illisible."}
    liste = etat.get("sauvegardes") or []
    age_h = None
    if liste:
        try:
            derniere = datetime.strptime(liste[0]["date"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=tz.utc)
            age_h = round((datetime.now(tz.utc) - derniere).total_seconds() / 3600, 1)
        except Exception:
            logger.warning("etat_sauvegardes : échec ignoré (non bloquant)", exc_info=True)
    libre, total = etat.get("disque_libre") or 0, etat.get("disque_total") or 0
    disque_faible = bool(total) and (libre < 2 * 1024 ** 3 or libre < total * 0.10)
    try:
        copie = json.loads((d / "controle" / "copie_distante.json").read_text(encoding="utf-8"))
    except Exception:
        copie = {"statut": "non_configuree"}
    copie_en_echec = copie.get("statut") == "erreur"
    alerte = etat.get("statut") == "erreur" or age_h is None or age_h > AGE_MAX_H or disque_faible or copie_en_echec
    return {**etat, "installe": True, "age_heures": age_h, "alerte": alerte, "disque_faible": disque_faible,
            "copie_distante": copie,
            "demande_en_cours": (d / "controle" / "demande").exists()}


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def sauvegardes(request):
    if not _est_admin(request.user):
        return Response({"detail": "Réservé aux administrateurs."}, status=403)
    if request.method == "POST":
        ctrl = _dossier() / "controle"
        if not ctrl.is_dir():
            return Response({"detail": "Sauvegarde automatique non installée sur le serveur."}, status=409)
        try:
            (ctrl / "demande").write_text(request.user.username, encoding="utf-8")
        except OSError:
            return Response({"detail": "Impossible de demander la sauvegarde (dossier en lecture seule)."}, status=409)
        return Response({"detail": "Sauvegarde demandée : elle démarre dans la minute."}, status=202)
    return Response(etat_sauvegardes())


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def telecharger_sauvegarde(request, fichier):
    if not _est_admin(request.user):
        return Response({"detail": "Réservé aux administrateurs."}, status=403)
    if not MOTIF_DUMP.match(fichier):
        return Response({"detail": "Fichier inconnu."}, status=404)
    chemin = _dossier() / fichier
    if not chemin.is_file():
        return Response({"detail": "Fichier introuvable."}, status=404)
    return FileResponse(open(chemin, "rb"), as_attachment=True, filename=fichier,
                        content_type="application/octet-stream")


def alerter_si_sauvegarde_en_retard():
    """Appelé chaque minute par le planificateur (rzi_camp/asgi.py) : si la sauvegarde
    automatique est installée mais en retard / en échec, prévient les admins UNE fois par jour
    (cloche + push + copie WhatsApp « alertes »). Rien tant que le service n'est pas installé."""
    from django.core.cache import cache
    from django.db.models import Q
    from django.utils import timezone
    e = etat_sauvegardes()
    if not e.get("installe") or not e.get("alerte"):
        return False
    cle = f"alerte_sauvegarde_{timezone.localdate().isoformat()}"
    if not cache.add(cle, 1, 26 * 3600):
        return False
    from evenements.models import SimpleNotification
    if e.get("statut") == "erreur":
        detail = f"Dernière tentative échouée : {e.get('message')}"
    elif e.get("copie_distante", {}).get("statut") == "erreur":
        detail = f"La copie vers le serveur de secours a échoué : {e['copie_distante'].get('message', '')}"
    elif e.get("disque_faible"):
        go = round((e.get("disque_libre") or 0) / 1024 ** 3, 1)
        detail = f"Disque du serveur presque plein ({go} Go libres) : les sauvegardes risquent d'échouer."
    else:
        detail = f"Aucune sauvegarde depuis {e.get('age_heures') or '?'} h."
    for u in User.objects.filter(is_active=True).filter(Q(is_staff=True) | Q(is_superuser=True) | Q(profile__role="admin")).distinct():
        SimpleNotification.objects.create(user=u, titre="💾 Sauvegardes du serveur : action requise", type_notif="alerte",
                                          message=f"{detail} Voir Diagnostic → Sauvegardes automatiques.")
    return True
