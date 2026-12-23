"""Reprise (lot 1c) : tout le stock existant est rangé au « Magasin principal ». Aucune quantité, aucun mouvement modifié ;
si un total ne tombe pas juste, la migration s'annule entièrement."""
from django.db import migrations
from django.db.models import Sum


def ranger(apps, schema_editor):
    Emplacement, Article, Stock = (apps.get_model("guesthouse", n) for n in ("EmplacementStockGH", "ArticleStockGH", "StockEmplacementGH"))
    e, _ = Emplacement.objects.get_or_create(principal=True, defaults={"nom": "Magasin principal"})
    deja = set(Stock.objects.values_list("article_id", flat=True))
    Stock.objects.bulk_create([Stock(article_id=pk, emplacement=e, quantite=q) for pk, q in Article.objects.exclude(stock=0).values_list("pk", "stock") if pk not in deja])
    if (Article.objects.aggregate(s=Sum("stock"))["s"] or 0) != (Stock.objects.aggregate(s=Sum("quantite"))["s"] or 0):
        raise RuntimeError("Reprise des emplacements : le total rangé est différent du stock. Rien n'a été modifié.")


class Migration(migrations.Migration):
    dependencies = [("guesthouse", "0010_emplacements_conditionnements")]
    operations = [migrations.RunPython(ranger, migrations.RunPython.noop)]
