"""Warehouse, lot 5 (23/12/2026) : inventaires, tableau de bord, exports."""
import io
from decimal import Decimal
from unittest import mock

from django.core.cache import cache
from django.utils import timezone

from guesthouse import inventaires as I
from guesthouse.models import AppartementGH, ArticleStockGH, BatimentGH, BienGH, EmplacementStockGH, InventaireGH, MouvementStockGH, NiveauGH, PieceGH, TypePieceGH
from guesthouse.reglages import reglage
from guesthouse.tests_demandes import W, DemandesTests as _Base
from guesthouse.warehouse import annuler, enregistrer


class InventairesTests(_Base):
    def setUp(self):
        super().setUp()
        self.entree = enregistrer(self.savon.pk, "entree", 10, self.super, prix_unitaire=500)          # 30 savons à 500

    def inventaire(self, attendu=201, **k):
        return self.en(self.gh).post("inventaires/", {"perimetre": "general", "agents": [self.ass.pk], **k}, attendu)

    def ligne(self, i, nom):
        return next(l for l in i["lignes"] if l["nom"] == nom)

    def compter(self, i, attendu=200, **q):
        return self.post(f"inventaires/{i['id']}/compter/", {"lignes": [{"id": self.ligne(i, n)["id"], "quantite": v} for n, v in q.items()]}, attendu)

    def test_circuit_complet(self):
        i = self.inventaire()
        self.assertEqual(([l["nom"] for l in i["lignes"]], i["lignes"][0]["theorique"]), (["Riz", "Savon"], None))      # comptage à l'aveugle
        self.assertEqual(self.titres(self.ass), [f"Inventaire à compter : {i['numero']}"])
        u = f"inventaires/{i['id']}/"
        self.en(self.ass)
        self.assertEqual([x["id"] for x in self.c.get(W + "inventaires/").json()], [i["id"]])
        self.assertIn("Rien n'a encore", self.post(u + "soumettre/", {}, 400)["error"])
        l = self.compter(i, Savon=28)["lignes"][0]
        self.assertEqual((l["theorique"], l["ecart"], l["valeur"], l["par"]), (30, -2, -1000, self.ass.get_full_name() or "assistant"))
        self.compter(i, 400, Savon="2,5")
        enregistrer(self.savon.pk, "sortie", 5, self.super)                                              # sorti APRÈS le comptage : pas perdu
        self.assertIn("pas encore comptée", self.post(u + "soumettre/", {}, 400)["error"])
        self.assertIn("sans explication", self.post(u + "soumettre/", {"incomplet": True}, 400)["error"])
        r = self.post(u + "soumettre/", {"incomplet": True, "explication": "Cassés"})
        self.assertEqual((r["statut"], self.stock()[0]), ("a_valider", 25))
        self.compter(i, 400, Savon=30)                                                                   # envoyé : plus de saisie
        self.post(u + "valider/", attendu=403)
        r = self.en(self.gh).post(u + "valider/")
        self.assertEqual((r["statut"], self.stock(), r["bilan"]["moins"], self.ligne(r, "Savon")["mouvement"]), ("cloture", [23, Decimal("10.5")], 1000, MouvementStockGH.objects.latest("id").numero))
        for a in ("valider", "annuler", "renvoyer", "soumettre"):                                        # clôturé : plus rien ne change
            self.post(u + a + "/", {"raison": "x"}, 400)
        self.assertEqual([e["action"] for e in r["etapes"]], ["cree", "soumis", "cloture"])
        self.assertEqual(self.titres(self.ass)[-1], f"Inventaire clôturé : {i['numero']}")

    def test_qui_a_compte_ne_valide_pas(self):
        i = self.inventaire()
        self.compter(i, Savon=29, Riz="10.5")
        self.post(f"inventaires/{i['id']}/soumettre/", {"explication": "Perdu"})
        self.assertIn("participé", self.post(f"inventaires/{i['id']}/valider/", attendu=403)["error"])
        self.assertEqual(self.titres(self.super), [f"Inventaire à valider : {i['numero']}"])             # personne d'autre : le Super Admin
        self.en(self.super).post(f"inventaires/{i['id']}/renvoyer/", {}, 400)
        self.assertEqual(self.post(f"inventaires/{i['id']}/renvoyer/", {"raison": "Riz"})["statut"], "en_cours")
        self.compter(i, 200, Riz="10.5")

    def test_pas_de_double_correction(self):
        i = self.inventaire()
        self.assertIn(i["numero"], self.inventaire(400, perimetre="articles", articles=[self.savon.pk])["error"])   # même article, deux inventaires
        d = self.en(self.ass).demande(genre="correction", justification="Compté", destination="", lignes=[{"article": self.savon.pk, "quantite": 28}])
        self.compter(i, Savon=28)
        self.post(f"inventaires/{i['id']}/soumettre/", {"incomplet": True, "explication": "Cassés"})
        self.en(self.gh).post(f"demandes/{d['id']}/valider/")
        self.assertIn("corrigé depuis", self.post(f"inventaires/{i['id']}/valider/", attendu=400)["error"])
        self.assertEqual(self.stock()[0], 28)
        # et dans l'autre sens : la demande comptée avant une rectification du journal est refusée aussi
        d = self.en(self.ass).demande(genre="correction", justification="Compté", destination="", lignes=[{"article": self.savon.pk, "quantite": 20}])
        annuler(self.entree.pk, "Saisie deux fois", self.gh)
        self.assertIn("déjà été corrigé", self.en(self.gh).post(f"demandes/{d['id']}/valider/", attendu=400)["error"])

    def test_objets_d_une_chambre(self):
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=BatimentGH.objects.create(code="ZB", nom="Villa"), numero=7), code="Z7")
        ch = PieceGH.objects.create(appartement=a, type_piece=TypePieceGH.objects.create(code="chz", label="Chambre", est_chambre=True), code="Z7-1")
        self.en(self.gh)
        obj = lambda n, lieu: self.post("biens/", {"genre": "mobilier", "designation": n, "lieu": lieu}, 201)["biens"][0]
        lit, tv, chaise = obj("Lit", f"piece:{ch.pk}"), obj("Télé", f"piece:{ch.pk}"), obj("Chaise", f"emplacement:{EmplacementStockGH.objects.get(principal=True).pk}")
        i = self.inventaire(perimetre="lieu", lieu=f"piece:{ch.pk}")
        self.assertEqual(sorted(l["nom"] for l in i["lignes"]), ["Lit", "Télé"])
        self.en(self.ass)
        u = f"inventaires/{i['id']}/"
        self.assertTrue(self.post(u + "ajouter/", {"code": lit["code"].lower()})["lignes"][0]["prevu"])   # étiquette lue : présent
        self.assertFalse(self.post(u + "ajouter/", {"code": chaise["code"]})["lignes"][0]["prevu"])      # trouvée ici, pas prévue
        self.post(u + "ajouter/", {"code": "XX-1"}, 400)
        self.post(u + "ajouter/", {"code": self.savon.code}, 400)
        self.compter(i, **{"Télé": 0})
        self.post(u + "soumettre/", {"explication": "Introuvable"})
        self.en(self.gh).post(u + "valider/")
        etat = lambda x: BienGH.objects.get(pk=x["id"])
        self.assertEqual((etat(lit).manquant_depuis, etat(tv).manquant_depuis, etat(chaise).piece, etat(chaise).statut), (None, timezone.localdate(), ch, "affecte"))

    def test_par_famille_annulation_et_rappel(self):
        self.assertEqual(self.inventaire(400, perimetre="famille")["error"], "Choisissez une famille.")
        self.inventaire(400, agents=[])
        self.en(self.ass).post("inventaires/", {"perimetre": "general", "agents": [self.ass.pk]}, 403)
        i = self.inventaire(cle="k")
        self.assertEqual(self.inventaire(200, cle="k")["id"], i["id"])
        InventaireGH.objects.update(date_creation=timezone.now() - timezone.timedelta(days=2))
        cache.clear()
        with mock.patch.object(I.timezone, "localtime", return_value=timezone.localtime().replace(hour=9)):
            self.assertEqual((I.rappeler_inventaires(), I.rappeler_inventaires()), (1, 0))
        self.assertEqual(self.titres(self.ass)[-1], "Inventaires en attente (1)")
        self.post(f"inventaires/{i['id']}/annuler/", {}, 400)
        self.assertEqual(self.post(f"inventaires/{i['id']}/annuler/", {"raison": "Refait plus tard"})["statut"], "annule")
        self.assertEqual(self.en(self.ass).c.get(W + f"inventaires/{i['id']}/").status_code, 404)

    def test_tableau_de_bord(self):
        self.en(self.gh)
        d = self.demande(lignes=[{"article": self.savon.pk, "quantite": 4}])
        self.en(self.super).post(f"demandes/{d['id']}/valider/")
        self.post(f"demandes/{d['id']}/delivrer/")
        r = self.en(self.gh).c.get(W + "synthese/").json()
        self.assertEqual((r["articles"]["actifs"], r["valeur"]["total"], r["valeur"]["sans_prix"]), (2, 13000, 1))
        self.assertEqual((r["periode"]["achats"], r["periode"]["achats_sans_prix"], r["periode"]["consommation"]), (5000, 2, 2000))
        self.assertEqual((r["mois"][-1]["consommation"], len(r["mois"]), r["chambres"][0]["destination"], r["articles_consommes"][0]["nom"]), (2000, 6, "A11-1", "Savon"))
        self.assertEqual(self.c.get(W + "synthese/?debut=x").status_code, 400)
        self.assertEqual(self.en(self.ass).c.get(W + "synthese/").status_code, 403)

    def test_delais_reglables(self):
        u = "/api/guesthouse/reglages/"
        self.assertEqual(self.en(self.ass).c.get(u).status_code, 403)
        self.en(self.gh)
        self.assertEqual({x["cle"]: x["valeur"] for x in self.c.get(u).json()}["gh_jours_preparation"], 14)
        for d in ({"gh_heure_rappels": 3}, {"gh_heure_rappels": "x"}, {"sms_smspro_token": "1"}, {"gh_jours_preparation": 5, "gh_heure_rappels": 99}):
            self.assertEqual(self.c.post(u, d, format="json").status_code, 400)
        self.assertEqual(reglage("gh_jours_preparation"), 14)                                           # tout ou rien
        self.assertEqual(self.c.post(u, {"gh_jours_preparation": "5"}, format="json").status_code, 200)
        self.assertEqual((reglage("gh_jours_preparation"), self.c.get(W + "preparations/").json()["jours"]), (5, 5))
        self.c.post(u, {"gh_jours_preparation": None}, format="json")
        self.assertEqual(reglage("gh_jours_preparation"), 14)

    def test_exports(self):
        from openpyxl import load_workbook
        ArticleStockGH.objects.filter(pk=self.savon.pk).update(nom="=1+1")
        i = self.inventaire()
        self.compter(i, Riz=9)
        self.post("biens/", {"genre": "linge", "designation": "Drap <b>", "lieu": f"emplacement:{EmplacementStockGH.objects.get(principal=True).pk}"}, 201)
        for nom in ("stocks", "mouvements", "inventaires", "patrimoine", f"inventaires?inventaire={i['id']}"):
            nom, _, q = nom.partition("?")
            for f, debut in (("xlsx", b"PK"), ("pdf", b"%PDF")):
                r = self.c.get(f"{W}exports/{nom}/?fichier={f}&{q}")
                self.assertEqual((r.status_code, r.content[:len(debut)]), (200, debut), nom)
        ws = load_workbook(io.BytesIO(self.c.get(W + "exports/stocks/").content)).active
        l = next(x for x in ws.iter_rows() if x[1].value == "=1+1")
        self.assertEqual((l[1].data_type, l[4].value), ("s", 30))
        self.assertIn("rien à exporter", self.c.get(W + "exports/approvisionnements/").json()["error"])
        self.assertEqual((self.c.get(W + "exports/autre/").status_code, self.en(self.ass).c.get(W + "exports/stocks/").status_code), (404, 403))
        self.assertEqual(self.en(self.ass).post("articles/etiquettes/", {"articles": [self.savon.pk]})[0]["code"], self.savon.code)


for _n in dir(_Base):      # les essais des demandes ne sont pas rejoués ici
    if _n.startswith("test"):
        setattr(InventairesTests, _n, None)
del _Base
