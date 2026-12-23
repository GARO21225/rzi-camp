"""Exécute Django dans un NOMBRE FIXE de fils réutilisés, derrière le serveur ASGI (23/12/2026).

Test de charge à 500 utilisateurs : l'adaptateur ASGI de Django crée un fil ET une connexion PostgreSQL
neufs pour CHAQUE requête, puis les jette. Ici les fils restent, chacun garde sa connexion
(conn_max_age, settings.py) et leur nombre borne les connexions : FILS_DJANGO × WEB_CONCURRENCY doit
rester sous max_connections (docker-compose.yml). Les requêtes en trop attendent leur tour.
Les WebSockets ne passent pas ici (voir asgi.py)."""
import asyncio
import functools
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from http import HTTPStatus


def _environ(scope, corps, taille):
    env = {
        "REQUEST_METHOD": scope["method"], "SCRIPT_NAME": "", "PATH_INFO": scope["path"].encode("utf-8").decode("latin-1"),
        "QUERY_STRING": scope.get("query_string", b"").decode("latin-1"), "SERVER_PROTOCOL": f"HTTP/{scope.get('http_version', '1.1')}",
        "wsgi.version": (1, 0), "wsgi.url_scheme": scope.get("scheme", "http"), "wsgi.input": corps, "wsgi.errors": sys.stderr,
        "wsgi.multithread": True, "wsgi.multiprocess": True, "wsgi.run_once": False,
    }
    hote, port = scope.get("server") or ("localhost", 80)
    env["SERVER_NAME"], env["SERVER_PORT"] = hote, str(port or 0)
    if scope.get("client"):
        env["REMOTE_ADDR"], env["REMOTE_HOST"] = scope["client"][0], scope["client"][0]
    for nom, valeur in scope.get("headers", []):
        nom = nom.decode("latin-1").upper().replace("-", "_")
        cle = nom if nom in ("CONTENT_LENGTH", "CONTENT_TYPE") else f"HTTP_{nom}"
        valeur = valeur.decode("latin-1")
        env[cle] = env[cle] + ("; " if cle == "HTTP_COOKIE" else ",") + valeur if cle in env else valeur
    env["CONTENT_LENGTH"] = str(taille)      # corps déjà reçu en entier (y compris envoi « chunked »)
    return env


class DjangoFilsFixes:
    def __init__(self, appli_wsgi, fils):
        self.appli = appli_wsgi
        self.fils = ThreadPoolExecutor(max_workers=fils, thread_name_prefix="django")

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return
        # Corps reçu AVANT de prendre un fil : un téléphone lent n'en immobilise aucun. Au-delà de 2 Mo : disque.
        with tempfile.SpooledTemporaryFile(max_size=2 * 1024 * 1024) as corps:
            taille = 0
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return                   # envoi interrompu : jamais traité à moitié
                morceau = message.get("body", b"")
                taille += len(morceau)
                corps.write(morceau)
                if not message.get("more_body"):
                    break
            corps.seek(0)
            boucle = asyncio.get_running_loop()
            statut, entetes, contenu, flux = await boucle.run_in_executor(
                self.fils, self._executer, _environ(scope, corps, taille))
            try:
                await send({"type": "http.response.start", "status": statut, "headers": entetes})
                if flux is None:
                    await send({"type": "http.response.body", "body": contenu})
                    return
                # Fichier (APK, vidéo, sauvegarde) : lu par morceaux HORS des fils de Django, sinon
                # quelques téléchargements lents bloqueraient toute l'appli.
                morceaux = iter(flux)
                while (m := await boucle.run_in_executor(None, functools.partial(next, morceaux, None))) is not None:
                    await send({"type": "http.response.body", "body": m, "more_body": True})
                await send({"type": "http.response.body", "body": b""})
            finally:
                if flux is not None:
                    await boucle.run_in_executor(None, flux.close)

    def _executer(self, environ):
        tete = {}

        def start_response(statut, entetes, exc_info=None):
            tete["statut"] = int(statut.split(" ", 1)[0])
            tete["entetes"] = [(n.encode("latin-1").lower(), v.encode("latin-1")) for n, v in entetes]

        reponse = self.appli(environ, start_response)
        if getattr(reponse, "streaming", False):
            return tete["statut"], tete["entetes"], None, reponse
        try:
            sans_corps = environ["REQUEST_METHOD"] == "HEAD" or tete["statut"] in (HTTPStatus.NO_CONTENT, HTTPStatus.NOT_MODIFIED)
            return tete["statut"], tete["entetes"], b"" if sans_corps else b"".join(reponse), None
        finally:
            reponse.close()
