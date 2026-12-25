"""Liaison voyage ↔ chambre de la Guest House : MÊMES règles qu'au camp (24/12/2026, Edgar : « toutes les règles de camp concernant la
liaison hébergement et voyage devraient être appliquées ici »). Appelée par voyages/automatisation.py, juste avant celle du camp.

  voyage validé qui amène la personne   le jour J, son séjour prévu commence (`sejours.arriver`) et sa chambre du camp est libérée ;
  voyage validé qui l'emmène            le jour J, son séjour se termine et la chambre est libérée (`sejours.partir`).
                                        Vers le camp : c'est déjà `Voyage.revenir` → `quitter_guesthouse`.
  aucun voyage                          rien d'automatique, comme au camp : « Arrivé », « Est parti » ou « Reste plus longtemps ».

Comme au camp, on attend le jour même tant qu'un convoi ou un chauffeur est en train de conduire la personne ; les jours suivants, le
rattrapage s'applique. L'hôtel garde sa règle (hotels.hotels_du_jour). Idempotent : ne touche que des séjours encore ouverts."""
import datetime
import logging

from django.core.cache import cache
from django.utils import timezone

from .models import OccupationGH
from .sejours import SejourRefuse, _nom, arriver, partir

logger = logging.getLogger(__name__)
UN_JOUR = datetime.timedelta(days=1)


def _ici(lieu):
    """La ville de la Guest House, seulement si elle est écrite (jamais devinée)."""
    return "abidjan" in str(lieu or "").lower()


def _amene(v, o):
    """Ce voyage conduit-il la personne à ce séjour ?"""
    from voyages.trajets import est_camp
    if o.demande_id and v.demande_origine_id == o.demande_id:
        return True      # demande de voyage validée avec passage à la Guest House, à ses dates
    vient = (est_camp(v.origine) or not _ici(v.origine)) and _ici(v.destination)
    return vient and v.date_depart <= o.date_arrivee <= v.date_depart + UN_JOUR


def _emmene(v, o):
    """Ce voyage la fait-il quitter la ville de la Guest House ? (Vers le camp : Voyage.revenir.)"""
    from voyages.trajets import est_camp
    if not _ici(v.origine) or _ici(v.destination) or est_camp(v.destination):
        return False
    return v.date_depart > o.date_arrivee or v.date_depart == o.date_depart


def _ramene_ici(v):
    return not _ici(v.origine) and _ici(v.destination)


def _emmene_ailleurs(v):
    return _ici(v.origine) and not _ici(v.destination)


def _chauffeur_attendu(o, sens, jour, j):
    """Un chauffeur assure ce trajet : le jour même, c'est lui qui le confirme."""
    return any(t.sens == sens and t.moyen == "vehicule" and t.statut != "fait" for t in o.transferts.all()) and (jour == j or any(
        t.sens == sens and t.statut == "en_route" for t in o.transferts.all()))


def _dire(o, texte):
    from evenements.models import SimpleNotification
    u = o.personnel.user if o.personnel_id and o.personnel.user_id else None
    if u and u.is_active:
        SimpleNotification.objects.create(user=u, personnel=o.personnel, titre="🏨 Guest House : votre séjour", message=texte, type_notif="info", lien="/accueil")


def appliquer(today=None):
    """{arrivees, departs, conflits} de la Guest House pour les voyages validés du jour, avec le même rattrapage qu'au camp."""
    from voyages.automatisation import FENETRE_RATTRAPAGE_JOURS, _convoi_suivi_en_cours
    from voyages.models import Voyage
    from .notifications import notifier_guesthouse
    maintenant = timezone.localtime()
    j = today or maintenant.date()
    debut = j - datetime.timedelta(days=FENETRE_RATTRAPAGE_JOURS)
    pas_encore = lambda jour, h: bool(h) and jour == maintenant.date() and maintenant.time() < h
    res = {"arrivees": 0, "departs": 0, "conflits": []}
    sejours = list(OccupationGH.objects.filter(statut__in=("prevue", "en_cours"), personnel__isnull=False, date_arrivee__lte=j)
                   .select_related("piece", "personnel__user").prefetch_related("transferts").order_by("date_arrivee", "id"))
    voyages = {}
    for v in (Voyage.objects.filter(personnel_id__in={o.personnel_id for o in sejours}, statut_validation="valide", date_depart__gte=debut - UN_JOUR)
              .exclude(statut="annule").order_by("date_depart", "id")):
        voyages.setdefault(v.personnel_id, []).append(v)

    def depart(o):
        v = next((v for v in voyages.get(o.personnel_id, []) if debut <= v.date_depart <= j and _emmene(v, o)), None)
        if not v:
            return
        jour = max(o.date_arrivee, min(o.date_depart or v.date_depart, v.date_depart))
        if pas_encore(jour, o.heure_depart) or _chauffeur_attendu(o, "depart", jour, j):
            return
        partir(o.pk, jour)
        OccupationGH.objects.filter(pk=o.pk).update(destination=v.destination[:150])
        res["departs"] += 1
        _dire(o, f"🧳 Départ enregistré ({jour:%d/%m/%Y}) : votre voyage vers {v.destination} commence, la chambre {o.piece.code if o.piece else ''} est libérée.")
        notifier_guesthouse("Départ enregistré", f"{_nom(o)} part vers {v.destination} : son séjour est terminé" + (f" et la chambre {o.piece.code} est libérée." if o.piece else "."))

    def arrivee(o):
        v = next((v for v in voyages.get(o.personnel_id, []) if o.date_arrivee >= debut and _amene(v, o)), None)
        if not v or pas_encore(o.date_arrivee, o.heure_arrivee) or _chauffeur_attendu(o, "arrivee", o.date_arrivee, j) or (v.date_depart <= j and _convoi_suivi_en_cours(v, j)):
            return
        try:
            arriver(o.pk, o.date_arrivee)
        except SejourRefuse as e:      # chambre encore occupée, ou personne logée ailleurs : une décision humaine, signalée une fois
            res["conflits"].append(str(e))
            if cache.add(f"gh_conflit_arrivee_{o.pk}_{j.isoformat()}", 1, 26 * 3600):
                notifier_guesthouse("Arrivée à régler", f"{_nom(o)} arrive ({o.date_arrivee:%d/%m/%Y}), chambre {o.piece.code if o.piece else '?'}. {e}")
            return
        res["arrivees"] += 1
        fin = f" Départ prévu le {o.date_depart:%d/%m/%Y}." if o.date_depart else ""
        _dire(o, f"🏨 Arrivée enregistrée ({o.date_arrivee:%d/%m/%Y}) : vous êtes logé chambre {o.piece.code if o.piece else ''}.{fin}")

    # Départs d'abord : la chambre quittée aujourd'hui peut accueillir quelqu'un aujourd'hui
    for statut, faire in (("en_cours", depart), ("prevue", arrivee)):
        for o in sejours:
            if o.statut != statut:
                continue
            try:
                faire(o)
            except Exception:      # un séjour en erreur ne bloque jamais les autres, ni les voyages du camp
                logger.warning("liaison_voyages.appliquer : échec ignoré (non bloquant)", exc_info=True)
    try:      # résidents permanents de retour : leur chambre leur est rendue, comme au résident principal du camp
        from .residents_permanents import rendre_les_chambres
        n, conflits = rendre_les_chambres(j)
        res["arrivees"] += n
        res["conflits"] += conflits
    except Exception:
        logger.warning("rendre_les_chambres : échec ignoré (non bloquant)", exc_info=True)
    return res
