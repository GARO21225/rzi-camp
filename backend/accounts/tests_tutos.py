import tempfile

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient


class TutosTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.admin = User.objects.create_user("adm_tuto", password="x", is_staff=True)
        self.agent = User.objects.create_user("agent_tuto", password="x")
        self.c = APIClient()

    def tearDown(self):
        self.tmp.cleanup()

    def test_depot_admin_lecture_selon_visibilite(self):
        with override_settings(MEDIA_ROOT=self.tmp.name):
            self.c.force_authenticate(self.admin)
            r = self.c.post("/api/tutos/", {"titre": "Installer l'appli", "pour_tous": "true",
                                            "fichier": SimpleUploadedFile("video.mp4", b"0000ftypmp4", content_type="video/mp4")}, format="multipart")
            self.assertEqual(r.status_code, 201, r.data)
            self.assertTrue(r.data["url"].startswith("/media/tutos/") and r.data["url"].endswith(".mp4"))
            self.assertNotIn("video", r.data["url"].split("/")[-1])        # nom imprévisible
            self.c.post("/api/tutos/", {"titre": "Admin seulement", "pour_tous": "false",
                                        "fichier": SimpleUploadedFile("b.mp4", b"x", content_type="video/mp4")}, format="multipart")
            self.c.force_authenticate(self.agent)
            d = self.c.get("/api/tutos/").data
            titres = [t["titre"] for t in (d.get("results", d) if isinstance(d, dict) else d)]
            self.assertEqual(titres, ["Installer l'appli"])
            self.assertEqual(self.c.post("/api/tutos/", {"titre": "x"}).status_code, 403)

    def test_format_refuse(self):
        with override_settings(MEDIA_ROOT=self.tmp.name):
            self.c.force_authenticate(self.admin)
            r = self.c.post("/api/tutos/", {"titre": "x", "fichier": SimpleUploadedFile("a.exe", b"x")}, format="multipart")
            self.assertEqual(r.status_code, 400)


class CatalogueTutosTests(TestCase):
    def test_catalogue_et_telechargement_des_manquants(self):
        from unittest import mock
        from django.core.cache import cache
        cache.clear()
        u = User.objects.create_user("lecteur", password="x")
        c = APIClient(); c.force_authenticate(u)
        with tempfile.TemporaryDirectory() as d, override_settings(MEDIA_ROOT=d):
            import os
            os.makedirs(os.path.join(d, "tutos"))
            open(os.path.join(d, "tutos", "T01_fr.mp4"), "wb").write(b"x")
            with mock.patch("accounts.tutos_views.threading.Thread") as th, \
                 mock.patch("accounts.tutos_views._assets_publies", return_value={}):
                r = c.get("/api/tutos-officiels/")
            t01 = r.data["tutos"][0]
            self.assertEqual(t01["url_fr"], "/media/tutos/T01_fr.mp4")
            self.assertIsNone(t01["url_en"])
            self.assertTrue(r.data["en_preparation"])
            th.assert_called_once()
            self.assertNotIn("T01_fr.mp4", th.call_args.kwargs["args"][0])


class MiseAJourTutosTests(TestCase):
    def test_video_re_rendue_retelechargee(self):
        from unittest import mock
        from django.core.cache import cache
        import os
        cache.clear()
        u = User.objects.create_user("lecteur2", password="x")
        c = APIClient(); c.force_authenticate(u)
        with tempfile.TemporaryDirectory() as d, override_settings(MEDIA_ROOT=d):
            os.makedirs(os.path.join(d, "tutos"))
            open(os.path.join(d, "tutos", "T01_fr.mp4"), "wb").write(b"ancienne")
            publies = {"T01_fr.mp4": 999, "T01_en.mp4": 5}
            with mock.patch("accounts.tutos_views.threading.Thread") as th, \
                 mock.patch("accounts.tutos_views._assets_publies", return_value=publies):
                r = c.get("/api/tutos-officiels/")
            noms = th.call_args.kwargs["args"][0]
            self.assertEqual(sorted(noms), ["T01_en.mp4", "T01_fr.mp4"])   # seulement ce qui est publié
            self.assertEqual(r.data["tutos"][0]["url_fr"], "/media/tutos/T01_fr.mp4")  # l'ancienne reste lisible
