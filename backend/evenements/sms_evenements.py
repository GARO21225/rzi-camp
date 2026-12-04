"""
SMS d'un événement (04/12/2026, demande d'Edgar) : en plus de la cloche / du push, un SMS court aux
personnes ciblées QUI ONT UN NUMÉRO, si
  - le paramètre « sms_evenements » vaut oui (Paramétrage, désactivé par défaut : chaque SMS est payé) ;
  - la case « Envoyer aussi par SMS » de l'événement est cochée (Evenement.envoyer_sms).
Seules les personnes notifiées pour la 1re fois reçoivent le SMS (relancer « Notifier » ne renvoie rien).
Envoi en arrière-plan, 1 SMS par ~1,1 s : SMS Pro limite à 60 requêtes / minute.
"""
import sys
import threading
import time

from django.db import connection, transaction

PAUSE_S = 1.1
LONGUEUR_MAX = 160   # 1 seul SMS


def sms_evenements_actifs():
    from accounts.models import Parametre
    return str(Parametre.get("sms_evenements", "non")).strip().lower() in ("oui", "1", "true", "on")


def texte_sms_evenement(evt):
    from accounts.models import Parametre
    from django.utils import timezone
    nom_app = Parametre.get("nom_application", "Roxgold SiteLife")
    urgent = evt.type_event in ("alerte", "securite")
    d = timezone.localtime(evt.date_debut) if timezone.is_aware(evt.date_debut) else evt.date_debut
    debut = f"{nom_app} - {'ALERTE : ' if urgent else ''}{evt.titre}"
    quand = f" le {d:%d/%m} à {d:%H:%M}" if not urgent else ""
    ou = f", {evt.lieu}" if evt.lieu else ""
    texte = f"{debut}{quand}{ou}."
    if evt.description:
        texte += " " + " ".join(evt.description.split())
    from accounts.sms_texte import texte_sms
    texte = texte_sms(texte)
    return texte if len(texte) <= LONGUEUR_MAX else texte[:LONGUEUR_MAX - 3].rstrip() + "..."


def planifier_sms(evt, personnel_ids):
    """Renvoie le nombre de SMS prévus (personnes avec un numéro) et lance l'envoi après validation."""
    if not personnel_ids or not getattr(evt, "envoyer_sms", False) or not sms_evenements_actifs():
        return 0
    from residences.models import Personnel
    cibles = list(Personnel.objects.filter(id__in=personnel_ids).exclude(telephone__isnull=True)
                  .exclude(telephone="").values_list("telephone", flat=True))
    if not cibles:
        return 0
    texte = texte_sms_evenement(evt)
    campagne = f"evenement-{evt.id}"
    if len(sys.argv) > 1 and sys.argv[1] == "test":
        envoyer_lot(cibles, texte, campagne, pause=0)   # pas de fil d'exécution pendant les tests
    else:
        transaction.on_commit(lambda: threading.Thread(
            target=envoyer_lot, args=(cibles, texte, campagne), daemon=True, name="sms-evenement").start())
    return len(cibles)


def envoyer_lot(numeros, texte, campagne, pause=PAUSE_S):
    from accounts.sms import envoyer_sms
    try:
        for i, numero in enumerate(numeros):
            if i and pause:
                time.sleep(pause)
            envoyer_sms(numero, texte, canal="sms", type_message="notification", campagne=campagne)
    finally:
        if threading.current_thread() is not threading.main_thread():
            connection.close()
