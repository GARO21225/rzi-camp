"""Heure d'arrivée estimée d'un voyage déclaré par un expatrié.

Calculée UNIQUEMENT quand la personne a saisi assez d'informations : date, heure d'embarquement,
fuseau horaire du lieu d'embarquement et durée du trajet. Rien n'est deviné (pas de base de vols).
Résultat exprimé dans le fuseau du camp (settings.TIME_ZONE, Africa/Abidjan) et dans celui de départ.
"""
import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings

# Fuseaux proposés dans le formulaire (lieux d'origine courants des expatriés) ; tout nom IANA est accepté.
FUSEAUX_COURANTS = [
    ("Africa/Abidjan", "Côte d'Ivoire, Burkina Faso, Ghana, Mali, Sénégal (UTC+0)"),
    ("Europe/London", "Royaume-Uni (UTC+0 / +1 l'été)"),
    ("Europe/Paris", "France, Belgique, Suisse (UTC+1 / +2 l'été)"),
    ("Africa/Lagos", "Nigeria, Cameroun (UTC+1)"),
    ("Africa/Johannesburg", "Afrique du Sud (UTC+2)"),
    ("Africa/Casablanca", "Maroc"),
    ("Asia/Dubai", "Émirats (UTC+4)"),
    ("America/Toronto", "Canada Est (UTC-5 / -4 l'été)"),
    ("America/Vancouver", "Canada Ouest (UTC-8 / -7 l'été)"),
    ("Australia/Perth", "Australie Ouest (UTC+8)"),
    ("Australia/Sydney", "Australie Est (UTC+10 / +11)"),
]


def _zone(nom):
    try:
        return ZoneInfo(str(nom or "").strip())
    except (ZoneInfoNotFoundError, ValueError):
        return None


def fuseau_valide(nom):
    return bool(nom) and _zone(nom) is not None


def arrivee_estimee(date_depart, heure_embarquement, fuseau_depart, duree_min):
    """Renvoie {"locale_camp": iso, "locale_depart": iso, "decalage_h": float} ou None."""
    if not (date_depart and heure_embarquement and fuseau_depart and duree_min):
        return None
    zd = _zone(fuseau_depart)
    zc = _zone(getattr(settings, "TIME_ZONE", "UTC"))
    if not zd or not zc:
        return None
    try:
        d = date_depart if isinstance(date_depart, datetime.date) else datetime.date.fromisoformat(str(date_depart))
        h = heure_embarquement if isinstance(heure_embarquement, datetime.time) else \
            datetime.time.fromisoformat(str(heure_embarquement)[:5])
        duree = int(duree_min)
    except (ValueError, TypeError):
        return None
    if duree <= 0 or duree > 72 * 60:
        return None
    depart = datetime.datetime.combine(d, h, tzinfo=zd)
    arrivee = depart + datetime.timedelta(minutes=duree)
    arr_camp = arrivee.astimezone(zc)
    decalage = (arr_camp.utcoffset() - depart.utcoffset()).total_seconds() / 3600
    return {
        "locale_camp": arr_camp.isoformat(),
        "locale_depart": arrivee.isoformat(),
        "fuseau_camp": str(zc),
        "decalage_h": decalage,
    }


def arrivee_depuis_donnees(donnees, date_depart):
    """Même calcul à partir du JSON d'une demande de voyage (champs saisis par l'expatrié)."""
    if not isinstance(donnees, dict):
        return None
    return arrivee_estimee(date_depart, donnees.get("heure_embarquement"), donnees.get("fuseau_embarquement"),
                           donnees.get("duree_trajet_min"))
