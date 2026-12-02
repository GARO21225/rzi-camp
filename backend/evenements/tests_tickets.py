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
        self.evt.qr_requis = False; self.evt.save()
        self.assertEqual(self.c.post(self.url, {"alcool": 1}, format="json").status_code, 400)


class QRInviteTests(TestCase):
    """QR nominatif pour une personne SANS fiche dans l'appli (visiteur, chauffeur externe…)."""
    def setUp(self):
        self.adm = User.objects.create_user("inv_adm", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.adm)
        self.evt = Evenement.objects.create(titre="Barbecue", description="d", date_debut=timezone.now() + timedelta(days=2),
                                            qr_requis=True, propose_boisson=True)
        self.gen = f"/api/evenements/{self.evt.id}/generer_qr/"

    def test_qr_invite_cree_scanne_une_fois_sans_doublon(self):
        r = self.c.post(self.gen, {"invite_nom": "  Koné   Ibrahim ", "invite_societe": "Transport X", "preference_boisson": "sucrerie"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.data["personnel_nom"], r.data["invite_societe"]), ("Koné Ibrahim (invité)", "Transport X"))
        self.assertTrue(r.data["qr_image_base64"] and r.data["qr_svg_base64"])
        r2 = self.c.post(self.gen, {"invite_nom": "koné ibrahim", "preference_boisson": "sucrerie"}, format="json")
        self.assertEqual((r2.status_code, r2.data["token"]), (200, r.data["token"]))   # même invité = même QR
        scan = f"/api/evenements/{self.evt.id}/scanner_qr/"
        s = self.c.post(scan, {"token": r.data["token"]}, format="json")
        self.assertEqual((s.data["valid"], s.data["personnel_nom"], s.data["personnel_societe"]), (True, "Koné Ibrahim (invité)", "Transport X"))
        self.assertEqual(self.c.post(scan, {"token": r.data["token"]}, format="json").status_code, 400)
        d = self.c.get(f"/api/evenements/{self.evt.id}/personnes_scannees/").data
        self.assertEqual(d["par_categorie"]["sucrerie"]["personnels"], 1)
        self.assertEqual(d["par_categorie"]["sucrerie"]["tickets"], 0)

    def test_invite_hors_tickets_papier(self):
        self.c.post(f"/api/evenements/{self.evt.id}/tickets-papier/", {"alcool": 2}, format="json")
        self.c.post(self.gen, {"invite_nom": "Visiteur", "preference_boisson": "alcool"}, format="json")
        t = self.c.get(f"/api/evenements/{self.evt.id}/tickets-papier/").data["tickets"]
        self.assertEqual([x["numero"] for x in t], [1, 2])
        r = self.c.post(f"/api/evenements/{self.evt.id}/tickets-papier/", {"alcool": 1}, format="json")
        self.assertEqual(r.data["de"], 3)

    def test_invite_reserve_admin_et_preference_exigee(self):
        agent = User.objects.create_user("inv_ag", password="x")
        Personnel.objects.create(nom="A", prenom="B", societe="R", user=agent)
        c = APIClient(); c.force_authenticate(agent)
        self.assertEqual(c.post(self.gen, {"invite_nom": "Ami", "preference_boisson": "alcool"}, format="json").status_code, 403)
        self.assertEqual(self.c.post(self.gen, {"invite_nom": "Ami"}, format="json").status_code, 400)
