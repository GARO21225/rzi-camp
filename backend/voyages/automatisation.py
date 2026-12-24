"""
Liaison convoi <-> résidence, appliquée AUTOMATIQUEMENT à la date du trajet.

  Camp -> X  (date du convoi)      la chambre est libérée (Voyage.partir) ;
                                   la date « Il revient quand ? » bloque les
                                   chevauchements et planifie le trajet retour.
  X -> Camp  (date du convoi)      la personne est relogée avec
                                     Arrivée = date du voyage,
                                     Départ  = date « Retourne quand ? »
                                   (Voyage.revenir, qui crée aussi l'historique).

  Guest House                      mêmes règles : guesthouse/liaison_voyages.py.

  X -> Y hors camp (vol demandé)   part le jour J, jamais dès la validation (23/12/2026).

Idempotent : ne traite que les trajets validés encore « planifie », donc
le rejouer (lazy à chaque requête, ou via la commande) est sans danger.
"""
import datetime

from django.core.cache import cache

from .models import Voyage
from .trajets import est_camp
import logging
logger = logging.getLogger(__name__)

FENETRE_RATTRAPAGE_JOURS = 7
CLE_THROTTLE = "voyages:appliquer_du_jour"


def _convoi_suivi_en_cours(v, today):
    """Vers le camp : ne pas déclarer la personne « arrivée » tant que son convoi
    est suivi en direct et pas encore arrivé (sinon elle disparaît de « à bord »
    côté conducteur et du suivi passager pendant le trajet). Le jour même, un
    convoi dont le conducteur a un compte et qui n'est pas encore parti est
    aussi attendu ; les jours suivants, le rattrapage s'applique comme avant."""
    from .models import Rotation
    if not v.rotation_id:
        return False
    r = Rotation.objects.select_related("suivi", "conducteur_personnel").filter(rotation_id=v.rotation_id).first()
    if not r:
        return False
    suivi = getattr(r, "suivi", None)
    if suivi is not None:
        return suivi.statut in ("en_route", "arret")
    return v.date_depart == today and bool(r.conducteur_personnel and r.conducteur_personnel.user_id)


def appliquer_voyages_du_jour(today=None):
    today = today or datetime.date.today()
    try:      # Guest House d'abord : une arrivée jamais confirmée doit exister avant que le voyage vers le camp ne la termine
        from guesthouse.liaison_voyages import appliquer
        guesthouse = appliquer(today)
    except Exception:
        logger.warning("appliquer_voyages_du_jour : Guest House, échec ignoré (non bloquant)", exc_info=True)
        guesthouse = {}
    debut = today - datetime.timedelta(days=FENETRE_RATTRAPAGE_JOURS)
    # Camp -> X : encore « planifie » ; X -> Camp : « planifie » ou « en_voyage »
    # (convoi parti mais arrivée non saisie) -> logé à la date du voyage.
    qs = (Voyage.objects.select_related("personnel")
          .filter(statut__in=("planifie", "en_voyage"), statut_validation="valide",
                  date_depart__gte=debut, date_depart__lte=today)
          .exclude(personnel__isnull=True)
          .order_by("date_depart", "id"))
    resultat = {"departs": 0, "arrivees": 0, "conflits": [], "guesthouse": guesthouse}
    for v in qs:
        try:
            if est_camp(v.origine) and not est_camp(v.destination):
                if v.statut != "planifie":
                    continue
                v.partir(v.date_depart)
                resultat["departs"] += 1
                v._notifier_retour(v.personnel, f"🧳 Départ du camp enregistré ({v.date_depart:%d/%m/%Y}) — votre chambre est libérée"
                                   + (f", retour prévu le {v.date_retour_prevue:%d/%m/%Y}." if v.date_retour_prevue and v.date_retour_prevue > v.date_depart else "."))
            elif est_camp(v.destination) and not est_camp(v.origine):
                if _convoi_suivi_en_cours(v, today):
                    continue   # le bus roule encore : relogé à l'arrivée du convoi (SuiviConvoi « arriver »)
                info = v.revenir(v.date_depart)
                resultat["arrivees"] += 1
                if info.get("chambre_restituee"):
                    fin = f" Départ prévu le {v.date_retour_prevue:%d/%m/%Y}." if v.date_retour_prevue and v.date_retour_prevue > v.date_depart else ""
                    v._notifier_retour(v.personnel, f"🏠 Arrivée au camp enregistrée ({v.date_depart:%d/%m/%Y}) — vous êtes logé automatiquement.{fin}")
                if info.get("chambre_occupee_par"):
                    resultat["conflits"].append(f"{v.personnel} : {info['residence']} occupée par {info['chambre_occupee_par']}")
            elif not est_camp(v.origine) and v.demande_origine_id and v.statut == "planifie":
                # Trajet hors camp demandé d'avance (vol d'un expatrié, Paris → Abidjan) : il part le jour J, comme les autres
                v.partir(v.date_depart)
                resultat["departs"] += 1
        except Exception:  # un trajet en erreur ne doit jamais bloquer les autres
            continue
    resultat["arrivees"] += _rattraper_arrivees_terminees(today)
    try:
        resultat["non_acheves"] = alerter_trajets_non_acheves(today)
    except Exception:
        resultat["non_acheves"] = 0
    return resultat


def alerter_trajets_non_acheves(today=None):
    """Un trajet dure UNE journée (demande d'Edgar, 03/12/2026) : un convoi / voyage encore « en route »
    après son jour de départ n'a pas été clôturé (« 🏁 Arrivé » oublié). Les admins reçoivent UN SEUL
    récapitulatif par jour (jamais une notification par trajet : des dizaines de départs non clôturés
    les auraient inondés) ; chaque conducteur concerné est prévenu pour SON convoi. Renvoie le nombre
    de trajets en retard signalés (0 si déjà signalé aujourd'hui)."""
    from collections import OrderedDict
    from .models import Rotation
    from .suivi_views import _notifier_admins
    today = today or datetime.date.today()
    groupes = OrderedDict()
    for v in (Voyage.objects.select_related("personnel")
              .filter(statut="en_voyage", date_depart__lt=today).order_by("date_depart", "id")):
        groupes.setdefault(v.rotation_id or f"voyage-{v.id}", []).append(v)
    if not groupes or not cache.add(f"trajets_non_acheves:{today.isoformat()}", 1, 26 * 3600):
        return 0
    titre = "⏰ Convoi non achevé — à clôturer"
    lignes = []
    for cle, voyages in groupes.items():
        v0 = voyages[0]
        quoi = f"Convoi {cle}" if v0.rotation_id else "Voyage"
        noms = ", ".join(f"{v.personnel.nom} {v.personnel.prenom}" for v in voyages[:3] if v.personnel)
        if len(voyages) > 3:
            noms += f" +{len(voyages) - 3}"
        lignes.append(f"• {quoi} {v0.origine or '?'} → {v0.destination or '?'} du {v0.date_depart:%d/%m/%Y} ({noms})")
        try:
            r = Rotation.objects.select_related("conducteur_personnel__user").filter(rotation_id=v0.rotation_id).first() if v0.rotation_id else None
            cond = r.conducteur_personnel if r else None
            if cond and cond.user_id and not (cond.user.is_staff or getattr(getattr(cond.user, "profile", None), "role", "") == "admin"):
                from evenements.models import SimpleNotification
                SimpleNotification.objects.create(user=cond.user, personnel=cond, titre=titre, type_notif="alerte",
                                                  message=f"Votre convoi du {v0.date_depart:%d/%m/%Y} ({v0.origine} → {v0.destination}) n'est pas clôturé : "
                                                          f"indiquez l'arrivée dans « Ma conduite ».")
        except Exception:
            logger.warning("alerter_trajets_non_acheves : échec ignoré (non bloquant)", exc_info=True)
    n = len(groupes)
    message = (f"{n} trajet(s) toujours « en route » après leur jour de départ — un trajet dure une journée. "
               f"Clôturez-les dans Mobilité (bouton « 🏁 Arrivé ») :\n" + "\n".join(lignes[:15])
               + (f"\n… et {n - 15} autre(s)." if n > 15 else ""))
    _notifier_admins(titre, message, type_notif="alerte")
    return n


def _rattraper_arrivees_terminees(today):
    """Arrivées au camp déjà clôturées (« Terminé ») sans que la chambre ait été
    rendue (ex : ancien comportement). Idempotent : ne fait rien dès que la chambre
    est occupée par la personne, ni si elle est repartie du camp depuis."""
    n = 0
    qs = (Voyage.objects.select_related("personnel")
          .filter(statut="retour", statut_validation="valide", date_depart__gte=today - datetime.timedelta(days=1),
                  date_depart__lte=today)
          .exclude(personnel__isnull=True))
    for v in qs:
        if not (est_camp(v.destination) and not est_camp(v.origine)):
            continue
        repart = Voyage.objects.filter(personnel_id=v.personnel_id, origine__icontains="camp",
                                       date_depart__gte=v.date_depart).exclude(statut="annule").exists()
        if repart:
            continue
        try:
            info = v.revenir(v.date_depart)
            if info.get("chambre_restituee"):
                n += 1
        except Exception:
            continue
    return n


def appliquer_si_necessaire(delai=120):
    """Version paresseuse : au plus une fois toutes les `delai` secondes
    (pas besoin de cron sur l'hôte)."""
    try:
        # Le planificateur (asgi.py) applique déjà la liaison chaque minute : on ne fait PAS payer ce
        # traitement (plusieurs secondes avec beaucoup de voyages) à l'utilisateur dont la requête tombe dessus.
        if cache.get("planificateur_tick") is not None:
            return None
        if not cache.add(CLE_THROTTLE, 1, delai):
            return None
        return appliquer_voyages_du_jour()
    except Exception:
        return None
