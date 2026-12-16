"""État réel affiché d'un appartement / d'une pièce, calculé depuis la base (jamais tiré au hasard).

Chambre : hors service > maintenance (état saisi OU incident ouvert) > occupée (séjour en cours
aujourd'hui) > réservée (séjour prévu) > disponible. Autres pièces : seulement disponible / maintenance.
Appartement (on ne loge que dans les chambres) : hors service / maintenance s'il l'est lui-même, sinon
d'après ses chambres : toutes occupées = occupé, une partie = « partiel », aucune mais une réservée =
réservé, sinon disponible. Inactif = retiré.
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


def etat_appartement(apt, etats_chambres, incidents_ouverts):
    """etats_chambres : états affichés des chambres actives de l'appartement."""
    if not apt.actif:
        return "retire"
    if apt.etat == "hors_service":
        return "hors_service"
    if apt.etat == "maintenance" or incidents_ouverts:
        return "maintenance"
    utiles = [e for e in etats_chambres if e not in ("hors_service", "maintenance", "retire")]
    occ = sum(1 for e in utiles if e == "occupe")
    if utiles and occ == len(utiles):
        return "occupe"
    if occ:
        return "partiel"
    if any(e == "reserve" for e in utiles):
        return "reserve"
    return "disponible"


def chambres_avec_etat(aujourd_hui=None):
    """Toutes les chambres actives de la Guest House avec leur état RÉEL du jour, leurs séjours en cours / à
    venir et leurs incidents ouverts — source unique de la page Résidences et du rapport Guest House."""
    from .models import OccupationGH, PieceGH
    j = aujourd_hui or datetime.date.today()
    chambres = list(PieceGH.objects.filter(actif=True, type_piece__est_chambre=True, appartement__actif=True)
                    .select_related("appartement", "appartement__niveau", "type_piece")
                    .order_by("appartement__niveau__numero", "appartement__code", "code"))
    occs = {}
    for o in occupations_actives(OccupationGH.objects.filter(piece__in=chambres).select_related("personnel"), j).order_by("date_arrivee"):
        occs.setdefault(o.piece_id, []).append(o)
    incs = incidents_par_code([c.code for c in chambres])
    out = []
    for c in chambres:
        ouverts = [i for i in incs.get(c.code, []) if i.statut in INCIDENT_OUVERT]
        out.append({"piece": c, "etat": etat_affiche(c, occs.get(c.id, []), ouverts, j),
                    "occupations": occs.get(c.id, []), "incidents": ouverts})
    return out
