import tempfile
from unittest import mock

from django.core.cache import cache
from django.test import TestCase, override_settings


class FauxFlux:
    def __init__(self, contenu): self.contenu = contenu
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def raise_for_status(self): pass
    def iter_content(self, n): yield self.contenu


class TelechargementAndroidTests(TestCase):
    def setUp(self):
        cache.clear()
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.tmp.cleanup()

    def test_sert_l_apk_sous_le_nom_sitelife_sans_montrer_github(self):
        info = {"tag": "android-v1.4.0-build23", "url": "https://exemple/apk", "taille": 4, "date": None}
        with override_settings(MEDIA_ROOT=self.tmp.name), \
             mock.patch("accounts.appli_views.derniere_version", return_value=info), \
             mock.patch("accounts.appli_views.requests.get", return_value=FauxFlux(b"APK!")) as get:
            r = self.client.get("/api/appli/android/")
            self.assertEqual(r.status_code, 200)
            self.assertEqual(b"".join(r.streaming_content), b"APK!")
            self.assertIn('filename="SiteLife.apk"', r["Content-Disposition"])
            self.assertEqual(r["Content-Type"], "application/vnd.android.package-archive")
            self.client.get("/api/appli/android/")      # 2e fois : depuis le cache local
            self.assertEqual(get.call_count, 1)

    def test_apk_tronquee_jamais_mise_en_cache(self):
        from pathlib import Path
        info = {"tag": "android-v9", "url": "https://exemple/apk", "taille": 1000, "date": None}
        with override_settings(MEDIA_ROOT=self.tmp.name), \
             mock.patch("accounts.appli_views.derniere_version", return_value=info), \
             mock.patch("accounts.appli_views.requests.get", return_value=FauxFlux(b"APK!")):
            self.assertEqual(self.client.get("/api/appli/android/").status_code, 503)
        self.assertEqual(list(Path(self.tmp.name).rglob("*.apk")) + list(Path(self.tmp.name).rglob("*.part")), [])

    def test_github_injoignable_sans_copie_locale(self):
        with override_settings(MEDIA_ROOT=self.tmp.name), \
             mock.patch("accounts.appli_views.derniere_version", return_value=None):
            self.assertEqual(self.client.get("/api/appli/android/").status_code, 503)

    def test_info_version(self):
        with mock.patch("accounts.appli_views.derniere_version",
                        return_value={"tag": "android-v1.4.0-build23", "url": "x", "taille": 9775245, "date": "2026-12-02"}):
            self.assertEqual(self.client.get("/api/appli/android/info/").json()["version"], "1.4.0")
