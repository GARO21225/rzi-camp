"""23/12/2026 — appli fluide à 500 utilisateurs : fils réutilisés (fils_fixes.py) et pouls sans base (pulse.py)."""
import asyncio
import threading

from django.contrib.auth.models import User
from django.core.cache import cache
from django.http import FileResponse, HttpResponse
from django.test import SimpleTestCase, TestCase, TransactionTestCase
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from rzi_camp.fils_fixes import DjangoFilsFixes


def appeler(app, chemin="/", methode="GET", entetes=(), corps=(b"",), coupe=False):
    """Un échange ASGI complet → (statut, entêtes, corps), ou None si rien n'a été répondu."""
    recus = []
    messages = [{"type": "http.request", "body": c, "more_body": i < len(corps) - 1} for i, c in enumerate(corps)]
    if coupe:
        messages[-1] = {"type": "http.disconnect"}

    async def receive():
        return messages.pop(0)

    async def send(m):
        recus.append(m)
    asyncio.run(app({"type": "http", "method": methode, "path": chemin, "query_string": b"a=%C3%A9", "headers": list(entetes),
                     "client": ("10.0.0.9", 1), "server": ("x", 80)}, receive, send))
    if not recus:
        return None
    return recus[0]["status"], dict(recus[0]["headers"]), b"".join(m.get("body", b"") for m in recus[1:])


def vers_wsgi(vue):
    """Petite appli WSGI qui rend une réponse Django, comme WSGIHandler."""
    def appli(environ, start_response):
        r = vue(environ)
        start_response(f"{r.status_code} {r.reason_phrase}", list(r.items()))
        return r
    return appli


class FilsFixesTests(SimpleTestCase):
    def test_nombre_de_fils_borne(self):
        import time
        etat, verrou = {"n": 0, "max": 0}, threading.Lock()

        def vue(env):
            with verrou:
                etat["n"] += 1; etat["max"] = max(etat["max"], etat["n"])
            time.sleep(0.01)
            with verrou:
                etat["n"] -= 1
            return HttpResponse("ok")
        app = DjangoFilsFixes(vers_wsgi(vue), 3)

        async def tout():
            async def un():
                async def receive():
                    return {"type": "http.request", "body": b""}

                async def send(m):
                    pass
                await app({"type": "http", "method": "GET", "path": "/", "headers": []}, receive, send)
            await asyncio.gather(*[un() for _ in range(20)])
        asyncio.run(tout())
        self.assertEqual(etat["max"], 3)

    def test_requete_transmise_fidelement(self):
        vu = {}

        def vue(env):
            vu.update(env, corps=env["wsgi.input"].read())
            return HttpResponse("é", status=201)
        s, e, c = appeler(DjangoFilsFixes(vers_wsgi(vue), 1), "/api/é/", "POST", corps=(b"abc", b"def"),
                          entetes=[(b"content-type", b"text/plain"), (b"cookie", b"a=1"), (b"cookie", b"b=2"), (b"x-forwarded-for", b"1.2.3.4")])
        self.assertEqual((s, c), (201, "é".encode()))
        self.assertEqual((vu["corps"], vu["CONTENT_LENGTH"], vu["CONTENT_TYPE"]), (b"abcdef", "6", "text/plain"))
        self.assertEqual((vu["HTTP_COOKIE"], vu["HTTP_X_FORWARDED_FOR"], vu["REMOTE_ADDR"]), ("a=1; b=2", "1.2.3.4", "10.0.0.9"))
        self.assertEqual(vu["PATH_INFO"].encode("latin-1").decode(), "/api/é/")

    def test_envoi_interrompu_jamais_traite(self):
        appels = []
        app = DjangoFilsFixes(vers_wsgi(lambda env: appels.append(1) or HttpResponse("ok")), 1)
        self.assertIsNone(appeler(app, methode="POST", corps=(b"abc", b""), coupe=True))
        self.assertEqual(appels, [])

    def test_gros_fichier_entier(self):
        import io
        contenu = bytes(range(256)) * 1000
        s, _, c = appeler(DjangoFilsFixes(vers_wsgi(lambda env: FileResponse(io.BytesIO(contenu))), 1))
        self.assertEqual((s, c), (200, contenu))


class DemarrageTests(SimpleTestCase):
    def test_asgi_se_charge_seul_comme_en_production(self):
        """Dans un processus neuf : ici, les applis Django sont déjà chargées et masqueraient un mauvais ordre d'import."""
        import os, subprocess, sys
        from django.conf import settings
        r = subprocess.run([sys.executable, "-c", "import sys; sys.argv=['x','test']; import rzi_camp.asgi"], cwd=settings.BASE_DIR,
                           env={**os.environ, "SECRET_KEY": "x" * 40}, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr[-800:])


class PoulsRapideTests(TransactionTestCase):
    """TransactionTestCase : les repères changent à la VALIDATION des écritures (on_commit)."""

    def setUp(self):
        from rzi_camp.asgi import _http_app
        cache.clear()
        self.app = _http_app
        self.u = User.objects.create_user("pouls", password="x")
        self.autre = User.objects.create_user("autre", password="x")
        # Le fil de Django garde sa connexion : fermée ici, sinon la base de test ne peut pas être supprimée.
        from django.db import connections
        from rzi_camp.asgi import django_asgi_app
        def fermer():
            fils = django_asgi_app.fils
            rdv = threading.Barrier(max(1, len(fils._threads)))      # chaque fil passe une fois
            [f.result() for f in [fils.submit(lambda: (rdv.wait(5), connections.close_all())) for _ in range(rdv.parties)]]
        self.addCleanup(fermer)

    def _pouls(self, jeton=None):
        import json
        j = jeton or str(AccessToken.for_user(self.u))
        s, _, c = appeler(self.app, "/api/pulse/", entetes=[(b"authorization", f"Bearer {j}".encode())])
        return s, json.loads(c)

    def _rapide(self):
        from rzi_camp.pulse import reponse_en_cache
        import time
        return reponse_en_cache(self.u.id, time.time()) is not None

    def test_toute_ecriture_est_vue_aussitot(self):
        from django.db import connection
        from evenements.models import AlerteCampus, SimpleNotification
        from maintenance.models import Incident
        _, d = self._pouls()
        self.assertTrue(self._rapide())
        self.assertEqual(self._pouls()[1], d)
        n = SimpleNotification.objects.create(user=self.u, titre="x")
        self.assertFalse(self._rapide())
        self.assertEqual(self._pouls()[1]["notifs"]["non_lues"], 1)
        SimpleNotification.objects.filter(pk=n.pk).update(lu=True)                     # update() : aucun signal Django
        self.assertEqual(self._pouls()[1]["notifs"]["non_lues"], 0)
        SimpleNotification.objects.bulk_create([SimpleNotification(user=self.u, titre="y")])
        self.assertEqual(self._pouls()[1]["notifs"]["non_lues"], 1)
        AlerteCampus.objects.create(titre="Feu", message="m") if hasattr(AlerteCampus, "titre") else AlerteCampus.objects.create()
        a = self._pouls()[1]
        self.assertNotEqual(a["alertes"], d["alertes"])
        inc = Incident.objects.create(titre="t", description="d", categorie="p", residence="A2", auteur=self.u)
        b = self._pouls()[1]
        with connection.cursor() as c:                                                # SQL brut
            c.execute("UPDATE maintenance_incident SET statut='annule' WHERE id=%s", [inc.pk])
        self.assertNotEqual(self._pouls()[1]["incidents"], b["incidents"])

    def test_acces_toujours_controle(self):
        from accounts.jetons import revoquer_sessions
        ancien = AccessToken.for_user(self.u)
        ancien.payload["iat"] -= 60
        self.assertEqual(self._pouls(str(ancien))[0], 200)
        self.assertTrue(self._rapide())
        self.assertEqual(self._pouls("faux")[0], 401)
        self.assertEqual(appeler(self.app, "/api/pulse/")[0], 401)
        revoquer_sessions(self.u)
        self.assertEqual(self._pouls(str(ancien))[0], 401)          # avant la relecture en base…
        self.assertEqual(self._pouls()[0], 200)
        self.assertEqual(self._pouls(str(ancien))[0], 401)          # … et une fois la réponse de nouveau en cache

    def test_pas_de_melange_entre_comptes(self):
        from evenements.models import SimpleNotification
        SimpleNotification.objects.create(user=self.autre, titre="x")
        self.assertEqual(self._pouls()[1]["notifs"]["non_lues"], 0)
        self.assertEqual(self._pouls(str(AccessToken.for_user(self.autre)))[1]["notifs"]["non_lues"], 1)


class ListesSansLectureInutileTests(TestCase):
    """Les images et photos (base64) ne sont jamais lues en base pour une liste ; la fiche les renvoie toujours."""

    def setUp(self):
        self.admin = User.objects.create_user("adm", password="x", is_staff=True)
        self.c = APIClient()
        self.c.force_authenticate(self.admin)

    def _lister(self, url, colonne):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        with CaptureQueriesContext(connection, ) as q:
            r = self.c.get(url)
        self.assertEqual(r.status_code, 200, url)
        for s in q.captured_queries:      # la colonne n'apparaît que dans une mesure de taille ou un test « vide ? »
            choisies = s["sql"].split(" FROM ")[0]
            self.assertNotRegex(choisies, rf'(SELECT |, )"\w+"\."{colonne}"(,| AS|$)', url)
        return r.json(), len(q.captured_queries)

    def test_evenements_et_cloche(self):
        import datetime
        from django.utils import timezone
        from evenements.models import Evenement, Notification
        from residences.models import Personnel
        p = Personnel.objects.create(nom="A", prenom="B", societe="S", user=self.admin)
        for i in range(4):
            e = Evenement.objects.create(titre=f"E{i}", date_debut=timezone.now() + datetime.timedelta(days=1 + i), image_base64="abcd" if i else "")
            Notification.objects.create(evenement=e, personnel=p)
        d, _ = self._lister("/api/evenements/", "image_base64")
        l = {x["titre"]: x for x in d["results"]}
        self.assertIsNone(l["E0"]["image_url"])
        self.assertEqual(l["E1"]["nb_notifies"], 1)
        self.assertEqual(l["E1"]["image_url"], Evenement.objects.get(titre="E1").chemin_image())     # même signature
        self.assertEqual(self.c.get(l["E1"]["image_url"]).status_code, 200)
        self._lister("/api/evenements/agenda/", "image_base64")
        self._lister("/api/notifications/compteur/", "image_base64")
        d, n = self._lister("/api/notifications/", "image_base64")
        self.assertEqual(len(d["results"]), 4)
        self.assertLess(n, 6)

    def test_photos_des_pannes_et_vehicules(self):
        import datetime
        from maintenance.models import Incident
        from residences.models import Personnel
        from voyages.models import Voyage
        a = Incident.objects.create(titre="avec", description="d", categorie="p", residence="A", auteur=self.admin, photo_base64="abcd")
        Incident.objects.create(titre="sans", description="d", categorie="p", residence="A", auteur=self.admin)
        d, n = self._lister("/api/incidents/", "photo_base64")
        l = {x["titre"]: x for x in d["results"]}
        self.assertEqual((l["avec"]["a_photo_base64"], l["avec"]["photo_base64"], l["sans"]["a_photo_base64"]), (True, "", False))
        self.assertEqual(l["avec"]["statut_label"], a.get_statut_display())
        self.assertLess(n, 9)                     # pas une requête de plus par ligne
        self.assertEqual(self.c.get(f"/api/incidents/{a.id}/").json()["photo_base64"], "abcd")
        p = Personnel.objects.create(nom="A", prenom="B", societe="S")
        v = Voyage.objects.create(personnel=p, date_depart=datetime.date.today(), date_retour_prevue=datetime.date.today(), vehicule_photo="abcd")
        self.c.get("/api/voyages/")           # l'automatisme du jour (une fois par minute) lit, lui, les voyages en entier
        d, _ = self._lister("/api/voyages/", "vehicule_photo")
        self.assertTrue(d["results"][0]["a_vehicule_photo"])
        self.assertEqual(self.c.get(f"/api/voyages/{v.id}/").json()["vehicule_photo"], "abcd")
        self._lister("/api/personnel/", "qr_code_data")
        self.assertTrue(self.c.get("/api/personnel/?complet=1").json()["results"][0]["qr_code_data"])
