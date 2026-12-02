from datetime import date, timedelta
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from accounts import ressources_serveur as rs
from accounts.models import MesureServeur

GO = 1024 ** 3


class RessourcesServeurTests(TestCase):
    def setUp(self):
        cache.clear()
        self.admin = User.objects.create_user("adm_res", password="x", is_staff=True)
        self.agent = User.objects.create_user("agent_res", password="x")
        self.c = APIClient()

    def _jours(self, n, disque_depart, par_jour, total=100 * GO, ram_pic=2 * GO, ram_total=4 * GO):
        fin = date.today()
        for i in range(n):
            MesureServeur.objects.create(date=fin - timedelta(days=n - 1 - i), disque_total=total,
                                         disque_utilise=disque_depart + i * par_jour, ram_total=ram_total,
                                         ram_pic=ram_pic, ram_somme=ram_pic // 2, nb_mesures=1)

    def test_lecture_meminfo(self):
        import tempfile
        with tempfile.NamedTemporaryFile("w", delete=False) as f:
            f.write("MemTotal: 4000000 kB\nMemFree: 100000 kB\nMemAvailable: 1000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n")
        m = rs.lire_memoire(f.name)
        self.assertEqual(m["total"], 4000000 * 1024)
        self.assertEqual(m["utilisee"], 3000000 * 1024)
        self.assertIsNone(rs.lire_memoire("/inexistant"))

    def test_prevision_disque(self):
        self._jours(20, 50 * GO, 1 * GO)                 # 69 Go utilisés, +1 Go/jour
        a = rs.analyser()
        self.assertAlmostEqual(a["disque"]["croissance_par_mois"] / GO, 30, delta=0.5)
        self.assertEqual(a["disque"]["jours_avant_90"], 21)  # (90 - 69) Go à 1 Go/jour
        self.assertEqual(a["conseils"][0]["niveau"], "alerte")

    def test_ram_saturee_conseille_palier_suivant(self):
        self._jours(7, 10 * GO, 0, ram_pic=int(3.8 * GO))
        a = rs.analyser()
        c = [x for x in a["conseils"] if x["type"] == "ram"][0]
        self.assertEqual(c["niveau"], "alerte")
        self.assertIn("8 Go", c["texte"])

    def test_tout_va_bien(self):
        self._jours(10, 10 * GO, 0)
        self.assertEqual(rs.analyser()["conseils"][0]["niveau"], "ok")

    def test_alerte_admins_une_fois_par_semaine(self):
        from evenements.models import SimpleNotification
        self._jours(10, 95 * GO, 0)
        self.assertEqual(rs.alerter_si_ressources_tendues(), 1)
        self.assertEqual(rs.alerter_si_ressources_tendues(), 0)
        n = SimpleNotification.objects.get(user=self.admin)
        self.assertIn("agrandir", n.message)
        self.assertFalse(SimpleNotification.objects.filter(user=self.agent).exists())

    def test_mesure_et_api(self):
        with mock.patch.object(rs, "lire_memoire", return_value={"total": 4 * GO, "utilisee": 1 * GO, "swap_total": 0, "swap_utilise": 0}):
            rs.mesurer(forcer=True)
            rs.mesurer(forcer=True)
            self.assertIsNone(rs.mesurer())                       # 10 min pas écoulées : pas de nouvelle mesure
            j = MesureServeur.objects.get()
            self.assertEqual((j.nb_mesures, j.ram_moyenne), (2, GO))
            self.assertIsNotNone(j.medias_octets)
            self.c.force_authenticate(self.agent)
            self.assertEqual(self.c.get("/api/serveur/ressources/").status_code, 403)
            self.c.force_authenticate(self.admin)
            r = self.c.get("/api/serveur/ressources/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data["historique"]), 1)
        self.assertIn("conseils", r.data)
