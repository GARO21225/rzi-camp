"""Arrivées et départs de la Guest House : SEUL endroit où un séjour commence ou se termine (23/12/2026).

Avant, un séjour dont la date de départ était passée cessait d'exister : la chambre redevenait « disponible » alors
que la personne pouvait encore y dormir, et on pouvait y loger quelqu'un d'autre. Désormais un séjour commencé
occupe sa chambre jusqu'au DÉPART CONFIRMÉ (bouton « Parti »). « Jamais venu » = séjour annulé."""
import datetime
import logging

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .reglages import reglage

logger = logging.getLogger(__name__)
OUVERTS = ("prevue", "en_cours")


class SejourRefuse(ValueError):
    pass


def _nom(o):
    return o.occupant_nom or (f"{o.personnel.prenom} {o.personnel.nom}".strip() if o.personnel else "") or "cette personne"


def _j(d):
    return f"{d:%d/%m/%Y}"


def fin_effective(o, aujourdhui):
    """Dernier jour connu dans la chambre : la date prévue, repoussée à aujourd'hui tant que le départ n'est
    pas confirmé ; None = pas de date de départ."""
    if o.statut not in OUVERTS or o.date_depart is None:
        return o.date_depart
    return max(o.date_depart, aujourdhui) if o.date_arrivee <= aujourdhui else o.date_depart


def q_chevauche(du, au=None):
    """Séjours ouverts qui occupent la chambre entre ces dates (au = None : sans fin)."""
    j = timezone.localdate()
    q = Q(date_depart__isnull=True) | Q(date_depart__gte=du)
    if du <= j:      # départ dépassé mais non confirmé : la personne est encore là aujourd'hui
        q |= Q(date_arrivee__lte=j)
    q &= Q(statut__in=OUVERTS)
    return q & Q(date_arrivee__lte=au) if au else q


def _date(valeur, defaut):
    if valeur in (None, ""):
        return defaut
    if isinstance(valeur, datetime.date):
        return valeur
    try:
        return datetime.date.fromisoformat(str(valeur))
    except ValueError:
        raise SejourRefuse("Date invalide.") from None


def _verrouiller(pk):
    from .models import OccupationGH, PieceGH
    o = OccupationGH.tous.select_related("piece", "personnel", "appartement").get(pk=pk)
    if o.piece_id:      # deux clics simultanés sur la même chambre passent l'un après l'autre
        PieceGH.objects.select_for_update().get(pk=o.piece_id)
    o.refresh_from_db()
    return o


def deja_en_sejour(personnel_id, sauf=None):
    """Un autre séjour EN COURS de la même personne (elle ne dort pas dans deux chambres)."""
    from .models import OccupationGH
    if not personnel_id:
        return None
    return OccupationGH.objects.filter(personnel_id=personnel_id, statut="en_cours").exclude(pk=sauf).select_related("piece").first()


def _logistique(o, moment):
    """Linge et contrôle de la chambre (lot 4), une fois le séjour enregistré : un souci ici n'empêche jamais une arrivée ou un départ."""
    if o.hotel or not o.piece_id:
        return
    from .preparations import sejour_change
    transaction.on_commit(lambda: sejour_change(o.pk, moment), robust=True)


def arriver(pk, date=None):
    """La personne est arrivée : le séjour commence à la date réelle."""
    from .models import OccupationGH
    j = timezone.localdate()
    with transaction.atomic():
        o = _verrouiller(pk)
        if o.statut != "prevue":
            raise SejourRefuse("L'arrivée est déjà enregistrée." if o.statut == "en_cours" else "Ce séjour est clos.")
        d = _date(date, min(o.date_arrivee, j))
        if d > j:
            raise SejourRefuse("La date d'arrivée réelle ne peut pas être dans le futur.")
        if o.date_depart and d > o.date_depart:
            raise SejourRefuse(f"L'arrivée ne peut pas être après la date de départ ({_j(o.date_depart)}).")
        # Quelqu'un occupe encore la chambre : son départ d'abord (la chambre n'a qu'une place)
        autre = (OccupationGH.objects.filter(piece_id=o.piece_id, statut__in=OUVERTS, date_arrivee__lte=j).exclude(pk=o.pk)
                 .select_related("personnel").order_by("date_arrivee").first()) if o.piece_id else None
        if autre:
            raise SejourRefuse(f"{_nom(autre)} occupe encore la chambre {o.piece.code} : confirmez d'abord son départ.")
        ailleurs = deja_en_sejour(o.personnel_id, o.pk)
        if ailleurs:
            raise SejourRefuse(f"{_nom(o)} loge déjà dans la chambre {ailleurs.piece.code if ailleurs.piece else '—'} : confirmez d'abord son départ.")
        o.statut, o.date_arrivee = "en_cours", d
        o.save(update_fields=["statut", "date_arrivee"])
        from .logement import quitter_camp, quitter_hotels
        quitter_hotels(o)
        o.camp_libere = quitter_camp(o)      # une personne dort à un seul endroit
        _logistique(o, "arrivee")
        return o


def partir(pk, date=None):
    """La personne est partie : la chambre est libérée, le séjour passe dans l'historique avec sa date réelle."""
    j = timezone.localdate()
    with transaction.atomic():
        o = _verrouiller(pk)
        if o.statut not in OUVERTS:
            raise SejourRefuse("Ce séjour est déjà clos.")
        if o.date_arrivee > j:
            raise SejourRefuse("Cette personne n'est pas encore arrivée : annulez plutôt son séjour.")
        d = _date(date, j)
        if d > j:
            raise SejourRefuse("La date de départ réelle ne peut pas être dans le futur.")
        if d < o.date_arrivee:
            raise SejourRefuse(f"Le départ ne peut pas être avant l'arrivée ({_j(o.date_arrivee)}).")
        o.statut, o.date_depart = "terminee", d
        o.save(update_fields=["statut", "date_depart"])
        _logistique(o, "depart")
        return o


def a_confirmer(aujourdhui=None):
    """(arrivées, départs) prévus AVANT aujourd'hui et toujours pas confirmés."""
    from .models import OccupationGH
    j = aujourdhui or timezone.localdate()
    qs = OccupationGH.objects.filter(statut__in=OUVERTS).select_related("piece", "personnel")
    departs = list(qs.filter(date_depart__lt=j).order_by("date_depart"))
    arrivees = list(qs.filter(statut="prevue", date_arrivee__lt=j).filter(Q(date_depart__isnull=True) | Q(date_depart__gte=j)).order_by("date_arrivee"))
    return arrivees, departs


def rappeler_confirmations():
    """Planificateur (asgi.py), une fois par jour dès 8 h : UN récapitulatif aux Admins Guest House."""
    from django.core.cache import cache
    from .notifications import notifier_guesthouse
    maintenant = timezone.localtime()
    if maintenant.hour < reglage("gh_heure_rappels") or not cache.add(f"gh_confirmations_{maintenant.date().isoformat()}", 1, 26 * 3600):
        return 0
    from .logement import doublons
    arrivees, departs = a_confirmer(maintenant.date())
    deux_lieux = doublons()
    if not arrivees and not departs and not deux_lieux:
        return 0

    def lignes(titre, l, champ):
        if not l:
            return []
        noms = [f"• {_nom(o)}, {o.piece.code if o.piece else 'sans chambre'}, prévu le {_j(getattr(o, champ))}" for o in l[:10]]
        return [f"{titre} ({len(l)}) :", *noms, *([f"• et {len(l) - 10} de plus"] if len(l) > 10 else [])]
    return notifier_guesthouse("Arrivées et départs à confirmer", "\n".join(
        lignes("Départs", departs, "date_depart") + lignes("Arrivées", arrivees, "date_arrivee")
        + ([f"Enregistrés à la fois ici et au camp ({len(deux_lieux)}), confirmez où ils sont :", *[f"• {_nom(o)}, {o.piece.code if o.piece else 'sans chambre'}" for o in deux_lieux[:10]]] if deux_lieux else [])
        + ["La chambre reste occupée tant que le départ n'est pas confirmé."]))


def vol_de(o):
    """« vol AF 702, embarquement 22:30 » d'après la demande de voyage, sinon ''."""
    don = o.demande.donnees if o.demande_id and isinstance(o.demande.donnees, dict) else {}
    return ", ".join(x for x in (f"vol {don['numero_vol']}" if don.get("numero_vol") else "", f"embarquement {don['heure_embarquement']}" if don.get("heure_embarquement") else "") if x)


def resume_depart(o):
    vol = vol_de(o)
    return (f"{_nom(o)}, {o.lieu if o.hotel or not o.piece else o.piece.code}, {_j(o.date_depart)}" + (f" à {o.heure_depart:%H:%M}" if o.heure_depart else "")
            + (f" → {o.get_vers_display().lower()}" if o.vers else "") + (f" ({vol})" if vol else ""))


def annoncer_departs():
    """Planificateur, une fois par jour dès 8 h : les Admins Guest House connaissent les départs des prochains jours (délai réglable) et les
    transitaires sans date ; chaque personne est prévenue la veille de son départ."""
    from django.core.cache import cache
    from evenements.models import SimpleNotification
    from .models import OccupationGH
    from .notifications import notifier_guesthouse
    maintenant = timezone.localtime()
    j = maintenant.date()
    if maintenant.hour < reglage("gh_heure_rappels") or not cache.add(f"gh_departs_{j.isoformat()}", 1, 26 * 3600):
        return 0
    qs = OccupationGH.tous.filter(statut__in=OUVERTS).select_related("piece", "personnel__user", "demande")
    demain = j + datetime.timedelta(days=1)
    bientot = list(qs.filter(date_depart__gte=j, date_depart__lte=j + datetime.timedelta(days=reglage("gh_jours_rappel_depart"))).order_by("date_depart", "heure_depart"))
    sans_date = list(qs.filter(type_resident="transitoire", date_depart__isnull=True))
    for o in bientot:
        p = o.personnel
        if o.date_depart == demain and p and p.user_id and p.user.is_active:
            SimpleNotification.objects.create(user=p.user, titre="🧳 Vous partez demain", type_notif="info", message=(
                o.lieu[:1].upper() + o.lieu[1:] + (f", à {o.heure_depart:%H:%M}" if o.heure_depart else "") + (f", vers : {o.get_vers_display().lower()}" if o.vers else "")
                + ". Si cela change, indiquez-le sur votre accueil, dans « Mon logement »."))
    from .hotels import hotels_du_jour
    from .transferts import rappeler_transferts
    hotels_du_jour(j)
    rappeler_transferts(j)
    if not bientot and not sans_date:
        return 0
    lignes = [f"• {resume_depart(o)}" for o in bientot[:15]] + ([f"• et {len(bientot) - 15} de plus"] if len(bientot) > 15 else [])
    if sans_date:
        lignes += [f"Transitaires sans date de départ ({len(sans_date)}) :", *[f"• {_nom(o)}" for o in sans_date[:10]]]
    return notifier_guesthouse("Départs à venir", "\n".join(lignes))
