"""Vidéos tutos de la page Guides (dépôt par un admin, lecture par tous ou admins seulement)."""
import os

from rest_framework import serializers, viewsets
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import TutoVideo

FORMATS = {".mp4", ".webm", ".mov", ".m4v"}
TAILLE_MAX = 500 * 1024 * 1024


def _est_admin(u):
    return u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"


class TutoVideoSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()
    taille = serializers.SerializerMethodField()

    class Meta:
        model = TutoVideo
        fields = ["id", "titre", "description", "fichier", "url", "taille", "pour_tous", "ordre", "date_ajout"]
        extra_kwargs = {"fichier": {"write_only": True}}

    def get_url(self, obj):
        return f"/media/{obj.fichier.name}" if obj.fichier else None

    def get_taille(self, obj):
        try:
            return obj.fichier.size
        except Exception:
            return None

    def validate_fichier(self, f):
        if os.path.splitext(f.name)[1].lower() not in FORMATS:
            raise serializers.ValidationError("Format vidéo attendu : MP4 (ou WEBM, MOV).")
        if f.size > TAILLE_MAX:
            raise serializers.ValidationError("Vidéo trop lourde (500 Mo maximum).")
        return f


class TutoVideoViewSet(viewsets.ModelViewSet):
    serializer_class = TutoVideoSerializer
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        qs = TutoVideo.objects.all()
        return qs if _est_admin(self.request.user) else qs.filter(pour_tous=True)

    def _refus(self):
        return Response({"detail": "Réservé aux administrateurs."}, status=403)

    def create(self, request, *a, **k):
        return super().create(request, *a, **k) if _est_admin(request.user) else self._refus()

    def perform_create(self, serializer):
        serializer.save(ajoute_par=self.request.user)

    def update(self, request, *a, **k):
        return super().update(request, *a, **k) if _est_admin(request.user) else self._refus()

    def partial_update(self, request, *a, **k):
        return super().partial_update(request, *a, **k) if _est_admin(request.user) else self._refus()

    def destroy(self, request, *a, **k):
        if not _est_admin(request.user):
            return self._refus()
        obj = self.get_object()
        obj.fichier.delete(save=False)
        obj.delete()
        return Response(status=204)


# ── Tutos vidéo officiels (docs/ROXGOLD_SITELIFE_TUTORIALS, HyperFrames + voix off FLORA) ───────
# Rendus en MP4 par le workflow « Tutos — rendre les vidéos » et publiés en Release « tutos-videos ».
# Le serveur les récupère UNE fois dans media/tutos/ ; nginx les sert ensuite (lecture fluide,
# avance rapide) sous /media/tutos/… : la provenance n'apparaît jamais.
from pathlib import Path

import requests
from django.conf import settings
from django.core.cache import cache
from rest_framework.decorators import api_view, permission_classes

DEPOT = os.environ.get("APK_DEPOT_GITHUB", "GARO21225/rzi-camp")
TAG_VIDEOS = "tutos-videos"
CATALOGUE = [
    ("T01", "Se connecter et prendre en main son espace", "Logging in and getting started"),
    ("T02", "Réaliser son Induction Camp", "Completing your Camp Induction"),
    ("T03", "Demander un voyage et suivre sa demande", "Requesting a trip and tracking your request"),
    ("T04", "Suivre son bus en direct", "Tracking your bus live"),
    ("T05", "Signaler un incident de maintenance", "Reporting a maintenance issue"),
    ("T07", "Repas et bar : mon QR, le menu, mon bon", "Meals and bar: my QR, the menu, my voucher"),
    ("T17", "Restauration : scanner les repas", "Catering: scanning meals"),
]


def _dossier_tutos():
    d = Path(settings.MEDIA_ROOT) / "tutos"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _assets_publies():
    """{nom: taille} des vidéos publiées dans la Release tutos-videos (cache 6 h ; {} si injoignable)."""
    d = cache.get("tutos_assets")
    if d is None:
        try:
            r = requests.get(f"https://api.github.com/repos/{DEPOT}/releases/tags/{TAG_VIDEOS}", timeout=15)
            d = {a["name"]: a["size"] for a in r.json().get("assets", [])} if r.status_code == 200 else {}
        except Exception:
            d = {}
        cache.set("tutos_assets", d, 6 * 3600 if d else 600)
    return d


def _a_telecharger(nom, publies):
    """Absente, ou re-rendue depuis (taille différente de la version publiée)."""
    f = _dossier_tutos() / nom
    if not f.exists():
        return True
    return nom in publies and f.stat().st_size != publies[nom]


def _manquants(publies=None):
    """Noms des vidéos officielles à (re)télécharger : absentes, ou re-rendues depuis (taille différente)."""
    publies = _assets_publies() if publies is None else publies
    noms = [f"{code}_{l}.mp4" for code, _, _ in CATALOGUE for l in ("fr", "en")]
    return [n for n in noms if _a_telecharger(n, publies) and (not publies or n in publies)]


def _telecharger_un(nom, attendu=0, fin=None):
    """Télécharge (ou REPREND, en-tête Range) une vidéo dans media/tutos/<nom>.part, puis la publie.
    S'arrête proprement à l'heure `fin` (time.monotonic) : la suite reprend au prochain passage.
    Renvoie "fini", "en_cours" ou "erreur"."""
    import time
    cible = _dossier_tutos() / nom
    part = cible.with_suffix(".part")
    deja = part.stat().st_size if part.exists() else 0
    if attendu and deja > attendu:          # fichier partiel incohérent : on recommence
        part.unlink(missing_ok=True); deja = 0
    entetes = {"Range": f"bytes={deja}-"} if deja else {}
    try:
        with requests.get(f"https://github.com/{DEPOT}/releases/download/{TAG_VIDEOS}/{nom}",
                          stream=True, timeout=60, headers=entetes) as r:
            if r.status_code == 200 and deja:   # le serveur ignore la reprise : repartir de zéro
                deja = 0
            elif r.status_code not in (200, 206):
                return "erreur"
            total = attendu or (deja + int(r.headers.get("Content-Length") or 0))
            with open(part, "ab" if deja else "wb") as f:
                for bloc in r.iter_content(1 << 16):
                    f.write(bloc)
                    if fin and time.monotonic() > fin:
                        return "en_cours"
        if total and part.stat().st_size != total:
            return "en_cours" if part.stat().st_size < total else "erreur"
        os.replace(part, cible)
        return "fini"
    except Exception:
        return "en_cours" if part.exists() else "erreur"


def avancer_telechargements(budget_s=45):
    """Appelé CHAQUE MINUTE par le planificateur (rzi_camp/asgi.py) : télécharge pendant au plus
    `budget_s` secondes puis s'arrête ; la minute suivante reprend où il en était (fichiers .part).
    Avant le 02/12/2026, tout se faisait d'un coup dans un fil d'un worker gunicorn : le worker,
    recyclé régulièrement, coupait le téléchargement (~400 Mo) et un verrou d'1 h empêchait de
    réessayer → les vidéos n'arrivaient jamais dans Guides."""
    import time
    publies = _assets_publies()
    manquants = _manquants(publies)
    if not manquants:
        return 0
    # Un seul téléchargement à la fois, tous workers confondus (deux écrivains sur le même .part = vidéo abîmée)
    if not cache.add("tutos_dl_verrou", 1, budget_s + 120):
        return 0
    try:
        fin = time.monotonic() + budget_s
        faits = 0
        for nom in manquants:
            if time.monotonic() > fin:
                break
            if _telecharger_un(nom, publies.get(nom, 0), fin) == "fini":
                faits += 1
        return faits
    finally:
        cache.delete("tutos_dl_verrou")


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def catalogue_tutos(request):
    manquants, liste = [], []
    publies = _assets_publies()
    for code, titre, titre_en in CATALOGUE:
        ligne = {"code": code, "titre": titre, "titre_en": titre_en}
        for langue in ("fr", "en"):
            nom = f"{code}_{langue}.mp4"
            pret = (_dossier_tutos() / nom).exists()
            ligne[f"url_{langue}"] = f"/media/tutos/{nom}" if pret else None   # l'ancienne reste lisible pendant la mise à jour
            if _a_telecharger(nom, publies) and (not publies or nom in publies):
                manquants.append(nom)
        liste.append(ligne)
    # Le téléchargement lui-même est fait par le planificateur (avancer_telechargements), par
    # morceaux qui reprennent : rien à lancer ici.
    total = len(liste) * 2
    prets = sum(1 for l in liste for k in ("url_fr", "url_en") if l[k])
    return Response({"tutos": liste, "en_preparation": prets < total, "prets": prets, "total": total})
