import json
import os
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIClient


class SauvegardesTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.env = mock.patch.dict(os.environ, {"SAUVEGARDES_DIR": str(self.d)})
        self.env.start()
        self.admin = User.objects.create_user("adm_bk", password="x", is_staff=True)
        self.agent = User.objects.create_user("agent_bk", password="x")
        self.c = APIClient()
        self.c.force_authenticate(self.admin)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def _etat(self, heures=1, statut="ok"):
        (self.d / "controle").mkdir(exist_ok=True)
        date = (datetime.now(timezone.utc) - timedelta(hours=heures)).strftime("%Y-%m-%dT%H:%M:%SZ")
        (self.d / "controle" / "etat.json").write_text(json.dumps({
            "statut": statut, "message": "x", "sauvegardes": [{"fichier": "rzi_camp_20261201_020000.dump", "taille": 10, "date": date}]}))
        (self.d / "rzi_camp_20261201_020000.dump").write_bytes(b"PGDMP")
        (self.d / "env_20261201_020000.bak").write_text("SECRET_KEY=x")

    def test_non_installe(self):
        r = self.c.get("/api/sauvegardes/")
        self.assertFalse(r.data["installe"])
        self.assertTrue(r.data["alerte"])

    def test_recente_sans_alerte_et_ancienne_en_alerte(self):
        self._etat(heures=3)
        r = self.c.get("/api/sauvegardes/")
        self.assertFalse(r.data["alerte"])
        self.assertAlmostEqual(r.data["age_heures"], 3, delta=0.2)
        self._etat(heures=40)
        self.assertTrue(self.c.get("/api/sauvegardes/").data["alerte"])

    def test_disque_presque_plein_en_alerte(self):
        self._etat(heures=1)
        f = self.d / "controle" / "etat.json"
        e = json.loads(f.read_text())
        e.update(disque_libre=1024 ** 3, disque_total=40 * 1024 ** 3)
        f.write_text(json.dumps(e))
        r = self.c.get("/api/sauvegardes/")
        self.assertTrue(r.data["disque_faible"])
        self.assertTrue(r.data["alerte"])

    def test_copie_distante_en_echec_en_alerte(self):
        self._etat(heures=1)
        self.assertEqual(self.c.get("/api/sauvegardes/").data["copie_distante"]["statut"], "non_configuree")
        (self.d / "controle" / "copie_distante.json").write_text(json.dumps({"statut": "erreur", "message": "Connection refused"}))
        r = self.c.get("/api/sauvegardes/")
        self.assertTrue(r.data["alerte"])
        self.assertEqual(r.data["copie_distante"]["message"], "Connection refused")

    def test_demande_immediate(self):
        self._etat()
        self.assertEqual(self.c.post("/api/sauvegardes/").status_code, 202)
        self.assertTrue((self.d / "controle" / "demande").exists())

    def test_telechargement_dump_seulement_et_admin_seulement(self):
        self._etat()
        r = self.c.get("/api/sauvegardes/rzi_camp_20261201_020000.dump/telecharger/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(b"".join(r.streaming_content), b"PGDMP")
        self.assertEqual(self.c.get("/api/sauvegardes/env_20261201_020000.bak/telecharger/").status_code, 404)
        self.assertEqual(self.c.get("/api/sauvegardes/..%2F..%2Fetc%2Fpasswd/telecharger/").status_code, 404)
        self.c.force_authenticate(self.agent)
        self.assertEqual(self.c.get("/api/sauvegardes/").status_code, 403)
        self.assertEqual(self.c.get("/api/sauvegardes/rzi_camp_20261201_020000.dump/telecharger/").status_code, 403)


class AlerteSauvegardeTests(SauvegardesTests):
    def test_alerte_une_fois_par_jour_si_en_retard(self):
        from django.core.cache import cache
        from evenements.models import SimpleNotification
        from accounts.sauvegardes_views import alerter_si_sauvegarde_en_retard
        cache.clear()
        self.assertFalse(alerter_si_sauvegarde_en_retard())   # non installé : rien
        self._etat(heures=3)
        self.assertFalse(alerter_si_sauvegarde_en_retard())   # à jour : rien
        self._etat(heures=40)
        self.assertTrue(alerter_si_sauvegarde_en_retard())
        self.assertFalse(alerter_si_sauvegarde_en_retard())   # déjà prévenu aujourd'hui
        self.assertEqual(SimpleNotification.objects.filter(titre__contains="Sauvegardes du serveur").count(), 1)
        self.assertEqual(SimpleNotification.objects.get(titre__contains="Sauvegardes du serveur").user, self.admin)
