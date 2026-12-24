"""Droits trouvés trop ouverts lors de la relecture du 02/12/2026."""
from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import Profile


class DroitsTests(TestCase):
    def setUp(self):
        self.agent = User.objects.create_user("droits_agent", password="x")
        self.resto = User.objects.create_user("droits_resto", password="x")
        Profile.objects.update_or_create(user=self.resto, defaults={"role": "restauration"})
        self.resto = User.objects.get(pk=self.resto.pk)   # profil relu (rôle restauration)
        self.admin = User.objects.create_user("droits_admin", password="x", is_staff=True)
        self.c = APIClient()

    def _get(self, u, url):
        self.c.force_authenticate(u)
        return self.c.get(url).status_code

    def test_exports_csv_reserves_aux_admins(self):
        for url in ("/api/personnel/export_csv/", "/api/batiments/export_csv/"):
            self.assertEqual(self._get(self.agent, url), 403, url)
            self.assertEqual(self._get(self.admin, url), 200, url)

    def test_un_agent_ne_recoit_pas_le_qr_ni_l_identifiant_des_autres(self):
        from residences.models import Personnel
        moi = Personnel.objects.create(nom="Moi", prenom="A", societe="R", user=self.agent)
        autre = Personnel.objects.create(nom="Autre", prenom="B", societe="R", user=self.resto, login_genere="autre.b")
        for p in (moi, autre):
            p.generer_qr()
        bar = User.objects.create_user("droits_bar", password="x")
        Profile.objects.update_or_create(user=bar, defaults={"role": "boutique"})
        bar, qr = User.objects.get(pk=bar.pk), Personnel.objects.get(pk=autre.pk).qr_code_string
        self.assertTrue(qr)

        def fiche(u, p, url="/api/personnel/%s/"):
            self.c.force_authenticate(u)
            return self.c.get(url % p.pk).data
        x = fiche(self.agent, autre)
        self.assertEqual((x["nom"], x["qr_code_string"], x["qr_code_data"], x["login_genere"]), ("AUTRE", "", "", ""))
        self.assertTrue(fiche(self.agent, moi)["qr_code_string"])                     # le sien, oui
        self.assertEqual(fiche(self.admin, autre)["qr_code_string"], qr)
        self.assertEqual(fiche(bar, autre)["qr_code_string"], qr)                     # la caisse du bar scanne les QR
        self.c.force_authenticate(self.agent)
        for url in ("/api/personnel/", "/api/personnel/?complet=1"):
            r = self.c.get(url).data
            l = {p["id"]: p for p in (r["results"] if isinstance(r, dict) else r)}
            self.assertFalse(l[autre.pk]["qr_code_string"] or l[autre.pk]["qr_code_data"] or l[autre.pk]["login_genere"])
        self.assertTrue(self.c.get("/api/personnel/mon_profil/").data["qr_code_string"])
        self.assertEqual(self.c.post(f"/api/personnel/{autre.pk}/regenerer_qr/").status_code, 403)
        self.assertEqual(self.c.get("/api/personnel/scans_historique/").status_code, 403)
        self.assertEqual(self._get(self.resto, "/api/personnel/scans_historique/"), 200)

    def test_deplacements_des_autres_invisibles(self):
        import datetime
        from residences.models import Personnel
        from voyages.models import EtapeVoyage, Voyage
        j = datetime.date.today()
        moi, autre = (Personnel.objects.create(nom=n, prenom="P", societe="R", user=u, est_expatrie=n == "AUTRE") for n, u in (("MOI", self.agent), ("AUTRE", None)))
        for p in (moi, autre):
            v = Voyage.objects.create(personnel=p, destination="Abidjan", date_depart=j, date_retour_prevue=j)
            EtapeVoyage.objects.create(voyage=v, ordre=1, origine="A", destination="B", date_etape=j)
        from guesthouse.models import AppartementGH, BatimentGH, NiveauGH, OccupationGH
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=BatimentGH.objects.create(code="G", nom="G"), numero=0), code="G1")
        OccupationGH.objects.create(appartement=a, personnel=autre, date_arrivee=j)      # AUTRE passe par la Guest House
        gh = User.objects.create_user("droits_gh", password="x"); Profile.objects.update_or_create(user=gh, defaults={"role": "admin_guesthouse"})
        manager = User.objects.create_user("droits_mgr", password="x"); Profile.objects.update_or_create(user=manager, defaults={"role": "manager"})
        for u, noms in ((self.agent, {"MOI"}), (gh, {"AUTRE"}), (manager, {"MOI", "AUTRE"}), (self.admin, {"MOI", "AUTRE"})):
            self.c.force_authenticate(User.objects.get(pk=u.pk))
            d = self.c.get("/api/voyages/vue_ensemble/").data
            self.assertEqual({v["personnel"].split()[0] for v in d["voyages"]}, noms, u.username)
            self.assertEqual({v["personnel__nom"] for v in d["top_voyageurs"]}, noms)
            csv = self.c.get("/api/voyages/export_csv/").content.decode()
            self.assertEqual({n for n in ("MOI", "AUTRE") if n in csv}, noms)
            self.assertEqual(self.c.get("/api/etapes-voyage/").data["count"], len(noms))

    def test_une_entree_d_audit_reste_aux_admins(self):
        from restauration.models import AuditLog
        a = AuditLog.objects.create(module="connexion", action="login_echec", detail="x")
        self.assertEqual(self._get(self.agent, f"/api/audit/{a.pk}/"), 403)
        self.assertEqual(self._get(self.admin, f"/api/audit/{a.pk}/"), 200)

    def test_menu_modifiable_seulement_par_resto_ou_admin(self):
        from restauration.models import MenuJour
        from django.utils import timezone
        champs = {f.name for f in MenuJour._meta.get_fields()}
        data = {"date_service": timezone.localdate().isoformat()}
        if "repas" in champs:
            data["repas"] = MenuJour._meta.get_field("repas").choices[0][0] if MenuJour._meta.get_field("repas").choices else "dejeuner"
        for nom in ("plat", "nom", "titre", "libelle"):
            if nom in champs:
                data[nom] = "Riz sauce"
        self.c.force_authenticate(self.agent)
        self.assertEqual(self.c.post("/api/menu/", data, format="json").status_code, 403)
        self.assertEqual(self.c.get("/api/menu/").status_code, 200)
        self.c.force_authenticate(self.resto)
        self.assertNotEqual(self.c.post("/api/menu/", data, format="json").status_code, 403)

    def test_quiz_lecture_seule_pour_les_agents(self):
        self.c.force_authenticate(self.agent)
        self.assertEqual(self.c.post("/api/induction/quiz-questions/", {"texte": "x"}, format="json").status_code, 403)


class ResidentPrincipalParcoursTests(TestCase):
    """Changement de chambre / fin de résidence principale : n'avaient aucun test."""
    def setUp(self):
        from residences.models import Batiment, Personnel, ResidentPrincipal
        from django.utils import timezone
        self.admin = User.objects.create_user("rp_admin", password="x", is_staff=True)
        self.agent = User.objects.create_user("rp_agent", password="x")
        self.pers = Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD", user=self.agent)
        self.a1 = Batiment.objects.create(residence="A1", bloc="A", statut="Occupé", personnel=self.pers)
        self.a2 = Batiment.objects.create(residence="A2", bloc="A", statut="Libre")
        self.maint = Batiment.objects.create(residence="A3", bloc="A", statut="Maintenance")
        self.rp = ResidentPrincipal.objects.create(personnel=self.pers, batiment=self.a1, date_debut=timezone.localdate())
        self.c = APIClient()

    def test_changer_chambre_garde_l_historique(self):
        from residences.models import ResidentPrincipal
        self.c.force_authenticate(self.agent)
        self.assertEqual(self.c.post(f"/api/residents-principaux/{self.rp.id}/changer_chambre/", {"batiment": self.a2.id}, format="json").status_code, 403)
        self.c.force_authenticate(self.admin)
        self.assertEqual(self.c.post(f"/api/residents-principaux/{self.rp.id}/changer_chambre/", {"batiment": self.maint.id}, format="json").status_code, 400)
        r = self.c.post(f"/api/residents-principaux/{self.rp.id}/changer_chambre/", {"batiment": self.a2.id}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.rp.refresh_from_db()
        self.assertIsNotNone(self.rp.date_fin)                    # l'ancienne est close, jamais supprimée
        actif = ResidentPrincipal.objects.get(personnel=self.pers, date_fin__isnull=True)
        self.assertEqual(actif.batiment_id, self.a2.id)
        self.assertEqual(self.c.post(f"/api/residents-principaux/{self.rp.id}/changer_chambre/", {"batiment": self.a2.id}, format="json").status_code, 400)

    def test_mettre_fin(self):
        from evenements.models import SimpleNotification
        self.c.force_authenticate(self.admin)
        r = self.c.post(f"/api/residents-principaux/{self.rp.id}/mettre_fin/", {"motif": "Fin de contrat"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.rp.refresh_from_db()
        self.assertEqual(self.rp.motif_fin, "Fin de contrat")
        self.assertTrue(SimpleNotification.objects.filter(user=self.agent, titre__contains="terminée").exists())
        self.assertEqual(self.c.post(f"/api/residents-principaux/{self.rp.id}/mettre_fin/").status_code, 400)


class HistoriqueAdminTests(TestCase):
    def test_historique_admin_ferme_aux_non_admins(self):
        from django.utils import timezone
        from residences.models import Batiment, OccupationHistory, Personnel
        ag = User.objects.create_user("hist_ag", password="x")
        adm = User.objects.create_user("hist_adm", password="x", is_staff=True)
        p = Personnel.objects.create(nom="P", prenom="Q", societe="R")
        b = Batiment.objects.create(residence="H1", bloc="H")
        h = OccupationHistory.objects.create(personnel=p, batiment=b, date_arrivee=timezone.localdate())
        c = APIClient(); c.force_authenticate(ag)
        self.assertEqual(c.get("/api/occupation-history-admin/").status_code, 403)
        self.assertEqual(c.get(f"/api/occupation-history-admin/{h.id}/").status_code, 403)
        self.assertEqual(c.post("/api/occupation-history-admin/", {"batiment": b.id, "personnel": p.id, "date_arrivee": "2026-01-01"}, format="json").status_code, 403)
        c.force_authenticate(adm)
        self.assertEqual(c.get(f"/api/occupation-history-admin/{h.id}/").status_code, 200)

    def test_mon_profil_jamais_celui_d_un_homonyme(self):
        from residences.models import Personnel
        Personnel.objects.create(nom="KONE", prenom="Awa", societe="R", telephone="0700000001")
        u = User.objects.create_user("kone_sans_fiche", password="x", last_name="KONE", first_name="Awa")
        c = APIClient(); c.force_authenticate(u)
        self.assertEqual(c.get("/api/personnel/mon_profil/").status_code, 404)


class InductionApiReserveeTests(TestCase):
    """/api/induction/ (non utilisée par l'appli) : employés, documents, badges… étaient modifiables
    par TOUT compte connecté. Réservés aux admins d'induction depuis le 03/12/2026."""
    def test_agent_refuse_admin_accepte(self):
        from django.contrib.auth.models import User
        from rest_framework.test import APIClient
        agent = User.objects.create_user("ind_ag", password="x")
        c = APIClient(); c.force_authenticate(agent)
        for url in ("/api/induction/employees/", "/api/induction/badges/", "/api/induction/employee-documents/",
                    "/api/induction/employee-trainings/", "/api/induction/quiz-attempts/", "/api/induction/workflows/"):
            self.assertEqual(c.get(url).status_code, 403, url)
            self.assertIn(c.post(url, {}, format="json").status_code, (403, 405), url)
        adm = User.objects.create_user("ind_adm", password="x", is_staff=True)
        c.force_authenticate(adm)
        self.assertEqual(c.get("/api/induction/employees/").status_code, 200)


class InductionAutoValidationTests(TestCase):
    """Un agent ne peut ni créer un dossier « valide » pour quelqu'un, ni valider le sien (PATCH statut)."""
    def test_agent_ne_peut_pas_se_valider(self):
        from django.contrib.auth.models import User
        from rest_framework.test import APIClient
        from residences.models import InductionRecord, Personnel
        u = User.objects.create_user("auto_v", password="x")
        p = Personnel.objects.create(nom="E", prenom="S", societe="R", user=u)
        autre = Personnel.objects.create(nom="AUTRE", prenom="X", societe="R")
        c = APIClient(); c.force_authenticate(u)
        self.assertEqual(c.post("/api/induction-records/", {"personnel": autre.id, "statut": "valide"}, format="json").status_code, 403)
        rec = InductionRecord.objects.create(personnel=p)
        self.assertEqual(c.patch(f"/api/induction-records/{rec.id}/", {"statut": "valide"}, format="json").status_code, 403)
        rec.refresh_from_db(); self.assertNotEqual(rec.statut, "valide")
        hse = User.objects.create_user("hse_v", password="x")
        from accounts.models import Profile
        Profile.objects.update_or_create(user=hse, defaults={"role": "hse"})
        c.force_authenticate(User.objects.get(pk=hse.pk))   # profil rechargé (rôle HSE)
        self.assertEqual(c.patch(f"/api/induction-records/{rec.id}/", {"motif_refus": ""}, format="json").status_code, 200)


class AccesTemporairesTests(TestCase):
    """« Accès 72 h » des sous-traitants créés en masse : la durée n'était enregistrée nulle part."""
    def test_comptes_desactives_a_l_echeance(self):
        import datetime
        from django.contrib.auth.models import User
        from django.utils import timezone
        from rest_framework.test import APIClient
        from residences.acces_temporaires import desactiver_acces_expires
        from residences.models import Personnel
        adm = User.objects.create_user("acc_adm", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        r = c.post("/api/declarer-soustraitants/", {"societe": "SOGEA", "nombre": 2, "duree_h": 72}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        fiches = Personnel.objects.filter(societe="SOGEA")
        self.assertEqual(fiches.count(), 2)
        self.assertTrue(all(f.acces_expire_le for f in fiches))
        self.assertEqual(desactiver_acces_expires(), 0)                       # pas encore expiré
        self.assertEqual(desactiver_acces_expires(timezone.now() + datetime.timedelta(hours=73)), 2)
        self.assertFalse(Personnel.objects.filter(societe="SOGEA", actif=True).exists())
        self.assertFalse(User.objects.filter(personnel__societe="SOGEA", is_active=True).exists())
        self.assertTrue(User.objects.get(pk=adm.pk).is_active)
        self.assertEqual(c.post("/api/demandes/desactiver_expires/", {}, format="json").status_code, 200)   # ne plante plus


class ChoixChambreDemandeTests(TestCase):
    """05/12/2026 : le demandeur ne choisit pas sa chambre (l'admin l'attribue)."""

    def test_agent_ne_peut_pas_choisir_sa_chambre(self):
        from django.contrib.auth.models import User
        from rest_framework.test import APIClient
        from residences.models import Demande
        u = User.objects.create_user("demandeur_ch", password="x")
        c = APIClient(); c.force_authenticate(u)
        r = c.post("/api/demandes/", {"type_demande": "reservation_residence",
                                      "residence_souhaitee": "A-12"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(Demande.objects.get(pk=r.data["id"]).residence_souhaitee, "")


class BadgesQrEnMasseTests(TestCase):
    """07/12/2026 : « Badges QR en masse » pour Roxgold, sous-traitants ET visiteurs, selon les départements /
    entreprises de Paramétrage."""
    def setUp(self):
        from residences.models import Departement, Entreprise
        self.admin = User.objects.create_user("adm_masse", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.admin)
        mining, _ = Departement.objects.get_or_create(nom="Mining")
        mota, _ = Entreprise.objects.update_or_create(nom="MOTA ENGIL", defaults={"departement": mining, "entreprise_mere": None})
        Entreprise.objects.update_or_create(nom="NEEMBA", defaults={"entreprise_mere": mota, "departement": None})

    def creer(self, **d):
        return self.c.post("/api/declarer-soustraitants/", {"nombre": 2, "duree_h": 72, **d}, format="json")

    def test_sous_traitant_herite_du_departement_de_l_entreprise_mere(self):
        from residences.models import Personnel
        r = self.creer(type_personnel="sous_traitant", societe="neemba")
        self.assertEqual(r.status_code, 200, r.data)
        p = Personnel.objects.get(pk=r.data["agents"][0]["id"])
        self.assertEqual((p.type_personnel, p.societe, p.departement, p.prenom), ("sous_traitant", "NEEMBA", "Mining", "ST-01"))
        self.assertIsNotNone(p.acces_expire_le)

    def test_roxgold_exige_un_departement_et_peut_etre_sans_limite(self):
        from residences.models import Personnel
        self.assertEqual(self.creer(type_personnel="roxgold").status_code, 400)
        r = self.creer(type_personnel="roxgold", departement="Mining", duree_h=0)
        self.assertEqual(r.status_code, 200, r.data)
        p = Personnel.objects.get(pk=r.data["agents"][1]["id"])
        self.assertEqual((p.societe, p.departement, p.type_personnel, p.prenom), ("ROXGOLD", "Mining", "roxgold", "RX-02"))
        self.assertIsNone(p.acces_expire_le)

    def test_visiteur_rattache_au_departement_qui_l_accueille(self):
        from residences.models import Personnel
        self.assertEqual(self.creer(type_personnel="visiteur", societe="Ministère des Mines").status_code, 400)
        r = self.creer(type_personnel="visiteur", societe="Ministère des Mines", departement="Mining")
        self.assertEqual(r.status_code, 200, r.data)
        p = Personnel.objects.get(pk=r.data["agents"][0]["id"])
        self.assertEqual((p.type_personnel, p.departement, p.a_droit_mobilite), ("visiteur", "Mining", False))

    def test_reserve_aux_admins(self):
        self.c.force_authenticate(User.objects.create_user("ag_masse", password="x"))
        self.assertEqual(self.creer(type_personnel="visiteur", societe="X", departement="Mining").status_code, 403)

    def test_fiches_marquees_codes_en_masse_et_filtrables(self):
        """08/12/2026 : filtre « Codes en masse » de Personnel (impression groupée des badges)."""
        from residences.models import Personnel
        r = self.creer(type_personnel="sous_traitant", societe="neemba")
        ids = {a["id"] for a in r.data["agents"]}
        self.assertTrue(all(Personnel.objects.get(pk=i).cree_en_masse for i in ids))
        autre = Personnel.objects.create(nom="Kone", prenom="Ali", societe="ROXGOLD", type_personnel="roxgold")
        liste = self.c.get("/api/personnel/?cree_en_masse=1&page_size=1000").data
        liste = liste.get("results", liste)
        self.assertEqual({p["id"] for p in liste}, ids)
        self.assertTrue(all(p["cree_en_masse"] for p in liste))
        autres = self.c.get("/api/personnel/?cree_en_masse=0&page_size=1000").data
        self.assertIn(autre.id, {p["id"] for p in autres.get("results", autres)})
