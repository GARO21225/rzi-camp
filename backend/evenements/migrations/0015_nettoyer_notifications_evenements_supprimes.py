"""Une seule fois (03/12/2026) : les notifications cloche « 📅 / 🚨 titre » n'étaient pas rattachées à leur
événement ; supprimer l'événement les laissait dans la cloche et l'« Activité récente ».
- rattache celles dont l'événement existe encore (titre exact, envoyées après sa création) ;
- efface celles dont l'événement a été supprimé.
Les notifications de convoi (« 📅 Convoi … replanifié ») et toute autre notification ne sont pas touchées."""
from django.db import migrations


def nettoyer(apps, schema_editor):
    Evenement = apps.get_model("evenements", "Evenement")
    SimpleNotification = apps.get_model("evenements", "SimpleNotification")
    evts = {}
    for e in Evenement.objects.only("id", "titre", "date_creation"):
        for prefixe in ("📅 ", "🚨 "):
            evts.setdefault((prefixe + e.titre)[:200], []).append(e)
    orphelines = []
    for n in SimpleNotification.objects.filter(evenement__isnull=True).filter(titre__regex=r"^(📅|🚨) ").exclude(titre__startswith="📅 Convoi "):
        candidats = [e for e in evts.get(n.titre, []) if not e.date_creation or not n.date_envoi or n.date_envoi >= e.date_creation]
        if candidats:
            SimpleNotification.objects.filter(pk=n.pk).update(evenement_id=candidats[-1].id)
        elif n.type_notif in ("info", "alerte"):
            orphelines.append(n.pk)
    SimpleNotification.objects.filter(pk__in=orphelines).delete()


class Migration(migrations.Migration):
    dependencies = [("evenements", "0014_notif_cloche_et_description")]
    operations = [migrations.RunPython(nettoyer, migrations.RunPython.noop)]
