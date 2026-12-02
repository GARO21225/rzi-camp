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
