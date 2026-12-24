"""Sorties en ville (23/12/2026) : lieux autour de la Guest House, itinéraires, retour à la Guest House.

Lieux : d'abord le fichier livré avec l'application (donnees/lieux_ci.json.gz, Overture Maps, lieux réels de Côte d'Ivoire),
donc disponibles sans aucun service extérieur ; OpenStreetMap (Overpass) complète quand il répond. Avant le 23/12/2026 tout
dépendait d'Overpass, qui refuse souvent les serveurs : la liste restait vide.

Sources libres : lieux = Overture Maps et OpenStreetMap, itinéraires = OSRM. Ce sont des services partagés et gratuits, à
utiliser LÉGÈREMENT : les lieux sont copiés en base une fois par semaine (jamais redemandés à chaque ouverture) et un
itinéraire déjà calculé est gardé. La position d'une personne n'est ni enregistrée ni associée à son nom : seules les
deux coordonnées du trajet partent vers le service d'itinéraires, depuis le serveur."""
import datetime
import gzip
import json
import logging
import math
import pathlib
import re
import time
import urllib.parse
import urllib.request

from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from .models import BatimentGH, LieuSortieGH, OccupationGH, ZoneSortieGH

logger = logging.getLogger(__name__)

RAYON_M = 12_000
MAX_LIEUX = 1500
LOIN_M = 150_000    # près du camp, les premiers lieux connus sont à plus de 20 km : on montre les plus proches
SUFFISANT = 15      # lieux connus autour de la personne : inutile d'attendre OpenStreetMap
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
        p and OccupationGH.tous.filter(personnel=p, statut__in=("prevue", "en_cours")).exists()) or _en_transit(user)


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


def maisons(user=None):
    """(Guest Houses placées sur la carte, celle où la personne loge ou None). Il peut y en avoir plusieurs."""
    from .notifications import personnel_de
    places = list(BatimentGH.objects.filter(actif=True, latitude__isnull=False, longitude__isnull=False).order_by("id"))
    p = personnel_de(user) if user else None
    sejours = OccupationGH.objects.filter(personnel=p, statut__in=("prevue", "en_cours")).order_by("statut", "date_arrivee") if p else []   # « en_cours » d'abord
    for pk in sejours.values_list("appartement__niveau__batiment", flat=True) if p else []:
        m = next((x for x in places if x.pk == pk), None)
        if m:
            return places, m
    return places, None


def mon_hotel(user):
    """L'hôtel où la personne dort (ou dormira) s'il est placé sur la carte : on rentre là, pas à la Guest House."""
    from .logement import sejours_ouverts
    from .notifications import personnel_de
    p = personnel_de(user)
    o = sejours_ouverts(p).first() if p else None
    if not o or not o.hotel or o.hotel_lat is None or o.hotel_lng is None:
        return None
    return {"id": -o.pk, "nom": o.hotel_nom, "latitude": o.hotel_lat, "longitude": o.hotel_lng, "mienne": True, "hotel": True}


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


def pres_de(centre, rayon=RAYON_M):
    """Lieux à moins de `rayon` mètres (carré en base, puis distance exacte)."""
    dlat = rayon / 110_000
    dlng = dlat / max(.2, math.cos(math.radians(centre[0])))
    qs = LieuSortieGH.objects.filter(latitude__range=(centre[0] - dlat, centre[0] + dlat), longitude__range=(centre[1] - dlng, centre[1] + dlng))
    return [x for x in qs if distance(centre, (x.latitude, x.longitude)) <= rayon]


FICHIER = pathlib.Path(__file__).parent / "donnees" / "lieux_ci.json.gz"
VERSION_FICHIER = "fichier_overture_2026-12-16"      # à changer avec le fichier : il est alors rechargé une fois


def _plat(nom):
    from .import_tableau import normaliser
    return normaliser(nom)


def semer_lieux():
    """Charge le fichier livré avec l'application, une seule fois par version. Un lieu corrigé, masqué ou recommandé par
    l'admin n'est jamais écrasé ; un lieu déjà connu par OpenStreetMap n'est pas ajouté en double."""
    charge = ZoneSortieGH.objects.filter(cle=VERSION_FICHIER)
    if charge.exists():
        return 0
    if not cache.add("gh_semer_lieux", 1, 120):      # un autre appel charge déjà : on attend qu'il ait fini (2 à 3 s)
        for _ in range(16):
            time.sleep(.5)
            if charge.exists():
                break
        return 0
    try:
        lieux = json.loads(gzip.decompress(FICHIER.read_bytes()))["lieux"]
        maintenant, connus, osm = timezone.now(), {}, {}
        for x in LieuSortieGH.objects.only("id", "osm_id", "nom", "latitude", "longitude", "modifie", "recommande"):
            if (x.osm_id or "").startswith("v"):
                connus[x.osm_id] = x
            else:
                osm.setdefault(_plat(x.nom), []).append((x.latitude, x.longitude))
        neufs, vus = [], set()
        with transaction.atomic():
            for i, nom, cat, lat, lng, adresse, tel in lieux:
                cle, d = f"v{i}", {"nom": nom, "categorie": cat, "latitude": lat, "longitude": lng, "adresse": adresse, "telephone": tel}
                vus.add(cle)
                if cle in connus:
                    if not connus[cle].modifie:
                        LieuSortieGH.objects.filter(pk=connus[cle].pk).update(vu_le=maintenant, **d)
                elif not any(distance((lat, lng), p) < 300 for p in osm.get(_plat(nom), [])):
                    neufs.append(LieuSortieGH(osm_id=cle, vu_le=maintenant, **d))
            LieuSortieGH.objects.bulk_create(neufs, batch_size=1000)
            LieuSortieGH.objects.filter(pk__in=[x.pk for k, x in connus.items() if k not in vus and not x.modifie and not x.recommande]).delete()
            ZoneSortieGH.objects.update_or_create(cle=VERSION_FICHIER)
        return len(neufs)
    finally:
        cache.delete("gh_semer_lieux")


def requete_lieux(centre, delai=50):
    autour = f"(around:{RAYON_M},{centre[0]:.6f},{centre[1]:.6f})"
    return f"[out:json][timeout:{delai - 10}];(" + "".join(f'nwr["{k}"~"^({"|".join(v)})$"]["name"]{autour};' for k, v in ETIQUETTES.items()) + ");out center tags 4000;"


def copier_lieux(centre, delai=50, serveurs=OVERPASS):
    """Copie les lieux d'OpenStreetMap autour de `centre`. Renvoie le nombre de lieux reçus."""
    return garder_lieux(_premier(serveurs, "", urllib.parse.urlencode({"data": requete_lieux(centre, delai)}).encode(), delai), centre)


def garder_lieux(reponse, centre):
    """Un lieu corrigé à la main, masqué ou recommandé n'est jamais écrasé. Réponse vide : on garde ce qu'on a."""
    lieux = lire_lieux(reponse, centre)
    if not lieux:
        return 0
    maintenant = timezone.now()
    with transaction.atomic():
        connus = {x.osm_id: x for x in LieuSortieGH.objects.filter(osm_id__in=[d["osm_id"] for d in lieux])}
        proches = pres_de(centre)
        ici = [x for x in proches if (x.osm_id or "")[:1] in ("n", "w", "r")]      # « v… » = fichier livré avec l'application
        fichier = {}
        for x in proches:
            if (x.osm_id or "").startswith("v"):
                fichier.setdefault(_plat(x.nom), []).append((x.latitude, x.longitude))
        for d in lieux:
            x = connus.get(d["osm_id"])
            if x is None:
                if any(distance((d["latitude"], d["longitude"]), p) < 300 for p in fichier.get(_plat(d["nom"]), [])):
                    continue      # le même lieu, déjà connu par le fichier
                LieuSortieGH.objects.create(vu_le=maintenant, **d)
            else:
                LieuSortieGH.objects.filter(pk=x.pk).update(vu_le=maintenant, **({} if x.modifie else d))
        # Réponse coupée en route (« remark »), pleine ou anormalement courte : on ajoute, on n'efface rien
        if reponse.get("remark") or len(lieux) >= MAX_LIEUX or len(lieux) < len(ici) / 2:
            logger.warning("Sorties : réponse incomplète (%s lieux pour %s connus), aucun lieu retiré", len(lieux), len(ici))
        else:   # disparus d'OpenStreetMap (fermés), DANS cette zone : retirés, sauf ceux que l'admin a touchés
            LieuSortieGH.objects.filter(pk__in=[x.pk for x in ici], modifie=False, recommande=False, vu_le__lt=maintenant).delete()
    return len(lieux)


def actualiser_lieux():
    """Lieux autour de chaque Guest House, avec leur distance par la route."""
    return sum(_actualiser_maison(b) for b in maisons()[0])


def _cle_maison(b):
    return f"maison{b.pk}_{b.latitude:.3f}_{b.longitude:.3f}"   # déplacée = à recharger


def _actualiser_maison(b, **options):
    centre = (b.latitude, b.longitude)
    if any(x.distance_m is None for x in pres_de(centre) if x.actif and x.categorie != "quartier"):
        _distances_par_la_route(centre)      # les lieux du fichier n'attendent pas OpenStreetMap
    return _fini(b, copier_lieux(centre, **options))


def _fini(b, n):
    if n:
        ZoneSortieGH.objects.update_or_create(cle=_cle_maison(b))
        _distances_par_la_route((b.latitude, b.longitude))
    return n


# OpenStreetMap refuse souvent les adresses de serveurs, rarement celle d'un téléphone (24/12/2026, Edgar : « le service des lieux ne
# répond pas »). Bouton « Mettre à jour » : le serveur essaie une fois ; refusé, c'est le téléphone de l'administrateur qui interroge
# OpenStreetMap (position de la Guest House seulement) et nous renvoie la réponse, contrôlée et enregistrée par le même code.
def actualiser_ou_deleguer():
    """(lieux reçus, [Guest Houses à lire depuis le téléphone])"""
    recus, a_lire = 0, []
    for b in maisons()[0]:
        try:
            recus += _actualiser_maison(b, delai=20, serveurs=OVERPASS[:1])
        except Exception:
            logger.warning("Sorties : OpenStreetMap refuse le serveur, le téléphone prend le relais", exc_info=True)
            a_lire.append({"maison": b.pk, "nom": b.nom, "serveurs": OVERPASS, "requete": requete_lieux((b.latitude, b.longitude))})
    return recus, a_lire


def recevoir_lieux(b, reponse):
    """Réponse d'OpenStreetMap lue par le téléphone. Illisible ou hors de la zone demandée : ValueError, rien ne change."""
    centre = (b.latitude, b.longitude)
    if not isinstance(reponse, dict) or not isinstance(reponse.get("elements"), list) or len(reponse["elements"]) > 5000:
        raise ValueError("réponse illisible")
    for e in reponse["elements"]:
        try:
            pos = e if "lat" in e else e.get("center") or {}
            ici = e["type"] in ("node", "way", "relation") and int(e["id"]) and all(isinstance(v, str) for v in (e.get("tags") or {}).values())
            if not ici or ("lat" in pos and distance(centre, (float(pos["lat"]), float(pos["lon"]))) > RAYON_M + 3000):
                raise ValueError("élément hors zone")
        except (AttributeError, KeyError, TypeError) as x:
            raise ValueError("élément illisible") from x
    return _fini(b, garder_lieux(reponse, (b.latitude, b.longitude)))


def lieux_autour(point):
    """Lieux autour de la PERSONNE (Edgar, 23/12/2026 : « de ma position on peut calculer »), même sans Guest House placée.
    Le service des lieux ne reçoit que le centre arrondi d'un carré de 11 km, jamais la position exacte.
    Renvoie (lieux, état) ; état : ok | en_cours (un autre chargement tourne) | panne."""
    semer_lieux()
    connus = pres_de(point, RAYON_M + 8000)
    if sum(1 for x in connus if x.categorie != "quartier") >= SUFFISANT:      # réponse immédiate, aucun service extérieur
        return connus, "ok"
    centre = (round(point[0], 1), round(point[1], 1))
    cle, etat = f"{centre[0]:.1f}_{centre[1]:.1f}", "ok"
    loin = sorted((x for x in pres_de(point, LOIN_M) if x.actif and x.categorie != "quartier"), key=lambda x: distance(point, (x.latitude, x.longitude)))[:40]
    if loin:      # réponse immédiate là aussi ; OpenStreetMap complétera la zone en arrière-plan (actualiser_si_besoin)
        voulues = cache.get("gh_zones_voulues") or []
        if cle not in voulues:
            cache.set("gh_zones_voulues", [*voulues, cle][-20:], 7 * 86400)
        return list({x.pk: x for x in [*connus, *loin]}.values()), "ok"
    if not ZoneSortieGH.objects.filter(cle=cle, vu_le__gt=timezone.now() - datetime.timedelta(days=30)).exists():
        if cache.get(f"gh_zone_panne_{cle}"):
            etat = "panne"
        elif not cache.add("gh_zone_chargement", 1, 60):   # un seul chargement à la fois : l'appel peut être long
            etat = "en_cours"
        else:
            try:
                copier_lieux(centre, delai=25, serveurs=OVERPASS[:2])
                ZoneSortieGH.objects.update_or_create(cle=cle)
            except Exception:
                logger.warning("lieux_autour : service des lieux en échec (non bloquant)", exc_info=True)
                cache.set(f"gh_zone_panne_{cle}", 1, 120)
                etat = "panne"
            finally:
                cache.delete("gh_zone_chargement")
    return pres_de(point, RAYON_M + 8000), etat


# « hyper marché soccoce » : un mot de la recherche peut désigner le TYPE de lieu au lieu de son nom
TYPES_CHERCHES = {"hyper": ("supermarche",), "super": ("supermarche",), "hypermarche": ("supermarche",), "supermarche": ("supermarche",), "superette": ("supermarche",), "magasin": ("supermarche",),
                  "marche": ("marche", "supermarche"), "resto": ("restaurant", "maquis"), "restaurant": ("restaurant", "maquis"), "maquis": ("maquis",), "bar": ("maquis",), "boulangerie": ("cafe",),
                  "patisserie": ("cafe",), "cafe": ("cafe",), "hotel": ("hotel",), "residence": ("hotel",), "cinema": ("loisir",), "pharmacie": ("sante",), "clinique": ("sante",), "hopital": ("sante",),
                  "banque": ("banque",), "gab": ("banque",), "distributeur": ("banque",)}


def _mots(texte):
    """Sans accents ni ponctuation, lettres doublées réduites : « Soccocé » et « Sococé » s'écrivent pareil."""
    return re.sub(r"([a-z])\1+", r"\1", re.sub(r"[^a-z0-9]+", " ", _plat(texte))).strip()


def _fautes(a, b, maxi):
    """Nombre de lettres à changer pour passer de a à b, arrêté au-delà de maxi."""
    if abs(len(a) - len(b)) > maxi:
        return maxi + 1
    avant = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        ligne = [i]
        for k, y in enumerate(b, 1):
            ligne.append(min(avant[k] + 1, ligne[k - 1] + 1, avant[k - 1] + (x != y)))
        if min(ligne) > maxi:
            return maxi + 1
        avant = ligne
    return avant[-1]


def _ressemble(mot, nom):
    maxi = 0 if len(mot) < 4 else 1 if len(mot) < 7 else 2
    return maxi and any(_fautes(mot, m, maxi) <= maxi or _fautes(mot, m[:len(mot)], maxi) <= maxi for m in nom.split() if len(m) >= 4)


def chercher(texte, point=None):
    """Lieux et quartiers de tout le pays. Chaque mot doit être dans le nom ou l'adresse, ou désigner le type du lieu ; si rien ne
    convient, on accepte une faute de frappe. Le nom exact d'abord, puis du plus proche au plus loin."""
    recherche = _mots(texte)
    if len(recherche) < 2:
        return []
    colle, tous = recherche.replace(" ", ""), []
    for pk, nom, adresse, cat, lat, lng in LieuSortieGH.objects.filter(actif=True).values_list("pk", "nom", "adresse", "categorie", "latitude", "longitude"):
        n = _mots(nom)
        tous.append((pk, n, f"{n} {_mots(adresse)}", cat, (lat, lng)))

    def note(x, fautes):
        """Points de pénalité, ou None : 0 = tout est dans le nom."""
        _, n, partout, cat, _p = x
        if len(colle) >= 4 and colle in n.replace(" ", ""):
            return 0
        total, nomme = 0, False
        for m in recherche.split():
            if m in partout:
                total, nomme = total + (m not in n), True
            elif cat in TYPES_CHERCHES.get(m, ()):
                total += 1
            elif fautes and _ressemble(m, n):
                total, nomme = total + 3, True
            else:
                return None
        # « hyper marché » seul : tous les supermarchés ; avec un nom, il faut que le nom soit reconnu
        return total if nomme or all(m in TYPES_CHERCHES for m in recherche.split()) else None

    for fautes in (False, True):
        l = [(note(x, fautes), x) for x in tous]
        l = [(k, x) for k, x in l if k is not None]
        if l:
            break
    l.sort(key=lambda t: (t[1][1] != recherche, t[0], distance(point, t[1][4]) if point else 0, t[1][1]))
    ordre = [x[0] for _, x in l[:60]]
    fiches = LieuSortieGH.objects.in_bulk(ordre)
    return [fiches[pk] for pk in ordre if pk in fiches]


def _distances_par_la_route(centre):
    """Distance et durée réelles depuis la Guest House LA PLUS PROCHE du lieu, 90 lieux par appel. En échec : laissé vide (jamais estimé)."""
    autres = [(m.latitude, m.longitude) for m in maisons()[0] if (m.latitude, m.longitude) != tuple(centre)]
    lieux = sorted((x for x in pres_de(centre, RAYON_M + 8000) if x.actif and x.categorie != "quartier"
                    and all(distance(centre, (x.latitude, x.longitude)) <= distance(a, (x.latitude, x.longitude)) for a in autres)), key=lambda x: distance(centre, (x.latitude, x.longitude)))[:900]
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
    semer_lieux()
    for b in maisons()[0]:
        if ZoneSortieGH.objects.filter(cle=_cle_maison(b), vu_le__gt=timezone.now() - datetime.timedelta(days=7)).exists():
            continue
        if cache.add(f"gh_sorties_essai_{_cle_maison(b)}", 1, 3600):
            return _actualiser_maison(b)   # une seule par passage ; la suivante au prochain
    for cle in cache.get("gh_zones_voulues") or []:      # zones pauvres en lieux où quelqu'un s'est trouvé
        if not ZoneSortieGH.objects.filter(cle=cle, vu_le__gt=timezone.now() - datetime.timedelta(days=30)).exists() and cache.add(f"gh_sorties_essai_{cle}", 1, 6 * 3600):
            n = copier_lieux(tuple(float(x) for x in cle.split("_")))
            ZoneSortieGH.objects.update_or_create(cle=cle)
            return n
    return 0


# ── Itinéraire ─────────────────────────────────────────────────────────────────────────────────
def itineraire(de, vers):
    """{source: 'route', distance_m, duree_s, trace, etapes} ; service en panne → None.
    Jamais de ligne droite (Edgar, 23/12/2026) : l'écran interroge alors lui-même le service (utils/itineraire.js).
    Les étapes sont des manœuvres brutes : l'écran compose la phrase, en français ou en anglais (utils/sorties.js)."""
    cle = "gh_itineraire_%.4f_%.4f_%.4f_%.4f" % (*de, *vers)
    connu = cache.get(cle)
    if connu:
        return connu
    try:
        r = _premier(OSRM, f"/route/v1/driving/{de[1]:.6f},{de[0]:.6f};{vers[1]:.6f},{vers[0]:.6f}?overview=full&geometries=geojson&steps=true", delai=6)["routes"][0]
        res = {"source": "route", "distance_m": round(r["distance"]), "duree_s": round(r["duration"]),
               "trace": [[round(y, 5), round(x, 5)] for x, y in r["geometry"]["coordinates"]],
               "etapes": [{"genre": e["maneuver"]["type"], "sens": e["maneuver"].get("modifier", ""), "sortie": e["maneuver"].get("exit"),
                           "rue": (e.get("name") or "").strip(), "distance_m": round(e["distance"]), "point": e["maneuver"]["location"][::-1]}
                          for leg in r["legs"] for e in leg["steps"] if not (e["maneuver"]["type"] == "new name")]}
        cache.set(cle, res, 24 * 3600)
        return res
    except Exception:
        logger.warning("itineraire : échec ignoré (non bloquant)", exc_info=True)
        return None
