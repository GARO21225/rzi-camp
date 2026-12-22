"""Personnes désignées pour scanner un événement (22/12/2026)."""
from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from evenements.models import Evenement, QREvenement, SimpleNotification
from residences.models import Personnel


class ScanneursTests(TestCase):
    def setUp(self):
        self.c = APIClient()
        self.admin = User.objects.create_user("adm_scan", password="x", is_staff=True)
        self.a, self.b = (User.objects.create_user(n, password="x") for n in ("scan_a", "scan_b"))
        Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD", numero="S1", telephone="1", user=self.a)
        self.e1, self.e2 = (Evenement.objects.create(titre=t, date_debut=timezone.now(), statut="en_cours", delai_entre_scans=0, boissons_par_qr=5) for t in ("Barbecue", "Match"))
        for e in (self.e1, self.e2):
            QREvenement.objects.create(evenement=e, numero=1, token=f"t{e.id}")

    def scanner(self, u, e):
        self.c.force_authenticate(u)
        return self.c.post(f"/api/evenements/{e.id}/scanner_qr/", {"token": f"t{e.id}"}, format="json")

    def affecter(self, ids, u=None):
        self.c.force_authenticate(u or self.admin)
        return self.c.post(f"/api/evenements/{self.e1.id}/scanneurs/", {"user_ids": ids}, format="json")

    def test_scan_seulement_pour_l_evenement_designe(self):
        self.assertEqual(self.scanner(self.a, self.e1).status_code, 403)
        r = self.affecter([self.a.id])
        self.assertEqual((r.status_code, r.data["prevenus"], r.data["scanneurs"][0]["nom"]), (200, 1, "KONE AWA"))
        self.assertEqual(self.scanner(self.a, self.e1).status_code, 200)
        self.assertEqual(self.scanner(self.a, self.e2).status_code, 403)
        self.assertEqual(self.scanner(self.b, self.e1).status_code, 403)
        self.assertEqual(self.scanner(self.admin, self.e2).status_code, 200)
        self.assertEqual(QREvenement.objects.get(evenement=self.e1).valide_par, self.a)

    def test_un_scanneur_n_a_aucun_autre_droit(self):
        self.affecter([self.a.id])
        self.c.force_authenticate(self.a)
        for url in ("scanneurs", "personnes_scannees", "rapport", "stats-boissons", "tickets-papier", "tombola"):
            self.assertEqual(self.c.get(f"/api/evenements/{self.e1.id}/{url}/").status_code, 403, url)
        self.assertEqual(self.c.patch(f"/api/evenements/{self.e1.id}/", {"titre": "x"}, format="json").status_code, 403)
        self.assertEqual(self.affecter([self.b.id], self.a).status_code, 403)

    def test_peut_scanner_dans_la_liste(self):
        self.affecter([self.a.id])
        def vu(u):
            self.c.force_authenticate(u)
            d = self.c.get("/api/evenements/").data
            return {e["id"]: e["peut_scanner"] for e in (d["results"] if isinstance(d, dict) else d)}
        self.assertEqual(vu(self.a), {self.e1.id: True, self.e2.id: False})
        self.assertEqual(vu(self.b), {self.e1.id: False, self.e2.id: False})

    def test_retrait_et_notifications(self):
        n = lambda u: SimpleNotification.objects.filter(user=u, titre__startswith="📷").count()
        self.affecter([self.a.id]); self.affecter([self.a.id, self.b.id])
        self.assertEqual((n(self.a), n(self.b)), (1, 1))   # jamais prévenu deux fois
        self.affecter([self.b.id])
        self.assertEqual((n(self.a), self.scanner(self.a, self.e1).status_code), (0, 403))

    def test_candidats_et_donnees_invalides(self):
        parti = User.objects.create_user("parti", password="x")
        Personnel.objects.create(nom="PARTI", prenom="X", societe="A", numero="S2", telephone="2", user=parti, actif=False)
        self.c.force_authenticate(self.admin)
        ids = [c["id"] for c in self.c.get(f"/api/evenements/{self.e1.id}/scanneurs/").data["candidats"]]
        self.assertIn(self.a.id, ids); self.assertIn(self.b.id, ids)
        self.assertNotIn(parti.id, ids); self.assertNotIn(self.admin.id, ids)
        for mauvais in ("3", None, ["x"]):
            self.assertEqual(self.affecter(mauvais).status_code, 400)

    def test_la_notification_ouvre_les_evenements(self):
        from evenements.signals import page_notification
        self.assertEqual(page_notification("📷 Vous scannez : Départ du convoi"), "/evenements")
