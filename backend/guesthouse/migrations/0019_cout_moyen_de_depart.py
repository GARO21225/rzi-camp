from django.db import migrations

from guesthouse.valorisation import cmp_du_journal


def depart(apps, schema_editor):
    """Coût moyen de départ, refait depuis les entrées qui ont un prix. Un article sans aucun prix reste « non valorisé ».
    Stocks et mouvements ne changent pas : les anciens mouvements gardent un coût vide."""
    Article, Mouvement = apps.get_model("guesthouse", "ArticleStockGH"), apps.get_model("guesthouse", "MouvementStockGH")
    par = {}
    for a, *m in (Mouvement.objects.filter(annulation__isnull=True).exclude(type_mouvement="annulation").order_by("id")
                  .values_list("article", "type_mouvement", "motif", "quantite", "prix_unitaire", "montant", "cout_unitaire")):
        par.setdefault(a, []).append(m)
    for a, l in par.items():
        cmp = cmp_du_journal(l)
        if cmp is not None:
            Article.objects.filter(pk=a).update(cmp=cmp)
    # Commandes déjà terminées avant le lot 2b : rien à rapprocher
    apps.get_model("guesthouse", "CommandeAchatGH").objects.filter(statut__in=("cloturee", "annulee")).update(rapprochee=True)


class Migration(migrations.Migration):
    dependencies = [("guesthouse", "0018_receptions_cout_moyen")]
    operations = [migrations.RunPython(depart, migrations.RunPython.noop)]
