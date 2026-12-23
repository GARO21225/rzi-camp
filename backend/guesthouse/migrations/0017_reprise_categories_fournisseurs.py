import unicodedata

from django.db import migrations

FAMILLES = ["Consommables", "Linge", "Équipements", "Mobilier", "Denrées", "Boissons"]      # cahier des charges, § 2


def _plat(v):
    return " ".join("".join(c for c in unicodedata.normalize("NFD", v.lower()) if unicodedata.category(c) != "Mn").split())


def reprendre(apps, schema_editor):
    """Fiches tirées de ce qui est déjà saisi. Rien n'est deviné : une catégorie n'a pas de famille tant qu'on ne l'a pas classée,
    un fournisseur n'a que son nom. Aucun mouvement ni aucun stock ne change."""
    Famille, Categorie, Fournisseur = (apps.get_model("guesthouse", m) for m in ("FamilleGH", "CategorieGH", "FournisseurGH"))
    Article, Mouvement = apps.get_model("guesthouse", "ArticleStockGH"), apps.get_model("guesthouse", "MouvementStockGH")
    for i, nom in enumerate(FAMILLES):
        Famille.objects.get_or_create(nom=nom, defaults={"ordre": i})
    vues = {}
    for nom in Article.objects.exclude(categorie="").order_by("categorie").values_list("categorie", flat=True).distinct():
        propre = " ".join(nom.split())
        if propre and propre.lower() not in vues:
            vues[propre.lower()] = Categorie.objects.create(nom=propre)
    fiches = {}
    for nom in Mouvement.objects.filter(type_mouvement="entree").exclude(fournisseur="").order_by("fournisseur").values_list("fournisseur", flat=True).distinct():
        cle = _plat(nom)
        if not cle:
            continue
        if cle not in fiches:
            f = Fournisseur.objects.create(nom=" ".join(nom.split())[:150])
            Fournisseur.objects.filter(pk=f.pk).update(code=f"FO-{f.pk:05d}")
            fiches[cle] = f
        Mouvement.objects.filter(type_mouvement="entree", fournisseur=nom).update(fournisseur_fiche=fiches[cle])
    # L'Admin Guest House garde toutes les fonctions de gestion : la nouvelle s'ajoute à celles qu'il avait déjà
    Fonction = apps.get_model("guesthouse", "FonctionWarehouseGH")
    for l in Fonction.objects.filter(user__profile__role="admin_guesthouse"):
        if "gerer" in (l.fonctions or []) and "approvisionner" not in l.fonctions:
            l.fonctions = sorted([*l.fonctions, "approvisionner"])
            l.save(update_fields=["fonctions"])


class Migration(migrations.Migration):
    dependencies = [("guesthouse", "0016_achats_fournisseurs"), ("accounts", "0027_menu_admin_gh_mobilite_plaintes")]
    operations = [migrations.RunPython(reprendre, migrations.RunPython.noop)]
