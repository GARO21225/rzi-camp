"""Quitter la Guest House = partir quelque part (25/12/2026, Edgar : « MC avait une chambre, on l'a libérée, pourquoi ça n'a pas
déclenché un voyage et nous dire où il part »). Même règle qu'au camp (`BatimentViewSet.confirmer_depart`) : confirmer le départ EST la
décision, donc le voyage est créé déjà validé et « en route », visible aussitôt dans le Centre de Mobilité.

- Un voyage validé qui l'emmène déjà autour de cette date est utilisé, jamais doublé.
- Resté en ville (Abidjan) ou nom sans fiche : aucun voyage, la destination est seulement notée.
- Destination pas connue : le départ passe quand même, et reste dans « À faire » jusqu'à ce qu'on la précise."""
import datetime

from django.db import transaction
from django.utils import timezone

from .liaison_voyages import _dire, _ici
from .models import OccupationGH
from .sejours import SejourRefuse, _j, _nom

CAMP = "Camp Roxgold Sango"
VILLE = "Abidjan"
JOURS_A_PRECISER = 14


def voyage_du_depart(o, jour=None, vers=""):
    """Voyage validé qui emmène la personne à un jour près de son départ, sinon None."""
    from voyages.models import Voyage
    from voyages.trajets import est_camp
    jour = jour or o.date_depart or timezone.localdate()
    if not o.personnel_id:
        return None
    un = datetime.timedelta(days=1)
    l = [v for v in Voyage.objects.filter(personnel_id=o.personnel_id, statut_validation="valide", date_depart__range=(jour - un, jour + un)).exclude(statut="annule").order_by("date_depart", "id")
         if _ici(v.origine) and not _ici(v.destination) and (not vers or est_camp(v.destination) == (vers == "camp"))]
    return min(l, key=lambda v: abs((v.date_depart - jour).days), default=None)


def prevu(o):
    """Ce que l'on sait déjà de la suite, pour préremplir la fenêtre « Départ »."""
    from voyages.trajets import est_camp
    from .views import vers_apres_transit
    don = o.demande.donnees if o.demande_id and isinstance(o.demande.donnees, dict) else {}
    v = voyage_du_depart(o)
    dest = v.destination if v else o.destination or (don.get("destination") or "" if not _ici(don.get("destination")) else "")
    vers = "camp" if est_camp(dest) else o.vers or (vers_apres_transit(o.demande) if o.demande_id else "")
    return {"vers": vers, "destination": "" if est_camp(dest) else dest, "vol": o.vol_depart_numero or (don.get("numero_vol") or "" if vers == "aeroport" else ""),
            "voyage": {"destination": v.destination, "date": v.date_depart} if v else None, "avec_fiche": bool(o.personnel_id)}


def _lire(donnees):
    """(vers, destination, vol) ; vers vide = « je ne sais pas encore »."""
    vers = str(donnees.get("vers") or "")
    if vers not in ("", "camp", "aeroport", "autre"):
        raise SejourRefuse("Choix inconnu.")
    dest = CAMP if vers == "camp" else str(donnees.get("destination") or "").strip()[:150]
    if vers in ("aeroport", "autre") and len(dest) < 2:
        raise SejourRefuse("Indiquez où va la personne : ville ou pays.")
    return vers, dest, str(donnees.get("vol") or "").strip()[:30]


def _suite(o, donnees, user):
    """Enregistre où va la personne et ouvre son voyage. Renvoie (voyage, créé)."""
    from voyages.models import Voyage
    from voyages.trajets import est_camp
    vers, dest, vol = _lire(donnees)
    if not vers:
        return None, False
    champs = {"vers": vers, "destination": dest}
    if vol and vers == "aeroport":
        champs["vol_depart_numero"] = vol
    for k, x in champs.items():
        setattr(o, k, x)
    o.save(update_fields=list(champs))
    if not o.personnel_id or _ici(dest):
        return None, False
    v, cree = voyage_du_depart(o, vers=vers), False
    if not v:
        v, cree = Voyage.objects.create(
            personnel=o.personnel, origine=VILLE, destination=dest, date_depart=o.date_depart, date_retour_prevue=o.date_depart, trajet_aller_seul=not est_camp(dest),
            type_voyage="individuel", motif=f"Départ de la Guest House, {o.lieu}" + (f", vol {vol}" if vol else ""),
            statut_validation="valide", valide_par=user, date_validation=timezone.now(), enregistre_par=user), True
    if v.statut == "planifie" and v.date_depart <= timezone.localdate() and not v.rotation_id:      # un convoi part par son propre suivi
        v.partir(o.date_depart)
    return v, cree


def _annoncer(o, v, user):
    from .notifications import notifier_guesthouse
    ou = o.destination or "destination à préciser"
    notifier_guesthouse("Départ enregistré", f"{_nom(o)} a quitté la {o.lieu} le {_j(o.date_depart)} et part vers : {ou}." + (" Son voyage est dans le Centre de Mobilité." if v else ""),
                        deja_prevenus=(user,), lien="/rotations" if v else "/guesthouse")
    if v:
        _dire(o, f"🧳 Départ enregistré ({_j(o.date_depart)}) : votre voyage vers {v.destination} commence, la {o.lieu} est libérée.")


def partir_vers(pk, donnees, user):
    """« Est parti » : libère la chambre ET ouvre le voyage, tout ou rien."""
    from .sejours import partir
    with transaction.atomic():
        _lire(donnees)      # une destination manquante ne libère pas la chambre à moitié
        o = partir(pk, donnees.get("date"))
        v, cree = _suite(o, donnees, user)
        transaction.on_commit(lambda: _annoncer(o, v, user), robust=True)
    return o, v, cree


def preciser(pk, donnees, user):
    """Départ déjà confirmé sans destination : on la donne après coup."""
    with transaction.atomic():
        o = OccupationGH.objects.select_for_update(of=("self",)).filter(pk=pk).first()
        if not o or o.statut != "terminee":
            raise SejourRefuse("Ce départ n'est pas encore confirmé.")
        if o.destination:
            raise SejourRefuse(f"La destination est déjà enregistrée : {o.destination}.")
        if not donnees.get("vers"):
            raise SejourRefuse("Indiquez où va la personne : ville ou pays.")
        v, cree = _suite(o, donnees, user)
        transaction.on_commit(lambda: _annoncer(o, v, user), robust=True)
    return o, v, cree


def a_preciser(aujourdhui=None):
    """Partis depuis peu, on ne sait pas où. Un changement de chambre, une arrivée au camp ou un voyage connu n'en font pas partie."""
    from residences.models import Batiment
    from voyages.models import Voyage
    j = aujourdhui or timezone.localdate()
    l = list(OccupationGH.objects.filter(statut="terminee", destination="", date_depart__range=(j - datetime.timedelta(days=JOURS_A_PRECISER), j)).select_related("piece", "personnel", "demande").order_by("date_depart", "id"))
    pers = {o.personnel_id for o in l if o.personnel_id}
    au_camp = set(Batiment.objects.filter(personnel_id__in=pers).values_list("personnel_id", flat=True))
    suites, trajets = {}, {}
    for p, pk, arr in OccupationGH.tous.filter(personnel_id__in=pers).exclude(statut="annulee").values_list("personnel_id", "pk", "date_arrivee"):
        suites.setdefault(p, []).append((pk, arr))
    for p, jour in Voyage.objects.filter(personnel_id__in=pers, date_depart__gte=j - datetime.timedelta(days=JOURS_A_PRECISER + 1)).exclude(statut="annule").values_list("personnel_id", "date_depart"):
        trajets.setdefault(p, []).append(jour)
    un = datetime.timedelta(days=1)
    return [o for o in l if not o.personnel_id or not (
        o.personnel_id in au_camp or any(pk != o.pk and arr >= o.date_depart for pk, arr in suites.get(o.personnel_id, []))
        or any(jour >= o.date_depart - un for jour in trajets.get(o.personnel_id, [])))]
