"""Warehouse, lot 3a (23/12/2026) : linge, équipements et mobilier suivis à l'unité."""
import threading
from decimal import Decimal

from django.contrib.auth.models import User
from django.db import connection
from django.test import TransactionTestCase, skipUnlessDBFeature

from evenements.signals import page_notification
from guesthouse import biens
from guesthouse.models import AppartementGH, ArticleStockGH, BatimentGH, BienGH, EmplacementStockGH, FonctionWarehouseGH, JournalBienGH, MouvementStockGH, NiveauGH, PieceGH, TypePieceGH
from guesthouse.tests import _compte
from guesthouse.tests_demandes import W, DemandesTests as _Base
from guesthouse.warehouse import MouvementRefuse, annuler, enregistrer


class BiensTests(_Base):
    def setUp(self):
        super().setUp()
        self.b = BatimentGH.objects.create(code="ZB", nom="Villa")
        self.n = NiveauGH.objects.create(batiment=self.b, numero=7)
        self.a = AppartementGH.objects.create(niveau=self.n, code="Z7")
        t = TypePieceGH.objects.filter(est_chambre=True).first() or TypePieceGH.objects.create(code="ch", label="Chambre", est_chambre=True)
        self.c1, self.c2 = (PieceGH.objects.create(appartement=self.a, type_piece=t, code=f"Z7-{i}") for i in (1, 2))
        self.drap = ArticleStockGH.objects.create(nom="Drap", unite="pièce", seuil_alerte=3)
        enregistrer(self.drap.pk, "entree", 10, self.super, prix_unitaire=5000)
        self.mag = _compte("magasinier")
        FonctionWarehouseGH.objects.create(user=self.mag, fonctions=["consulter", "delivrer"])

    def suivre(self, n=4, attendu=201, **k):
        return self.en(self.gh).post("biens/identifier/", {"article": self.drap.pk, "quantite": n, "genre": "linge", **k}, attendu)

    def agir(self, action, *ids, attendu=200, **k):
        return self.post("biens/agir/", {"action": action, "biens": list(ids), **k}, attendu)

    def meuble(self, attendu=201, **k):
        return self.en(self.gh).post("biens/", {"genre": "mobilier", "designation": "Lit", "lieu": f"piece:{self.c1.pk}", **k}, attendu)

    def test_du_stock_compte_au_suivi_sans_double_compte(self):
        r = self.suivre(cle="k1")["biens"]
        self.assertEqual([x["id"] for x in self.suivre(attendu=200, cle="k1")["biens"]], [x["id"] for x in r])
        self.assertEqual((len(r), r[0]["code"][:3], r[0]["statut"], r[0]["cout"], r[0]["lieu_nom"]), (4, "LG-", "disponible", 5000, "Magasin principal"))
        a = next(x for x in self.c.get(W + "articles/").json() if x["nom"] == "Drap")
        self.assertEqual((a["stock"], a["suivis"], a["valeur"], a["sorties_30j"]), (6, {"total": 4, "disponibles": 4}, 30000, 0))
        self.suivre(7, 400)                                                                     # plus que le stock
        self.suivre("1.5", 400)
        self.post("biens/identifier/", {"article": self.riz.pk, "quantite": 1, "genre": "linge"}, 400)
        self.suivre(6)
        a = next(x for x in self.c.get(W + "articles/").json() if x["nom"] == "Drap")
        self.assertEqual((a["stock"], a["stock_bas"]), (0, False))                              # 10 draps disponibles : pas « épuisé »
        self.assertFalse([t for t in self.titres(self.gh) if "Drap" in t])
        # Mise en suivi annulée par quelqu'un d'autre : le stock revient, les fiches sont closes ; impossible si un drap a servi
        m1, m2 = MouvementStockGH.objects.filter(motif="suivi_unite").order_by("id")
        self.agir("affecter", r[0]["id"], lieu=f"piece:{self.c1.pk}")
        self.assertRaisesMessage(MouvementRefuse, "déjà été utilisé", annuler, m1.pk, "x", self.super)
        annuler(m2.pk, "Erreur", self.super)
        self.assertEqual((ArticleStockGH.objects.get(pk=self.drap.pk).stock, BienGH.objects.filter(statut="annule").count()), (6, 6))

    def test_cycle_du_linge(self):
        a, b, *_ = (x["id"] for x in self.suivre()["biens"])
        self.en(self.mag)
        self.agir("utiliser", a, attendu=400)
        self.agir("affecter", a, b, attendu=400)                                                # sans lieu
        self.agir("affecter", a, b, attendu=400, lieu=f"emplacement:{EmplacementStockGH.objects.first().pk}")
        self.agir("affecter", a, b, lieu=f"piece:{self.c1.pk}")
        self.agir("affecter", a, lieu=f"piece:{self.c2.pk}")                                    # déplacé : un seul endroit
        self.assertEqual((self.c1.biens.count(), self.c2.biens.count()), (1, 1))
        self.agir("utiliser", a, b)
        self.agir("recuperer", a, b)
        r = self.agir("blanchir", a, b)["biens"]
        self.assertEqual({(x["statut"], x["lieu"]) for x in r}, {("blanchisserie", "")})
        self.agir("affecter", a, attendu=400, lieu=f"piece:{self.c1.pk}")                       # en blanchisserie : pas disponible
        self.assertEqual(biens.suivis_par_article()[self.drap.pk], {"total": 4, "disponibles": 2})
        r = self.agir("revenir", a, b)["biens"]
        self.assertEqual({(x["statut"], x["nb_cycles"]) for x in r}, {("propre", 1)})
        self.agir("ranger", a, etat="use")
        self.agir("endommager", b, attendu=400)                                                 # à expliquer
        self.agir("endommager", b, commentaire="Déchiré")
        x = self.c.get(f"{W}biens/{b}/").json()
        self.assertEqual((x["statut"], x["etat"], x["lieu_nom"]), ("endommage", "abime", "Magasin principal"))
        self.assertEqual([j["action"] for j in x["journal"]][::-1], ["identifier", "affecter", "utiliser", "recuperer", "blanchir", "revenir", "endommager"])
        self.assertEqual((x["journal"][-2]["lieu"][:4], x["journal"][-2]["par"]), ("Z7-1", x["journal"][0]["par"]))

    def test_tout_ou_rien(self):
        a, b, *_ = (x["id"] for x in self.suivre()["biens"])
        self.agir("affecter", a, lieu=f"piece:{self.c1.pk}")
        self.agir("utiliser", a, b, attendu=400)                                                # b est en magasin
        self.assertEqual(BienGH.objects.get(pk=a).statut, "affecte")

    def test_manquant_et_reforme(self):
        a, b, *_ = (x["id"] for x in self.suivre()["biens"])
        self.agir("manquer", a, attendu=400)
        r = self.agir("manquer", a, commentaire="Introuvable au départ")["biens"][0]
        self.assertEqual((r["actions"], biens.suivis_par_article()[self.drap.pk]["disponibles"]), (["retrouver", "reformer"], 3))
        self.agir("affecter", a, attendu=400, lieu=f"piece:{self.c1.pk}")
        r = self.agir("retrouver", a, lieu=f"piece:{self.c2.pk}")["biens"][0]
        self.assertEqual((r["manquant_depuis"], r["statut"], r["lieu_nom"][:4]), (None, "affecte", "Z7-2"))
        self.post("reformes/", {"biens": [a, b]}, 400)
        f = self.post("reformes/", {"biens": [a, b], "motif": "Usés"}, 201)
        self.assertEqual((f["actions"], self.titres(self.super)[-1]), (["annuler"], f"Réforme à valider : {f['numero']}"))
        self.assertEqual(page_notification(f"🏨 Guest House · Warehouse · Réforme à valider : {f['numero']}"), f"/warehouse?reforme={f['id']}")
        self.assertIn("propre demande", self.post(f"reformes/{f['id']}/valider/", attendu=403)["error"])
        self.en(self.mag).post(f"reformes/{f['id']}/valider/", attendu=403)
        self.agir("blanchir", a, attendu=400)                                                   # bloqué en attendant
        self.post("reformes/", {"biens": [a], "motif": "x"}, 400)
        self.en(self.super).post(f"reformes/{f['id']}/rejeter/", attendu=400)
        self.post(f"reformes/{f['id']}/valider/")
        self.post(f"reformes/{f['id']}/valider/", attendu=400)
        self.assertEqual({(x.statut, biens.nom_lieu(x)) for x in BienGH.objects.filter(pk__in=[a, b])}, {("reforme", "")})
        self.assertEqual(len(self.c.get(W + "biens/?hors_parc=1").json()["biens"]), 2)
        self.assertEqual(len(self.c.get(W + "biens/").json()["biens"]), 2)
        self.assertEqual(JournalBienGH.objects.filter(bien=a).first().action, "valider_reforme")

    def test_equipement_panne_et_remise_en_service(self):
        from maintenance.models import Incident
        r = self.meuble(genre="equipement", designation="Climatiseur", marque="LG", numero_serie="SN1", cout_acquisition=250000, garantie_fin="2028-01-01")["biens"][0]
        self.assertEqual((r["code"][:3], r["statut"], r["cout"]), ("EQ-", "affecte", 250000))
        self.assertIn("numéro de série", self.meuble(400, designation="TV", numero_serie="sn1")["error"])
        self.meuble(400, quantite=2, numero_serie="SN2")
        i = Incident.objects.create(titre="Ne refroidit plus", description="x", categorie="Climatisation", residence="Z7-1", auteur=self.gh)
        autre = Incident.objects.create(titre="Ailleurs", description="x", categorie="Autre", residence="Z7-2", auteur=self.gh)
        self.agir("reparation", r["id"], attendu=400)
        self.agir("reparation", r["id"], attendu=400, commentaire="x", incident=autre.pk)
        self.agir("reparation", r["id"], commentaire="Ne refroidit plus", incident=i.pk)
        x = self.c.get(f"{W}biens/{r['id']}/").json()
        self.assertEqual((x["statut"], x["lieu_nom"][:4], x["journal"][0]["incident"]["titre"], x["espace_code"]), ("reparation", "Z7-1", "Ne refroidit plus", "Z7-1"))
        self.assertEqual(self.agir("remettre", r["id"])["biens"][0]["statut"], "affecte")
        self.agir("blanchir", r["id"], attendu=400)                                             # réservé au linge
        self.agir("ranger", r["id"])
        self.agir("maintenance", r["id"])
        self.assertEqual(self.agir("remettre", r["id"])["biens"][0]["statut"], "en_stock")
        self.assertEqual(self.c.patch(f"{W}biens/{r['id']}/", {"modele": "Dual", "statut": "reforme", "lieu": "x"}, format="json").json()["statut"], "en_stock")

    def test_un_lieu_occupe_par_des_objets_ne_se_retire_pas(self):
        r = self.meuble(quantite=3)["biens"]
        base = "/api/guesthouse/"
        for u in (f"pieces/{self.c1.pk}/", f"appartements/{self.a.pk}/", f"batiments/{self.b.pk}/"):
            x = self.c.delete(base + u)
            self.assertEqual((x.status_code, "3 objet" in x.json()["error"]), (400, True), x.content)
        self.agir("affecter", *[x["id"] for x in r], lieu=f"niveau:{self.n.pk}")
        self.assertEqual(self.c.delete(f"{base}niveaux/{self.n.pk}/").status_code, 400)
        e = EmplacementStockGH.objects.create(nom="Réserve")
        self.agir("ranger", *[x["id"] for x in r], lieu=f"emplacement:{e.pk}")
        self.assertEqual(self.c.delete(f"{W}emplacements/{e.pk}/").status_code, 400)
        self.assertEqual(self.c.delete(f"{base}pieces/{self.c1.pk}/").status_code, 204)

    def test_droits_saisies_et_etiquettes(self):
        r = self.meuble()["biens"][0]
        self.meuble(400, designation="")
        self.meuble(400, lieu="piece:999999")
        self.meuble(400, quantite=201)
        self.meuble(400, date_acquisition="2999-01-01")
        for corps in ({}, {"action": "x", "biens": [r["id"]]}, {"action": "ranger", "biens": "x"}, {"action": "ranger", "biens": [999999]}, {"action": "affecter", "biens": [r["id"]], "lieu": "abc"}, {"action": "affecter", "biens": [r["id"]], "lieu": [1]}, {"action": "ranger", "biens": [r["id"]], "etat": "x"}):
            self.post("biens/agir/", corps, 400)
        e = self.post("biens/etiquettes/", {"biens": [r["id"]]})
        self.assertTrue(e[0]["code"] == r["code"] and len(e[0]["qr"]) > 100)
        self.assertTrue(any(l["valeur"] == f"piece:{self.c1.pk}" for g in self.c.get(W + "biens/lieux/").json() for l in g["lieux"]))
        self.en(self.mag).post("biens/", {"genre": "linge", "designation": "x", "lieu": f"piece:{self.c1.pk}"}, 403)
        self.en(self.ass)
        self.assertEqual([self.c.get(W + u).status_code for u in ("biens/", "reformes/", "biens/lieux/")], [403] * 3)


for _n in [n for n in dir(_Base) if n.startswith("test_") and n not in BiensTests.__dict__]:
    setattr(BiensTests, _n, None)
del _Base


class BiensSimultanesTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_un_seul_endroit_et_un_seul_retour_de_blanchisserie(self):
        a, b = User.objects.create_superuser("a"), User.objects.create_superuser("b")
        art = ArticleStockGH.objects.create(nom="Drap")
        enregistrer(art.pk, "entree", 1, a, prix_unitaire=10)
        barriere, res = threading.Barrier(2), []

        def faire(f, u):
            try:
                barriere.wait()
                f(u)
                res.append("ok")
            except MouvementRefuse:
                res.append("refus")
            finally:
                connection.close()

        def deux(f):
            res.clear()
            fils = [threading.Thread(target=faire, args=(f, u)) for u in (a, b)]
            [t.start() for t in fils]
            [t.join() for t in fils]
            return sorted(res)
        self.assertEqual(deux(lambda u: biens.identifier({"article": art.pk, "quantite": 1, "genre": "linge"}, u)), ["ok", "refus"])
        x = BienGH.objects.get()
        self.assertEqual((x.cout_acquisition, ArticleStockGH.objects.get().stock), (Decimal(10), 0))
        BienGH.objects.update(statut="blanchisserie", emplacement=None)
        self.assertEqual(deux(lambda u: biens.agir({"action": "revenir", "biens": [x.pk]}, u)), ["ok", "refus"])
        self.assertEqual(BienGH.objects.get().nb_cycles, 1)
