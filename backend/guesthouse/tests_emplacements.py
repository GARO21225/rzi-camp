"""Warehouse, lot 1c (23/12/2026) : emplacements, transferts, conditionnements et unités."""
import importlib
import threading
from decimal import Decimal

from django.apps import apps
from django.core.cache import cache
from django.db import connection
from django.test import TransactionTestCase, skipUnlessDBFeature

from guesthouse.models import ArticleStockGH, ConditionnementGH, EmplacementStockGH, FonctionWarehouseGH, MouvementStockGH, StockEmplacementGH
from guesthouse.serializers import MouvementStockGHSerializer
from guesthouse.tests import BaseGH, _compte
from guesthouse.tests_warehouse import URL
from guesthouse.warehouse import MouvementRefuse, annuler, controler_journal, emplacement_principal, enregistrer, journal_par_emplacement, transferer

W = "/api/guesthouse/warehouse/"


class EmplacementsTests(BaseGH):
    def setUp(self):
        super().setUp()
        self.p = emplacement_principal()
        self.r = EmplacementStockGH.objects.create(nom="Réserve")
        self.eau = ArticleStockGH.objects.create(nom="Eau", unite="bouteille", seuil_alerte=5)
        self.carton = ConditionnementGH.objects.create(article=self.eau, nom="carton", quantite=24)
        self.c.force_authenticate(self.gh)

    def ou(self, a=None):
        a = a or self.eau
        r = {x.emplacement.nom: int(x.quantite) for x in a.par_emplacement.all() if x.quantite}
        total = ArticleStockGH.objects.get(pk=a.pk).stock
        self.assertEqual(sum(r.values()), total)
        self.assertEqual({e: q for e, q in journal_par_emplacement([a.pk]).get(a.pk, {}).items()}, {x.emplacement_id: x.quantite for x in a.par_emplacement.all() if x.quantite})
        return r

    def post(self, chemin, d=None, attendu=201):
        r = self.c.post(W + chemin, d or {}, format="json")
        self.assertEqual(r.status_code, attendu, r.content)
        return r.json() if r.content else None

    def test_dix_cartons_font_240_bouteilles(self):
        achat = {"conditionnement": self.carton.pk, "coefficient": 24, "prix_conditionnement": 5000, "emplacement": self.r.pk, "cle": "k"}
        m = MouvementStockGHSerializer(enregistrer(self.eau.pk, "entree", 10, self.gh, "achat", **achat)).data
        self.assertEqual((m["quantite"], m["conditionnement"], m["conditionnement_nb"], m["conditionnement_quantite"], m["prix_unitaire"], m["montant"], m["emplacement_nom"]),
                         (240, "carton", 10, 24, 208.33, 50000, "Réserve"))
        self.assertEqual(enregistrer(self.eau.pk, "entree", 10, self.gh, "achat", **achat).pk, m["id"])  # double envoi
        self.assertEqual(self.ou(), {"Réserve": 240})
        d = {"type": "entree", "motif": "don", "commentaire": "Dotation du camp", "quantite": 10, "conditionnement": self.carton.pk, "coefficient": 24, "emplacement": self.r.pk}
        self.assertEqual(self.c.get(W + "mouvements/").json()["valeur_achats"], 50000)               # pas 49 999
        self.assertEqual(round(self.c.get(f"{URL}{self.eau.pk}/").json()["dernier_prix"] * 240, 2), 50000)
        self.assertIn("contenu a changé", self.post(f"articles/{self.eau.pk}/mouvement/", {**d, "cle": "l", "coefficient": 12}, 400)["error"])
        self.assertIn("nombre entier", self.post(f"articles/{self.eau.pk}/mouvement/", {**d, "cle": "m", "quantite": "0,1"}, 400)["error"])
        self.assertEqual(self.post(f"articles/{self.eau.pk}/mouvement/", {**d, "cle": "n", "quantite": "0,5"})["quantite"], 12)
        self.post(f"articles/{self.eau.pk}/mouvement/", {**d, "cle": "o", "conditionnement": 9999}, 400)
        self.carton.quantite = 12
        self.carton.save()                                                                           # l'historique ne change pas
        self.assertEqual((MouvementStockGH.objects.get(pk=m["id"]).conditionnement_quantite, self.ou()), (24, {"Réserve": 252}))

    def test_transfert_deux_lignes_liees_total_inchange(self):
        enregistrer(self.eau.pk, "entree", 6, self.gh)
        d = {"de": self.p.pk, "vers": self.r.pk, "quantite": 4, "cle": "t"}
        with self.captureOnCommitCallbacks(execute=True) as appels:
            m = self.post(f"articles/{self.eau.pk}/transfert/", d)
        self.assertEqual(len(appels), 0)                                                             # aucune alerte de stock bas
        self.assertEqual(self.post(f"articles/{self.eau.pk}/transfert/", d, 200)["id"], m["id"])
        self.assertEqual((m["quantite"], m["emplacement_nom"], m["vers"], m["stock_avant"], m["stock_apres"]), (-4, "Magasin principal", "Réserve", 6, 6))
        self.assertEqual((self.ou(), MouvementStockGH.objects.filter(type_mouvement="transfert").count()), ({"Magasin principal": 2, "Réserve": 4}, 2))
        self.assertNotIn("sortie", self.c.get(W + "mouvements/").json()["totaux"])                     # pas une consommation
        for mauvais in ({**d, "quantite": 3}, {**d, "cle": "u", "quantite": 3}, {**d, "cle": "u", "vers": self.p.pk}, {**d, "cle": "u", "vers": 999}, {**d, "cle": "u", "quantite": 0}):
            self.post(f"articles/{self.eau.pk}/transfert/", mauvais, 400)
        with self.assertRaisesMessage(MouvementRefuse, "propre mouvement"):
            annuler(m["id"], "x", self.gh)
        arrivee = MouvementStockGH.objects.get(transfert_de=m["id"])
        annuler(arrivee.pk, "Erreur de local", self.super)                                             # les deux lignes ensemble
        self.assertEqual((self.ou(), MouvementStockGH.objects.filter(annule_de__isnull=False).count()), ({"Magasin principal": 6}, 2))
        with self.assertRaisesMessage(MouvementRefuse, "déjà annulé"):
            annuler(m["id"], "x", self.super)

    def test_sortie_choisit_ou_demande_l_emplacement(self):
        enregistrer(self.eau.pk, "entree", 10, self.gh)
        transferer(self.eau.pk, self.p, self.r, 6, self.gh)
        self.assertEqual(enregistrer(self.eau.pk, "sortie", 3, self.gh).emplacement, self.p)            # l'habituel suffit
        with self.assertRaisesMessage(MouvementRefuse, "choisissez l'emplacement"):
            enregistrer(self.eau.pk, "sortie", 5, self.gh)
        with self.assertRaisesMessage(MouvementRefuse, "Il n'y a que 1 bouteille"):
            enregistrer(self.eau.pk, "sortie", 2, self.gh, emplacement=self.p.pk)
        enregistrer(self.eau.pk, "sortie", 1, self.gh, emplacement=self.p.pk)
        self.assertEqual(enregistrer(self.eau.pk, "sortie", 5, self.gh).emplacement, self.r)            # le seul qui en a
        self.assertEqual(self.ou(), {"Réserve": 1})

    def test_annulation_dans_le_bon_emplacement(self):
        m = enregistrer(self.eau.pk, "entree", 10, self.gh, emplacement=self.r.pk)
        enregistrer(self.eau.pk, "entree", 10, self.gh)
        transferer(self.eau.pk, self.r, self.p, 4, self.gh)
        with self.assertRaisesMessage(MouvementRefuse, "déjà sortie ou déplacée"):
            annuler(m.pk, "Erreur", self.super)
        self.assertEqual(self.ou(), {"Magasin principal": 14, "Réserve": 6})

    def test_correction_d_un_seul_emplacement_et_ecart_garde(self):
        """Comptage de la réserve, puis une sortie AVANT la validation : elle n'est pas effacée par la correction."""
        enregistrer(self.eau.pk, "entree", 20, self.gh, emplacement=self.r.pk)
        enregistrer(self.eau.pk, "entree", 5, self.gh)
        d = {"genre": "correction", "soumettre": True, "justification": "Casse", "lignes": [{"article": self.eau.pk, "quantite": 17}]}
        self.assertIn("emplacement que vous avez compté", self.post("demandes/", d, 400)["error"])
        d = self.post("demandes/", {**d, "emplacement": self.r.pk})
        self.assertEqual((d["emplacement_nom"], d["lignes"][0]["theorique"]), ("Réserve", 20))
        enregistrer(self.eau.pk, "sortie", 4, self.gh, emplacement=self.r.pk)
        self.c.force_authenticate(self.super)
        self.post(f"demandes/{d['id']}/valider/", attendu=200)
        self.assertEqual(self.ou(), {"Magasin principal": 5, "Réserve": 13})

    def test_remise_depuis_un_emplacement_choisi(self):
        ass = _compte("ass")
        FonctionWarehouseGH.objects.create(user=ass, fonctions=["demander"])
        enregistrer(self.eau.pk, "entree", 4, self.gh)
        enregistrer(self.eau.pk, "entree", 4, self.gh, emplacement=self.r.pk)
        self.c.force_authenticate(ass)
        d = self.post("demandes/", {"destination": "A1", "soumettre": True, "lignes": [{"article": self.eau.pk, "quantite": 6}]})
        self.post(f"articles/{self.eau.pk}/transfert/", {"de": self.p.pk, "vers": self.r.pk, "quantite": 1}, 403)
        self.post("emplacements/", {"nom": "X"}, 403)
        self.c.force_authenticate(self.gh)
        l = str(self.post(f"demandes/{d['id']}/valider/", attendu=200)["lignes"][0]["id"])
        self.c.force_authenticate(self.super)
        self.assertIn("choisissez", self.post(f"demandes/{d['id']}/delivrer/", attendu=400)["error"])
        self.post(f"demandes/{d['id']}/delivrer/", {"quantites": {l: 4}, "emplacements": {l: self.r.pk}}, 200)
        d = self.post(f"demandes/{d['id']}/delivrer/", {"quantites": {l: 2}, "emplacements": {l: self.p.pk}}, 200)
        self.assertEqual((d["statut"], self.ou()), ("delivree", {"Magasin principal": 2}))

    def test_referentiel_des_emplacements(self):
        liste = lambda: {e["nom"]: (e["principal"], e["actif"], e["nb_articles"]) for e in self.c.get(W + "emplacements/").json()}
        enregistrer(self.eau.pk, "entree", 1, self.gh, emplacement=self.r.pk)
        self.assertEqual(liste(), {"Magasin principal": (True, True, 0), "Réserve": (False, True, 1)})
        self.post("emplacements/", {"nom": "reserve"}, 400)
        e = self.post("emplacements/", {"nom": "Local technique"})
        sup = lambda pk: self.c.delete(f"{W}emplacements/{pk}/").status_code
        self.assertEqual((sup(e["id"]), sup(self.p.pk), sup(self.r.pk)), (204, 400, 400))               # vide ; principal ; encore du stock
        self.assertEqual(self.c.patch(f"{W}emplacements/{self.p.pk}/", {"nom": "Grand magasin"}, format="json").status_code, 200)
        transferer(self.eau.pk, self.r, self.p, 1, self.gh)
        self.assertEqual((sup(self.r.pk), liste()["Réserve"][1]), (200, False))
        with self.assertRaisesMessage(MouvementRefuse, "n'est plus utilisé"):
            enregistrer(self.eau.pk, "entree", 1, self.gh, emplacement=self.r.pk)

    def test_conditionnements_et_unites_de_la_fiche(self):
        d = {"nom": "Riz", "unite": "Bouteilles", "stock_initial": 3, "emplacement": self.r.pk, "conditionnements": [{"nom": "carton", "quantite": 6}, {"nom": "palette", "quantite": 600}]}
        a = self.post("articles/", d)
        a = self.c.get(f"{URL}{a['id']}/").json()
        self.assertEqual((a["unite"], [c["quantite"] for c in a["conditionnements"]], [e["nom"] for e in a["emplacements"]]), ("bouteille", [6, 600], ["Réserve"]))
        c = a["conditionnements"][0]
        r = self.c.patch(f"{URL}{a['id']}/", {"conditionnements": [{**c, "quantite": 12}]}, format="json").json()
        self.assertEqual(r["conditionnements"], [{**c, "quantite": 12}])
        for mauvais in ([{"nom": "carton", "quantite": 1}], [{"nom": "carton", "quantite": 0}], [{"nom": "carton", "quantite": 2.5}], [{"nom": "bouteilles", "quantite": 6}],
                        [{"nom": "carton", "quantite": 6}, {"nom": "Cartons", "quantite": 12}], [{"nom": "", "quantite": 6}], "x"):
            self.assertEqual(self.c.patch(f"{URL}{a['id']}/", {"conditionnements": mauvais}, format="json").status_code, 400, mauvais)
        self.c.patch(f"{URL}{a['id']}/", {"description": "x"}, format="json")
        self.assertEqual(ConditionnementGH.objects.filter(article=a["id"]).count(), 1)                    # non envoyé = inchangé

    def test_import_convertit_ou_refuse(self):
        from guesthouse.import_achats import importer
        from django.core.files.uploadedfile import SimpleUploadedFile
        f = lambda t: SimpleUploadedFile("a.csv", ("Article;Quantité;Prix;Unité;Emplacement\n" + t).encode())
        r = importer(f("Eau;10;5000;Cartons;reserve\nEau;3;250;bouteilles;\n"), self.gh, True)
        self.assertEqual((r["importe"], r["lignes"][0]["conversion"], r["resume"]["valeur"], self.ou()), (True, "10 carton × 24", 50750, {"Magasin principal": 3, "Réserve": 240}))
        r = importer(f("Eau;10;5000;palette;\nEau;1;1;;Cave\nThé;1;1;sachet;\nThé;1;1;carton;\n"), self.gh, True)
        self.assertEqual((r["importe"], [e["ligne"] for e in r["erreurs"]]), (False, [2, 3, 5]))

    def test_reprise_et_controle_du_journal(self):
        """Mouvements d'avant les emplacements : comptés au magasin principal ; l'écart de répartition est signalé."""
        enregistrer(self.eau.pk, "entree", 9, self.gh)
        MouvementStockGH.objects.update(emplacement=None, emplacement_apres=None)
        StockEmplacementGH.objects.all().delete()
        importlib.import_module("guesthouse.migrations.0011_stock_au_magasin_principal").ranger(apps, None)
        self.assertEqual(self.ou(), {"Magasin principal": 9})
        from unittest.mock import patch
        from django.utils import timezone
        midi = timezone.localtime().replace(hour=12)
        with patch("guesthouse.warehouse.timezone.localtime", return_value=midi):
            cache.clear()
            self.assertEqual(controler_journal(), 0)
            StockEmplacementGH.objects.update(emplacement=self.r)
            cache.clear()
            self.assertEqual(controler_journal(), 1)
        StockEmplacementGH.objects.all().delete()                                                        # ancienne version pendant la mise à jour
        enregistrer(self.eau.pk, "sortie", 2, self.gh)
        self.assertEqual(self.ou(), {"Magasin principal": 7})


@skipUnlessDBFeature("has_select_for_update")
class TransfertsSimultanesTests(TransactionTestCase):
    def test_transferts_et_sorties_en_meme_temps(self):
        u = _compte("g", "admin_guesthouse")
        p, r = emplacement_principal(), EmplacementStockGH.objects.create(nom="Réserve")
        a = ArticleStockGH.objects.create(nom="Savon")
        enregistrer(a.pk, "entree", 10, u)
        b, res = threading.Barrier(4), []

        def f(x):
            try:
                b.wait()
                x()
                res.append("ok")
            except MouvementRefuse:
                res.append("refus")
            finally:
                connection.close()
        t = [threading.Thread(target=f, args=(x,)) for x in [lambda: transferer(a.pk, p, r, 6, u, cle="t")] * 2 + [lambda: transferer(a.pk, p, r, 6, u), lambda: enregistrer(a.pk, "sortie", 6, u, emplacement=p)]]
        [x.start() for x in t]
        [x.join() for x in t]
        q = dict(StockEmplacementGH.objects.values_list("emplacement", "quantite"))
        a.refresh_from_db()
        self.assertEqual((sum(q.values()), q[p.pk]), (a.stock, Decimal(4)))
        self.assertIn(res.count("ok"), (1, 2))
