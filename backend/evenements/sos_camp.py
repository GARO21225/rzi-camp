"""Périmètre du camp tiré du SIG (carte de l'appli), pour savoir si une personne en SOS est AU CAMP.

Source, par ordre de préférence :
1. la clôture tracée dans le SIG (CheminCirculation « cloture ») quand elle forme une boucle fermée ;
2. sinon l'enveloppe de tout ce qui est cartographié (résidences, points d'intérêt, chemins),
   élargie d'une marge (MARGE_M) : une personne à quelques mètres d'un bâtiment est au camp.
Calculs en mètres sur une projection locale (précision largement suffisante à l'échelle d'un camp).
"""
import math

from django.core.cache import cache

MARGE_M = 150          # marge autour de l'enveloppe des bâtiments
FERMETURE_M = 40       # une clôture dont les extrémités sont à moins de 40 m est considérée fermée
CLE_CACHE = "sos_zone_camp_v1"


def _xy(lat, lng, lat0):
    return (lng * 111320 * math.cos(math.radians(lat0)), lat * 110540)


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _points_sig():
    from residences.models import Batiment, CheminCirculation, PointInteret
    pts = []

    def ajouter_geom(g):
        if not isinstance(g, dict):
            return
        def parcourir(c):
            if isinstance(c, (list, tuple)) and len(c) >= 2 and all(isinstance(v, (int, float)) for v in c[:2]):
                pts.append((float(c[1]), float(c[0])))       # GeoJSON = [lng, lat]
            elif isinstance(c, (list, tuple)):
                for x in c:
                    parcourir(x)
        parcourir(g.get("coordinates"))

    for lat, lng, g in Batiment.objects.values_list("latitude", "longitude", "geojson_geometry"):
        if g:
            ajouter_geom(g)
        elif lat and lng:
            pts.append((lat, lng))
    for lat, lng, g in PointInteret.objects.filter(actif=True).values_list("latitude", "longitude", "geojson_geometry"):
        if g:
            ajouter_geom(g)
        elif lat and lng:
            pts.append((lat, lng))
    for p in CheminCirculation.objects.filter(actif=True).values_list("points", flat=True):
        for c in p or []:
            if isinstance(c, (list, tuple)) and len(c) >= 2:
                pts.append((float(c[0]), float(c[1])))
    return [(a, b) for a, b in pts if -90 <= a <= 90 and -180 <= b <= 180]


def _cloture():
    """Plus grande boucle fermée tracée comme clôture, en [[lat, lng], …] — ou None."""
    from residences.models import CheminCirculation
    meilleure, aire_max = None, 0
    for p in CheminCirculation.objects.filter(actif=True, type_chemin="cloture").values_list("points", flat=True):
        p = [(float(c[0]), float(c[1])) for c in (p or []) if isinstance(c, (list, tuple)) and len(c) >= 2]
        if len(p) < 4:
            continue
        lat0 = p[0][0]
        xy = [_xy(a, b, lat0) for a, b in p]
        if _dist(xy[0], xy[-1]) > FERMETURE_M:
            continue
        aire = abs(sum(xy[i][0] * xy[i - 1][1] - xy[i - 1][0] * xy[i][1] for i in range(len(xy)))) / 2
        if aire > aire_max:
            meilleure, aire_max = p, aire
    return meilleure


def _enveloppe(pts):
    """Enveloppe convexe (chaîne monotone d'Andrew) en [[lat, lng], …]."""
    pts = sorted(set(pts), key=lambda p: (p[1], p[0]))
    if len(pts) < 3:
        return pts

    def croix(o, a, b):
        return (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1])
    bas, haut = [], []
    for p in pts:
        while len(bas) >= 2 and croix(bas[-2], bas[-1], p) <= 0:
            bas.pop()
        bas.append(p)
    for p in reversed(pts):
        while len(haut) >= 2 and croix(haut[-2], haut[-1], p) <= 0:
            haut.pop()
        haut.append(p)
    return bas[:-1] + haut[:-1]


def zone_camp(rafraichir=False):
    """{"source": "cloture"|"enveloppe"|None, "polygone": [[lat, lng], …], "marge_m": int}. En cache 10 min."""
    if not rafraichir:
        z = cache.get(CLE_CACHE)
        if z is not None:
            return z
    c = _cloture()
    if c:
        z = {"source": "cloture", "polygone": [list(p) for p in c], "marge_m": 30}
    else:
        env = _enveloppe(_points_sig())
        z = {"source": "enveloppe" if len(env) >= 3 else None, "polygone": [list(p) for p in env], "marge_m": MARGE_M}
    cache.set(CLE_CACHE, z, 600)
    return z


def _dans_polygone(pt, poly):
    x, y = pt
    dedans = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i - 1], poly[i]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            dedans = not dedans
    return dedans


def _dist_segment(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    if dx == dy == 0:
        return _dist(p, a)
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
    return _dist(p, (a[0] + t * dx, a[1] + t * dy))


def situer(lat, lng, zone=None):
    """{"au_camp": bool|None, "distance_camp_m": int|None} — None si le SIG ne permet pas de savoir."""
    if lat is None or lng is None:
        return {"au_camp": None, "distance_camp_m": None}
    zone = zone or zone_camp()
    poly = zone.get("polygone") or []
    if len(poly) < 3:
        return {"au_camp": None, "distance_camp_m": None}
    lat0 = poly[0][0]
    xy = [_xy(a, b, lat0) for a, b in poly]
    p = _xy(lat, lng, lat0)
    if _dans_polygone(p, xy):
        return {"au_camp": True, "distance_camp_m": 0}
    d = min(_dist_segment(p, xy[i - 1], xy[i]) for i in range(len(xy)))
    marge = zone.get("marge_m") or 0
    return {"au_camp": d <= marge, "distance_camp_m": 0 if d <= marge else int(round(d - marge))}


def libelle(situation):
    if situation["au_camp"] is None:
        return ""
    if situation["au_camp"]:
        return "au camp"
    d = situation["distance_camp_m"]
    return f"HORS du camp, à {d / 1000:.1f} km".replace(".", ",") if d >= 1000 else f"HORS du camp, à {d} m"
