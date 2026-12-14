from datetime import timedelta
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient


class SurveillanceTests(TestCase):
    def setUp(self):
        cache.clear()
        self.admin = User.objects.create_user("adm_surv", password="x", is_staff=True)
        self.agent = User.objects.create_user("ag_surv", password="x")

    def test_rafale_d_erreurs_une_seule_alerte(self):
        from accounts.surveillance import SEUIL_ERREURS, alerter_si_erreurs, compter_erreur
        from evenements.models import SimpleNotification
        for _ in range(SEUIL_ERREURS - 1):
            compter_erreur()
        self.assertFalse(alerter_si_erreurs())
        compter_erreur()
        self.assertTrue(alerter_si_erreurs())
        self.assertFalse(alerter_si_erreurs())   # au plus une par heure
        self.assertEqual(SimpleNotification.objects.filter(titre__startswith="⚠️ Serveur").count(), 1)

    def test_relance_des_dossiers_de_plus_de_24h_une_fois_par_jour(self):
        from accounts.surveillance import relancer_dossiers_en_attente
        from evenements.models import SimpleNotification
        from residences.models import Demande
        d = Demande.objects.create(type_demande="reservation_residence", demandeur=self.agent)
        Demande.objects.filter(pk=d.pk).update(date_creation=timezone.now() - timedelta(hours=30))
        Demande.objects.create(type_demande="reservation_residence", demandeur=self.agent)   # récente : non comptée
        a_10h = timezone.localtime().replace(hour=10)
        with mock.patch("accounts.surveillance.timezone.localtime", return_value=a_10h):
            n = relancer_dossiers_en_attente()
            self.assertEqual(n["demandes"], 1)
            self.assertIsNone(relancer_dossiers_en_attente())   # déjà fait aujourd'hui
        notif = SimpleNotification.objects.get(user=self.admin, titre__startswith="⏳")
        self.assertIn("1 demande", notif.message)


class AvisTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user("adm_avis", password="x", is_staff=True)
        self.agent = User.objects.create_user("ag_avis", password="x")
        self.c = APIClient()

    def test_avis_envoye_par_un_agent_lu_par_l_admin(self):
        from evenements.models import SimpleNotification
        self.c.force_authenticate(self.agent)
        self.assertEqual(self.c.post("/api/avis-pilote/", {"message": ""}, format="json").status_code, 400)
        r = self.c.post("/api/avis-pilote/", {"message": "Le bouton X ne marche pas", "type_avis": "probleme", "page": "/demandes"}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.c.get("/api/avis-pilote/").status_code, 403)
        self.assertTrue(SimpleNotification.objects.filter(user=self.admin, titre__startswith="🗣️").exists())
        self.c.force_authenticate(self.admin)
        r = self.c.get("/api/avis-pilote/")
        self.assertEqual(r.data["non_traites"], 1)
        self.assertEqual(r.data["avis"][0]["page"], "/demandes")
        aid = r.data["avis"][0]["id"]
        self.assertEqual(self.c.post(f"/api/avis-pilote/{aid}/traiter/", {}, format="json").status_code, 200)
        self.assertEqual(self.c.get("/api/avis-pilote/").data["non_traites"], 0)


class CouvertureCheminsTests(TestCase):
    def test_batiment_loin_des_chemins_signale(self):
        from residences.models import Batiment, CheminCirculation
        admin = User.objects.create_user("adm_couv", password="x", is_staff=True)
        CheminCirculation.objects.create(type_chemin="chemin", points=[[8.1100, -6.8230], [8.1100, -6.8210]])
        Batiment.objects.create(residence="A1", bloc="A", latitude=8.1101, longitude=-6.8220)   # ~11 m
        Batiment.objects.create(residence="B9", bloc="B", latitude=8.1110, longitude=-6.8220)   # ~111 m
        c = APIClient(); c.force_authenticate(admin)
        r = c.get("/api/chemins-circulation/couverture/")
        self.assertEqual(r.status_code, 200)
        loin = [b["residence"] for b in r.data["loin"]]
        self.assertIn("B9", loin)
        self.assertNotIn("A1", loin)
        c.force_authenticate(User.objects.create_user("ag_couv", password="x"))
        self.assertEqual(c.get("/api/chemins-circulation/couverture/").status_code, 403)


class PushNatifEtatTests(TestCase):
    def test_etat_firebase_sans_jamais_renvoyer_la_cle(self):
        import json, os
        from evenements.models import AppareilPushNatif
        admin = User.objects.create_user("adm_fcm", password="x", is_staff=True)
        AppareilPushNatif.objects.create(user=admin, token="t1", plateforme="android")
        c = APIClient(); c.force_authenticate(admin)
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("FCM_SERVICE_ACCOUNT_JSON", None)
            r = c.get("/api/push/natif-etat/")
        self.assertEqual((r.data["cle_serveur"], r.data["appareils_android"]), ("absente", 1))
        cle = json.dumps({"project_id": "sitelife-123", "client_email": "x@y", "private_key": "SECRET"})
        with mock.patch.dict(os.environ, {"FCM_SERVICE_ACCOUNT_JSON": cle}):
            r = c.get("/api/push/natif-etat/")
        self.assertEqual((r.data["cle_serveur"], r.data["projet"]), ("ok", "sitelife-123"))
        self.assertNotIn("SECRET", str(r.data))
        c.force_authenticate(User.objects.create_user("ag_fcm", password="x"))
        self.assertEqual(c.get("/api/push/natif-etat/").status_code, 403)


class RapportGlobalLegerTests(TestCase):
    """07/12/2026 : le rapport global ne télécharge plus les listes complètes — totaux calculés par le serveur."""
    def test_totaux_serveur(self):
        from maintenance.models import Incident
        from residences.models import Personnel
        admin = User.objects.create_user("adm_rg", password="x", is_staff=True)
        cat = Incident._meta.get_field("categorie").choices[0][0]
        for st in ("declare", "resolu", "cloture"):
            Incident.objects.create(titre=st, description="x", categorie=cat, residence="A1", auteur=admin, statut=st)
        Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD")
        c = APIClient(); c.force_authenticate(admin)
        r = c.get("/api/incidents/stats-sql/?details=1")
        self.assertEqual(r.data["par_categorie"], {cat: 3})
        self.assertIsNotNone(r.data["delai_moyen_jours"])
        r = c.get("/api/incidents/?ouverts=1&page_size=25")
        lignes = r.data.get("results", r.data)
        self.assertEqual(sorted(x["statut"] for x in lignes), ["declare", "resolu"])   # clôturées exclues
        r = c.get("/api/personnel/stats_induction/?apercu=1")
        self.assertEqual((r.data["total"], r.data["apercu"][0]["nom"], r.data["apercu"][0]["induction"]), (1, "KONE", ""))


class CorpsEnListeTests(TestCase):
    """Balayage du 07/12/2026 : un corps JSON « [] » envoyé à une vue qui attend un objet donnait 500 sur
    40 adresses (SOS, voyages, plaintes…). C'est une erreur du client → 400 avec un message clair."""
    def test_liste_au_lieu_d_objet_400_et_non_500(self):
        u = User.objects.create_user("ag_liste", password="x")
        c = APIClient(); c.force_authenticate(u)
        for url in ("/api/sos/", "/api/notifications/lire/", "/api/push/abonner/"):
            r = c.post(url, [], format="json")
            self.assertEqual(r.status_code, 400, url)
            self.assertIn("objet JSON", r.json()["error"])


class InductionDansListePersonnelTests(TestCase):
    """07/12/2026 : Analytics, Annuaire et Induction QHSE lisent p.inductionrecord — jamais renvoyé → 0 %."""
    def test_resume_induction_dans_la_liste(self):
        from residences.models import InductionRecord, Personnel
        admin = User.objects.create_user("adm_ind", password="x", is_staff=True)
        p = Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD")
        Personnel.objects.create(nom="BAMBA", prenom="ISSA", societe="ROXGOLD")
        InductionRecord.objects.create(personnel=p, statut="valide", quiz_score=90)
        c = APIClient(); c.force_authenticate(admin)
        r = c.get("/api/personnel/?page_size=5000")
        lignes = {x["nom"]: x for x in r.data.get("results", r.data)}
        self.assertEqual((lignes["KONE"]["inductionrecord"]["statut"], lignes["KONE"]["inductionrecord"]["quiz_score"]), ("valide", 90))
        self.assertIsNone(lignes["BAMBA"]["inductionrecord"])


class SecretSetupDbTests(TestCase):
    """Revue du 14/12/2026 : secret comparé à temps constant, sans planter sur un caractère accentué."""
    def test_secret_accentue_refuse_sans_erreur_500(self):
        from unittest import mock
        with mock.patch.dict("os.environ", {"SETUP_DB_SECRET": "s3cr3t-é"}):
            self.assertEqual(self.client.get("/api/setup-db/", {"secret": "café"}).status_code, 403)
            self.assertEqual(self.client.get("/api/backup-complet/", {"secret": "café"}).status_code, 403)
