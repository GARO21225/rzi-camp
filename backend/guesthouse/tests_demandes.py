"""Warehouse, lot 1b (23/12/2026) : fonctions, double validation des sorties, délivrance, réception, alertes."""
import threading
from decimal import Decimal

from django.contrib.auth.models import User
from django.db import connection
from django.test import TransactionTestCase, skipUnlessDBFeature

from evenements.models import SimpleNotification
from guesthouse.demandes_stock import creer, delivrer, reserves, valider
from guesthouse.models import ArticleStockGH, DemandeStockGH, FonctionWarehouseGH, MouvementStockGH
from guesthouse.tests import BaseGH, _compte
from guesthouse.warehouse import MouvementRefuse, annuler, enregistrer

W = "/api/guesthouse/warehouse/"


class DemandesTests(BaseGH):
    def setUp(self):
        super().setUp()
        self.ass = _compte("assistant")
        FonctionWarehouseGH.objects.create(user=self.ass, fonctions=["demander"])
        self.mag = _compte("magasinier")
        FonctionWarehouseGH.objects.create(user=self.mag, fonctions=["consulter", "delivrer"])
        self.savon = ArticleStockGH.objects.create(nom="Savon", unite="pièce", seuil_alerte=5)
        self.riz = ArticleStockGH.objects.create(nom="Riz", unite="kg", fractionnable=True)
        enregistrer(self.savon.pk, "entree", 20, self.gh)
        enregistrer(self.riz.pk, "entree", "10.5", self.gh)

    def en(self, user):
        self.c.force_authenticate(user)
        self.qui = user
        return self

    def par(self, user, chemin, d=None, attendu=200):
        """Une autre personne agit, puis on revient à celle qui était connectée."""
        avant = self.qui
        try:
            return self.en(user).post(chemin, d, attendu)
        finally:
            self.en(avant)

    def remise(self, pk, d=None, attendu=200):
        return self.par(self.mag, f"demandes/{pk}/delivrer/", d, attendu)

    def post(self, chemin, d=None, attendu=200):
        with self.captureOnCommitCallbacks(execute=True):
            r = self.c.post(W + chemin, d or {}, format="json")
        self.assertEqual(r.status_code, attendu, r.content)
        return r.json()

    def demande(self, attendu=201, lignes=None, **d):
        return self.post("demandes/", {"destination": "A11-1", "soumettre": True, "lignes": lignes or [{"article": self.savon.pk, "quantite": 8}, {"article": self.riz.pk, "quantite": "2.5"}], **d}, attendu)

    def stock(self):
        return [ArticleStockGH.objects.get(pk=a.pk).stock for a in (self.savon, self.riz)]

    def test_demarrage_termine_ferme_import_et_stock_initial(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from restauration.models import AuditLog
        def importer(attendu):
            r = self.c.post(W + "articles/import-achats/", {"fichier": SimpleUploadedFile("a.csv", "Article;Quantité\nCafé;3\n".encode()), "confirmer": "0"}, format="multipart")
            self.assertEqual(r.status_code, attendu, r.content)
            return r.json()
        self.en(self.gh)
        importer(200)
        self.post("fonctions/", {"demarrage_termine": True}, 403)                  # réservé au Super Admin
        self.en(self.super)
        self.assertTrue(self.post("fonctions/", {"demarrage_termine": True})["demarrage_termine"])
        self.post("fonctions/", {"demarrage_termine": True})                      # deux fois : une seule trace
        self.en(self.gh)
        self.assertIn("réception", importer(403)["error"])
        self.assertIn("réception", str(self.post("articles/", {"nom": "Thé", "unite": "boîte", "stock_initial": 4}, 400)))
        self.assertFalse(ArticleStockGH.objects.filter(nom="Thé").exists())
        self.assertEqual(self.post("articles/", {"nom": "Thé", "unite": "boîte", "stock_initial": 0}, 201)["stock"], 0)      # un article sans stock, oui
        self.assertTrue(self.c.get("/api/auth/me/").json()["profile"]["warehouse_demarrage_termine"])
        self.en(self.super).post("fonctions/", {"demarrage_termine": False})
        self.en(self.gh)
        importer(200)
        self.assertEqual(list(AuditLog.objects.filter(module="warehouse").order_by("id").values_list("action", flat=True)), ["demarrage_termine", "demarrage_rouvert"])

    def titres(self, user):
        return [n.titre.split("Warehouse · ")[1] for n in SimpleNotification.objects.filter(user=user, titre__contains="Warehouse · ").order_by("id")]

    def test_circuit_complet_assistant_admin_gh(self):
        d = self.en(self.ass).demande()
        n = d["numero"]
        self.assertEqual((d["statut"], d["actions"], self.stock()), ("en_attente", ["modifier", "annuler"], [20, Decimal("10.5")]))
        self.assertEqual((self.titres(self.gh), self.titres(self.super)), ([f"À valider : {n}"], []))
        self.post(f"demandes/{d['id']}/valider/", attendu=403)
        d = self.en(self.gh).post(f"demandes/{d['id']}/valider/")
        self.assertEqual((d["statut"], self.stock()[0], reserves([self.savon.pk])), ("validee", 20, {self.savon.pk: 8}))   # rien n'est sorti
        self.assertEqual([a["reserve"] for a in self.c.get(W + "articles/").json()], [2.5, 8])   # Riz, Savon
        self.post(f"demandes/{d['id']}/preparer/")
        s, r = d["lignes"]
        d = self.remise(d['id'], {"quantites": {str(s["id"]): 5}, "cle": "k1"})
        self.remise(d['id'], {"quantites": {str(s["id"]): 5}, "cle": "k1"})            # double envoi
        self.assertEqual((d["statut"], self.stock()), ("partielle", [15, Decimal("10.5")]))
        self.assertIn("ne reste que 3", self.remise(d['id'], {"quantites": {str(s["id"]): 4}}, 400)["error"])
        d = self.remise(d['id'])
        self.assertEqual((d["statut"], self.stock(), reserves()), ("delivree", [12, 8], {}))
        m = MouvementStockGH.objects.filter(type_mouvement="sortie").first()
        self.assertEqual((m.reference, m.destination, m.par), (n, "A11-1", self.mag))
        self.assertNotIn("recevoir", d["actions"])
        d = self.en(self.ass).post(f"demandes/{d['id']}/recevoir/")
        self.assertIsNotNone(d["recue_le"])
        self.assertEqual([e["action"] for e in d["etapes"]], ["creee", "soumise", "validee", "en_preparation", "delivrance", "delivrance", "recue"])
        self.assertEqual(self.titres(self.ass), [f"Validée : {n}", f"Délivrée en partie : {n}", f"Délivrée : {n}"])

    def test_trois_personnes_pour_une_sortie(self):
        """Étape 5 du plan validé (23/12/2026) : demander, valider et remettre, par trois personnes différentes."""
        d = self.en(self.gh).demande(lignes=[{"article": self.savon.pk, "quantite": 2}])
        u = f"demandes/{d['id']}/delivrer/"
        autre = _compte("second")
        FonctionWarehouseGH.objects.create(user=autre, fonctions=["valider", "delivrer"])
        self.en(autre).post(f"demandes/{d['id']}/valider/")
        self.assertIn(f"À préparer : {d['numero']}", self.titres(self.mag))
        self.assertIn("Vous avez validé", self.post(u, attendu=403)["error"])
        self.assertIn("Vous avez fait cette demande", self.en(self.gh).post(u, attendu=403)["error"])
        x = self.c.get(f"{W}demandes/{d['id']}/").json()
        self.assertNotIn("delivrer", x["actions"])
        self.assertEqual(x["remise_bloquee"]["par"], ["Magasinier"])
        self.assertEqual(self.stock()[0], 20)
        self.assertEqual(self.remise(d["id"])["statut"], "delivree")

    def test_remettre_une_autre_quantite(self):
        """Edgar, 25/12/2026 : « si la quantité est différente, ça ne marche pas »."""
        d = self.en(self.ass).demande(lignes=[{"article": self.savon.pk, "quantite": 4}])
        l, u = str(d["lignes"][0]["id"]), f"demandes/{d['id']}/delivrer/"
        self.assertFalse(self.par(self.gh, f"demandes/{d['id']}/valider/")["lignes"][0]["delivree"])
        self.assertIn("ne reste que 4", self.remise(d["id"], {"quantites": {l: 6}}, 400)["error"])        # le magasinier ne valide pas
        self.assertIn("20 pièce disponible", self.en(self.super).post(u, {"quantites": {l: 21}}, 400)["error"])
        self.demande(lignes=[{"article": self.savon.pk, "quantite": 10}])
        autre = DemandeStockGH.objects.latest("id")
        self.post(f"demandes/{autre.pk}/valider/")
        self.assertIn("10 pièce disponible", self.post(u, {"quantites": {l: 11}}, 400)["error"])           # 10 promis à une autre demande
        d = self.post(u, {"quantites": {l: 6}})
        x = d["lignes"][0]
        self.assertEqual((d["statut"], x["quantite"], x["validee"], x["delivree"], self.stock()[0]), ("delivree", 4, 6, 6, 14))
        self.assertIn("Savon : 6 au lieu de 4", d["etapes"][-1]["detail"])
        m = self.remise(autre.pk, {"quantites": {str(autre.lignes.get().pk): 7}, "solder": True})          # moins, et le reste ne viendra pas
        self.assertEqual((m["statut"], self.stock()[0], reserves(), m["etapes"][-1]["action"]), ("delivree", 7, {}, "soldee"))

    def test_le_demandeur_sait_qui_doit_agir(self):
        """Edgar, 25/12/2026 : « on dit validation, je ne vois rien »."""
        lire = lambda pk: self.c.get(f"{W}demandes/{pk}/").json()["attend"]
        d = self.en(self.ass).demande(lignes=[{"article": self.savon.pk, "quantite": 2}])
        self.assertEqual((d["attend"]["etape"], len(d["attend"]["par"]), d["attend"]["super_admin"]), ("validation", 1, True))
        self.par(self.gh, f"demandes/{d['id']}/valider/")
        self.assertEqual(lire(d["id"]), {"etape": "remise", "par": ["Magasinier"], "super_admin": True})
        self.assertIsNone(self.remise(d["id"])["attend"])
        # Le seul Super Admin demande, personne d'autre ne valide : liste vide, jamais son propre nom
        FonctionWarehouseGH.objects.create(user=self.gh, fonctions=["consulter"])
        d = self.en(self.super).demande(lignes=[{"article": self.savon.pk, "quantite": 2}])
        self.assertEqual(d["attend"], {"etape": "validation", "par": [], "super_admin": False})

    def test_l_admin_guest_house_designe_qui_valide(self):
        """Edgar, 25/12/2026 : « l'admin peut désigner une autre personne pour valider »."""
        self.en(self.gh).demande(lignes=[{"article": self.savon.pk, "quantite": 2}])
        d = self.c.get(W + "demandes/").json()[0]["id"]
        u = f"demandes/{d}/valider/"
        self.par(self.mag, u, attendu=400)
        with self.assertNumQueries(3):                                              # la liste s'ouvre sans rien écrire, quel que soit le nombre de comptes
            l = {c["identifiant"]: c["fonctions"] for c in self.c.get(W + "fonctions/?tous=1").json()["candidats"]}
        self.assertEqual((l["magasinier"], l["local"], "superadmin" in l), (["consulter", "delivrer"], [], False))
        self.post("fonctions/", {"user": self.mag.pk, "fonctions": ["consulter", "delivrer", "valider"]})
        self.assertIn("En attente : 1", SimpleNotification.objects.filter(user=self.mag).latest("id").message)
        self.post(u, attendu=403)                                                   # toujours pas la sienne
        self.assertEqual(self.par(self.mag, u)["statut"], "validee")
        self.post("fonctions/", {"user": self.mag.pk, "fonctions": ["consulter", "valider", "autoriser"]}, 403)

    def test_petite_equipe_deux_personnes(self):
        r = {"personnes_sortie": 2}
        self.en(self.gh).post("fonctions/", r, 403)
        self.en(self.super).post("fonctions/", {"personnes_sortie": 1}, 400)
        self.assertEqual(self.post("fonctions/", r)["personnes_sortie"], 2)
        d = self.en(self.ass).demande(lignes=[{"article": self.savon.pk, "quantite": 2}])
        self.en(self.gh).post(f"demandes/{d['id']}/valider/")
        self.assertEqual(self.post(f"demandes/{d['id']}/delivrer/")["statut"], "delivree")
        d = self.demande(lignes=[{"article": self.savon.pk, "quantite": 2}])           # jamais sa propre demande, même à deux
        self.en(self.super).post(f"demandes/{d['id']}/valider/")
        self.en(self.gh).post(f"demandes/{d['id']}/delivrer/", attendu=403)

    def test_equipe_trop_petite_signalee(self):
        FonctionWarehouseGH.objects.all().delete()
        f = lambda: self.en(self.super).c.get(W + "fonctions/").json()["blocages"]
        self.assertEqual(f(), [])                                                       # le Super Admin valide la sienne, l'Admin GH remet
        FonctionWarehouseGH.objects.create(user=self.gh, fonctions=["demander"])
        self.assertEqual(f(), [])                                                       # le Super Admin peut tout mener seul
        self.super.is_active = False
        self.super.save()
        from .droits_warehouse import equipe_suffisante
        self.assertEqual([x[:13] for x in equipe_suffisante()], ["Aucune sortie", "Aucun achat n"])

    def test_seul_le_super_admin_donne_autoriser(self):
        d = {"user": self.ass.pk, "fonctions": ["demander", "autoriser"]}
        self.assertIn("Autoriser", self.en(self.gh).post("fonctions/", d, 403)["error"])
        self.en(self.super).post("fonctions/", d)

    def test_un_achat_n_entre_pas_directement(self):
        u, don = f"articles/{self.savon.pk}/mouvement/", {"type": "entree", "motif": "don", "quantite": 3, "commentaire": "Dotation du camp"}
        self.en(self.super)
        for d in ({"motif": "achat"}, {"motif": ""}, {"motif": "retour_sejour"}, {"prix_unitaire": 500}, {"motif": "autre", "prix_conditionnement": "500"}):
            self.assertIn("demande d'achat", self.post(u, {**don, **d}, 400)["error"])
        self.assertIn("d'où viennent", self.post(u, {**don, "commentaire": " "}, 400)["error"])
        self.assertEqual(self.stock()[0], 20)
        self.assertEqual((self.post(u, don, 201)["motif"], self.stock()[0]), ("don", 23))

    def test_bon_de_sortie_ce_qui_est_vraiment_parti(self):
        d = self.en(self.ass).demande(lignes=[{"article": self.savon.pk, "quantite": 8}])
        self.en(self.gh).post(f"demandes/{d['id']}/valider/")
        i = d["lignes"][0]["id"]
        self.remise(d['id'], {"quantites": {str(i): 5}})
        d = self.remise(d['id'])
        self.assertEqual([(x["quantite"], x["emplacement"]) for x in d["lignes"][0]["remises"]], [(5, "Magasin principal"), (3, "Magasin principal")])
        annuler(MouvementStockGH.objects.latest("id").pk, "Rendu", self.super)
        self.assertEqual([x["quantite"] for x in self.c.get(f"{W}demandes/{d['id']}/").json()["lignes"][0]["remises"]], [5])

    def test_on_ne_valide_pas_sa_propre_demande(self):
        d = self.en(self.gh).demande(lignes=[{"article": self.savon.pk, "quantite": 1}])
        self.assertIn("votre propre demande", self.post(f"demandes/{d['id']}/valider/", attendu=403)["error"])
        self.post(f"demandes/{d['id']}/rejeter/", {"raison": "x"}, 403)
        self.assertEqual(self.en(self.super).post(f"demandes/{d['id']}/valider/")["statut"], "validee")
        self.assertEqual(self.titres(self.super)[0][:9], "À valider")        # demande de l'Admin GH : le Super Admin est prévenu

    def test_le_super_admin_va_jusqu_au_bout_de_la_sienne(self):
        """Edgar, 25/12/2026 : « je suis superadmin donc je dois pouvoir valider », puis « ça s'arrête à bon de préparation »."""
        d = self.en(self.super).demande(lignes=[{"article": self.savon.pk, "quantite": 1}])
        self.assertIn("valider", d["actions"])
        d = self.post(f"demandes/{d['id']}/valider/")
        self.assertEqual((d["statut"], self.stock()[0], self.titres(self.super)), ("validee", 20, []))      # pas de notification à soi-même
        self.assertIn("delivrer", d["actions"])
        self.assertIsNone(d["remise_bloquee"])
        d = self.post(f"demandes/{d['id']}/delivrer/")
        self.assertEqual((d["statut"], self.stock()[0], d["actions"]), ("delivree", 19, ["recevoir"]))
        d = self.post(f"demandes/{d['id']}/recevoir/")
        self.assertEqual({e["par"] for e in d["etapes"]}, {d["demandeur"]})                    # le suivi montre que tout vient de la même personne

    def test_celui_qui_valide_change_la_quantite(self):
        """Edgar, 25/12/2026 : « on ne peut pas modifier la quantité »."""
        d = self.en(self.ass).demande(lignes=[{"article": self.savon.pk, "quantite": 8}])
        l, u = str(d["lignes"][0]["id"]), f"demandes/{d['id']}/valider/"
        self.assertIn("20 pièce disponible", self.en(self.gh).post(u, {"quantites": {l: 21}}, 400)["error"])
        d = self.post(u, {"quantites": {l: 12}})
        self.assertEqual((d["lignes"][0]["quantite"], d["lignes"][0]["validee"], reserves()), (8, 12, {self.savon.pk: 12}))
        self.assertIn("Savon : 12 au lieu de 8", d["etapes"][-1]["detail"])
        self.assertEqual((self.remise(d["id"])["statut"], self.stock()[0]), ("delivree", 8))

    def test_plus_de_sortie_directe_ni_droit_par_defaut(self):
        for t in ("sortie", "correction"):
            self.assertIn("passe par une demande", self.en(self.gh).post(f"articles/{self.savon.pk}/mouvement/", {"type": t, "quantite": 1}, 400)["error"])
        for u in (self.local_user, self.expat_user, self.camp):
            self.en(u)
            self.assertEqual([self.c.get(W + x).status_code for x in ("articles/", "demandes/", "mouvements/", "fonctions/")], [403] * 4)
            self.demande(403)
        self.en(self.ass)
        self.assertEqual([self.c.get(W + x).status_code for x in ("articles/", "demandes/", "mouvements/", "fonctions/")], [200, 200, 403, 403])
        self.post(f"articles/{self.savon.pk}/mouvement/", {"type": "entree", "quantite": 1}, 403)
        self.post("articles/", {"nom": "X"}, 403)
        self.assertEqual(self.c.get("/api/auth/me/").json()["profile"]["droits_warehouse"], ["demander"])

    def test_l_assistant_ne_voit_que_ses_demandes(self):
        d = self.en(self.gh).demande()
        b = self.demande(soumettre=False)
        self.en(self.ass)
        self.assertEqual((self.c.get(W + "demandes/").json(), self.c.get(f"{W}demandes/{d['id']}/").status_code), ([], 404))
        self.post(f"demandes/{d['id']}/annuler/", {"raison": "x"}, 404)
        self.en(self.super)
        self.assertEqual([x["id"] for x in self.c.get(W + "demandes/").json()], [d["id"]])      # le brouillon reste privé
        self.assertEqual(self.en(self.gh).post(f"demandes/{b['id']}/soumettre/")["statut"], "en_attente")

    def test_disponible_reduction_et_rejet(self):
        d1 = self.en(self.ass).demande(lignes=[{"article": self.savon.pk, "quantite": 15}])
        d2 = self.demande(lignes=[{"article": self.savon.pk, "quantite": 9}])
        self.en(self.gh).post(f"demandes/{d1['id']}/valider/")
        self.assertIn("5 pièce disponible", self.post(f"demandes/{d2['id']}/valider/", attendu=400)["error"])
        l = str(d2["lignes"][0]["id"])
        self.post(f"demandes/{d2['id']}/valider/", {"quantites": {l: 10}}, 400)
        self.post(f"demandes/{d2['id']}/valider/", {"quantites": {l: 0}}, 400)
        d2 = self.post(f"demandes/{d2['id']}/valider/", {"quantites": {l: 5}})
        self.assertEqual((d2["lignes"][0]["validee"], "au lieu de 9" in d2["etapes"][-1]["detail"]), (5, True))
        d3 = self.en(self.ass).demande(lignes=[{"article": self.riz.pk, "quantite": 1}])
        self.en(self.gh).post(f"demandes/{d3['id']}/rejeter/", attendu=400)
        self.assertEqual(self.post(f"demandes/{d3['id']}/rejeter/", {"raison": "Pas nécessaire"})["statut"], "rejetee")
        self.assertIn("Rejetée : " + d3["numero"], self.titres(self.ass))
        self.post(f"demandes/{d3['id']}/delivrer/", attendu=400)

    def test_modifier_apres_validation_redemande_une_validation(self):
        d = self.en(self.ass).demande()
        self.en(self.gh).post(f"demandes/{d['id']}/valider/")
        d = self.en(self.ass).post(f"demandes/{d['id']}/modifier/", {"lignes": [{"article": self.savon.pk, "quantite": 9}]})
        self.assertEqual((d["statut"], d["lignes"][0]["validee"], reserves()), ("en_attente", None, {}))
        self.en(self.gh).post(f"demandes/{d['id']}/delivrer/", attendu=400)
        self.post(f"demandes/{d['id']}/valider/")
        self.post(f"demandes/{d['id']}/preparer/")
        self.en(self.ass).post(f"demandes/{d['id']}/modifier/", {}, 400)

    def test_reliquat_et_annulations(self):
        d = self.en(self.ass).demande(lignes=[{"article": self.savon.pk, "quantite": 8}])
        l = str(d["lignes"][0]["id"])
        self.en(self.gh).post(f"demandes/{d['id']}/valider/")
        self.remise(d['id'], {"quantites": {l: 6}})
        self.post(f"demandes/{d['id']}/annuler/", {"raison": "x"}, 400)       # déjà remis en partie
        m = MouvementStockGH.objects.get(type_mouvement="sortie")
        self.en(self.super).post(f"mouvements/{m.pk}/annuler/", {"justification": "Mauvaise remise"}, 201)
        self.assertEqual((self.stock()[0], reserves()), (20, {self.savon.pk: 8}))
        self.remise(d['id'], {"quantites": {l: 6}})
        d = self.post(f"demandes/{d['id']}/solder/")
        self.assertEqual((d["statut"], self.stock()[0], reserves()), ("delivree", 14, {}))
        d = self.en(self.ass).demande()
        self.post(f"demandes/{d['id']}/annuler/", attendu=400)
        self.assertEqual(self.post(f"demandes/{d['id']}/annuler/", {"raison": "Plus besoin"})["statut"], "annulee")

    def test_correction_par_une_seconde_personne(self):
        x = dict(genre="correction", destination="", lignes=[{"article": self.savon.pk, "quantite": 17}])
        self.assertIn("justifiée", self.en(self.gh).demande(400, **x)["error"])
        d = self.demande(justification="3 pièces cassées", **x)
        self.assertEqual(self.stock()[0], 20)
        self.post(f"demandes/{d['id']}/valider/", attendu=403)
        d = self.en(self.super).post(f"demandes/{d['id']}/valider/")
        m = MouvementStockGH.objects.get(type_mouvement="correction")
        self.assertEqual((d["statut"], self.stock()[0], m.quantite, "3 pièces cassées" in m.commentaire), ("delivree", 17, -3, True))

    def test_saisies_refusees(self):
        self.en(self.ass)
        for lignes in ([], "x", [{"article": 999999, "quantite": 1}], [{"article": self.savon.pk, "quantite": 0}], [{"article": self.savon.pk, "quantite": 1.5}],
                       [{"article": self.savon.pk, "quantite": 1}] * 2, [None]):
            r = self.c.post(W + "demandes/", {"destination": "A", "soumettre": True, "lignes": lignes}, format="json")
            self.assertEqual(r.status_code, 400, lignes)
        self.assertIn("destination", self.demande(400, destination=" ")["error"])
        self.assertEqual(DemandeStockGH.objects.count(), 0)
        a, b = self.demande(cle="z"), self.demande(200, cle="z")
        self.assertEqual((a["id"], DemandeStockGH.objects.count()), (b["id"], 1))

    def test_alerte_seuil_une_seule_fois(self):
        with self.captureOnCommitCallbacks(execute=True):
            for q in (14, 1, 1, 4):          # 20 → 6 → 5 (seuil) → 4 → 0
                enregistrer(self.savon.pk, "sortie", q, self.gh)
        self.assertEqual(self.titres(self.gh), ["Stock bas : Savon", "Épuisé : Savon"])

    def test_parametrage_des_fonctions(self):
        r = self.en(self.gh).c.get(W + "fonctions/").json()
        self.assertEqual([(c["identifiant"], c["admin_gh"]) for c in r["comptes"]], [("admingh", True), ("assistant", False), ("magasinier", False)])
        self.post("fonctions/", {"user": self.local_user.pk, "fonctions": ["demander", "delivrer"]})
        self.assertEqual(sorted(FonctionWarehouseGH.objects.get(user=self.local_user).fonctions), ["consulter", "delivrer", "demander"])
        self.post("fonctions/", {"user": self.local_user.pk, "fonctions": ["autoriser"]}, 403)
        self.post("fonctions/", {"user": self.gh.pk, "fonctions": ["demander"]}, 403)
        self.post("fonctions/", {"user": self.local_user.pk, "fonctions": ["tout"]}, 400)
        self.post("fonctions/", {"user": self.super.pk, "fonctions": []}, 400)
        self.en(self.super).post("fonctions/", {"user": self.local_user.pk, "fonctions": ["valider"]})
        d = self.en(self.gh).demande()
        self.assertEqual(self.en(self.local_user).post(f"demandes/{d['id']}/valider/")["statut"], "validee")
        self.en(self.super).post("fonctions/", {"user": self.local_user.pk, "fonctions": []})
        self.assertFalse(FonctionWarehouseGH.objects.filter(user=self.local_user).exists())
        self.assertIn("local", [c["identifiant"] for c in self.c.get(W + "fonctions/?q=loc").json()["candidats"]])


@skipUnlessDBFeature("has_select_for_update")
class DemandesSimultaneesTests(TransactionTestCase):
    def test_validations_et_remises_en_meme_temps(self):
        gh, ass = _compte("g", "admin_guesthouse"), _compte("a")
        FonctionWarehouseGH.objects.create(user=ass, fonctions=["demander"])
        s = ArticleStockGH.objects.create(nom="Savon")
        enregistrer(s.pk, "entree", 10, gh)
        ds = [creer({"destination": "A", "soumettre": True, "lignes": [{"article": s.pk, "quantite": 7}]}, ass)[0] for _ in range(2)]

        def ensemble(*fs):
            b, res = threading.Barrier(len(fs)), []

            def f(x):
                try:
                    b.wait()
                    x()
                    res.append("ok")
                except MouvementRefuse:
                    res.append("refus")
                finally:
                    connection.close()
            t = [threading.Thread(target=f, args=(x,)) for x in fs]
            [x.start() for x in t]
            [x.join() for x in t]
            return sorted(res)
        u = User.objects.get(pk=gh.pk)
        self.assertEqual(ensemble(*[lambda d=d: valider(d.pk, {}, u) for d in ds]), ["ok", "refus"])
        d = DemandeStockGH.objects.get(statut="validee")
        u = User.objects.create_superuser("magasin")
        self.assertEqual(ensemble(*[lambda: delivrer(d.pk, {"cle": "m"}, u)] * 3), ["ok"] * 3)
        s.refresh_from_db()
        self.assertEqual((s.stock, MouvementStockGH.objects.filter(type_mouvement="sortie").count()), (3, 1))
