"""Personnes désignées pour scanner un événement (22/12/2026, demande d'Edgar).

Avant : seuls les administrateurs pouvaient scanner les QR et tickets. Désormais l'admin choisit, pour
CHAQUE événement, des personnes ayant un compte ; elles ne voient que le bouton « Scanner » de cet
événement (pas le rapport, pas les listes de noms, pas les réglages)."""
import logging

from django.contrib.auth.models import User

logger = logging.getLogger(__name__)


def est_admin(u):
    return bool(u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin")


def peut_scanner(u, evt):
    # .all() et non .filter() : profite du préchargement dans les listes (0 requête par événement).
    return est_admin(u) or any(s.id == u.id for s in evt.scanneurs.all())


def nom(u):
    fiche = getattr(u, "personnel", None)
    return f"{fiche.nom} {fiche.prenom}".strip() if fiche else (u.get_full_name() or u.username)


def _ligne(u):
    fiche = getattr(u, "personnel", None)
    return {"id": u.id, "nom": nom(u), "societe": fiche.societe if fiche else ""}


def candidats():
    """Comptes utilisables : actifs, fiche non archivée, et pas déjà administrateurs (ils scannent déjà)."""
    comptes = (User.objects.filter(is_active=True, is_staff=False, is_superuser=False)
               .exclude(profile__role="admin").exclude(personnel__actif=False).select_related("personnel"))
    return sorted((_ligne(u) for u in comptes), key=lambda l: l["nom"].lower())


def liste(evt):
    return sorted((_ligne(u) for u in evt.scanneurs.select_related("personnel")), key=lambda l: l["nom"].lower())


def affecter(evt, ids, par):
    """Remplace la liste ; prévient seulement les personnes AJOUTÉES. Renvoie leur nombre."""
    from .models import SimpleNotification
    avant = set(evt.scanneurs.values_list("id", flat=True))
    voulus = {u.id: u for u in User.objects.filter(pk__in=ids, is_active=True).select_related("personnel")}
    evt.scanneurs.set(voulus.values())
    nouveaux = [u for i, u in voulus.items() if i not in avant]
    # Retiré : sa notification disparaît aussi (elle l'enverrait vers un bouton qu'il n'a plus).
    titre = f"📷 Vous scannez : {evt.titre}"[:200]
    SimpleNotification.objects.filter(evenement=evt, titre=titre, user_id__in=avant - set(voulus)).delete()
    for u in nouveaux:   # un par un : bulk_create ne déclenche ni push ni WhatsApp
        try:
            SimpleNotification.objects.create(
                user=u, evenement=evt, type_notif="info", titre=titre,
                message=f"{nom(par)} vous a désigné(e) pour scanner les QR et tickets. Ouvrez Événements puis « Scanner ».")
        except Exception:
            logger.warning("affecter : échec ignoré (non bloquant)", exc_info=True)
    return len(nouveaux)
