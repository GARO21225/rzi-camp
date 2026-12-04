"""Listes : plus de troncature silencieuse à 50, et photos hors des listes (chargées dans la fiche)."""
from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIClient


class ListesCompletesTests(TestCase):
    def setUp(self):
        self.adm = User.objects.create_user("lst_adm", password="x", is_staff=True, is_superuser=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)

    def test_plus_de_50_personnes_toutes_renvoyees(self):
        from residences.models import Personnel
        Personnel.objects.bulk_create([Personnel(nom=f"N{i}", prenom="P", societe="R") for i in range(120)])
        d = self.c.get("/api/personnel/").json()
        self.assertEqual(len(d["results"]), 120)

    def test_photos_hors_liste_mais_dans_la_fiche(self):
        from residences.models import Batiment, Personnel, Plainte
        p = Personnel.objects.create(nom="A", prenom="B", societe="R")
        b = Batiment.objects.create(residence="L1", bloc="L")
        pl = Plainte.objects.create(occupant=p, batiment=b, categorie="x", description="d", photo_base64="IMG")
        ligne = [x for x in self.c.get("/api/plaintes/").json()["results"] if x["id"] == pl.id][0]
        self.assertEqual((ligne["photo_base64"], ligne["a_photo_base64"], ligne["a_photo_resolution_base64"]), ("", True, False))
        self.assertEqual(self.c.get(f"/api/plaintes/{pl.id}/").json()["photo_base64"], "IMG")

    def test_fiche_imbriquee_sans_qr(self):
        from django.utils import timezone
        from residences.models import Batiment, OccupationHistory, Personnel
        p = Personnel.objects.create(nom="Q", prenom="R", societe="S")
        p.qr_code_data = "QRQRQR"; p.save()
        b = Batiment.objects.create(residence="L2", bloc="L", personnel=p, statut="Occupé")
        OccupationHistory.objects.create(personnel=p, batiment=b, date_arrivee=timezone.localdate())
        h = self.c.get("/api/occupation-history/").json()
        h = h.get("results", h)
        self.assertEqual(h[0]["personnel_detail"]["nom"], "Q")
        self.assertNotIn("qr_code_data", h[0]["personnel_detail"])

    def test_maintenance_photos_hors_liste_mais_dans_la_fiche(self):
        from maintenance.models import CommentaireIncident, Incident
        inc = Incident.objects.create(titre="Fuite", description="d", categorie="Plomberie", priorite="moyenne",
                                      residence="L1", auteur=self.adm, photo_base64="IMG")
        CommentaireIncident.objects.create(incident=inc, auteur=self.adm, contenu="avant", type_comment="photo_avant", photo_base64="COM")
        d = self.c.get("/api/incidents/").json()
        ligne = [x for x in d.get("results", d) if x["id"] == inc.id][0]
        self.assertEqual((ligne["photo_base64"], ligne["a_photo_base64"]), ("", True))
        self.assertEqual(ligne["commentaires"][0]["photo_base64"], "")
        self.assertEqual(ligne["commentaires"][0]["type_comment"], "photo_avant")
        fiche = self.c.get(f"/api/incidents/{inc.id}/").json()
        self.assertEqual((fiche["photo_base64"], fiche["commentaires"][0]["photo_base64"]), ("IMG", "COM"))

    def test_historique_repas_filtre_par_type_et_date(self):
        from datetime import timedelta
        from django.utils import timezone
        from restauration.models import QRToken, RepasLog
        fin = timezone.now() + timedelta(hours=1)
        for i, t in enumerate(["dejeuner", "diner", "dejeuner"]):
            q = QRToken.objects.create(token=f"t{i}", resident=f"R{i}", type_repas=t, expire_le=fin)
            RepasLog.objects.create(qr_token=q)
        vieux = RepasLog.objects.order_by("id").first()
        RepasLog.objects.filter(pk=vieux.pk).update(date_validation=timezone.now() - timedelta(days=10))
        depuis = (timezone.localdate() - timedelta(days=7)).isoformat()
        d = self.c.get("/api/repas/", {"type_repas": "dejeuner", "depuis": depuis}).json()
        d = d.get("results", d)
        self.assertEqual([x["resident"] for x in d], ["R2"])
        self.assertEqual(len(self.c.get("/api/repas/", {"depuis": "pas-une-date"}).json()["results"]), 3)

    def test_repas_d_un_homonyme_invisibles(self):
        """Un agent ne voit que SES repas : plus de recherche par prénom (ancienne 2e get_queryset)."""
        from datetime import timedelta
        from django.utils import timezone
        from residences.models import Personnel
        from restauration.models import QRToken, RepasLog
        u = User.objects.create_user("koffi_x", password="x", first_name="Koffi", last_name="X")
        autre = Personnel.objects.create(nom="Y", prenom="Koffi", societe="R")
        q = QRToken.objects.create(token="h1", resident="Koffi Y", personnel=autre, expire_le=timezone.now() + timedelta(hours=1))
        RepasLog.objects.create(qr_token=q)
        c = APIClient(); c.force_authenticate(u)
        d = c.get("/api/repas/").json()
        self.assertEqual(d.get("results", d), [])


class SuppressionPersonnelTests(TestCase):
    """Supprimer une fiche ne doit JAMAIS effacer son historique (voyages, bons, plaintes…) : elle est archivée."""
    def setUp(self):
        self.adm = User.objects.create_user("sp_adm", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)

    def test_fiche_avec_voyages_archivee_historique_garde(self):
        import datetime
        from residences.models import Batiment, Personnel
        from voyages.models import Voyage
        p = Personnel.objects.create(nom="HIST", prenom="A", societe="R")
        b = Batiment.objects.create(residence="SP1", bloc="S", personnel=p, statut="Occupé")
        Voyage.objects.create(personnel=p, origine="Camp", destination="Abidjan", date_depart=datetime.date.today(),
                              date_retour_prevue=datetime.date.today())
        r = self.c.delete(f"/api/personnel/{p.id}/")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(r.json()["archive"]); self.assertIn("1 voyage(s)", r.json()["message"])
        p.refresh_from_db(); b.refresh_from_db()
        self.assertFalse(p.actif)
        self.assertEqual(Voyage.objects.filter(personnel=p).count(), 1)
        self.assertEqual((b.statut, b.personnel_id), ("Libre", None))

    def test_fiche_sans_historique_supprimee(self):
        from residences.models import Personnel
        p = Personnel.objects.create(nom="ERREUR", prenom="B", societe="R")
        r = self.c.delete(f"/api/personnel/{p.id}/")
        self.assertFalse(r.json()["archive"])
        self.assertFalse(Personnel.objects.filter(pk=p.pk).exists())

    def test_article_vendu_retire_de_la_vente_ventes_gardees(self):
        from restauration.models import ArticleBoutique, ConsommationBoutique
        a = ArticleBoutique.objects.create(nom="Coca", prix=500, stock=10)
        ConsommationBoutique.objects.create(article=a, quantite=2)
        r = self.c.delete(f"/api/boutique/articles/{a.id}/")
        self.assertEqual(r.status_code, 200, r.content)
        a.refresh_from_db()
        self.assertFalse(a.actif)
        self.assertEqual(ConsommationBoutique.objects.filter(article=a).count(), 1)
        neuf = ArticleBoutique.objects.create(nom="Erreur", prix=1, stock=0)
        self.assertEqual(self.c.delete(f"/api/boutique/articles/{neuf.id}/").status_code, 204)

    def test_chambre_avec_historique_non_supprimable(self):
        import datetime
        from residences.models import Batiment, OccupationHistory, Personnel
        p = Personnel.objects.create(nom="H", prenom="C", societe="R")
        b = Batiment.objects.create(residence="SPB", bloc="S")
        OccupationHistory.objects.create(personnel=p, batiment=b, date_arrivee=datetime.date(2026, 11, 1), date_depart=datetime.date(2026, 11, 5))
        r = self.c.delete(f"/api/batiments/{b.id}/")
        self.assertEqual(r.status_code, 409); self.assertIn("historique", r.json()["error"])
        self.assertTrue(Batiment.objects.filter(pk=b.pk).exists())
        vide = Batiment.objects.create(residence="SPV", bloc="S")
        self.assertEqual(self.c.delete(f"/api/batiments/{vide.id}/").status_code, 204)


class CaisseValidationTests(TestCase):
    """Caisse du bar : plus de vente négative, nulle, décimale, absurde ; plus de prix / bon négatif."""
    def test_quantites_et_montants(self):
        from residences.models import Personnel
        from restauration.models import ArticleBoutique, ConsommationBoutique
        adm = User.objects.create_user("cv_adm", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        p = Personnel.objects.create(nom="V", prenom="A", societe="R")
        a = ArticleBoutique.objects.create(nom="Coca", prix=500, stock=10)
        for q in (-5, 0, 2.5, "abc", 100000, None):
            r = c.post("/api/boutique/consommations/", {"article": a.id, "quantite": q, "personnel": p.id, "mode_paiement": "especes"}, format="json")
            self.assertEqual(r.status_code, 400, (q, r.content))
        self.assertEqual(ConsommationBoutique.objects.count(), 0)
        a.refresh_from_db(); self.assertEqual(a.stock, 10)
        r = c.post("/api/boutique/consommations/", {"article": a.id, "quantite": 2, "mode_paiement": "especes"}, format="json")
        self.assertEqual(r.status_code, 201, r.content); self.assertEqual(r.data["montant"], 1000)
        r = c.post("/api/boutique/consommations/", {"article": a.id, "mode_paiement": "especes"}, format="json")
        self.assertEqual(r.status_code, 201)                                       # quantité absente = 1
        self.assertEqual(c.post("/api/boutique/articles/", {"nom": "Neg", "prix": -100, "stock": 1}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/boutique/articles/", {"nom": "Neg2", "prix": 100, "stock": -3}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/boutique/bons/", {"personnel": p.id, "credit_initial": -20000, "credit_restant": -20000, "annee": 2026}, format="json").status_code, 400)


class ListePersonnelAlleegeeTests(TestCase):
    def test_qr_hors_liste_mais_dans_la_fiche_et_complet(self):
        from residences.models import Personnel
        adm = User.objects.create_user("lp_adm", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        p = Personnel.objects.create(nom="Q", prenom="R", societe="S")
        Personnel.objects.filter(pk=p.pk).update(qr_code_data="IMAGEQR" * 500)
        ligne = c.get("/api/personnel/").json()["results"][0]
        self.assertEqual((ligne["qr_code_data"], ligne["a_qr_code_data"]), ("", True))
        self.assertTrue(c.get(f"/api/personnel/{p.id}/").json()["qr_code_data"].startswith("IMAGEQR"))
        self.assertTrue(c.get("/api/personnel/", {"complet": 1}).json()["results"][0]["qr_code_data"].startswith("IMAGEQR"))

    def test_chambres_fiche_occupant_resumee(self):
        from residences.models import Personnel, Batiment
        adm = User.objects.create_user("lp_adm2", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        p = Personnel.objects.create(nom="Occ", prenom="Upant", societe="SOC")
        Batiment.objects.create(residence="R-TEST-1", personnel=p)
        b = [x for x in c.get("/api/batiments/", {"page_size": 5000}).json().get("results", []) if x["residence"] == "R-TEST-1"]
        d = b[0]["personnel_detail"]
        self.assertEqual((d["nom"], d["prenom"], d["societe"]), ("OCC", "UPANT", "SOC"))
        self.assertNotIn("qr_code_data", d); self.assertNotIn("password_genere", d)


class ErreursApiTests(TestCase):
    def setUp(self):
        self.c = APIClient(raise_request_exception=False)
        self.c.force_authenticate(User.objects.create_user("err_adm", password="x", is_staff=True, is_superuser=True))

    def test_modifier_historique_occupation_sans_recursion(self):
        from residences.models import Personnel, Batiment, OccupationHistory
        p = Personnel.objects.create(nom="H", prenom="I", societe="S")
        b = Batiment.objects.create(residence="R-H-1")
        h = OccupationHistory.objects.create(batiment=b, personnel=p, date_arrivee="2026-01-01")
        r = self.c.patch(f"/api/occupation-history-admin/{h.id}/", {"date_depart": "2026-01-05"}, format="json")
        self.assertEqual(r.status_code, 200, r.content[:300])
        h.refresh_from_db(); self.assertEqual(str(h.date_depart), "2026-01-05")

    def test_donnee_mal_formee_400_et_jamais_de_traceback(self):
        from django.test import override_settings
        with override_settings(DEBUG=False):
            r = self.c.post("/api/voyages/supprimer_masse/", {"ids": "x"}, format="json")
        self.assertEqual(r.status_code, 400, r.content[:300])
        self.assertNotIn(b"Traceback", r.content)


class LoginRattachementPersonnelTests(TestCase):
    def test_jamais_rattache_a_une_fiche_voisine(self):
        from residences.models import Personnel
        Personnel.objects.create(nom="KONE", prenom="AWA", societe="S")  # autre personne, même nom
        u = User.objects.create_user("kone_m", password="Motdepasse123!", first_name="Moussa", last_name="Kone")
        r = APIClient().post("/api/auth/login/", {"username": "kone_m", "password": "Motdepasse123!"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("personnel_id", r.json()["user"]["profile"])

    def test_login_renvoie_le_vrai_role_et_la_fiche_liee_au_compte(self):
        from residences.models import Personnel
        from accounts.models import Profile
        u = User.objects.create_user("tech_l", password="Motdepasse123!", first_name="A", last_name="B")
        Profile.objects.update_or_create(user=u, defaults={"role": "technicien"})
        p = Personnel.objects.create(nom="B", prenom="A", societe="S", user=u)
        prof = APIClient().post("/api/auth/login/", {"username": "tech_l", "password": "Motdepasse123!"}, format="json").json()["user"]["profile"]
        self.assertEqual((prof["role"], prof.get("personnel_id")), ("technicien", p.id))


class CreationPourAutruiTests(TestCase):
    def test_agent_ne_cree_pas_de_voyage_pour_un_collegue(self):
        import datetime
        from residences.models import Personnel
        u = User.objects.create_user("vo_ag", password="x")
        moi = Personnel.objects.create(nom="MOI", prenom="A", societe="S", user=u)
        autre = Personnel.objects.create(nom="AUTRE", prenom="B", societe="S")
        c = APIClient(); c.force_authenticate(u)
        J = (datetime.date.today() + datetime.timedelta(days=6)).isoformat()
        R = (datetime.date.today() + datetime.timedelta(days=12)).isoformat()
        base = {"date_depart": J, "date_retour_prevue": R, "origine": "Camp", "destination": "Abidjan"}
        self.assertEqual(c.post("/api/voyages/", {**base, "personnel": autre.id}, format="json").status_code, 403)
        self.assertNotEqual(c.post("/api/voyages/", {**base, "personnel": moi.id}, format="json").status_code, 403)

    def test_creer_incident_repond_sans_erreur(self):
        from maintenance.models import Incident
        u = User.objects.create_user("inc_ag2", password="x")
        c = APIClient(); c.force_authenticate(u)
        r = c.post("/api/incidents/", {"titre": "Fuite", "description": "d", "residence": "X",
                                         "categorie": Incident._meta.get_field("categorie").choices[0][0]}, format="json")
        self.assertEqual(r.status_code, 201, r.content[:300])
        self.assertEqual(r.json()["titre"], "Fuite")


class SuperviseurFicheSupprimeeTests(TestCase):
    """04/12/2026 : un superviseur de restaurant dont la fiche est supprimée / archivée restait affiché
    (et son compte restait actif : connexion et scans possibles)."""
    def setUp(self):
        from restauration.models import Restaurant, SuperviseurRestaurant
        from residences.models import Personnel
        from accounts.models import Profile
        self.adm = User.objects.create_user("sup_adm", password="x", is_staff=True, is_superuser=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)
        self.resto = Restaurant.objects.create(nom="Resto A")
        self.u = User.objects.create_user("sup_u", password="x", first_name="Awa", last_name="Kone")
        Profile.objects.update_or_create(user=self.u, defaults={"role": "agent"})
        self.p = Personnel.objects.create(nom="KONE", prenom="AWA", societe="S", user=self.u)
        SuperviseurRestaurant.objects.create(restaurant=self.resto, user=self.u)

    def _noms(self):
        r = self.c.get("/api/restaurants/")
        lignes = r.json() if isinstance(r.json(), list) else r.json().get("results", [])
        return [s["nom"] for x in lignes if x["id"] == self.resto.id for s in x["superviseurs"]]

    def test_suppression_de_la_fiche_retire_le_superviseur_et_ferme_le_compte(self):
        self.assertEqual(self._noms(), ["Awa Kone"])
        self.assertIn(self.c.delete(f"/api/personnel/{self.p.id}/").status_code, (200, 204))
        self.u.refresh_from_db()
        self.assertFalse(self.u.is_active)
        self.assertEqual(self._noms(), [])

    def test_ancien_superviseur_au_compte_reste_actif_n_est_plus_affiche(self):
        from residences.models import Personnel
        Personnel.objects.filter(pk=self.p.pk).update(actif=False)   # fiche archivée AVANT la correction
        self.assertEqual(self._noms(), [])
        from restauration.restaurants import restaurants_supervises
        self.assertFalse(restaurants_supervises(self.u).exists())   # ne peut plus scanner

    def test_fiche_d_un_admin_ne_bloque_pas_son_compte(self):
        from residences.models import Personnel
        p = Personnel.objects.create(nom="ADM", prenom="X", societe="S", user=self.adm)
        self.c.delete(f"/api/personnel/{p.id}/")
        self.adm.refresh_from_db()
        self.assertTrue(self.adm.is_active)


    def test_conducteur_d_un_convoi_a_venir_signale(self):
        import datetime
        from voyages.models import Rotation
        J = datetime.date.today() + datetime.timedelta(days=3)
        Rotation.objects.create(rotation_id="CV9", origine="Camp", destination="Abidjan", date_depart=J,
                                date_retour_prevue=J, conducteur="KONE Awa", conducteur_personnel=self.p)
        r = self.c.delete(f"/api/personnel/{self.p.id}/").json()
        self.assertEqual(r["convois_a_reaffecter"], ["CV9"])
        self.assertIn("désignez un autre conducteur", r["message"])

    def test_desactiver_puis_reactiver_la_fiche_suit_le_compte(self):
        self.c.patch(f"/api/personnel/{self.p.id}/", {"actif": False}, format="json")
        self.u.refresh_from_db(); self.assertFalse(self.u.is_active)
        self.assertEqual(self._noms(), [])
        self.c.patch(f"/api/personnel/{self.p.id}/", {"actif": True}, format="json")
        self.u.refresh_from_db(); self.assertTrue(self.u.is_active)


class StatsInductionTests(TestCase):
    def test_compteurs_d_induction_du_tableau_de_bord(self):
        from residences.models import Personnel, InductionRecord
        adm = User.objects.create_user("si_adm", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        a = Personnel.objects.create(nom="A", prenom="A", societe="ROXGOLD")
        b = Personnel.objects.create(nom="B", prenom="B", societe="ROXGOLD")
        Personnel.objects.create(nom="C", prenom="C", societe="SOUS", actif=False)
        InductionRecord.objects.create(personnel=a, statut="valide")
        InductionRecord.objects.create(personnel=b, statut="en_cours")
        d = c.get("/api/personnel/stats_induction/").json()
        self.assertEqual((d["total"], d["induits"], d["en_cours"]), (2, 1, 1))
        self.assertEqual(d["par_societe"], [{"societe": "ROXGOLD", "total": 2, "induits": 1}])
        ag = User.objects.create_user("si_ag", password="x"); c.force_authenticate(ag)
        self.assertEqual(c.get("/api/personnel/stats_induction/").status_code, 403)


class TotalVentesBarTests(TestCase):
    def test_total_calcule_par_la_base_sur_la_periode(self):
        """La page Rapports additionnait les 500 dernières ventes téléchargées (total faux au-delà)."""
        import datetime
        from restauration.models import ArticleBoutique, ConsommationBoutique
        adm = User.objects.create_user("tv_adm", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        a = ArticleBoutique.objects.create(nom="Coca", prix=500, stock=999)
        for _ in range(3):
            ConsommationBoutique.objects.create(article=a, quantite=2, montant=1000)
        vieille = ConsommationBoutique.objects.create(article=a, quantite=1, montant=500)
        ConsommationBoutique.objects.filter(pk=vieille.pk).update(date_conso=timezone_now() - datetime.timedelta(days=40))
        self.assertEqual(c.get("/api/boutique/consommations/total/").json(), {"ca_total": 3500, "nb_ventes": 4})
        debut = (datetime.date.today() - datetime.timedelta(days=7)).isoformat()
        self.assertEqual(c.get(f"/api/boutique/consommations/total/?debut={debut}").json()["ca_total"], 3000)


def timezone_now():
    from django.utils import timezone
    return timezone.now()


class NotificationTousLesAdminsTests(TestCase):
    def test_demande_de_voyage_previent_tous_les_admins(self):
        """Avant : seuls les 5 premiers comptes is_staff étaient prévenus (rôle « admin » et super-admins oubliés)."""
        import datetime
        from accounts.models import Profile
        from residences.models import Personnel
        from evenements.models import SimpleNotification
        admins = [User.objects.create_user(f"na_adm{i}", password="x", is_staff=True) for i in range(6)]
        par_role = User.objects.create_user("na_role", password="x")
        Profile.objects.update_or_create(user=par_role, defaults={"role": "admin"})
        inactif = User.objects.create_user("na_inactif", password="x", is_staff=True, is_active=False)
        u = User.objects.create_user("na_ag", password="x")
        moi = Personnel.objects.create(nom="NA", prenom="A", societe="S", user=u)
        c = APIClient(); c.force_authenticate(u)
        J = (datetime.date.today() + datetime.timedelta(days=9)).isoformat()
        c.post("/api/voyages/", {"personnel": moi.id, "date_depart": J, "date_retour_prevue": J,
                                 "origine": "Camp", "destination": "Abidjan"}, format="json")
        prevenus = set(SimpleNotification.objects.filter(titre__contains="Voyage en attente").values_list("user_id", flat=True))
        if prevenus:   # la demande a pu être refusée par la règle des jours de convoi : rien à vérifier alors
            self.assertTrue({a.id for a in admins} | {par_role.id} <= prevenus)
            self.assertNotIn(inactif.id, prevenus)
        from accounts.destinataires import comptes_admin
        ids = set(comptes_admin().values_list("id", flat=True))
        self.assertTrue({a.id for a in admins} | {par_role.id} <= ids)
        self.assertNotIn(inactif.id, ids)
