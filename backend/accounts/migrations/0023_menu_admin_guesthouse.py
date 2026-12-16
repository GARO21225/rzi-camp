from django.db import migrations

ANCIEN = ["/guesthouse", "/carte", "/evenements"]
NOUVEAU = ["/guesthouse", "/demandes", "/boutique", "/maintenance", "/carte", "/evenements", "/parametrage"]


def menu_admin(apps, schema_editor):
    """16/12/2026 (demande d'Edgar) : l'Admin Guest House est un administrateur — bar (warehouse),
    maintenance de la Guest House, Paramétrage, demandes. Ne remplace que le menu d'origine (0022) :
    un menu déjà personnalisé par un Super Admin dans Paramétrage → Rôles & Accès est laissé tel quel."""
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    for r in RoleCustom.objects.filter(code="admin_guesthouse"):
        if list(r.menu_pages or []) == ANCIEN:
            r.menu_pages = NOUVEAU
            r.save(update_fields=["menu_pages"])


def retour(apps, schema_editor):
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    RoleCustom.objects.filter(code="admin_guesthouse", menu_pages=NOUVEAU).update(menu_pages=ANCIEN)


class Migration(migrations.Migration):
    dependencies = [("accounts", "0022_roles_perimetres")]
    operations = [migrations.RunPython(menu_admin, retour)]
