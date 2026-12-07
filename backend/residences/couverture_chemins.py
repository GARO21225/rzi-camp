"""Couverture du réseau de chemins du camp (07/12/2026) : quels bâtiments sont loin de tout chemin
praticable tracé ? Le guidage SOS et l'itinéraire à pied y passent à vol d'oiseau."""
import math

from .models import Batiment, CheminCirculation

NON_PRATICABLES = ("cloture", "talus")


def _xy(lat, lng, lat0):
    """Projection locale en mètres (précise à l'échelle d'un camp)."""
    return (math.radians(lng) * 6371000 * math.cos(math.radians(lat0)), math.radians(lat) * 6371000)


def _dist_segment(p, a, b):
    ax, ay = a; bx, by = b; px, py = p
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    t = 0 if l2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def couverture(seuil=30):
    chemins = [pts for pts in CheminCirculation.objects.filter(actif=True).exclude(type_chemin__in=NON_PRATICABLES)
               .values_list("points", flat=True) if pts and len(pts) >= 2]
    bats = list(Batiment.objects.filter(latitude__isnull=False, longitude__isnull=False)
                .values("id", "residence", "bloc", "latitude", "longitude"))
    if not bats:
        return {"seuil_m": seuil, "chemins": len(chemins), "batiments": 0, "couverts": 0, "pourcentage": None, "loin": []}
    lat0 = sum(b["latitude"] for b in bats) / len(bats)
    segments = []
    for pts in chemins:
        xy = [_xy(p[0], p[1], lat0) for p in pts if isinstance(p, (list, tuple)) and len(p) >= 2]
        segments += list(zip(xy, xy[1:]))
    loin = []
    for b in bats:
        p = _xy(b["latitude"], b["longitude"], lat0)
        d = min((_dist_segment(p, a, c) for a, c in segments), default=None)
        if d is None or d > seuil:
            loin.append({"id": b["id"], "residence": b["residence"], "bloc": b["bloc"],
                         "distance_m": None if d is None else round(d)})
    loin.sort(key=lambda x: -(x["distance_m"] or 10 ** 9))
    couverts = len(bats) - len(loin)
    return {"seuil_m": seuil, "chemins": len(chemins), "batiments": len(bats), "couverts": couverts,
            "pourcentage": round(100 * couverts / len(bats)), "loin": loin[:300]}
