"""Warehouse, lot 4 (23/12/2026) : préparation des chambres, contrôle et retours au départ."""
import datetime
from unittest import mock

from django.core.cache import cache
from django.utils import timezone

from guesthouse import preparations as P
from guesthouse.models import AppartementGH, ArticleStockGH, BatimentGH, BienGH, LotStockGH, ModelePreparationGH, MouvementStockGH, NiveauGH, OccupationGH, PieceGH, PreparationChambreGH, TypePieceGH
from guesthouse.tests_demandes import W, DemandesTests as _Base
from guesthouse.warehouse import MouvementRefuse, annuler, enregistrer


class PreparationsTests(_Base):
    def setUp(self):
        super().setUp()
        self.j = timezone.localdate()
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=BatimentGH.objects.create(code="ZB", nom="Villa"), numero=7), code="Z7")
        t = TypePieceGH.objects.filter(est_chambre=True).first() or TypePieceGH.objects.create(code="ch", label="Chambre", est_chambre=True)
        self.ch = PieceGH.objects.create(appartement=a, type_piece=t, code="Z7-1")
        self.o = OccupationGH.objects.create(appartement=a, piece=self.ch, occupant_nom="Awa Koné", date_arrivee=self.j, date_depart=self.j + datetime.timedelta(days=3))
        self.drap = ArticleStockGH.objects.create(nom="Drap", unite="pièce")
        enregistrer(self.drap.pk, "entree", 3, self.super, prix_unitaire=5000)
        self.en(self.gh)
        self.draps = [b["id"] for b in self.post("biens/identifier/", {"article": self.drap.pk, "quantite": 3, "genre": "linge"}, 201)["biens"]]
        self.lit = self.post("biens/", {"genre": "mobilier", "designation": "Lit", "lieu": f"piece:{self.ch.pk}"}, 201)["biens"][0]["id"]

    def modele(self, attendu=201, **k):
        return self.en(self.gh).post("modeles/", {"nom": "Séjour court", "jours_max": 7, "lignes": [{"article": self.savon.pk, "quantite": 4}, {"article": self.drap.pk, "quantite": 2}], **k}, attendu)

    def preparer(self, attendu=201, **k):
        return self.en(self.gh).post("preparations/", {"sejour": self.o.pk, "lignes": [{"article": self.savon.pk, "quantite": 4}, {"article": self.drap.pk, "quantite": 2}], **k}, attendu)

    def sejour(self, action):
        with self.captureOnCommitCallbacks(execute=True):
            r = self.en(self.gh).c.post(f"/api/guesthouse/occupations/{self.o.pk}/{action}/", {}, format="json")
        self.assertEqual(r.status_code, 200, r.content)

    def remettre(self, p):
        self.en(self.super).post(f"demandes/{p['demande']}/valider/")
        self.en(self.gh).post(f"demandes/{p['demande']}/delivrer/")

    def statuts(self):
        return [BienGH.objects.get(pk=i).statut for i in self.draps]

    def test_circuit_complet(self):
        m = self.modele()
        self.assertEqual([x["chambre"] for x in self.c.get(W + "preparations/").json()["a_preparer"]], ["Z7-1"])
        r = self.c.get(f"{W}preparations/proposer/?sejour={self.o.pk}").json()                          # 3 jours : « Séjour court »
        self.assertEqual((r["modele"], [(l["designation"], l["disponible"], l["suivi"]) for l in r["lignes"]]), (m["id"], [("Savon", 20, False), ("Drap", 3, True)]))
        p = self.preparer(modele=m["id"])
        self.assertEqual((p["statut"], p["modele"], self.preparer(200)["id"], self.stock()[0]), ("en_cours", "Séjour court", p["id"], 20))      # une seule par séjour, rien n'est sorti
        u = f"preparations/{p['id']}/"
        self.assertIn("Il manque", self.post(u + "prete/", {}, 400)["error"])
        self.assertEqual(self.c.post(f"/api/guesthouse/occupations/{self.o.pk}/preparee/", {}, format="json").status_code, 400)
        self.assertIn("propre demande", self.post(f"demandes/{p['demande']}/valider/", attendu=403)["error"])
        self.remettre(p)
        ligne = next(l for l in p["lignes"] if l["suivi"])
        self.post(u + "poser/", {"ligne": ligne["id"], "biens": [self.lit]}, 400)
        x = self.post(u + "poser/", {"ligne": ligne["id"], "biens": self.draps[:2]})
        self.assertEqual(([(l["fait"], l["quantite"]) for l in x["lignes"]], x["complete"]), ([(4, 4), (2, 2)], True))
        self.assertEqual(self.post(u + "prete/")["statut"], "prete")
        self.o.refresh_from_db()
        self.assertEqual((self.o.preparee, self.stock()[0]), (True, 16))
        # Arrivée, départ : le linge suit tout seul
        self.post(u + "controler/", {}, 400)
        self.sejour("arriver")
        self.assertEqual(self.statuts(), ["en_utilisation", "en_utilisation", "disponible"])
        self.sejour("partir")
        self.assertEqual(self.statuts(), ["a_recuperer", "a_recuperer", "disponible"])
        self.assertEqual(self.titres(self.gh)[-1], "Chambre à contrôler : Z7-1")
        x = self.c.get(W + u).json()
        self.assertEqual((len(x["objets"]), x["articles"][0]["possible"], x["actions"]), (3, 4, ["controler"]))
        savon = x["articles"][0]["ligne"]
        vus = [{"id": self.draps[0], "resultat": "laver"}, {"id": self.draps[1], "resultat": "manquant", "commentaire": "Introuvable"}, {"id": self.lit, "resultat": "bon"}]
        self.assertIn("Il reste à contrôler", self.post(u + "controler/", {"biens": vus[:2]}, 400)["error"])
        self.post(u + "controler/", {"biens": [{**vus[0]}, {**vus[1], "commentaire": ""}, vus[2]]}, 400)
        self.post(u + "controler/", {"biens": vus, "retours": [{"ligne": savon, "quantite": 5}]}, 400)
        self.assertEqual((self.statuts()[0], self.stock()[0]), ("a_recuperer", 16))                     # refus : rien n'a bougé
        x = self.post(u + "controler/", {"biens": vus, "retours": [{"ligne": savon, "quantite": 1}]})
        self.assertEqual((x["statut"], self.statuts()[0], self.stock()[0], len(x["controle"]["resume"])), ("cloturee", "blanchisserie", 17, 2))
        self.assertTrue(BienGH.objects.get(pk=self.draps[1]).manquant_depuis)
        self.post(u + "controler/", {"biens": vus}, 400)
        c = self.c.get(W + "preparations/consommations/").json()
        self.assertEqual((c[0]["destination"], c[0]["articles"]), ("Z7-1", [{"nom": "Savon", "unite": "pièce", "quantite": 3}]))
        # La remise d'origine ne s'annule plus sans annuler d'abord le retour
        s = MouvementStockGH.objects.get(type_mouvement="sortie", article=self.savon)
        self.assertRaisesMessage(MouvementRefuse, "rendue", annuler, s.pk, "x", self.super)

    def test_rendu_dans_son_lot_et_a_son_cout(self):
        lait = ArticleStockGH.objects.create(nom="Lait", par_lot=True)
        for ref, jours, prix in (("A", 5, 100), ("B", 60, 400)):
            enregistrer(lait.pk, "entree", 3, self.super, prix_unitaire=prix, peremption=self.j + datetime.timedelta(days=jours), reference_lot=ref)
        p = self.preparer(lignes=[{"article": lait.pk, "quantite": 4}])
        self.remettre(p)
        enregistrer(lait.pk, "entree", 2, self.super, prix_unitaire=1000, peremption=self.j + datetime.timedelta(days=60), reference_lot="B")
        self.sejour("arriver")
        self.sejour("partir")
        x = self.c.get(f"{W}preparations/{p['id']}/").json()
        self.post(f"preparations/{p['id']}/controler/", {"biens": [{"id": self.lit, "resultat": "bon"}], "retours": [{"ligne": x["articles"][0]["ligne"], "quantite": 2}]})
        from guesthouse.lots import quantites
        noms = {l.pk: l.reference for l in LotStockGH.objects.all()}
        self.assertEqual({noms[i]: q for (i, _), q in quantites().items()}, {"B": 5, "A": 1})            # B : 3−1+2+1 ; A : 3−3+1
        r = MouvementStockGH.objects.filter(motif="retour_sejour")
        self.assertEqual({(m.cout_unitaire, m.prix_unitaire) for m in r}, {(250, None)})                 # sorti au coût moyen de 250 : rendu à 250
        self.assertEqual(round(ArticleStockGH.objects.get(pk=lait.pk).cmp, 2), 500)                      # (2×250 + 2×1000 + 2×250) / 6

    def test_prete_malgre_un_manque_puis_annulee(self):
        p = self.preparer()
        u = f"preparations/{p['id']}/"
        self.post(u + "poser/", {"ligne": p["lignes"][1]["id"], "biens": self.draps[:1]})
        self.assertEqual(self.post(u + "prete/", {"remarque": "Savon livré demain"})["remarque"], "Savon livré demain")
        self.post(u + "annuler/", {}, 400)
        x = self.post(u + "annuler/", {"raison": "Séjour reporté"})
        self.o.refresh_from_db()
        self.assertEqual((x["statut"], self.statuts()[0], self.o.preparee), ("annulee", "disponible", False))
        p2 = self.preparer()                                                                             # on peut recommencer
        self.assertEqual((p2["id"], p2["demande"] != p["demande"], PreparationChambreGH.objects.count()), (p["id"], True, 1))
        self.remettre(p2)
        self.assertIn("déjà été remis", self.post(u + "annuler/", {"raison": "x"}, 400)["error"])

    def test_depart_sans_preparation(self):
        self.sejour("arriver")
        self.sejour("partir")
        x = self.c.get(W + "preparations/").json()["a_controler"]
        self.assertEqual([o["chambre"] for o in x], ["Z7-1"])                                            # il y a un lit à vérifier
        r = self.post(f"preparations/{x[0]['preparation']}/controler/", {"biens": [{"id": self.lit, "resultat": "panne", "commentaire": "Sommier cassé"}]})
        self.assertEqual((r["statut"], BienGH.objects.get(pk=self.lit).statut), ("cloturee", "reparation"))

    def test_modeles_et_droits(self):
        m = self.modele()
        self.modele(400)                                                                                 # même nom
        for k in ({"lignes": []}, {"lignes": "x"}, {"lignes": [{"article": 99999, "quantite": 1}]}, {"lignes": [{"designation": "Fusée", "quantite": 1}]}, {"jours_min": 9, "jours_max": 3}, {"jours_min": "abc"}, {"lignes": [{"article": self.savon.pk, "quantite": "1.5"}]}):
            self.modele(400, nom="Autre", **k)
        self.assertEqual(self.c.patch(f"{W}modeles/{m['id']}/", {"nom": "Court", "jours_max": None}, format="json").json()["jours_max"], None)
        self.assertIsNone(self.c.get(f"{W}preparations/proposer/?sejour={self.o.pk}").json()["modele"])  # aucune durée réglée : rien n'est deviné
        self.assertEqual(self.c.delete(f"{W}modeles/{m['id']}/").status_code, 204)
        self.assertEqual(ModelePreparationGH.objects.count(), 0)
        self.preparer(400, lignes=[])
        self.preparer(400, sejour="x")
        self.en(self.ass)
        self.assertEqual([self.c.get(W + "preparations/").status_code, self.c.get(W + "modeles/").status_code], [403, 403])

    def test_rappel_quotidien(self):
        with mock.patch("django.utils.timezone.localtime", return_value=timezone.localtime().replace(hour=9)):
            cache.clear()
            self.assertEqual((P.rappeler_preparations(), P.rappeler_preparations()), (1, 0))
        self.assertEqual(self.titres(self.gh)[-1], "Chambres : 1 à préparer, 0 à contrôler")


for _n in [n for n in dir(_Base) if n.startswith("test_") and n not in PreparationsTests.__dict__]:
    setattr(PreparationsTests, _n, None)
del _Base
