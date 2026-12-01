import asyncio

from django.test import SimpleTestCase


class CorsAppliInstalleeTests(SimpleTestCase):
    """L'appli Android/iOS (Capacitor) appelle l'API depuis https://localhost / capacitor://localhost :
    la vérification préalable doit être acceptée, sinon le POST de connexion n'est jamais envoyé."""

    def _preflight(self, origin):
        from rzi_camp.asgi import CORSMiddleware
        recu = []

        async def app(scope, receive, send):   # ne doit pas être appelée pour un preflight accepté
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b""})

        async def send(ev):
            recu.append(ev)

        scope = {"type": "http", "method": "OPTIONS", "path": "/api/auth/login/",
                 "headers": [(b"origin", origin.encode()), (b"access-control-request-method", b"POST")]}
        asyncio.run(CORSMiddleware(app)(scope, None, send))
        return dict(recu[0]["headers"])

    def test_origines_de_l_appli_acceptees(self):
        for origin in ("https://localhost", "capacitor://localhost", "https://app.roxgold-sitelife.com:5173"):
            h = self._preflight(origin)
            self.assertEqual(h.get(b"access-control-allow-origin"), origin.encode(), origin)
            self.assertIn(b"content-type", h.get(b"access-control-allow-headers", b""))

    def test_site_inconnu_refuse(self):
        self.assertNotIn(b"access-control-allow-origin", self._preflight("https://site-pirate.example"))
