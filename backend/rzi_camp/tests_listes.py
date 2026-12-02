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
