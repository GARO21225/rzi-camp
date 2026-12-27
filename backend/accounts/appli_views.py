"""Téléchargement de l'appli Android depuis NOTRE serveur (demande d'Edgar, 02/12/2026) : le lien
partagé au personnel ne montre plus la provenance (GitHub). Le serveur récupère la dernière APK
publiée par la construction (Release GitHub), la garde en cache dans media/appli/ et la sert sous
le nom SiteLife.apk. Lien public : /telecharger/android (nginx → /api/appli/android/)."""
import base64
import io
import os
import tempfile
from pathlib import Path

import qrcode
import requests
from django.conf import settings
from django.core.cache import cache
from django.http import FileResponse, JsonResponse, HttpResponse
from django.views.decorators.http import require_GET
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

DEPOT = os.environ.get("APK_DEPOT_GITHUB", "GARO21225/rzi-camp")
NOM_ASSET = "RoxgoldSiteLife.apk"


def _dossier():
    d = Path(settings.MEDIA_ROOT) / "appli"
    d.mkdir(parents=True, exist_ok=True)
    return d


def derniere_version():
    """{'tag', 'url', 'taille', 'date'} de la dernière APK publiée (mis en cache 10 min)."""
    info = cache.get("apk_derniere_version")
    if info:
        return info
    try:
        r = requests.get(f"https://api.github.com/repos/{DEPOT}/releases/latest", timeout=10,
                         headers={"Accept": "application/vnd.github+json"})
        r.raise_for_status()
        d = r.json()
        asset = next(a for a in d.get("assets", []) if a.get("name") == NOM_ASSET)
        info = {"tag": d["tag_name"], "url": asset["browser_download_url"], "taille": asset.get("size"),
                "date": d.get("published_at")}
        cache.set("apk_derniere_version", info, 600)
        return info
    except Exception:
        return None


def _fichier_local(info):
    """Chemin de l'APK en cache local (téléchargée une seule fois par version)."""
    chemin = _dossier() / f"{info['tag']}.apk"
    if chemin.exists() and chemin.stat().st_size > 0:
        return chemin
    if not cache.add(f"apk_telechargement_{info['tag']}", 1, 300):   # un seul téléchargement à la fois
        return None
    tmp = None
    try:
        with requests.get(info["url"], stream=True, timeout=60) as r:
            r.raise_for_status()
            attendu = int(info.get("taille") or r.headers.get("Content-Length") or 0)
            with tempfile.NamedTemporaryFile(dir=_dossier(), delete=False, suffix=".part") as tmp:
                for bloc in r.iter_content(1 << 16):
                    tmp.write(bloc)
        # Connexion coupée : une APK tronquée en cache = « paquet non valide » pour TOUT le monde
        if attendu and os.path.getsize(tmp.name) != attendu:
            raise IOError("APK téléchargée incomplète")
        os.replace(tmp.name, chemin)
        for ancien in _dossier().glob("*.apk"):           # garder seulement la version courante
            if ancien != chemin:
                ancien.unlink(missing_ok=True)
        return chemin
    except Exception:
        if tmp is not None:
            try:
                os.unlink(tmp.name)
            except OSError:
                pass
        raise
    finally:
        cache.delete(f"apk_telechargement_{info['tag']}")


def _plus_recent_local():
    apks = sorted(_dossier().glob("*.apk"), key=lambda p: p.stat().st_mtime, reverse=True)
    return apks[0] if apks else None


@require_GET
def telecharger_android(request):
    info = derniere_version()
    try:
        chemin = _fichier_local(info) if info else None
    except Exception:          # GitHub coupé en plein téléchargement : pas d'erreur 500
        chemin = None
    chemin = chemin or _plus_recent_local()      # GitHub injoignable : on sert la dernière connue
    if not chemin:
        return HttpResponse("Application momentanément indisponible, réessayez dans une minute.",
                            status=503, content_type="text/plain; charset=utf-8")
    r = FileResponse(open(chemin, "rb"), as_attachment=True, filename="SiteLife.apk",
                     content_type="application/vnd.android.package-archive")
    r["Cache-Control"] = "no-cache"
    return r


@require_GET
def info_android(request):
    info = derniere_version() or {}
    tag = info.get("tag", "")
    version = tag.replace("android-v", "").split("-build")[0] if tag else ""
    return JsonResponse({"version": version, "taille": info.get("taille"), "date": info.get("date")})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def image_qr(request):
    """Image d'un QR code fabriquée ICI (25/12/2026) : l'écran Réservations envoyait le nom du chauffeur et les horaires à un site
    extérieur pour l'obtenir."""
    texte = str(request.data.get("texte") or "")
    if not texte or len(texte) > 1000:
        return Response({"error": "Texte vide ou trop long."}, status=400)
    f = io.BytesIO()
    qrcode.make(texte, box_size=6, border=2).save(f, "PNG")
    return Response({"image": "data:image/png;base64," + base64.b64encode(f.getvalue()).decode()})
