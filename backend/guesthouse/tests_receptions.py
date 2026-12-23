"""Warehouse, lot 2b (23/12/2026) : réceptions, retours au fournisseur, factures, coût moyen pondéré."""
import datetime
import tempfile
import threading
from decimal import Decimal

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import SimpleTestCase, TransactionTestCase, override_settings, skipUnlessDBFeature
from django.utils import timezone

from guesthouse.achats import autoriser, creer_commande, creer_demande, en_commande, passer, valider
from guesthouse.models import ArticleStockGH, CommandeAchatGH, DemandeAchatGH, FournisseurGH, MouvementStockGH, ReceptionGH
from guesthouse.receptions import recevoir
from guesthouse.tests_achats import AchatsTests as _Base
from guesthouse.tests_demandes import W
from guesthouse.valorisation import cmp_du_journal, nouveau_cmp
from guesthouse.warehouse import MouvementRefuse, annuler, enregistrer, transferer


def D(v):
    return Decimal(str(v))


class CalculTests(SimpleTestCase):
    def test_exemple_du_cahier_des_charges(self):
        self.assertEqual(round(nouveau_cmp(D(100), D(1000), D(50), D(1200)), 2), D("1066.67"))

    def test_regles(self):
        self.assertIsNone(nouveau_cmp(D(10), None, D(5), None))                # aucun prix connu : non valorisé
        self.assertEqual(nouveau_cmp(D(10), None, D(5), D(300)), 300)          # premier prix connu
        self.assertEqual(nouveau_cmp(D(10), D(300), D(5), None), 300)          # don : le coût moyen ne bouge pas
        self.assertEqual(nouveau_cmp(D(0), D(300), D(5), D(400)), 400)         # stock vide : nouveau départ
        self.assertEqual(nouveau_cmp(D(5), D(300), D(-5), D(400)), 300)        # stock vidé : dernier coût connu
        self.assertEqual(cmp_du_journal([("entree", "achat", D(10), D(100), None, None), ("sortie", "consommation", D(-5), None, None, None),
                                         ("transfert", "transfert", D(-2), None, None, None), ("entree", "achat", D(5), None, D(1000), None)]), 150)


class ReceptionsTests(_Base):
    def setUp(self):
        super().setUp()
        self.dem = self.valide()
        self.cmd = self.en(self.ach).commande(self.dem)         # savon : 48 (2 cartons à 6 000), riz : 12,5 kg à 700
        self.ls, self.lr = (l["id"] for l in self.cmd["lignes"])
        self.u = f"commandes/{self.cmd['id']}/"

    def recu(self, attendu=200, savon=None, riz=None, qui=None, **k):
        l = [{"ligne": i, **(v if isinstance(v, dict) else {"recue": v})} for i, v in ((self.ls, savon), (self.lr, riz)) if v is not None]
        return self.en(qui or self.gh).post(self.u + "recevoir/", {"lignes": l, **k}, attendu)

    def cmp(self, a=None):
        v = ArticleStockGH.objects.get(pk=(a or self.savon).pk).cmp
        return None if v is None else round(v, 2)

    def test_reception_partielle_puis_totale(self):
        self.assertEqual((en_commande(), self.stock()[0]), ({self.savon.pk: 48, self.riz.pk: D("12.5")}, 20))
        self.recu(403, savon=24, qui=self.ach)                                  # acheter n'est pas recevoir
        c = self.recu(savon=24, bon_livraison="BL-7", cle="r1")
        self.recu(savon=24, bon_livraison="BL-7", cle="r1")                     # double envoi
        self.assertEqual((c["statut"], self.stock()[0], ReceptionGH.objects.count()), ("partielle", 44, 1))
        self.assertEqual([(l["recu"], l["reste"]) for l in c["lignes"]], [(24, 24), (0, 12.5)])
        m = MouvementStockGH.objects.latest("id")
        self.assertEqual((m.montant, m.cout_unitaire, m.fournisseur_fiche, m.reference), (6000, 250, self.f, f"{c['receptions'][0]['numero']} BL-7"))
        self.assertEqual(self.cmp(), 250)                                       # 20 savons sans prix : premier prix connu
        self.assertEqual(self.titres(self.ass)[-1], f"Achat arrivé : {self.dem['numero']}")
        self.assertEqual(en_commande(), {self.savon.pk: 24, self.riz.pk: D("12.5")})
        self.en(self.ach).post(self.u + "annuler/", {"raison": "x"}, 400)       # déjà livrée en partie
        c = self.recu(savon=24, riz="12.5")
        self.assertEqual((c["statut"], self.stock(), self.statut(self.dem), en_commande()), ("recue", [68, 23], "cloturee", {}))
        self.recu(400, savon=1)

    def test_refus_et_quantite_en_trop(self):
        self.assertIn("pourquoi", self.recu(400, savon={"recue": 48, "refusee": 8})["error"])
        self.recu(400, savon={"recue": 4, "refusee": 5, "motif_refus": "x"})
        self.recu(400, savon=0)
        self.recu(400, savon="1.5")
        self.recu(400, date_reception=self.d(1), savon=1)
        self.assertEqual((self.stock()[0], ReceptionGH.objects.count()), (20, 0))       # rien n'est entré
        c = self.recu(savon={"recue": 48, "refusee": 8, "motif_refus": "Cartons mouillés"})
        self.assertEqual((self.stock()[0], c["lignes"][0]["reste"], c["lignes"][0]["refuse"]), (60, 8, 8))
        self.assertEqual(self.titres(self.ach)[-1], f"Livraison à vérifier : {c['numero']}")
        self.assertIn("attendu 8 pièce", self.recu(400, savon=10)["error"])
        c = self.recu(savon={"recue": 10, "raison_ecart": "2 offerts"})
        self.assertEqual((self.stock()[0], c["receptions"][1]["lignes"][0]["raison_ecart"]), (70, "2 offerts"))
        # Tout est refusé : rien n'entre, la commande reste en attente
        c = self.recu(riz={"recue": 12, "refusee": 12, "motif_refus": "Charançons"})
        self.assertEqual((c["statut"], c["lignes"][1]["reste"], self.stock()[1]), ("partielle", 12.5, D("10.5")))

    def test_cloturer_le_reste(self):
        self.recu(savon=24)
        self.en(self.ach).post(self.u + "cloturer/", {}, 400)
        c = self.post(self.u + "cloturer/", {"raison": "Rupture"})
        self.assertEqual((c["statut"], self.statut(self.dem), en_commande(), self.stock()[0]), ("cloturee", "cloturee", {}, 44))

    def test_retour_au_fournisseur(self):
        enregistrer(self.savon.pk, "sortie", 20, self.gh)
        enregistrer(self.savon.pk, "entree", 10, self.gh, prix_unitaire=100)
        c = self.recu(savon=48)
        l = c["receptions"][0]["lignes"][0]
        self.assertEqual((self.stock()[0], self.cmp()), (58, D("224.14")))                          # (10×100 + 48×250) / 58
        d = {"ligne": l["id"], "quantite": 8, "motif": "Périmés", "remplacement": True, "cle": "t"}
        self.post(self.u + "retourner/", {**d, "motif": "", "cle": "u"}, 400)
        self.post(self.u + "retourner/", {**d, "quantite": 49, "cle": "u"}, 400)
        c = self.post(self.u + "retourner/", d)
        self.assertEqual(len(self.post(self.u + "retourner/", d)["receptions"][0]["lignes"][0]["retours"]), 1)
        r = c["receptions"][0]["lignes"][0]["retours"][0]
        self.assertEqual((self.stock()[0], r["statut"], r["a_decider"]), (58, "en_attente", False))
        self.assertIn("propre retour", self.post(self.u + "validerretour/", {"retour": r["id"]}, 403)["error"])
        self.en(self.ach).post(self.u + "validerretour/", {"retour": r["id"]}, 403)
        c = self.en(self.super).post(self.u + "validerretour/", {"retour": r["id"]})
        self.post(self.u + "validerretour/", {"retour": r["id"]}, 400)
        self.assertEqual((self.stock()[0], self.cmp(), c["statut"], c["lignes"][0]["reste"]), (50, 220, "partielle", 8))     # parti à 250, son coût d'origine
        m = MouvementStockGH.objects.get(motif="retour_fourn")
        self.assertEqual(m.cout_unitaire, 250)
        h = self.c.get(f"{W}fournisseurs/{self.f.pk}/historique/").json()
        self.assertEqual((h["total"], h["rendus"]), (12000, 2000))
        # L'entrée ne s'annule plus tant qu'un retour porte dessus ; le retour annulé, tout revient
        e = MouvementStockGH.objects.get(ligne_reception=l["id"])
        self.assertRaisesMessage(MouvementRefuse, "retour", annuler, e.pk, "x", self.super)
        annuler(m.pk, "Erreur", self.gh)
        self.assertEqual((self.stock()[0], self.cmp()), (58, D("224.14")))
        annuler(e.pk, "Erreur", self.super)
        self.assertEqual((self.stock()[0], self.cmp(), CommandeAchatGH.objects.get().statut), (10, 100, "passee"))
        self.assertEqual(DemandeAchatGH.objects.get().statut, "commandee")

    def test_rapprochement_facture(self):
        self.recu(savon=48, riz="12.5")
        self.assertFalse(CommandeAchatGH.objects.get().rapprochee)
        f = {"numero": "F-1", "date_facture": self.j.isoformat(), "montant": 20750, "lignes": [{"ligne": self.ls, "quantite": 2, "prix": 6000}, {"ligne": self.lr, "quantite": "12.5", "prix": 700}]}
        self.en(self.ass).post(self.u + "facturer/", f, 403)
        c = self.en(self.ach).post(self.u + "facturer/", f)
        self.assertEqual((c["factures"][0]["ecarts"], c["rapprochee"], c["lignes"][0]["facture"]), ([], True, 48))
        self.assertIn("déjà enregistrée", self.post(self.u + "facturer/", f, 400)["error"])
        self.post(self.u + "annulerfacture/", {"facture": c["factures"][0]["id"], "raison": "Mal saisie"})
        c = self.post(self.u + "facturer/", {**f, "numero": "F-2", "montant": 27500, "lignes": [{"ligne": self.ls, "quantite": 3, "prix": 6500}]})
        x = c["factures"][0]
        self.assertEqual((len(x["ecarts"]), x["a_justifier"], c["rapprochee"]), (3, True, False), x)
        self.assertIn("facturé 72, reçu et gardé 48", x["ecarts"][0])
        self.post(self.u + "justifier/", {"facture": x["id"]}, 400)
        c = self.post(self.u + "justifier/", {"facture": x["id"], "raison": "Avoir n° 12 demandé"})
        self.assertEqual((c["factures"][0]["a_justifier"], c["rapprochee"]), (False, False))        # le riz n'est pas facturé
        c = self.post(self.u + "facturer/", {**f, "numero": "F-3", "montant": 8750, "lignes": [{"ligne": self.lr, "quantite": "12.5", "prix": 700}]})
        self.assertTrue(c["rapprochee"])
        self.assertNotIn(c["id"], [y["id"] for y in self.c.get(W + "commandes/?ouvertes=1").json()])
        # Un nouvel écart apparu après la justification redemande une explication
        annuler(MouvementStockGH.objects.filter(article=self.savon, type_mouvement="entree").latest("id").pk, "Erreur", self.super)
        self.assertFalse(CommandeAchatGH.objects.get().rapprochee)

    def test_cout_moyen_des_sorties_transferts_et_annulations(self):
        art = ArticleStockGH.objects.create(nom="Café")
        enregistrer(art.pk, "entree", 100, self.gh, prix_unitaire=1000)
        e = enregistrer(art.pk, "entree", 50, self.gh, prix_unitaire=1200)
        self.assertEqual((self.cmp(art), e.cout_unitaire, round(e.cmp_apres, 2)), (D("1066.67"), 1200, D("1066.67")))
        s = enregistrer(art.pk, "sortie", 30, self.gh)
        self.assertEqual((round(s.cout_unitaire, 2), self.cmp(art)), (D("1066.67"), D("1066.67")))
        from guesthouse.models import EmplacementStockGH
        t = transferer(art.pk, s.emplacement_id, EmplacementStockGH.objects.create(nom="Réserve").pk, 10, self.gh)
        self.assertEqual((self.cmp(art), round(t.cout_unitaire, 2)), (D("1066.67"), D("1066.67")))
        enregistrer(art.pk, "entree", 5, self.gh, "don", emplacement=s.emplacement_id)
        self.assertEqual(self.cmp(art), D("1066.67"))
        annuler(e.pk, "Mauvais article", self.super)
        self.assertEqual((ArticleStockGH.objects.get(pk=art.pk).stock, self.cmp(art)), (75, 1000))
        self.en(self.gh)
        x = next(a for a in self.c.get(W + "articles/").json() if a["nom"] == "Café")
        self.assertEqual((x["cmp"], x["valeur"]), (1000, 75000))
        j = self.c.get(W + f"mouvements/?article={art.pk}").json()
        self.assertEqual((j["valeur_sorties"], j["sorties_sans_cout"]), (32000, 0))

    def test_piece_sur_la_commande(self):
        with tempfile.TemporaryDirectory() as t, override_settings(MEDIA_ROOT=t):
            self.assertEqual(self.c.post(W + self.u + "joindre/", {"fichier": SimpleUploadedFile("x.html", b"<b>")}).status_code, 400)
            r = self.c.post(W + self.u + "joindre/", {"fichier": SimpleUploadedFile("facture.pdf", b"%PDF-1")})
            self.assertEqual(r.status_code, 201, r.content)
            p = f"{W}{self.u}pieces/{r.json()['pieces'][0]['id']}/"
            self.assertEqual(b"".join(self.c.get(p).streaming_content), b"%PDF-1")
            self.en(self.ass)
            self.assertEqual(self.c.get(p).status_code, 403)

    def test_saisies_absurdes(self):
        self.en(self.super)
        for a in ("recevoir", "retourner", "validerretour", "rejeterretour", "facturer", "justifier", "annulerfacture"):
            for corps in ({}, {"lignes": "x"}, {"lignes": [1]}, {"lignes": [{"ligne": "abc", "recue": "x"}]}, {"ligne": [1], "retour": "x", "facture": {}}, {"numero": "1", "montant": -5, "lignes": [{"ligne": self.ls, "quantite": None}]}):
                self.post(self.u + f"{a}/", corps, 400)


for _n in [n for n in dir(_Base) if n.startswith("test_") and n not in ReceptionsTests.__dict__]:
    setattr(ReceptionsTests, _n, None)
del _Base


class ReceptionsSimultaneesTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_deux_receptions_en_meme_temps(self):
        """Deux personnes enregistrent la même livraison au même instant : elle n'entre qu'une fois."""
        a, b = User.objects.create_superuser("a"), User.objects.create_superuser("b")
        art, f = ArticleStockGH.objects.create(nom="Savon"), FournisseurGH.objects.create(nom="F")
        d, _ = creer_demande({"motif": "x", "soumettre": True, "lignes": [{"article": art.pk, "quantite": 10}]}, a)
        valider(d.pk, {}, b)
        c, _ = creer_commande({"fournisseur": f.pk, "date_livraison_prevue": (timezone.localdate() + datetime.timedelta(days=3)).isoformat(), "soumettre": True, "lignes": [{"ligne_demande": d.lignes.get().pk, "quantite": 10, "prix": 5}]}, a)
        autoriser(c.pk, {}, b)
        passer(c.pk, {}, a)
        barriere, res = threading.Barrier(2), []

        def faire(u):
            try:
                barriere.wait()
                recevoir(c.pk, {"lignes": [{"ligne": c.lignes.get().pk, "recue": 10}]}, u)
                res.append("ok")
            except MouvementRefuse:
                res.append("refus")
            finally:
                connection.close()
        fils = [threading.Thread(target=faire, args=(u,)) for u in (a, b)]
        [t.start() for t in fils]
        [t.join() for t in fils]
        art.refresh_from_db()
        self.assertEqual((sorted(res), art.stock, art.cmp), (["ok", "refus"], 10, 5))
