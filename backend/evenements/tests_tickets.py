"""Tickets papier d'un évènement : nombre par catégorie, impression, scan à usage unique — sans toucher aux QR personnels."""
from datetime import timedelta

from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from evenements.models import Evenement, QREvenement
from residences.models import Personnel


class TicketsPapierTests(TestCase):
    def setUp(self):
        self.adm = User.objects.create_user("tk_adm", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)
        self.evt = Evenement.objects.create(titre="Barbecue", description="d", date_debut=timezone.now() + timedelta(days=2),
                                            qr_requis=True, propose_boisson=True)
        self.url = f"/api/evenements/{self.evt.id}/tickets-papier/"

    def test_creation_par_categorie_et_numerotation_continue(self):
        r = self.c.post(self.url, {"alcool": 3, "sucrerie": 2, "alcool_sucrerie": 1}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.data["crees"], r.data["de"], r.data["a"]), (6, 1, 6))
        self.assertEqual(r.data["par_categorie"]["alcool"]["tickets"], 3)
        r2 = self.c.post(self.url, {"sucrerie": 4}, format="json")
        self.assertEqual((r2.data["de"], r2.data["a"]), (7, 10))
        d = self.c.get(self.url, {"de": 7, "a": 10, "qr": 1}).data
        self.assertEqual([t["numero"] for t in d["tickets"]], [7, 8, 9, 10])
        self.assertTrue(all(t["categorie"] == "sucrerie" and t["qr"] for t in d["tickets"]))
        self.assertNotIn("token", d["tickets"][0])

    def test_scan_usage_unique_et_saisie_du_numero(self):
        self.c.post(self.url, {"alcool": 2}, format="json")
        t = QREvenement.objects.get(evenement=self.evt, numero=1)
        scan = f"/api/evenements/{self.evt.id}/scanner_qr/"
        r = self.c.post(scan, {"token": t.token}, format="json")
        self.assertTrue(r.data["valid"]); self.assertEqual(r.data["personnel_nom"], "Ticket papier n°1")
        self.assertEqual(r.data["preference_boisson"], "🍺 Alcool")
        self.assertEqual(self.c.post(scan, {"token": t.token}, format="json").status_code, 400)
        self.assertTrue(self.c.post(scan, {"token": "n°2"}, format="json").data["valid"])
        self.assertEqual(self.c.post(scan, {"token": "2"}, format="json").status_code, 400)  # déjà utilisé
        self.assertEqual(self.c.get(self.url, {"non_utilises": 1}).data["tickets"], [])
        d = self.c.get(f"/api/evenements/{self.evt.id}/personnes_scannees/").data
        self.assertEqual((d["nb_scannes"], d["par_categorie"]["alcool"]["scannes"]), (2, 2))
        self.assertEqual(self.c.get(f"/api/evenements/{self.evt.id}/export_scannes_csv/").status_code, 200)

    def test_qr_personnel_inchange(self):
        p = Personnel.objects.create(nom="K", prenom="A", societe="R", user=self.adm)
        self.c.post(self.url, {"alcool": 1}, format="json")
        r = self.c.post(f"/api/evenements/{self.evt.id}/generer_qr/", {"preference_boisson": "sucrerie"}, format="json")
        self.assertEqual(r.status_code, 201)
        r = self.c.post(f"/api/evenements/{self.evt.id}/scanner_qr/", {"token": r.data["token"]}, format="json")
        self.assertEqual((r.data["valid"], r.data["personnel_nom"]), (True, "K A"))
        self.assertEqual(QREvenement.objects.get(personnel=p).numero, None)

    def test_refus(self):
        agent = User.objects.create_user("tk_ag", password="x")
        c = APIClient(); c.force_authenticate(agent)
        self.assertEqual(c.post(self.url, {"alcool": 1}, format="json").status_code, 403)
        self.assertEqual(c.get(self.url).status_code, 403)
        self.assertEqual(self.c.post(self.url, {"alcool": 0}, format="json").status_code, 400)
        self.assertEqual(self.c.post(self.url, {"alcool": 99999}, format="json").status_code, 400)
        # Tickets anonymes possibles sur TOUT évènement (personnes non inscrites), même sans « QR requis »
        self.evt.qr_requis = False; self.evt.save()
        self.assertEqual(self.c.post(self.url, {"alcool": 1}, format="json").status_code, 201)


class BoissonsParQrTests(TestCase):
    """10/12/2026 : nombre de boissons par QR / ticket = nombre de scans acceptés."""
    def setUp(self):
        self.adm = User.objects.create_user("bq_adm", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)
        self.evt = Evenement.objects.create(titre="Soirée", date_debut=timezone.now() + timedelta(days=1),
                                            qr_requis=True, propose_boisson=True, boissons_par_qr=3, delai_entre_scans=0)
        self.scan = f"/api/evenements/{self.evt.id}/scanner_qr/"

    def test_qr_personnel_scanne_autant_de_fois_que_de_boissons(self):
        Personnel.objects.create(nom="K", prenom="A", societe="R", user=self.adm)
        tok = self.c.post(f"/api/evenements/{self.evt.id}/generer_qr/", {"preference_boisson": "alcool"}, format="json").data["token"]
        for i in (1, 2, 3):
            r = self.c.post(self.scan, {"token": tok}, format="json")
            self.assertTrue(r.data["valid"]); self.assertEqual((r.data["boissons_servies"], r.data["boissons_restantes"]), (i, 3 - i))
        r = self.c.post(self.scan, {"token": tok}, format="json")
        self.assertEqual(r.status_code, 400); self.assertIn("3/3", r.data["erreur"])
        # Réglage relevé après coup : le QR personnel suit l'événement
        self.c.patch(f"/api/evenements/{self.evt.id}/", {"boissons_par_qr": 4}, format="json")
        self.assertTrue(self.c.post(self.scan, {"token": tok}, format="json").data["valid"])
        d = self.c.get(f"/api/evenements/{self.evt.id}/personnes_scannees/").data
        self.assertEqual((d["nb_scannes"], d["nb_boissons_servies"]), (1, 4))
        self.assertEqual(d["par_categorie"]["alcool"]["boissons_servies"], 4)

    def test_ticket_papier_garde_le_nombre_imprime(self):
        url = f"/api/evenements/{self.evt.id}/tickets-papier/"
        r = self.c.post(url, {"sucrerie": 2, "boissons": 2}, format="json")
        self.assertEqual((r.status_code, r.data["boissons"]), (201, {"sucrerie": 2}))
        self.c.patch(f"/api/evenements/{self.evt.id}/", {"boissons_par_qr": 5}, format="json")
        self.assertTrue(self.c.post(self.scan, {"token": "1"}, format="json").data["valid"])
        self.assertTrue(self.c.post(self.scan, {"token": "1"}, format="json").data["valid"])
        self.assertEqual(self.c.post(self.scan, {"token": "1"}, format="json").status_code, 400)
        t = self.c.get(url).data
        self.assertEqual((t["tickets"][0]["boissons"], t["tickets"][0]["nb_scans"]), (2, 2))
        self.assertEqual(t["par_categorie"]["sucrerie"]["boissons_prevues"], 4)
        # Sans nombre précisé : réglage de l'événement au moment de la création
        self.assertEqual(self.c.post(url, {"alcool": 1}, format="json").data["boissons"], {"alcool": 5})

    def test_bornes(self):
        self.assertEqual(self.c.patch(f"/api/evenements/{self.evt.id}/", {"boissons_par_qr": 0}, format="json").status_code, 400)
        self.assertEqual(self.c.post(f"/api/evenements/{self.evt.id}/tickets-papier/", {"alcool": 1, "boissons": 999}, format="json").status_code, 400)


class BoissonsParCategorieEtStatsTests(TestCase):
    """10/12/2026 : nombre de boissons propre à chaque catégorie + statistiques de distribution."""
    def setUp(self):
        self.adm = User.objects.create_user("bs_adm", password="x", is_staff=True, first_name="Ali", last_name="Bar")
        self.c = APIClient(); self.c.force_authenticate(self.adm)
        self.evt = Evenement.objects.create(titre="Fête", date_debut=timezone.now(), qr_requis=True, propose_boisson=True,
                                            boissons_par_qr=1, boissons_categories={"alcool": 2, "sucrerie": 3}, delai_entre_scans=0)
        self.scan = f"/api/evenements/{self.evt.id}/scanner_qr/"

    def test_nombre_par_categorie_pour_tickets_et_qr(self):
        r = self.c.post(f"/api/evenements/{self.evt.id}/tickets-papier/", {"alcool": 1, "sucrerie": 1, "alcool_sucrerie": 1}, format="json")
        self.assertEqual(r.data["boissons"], {"alcool": 2, "sucrerie": 3, "alcool_sucrerie": 1})
        for n, attendu in ((1, 2), (2, 3), (3, 1)):
            for _ in range(attendu):
                self.assertTrue(self.c.post(self.scan, {"token": str(n)}, format="json").data["valid"])
            self.assertEqual(self.c.post(self.scan, {"token": str(n)}, format="json").status_code, 400)
        # Nombre forcé pour une catégorie à la création des tickets
        r = self.c.post(f"/api/evenements/{self.evt.id}/tickets-papier/", {"alcool": 1, "boissons_categories": {"alcool": 5}}, format="json")
        self.assertEqual(r.data["boissons"], {"alcool": 5})
        Personnel.objects.create(nom="K", prenom="A", societe="R", user=self.adm)
        tok = self.c.post(f"/api/evenements/{self.evt.id}/generer_qr/", {"preference_boisson": "sucrerie"}, format="json").data
        self.assertEqual(tok["boissons_total"], 3)

    def test_reglage_valide(self):
        u = f"/api/evenements/{self.evt.id}/"
        self.assertEqual(self.c.patch(u, {"boissons_categories": {"alcool": 0, "sucrerie": 4}}, format="json").data["boissons_categories"], {"sucrerie": 4})
        self.assertEqual(self.c.patch(u, {"boissons_categories": {"vin": 2}}, format="json").status_code, 400)
        self.assertEqual(self.c.patch(u, {"boissons_categories": {"alcool": 99}}, format="json").status_code, 400)

    def test_statistiques(self):
        self.c.post(f"/api/evenements/{self.evt.id}/tickets-papier/", {"alcool": 2, "sucrerie": 1}, format="json")
        for t in ("1", "1", "2", "3"):
            self.c.post(self.scan, {"token": t}, format="json")
        st = self.c.get(f"/api/evenements/{self.evt.id}/stats-boissons/").data
        self.assertEqual((st["total"]["codes"], st["total"]["boissons_prevues"], st["total"]["boissons_servies"]), (3, 7, 4))
        self.assertEqual((st["total"]["epuises"], st["total"]["jamais_scannes"], st["total"]["taux"]), (1, 0, 57))
        alcool = next(c for c in st["par_categorie"] if c["categorie"] == "alcool")
        self.assertEqual((alcool["boissons_prevues"], alcool["boissons_servies"], alcool["boissons_restantes"]), (4, 3, 1))
        self.assertEqual(sum(h["boissons"] for h in st["par_heure"]), 4)
        self.assertEqual(st["par_agent"], [{"agent": "Ali Bar", "boissons": 4}])
        self.assertEqual(self.c.get(f"/api/evenements/{self.evt.id}/export_scannes_csv/").status_code, 200)
        agent = APIClient(); agent.force_authenticate(User.objects.create_user("bs_ag", password="x"))
        self.assertEqual(agent.get(f"/api/evenements/{self.evt.id}/stats-boissons/").status_code, 403)


class DelaiEntreScansTests(TestCase):
    """10/12/2026 : un même code ne peut pas être rescanné avant le délai (défaut 1 min)."""
    def test_deuxieme_scan_trop_tot_refuse_sans_compter(self):
        from unittest import mock
        adm = User.objects.create_user("dl_adm", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        evt = Evenement.objects.create(titre="Fête", date_debut=timezone.now(), boissons_par_qr=3)
        self.assertEqual(evt.delai_entre_scans, 60)
        c.post(f"/api/evenements/{evt.id}/tickets-papier/", {"alcool": 1}, format="json")
        scan = f"/api/evenements/{evt.id}/scanner_qr/"
        t0 = timezone.now()
        with mock.patch("django.utils.timezone.now", return_value=t0):
            self.assertTrue(c.post(scan, {"token": "1"}, format="json").data["valid"])
        with mock.patch("django.utils.timezone.now", return_value=t0 + timedelta(seconds=20)):
            r = c.post(scan, {"token": "1"}, format="json")
            self.assertEqual((r.status_code, r.data["trop_tot"], r.data["attente_s"]), (400, True, 41))
            self.assertIn("41 s", r.data["erreur"])
        self.assertEqual(QREvenement.objects.get(evenement=evt, numero=1).nb_scans, 1)   # pas compté
        with mock.patch("django.utils.timezone.now", return_value=t0 + timedelta(seconds=61)):
            r = c.post(scan, {"token": "1"}, format="json")
            self.assertTrue(r.data["valid"]); self.assertEqual(r.data["boissons_servies"], 2)
        # Réglage : 2 min, ou aucun délai
        self.assertEqual(c.patch(f"/api/evenements/{evt.id}/", {"delai_entre_scans": 120}, format="json").status_code, 200)
        self.assertEqual(c.patch(f"/api/evenements/{evt.id}/", {"delai_entre_scans": -5}, format="json").status_code, 400)


class TombolaTests(TestCase):
    """10/12/2026 : tirage au sort parmi les présents (scannés) ou tous les codes."""
    def setUp(self):
        self.adm = User.objects.create_user("tb_adm", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)
        self.evt = Evenement.objects.create(titre="Fête", date_debut=timezone.now(), delai_entre_scans=0)
        self.c.post(f"/api/evenements/{self.evt.id}/tickets-papier/", {"alcool": 3}, format="json")
        self.url = f"/api/evenements/{self.evt.id}/tombola/"

    def test_presents_seulement_et_pas_deux_fois_le_meme(self):
        self.assertEqual(self.c.post(self.url, {"lot": "TV"}, format="json").status_code, 400)   # personne scanné
        for n in ("1", "2"):
            self.c.post(f"/api/evenements/{self.evt.id}/scanner_qr/", {"token": n}, format="json")
        self.assertEqual(self.c.get(self.url).data["participants"], 2)
        r1 = self.c.post(self.url, {"lot": "TV"}, format="json")
        self.assertEqual((r1.status_code, r1.data["lot"], r1.data["nb_participants"]), (201, "TV", 2))
        self.assertIn(r1.data["gagnant"], ("Ticket papier n°1", "Ticket papier n°2"))
        r2 = self.c.post(self.url, {"lot": "Radio"}, format="json")
        self.assertNotEqual(r1.data["gagnant"], r2.data["gagnant"])
        self.assertEqual(self.c.post(self.url, {"lot": "Montre"}, format="json").status_code, 400)  # plus personne
        # Gagnant absent : annulé, il redevient éligible
        self.assertEqual(self.c.post(f"{self.url}{r1.data['id']}/annuler/").status_code, 200)
        d = self.c.get(self.url).data
        self.assertEqual(d["participants"], 1)
        self.assertTrue(next(t for t in d["tirages"] if t["id"] == r1.data["id"])["annule"])
        # « Tous » : les 3 tickets, scannés ou non
        self.assertEqual(self.c.get(self.url, {"source": "tous", "exclure_gagnants": "0"}).data["participants"], 3)

    def test_reserve_aux_admins(self):
        ag = APIClient(); ag.force_authenticate(User.objects.create_user("tb_ag", password="x"))
        self.assertEqual(ag.post(self.url, {"lot": "TV"}, format="json").status_code, 403)
        self.assertEqual(ag.get(self.url).status_code, 403)


class StatsBoissonsCoherenceTests(TestCase):
    """Revue du 14/12/2026 : stats = boissons RÉELLEMENT servies, et liste des événements sans requête par ligne."""
    def setUp(self):
        self.adm = User.objects.create_user("sc_adm", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)
        self.evt = Evenement.objects.create(titre="Fête", date_debut=timezone.now() + timedelta(days=1),
                                            qr_requis=True, boissons_par_qr=3, delai_entre_scans=0)
        Personnel.objects.create(nom="K", prenom="A", societe="R", user=self.adm)
        tok = self.c.post(f"/api/evenements/{self.evt.id}/generer_qr/", {}, format="json").data["token"]
        for _ in range(3):
            self.c.post(f"/api/evenements/{self.evt.id}/scanner_qr/", {"token": tok}, format="json")

    def test_reglage_baisse_apres_coup_ne_fait_pas_disparaitre_des_boissons(self):
        self.c.patch(f"/api/evenements/{self.evt.id}/", {"boissons_par_qr": 1}, format="json")
        st = self.c.get(f"/api/evenements/{self.evt.id}/stats-boissons/").data["total"]
        self.assertEqual((st["boissons_servies"], st["boissons_restantes"], st["taux"]), (3, 0, 100))
        self.assertEqual(sum(h["boissons"] for h in self.c.get(f"/api/evenements/{self.evt.id}/stats-boissons/").data["par_heure"]), 3)

    def test_liste_des_evenements_boissons_servies_sans_n_plus_1(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        Evenement.objects.create(titre="Autre", date_debut=timezone.now() + timedelta(days=2))
        d = self.c.get("/api/evenements/").data
        lignes = d.get("results", d)
        self.assertEqual(next(e for e in lignes if e["id"] == self.evt.id)["nb_boissons_servies"], 3)
        with CaptureQueriesContext(connection) as q1:
            self.c.get("/api/evenements/")
        for i in range(5):
            Evenement.objects.create(titre=f"E{i}", date_debut=timezone.now() + timedelta(days=3))
        with CaptureQueriesContext(connection) as q2:
            self.c.get("/api/evenements/")
        self.assertLessEqual(len(q2) - len(q1), 5 * 2)   # au plus les 2 compteurs QR existants par ligne, plus de Sum boissons


class SuppressionEvenementTests(TestCase):
    def test_supprimer_un_evenement_efface_ses_notifications_cloche(self):
        from evenements.models import SimpleNotification
        adm = User.objects.create_user("sup_adm", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        p = Personnel.objects.create(nom="R", prenom="E", societe="S", user=User.objects.create_user("sup_res", password="x"))
        evt = Evenement.objects.create(titre="Fête", description="d", date_debut=timezone.now() + timedelta(days=1))
        evt.notifier_residents()
        ancienne = SimpleNotification.objects.create(user=adm, titre="📅 Fête", message="avant le rattachement")
        autre = SimpleNotification.objects.create(user=adm, titre="🔧 Maintenance", message="à garder")
        self.assertTrue(SimpleNotification.objects.filter(evenement=evt).exists())
        self.assertEqual(c.delete(f"/api/evenements/{evt.id}/").status_code, 204)
        self.assertFalse(SimpleNotification.objects.filter(titre="📅 Fête").exists())
        self.assertTrue(SimpleNotification.objects.filter(pk=autre.pk).exists())
        self.assertFalse(SimpleNotification.objects.filter(pk=ancienne.pk).exists())

    def test_suppression_groupe_et_alerte_toujours_possible(self):
        from evenements.models import AlerteCampus, GroupeDiffusion
        adm = User.objects.create_user("sup_adm2", password="x", is_staff=True)
        c = APIClient(); c.force_authenticate(adm)
        g = GroupeDiffusion.objects.create(nom="G")
        a = AlerteCampus.objects.create(message="m")
        self.assertEqual(c.delete(f"/api/groupes-diffusion/{g.id}/").status_code, 204)
        self.assertEqual(c.delete(f"/api/alertes/{a.id}/").status_code, 204)


class MigrationNettoyageNotifsTests(TestCase):
    def test_orphelines_effacees_et_existantes_rattachees(self):
        import importlib
        from django.apps import apps as django_apps
        from evenements.models import SimpleNotification
        mig = importlib.import_module("evenements.migrations.0015_nettoyer_notifications_evenements_supprimes")
        evt = Evenement.objects.create(titre="Fête", description="d", date_debut=timezone.now() + timedelta(days=1))
        u = User.objects.create_user("mig_u", password="x")
        garde = SimpleNotification.objects.create(user=u, titre="📅 Fête", type_notif="info")
        orpheline = SimpleNotification.objects.create(user=u, titre="📅 Événement supprimé", type_notif="info")
        convoi = SimpleNotification.objects.create(user=u, titre="📅 Convoi R1 replanifié", type_notif="voyage")
        autre = SimpleNotification.objects.create(user=u, titre="🔧 Maintenance", type_notif="info")
        mig.nettoyer(django_apps, None)
        garde.refresh_from_db()
        self.assertEqual(garde.evenement_id, evt.id)
        self.assertFalse(SimpleNotification.objects.filter(pk=orpheline.pk).exists())
        self.assertTrue(SimpleNotification.objects.filter(pk__in=[convoi.pk, autre.pk]).count() == 2)
