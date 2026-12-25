"""Warehouse, lot 2a (23/12/2026) : fournisseurs, demandes d'achat, commandes. Rien ici ne change le stock."""
import datetime
import tempfile
import threading

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TransactionTestCase, override_settings, skipUnlessDBFeature
from django.utils import timezone

from evenements.models import SimpleNotification
from evenements.signals import page_notification
from guesthouse.achats import creer_commande, creer_demande, rappeler_commandes, valider
from guesthouse.models import ArticleStockGH, BienGH, CategorieGH, CommandeAchatGH, ConditionnementGH, DemandeAchatGH, EmplacementStockGH, FonctionWarehouseGH, FournisseurGH, MouvementStockGH
from guesthouse.tests import _compte
from guesthouse.tests_demandes import W, DemandesTests as _Base
from guesthouse.warehouse import MouvementRefuse, enregistrer


class AchatsTests(_Base):
    def setUp(self):
        super().setUp()
        self.ach = _compte("acheteur")
        FonctionWarehouseGH.objects.create(user=self.ach, fonctions=["approvisionner", "consulter"])
        self.f = FournisseurGH.objects.create(nom="Prosuma", conditions="30 jours")
        self.carton = ConditionnementGH.objects.create(article=self.savon, nom="carton", quantite=24, achat=True)
        self.j = timezone.localdate()

    def d(self, n):
        return (self.j + datetime.timedelta(days=n)).isoformat()

    def achat(self, attendu=201, **k):
        return self.post("achats/", {"motif": "Stock bas", "soumettre": True, "lignes": [{"article": self.savon.pk, "quantite": 48}, {"article": self.riz.pk, "quantite": "12.5"}], **k}, attendu)

    def commande(self, d, attendu=201, lignes=None, **k):
        l = lignes or [{"ligne_demande": d["lignes"][0]["id"], "quantite": 2, "conditionnement": self.carton.pk, "coefficient": 24, "prix": 6000}, {"ligne_demande": d["lignes"][1]["id"], "quantite": "12.5", "prix": 700}]
        passer = k.pop("passer", True)
        c = self.post("commandes/", {"fournisseur": self.f.pk, "date_livraison_prevue": self.d(7), "soumettre": passer, "lignes": l, **k}, attendu)
        if not passer or c.get("statut") != "attente":
            return c
        self.par(self.super, f"commandes/{c['id']}/autoriser/")      # l'accord d'une autre personne, puis la commande
        return self.post(f"commandes/{c['id']}/passer/")

    def valide(self):
        d = self.en(self.ass).achat()
        return self.en(self.gh).post(f"achats/{d['id']}/valider/")

    def statut(self, d):
        return DemandeAchatGH.objects.get(pk=d["id"]).statut

    def test_achat_autorise_par_une_autre_personne(self):
        """Étape 5 du plan validé (23/12/2026) : demande, validation, AUTORISATION, puis commande."""
        d = self.valide()
        l = [{"ligne_demande": d["lignes"][0]["id"], "quantite": 48, "prix": 250}]
        c = self.en(self.ach).post("commandes/", {"fournisseur": self.f.pk, "date_livraison_prevue": self.d(7), "soumettre": True, "lignes": l}, 201)
        u = f"commandes/{c['id']}/"
        self.assertEqual((c["statut"], self.statut(d)), ("attente", "validee"))
        self.assertIn("12 000 FCFA", SimpleNotification.objects.filter(user=self.gh, titre__contains="Achat à autoriser").get().message)
        self.assertIn("pas encore autorisé", self.post(u + "passer/", attendu=400)["error"])
        self.post(u + "autoriser/", attendu=403)                                            # l'acheteur n'a pas cette fonction
        self.en(self.gh).post(u + "refuser/", {}, 400)
        self.assertEqual(self.post(u + "refuser/", {"raison": "Trop cher"})["statut"], "brouillon")
        self.assertIn("Trop cher", SimpleNotification.objects.filter(user=self.ach, titre__contains="non autorisé").get().message)
        self.en(self.ach).post(u + "modifier/", {"lignes": [{**l[0], "prix": 200}], "soumettre": True})
        self.assertEqual(self.en(self.gh).post(u + "autoriser/")["statut"], "autorisee")
        self.assertIn("vous avez autorisé", self.post(u + "passer/", attendu=403)["error"].lower())   # celui qui autorise ne commande pas
        self.en(self.ach).post(u + "modifier/", {"lignes": [{**l[0], "prix": 900}]})
        self.assertIn("pas encore autorisé", self.post(u + "passer/", attendu=400)["error"])           # prix changé : accord à redemander
        self.post(u + "soumettre/")
        self.en(self.gh).post(u + "autoriser/")
        c = self.en(self.ach).post(u + "passer/")
        self.assertEqual((c["statut"], self.statut(d)), ("passee", "commandee_partie"))

    def test_le_super_admin_mene_son_achat_seul(self):
        """Edgar, 25/12/2026 : « change aussi l'accord d'achat pour le superadmin »."""
        d = self.en(self.super).achat(cle=None)
        d = self.post(f"achats/{d['id']}/valider/")
        c = self.commande(d, passer=False)
        u = f"commandes/{c['id']}/"
        self.post(u + "soumettre/")
        self.assertIn("pas encore autorisé", self.post(u + "passer/", attendu=400)["error"])      # l'accord reste une étape, tracée
        c = self.post(u + "autoriser/")
        self.assertEqual((c["statut"], "passer" in c["actions"]), ("autorisee", True))
        self.assertEqual(self.post(u + "passer/")["statut"], "passee")
        self.assertEqual([t for t in self.titres(self.super) if "autorisé" in t], [])              # pas de notification à soi-même

    def test_ni_l_acheteur_ni_le_demandeur_n_autorise(self):
        d = self.en(self.gh).achat()
        d = self.en(self.super).post(f"achats/{d['id']}/valider/")
        l = [{"ligne_demande": d["lignes"][0]["id"], "quantite": 48, "prix": 250}]
        c = self.en(self.ach).post("commandes/", {"fournisseur": self.f.pk, "date_livraison_prevue": self.d(7), "soumettre": True, "lignes": l}, 201)
        self.assertIn("Vous avez demandé", self.en(self.gh).post(f"commandes/{c['id']}/autoriser/", attendu=403)["error"])
        self.en(self.super).post(f"commandes/{c['id']}/autoriser/")
        l[0]["ligne_demande"] = d["lignes"][1]["id"]; l[0]["quantite"] = 1
        FonctionWarehouseGH.objects.filter(user=self.ach).update(fonctions=["approvisionner", "autoriser"])
        c = self.en(self.ach).post("commandes/", {"fournisseur": self.f.pk, "date_livraison_prevue": self.d(7), "soumettre": True, "lignes": l}, 201)
        self.assertIn("Vous avez préparé", self.post(f"commandes/{c['id']}/autoriser/", attendu=403)["error"])

    def test_circuit_complet(self):
        avant = self.stock()
        d = self.en(self.ass).achat(priorite="urgente", date_souhaitee=self.d(5))
        self.assertEqual((d["numero"][:3], d["statut"], d["actions"]), ("DA-", "en_attente", ["modifier", "annuler", "joindre"]))
        self.assertEqual(self.titres(self.gh)[-1], f"Achat urgent à valider : {d['numero']}")
        self.assertEqual(page_notification(f"🏨 Guest House · Warehouse · Achat à valider : {d['numero']}"), f"/warehouse?achat={d['id']}")
        self.en(self.ach).post(f"achats/{d['id']}/valider/", attendu=403)                       # acheter n'est pas valider
        self.en(self.ach).commande(d, 400)                                                      # pas encore validée
        d = self.en(self.gh).post(f"achats/{d['id']}/valider/")
        self.assertEqual(self.titres(self.ach), [f"À commander : {d['numero']}"])
        c = self.en(self.ach).commande(d)
        self.assertEqual((c["statut"], c["total"], c["conditions"], c["lignes"][0]["quantite"], c["lignes"][0]["montant"]), ("passee", 20750, "30 jours", 48, 12000))
        self.assertEqual((self.statut(d), self.stock()), ("commandee", avant))                  # le stock n'a pas bougé
        self.assertEqual(self.titres(self.ass)[-1], f"Achat commandé : {d['numero']}")
        a = {x["nom"]: x for x in self.en(self.gh).c.get(W + "articles/").json()}
        self.assertEqual((a["Savon"]["en_commande"], a["Riz"]["en_commande"]), (48, 12.5))
        self.en(self.ach).post(f"commandes/{c['id']}/modifier/", {}, 400)                       # passée = figée
        self.en(self.ach).post(f"commandes/{c['id']}/cloturer/", {}, 400)
        self.post(f"commandes/{c['id']}/cloturer/", {"raison": "Rien ne viendra"})
        self.assertEqual((self.statut(d), MouvementStockGH.objects.count()), ("cloturee", 2))

    def test_personne_ne_valide_sa_demande(self):
        d = self.en(self.gh).achat(cle=None)
        self.assertNotIn("valider", d["actions"])
        self.assertIn("propre demande", self.post(f"achats/{d['id']}/valider/", attendu=403)["error"])
        d = self.en(self.super).achat(cle=None)                 # sauf un Super Admin (Edgar, 25/12/2026)
        self.assertEqual(self.post(f"achats/{d['id']}/valider/")["statut"], "validee")

    def test_jamais_plus_que_valide(self):
        d = self.valide()
        l0, l1 = (l["id"] for l in d["lignes"])
        self.en(self.ach)
        self.assertIn("il reste 48", self.commande(d, 400, [{"ligne_demande": l0, "quantite": 49, "prix": 1}])["error"])
        c = self.commande(d, lignes=[{"ligne_demande": l0, "quantite": 30, "prix": 250}])
        self.assertEqual(self.statut(d), "commandee_partie")
        b = self.commande(d, lignes=[{"ligne_demande": l0, "quantite": 10}], passer=False)      # brouillon : la quantité est prise
        self.assertIn("il reste 8", self.commande(d, 400, [{"ligne_demande": l0, "quantite": 9, "prix": 1}])["error"])
        self.assertIn("prix", self.post(f"commandes/{b['id']}/soumettre/", attendu=400)["error"])
        self.assertEqual(self.c.post(f"{W}commandes/{b['id']}/supprimer/").status_code, 204)
        self.post(f"commandes/{c['id']}/annuler/", {}, 400)                                     # raison obligatoire
        self.post(f"commandes/{c['id']}/annuler/", {"raison": "Rupture"})
        self.assertEqual(self.statut(d), "validee")                                             # de nouveau à commander
        self.commande(d, lignes=[{"ligne_demande": l0, "quantite": 48, "prix": 250}])
        self.post(f"achats/{d['id']}/cloturer/", {"raison": "Plus besoin de riz"})
        self.assertEqual(self.statut(d), "commandee")
        self.assertEqual(CommandeAchatGH.objects.count(), 2)

    def test_modifier_apres_validation_redemande_l_accord(self):
        d = self.valide()
        x = self.en(self.ass).post(f"achats/{d['id']}/modifier/", {"lignes": [{"article": self.savon.pk, "quantite": 2, "conditionnement": self.carton.pk, "coefficient": 24}]})
        self.assertEqual((x["statut"], x["lignes"][0]["quantite"], x["lignes"][0]["validee"]), ("en_attente", 48, None))
        self.en(self.gh).post(f"achats/{d['id']}/valider/", {"quantites": {str(x["lignes"][0]["id"]): 24}})
        self.en(self.ach).commande(x, lignes=[{"ligne_demande": x["lignes"][0]["id"], "quantite": 24, "prix": 5}], passer=False)
        self.en(self.ass).post(f"achats/{d['id']}/modifier/", {"motif": "x"}, 400)
        self.post(f"achats/{d['id']}/annuler/", {"raison": "x"}, 400)

    def test_droits_et_visibilite(self):
        d = self.en(self.gh).achat()
        self.en(self.ass)
        self.assertEqual(self.c.get(f"{W}achats/{d['id']}/").status_code, 404)                  # l'assistant ne voit que les siennes
        for u in ("commandes/", "fournisseurs/"):
            self.assertEqual(self.c.get(W + u).status_code, 403)
        self.en(self.ach).post("fournisseurs/", {"nom": "Sococé"}, 201)
        self.post("fournisseurs/", {"nom": "sococe"}, 400)
        self.achat(403)
        self.post("categories/", {"nom": "Divers"}, 403)
        self.en(self.camp)
        self.assertEqual([self.c.get(W + u).status_code for u in ("achats/", "commandes/", "fournisseurs/", "categories/")], [403] * 4)

    def test_double_envoi_et_saisies_refusees(self):
        a = self.en(self.ass).achat(cle="k1")
        self.assertEqual(self.achat(200, cle="k1")["id"], a["id"])
        self.achat(400, motif="")
        self.achat(400, date_souhaitee=self.d(-1))
        self.achat(400, lignes=[])
        self.achat(400, lignes=[{"article": self.savon.pk, "quantite": "1.5"}])
        self.achat(400, priorite="x")
        for corps in ({"lignes": "x"}, {"lignes": [1]}, {"lignes": [{"article": "abc"}]}):
            self.achat(400, **corps)
        d = self.valide()
        c = self.en(self.ach).commande(d, cle="c1")
        self.assertEqual(self.commande(d, 200, cle="c1")["id"], c["id"])
        self.commande(d, 400, fournisseur="")

    def test_fournisseurs_historique_et_retrait(self):
        enregistrer(self.savon.pk, "entree", 10, self.gh, fournisseur="prosuma ", prix_unitaire=250)
        enregistrer(self.riz.pk, "entree", 2, self.gh, fournisseur="Marché central")
        self.assertEqual(FournisseurGH.objects.count(), 2)                                      # même fiche, malgré l'écriture
        h = self.en(self.ach).c.get(f"{W}fournisseurs/{self.f.pk}/historique/").json()
        self.assertEqual((h["nb_achats"], h["total"], h["sans_prix"], h["achats"][0]["article"]), (1, 2500, 0, "Savon"))
        self.assertTrue(self.c.delete(f"{W}fournisseurs/{self.f.pk}/").json()["archive"])
        d = self.valide()
        self.en(self.ach).commande(d, 400)                  # fournisseur retiré

    def test_article_seulement_demande_retire_et_remis(self):
        """Un article sans aucun mouvement mais cité dans une demande d'achat : retiré, jamais une erreur 500."""
        neuf = ArticleStockGH.objects.create(nom="Éponge")
        self.en(self.ass).achat(lignes=[{"article": neuf.pk, "quantite": 5}])
        r = self.en(self.gh).c.delete(f"{W}articles/{neuf.pk}/")
        self.assertEqual((r.status_code, r.json()["archive"]), (200, True))
        neuf.refresh_from_db()
        self.assertFalse(neuf.actif)
        r = self.c.patch(f"{W}articles/{neuf.pk}/", {"actif": True}, format="json")
        self.assertEqual((r.status_code, r.json()["actif"]), (200, True))
        meubles = FournisseurGH.objects.create(nom="Meubles Ivoire")      # n'a vendu qu'un objet suivi
        BienGH.objects.create(genre="mobilier", statut="en_stock", designation="Table", fournisseur=meubles, emplacement=EmplacementStockGH.objects.create(nom="Réserve"))
        self.assertTrue(self.c.delete(f"{W}fournisseurs/{meubles.pk}/").json()["archive"])
        jamais = ArticleStockGH.objects.create(nom="Saisi par erreur")
        self.assertEqual(self.c.delete(f"{W}articles/{jamais.pk}/").status_code, 204)
        self.assertFalse(ArticleStockGH.objects.filter(pk=jamais.pk).exists())

    def test_categories_et_article(self):
        self.en(self.gh)
        c = self.post("categories/", {"nom": "Entretien"}, 201)
        ArticleStockGH.objects.filter(pk=self.savon.pk).update(categorie="Entretien")
        a = f"{W}articles/{self.savon.pk}/"
        self.assertEqual(self.c.delete(f"{W}categories/{c['id']}/").status_code, 400)
        fam = {x["nom"]: x["id"] for x in self.c.get(W + "familles/").json()}
        self.assertEqual(set(fam), {"Consommables", "Linge", "Équipements", "Mobilier", "Denrées", "Boissons"})
        self.assertEqual(self.c.patch(f"{W}categories/{c['id']}/", {"nom": "Produits d'entretien", "famille": fam["Consommables"]}, format="json").status_code, 200)
        r = self.c.get(a).json()
        self.assertEqual((r["categorie"], r["famille"]), ("Produits d'entretien", "Consommables"))
        self.assertEqual(self.c.patch(a, {"stock_cible": 3}, format="json").status_code, 400)   # sous le seuil d'alerte (5)
        r = self.c.patch(a, {"stock_cible": 60, "delai_appro": 7, "fournisseur_habituel": self.f.pk, "categorie": "produits D'ENTRETIEN"}, format="json").json()
        self.assertEqual((r["stock_cible"], r["delai_appro"], r["fournisseur_habituel_nom"], r["categorie"]), (60, 7, "Prosuma", "Produits d'entretien"))
        self.assertEqual(CategorieGH.objects.count(), 1)

    def test_pieces_justificatives(self):
        d = self.en(self.ass).achat(soumettre=False)
        u = f"{W}achats/{d['id']}/"
        with tempfile.TemporaryDirectory() as t, override_settings(MEDIA_ROOT=t):
            self.assertEqual(self.c.post(u + "joindre/", {"fichier": SimpleUploadedFile("x.html", b"<script>")}).status_code, 400)
            r = self.c.post(u + "joindre/", {"fichier": SimpleUploadedFile("devis.pdf", b"%PDF-1")})
            self.assertEqual(r.status_code, 201, r.content)
            p = f"{u}pieces/{r.json()['pieces'][0]['id']}/"
            g = self.c.get(p)
            self.assertEqual((b"".join(g.streaming_content), g["Content-Type"]), (b"%PDF-1", "application/pdf"))
            self.en(self.gh)
            self.assertEqual(self.c.get(p).status_code, 404)                                    # brouillon : à son auteur seulement
            self.en(self.ass)
            self.assertEqual(self.c.delete(p).status_code, 200)

    def test_livraisons_en_retard(self):
        from unittest import mock
        from django.core.cache import cache
        d = self.valide()
        c = self.en(self.ach).commande(d)
        CommandeAchatGH.objects.filter(pk=c["id"]).update(date_livraison_prevue=self.j - datetime.timedelta(days=1))
        cache.clear()
        with mock.patch("django.utils.timezone.localtime", return_value=timezone.localtime().replace(hour=9)):
            self.assertEqual((rappeler_commandes(), rappeler_commandes()), (1, 0))
        self.assertEqual(self.titres(self.ach)[-1], "Livraisons en retard (1)")


for _n in [n for n in dir(_Base) if n.startswith("test_") and n not in AchatsTests.__dict__]:
    setattr(AchatsTests, _n, None)      # on reprend la mise en place du lot 1b, pas ses tests
del _Base


class CommandesSimultaneesTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_deux_commandes_en_meme_temps(self):
        """Deux acheteurs commandent la même ligne au même instant : une seule passe."""
        a, b = User.objects.create_superuser("a"), User.objects.create_superuser("b")
        art, f = ArticleStockGH.objects.create(nom="Savon"), FournisseurGH.objects.create(nom="F")
        d, _ = creer_demande({"motif": "x", "soumettre": True, "lignes": [{"article": art.pk, "quantite": 10}]}, a)
        valider(d.pk, {}, b)
        barriere, res, jour = threading.Barrier(2), [], (timezone.localdate() + datetime.timedelta(days=3)).isoformat()

        def faire(u):
            try:
                barriere.wait()
                creer_commande({"fournisseur": f.pk, "date_livraison_prevue": jour, "soumettre": True, "lignes": [{"ligne_demande": d.lignes.get().pk, "quantite": 10, "prix": 5}]}, u)
                res.append("ok")
            except MouvementRefuse:
                res.append("refus")
            finally:
                connection.close()
        fils = [threading.Thread(target=faire, args=(u,)) for u in (a, b)]
        [t.start() for t in fils]
        [t.join() for t in fils]
        self.assertEqual(sorted(res), ["ok", "refus"])
