"""Sorties en ville (23/12/2026) : lieux autour de la Guest House, itinéraires, retour à la Guest House.

Sources libres : lieux = OpenStreetMap (Overpass), itinéraires = OSRM. Ce sont des services partagés et gratuits, à
utiliser LÉGÈREMENT : les lieux sont copiés en base une fois par semaine (jamais redemandés à chaque ouverture) et un
itinéraire déjà calculé est gardé. La position d'une personne n'est ni enregistrée ni associée à son nom : seules les
deux coordonnées du trajet partent vers le service d'itinéraires, depuis le serveur."""
import datetime
import json
import logging
import math
import re
import urllib.parse
import urllib.request

from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from .models import BatimentGH, LieuSortieGH, OccupationGH

logger = logging.getLogger(__name__)

RAYON_M = 12_000
MAX_LIEUX = 1500
# Même principe que REZI : si le premier serveur public est saturé, on essaie le suivant
OVERPASS = ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter")
OSRM = ("https://router.project-osrm.org", "https://routing.openstreetmap.de/routed-car")
AGENT = {"User-Agent": "SiteLife/1.0 (application de residence)"}

ETIQUETTES = {
    "amenity": {"restaurant": "restaurant", "fast_food": "restaurant", "food_court": "restaurant", "bar": "maquis", "pub": "maquis", "nightclub": "loisir",
                "cafe": "cafe", "ice_cream": "cafe", "marketplace": "marche", "cinema": "loisir", "theatre": "loisir", "arts_centre": "loisir",
                "pharmacy": "sante", "hospital": "sante", "clinic": "sante", "bank": "banque", "atm": "banque"},
    "shop": {"supermarket": "supermarche", "mall": "supermarche", "department_store": "supermarche", "bakery": "cafe", "pastry": "cafe"},
    "tourism": {"hotel": "hotel", "guest_house": "hotel", "museum": "loisir", "gallery": "loisir", "zoo": "loisir", "theme_park": "loisir"},
    # Servent à la recherche (« Cocody », « Zone 4 »…), pas affichés comme lieux de sortie
    "place": dict.fromkeys(("city", "town", "village", "suburb", "quarter", "neighbourhood"), "quartier"),
    "leisure": {"bowling_alley": "loisir", "fitness_centre": "loisir", "beach_resort": "loisir", "water_park": "loisir"},
}


TITRE_ACCES = "🧭 Sorties en ville : accès ouvert"


def acces_sorties(user):
    """Admin Guest House, Super Admin, expatriés (case de la fiche personnel) et, AUTOMATIQUEMENT, tout agent de passage :
    séjour prévu ou en cours, ou voyage validé qui passe par la Guest House. L'accès s'arrête au départ confirmé."""
    from accounts.perimetres import est_admin_guesthouse
    from .notifications import est_expatrie, personnel_de
    if not (user and user.is_authenticated):
        return False
    p = personnel_de(user)
    return est_admin_guesthouse(user) or est_expatrie(p) or bool(
        p and OccupationGH.objects.filter(personnel=p, statut__in=("prevue", "en_cours")).exists()) or _en_transit(user)


def _en_transit(user):
    from residences.models import Demande
    from .views import transit_guesthouse
    j = timezone.localdate()
    for d in Demande.objects.filter(demandeur=user, type_demande="voyage", statut="validee", donnees__has_key="transit_guesthouse").order_by("-id")[:10]:
        t = transit_guesthouse(d)
        if t and t[1] and t[1] >= j:
            return True
    return False


def annoncer_acces(sejour):
    """Un agent de passage reçoit l'accès avec son séjour : on le lui dit, une fois (pas aux expatriés, qui l'ont toujours)."""
    from evenements.models import SimpleNotification
    from .notifications import est_expatrie
    p = sejour.personnel
    if not (p and p.user_id and p.user.is_active) or est_expatrie(p) or sejour.statut not in ("prevue", "en_cours"):
        return
    if OccupationGH.objects.filter(personnel=p, statut__in=("prevue", "en_cours")).exclude(pk=sejour.pk).exists():
        return
    SimpleNotification.objects.create(
        user=p.user, titre=TITRE_ACCES, type_notif="info",
        message="Pendant votre passage à la Guest House : restaurants, marchés, itinéraire et retour, dans le menu « Sorties en ville ».")


def guest_house(user=None):
    """Bâtiment où rentrer : celui où la personne loge s'il est placé sur la carte, sinon le premier qui l'est."""
    from .notifications import personnel_de
    places = BatimentGH.objects.filter(latitude__isnull=False, longitude__isnull=False).order_by("id")
    p = personnel_de(user) if user else None
    if p:
        b = places.filter(niveaux__appartements__occupations__personnel=p, niveaux__appartements__occupations__statut__in=("prevue", "en_cours")).first()
        if b:
            return b
    return places.first()


def distance(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def _json(url, donnees=None, delai=8):
    with urllib.request.urlopen(urllib.request.Request(url, data=donnees, headers=AGENT), timeout=delai) as r:   # noqa: S310 (adresses fixes)
        return json.loads(r.read().decode("utf-8"))


def _premier(serveurs, chemin, donnees=None, delai=8):
    for i, s in enumerate(serveurs):
        try:
            return _json(s + chemin, donnees, delai)
        except Exception:
            if i == len(serveurs) - 1:
                raise
            logger.info("Sorties : %s ne répond pas, serveur suivant", s)


# ── Lieux ──────────────────────────────────────────────────────────────────────────────────────
def categorie(tags):
    for cle, valeurs in ETIQUETTES.items():
        c = valeurs.get(tags.get(cle, ""))
        if c:
            return "maquis" if c == "restaurant" and re.search(r"\bmaquis\b|allocodrome", tags.get("name", ""), re.I) else c
    return None


def lire_lieux(reponse, centre):
    """Réponse Overpass → lieux nommés, sans doublon, du plus proche au plus loin."""
    out, vus = [], set()
    for e in reponse.get("elements", []):
        t = e.get("tags") or {}
        nom, c = (t.get("name:fr") or t.get("name") or "").strip()[:160], categorie(t)
        pos = e if "lat" in e else (e.get("center") or {})
        if not nom or not c or "lat" not in pos:
            continue
        cle = (nom.lower(), c, round(pos["lat"], 3), round(pos["lon"], 3))   # le même lieu dessiné en point ET en bâtiment
        if cle in vus:
            continue
        vus.add(cle)
        rue = " ".join(x for x in (t.get("addr:housenumber"), t.get("addr:street")) if x)
        out.append({"osm_id": f"{e['type'][0]}{e['id']}", "nom": nom, "categorie": c, "latitude": pos["lat"], "longitude": pos["lon"],
                    "adresse": ", ".join(x for x in (rue, t.get("addr:suburb") or t.get("addr:quarter"), t.get("addr:city")) if x)[:200],
                    "telephone": (t.get("phone") or t.get("contact:phone") or "")[:60], "horaires": (t.get("opening_hours") or "")[:200]})
    out.sort(key=lambda x: distance(centre, (x["latitude"], x["longitude"])))
    return out[:MAX_LIEUX]


def actualiser_lieux():
    """Copie les lieux autour de la Guest House. Un lieu corrigé à la main, masqué ou recommandé n'est jamais écrasé.
    Réponse vide ou service en panne : on garde ce qu'on a. Renvoie le nombre de lieux reçus."""
    b = guest_house()
    if not b:
        return 0
    centre = (b.latitude, b.longitude)
    autour = f"(around:{RAYON_M},{centre[0]:.6f},{centre[1]:.6f})"
    req = "[out:json][timeout:40];(" + "".join(f'nwr["{k}"~"^({"|".join(v)})$"]["name"]{autour};' for k, v in ETIQUETTES.items()) + ");out center tags 4000;"
    reponse = _premier(OVERPASS, "", urllib.parse.urlencode({"data": req}).encode(), 50)
    lieux = lire_lieux(reponse, centre)
    if not lieux:
        return 0
    maintenant = timezone.now()
    with transaction.atomic():
        connus = {x.osm_id: x for x in LieuSortieGH.objects.filter(osm_id__isnull=False)}
        for d in lieux:
            x = connus.get(d["osm_id"])
            if x is None:
                LieuSortieGH.objects.create(vu_le=maintenant, **d)
            else:
                LieuSortieGH.objects.filter(pk=x.pk).update(vu_le=maintenant, **({} if x.modifie else d))
        # Réponse coupée en route (« remark ») ou anormalement courte : on ajoute, on n'efface rien
        if reponse.get("remark") or len(lieux) < len(connus) / 2:
            logger.warning("Sorties : réponse incomplète (%s lieux pour %s connus), aucun lieu retiré", len(lieux), len(connus))
            connus = None
        # Disparus d'OpenStreetMap (fermés) ou d'un ancien emplacement : retirés, sauf ceux que l'admin a touchés
        if connus is not None:
            LieuSortieGH.objects.filter(osm_id__isnull=False, modifie=False, recommande=False, vu_le__lt=maintenant).delete()
    _distances_par_la_route(centre)
    return len(lieux)


def _distances_par_la_route(centre):
    """Distance et durée réelles depuis la Guest House, 90 lieux par appel. En échec : laissé vide (jamais estimé)."""
    lieux = sorted(LieuSortieGH.objects.filter(actif=True).exclude(categorie="quartier"), key=lambda x: distance(centre, (x.latitude, x.longitude)))[:900]
    for i in range(0, len(lieux), 90):
        lot = lieux[i:i + 90]
        points = ";".join(f"{lng:.6f},{lat:.6f}" for lat, lng in [centre, *((x.latitude, x.longitude) for x in lot)])
        try:
            r = _premier(OSRM, f"/table/v1/driving/{points}?sources=0&annotations=distance,duration", delai=15)
        except Exception:
            logger.warning("_distances_par_la_route : échec ignoré (non bloquant)", exc_info=True)
            return
        for x, m, s in zip(lot, r["distances"][0][1:], r["durations"][0][1:]):
            if m is not None and s is not None:
                LieuSortieGH.objects.filter(pk=x.pk).update(distance_m=round(m), duree_s=round(s))


def actualiser_si_besoin():
    """Planificateur (asgi.py) : une mise à jour par semaine ; après un échec, nouvel essai une heure plus tard."""
    b = guest_house()
    if not b:
        return 0
    dernier = LieuSortieGH.objects.filter(vu_le__isnull=False).order_by("-vu_le").values_list("vu_le", flat=True).first()
    if dernier and dernier > timezone.now() - datetime.timedelta(days=7):
        return 0
    if not cache.add("gh_sorties_essai", 1, 3600):
        return 0
    return actualiser_lieux()


# ── Itinéraire ─────────────────────────────────────────────────────────────────────────────────
def itineraire(de, vers):
    """{source: 'route', distance_m, duree_s, trace, etapes} ; service en panne → {source: 'droite'} : ligne droite, sans durée.
    Les étapes sont des manœuvres brutes : l'écran compose la phrase, en français ou en anglais (utils/sorties.js)."""
    cle = "gh_itineraire_%.4f_%.4f_%.4f_%.4f" % (*de, *vers)
    connu = cache.get(cle)
    if connu:
        return connu
    try:
        r = _premier(OSRM, f"/route/v1/driving/{de[1]:.6f},{de[0]:.6f};{vers[1]:.6f},{vers[0]:.6f}?overview=full&geometries=geojson&steps=true", delai=7)["routes"][0]
        res = {"source": "route", "distance_m": round(r["distance"]), "duree_s": round(r["duration"]),
               "trace": [[round(y, 5), round(x, 5)] for x, y in r["geometry"]["coordinates"]],
               "etapes": [{"genre": e["maneuver"]["type"], "sens": e["maneuver"].get("modifier", ""), "sortie": e["maneuver"].get("exit"),
                           "rue": (e.get("name") or "").strip(), "distance_m": round(e["distance"]), "point": e["maneuver"]["location"][::-1]}
                          for leg in r["legs"] for e in leg["steps"] if not (e["maneuver"]["type"] == "new name")]}
        cache.set(cle, res, 24 * 3600)
        return res
    except Exception:
        logger.warning("itineraire : échec ignoré (non bloquant)", exc_info=True)
        return {"source": "droite", "distance_m": round(distance(de, vers)), "duree_s": None, "trace": [list(de), list(vers)], "etapes": []}
