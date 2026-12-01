"""SOS : appel à l'aide depuis le téléphone (voir AlerteSOS)."""
from datetime import timedelta

from django.contrib.auth.models import User
from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import AlerteSOS, SimpleNotification

PROFILS_SECOURS = ("securite", "medical", "hse")


def _est_admin(u):
    return u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"


def _secours():
    """Comptes prévenus : admins + profils sécurité / médical / HSE."""
    return set(User.objects.filter(is_active=True).filter(
        Q(is_staff=True) | Q(is_superuser=True) | Q(profile__role="admin")
        | Q(personnel__profil__in=PROFILS_SECOURS)))


def _peut_traiter(u):
    return _est_admin(u) or getattr(getattr(u, "personnel", None), "profil", "") in PROFILS_SECOURS


def _carte(sos):
    if sos.latitude is None or sos.longitude is None:
        return ""
    return f"https://maps.google.com/?q={sos.latitude:.6f},{sos.longitude:.6f}"


def _donnees(sos):
    return {
        "id": sos.id, "nom": sos.nom, "telephone": sos.telephone, "chambre": sos.chambre,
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


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def sos(request):
    u = request.user
    if request.method == "GET":
        qs = AlerteSOS.objects.select_related("pris_en_charge_par")
        if not _peut_traiter(u):
            qs = qs.filter(user=u)
        return Response({"peut_traiter": _peut_traiter(u), "alertes": [_donnees(s) for s in qs[:50]]})

    # Anti-doublon : un SOS encore ouvert de moins de 2 min = on complète celui-là (appuis répétés)
    recent = AlerteSOS.objects.filter(user=u, statut="ouvert",
                                      date_creation__gte=timezone.now() - timedelta(minutes=2)).first()
    pers = getattr(u, "personnel", None)
    sos = recent or AlerteSOS(user=u)
    sos.nom = (f"{pers.nom} {pers.prenom}".strip() if pers else "") or u.get_full_name() or u.username
    sos.telephone = (pers.telephone if pers else "") or ""
    if pers and not sos.chambre:
        sos.chambre = pers.batiments.filter(statut="Occupé").values_list("residence", flat=True).first() or ""
    lat, lng = _nombre(request.data.get("latitude"), -90, 90), _nombre(request.data.get("longitude"), -180, 180)
    if lat is not None and lng is not None:
        sos.latitude, sos.longitude = lat, lng
        sos.precision_m = _nombre(request.data.get("precision"), 0, 100000)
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
        details.append(f"position : {carte}" if carte else "position GPS non disponible")
        titre = "🆘 SOS — demande d'aide urgente" if not recent else "🆘 SOS — position reçue"
        for a in _secours():
            if a.pk != u.pk:
                SimpleNotification.objects.create(user=a, titre=titre, message=" · ".join(details), type_notif="alerte")
    return Response(_donnees(sos), status=201 if not recent else 200)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def sos_prendre_en_charge(request, pk):
    if not _peut_traiter(request.user):
        return Response({"detail": "Réservé aux admins, à la sécurité, au médical et au HSE."}, status=403)
    s = AlerteSOS.objects.filter(pk=pk).first()
    if not s:
        return Response({"detail": "SOS introuvable."}, status=404)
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
