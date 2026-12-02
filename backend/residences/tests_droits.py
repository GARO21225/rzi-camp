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
