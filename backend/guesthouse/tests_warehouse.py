"""Warehouse Guest House, lot 1a (23/12/2026) : un test par défaut constaté dans docs/WAREHOUSE-AUDIT-CONCEPTION.md."""
import datetime
import threading
from decimal import Decimal
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone

from evenements.models import SimpleNotification
from guesthouse.models import ArticleStockGH, ImportAchatGH, MouvementStockGH
from guesthouse.serializers import MouvementStockGHSerializer
from guesthouse.tests import BaseGH
from guesthouse.warehouse import MouvementRefuse, annuler, controler_journal, enregistrer

URL = "/api/guesthouse/warehouse/articles/"
MVT = "/api/guesthouse/warehouse/mouvements/"


class WarehouseSurTests(BaseGH):
    def setUp(self):
        super().setUp()
        self.c.force_authenticate(self.gh)

    def creer(self, attendu=201, **d):
        r = self.c.post(URL, {"nom": "Savon", "unite": "pièce", **d}, format="json")
        self.assertEqual(r.status_code, attendu, r.content)
        return r.json()

    def mvt(self, a, attendu=201, **d):
        """Entrée : par l'API. Sortie et correction : par le service (l'API exige une demande validée, tests_demandes.py)."""
        if d["type"] == "entree":
            r = self.c.post(f"{URL}{a['id']}/mouvement/", d, format="json")
            self.assertEqual(r.status_code, attendu, r.content)
            return r.json()
        try:
            m = enregistrer(a["id"], d.pop("type"), d.pop("quantite"), self.gh, **d)
            code, res = (200 if getattr(m, "deja", False) else 201), MouvementStockGHSerializer(m).data
        except MouvementRefuse as e:
            code, res = 400, {"error": str(e)}
        self.assertEqual(code, attendu, res)
        return res

    def stock(self, a):
        return ArticleStockGH.objects.get(pk=a["id"]).stock

    def importer(self, texte, attendu=201, confirmer=1):
        r = self.c.post(URL + "import-achats/", {"fichier": SimpleUploadedFile("achats.csv", texte.encode(), content_type="text/csv"), "confirmer": confirmer}, format="multipart")
        self.assertEqual(r.status_code, attendu, r.content)
        return r.json()

    # D1, D2
    def test_import_jamais_deux_fois_et_a_la_date_d_achat(self):
        f = "Article;Quantité;Prix;Date;Référence\nRiz;10;500;01/11/2026;F1\nRiz;10;500;01/11/2026;F1\n"
        r = self.importer(f)
        self.assertEqual((r["resume"]["achats"], r["resume"]["deja"]), (2, 0))      # deux lignes identiques d'un même fichier : gardées
        riz = ArticleStockGH.objects.get(nom="Riz")
        self.assertEqual((riz.stock, {m.date_reelle.isoformat() for m in riz.mouvements.all()}), (20, {"2026-11-01"}))
        self.assertIn("déjà été importé", self.importer(f, 400)["error"])
        # fichier différent qui reprend un achat déjà enregistré : seule la ligne nouvelle entre
        r = self.importer("Article;Quantité;Prix;Date;Référence\nRiz;10;500;01/11/2026;F1\nRiz;5;500;02/11/2026;F2\n")
        self.assertEqual((r["resume"]["achats"], r["resume"]["deja"], [l["deja"] for l in r["lignes"]]), (1, 1, [True, False]))
        riz.refresh_from_db()
        self.assertEqual(riz.stock, 25)
        # référence sans date : reconnue aussi
        self.assertEqual(self.importer("Article;Quantité;Prix;Référence\nRiz;5;500;F2\n", 200)["resume"]["deja"], 1)
        # import entièrement annulé : le fichier peut être repris
        for m in ImportAchatGH.objects.order_by("id").first().mouvements.all():
            annuler(m.pk, "Mauvais fichier", self.super)
        self.importer(f)
        riz.refresh_from_db()
        self.assertEqual(riz.stock, 25)

    def test_import_lignes_refusees_tout_ou_rien(self):
        self.creer(nom="Café")
        retire = self.creer(nom="Thé")
        ArticleStockGH.objects.filter(pk=retire["id"]).update(actif=False)
        ArticleStockGH.objects.create(nom="Eau")
        ArticleStockGH.objects.create(nom="EAU")
        r = self.importer("Article;Quantité;Date\nCafé;2,5;\nThé;1;\nEau;1;\nRiz;1;31/02/2026\nSel;1;01/01/2099\nSucre;2,5;\n", 200)
        self.assertEqual([e["ligne"] for e in r["erreurs"]], [2, 3, 4, 5, 6])
        self.assertFalse(ArticleStockGH.objects.filter(nom="Sucre").exists())
        self.importer("Article;Quantité;Unité\nSucre;2,5;kg\n")
        s = ArticleStockGH.objects.get(nom="Sucre")
        self.assertEqual((s.stock, s.fractionnable), (Decimal("2.5"), True))

    # D3
    def test_meme_envoi_compte_une_fois(self):
        a = self.creer(stock_initial=10)
        m1 = self.mvt(a, type="sortie", quantite=3, cle="abc")
        m2 = self.mvt(a, 200, type="sortie", quantite=3, cle="abc")
        self.assertEqual((m1["id"], self.stock(a)), (m2["id"], 7))
        self.assertIn("autres valeurs", self.mvt(a, 400, type="sortie", quantite=4, cle="abc")["error"])
        self.mvt(a, type="sortie", quantite=3, cle="def")
        self.assertEqual(self.stock(a), 4)

    # D5 + contre-mouvement
    def test_correction_justifiee_et_annulation(self):
        a = self.creer(stock_initial=10)
        self.assertIn("justifiée", self.mvt(a, 400, type="correction", quantite=0)["error"])
        self.mvt(a, type="correction", quantite=8, commentaire="Deux pièces cassées")
        e = self.mvt(a, type="entree", quantite=5, motif="achat", prix_unitaire=100)
        s = self.mvt(a, type="sortie", quantite=12)
        r = self.c.post(f"{MVT}{e['id']}/annuler/", {"justification": "Erreur"}, format="json")
        self.assertIn("votre propre mouvement", r.json()["error"])
        self.c.force_authenticate(self.super)
        self.assertEqual(self.c.post(f"{MVT}{e['id']}/annuler/", {}, format="json").status_code, 400)
        r = self.c.post(f"{MVT}{e['id']}/annuler/", {"justification": "Erreur"}, format="json")      # 1 en stock, 5 à retirer
        self.assertIn("Annulation impossible", r.json()["error"])
        r = self.c.post(f"{MVT}{s['id']}/annuler/", {"justification": "Mauvais article"}, format="json")
        self.assertEqual((r.status_code, r.json()["quantite"], r.json()["annule_de"], self.stock(a)), (201, 12, s["numero"], 13))
        self.assertEqual(self.c.post(f"{MVT}{s['id']}/annuler/", {"justification": "x"}, format="json").status_code, 400)
        self.assertEqual(self.c.post(f"{MVT}{r.json()['id']}/annuler/", {"justification": "x"}, format="json").status_code, 400)
        self.assertEqual(self.c.post(f"{MVT}999999/annuler/", {"justification": "x"}, format="json").status_code, 404)
        # le journal garde les deux lignes, les totaux ne comptent plus la sortie annulée
        j = self.c.get(MVT).json()
        self.assertEqual((j["nb"], j["totaux"].get("sortie"), j["valeur_achats"]), (5, None, 500))
        self.assertTrue(next(l for l in j["lignes"] if l["id"] == s["id"])["annule"])
        self.assertEqual(self.c.get(URL).json()[0]["sorties_30j"], 0)
        for methode in ("patch", "put", "delete"):
            self.assertEqual(getattr(self.c, methode)(f"{MVT}{e['id']}/", {"quantite": 1}, format="json").status_code, 405)

    # D6
    def test_doublons(self):
        a = self.creer(nom="Savon liquide", reference="S1")
        self.assertRegex(a["code"], r"^GH-\d{5}$")
        self.assertIn("existe déjà", str(self.creer(400, nom="SAVON  Liquide")["nom"]))
        self.assertIn("déjà celle de", str(self.creer(400, nom="Éponge", reference="s1")["reference"]))
        self.assertEqual(len(self.creer(400, nom="Savon liquides")["doublons"]), 1)
        b = self.creer(nom="Savon liquides", confirmer_doublon=True)
        self.assertEqual(self.c.patch(f"{URL}{b['id']}/", {"nom": "savon liquide"}, format="json").status_code, 400)
        self.assertEqual(self.c.patch(f"{URL}{b['id']}/", {"code": "X", "seuil_alerte": 3}, format="json").json()["code"], b["code"])

    # D7, D8, D9, D10
    def test_unite_figee_article_retire_decimales_historique(self):
        a = self.creer(nom="Riz", unite="kg", fractionnable=True, stock_initial="12.5", seuil_alerte=2.5)
        self.assertEqual((a["stock"], a["seuil_alerte"]) if a["stock"] else self.c.get(f"{URL}{a['id']}/").json()["stock"], 12.5)
        self.assertEqual(self.c.patch(f"{URL}{a['id']}/", {"unite": "sac"}, format="json").status_code, 400)
        self.assertEqual(self.c.patch(f"{URL}{a['id']}/", {"fractionnable": False}, format="json").status_code, 400)
        self.assertEqual(self.mvt(a, type="entree", quantite="2,5", prix_unitaire="1066.67")["prix_unitaire"], 1066.67)
        self.assertEqual(self.stock(a), Decimal("15"))
        for q in ("2.5555", "-1", "NaN", "Infinity", "1e9", "", None):
            self.mvt(a, 400, type="entree", quantite=q)
        for p in ("-5", "abc", "1.234"):
            self.mvt(a, 400, type="entree", quantite=1, prix_unitaire=p)
        b = self.creer(nom="Balai")
        self.assertIn("nombres entiers", self.mvt(b, 400, type="entree", quantite=1.5)["error"])
        self.c.patch(f"{URL}{b['id']}/", {"seuil_alerte": 4, "actif": False}, format="json")
        self.assertIn("retiré", self.mvt(b, 400, type="entree", quantite=1)["error"])
        h = ArticleStockGH.objects.get(pk=b["id"]).history.first()
        self.assertEqual((h.seuil_alerte, h.history_type), (4, "~"))

    def test_date_reelle(self):
        a = self.creer(stock_initial=10)
        hier = timezone.localdate() - datetime.timedelta(days=40)
        self.mvt(a, type="sortie", quantite=1, date_reelle=hier.isoformat())
        self.mvt(a, 400, type="sortie", quantite=1, date_reelle=(timezone.localdate() + datetime.timedelta(days=1)).isoformat())
        self.mvt(a, 400, type="sortie", quantite=1, date_reelle="hier")
        self.assertEqual(self.c.get(MVT).json()["nb"], 1)                                   # hors des 30 derniers jours
        self.assertEqual(self.c.get(f"{MVT}?debut={hier}&fin={hier}").json()["totaux"], {"sortie": {"quantite": 1, "lignes": 1}})

    def test_controle_quotidien_signale_sans_corriger(self):
        a = self.creer(stock_initial=10)
        self.creer(nom="Balai")
        matin = timezone.localtime().replace(hour=9)
        with mock.patch("guesthouse.warehouse.timezone.localtime", return_value=matin):
            cache.clear()
            self.assertEqual(controler_journal(), 0)
            ArticleStockGH.objects.filter(pk=a["id"]).update(stock=99)
            self.assertEqual(controler_journal(), 0)          # une fois par jour
            cache.clear()
            self.assertEqual(controler_journal(), 1)
        self.assertTrue(SimpleNotification.objects.filter(user=self.gh, titre__contains="Écart de stock").exists())
        self.assertEqual(self.stock(a), 99)


@skipUnlessDBFeature("has_select_for_update")
class WarehouseSimultaneTests(TransactionTestCase):
    def ensemble(self, *actions):
        depart, res = threading.Barrier(len(actions)), []

        def lancer(f):
            try:
                depart.wait()
                res.append(("ok", f()))
            except Exception as e:
                res.append((type(e).__name__, str(e)))
            finally:
                connection.close()
        fils = [threading.Thread(target=lancer, args=(f,)) for f in actions]
        [f.start() for f in fils]
        [f.join() for f in fils]
        return res

    def setUp(self):
        self.u, self.v = (User.objects.create_user(n, password="x") for n in ("mag", "autre"))
        self.a = ArticleStockGH.objects.create(nom="Savon")
        enregistrer(self.a.pk, "entree", 10, self.u)

    def stock(self):
        self.a.refresh_from_db()
        return self.a.stock

    def test_deux_sorties_puis_deux_entrees(self):
        r = self.ensemble(*[lambda: enregistrer(self.a.pk, "sortie", 7, self.u)] * 2)
        self.assertEqual((sorted(x[0] for x in r), self.stock()), (["MouvementRefuse", "ok"], 3))
        self.ensemble(*[lambda: enregistrer(self.a.pk, "entree", 5, self.u)] * 4)
        self.assertEqual(self.stock(), 23)
        ms = list(MouvementStockGH.objects.order_by("id"))
        self.assertTrue(all(b.stock_avant == a.stock_apres for a, b in zip(ms, ms[1:])))

    def test_meme_cle_et_double_annulation(self):
        r = self.ensemble(*[lambda: enregistrer(self.a.pk, "sortie", 2, self.u, cle="k").pk] * 4)
        self.assertEqual((len({x[1] for x in r}), self.stock()), (1, 8))
        b = ArticleStockGH.objects.create(nom="Balai")
        r = self.ensemble(lambda: enregistrer(self.a.pk, "entree", 1, self.u, cle="z"), lambda: enregistrer(b.pk, "entree", 1, self.u, cle="z"))
        self.assertEqual(sorted(x[0] for x in r), ["MouvementRefuse", "ok"])
        m, avant = MouvementStockGH.objects.get(cle="k"), self.stock()
        r = self.ensemble(*[lambda: annuler(m.pk, "Erreur", self.v)] * 3)
        self.assertEqual((sorted(x[0] for x in r), self.stock()), (["MouvementRefuse", "MouvementRefuse", "ok"], avant + 2))

    def test_meme_fichier_importe_deux_fois_en_meme_temps(self):
        from guesthouse.import_achats import importer
        f = lambda: importer(SimpleUploadedFile("a.csv", b"Article;Quantite\nSavon;4\n"), self.u, True)
        r = self.ensemble(f, f)
        self.assertEqual((sorted(x[0] for x in r), self.stock()), (["ValueError", "ok"], 14))
        with self.assertRaises(MouvementRefuse):
            enregistrer(self.a.pk, "sortie", 15, self.u)
