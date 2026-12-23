"""Warehouse, lot 3b (23/12/2026) : lots, péremptions, sortie du plus proche de la péremption (FEFO)."""
import datetime
import threading
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone

from guesthouse import lots
from guesthouse.demandes_stock import creer, delivrer, valider
from guesthouse.models import ArticleStockGH, CategorieGH, EmplacementStockGH, LotStockGH, MouvementStockGH
from guesthouse.tests_demandes import W, DemandesTests as _Base
from guesthouse.warehouse import MouvementRefuse, annuler, enregistrer


class LotsTests(_Base):
    def setUp(self):
        super().setUp()
        self.j = timezone.localdate()
        self.lait = ArticleStockGH.objects.create(nom="Lait", unite="brique", categorie="Vivres", par_lot=True)
        self.principal = EmplacementStockGH.objects.get(principal=True)

    def d(self, n):
        return (self.j + datetime.timedelta(days=n)).isoformat()

    def entree(self, q, jours, ref="", attendu=201, art=None, **k):
        return self.en(self.gh).post(f"articles/{(art or self.lait).pk}/mouvement/", {"type": "entree", "motif": "don", "commentaire": "Dotation", "quantite": q, "peremption": self.d(jours) if jours is not None else None, "reference_lot": ref, **k}, attendu)

    def lot(self, ref):
        return LotStockGH.objects.get(reference=ref)

    def reste(self):
        noms = {l.pk: l.reference for l in LotStockGH.objects.all()}
        return {noms[i]: q for (i, _), q in lots.quantites().items()}

    def sortie(self, q, motif="consommation", lot=None, valide=200, **k):
        x = self.en(self.gh).post("demandes/", {"destination": "A11", "motif": motif, "soumettre": True, "lignes": [{"article": self.lait.pk, "quantite": q, "lot": lot}]}, 201)
        r = self.en(self.super).post(f"demandes/{x['id']}/valider/", attendu=valide)
        return r if valide != 200 else x["id"]

    def perimer(self, ref):
        LotStockGH.objects.filter(reference=ref).update(peremption=self.j - datetime.timedelta(days=1))

    def test_le_plus_proche_de_la_peremption_sort_d_abord(self):
        self.assertIn("date de péremption", self.entree(5, None, attendu=400)["error"])
        self.assertIn("déjà périmé", self.entree(5, -1, attendu=400)["error"])
        self.entree(10, 60, "B")
        self.entree(6, 10, "A")
        self.entree(4, 10, "A")                                                                 # même lot : complété
        self.assertEqual((LotStockGH.objects.count(), self.reste()), (2, {"B": 10, "A": 10}))
        i = self.sortie(12)
        x = self.c.get(f"{W}demandes/{i}/").json()["lignes"][0]["lots"]
        self.assertEqual([(c["code"], c["quantite"], c["propose"]) for c in x], [("A", 10, 10), ("B", 10, 2)])
        self.post(f"demandes/{i}/delivrer/")
        self.assertEqual(self.reste(), {"B": 8})
        m = MouvementStockGH.objects.filter(type_mouvement="sortie").order_by("id")
        self.assertEqual([(y.lot.reference, y.quantite, y.destination) for y in m], [("A", -10, "A11"), ("B", -2, "A11")])
        t = self.c.get(f"{W}lots/{self.lot('A').pk}/").json()
        self.assertEqual((t["recu"], t["quantite"], t["mouvements"][0]["destination"]), (10, 0, "A11"))

    def test_choisir_un_autre_lot(self):
        self.entree(5, 10, "A")
        self.entree(5, 60, "B")
        i = self.sortie(3)
        l = str(self.c.get(f"{W}demandes/{i}/").json()["lignes"][0]["id"])
        c = {"lot": self.lot("B").pk, "emplacement": self.principal.pk}
        self.post(f"demandes/{i}/delivrer/", {"quantites": {l: 3}, "lots": {l: [{**c, "quantite": 2}]}}, 400)          # somme différente
        self.post(f"demandes/{i}/delivrer/", {"quantites": {l: 3}, "lots": {l: "x"}}, 400)
        self.post(f"demandes/{i}/delivrer/", {"quantites": {l: 3}, "lots": {l: [{**c, "quantite": 3}]}})
        self.assertEqual(self.reste(), {"A": 5, "B": 2})

    def test_perime_ou_isole_ne_se_consomme_pas(self):
        self.entree(5, 10, "A")
        self.entree(5, 60, "B")
        self.entree(5, 90, "C")
        self.perimer("A")
        b = self.lot("B").pk
        self.assertEqual(self.c.patch(f"{W}lots/{b}/", {"isole": True}, format="json").status_code, 400)
        self.assertEqual(self.c.patch(f"{W}lots/{b}/", {"isole": True, "raison": "Briques gonflées"}, format="json").json()["etat"], "isole")
        a = next(x for x in self.c.get(W + "articles/").json() if x["nom"] == "Lait")
        self.assertEqual((a["stock"], a["inutilisable"]), (15, 10))
        self.assertIn("5 brique disponible", self.sortie(6, valide=400)["error"])
        self.assertRaisesMessage(MouvementRefuse, "périmé", enregistrer, self.lait.pk, "sortie", 1, self.gh, lot=self.lot("A").pk)
        i = self.sortie(5)
        self.post(f"demandes/{i}/delivrer/")
        self.assertEqual(self.reste(), {"A": 5, "B": 5})
        # Destruction : validée par une autre personne, rattachée au lot
        i = self.sortie(5, "perte", self.lot("A").pk)
        self.post(f"demandes/{i}/delivrer/")
        self.assertEqual((self.reste(), ArticleStockGH.objects.get(pk=self.lait.pk).stock), ({"B": 5}, 5))
        self.en(self.gh)
        self.assertEqual(self.c.patch(f"{W}lots/{b}/", {"isole": False}, format="json").json()["etat"], "bon")

    def test_stock_d_avant_le_suivi_a_dater(self):
        self.en(self.gh).post("lots/suivre/", {"articles": [self.savon.pk]})                    # 20 savons déjà en stock
        r = self.c.get(W + "lots/").json()
        self.assertEqual([(x["article_nom"], x["quantite"]) for x in r["a_dater"]], [("Savon", 20)])
        c = {"article": self.savon.pk, "emplacement": self.principal.pk, "peremption": self.d(30), "reference_lot": "S1"}
        self.post("lots/dater/", {**c, "quantite": 21}, 400)
        self.post("lots/dater/", {**c, "quantite": 15, "cle": "k"})
        r = self.post("lots/dater/", {**c, "quantite": 15, "cle": "k"})                         # double envoi
        self.assertEqual((r["a_dater"][0]["quantite"], r["lots"][0]["quantite"], self.stock()[0]), (5, 15, 20))
        self.assertEqual(self.c.patch(f"{W}articles/{self.savon.pk}/", {"par_lot": False}, format="json").status_code, 400)
        # L'entrée d'origine ne s'annule plus (ces savons sont en lot) ; la mise en lot, si
        e = MouvementStockGH.objects.filter(article=self.savon, type_mouvement="entree").get()
        self.assertRaisesMessage(MouvementRefuse, "mise en lot", annuler, e.pk, "x", self.super)
        annuler(MouvementStockGH.objects.filter(motif="mise_en_lot").first().pk, "Mauvaise date", self.super)
        self.assertEqual((lots.sans_date([self.savon.pk]), lots.quantites([self.savon.pk]), self.stock()[0]), ({(self.savon.pk, self.principal.pk): 20}, {}, 20))

    def test_transfert_comptage_et_annulation(self):
        e = EmplacementStockGH.objects.create(nom="Chambre froide")
        self.entree(6, 10, "A")
        self.entree(4, 20, "B")
        u = f"articles/{self.lait.pk}/transfert/"
        t = {"de": self.principal.pk, "vers": e.pk, "quantite": 5}
        self.assertIn("choisissez le lot", self.post(u, t, 400)["error"])
        self.post(u, {**t, "lot": self.lot("B").pk}, 400)
        self.post(u, {**t, "lot": self.lot("A").pk}, 201)
        a, b = self.lot("A").pk, self.lot("B").pk
        self.assertEqual(lots.quantites(), {(a, self.principal.pk): 1, (a, e.pk): 5, (b, self.principal.pk): 4})
        # Comptage lot par lot : deux lots du même article dans la même demande
        x = self.post("demandes/", {"genre": "correction", "emplacement": self.principal.pk, "justification": "Comptage", "soumettre": True, "lignes": [{"article": self.lait.pk, "lot": a, "quantite": 0}, {"article": self.lait.pk, "lot": b, "quantite": 5}]}, 201)
        self.assertEqual([y["theorique"] for y in x["lignes"]], [1, 4])
        self.en(self.super).post(f"demandes/{x['id']}/valider/")
        self.assertEqual(lots.quantites(), {(a, e.pk): 5, (b, self.principal.pk): 5})
        m = MouvementStockGH.objects.filter(type_mouvement="entree", lot=a).get()
        self.assertRaises(MouvementRefuse, annuler, m.pk, "x", self.super)                      # une partie est ailleurs
        self.assertEqual(ArticleStockGH.objects.get(pk=self.lait.pk).stock, 10)

    def test_alertes_une_fois_et_delais(self):
        CategorieGH.objects.filter(nom="Vivres").update(alerte_peremption=15)
        self.entree(5, 10, "A")
        self.entree(5, 40, "B")
        self.entree(5, 5, "C")
        self.perimer("C")
        self.assertEqual([(x["code"], x["etat"]) for x in self.c.get(W + "lots/").json()["lots"]], [("C", "perime"), ("A", "bientot"), ("B", "bon")])
        with mock.patch("django.utils.timezone.localtime", return_value=timezone.localtime().replace(hour=9)):
            cache.clear()
            self.assertEqual((lots.alerter_peremptions(), lots.alerter_peremptions()), (2, 0))
            cache.clear()                                                                       # le lendemain : déjà annoncés
            self.assertEqual(lots.alerter_peremptions(), 0)
            self.assertEqual(self.titres(self.gh)[-1], "Péremptions : 1 lot(s) périmé(s) et 1 à consommer bientôt")
            ArticleStockGH.objects.filter(pk=self.lait.pk).update(alerte_peremption=60)         # l'article passe avant la catégorie
            cache.clear()
            self.assertEqual(lots.alerter_peremptions(), 1)

    def test_droits_et_saisies_absurdes(self):
        self.entree(5, 10, "A")
        a = self.lot("A").pk
        for corps in ({"peremption": "x"}, {"peremption": "3000-01-01"}, {"peremption": None}):
            self.assertEqual(self.c.patch(f"{W}lots/{a}/", corps, format="json").status_code, 400)
        for corps in ({}, {"articles": "x"}, {"articles": ["a"]}):
            self.post("lots/suivre/", corps, 400)
        self.post("lots/dater/", {"article": self.lait.pk}, 400)
        self.post("demandes/", {"destination": "x", "lignes": [{"article": self.savon.pk, "quantite": 1, "lot": a}]}, 400)     # lot d'un autre article
        self.en(self.ass)
        self.assertEqual([self.c.get(W + "lots/").status_code, self.c.patch(f"{W}lots/{a}/", {"isole": True}, format="json").status_code], [403, 403])

    def test_import_avec_peremption(self):
        def envoyer(t):
            return self.en(self.gh).c.post(W + "articles/import-achats/", {"fichier": SimpleUploadedFile("a.csv", t.encode()), "confirmer": "1"}).json()
        self.assertIn("suivi par lot", envoyer("Article;Quantité\nLait;3\n")["erreurs"][0]["message"])
        r = envoyer(f"Article;Quantité;Péremption;Lot\nLait;3;{self.d(30)};L1\nYaourt;8;{self.d(12)};\n")
        self.assertTrue(r["importe"], r)
        self.assertEqual((self.reste()["L1"], ArticleStockGH.objects.get(nom="Yaourt").par_lot), (3, True))


for _n in [n for n in dir(_Base) if n.startswith("test_") and n not in LotsTests.__dict__]:
    setattr(LotsTests, _n, None)
del _Base


class LotsSimultanesTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_deux_remises_du_meme_lot(self):
        a, b = User.objects.create_superuser("a"), User.objects.create_superuser("b")
        art = ArticleStockGH.objects.create(nom="Lait", par_lot=True)
        j = timezone.localdate()
        enregistrer(art.pk, "entree", 6, a, peremption=j + datetime.timedelta(days=5), reference_lot="A")
        enregistrer(art.pk, "entree", 6, a, peremption=j + datetime.timedelta(days=50), reference_lot="B")
        ids = []
        for _ in range(2):
            d = creer({"destination": "x", "soumettre": True, "lignes": [{"article": art.pk, "quantite": 5}]}, a)
            d = d[0] if isinstance(d, tuple) else d
            valider(d.pk, {}, b)
            ids.append(d.pk)
        barriere, res = threading.Barrier(2), []

        def faire(pk):
            try:
                barriere.wait()
                delivrer(pk, {}, b)
                res.append("ok")
            except Exception as e:
                res.append(repr(e))
            finally:
                connection.close()
        fils = [threading.Thread(target=faire, args=(pk,)) for pk in ids]
        [t.start() for t in fils]
        [t.join() for t in fils]
        self.assertEqual((res, sorted(lots.quantites().values())), (["ok", "ok"], [2]))
