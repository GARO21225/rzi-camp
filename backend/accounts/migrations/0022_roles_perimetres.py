from django.db import migrations


def creer_roles(apps, schema_editor):
    """Extension Guest House : les admins actuels deviennent « Super Admin » (libellé seulement),
    + rôles « Admin Camp » et « Admin Guest House » (accounts/perimetres.py)."""
    RoleCustom = apps.get_model("accounts", "RoleCustom")
    RoleCustom.objects.filter(code="admin", label="Administrateur").update(label="Super Admin")
    RoleCustom.objects.get_or_create(
        code="admin_camp",
        defaults={"label": "Admin Camp", "menu_pages": [], "pages_readonly": [], "est_systeme": True},
    )
    RoleCustom.objects.get_or_create(
        code="admin_guesthouse",
        defaults={"label": "Admin Guest House", "menu_pages": ["/guesthouse", "/carte", "/evenements"],
                  "pages_readonly": [], "est_systeme": True},
    )


class Migration(migrations.Migration):
    dependencies = [("accounts", "0021_avis_utilisateur")]
    operations = [migrations.RunPython(creer_roles, migrations.RunPython.noop)]
