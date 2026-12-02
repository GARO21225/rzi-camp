"""Changer / réinitialiser le mot de passe déconnecte les autres appareils (jetons émis avant)."""
import time
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient


class SessionsRevocablesTests(TestCase):
    def setUp(self):
        cache.clear()
        self.u = User.objects.create_user("sess", password="ancien123")
        self.c = APIClient()

    def _connexion(self):
        return self.c.post("/api/auth/login/", {"username": "sess", "password": "ancien123"}, format="json").json()

    def _get(self, access):
        return APIClient(HTTP_AUTHORIZATION=f"Bearer {access}").get("/api/notifications/compteur/").status_code

    def test_changement_deconnecte_les_autres_appareils(self):
        telephone = self._connexion()          # appareil 1 (téléphone perdu)
        self.assertEqual(self._get(telephone["access"]), 200)
        time.sleep(1.1)                         # les jetons sont datés à la seconde
        pc = self._connexion()                  # appareil 2 : change le mot de passe
        time.sleep(1.1)
        r = APIClient(HTTP_AUTHORIZATION=f"Bearer {pc['access']}").post("/api/change-password/", {
            "ancien_mot_de_passe": "ancien123", "nouveau_mot_de_passe": "nouveau456", "confirmer_mot_de_passe": "nouveau456"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self._get(telephone["access"]), 401)                          # téléphone déconnecté
        self.assertEqual(self.c.post("/api/auth/refresh/", {"refresh": telephone["refresh"]}, format="json").status_code, 401)
        self.assertEqual(self._get(r.json()["access"]), 200)                            # le PC reste connecté

    def test_reinitialisation_par_admin_deconnecte(self):
        tel = self._connexion()
        time.sleep(1.1)
        adm = User.objects.create_user("sess_adm", password="x", is_staff=True)
        a = APIClient(); a.force_authenticate(adm)
        self.assertEqual(a.post(f"/api/reset-password/{self.u.id}/", {"mot_de_passe": "neuf789"}, format="json").status_code, 200)
        self.assertEqual(self._get(tel["access"]), 401)

    def test_sans_changement_rien_ne_bouge(self):
        tel = self._connexion()
        self.assertEqual(self._get(tel["access"]), 200)
        self.assertEqual(self.c.post("/api/auth/refresh/", {"refresh": tel["refresh"]}, format="json").status_code, 200)
