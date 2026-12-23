"""Planning des chambres (étape 4 du plan validé, 23/12/2026) : chambres en lignes, jours en colonnes, sur plusieurs semaines.
Lecture seule : tout vient des séjours enregistrés, y compris ceux déjà terminés pour regarder en arrière. Une chambre reste
occupée jusqu'au départ CONFIRMÉ (`sejours.fin_effective`), comme partout ailleurs."""
import datetime

from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .models import OccupationGH
from .views import AccesGuestHouse

JOURS_MAX = 92


def _entier(v, defaut, mini, maxi):
    try:
        return max(mini, min(maxi, int(v)))
    except (TypeError, ValueError):
        return defaut


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def planning(request):
    """?du=AAAA-MM-JJ&jours=28 → chambres, séjours qui touchent la période, demandes encore sans chambre."""
    from .etats import INCIDENT_OUVERT, chambres_avec_etat
    from .sejours import fin_effective
    from .views import _date
    j = timezone.localdate()
    du = _date(request.query_params.get("du")) or j
    au = du + datetime.timedelta(days=_entier(request.query_params.get("jours"), 28, 7, JOURS_MAX) - 1)
    chambres = [{"id": c["piece"].id, "code": c["piece"].code, "appartement": c["piece"].appartement.code, "batiment": c["piece"].appartement.niveau.batiment_id,
                 "niveau": c["piece"].appartement.niveau.nom or f"Niveau {c['piece'].appartement.niveau.numero}", "niveau_id": c["piece"].appartement.niveau_id,
                 # Hors service ou en panne AUJOURD'HUI : on ne sait pas jusqu'à quand, aucune date n'est inventée
                 "indisponible": c["piece"].etat != "disponible" or c["piece"].appartement.etat != "disponible" or any(i.statut in INCIDENT_OUVERT for i in c["incidents"])}
                for c in chambres_avec_etat(j)]
    ids = {c["id"] for c in chambres}
    q = Q(date_depart__isnull=True) | Q(date_depart__gte=du) | Q(statut__in=("prevue", "en_cours"), date_arrivee__lte=j)
    sejours = []
    for o in (OccupationGH.objects.filter(q, date_arrivee__lte=au, piece__isnull=False).exclude(statut="annulee").select_related("personnel").order_by("date_arrivee", "id")):
        fin = fin_effective(o, j)
        if o.piece_id not in ids or (fin and fin < du):
            continue
        sejours.append({"id": o.id, "piece": o.piece_id, "nom": o.occupant_nom or (f"{o.personnel.prenom} {o.personnel.nom}".strip() if o.personnel else ""), "personnel": o.personnel_id,
                        "societe": getattr(o.personnel, "societe", "") or "", "type_resident": o.type_resident, "statut": o.statut, "date_arrivee": o.date_arrivee,
                        "date_depart": o.date_depart, "fin": fin, "preparee": o.preparee,
                        "retard": "depart" if o.statut == "en_cours" and o.date_depart and o.date_depart < j else "arrivee" if o.statut == "prevue" and o.date_arrivee < j else ""})
    return Response({"date": j, "du": du, "au": au, "chambres": chambres, "sejours": sejours})
