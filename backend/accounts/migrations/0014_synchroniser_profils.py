from django.db import migrations


def sync(apps, schema_editor):
    """Aligne une fois pour toutes les comptes existants (nouveaux profils créés depuis)."""
    from django.db import transaction
    try:
        # Point de sauvegarde : sur PostgreSQL, une erreur SQL (ici le code ACTUEL de l'appli qui lit
        # une colonne pas encore créée à ce stade, sur une base neuve) rendait toute la suite de la
        # migration inutilisable (« current transaction is aborted ») → installation impossible.
        # SQLite ne le montrait pas. La synchronisation se refait à chaque démarrage de toute façon.
        with transaction.atomic():
            from accounts.profils import synchroniser_profils
            synchroniser_profils()
    except Exception as e:  # ne jamais bloquer un déploiement
        print(f"  [sync profils] ignoré : {e}")


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0013_alter_smsmessage_canal_alter_smsmessage_destinataire"),
        ("residences", "0026_batiment_etage"),
    ]
    operations = [migrations.RunPython(sync, migrations.RunPython.noop)]
