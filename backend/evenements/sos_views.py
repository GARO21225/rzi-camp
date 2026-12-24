"""SOS : appel à l'aide depuis le téléphone (voir AlerteSOS)."""
from datetime import timedelta

from django.contrib.auth.models import User
from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import AlerteSOS, SimpleNotification
from .sos_camp import libelle as libelle_lieu, sites_guesthouse, situer, zone_camp

POINTS_TRAJET_MAX = 200
SECOURS_FRAIS_S = 180   # position du secouriste montrée à la victime si elle date de moins de 3 min

PROFILS_SECOURS = ("securite", "medical", "hse")


def _est_admin(u):
    return u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"


def _secours():
    """Comptes prévenus : admins + profils sécurité / médical / HSE."""
    return set(User.objects.filter(is_active=True).filter(
        Q(is_staff=True) | Q(is_superuser=True) | Q(profile__role="admin")
        | Q(personnel__profil__in=PROFILS_SECOURS)))


def _est_admin_gh(u):
    from accounts.perimetres import role_de, ROLE_ADMIN_GUESTHOUSE
    return bool(u and u.is_authenticated and role_de(u) == ROLE_ADMIN_GUESTHOUSE)


def _q_guesthouse():
    """SOS du périmètre Guest House (16/12/2026, Edgar : « le SOS est différent du camp ») : émis par un
    expatrié ou par une personne logée (ou attendue) à la Guest House."""
    from guesthouse.models import OccupationGH
    loges = OccupationGH.objects.filter(statut__in=("prevue", "en_cours")).values("personnel_id")
    return Q(user__personnel__est_expatrie=True) | Q(user__personnel__in=loges)


def _concerne_guesthouse(sos):
    return AlerteSOS.objects.filter(pk=sos.pk).filter(_q_guesthouse()).exists()


def _destinataires(sos):
    """Secours du camp + Admin Guest House quand la personne relève de la Guest House."""
    d = _secours()
    if _concerne_guesthouse(sos):
        from accounts.perimetres import comptes_admin_guesthouse
        d |= set(comptes_admin_guesthouse())
    return d


def _logement(personnel):
    """Où la personne dort, avec sa position sur la carte : seul repère quand le téléphone n'a pas de GPS."""
    from guesthouse.logement import lieu_actuel
    b, o = lieu_actuel(personnel)
    if b:
        return {"nom": f"chambre {b.residence} au camp", "latitude": b.latitude, "longitude": b.longitude}
    if o and o.hotel:
        return {"nom": o.lieu, "latitude": o.hotel_lat, "longitude": o.hotel_lng}
    if o and o.appartement_id:
        g = o.appartement.niveau.batiment
        return {"nom": f"{o.lieu}, {g.nom}", "latitude": g.latitude, "longitude": g.longitude}
    return None


def _peut_traiter(u, sos=None):
    """Console SOS du camp : admins + sécurité / médical / HSE. Admin Guest House : la même console,
    limitée aux SOS de la Guest House (expatriés et personnes logées à la Guest House)."""
    if _est_admin(u) or getattr(getattr(u, "personnel", None), "profil", "") in PROFILS_SECOURS:
        return True
    if _est_admin_gh(u):
        return sos is None or _concerne_guesthouse(sos)
    return False


def _carte(sos):
    if sos.latitude is None or sos.longitude is None:
        return ""
    return f"https://maps.google.com/?q={sos.latitude:.6f},{sos.longitude:.6f}"


def _distance_m(a_lat, a_lng, b_lat, b_lng):
    import math
    if None in (a_lat, a_lng, b_lat, b_lng):
        return None
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lng - a_lng)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * 6371000 * math.asin(math.sqrt(h)))


def _secours_en_route(sos):
    """Secouriste guidé vers la personne (position récente), sinon None."""
    if sos.statut == "clos" or sos.secours_date_position is None or sos.secours_latitude is None:
        return None
    if (timezone.now() - sos.secours_date_position).total_seconds() > SECOURS_FRAIS_S:
        return None
    return {"nom": sos.secours_nom, "latitude": sos.secours_latitude, "longitude": sos.secours_longitude,
            "date_position": sos.secours_date_position.isoformat(),
            "distance_m": _distance_m(sos.secours_latitude, sos.secours_longitude, sos.latitude, sos.longitude)}


def _donnees(sos, zone=None, sites=None):
    sans_position = sos.latitude is None and sos.statut != "clos"
    return {
        "logement": _logement(getattr(sos.user, "personnel", None)) if sans_position and sos.user else None,
        "secours": _secours_en_route(sos),
        **situer(sos.latitude, sos.longitude, zone, sites),
        "date_position": sos.date_position.isoformat() if sos.date_position else None,
        "trajet": sos.trajet or [],
        "id": sos.id, "user_id": sos.user_id, "nom": sos.nom, "telephone": sos.telephone, "chambre": sos.chambre,
        "latitude": sos.latitude, "longitude": sos.longitude, "precision_m": sos.precision_m,
        "carte": _carte(sos), "message": sos.message, "statut": sos.statut,
        "pris_en_charge_par": (sos.pris_en_charge_par.get_full_name() or sos.pris_en_charge_par.username)
        if sos.pris_en_charge_par else "",
        "date_creation": sos.date_creation.isoformat(),
        "date_prise_en_charge": sos.date_prise_en_charge.isoformat() if sos.date_prise_en_charge else None,
    }


def _nombre(v, mini, maxi):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if mini <= x <= maxi else None


def _noter_position(sos, lat, lng, precision):
    sos.latitude, sos.longitude, sos.precision_m = lat, lng, precision
    sos.date_position = timezone.now()
    trajet = list(sos.trajet or [])
    trajet.append([round(lat, 6), round(lng, 6), sos.date_position.isoformat()])
    sos.trajet = trajet[-POINTS_TRAJET_MAX:]


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def sos(request):
    u = request.user
    if request.method == "GET":
        qs = AlerteSOS.objects.select_related("pris_en_charge_par")
        if _est_admin_gh(u) and not _est_admin(u):
            qs = qs.filter(_q_guesthouse() | Q(user=u))
        elif not _peut_traiter(u):
            qs = qs.filter(user=u)
        peut = _peut_traiter(u)
        zone, sites = zone_camp(), sites_guesthouse()
        # Espace Guest House : la carte part des Guest Houses, pas du camp. Un Super Admin garde TOUTES les alertes (urgence).
        from accounts.perimetres import liste_guesthouse
        gh = peut and liste_guesthouse(u)
        return Response({"peut_traiter": peut, "vue": "guesthouse" if gh else "camp", "zone_camp": zone if peut and not gh else None,
                         "sites": sites if peut else [], "alertes": [_donnees(s, zone, sites) for s in qs.select_related("pris_en_charge_par", "user__personnel")[:50]]})

    # Anti-doublon : un SOS encore ouvert de moins de 2 min = on complète celui-là (appuis répétés)
    recent = AlerteSOS.objects.filter(user=u, statut="ouvert",
                                      date_creation__gte=timezone.now() - timedelta(minutes=2)).first()
    pers = getattr(u, "personnel", None)
    sos = recent or AlerteSOS(user=u)
    sos.nom = (f"{pers.nom} {pers.prenom}".strip() if pers else "") or u.get_full_name() or u.username
    sos.telephone = (pers.telephone if pers else "") or ""
    if pers and not sos.chambre:
        from guesthouse.logement import lieu_actuel      # là où la personne dort : camp OU Guest House
        b, o = lieu_actuel(pers)
        sos.chambre = b.residence if b else ((o.lieu + (f", ch. {o.hotel_chambre}" if o.hotel_chambre else ""))[:50] if o and o.hotel else o.piece.code if o and o.piece else "")
    lat, lng = _nombre(request.data.get("latitude"), -90, 90), _nombre(request.data.get("longitude"), -180, 180)
    if lat is not None and lng is not None:
        _noter_position(sos, lat, lng, _nombre(request.data.get("precision"), 0, 100000))
    sos.message = str(request.data.get("message") or sos.message or "")[:300]
    sos.save()

    if not recent or (lat is not None and recent.latitude is None):
        details = [f"{sos.nom}"]
        if sos.telephone:
            details.append(f"tél. {sos.telephone}")
        if sos.chambre:
            details.append(f"chambre {sos.chambre}")
        if sos.message:
            details.append(f"« {sos.message} »")
        carte = _carte(sos)
        if carte:
            ou = libelle_lieu(situer(sos.latitude, sos.longitude))
            details.append(f"{ou.upper() if ou.startswith('HORS') else ou} · position : {carte}" if ou else f"position : {carte}")
        else:
            details.append("position GPS non disponible")
            loge = _logement(pers)
            if loge:
                details.append(f"loge : {loge['nom']}" + (f" (https://maps.google.com/?q={loge['latitude']:.6f},{loge['longitude']:.6f})" if loge["latitude"] is not None and loge["longitude"] is not None else ""))
        titre = "🆘 SOS — demande d'aide urgente" if not recent else "🆘 SOS — position reçue"
        for a in _destinataires(sos):
            if a.pk != u.pk:
                SimpleNotification.objects.create(user=a, titre=titre, message=" · ".join(details), type_notif="alerte")
    return Response(_donnees(sos), status=201 if not recent else 200)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def sos_prendre_en_charge(request, pk):
    s = AlerteSOS.objects.filter(pk=pk).first()
    if not s:
        return Response({"detail": "SOS introuvable."}, status=404)
    if not _peut_traiter(request.user, s):
        return Response({"detail": "Réservé aux admins, à la sécurité, au médical et au HSE."}, status=403)
    action = request.data.get("action", "prendre")
    if action == "clore":
        s.statut, s.date_cloture = "clos", timezone.now()
        s.pris_en_charge_par = s.pris_en_charge_par or request.user
    elif s.statut == "ouvert":
        s.statut, s.date_prise_en_charge, s.pris_en_charge_par = "pris_en_charge", timezone.now(), request.user
        if s.user_id:
            qui = request.user.get_full_name() or request.user.username
            SimpleNotification.objects.create(user_id=s.user_id, titre="🆘 Votre SOS est pris en charge",
                                              message=f"{qui} s'en occupe. Restez joignable.", type_notif="alerte")
    s.save()
    return Response(_donnees(s))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def sos_position(request, pk):
    """Suivi en direct : le téléphone de la personne en SOS renvoie sa position (toutes les ~10 s)
    tant que le SOS n'est pas clos. Prévient les secours si elle SORT du camp ou d'une Guest House, ou y arrive."""
    s = AlerteSOS.objects.filter(pk=pk, user=request.user).first()
    if not s:
        return Response({"detail": "SOS introuvable."}, status=404)
    if s.statut == "clos":
        return Response({**_donnees(s), "suivi_termine": True})
    lat, lng = _nombre(request.data.get("latitude"), -90, 90), _nombre(request.data.get("longitude"), -180, 180)
    if lat is None or lng is None:
        return Response({"detail": "Position invalide."}, status=400)
    connue, zone, sites = s.latitude is not None, zone_camp(), sites_guesthouse()
    avant = situer(s.latitude, s.longitude, zone, sites)["site"]
    _noter_position(s, lat, lng, _nombre(request.data.get("precision"), 0, 100000))
    s.save(update_fields=["latitude", "longitude", "precision_m", "date_position", "trajet"])
    situation = situer(lat, lng, zone, sites)
    apres = situation["site"]
    from django.core.cache import cache
    if (connue and avant != apres
            and cache.add(f"sos_transition_{s.pk}", 1, 180)):   # GPS qui oscille à la limite : pas de rafale
        if avant:
            titre = "🆘 SOS — la personne a QUITTÉ " + ("le camp" if avant["type"] == "camp" else "la Guest House")
        else:
            titre = "🆘 SOS — la personne est " + ("revenue au camp" if apres["type"] == "camp" else "arrivée à la Guest House")
        for a in _destinataires(s):
            if a.pk != request.user.pk:
                SimpleNotification.objects.create(user=a, titre=titre, type_notif="alerte",
                                                  message=f"{s.nom} · {libelle_lieu(situation)} · position : {_carte(s)}")
    return Response(_donnees(s, zone, sites))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def sos_position_secours(request, pk):
    """Guidage dans l'appli : le téléphone du secouriste (« Me guider ») renvoie sa position ; la personne
    en SOS la voit (« Les secours arrivent »). Réservé aux profils qui traitent les SOS."""
    s = AlerteSOS.objects.filter(pk=pk).first()
    if not s:
        return Response({"detail": "SOS introuvable."}, status=404)
    if not _peut_traiter(request.user, s):
        return Response({"detail": "Réservé aux admins, à la sécurité, au médical et au HSE."}, status=403)
    if s.statut == "clos":
        return Response({**_donnees(s), "suivi_termine": True})
    lat, lng = _nombre(request.data.get("latitude"), -90, 90), _nombre(request.data.get("longitude"), -180, 180)
    if lat is None or lng is None:
        return Response({"detail": "Position invalide."}, status=400)
    u = request.user
    pers = getattr(u, "personnel", None)
    s.secours_nom = (f"{pers.prenom} {pers.nom}".strip() if pers else "") or u.get_full_name() or u.username
    s.secours_latitude, s.secours_longitude, s.secours_date_position = lat, lng, timezone.now()
    s.save(update_fields=["secours_nom", "secours_latitude", "secours_longitude", "secours_date_position"])
    return Response(_donnees(s))
