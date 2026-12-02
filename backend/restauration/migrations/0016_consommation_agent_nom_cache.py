"""Colonne agent_nom_cache des ventes du bar.

La vente (ConsommationBoutiqueViewSet.create, SQL brut) l'écrivait sans qu'aucune migration ne la crée :
sur PostgreSQL l'INSERT échouait et, dans la transaction de la vente, le « repli » échouait aussi
(« current transaction is aborted ») → toute vente en erreur 500. Ajout tolérant : ne fait rien si la
colonne a déjà été créée à la main sur un serveur.
"""
from django.db import migrations, models


def ajouter_si_absente(apps, schema_editor):
    conn = schema_editor.connection
    with conn.cursor() as c:
        colonnes = [col.name for col in conn.introspection.get_table_description(c, "restauration_consommationboutique")]
    if "agent_nom_cache" in colonnes:
        return
    modele = apps.get_model("restauration", "ConsommationBoutique")
    champ = models.CharField(max_length=200, blank=True, default="")
    champ.set_attributes_from_name("agent_nom_cache")
    schema_editor.add_field(modele, champ)


class Migration(migrations.Migration):
    dependencies = [("restauration", "0015_retire_restaurants_par_defaut")]
    operations = [
        migrations.SeparateDatabaseAndState(
            database_operations=[migrations.RunPython(ajouter_si_absente, migrations.RunPython.noop)],
            state_operations=[migrations.AddField(
                model_name="consommationboutique", name="agent_nom_cache",
                field=models.CharField(blank=True, default="", max_length=200))],
        ),
    ]
