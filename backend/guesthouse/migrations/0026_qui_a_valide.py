from django.db import migrations


def qui_a_valide(apps, schema_editor):
    """Demandes déjà validées et pas encore remises : retrouver le validateur dans leur suivi."""
    D = apps.get_model("guesthouse", "DemandeStockGH")
    E = apps.get_model("guesthouse", "EtapeDemandeStockGH")
    for d in D.objects.filter(genre="sortie", statut__in=("validee", "en_preparation", "partielle"), valide_par=None):
        e = E.objects.filter(demande=d, action="validee").order_by("-id").first()
        if e and e.par_id:
            D.objects.filter(pk=d.pk).update(valide_par=e.par_id)


class Migration(migrations.Migration):
    dependencies = [("guesthouse", "0025_separation_des_roles")]
    operations = [migrations.RunPython(qui_a_valide, migrations.RunPython.noop)]
