from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import AlerteCampus, SimpleNotification


@receiver(post_save, sender=SimpleNotification)
def push_notification(sender, instance, created, **kwargs):
    """Chaque notification « cloche » destinée à un compte déclenche aussi un push téléphone."""
    if created and instance.user_id:
        from .push import envoyer
        urgent = instance.type_notif == "alerte"
        url = "/sos" if "SOS" in instance.titre else "/"   # SOS : ouvre directement la carte dans l'appli
        envoyer([instance.user_id], instance.titre, instance.message, url, urgent, tag=f"notif-{instance.pk}")
        # Copie WhatsApp selon la catégorie (maintenance, voyages, alertes…) — no-op si non configuré
        from accounts.notifications import relayer_notification_whatsapp
        relayer_notification_whatsapp(instance)


@receiver(post_save, sender=AlerteCampus)
def push_alerte(sender, instance, created, **kwargs):
    """Une alerte active est poussée à TOUS les appareils abonnés (sirène côté téléphone)."""
    if created and instance.active:
        from django.contrib.auth.models import User
        from .push import envoyer
        urgent = instance.type_alerte in ("danger", "warning")
        from django.db.models import Q
        # Tous les appareils : navigateur / PWA (push_subscriptions) ET appli installée (appareils_push_natifs).
        # Avant le 02/12/2026, seuls les abonnés web étaient visés : l'appli Android ne recevait jamais l'alerte.
        cibles = User.objects.filter(is_active=True).filter(
            Q(push_subscriptions__isnull=False) | Q(appareils_push_natifs__isnull=False)).distinct()
        envoyer(list(cibles.values_list("id", flat=True)),
                "🚨 ALERTE" if urgent else "ℹ️ Information", instance.message, "/", urgent, tag=f"alerte-{instance.pk}")
