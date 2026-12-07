"""
ASGI config for rzi_camp project.
"""
import os

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "rzi_camp.settings")

from django.core.asgi import get_asgi_application


# Le frontend est servi en HTTPS (certificat auto-signé, voir
# frontend/nginx.conf, server{listen 443 ssl;...}) depuis que la carte SIG
# necessite geolocation()/navigator (API navigateur qui exige un contexte
# securise) - seule la variante http:// figurait ici, jamais mise a jour.
# Inoffensif pour la requete OTP elle-meme (meme origine, donc aucun
# header CORS n'est requis par le navigateur), mais ca laissait un vrai
# CORS casse pour tout usage futur en cross-origin reel.
ALLOWED_ORIGINS = {
    "https://204.168.229.74:5173",
    "http://204.168.229.74:5173",
    "http://localhost:5173",
    "https://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "https://127.0.0.1:5173",
    # Nom de domaine (accès normal depuis un navigateur)
    "https://app.roxgold-sitelife.com:5173",
    "https://app.roxgold-sitelife.com",
    # APPLI INSTALLÉE (Capacitor) : la WebView se présente avec ces origines. Sans elles, la
    # vérification préalable (OPTIONS) partait vers Django sans en-têtes CORS : la WebView
    # n'envoyait jamais le POST de connexion et l'écran affichait « mot de passe incorrect »
    # (constaté le 01/12/2026 sur l'APK signée : OPTIONS 200 dans les logs, aucun POST).
    "https://localhost",      # Android (androidScheme https, par défaut)
    "http://localhost",       # Android (ancien androidScheme http)
    "capacitor://localhost",  # iOS
    "ionic://localhost",      # iOS (anciennes versions)
}
# + les origines déclarées dans .env (CORS_ALLOWED_ORIGINS), comme settings.py
ALLOWED_ORIGINS |= {o.strip() for o in os.environ.get("CORS_ALLOWED_ORIGINS", "").split(",") if o.strip()}


class CORSMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers_in = dict(scope.get("headers", []))
        origin = headers_in.get(b"origin", b"").decode("latin1")
        method = scope.get("method", "").upper()

        # IMPORTANT :
        # Le preflight CORS doit être traité AVANT Django/DRF.
        # Sinon DRF applique JWTAuthentication et retourne 401.
        if method == "OPTIONS" and origin in ALLOWED_ORIGINS:
            await send({
                "type": "http.response.start",
                "status": 200,
                "headers": [
                    (b"access-control-allow-origin", origin.encode()),
                    (b"access-control-allow-credentials", b"true"),
                    (
                        b"access-control-allow-methods",
                        b"GET, POST, PUT, PATCH, DELETE, OPTIONS",
                    ),
                    (
                        b"access-control-allow-headers",
                        b"accept, authorization, content-type, origin, x-requested-with",
                    ),
                    (b"access-control-max-age", b"86400"),
                    (b"vary", b"Origin"),
                    (b"content-length", b"0"),
                ],
            })

            await send({
                "type": "http.response.body",
                "body": b"",
            })
            return

        async def send_with_cors(event):
            if event["type"] == "http.response.start":
                headers = list(event.get("headers", []))

                if origin in ALLOWED_ORIGINS:
                    headers.extend([
                        (b"access-control-allow-origin", origin.encode()),
                        (b"access-control-allow-credentials", b"true"),
                        (
                            b"access-control-allow-methods",
                            b"GET, POST, PUT, PATCH, DELETE, OPTIONS",
                        ),
                        (
                            b"access-control-allow-headers",
                            b"accept, authorization, content-type, origin, x-requested-with",
                        ),
                        (b"access-control-max-age", b"86400"),
                        (b"vary", b"Origin"),
                    ])

                event["headers"] = headers

            await send(event)

        await self.app(scope, receive, send_with_cors)


django_asgi_app = get_asgi_application()

# Planificateur interne : vérifie chaque minute les rapports par email dus et
# les voyages du jour, sans cron ni connexion d'utilisateur. Idempotent (une fois
# par jour et par rapport via derniere_execution).
import sys as _sys
import threading as _threading
import time as _time


def _tick_local(fichier="/tmp/rzi_planificateur.verrou", periode=55):
    """Un seul worker par minute, sans Redis : verrou de fichier + horodatage du dernier passage."""
    import fcntl
    try:
        with open(fichier, "a+") as f:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                return False
            f.seek(0)
            try:
                dernier = float(f.read().strip() or 0)
            except ValueError:
                dernier = 0
            if _time.time() - dernier < periode:
                return False
            f.seek(0); f.truncate(); f.write(str(_time.time())); f.flush()
            return True
    except Exception:
        return False


import logging as _logging
_journal = _logging.getLogger("planificateur")
_departs_verifies_le = None


def _boucle_planificateur():
    global _departs_verifies_le
    _time.sleep(30)
    while True:
        # Un seul worker par minute exécute les tâches (cache partagé Redis) : sinon chaque worker
        # envoyait ses propres rapports -> doublons.
        try:
            from django.core.cache import cache
            a_moi = cache.add("planificateur_tick", 1, 55)
        except Exception:
            # Redis injoignable : AVANT, l'erreur était ignorée et les 4 workers lançaient tous les
            # tâches (rapports e-mail, notifications… en 4 exemplaires). Verrou de secours sur le
            # disque, commun aux workers du conteneur.
            a_moi = _tick_local()
        if not a_moi:
            _time.sleep(60)
            continue
        try:
            from accounts.rapports_email import envoyer_rapports_dus
            envoyer_rapports_dus()
        except Exception:
            _journal.exception("Planificateur : tâche en échec")
        try:
            from voyages.automatisation import appliquer_voyages_du_jour
            appliquer_voyages_du_jour()
        except Exception:
            _journal.exception("Planificateur : tâche en échec")
        try:
            # Comptes sous-traitants temporaires (« accès 72 h ») : désactivés à l'échéance
            from residences.acces_temporaires import desactiver_acces_expires
            desactiver_acces_expires()
        except Exception:
            _journal.exception("Planificateur : tâche en échec")
        try:
            from accounts.sauvegardes_views import alerter_si_sauvegarde_en_retard
            alerter_si_sauvegarde_en_retard()
        except Exception:
            _journal.exception("Planificateur : tâche en échec")
        try:
            # Disque / RAM du serveur : mesure toutes les 10 min, alerte admins si une augmentation s'impose
            from accounts.ressources_serveur import alerter_si_ressources_tendues, mesurer
            if mesurer():
                alerter_si_ressources_tendues()
        except Exception:
            _journal.exception("Planificateur : tâche en échec")
        try:
            # Vidéos tutos officielles (Guides) : quelques dizaines de secondes de téléchargement par
            # minute, qui reprennent où elles s'étaient arrêtées (un worker recyclé ne perd plus tout).
            from accounts.tutos_views import avancer_telechargements
            avancer_telechargements(budget_s=40)
        except Exception:
            _journal.exception("Planificateur : tâche en échec")
        try:
            # Surveillance (07/12/2026) : rafale d'erreurs serveur, dossiers sans réponse depuis 24 h
            from accounts.surveillance import alerter_si_erreurs, relancer_dossiers_en_attente
            alerter_si_erreurs()
            relancer_dossiers_en_attente()
        except Exception:
            _journal.exception("Planificateur : surveillance en échec")
        try:
            # SMS en nombre (événements…) : file d'attente en base, ≤ 50 / minute (limite SMS Pro 60/min)
            from accounts.sms_file import envoyer_file
            envoyer_file()
        except Exception:
            _journal.exception("Planificateur : envoi de la file de SMS en échec")
        try:
            # Départs résidence (relance J-1 / jour J au résident, alerte admins si dépassé) : une fois par
            # jour dès 7 h. Avant le 03/12/2026, seulement via une ligne crontab à ajouter à la main sur le
            # serveur — jamais ajoutée → aucune alerte « Départ résidence dépassé ». Idempotente par jour.
            from django.utils import timezone as _tz
            _maintenant = _tz.localtime()
            if _maintenant.hour >= 7 and _departs_verifies_le != _maintenant.date():
                from django.core.management import call_command
                import io as _io
                call_command("verifier_departs_residence", stdout=_io.StringIO())
                _departs_verifies_le = _maintenant.date()
        except Exception:
            _journal.exception("Planificateur : verifier_departs_residence en échec")
        _time.sleep(20)


# Pas pendant les tests (`manage.py test`) : un test qui importe ce fichier (tests_cors) lançait la
# boucle DANS le processus de test, qui appliquait alors l'automatisme des voyages, les rapports e-mail,
# les téléchargements de tutos… sur la base de test, au hasard du passage de la minute (test de départ
# de convoi instable, 02/12/2026).
PLANIFICATEUR_ACTIF = not (len(_sys.argv) > 1 and _sys.argv[1] == "test")
if PLANIFICATEUR_ACTIF:
    _threading.Thread(target=_boucle_planificateur, daemon=True, name="planificateur").start()

class LimiteRequetesSimultanees:
    """Au plus N requêtes HTTP traitées EN MÊME TEMPS par processus ; les suivantes attendent leur tour
    (quelques ms) au lieu d'échouer. Sans ça (test de charge 400 utilisateurs, 04/12/2026), Django en
    ASGI ouvre un fil + une connexion PostgreSQL par requête en cours : 4 processus dépassaient les
    max_connections de PostgreSQL → « too many clients » → erreurs 500. N = REQUETES_SIMULTANEES
    (défaut 40) ; garder N × WEB_CONCURRENCY sous max_connections (docker-compose.yml) avec de la marge."""

    def __init__(self, app, n=None):
        self.app = app
        self.n = int(n or os.environ.get("REQUETES_SIMULTANEES", "40"))
        self._sem = None

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        if self._sem is None:
            import asyncio
            self._sem = asyncio.Semaphore(self.n)
        async with self._sem:
            return await self.app(scope, receive, send)


_http_app = CORSMiddleware(LimiteRequetesSimultanees(django_asgi_app))


try:
    from channels.routing import ProtocolTypeRouter, URLRouter
    from channels.auth import AuthMiddlewareStack
    from django.urls import re_path
    from evenements.consumers import NotificationConsumer

    application = ProtocolTypeRouter({
        "http": _http_app,
        "websocket": AuthMiddlewareStack(
            URLRouter([
                re_path(
                    r"ws/notifications/$",
                    NotificationConsumer.as_asgi(),
                ),
            ])
        ),
    })

except Exception:
    application = _http_app
