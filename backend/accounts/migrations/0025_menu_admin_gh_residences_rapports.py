from django.db import migrations

AVANT = ["/personnel", "/guesthouse", "/demandes", "/boutique", "/maintenance", "/carte", "/evenements", "/parametrage"]
APRES = ["/personnel", "/residences", "/guesthouse", "/demandes", "/boutique", "/maintenance", "/carte", "/evenements",
         "/rapports", "/parametrage"]


def ajouter(apps, schema_editor):
    """16/12/2026 (Edgar) : Résidences (chambres du BIM) et Rapports (Guest House seulement) dans le menu de
    l'Admin Guest House. Seulement si le menu est celui posé par 0024 (jamais un menu personnalisé)."""
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    for r in RoleCustom.objects.filter(code="admin_guesthouse"):
        if list(r.menu_pages or []) == AVANT:
            r.menu_pages = APRES
            r.save(update_fields=["menu_pages"])


def retour(apps, schema_editor):
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    RoleCustom.objects.filter(code="admin_guesthouse", menu_pages=APRES).update(menu_pages=AVANT)


class Migration(migrations.Migration):
    dependencies = [("accounts", "0024_menu_admin_gh_personnel")]
    operations = [migrations.RunPython(ajouter, retour)]
