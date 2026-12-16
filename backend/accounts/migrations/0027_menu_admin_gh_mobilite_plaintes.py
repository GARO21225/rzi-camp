from django.db import migrations

AVANT = ["/personnel", "/annuaire", "/residences", "/guesthouse", "/demandes", "/boutique", "/maintenance", "/carte",
         "/evenements", "/rapports", "/historique", "/parametrage"]
APRES = ["/personnel", "/annuaire", "/residences", "/rotations", "/guesthouse", "/demandes", "/boutique", "/maintenance",
         "/plaintes", "/carte", "/evenements", "/rapports", "/historique", "/parametrage"]


def completer(apps, schema_editor):
    """16/12/2026 (Edgar : « Mobilité et Plaintes ») : Centre de Mobilité et Plaintes (expatriés / logés Guest
    House) dans le menu de l'Admin Guest House. Seulement si le menu est celui posé par 0026."""
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    for r in RoleCustom.objects.filter(code="admin_guesthouse"):
        if list(r.menu_pages or []) == AVANT:
            r.menu_pages = APRES
            r.save(update_fields=["menu_pages"])


def retour(apps, schema_editor):
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    RoleCustom.objects.filter(code="admin_guesthouse", menu_pages=APRES).update(menu_pages=AVANT)


class Migration(migrations.Migration):
    dependencies = [("accounts", "0026_menu_admin_gh_complet")]
    operations = [migrations.RunPython(completer, retour)]
