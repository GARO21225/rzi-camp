"""Reprise des données du warehouse (23/12/2026) : code permanent de chaque article, date réelle de chaque mouvement.
Aucune quantité n'est touchée. Les anciens imports avaient mis la date d'achat dans le commentaire : elle est relue
quand elle est lisible, et marquée `date_reprise`. Sinon, date réelle = jour de l'enregistrement."""
import datetime
import re

from django.db import migrations
from django.utils import timezone


def lire_date(texte):
    t = str(texte or "").strip()
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", t)
    if m:
        a, mois, j = map(int, m.groups())
    else:
        m = re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})", t)
        if not m:
            return None
        j, mois, a = map(int, m.groups())
        a += 2000 if a < 100 else 0
    try:
        return datetime.date(a, mois, j)
    except ValueError:
        return None


def reprendre(apps, schema_editor):
    Article, Mouvement = apps.get_model("guesthouse", "ArticleStockGH"), apps.get_model("guesthouse", "MouvementStockGH")
    for pk in Article.objects.filter(code__isnull=True).values_list("pk", flat=True):
        Article.objects.filter(pk=pk).update(code=f"GH-{pk:05d}")
    for m in Mouvement.objects.filter(date_reelle__isnull=True).only("id", "date", "commentaire").iterator():
        jour = timezone.localtime(m.date).date()
        t = re.fullmatch(r"Import de la liste des achats · (.+)", m.commentaire or "")
        lue = lire_date(t.group(1)) if t else None
        bonne = bool(lue and 2000 <= lue.year and lue <= jour)
        Mouvement.objects.filter(pk=m.pk).update(date_reelle=lue if bonne else jour, date_reprise=bonne)


class Migration(migrations.Migration):
    dependencies = [("guesthouse", "0006_warehouse_mouvements_surs")]
    operations = [migrations.RunPython(reprendre, migrations.RunPython.noop)]
