from django.db import migrations

AVANT = ["/guesthouse", "/demandes", "/boutique", "/maintenance", "/carte", "/evenements", "/parametrage"]
APRES = ["/personnel", "/guesthouse", "/demandes", "/boutique", "/maintenance", "/carte", "/evenements", "/parametrage"]


def ajouter_personnel(apps, schema_editor):
    """16/12/2026 (Edgar : « il doit pouvoir voir le personnel et créer ») : « Personnel » dans le menu de
    l'Admin Guest House. Seulement si le menu est celui posé par 0023 (jamais un menu personnalisé)."""
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    for r in RoleCustom.objects.filter(code="admin_guesthouse"):
        if list(r.menu_pages or []) == AVANT:
            r.menu_pages = APRES
            r.save(update_fields=["menu_pages"])


def retour(apps, schema_editor):
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    RoleCustom.objects.filter(code="admin_guesthouse", menu_pages=APRES).update(menu_pages=AVANT)


class Migration(migrations.Migration):
    dependencies = [("accounts", "0023_menu_admin_guesthouse")]
    operations = [migrations.RunPython(ajouter_personnel, retour)]
