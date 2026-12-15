"""État réel affiché d'un appartement / d'une pièce, calculé depuis la base (jamais tiré au hasard).

Priorité : hors service > maintenance (état saisi OU incident de maintenance ouvert) > occupé
(occupation en cours aujourd'hui) > réservé (occupation prévue à venir) > disponible. Inactif = retiré.
"""
import datetime

from django.db.models import Q

INCIDENT_OUVERT = ("declare", "assigne", "en_cours")


def occupations_actives(qs, aujourd_hui=None):
    """Occupations qui comptent aujourd'hui ou plus tard (ni terminées ni annulées)."""
    j = aujourd_hui or datetime.date.today()
    return qs.filter(statut__in=("prevue", "en_cours")).filter(Q(date_depart__isnull=True) | Q(date_depart__gte=j))


def etat_affiche(objet, occupations, incidents_ouverts, aujourd_hui=None):
    """objet : AppartementGH ou PieceGH ; occupations : liste déjà filtrée sur cet objet."""
    j = aujourd_hui or datetime.date.today()
    if not objet.actif:
        return "retire"
    if objet.etat == "hors_service":
        return "hors_service"
    if objet.etat == "maintenance" or incidents_ouverts:
        return "maintenance"
    for o in occupations:
        if o.statut in ("prevue", "en_cours") and o.date_arrivee <= j and (o.date_depart is None or o.date_depart >= j):
            return "occupe"
    for o in occupations:
        if o.statut == "prevue" and o.date_arrivee > j:
            return "reserve"
    return "disponible"


def incidents_par_code(codes, bloc=None):
    """{code: [incidents]} — maintenance.Incident relié par son champ residence (= code GH)."""
    from maintenance.models import Incident
    codes = [c for c in codes if c]
    if not codes:
        return {}
    qs = Incident.objects.filter(residence__in=codes)
    if bloc:
        qs = qs.filter(Q(bloc=bloc) | Q(bloc=""))
    out = {}
    for inc in qs.order_by("-id").only("id", "titre", "statut", "priorite", "residence", "categorie"):
        out.setdefault(inc.residence, []).append(inc)
    return out
