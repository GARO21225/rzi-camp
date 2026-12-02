import tempfile
from pathlib import Path
from unittest import mock

from django.core.cache import cache
from django.test import TestCase, override_settings


class FauxFlux:
    def __init__(self, contenu, code=200, entetes=None):
        self.contenu, self.status_code, self.headers = contenu, code, entetes or {"Content-Length": str(len(contenu))}
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def iter_content(self, n):
        for i in range(0, len(self.contenu), 4):
            yield self.contenu[i:i + 4]


class TelechargementTutosTests(TestCase):
    def setUp(self):
        cache.clear()
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.tmp.cleanup()

    def test_reprise_apres_coupure(self):
        """Un .part laissé par un worker coupé est REPRIS (Range), pas recommencé ni publié tronqué."""
        from accounts import tutos_views as tv
        with override_settings(MEDIA_ROOT=self.tmp.name):
            part = Path(self.tmp.name) / "tutos" / "T01_fr.part"
            part.parent.mkdir(parents=True); part.write_bytes(b"ABCD")
            vus = []
            def faux_get(url, **kw):
                vus.append(kw.get("headers"))
                return FauxFlux(b"EFGH", 206)
            with mock.patch.object(tv.requests, "get", side_effect=faux_get):
                self.assertEqual(tv._telecharger_un("T01_fr.mp4", 8), "fini")
            self.assertEqual(vus[0], {"Range": "bytes=4-"})
            self.assertEqual((Path(self.tmp.name) / "tutos" / "T01_fr.mp4").read_bytes(), b"ABCDEFGH")

    def test_planificateur_telecharge_ce_qui_manque(self):
        from accounts import tutos_views as tv
        publies = {f"{c}_{l}.mp4": 4 for c, _, _ in tv.CATALOGUE for l in ("fr", "en")}
        with override_settings(MEDIA_ROOT=self.tmp.name), \
             mock.patch.object(tv, "_assets_publies", return_value=publies), \
             mock.patch.object(tv.requests, "get", side_effect=lambda url, **kw: FauxFlux(b"MP4!")):
            self.assertEqual(tv.avancer_telechargements(budget_s=30), len(publies))
            self.assertEqual(tv._manquants(publies), [])
            self.assertEqual(tv.avancer_telechargements(budget_s=30), 0)
