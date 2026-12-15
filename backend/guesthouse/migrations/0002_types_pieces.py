from django.db import migrations

# Types cités par le cahier des charges du client ; l'administration peut en ajouter / masquer.
TYPES = [
    ("salon", "Salon", "🛋️", "#93c5fd", False),
    ("chambre", "Chambre", "🛏️", "#86efac", True),
    ("cuisine", "Cuisine", "🍳", "#fcd34d", False),
    ("salle_de_bains", "Salle de bains", "🛁", "#67e8f9", False),
    ("toilettes", "Toilettes", "🚽", "#a5b4fc", False),
    ("bureau", "Bureau", "💼", "#f9a8d4", False),
]


def creer(apps, schema_editor):
    T = apps.get_model("guesthouse", "TypePieceGH")
    for i, (code, label, icone, couleur, chambre) in enumerate(TYPES):
        T.objects.get_or_create(code=code, defaults={"label": label, "icone": icone, "couleur": couleur,
                                                     "est_chambre": chambre, "ordre": i})


class Migration(migrations.Migration):
    dependencies = [("guesthouse", "0001_initial")]
    operations = [migrations.RunPython(creer, migrations.RunPython.noop)]
