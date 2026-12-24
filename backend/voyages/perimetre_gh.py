"""Centre de Mobilité vu par la Guest House (24/12/2026, Edgar : l'Admin Guest House « ne devrait voir que le nombre de passagers et
les infos des personnes qui passeront par la Guest »). Un déplacement la concerne si la demande prévoit un passage à la Guest House,
ou si la personne y a un séjour autour de ce trajet (à un jour près : on arrive parfois le lendemain du départ). Expatrié ou non.
SEULE règle : liste, convois, rappels et droits d'action l'utilisent."""
import datetime

from .models import Voyage
from .trajets import est_camp

UN_JOUR = datetime.timedelta(days=1)


def fin_trajet(debut, fin, seul, vers):
    """Un aller simple (ou un trajet vers le camp) tient en un jour : sa « date de retour » est la fin de l'hébergement."""
    return debut if seul or not fin or est_camp(vers) else max(debut, fin)


def se_touchent(debut, fin, arrivee, depart):
    return arrivee <= fin + UN_JOUR and (depart is None or depart >= debut - UN_JOUR)


def voyages_guesthouse():
    """Identifiants des déplacements qui passent par la Guest House."""
    from guesthouse.models import OccupationGH
    ids = {pk for pk, d in Voyage.objects.filter(demande_origine__donnees__has_key="transit_guesthouse").values_list("pk", "demande_origine__donnees")
           if str(d["transit_guesthouse"]).lower() in ("1", "true", "oui")}
    sejours = {}
    for p, arr, dep, statut in OccupationGH.objects.exclude(statut="annulee").filter(personnel__isnull=False).values_list("personnel_id", "date_arrivee", "date_depart", "statut"):
        sejours.setdefault(p, []).append((arr, None if statut == "en_cours" else dep))      # en cours : encore là, même date dépassée
    for pk, p, debut, fin, seul, vers in Voyage.objects.filter(personnel_id__in=sejours).values_list(
            "pk", "personnel_id", "date_depart", "date_retour_prevue", "trajet_aller_seul", "destination"):
        if not debut:
            continue
        if any(se_touchent(debut, fin_trajet(debut, fin, seul, vers), arr, dep) for arr, dep in sejours[p]):
            ids.add(pk)
    return ids
