"""File d'attente des SMS en nombre (voir accounts.models.SMSEnAttente)."""
from django.db import transaction

PAR_MINUTE = 50


def mettre_en_file(numeros, texte, campagne="", type_message="notification"):
    from .models import SMSEnAttente
    lignes = [SMSEnAttente(numero=n, texte=texte, campagne=campagne, type_message=type_message) for n in numeros if n]
    SMSEnAttente.objects.bulk_create(lignes)
    return len(lignes)


def envoyer_file(maximum=PAR_MINUTE):
    """Envoie au plus `maximum` SMS en attente (appelé chaque minute par le planificateur).
    Chaque ligne est retirée de la file AVANT l'envoi (verrou SKIP LOCKED) : deux processus ne
    peuvent pas envoyer le même SMS."""
    from .models import SMSEnAttente
    from .sms import envoyer_sms
    envoyes = 0
    for _ in range(maximum):
        with transaction.atomic():
            ligne = SMSEnAttente.objects.select_for_update(skip_locked=True).order_by("id").first()
            if ligne is None:
                break
            numero, texte, campagne, type_message = ligne.numero, ligne.texte, ligne.campagne, ligne.type_message
            ligne.delete()
        envoyer_sms(numero, texte, canal="sms", type_message=type_message, campagne=campagne)
        envoyes += 1
    return envoyes
