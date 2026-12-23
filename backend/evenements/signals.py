import re

from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import AlerteCampus, SimpleNotification


def page_notification(titre):
    """Page déduite du titre quand la notification n'a pas de `lien` (anciennes notifications, envois simples).
    SEUL endroit : la cloche et le téléphone passent tous deux par `SimpleNotification.page`."""
    t = (titre or "").lower()
    if t.startswith("📷 vous scannez"):   # en premier : le titre contient le nom libre de l'événement
        return "/evenements"
    if t.startswith("🏨 hôtel"):
        return "/hotels"
    if t.startswith("🧳 vous partez"):
        return "/accueil"
    if t.startswith("🧭 sorties en ville"):
        return "/sorties"
    if "sos" in t:
        return "/sos"
    if "guest house · warehouse" in t:
        if "· chambre" in t:
            return "/warehouse?vue=chambres"
        if "· inventaires" in t:
            return "/warehouse?vue=inventaires"
        if "· péremptions" in t:
            return "/warehouse?vue=lots"
        m = re.search(r"(ds|da|bc|rf|inv)-0*(\d+)", t)
        return f"/warehouse?{dict(ds='demande', da='achat', bc='commande', rf='reforme', inv='inventaire')[m[1]]}={m[2]}" if m else "/warehouse"
    if "guest house · transfert" in t or "guest house · hôtel" in t:
        return "/parcours"
    if "guest house" in t:
        return "/guesthouse"
    if "départ résidence" in t or "départ prévu" in t:
        return "/?departs=1"
    if "confirmez-vous votre départ" in t:
        return "/accueil"
    if "serveur" in t or "sauvegarde" in t:
        return "/status"
    if "plainte" in t or "🧹" in t:
        return "/plaintes"
    if any(m in t for m in ("maintenance", "incident", "tâche", "🔧")):
        m = re.search(r"incident #(\d+)", t)
        return f"/maintenance?incident={m[1]}" if m else "/maintenance"
    if "demande" in t:
        return "/demandes"
    if any(m in t for m in ("convoi", "départ", "mobilit", "voyage")):
        return "/rotations"
    return "/accueil"


@receiver(post_save, sender=SimpleNotification)
def push_notification(sender, instance, created, **kwargs):
    """Chaque notification « cloche » destinée à un compte déclenche aussi un push téléphone."""
    if created and instance.user_id:
        from .push import envoyer
        urgent = instance.type_notif == "alerte"
        envoyer([instance.user_id], instance.titre, instance.message, instance.page, urgent,
                tag=f"notif-{instance.pk}")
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
