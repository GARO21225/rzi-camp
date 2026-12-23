from django.db import migrations


def ranger(apps, schema_editor):
    """Notifications déjà envoyées : leur module, déduit comme pour les nouvelles. Rien d'autre n'est modifié."""
    from evenements.centre import categorie_de
    from evenements.signals import page_notification
    N = apps.get_model("evenements", "SimpleNotification")
    dernier = 0
    while True:
        lot = list(N.objects.filter(pk__gt=dernier, categorie="").order_by("pk").only("pk", "titre", "lien", "evenement_id")[:2000])
        if not lot:
            return
        par = {}
        for n in lot:
            page = "/evenements" if n.evenement_id and not n.lien else n.lien or page_notification(n.titre)
            par.setdefault(categorie_de(n.titre, page), []).append(n.pk)
        for cat, ids in par.items():
            N.objects.filter(pk__in=ids).update(categorie=cat)
        dernier = lot[-1].pk


class Migration(migrations.Migration):
    dependencies = [("evenements", "0024_centre_notifications")]
    operations = [migrations.RunPython(ranger, migrations.RunPython.noop)]
