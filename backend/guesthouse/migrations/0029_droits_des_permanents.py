from django.db import migrations


def declarer(apps, schema_editor):
    """Séjours ouverts déjà classés « permanent » et reliés à une fiche : le droit existe dès l'installation."""
    from django.utils import timezone
    Occ, Droit = apps.get_model("guesthouse", "OccupationGH"), apps.get_model("guesthouse", "ResidentPermanentGH")
    pieces, personnes = set(), set()
    # le modèle historique n'a pas le filtre « hotel » du gestionnaire
    for o in Occ._base_manager.filter(hotel=False, type_resident="permanent", personnel__isnull=False, piece__isnull=False, statut__in=("en_cours", "prevue")).order_by("statut", "date_arrivee", "id"):
        if o.piece_id in pieces or o.personnel_id in personnes:
            continue
        pieces.add(o.piece_id)
        personnes.add(o.personnel_id)
        Droit.objects.create(personnel_id=o.personnel_id, piece_id=o.piece_id, date_debut=min(o.date_arrivee, timezone.localdate()), affecte_par_id=o.enregistre_par_id)


class Migration(migrations.Migration):
    dependencies = [("guesthouse", "0028_resident_permanent")]
    operations = [migrations.RunPython(declarer, migrations.RunPython.noop)]
