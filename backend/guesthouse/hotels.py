"""Séjours à l'HÔTEL (23/12/2026, Edgar : « si on ne dort pas à la Guest on dort à l'hôtel, on doit pouvoir notifier dans quel
hôtel »). Un séjour à l'hôtel est un OccupationGH « hotel » : billets, transferts aéroport et parcours fonctionnent de la même façon, sans
jamais compter comme une chambre de la Guest House. Saisi par l'Admin Guest House ou par la personne elle-même ; l'autre est prévenu."""

from django.db import transaction
from rest_framework import permissions, serializers, viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from django.utils import timezone

from .models import HotelGH, OccupationGH
from .sejours import OUVERTS, SejourRefuse, _j, _nom, arriver, partir

TEXTES = ("hotel_nom", "hotel_adresse", "hotel_tel", "hotel_chambre")
CHAMPS = ("hotel_nom", "hotel_adresse", "hotel_tel", "date_arrivee", "date_depart", "provenance", "vers", "heure_arrivee", "heure_depart")


def gere_hotels(user):
    """L'hôtel n'est pas la Guest House : l'Admin Camp le communique aussi (Edgar, 23/12/2026)."""
    from accounts.perimetres import est_admin_guesthouse
    return bool(user and user.is_authenticated and user.is_active and (est_admin_guesthouse(user) or user.is_staff or user.is_superuser or getattr(getattr(user, "profile", None), "role", "") in ("admin", "admin_camp")))


class GereHotels(permissions.BasePermission):
    message = "Réservé aux administrateurs."

    def has_permission(self, request, view):
        return gere_hotels(request.user)


class HotelGHSerializer(serializers.ModelSerializer):
    class Meta:
        model = HotelGH
        fields = ["id", "nom", "adresse", "telephone", "latitude", "longitude"]
        extra_kwargs = {"latitude": {"min_value": -90, "max_value": 90}, "longitude": {"min_value": -180, "max_value": 180}}

    def validate_nom(self, v):
        v = " ".join(v.split())
        if HotelGH.objects.filter(nom__iexact=v).exclude(pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError("Cet hôtel est déjà dans la liste.")
        return v


class HotelViewSet(viewsets.ModelViewSet):
    """Liste des hôtels : ajouter, modifier, supprimer (tous les administrateurs)."""
    serializer_class = HotelGHSerializer
    permission_classes = [GereHotels]
    pagination_class = None
    queryset = HotelGH.objects.all()

    def perform_update(self, serializer):
        avant = serializer.instance.nom
        h = serializer.save()      # adresse ou téléphone corrigé : les séjours en cours et prévus suivent
        OccupationGH.tous.filter(hotel=True, hotel_nom=avant, statut__in=OUVERTS).update(hotel_nom=h.nom, hotel_adresse=h.adresse, hotel_tel=h.telephone, hotel_lat=h.latitude, hotel_lng=h.longitude)


def _texte(o):
    return (f"{o.lieu[:1].upper()}{o.lieu[1:]}" + (f", chambre {o.hotel_chambre}" if o.hotel_chambre else "") + (f", {o.hotel_adresse}" if o.hotel_adresse else "") + (f". Téléphone : {o.hotel_tel}" if o.hotel_tel else "")
            + f". Du {_j(o.date_arrivee)}" + (f" au {_j(o.date_depart)}." if o.date_depart else "."))


def _prevenir(o, par, titre):
    """La personne sait où elle dort ; si c'est elle qui l'indique, c'est l'Admin Guest House qui est prévenu."""
    from evenements.models import SimpleNotification
    from .notifications import notifier_guesthouse
    u = o.personnel.user if o.personnel_id and o.personnel.user_id else None
    if u and u.pk == par.pk:
        from accounts.destinataires import comptes_admin
        notifier_guesthouse(f"Hôtel {titre}", f"{_nom(o)} : {_texte(o)}", repli_super_admin=False)
        for a in comptes_admin():
            if a.pk != par.pk:
                SimpleNotification.objects.create(user=a, titre=f"🏨 Hôtel {titre}", message=f"{_nom(o)} : {_texte(o)}", type_notif="info")
    elif u and u.is_active:
        SimpleNotification.objects.create(user=u, titre=f"🏨 Votre hôtel : {titre}", message=_texte(o), type_notif="info")


def completer(o):
    """Hôtel de la liste : sa position (et l'adresse, le téléphone s'ils manquent) suit le séjour. Hôtel inconnu : pas de position inventée."""
    h = HotelGH.objects.filter(nom__iexact=o.hotel_nom).first() if o.hotel_nom else None
    o.hotel_lat, o.hotel_lng = (h.latitude, h.longitude) if h else (None, None)
    if h:
        o.hotel_adresse, o.hotel_tel = o.hotel_adresse or h.adresse, o.hotel_tel or h.telephone


def _enregistrer(o, data, par):
    """Contrôles communs à la création et à la modification. Renvoie un message d'erreur ou None."""
    from .serializers import OccupationGHSerializer
    s = OccupationGHSerializer(o, data={k: (data[k] if data[k] not in ("",) or k in ("provenance", "vers") else None) for k in CHAMPS if k in data and k not in TEXTES}, partial=True)
    if not s.is_valid():
        return str(next(iter(s.errors.values()))[0])
    for k, v in s.validated_data.items():
        setattr(o, k, v)
    for k in TEXTES:
        if k in data:
            setattr(o, k, " ".join(str(data[k] or "").split())[:OccupationGH._meta.get_field(k).max_length])
    if not o.hotel_nom:
        return "Indiquez le nom de l'hôtel."
    completer(o)
    if not o.date_arrivee or not o.date_depart:
        return "Indiquez les dates d'arrivée et de départ."
    # Une personne dort à un seul endroit : pas deux hébergements sur les mêmes nuits
    autre = OccupationGH.tous.filter(personnel_id=o.personnel_id, statut__in=OUVERTS, date_arrivee__lt=o.date_depart).exclude(pk=o.pk).exclude(date_depart__lte=o.date_arrivee).select_related("piece").first()
    if autre:
        return f"{_nom(o)} a déjà un hébergement à ces dates ({autre.lieu}, du {_j(autre.date_arrivee)}{f' au {_j(autre.date_depart)}' if autre.date_depart else ''})."
    o.save()
    return None


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def hotels(request):
    """GET : hôtels proposés (liste gérée dans Paramétrage). POST {personnel?, hotel_nom, hotel_adresse?, hotel_tel?, date_arrivee, date_depart, provenance?, vers?}."""
    from residences.models import Personnel
    from .notifications import personnel_de
    from .sorties import acces_sorties
    admin = gere_hotels(request.user)
    if not admin and not acces_sorties(request.user):
        return Response({"error": "Réservé aux expatriés et aux personnes de passage."}, status=403)
    if request.method == "GET":
        return Response(HotelGHSerializer(HotelGH.objects.all(), many=True).data)
    moi = personnel_de(request.user)
    p = Personnel.objects.filter(pk=request.data["personnel"], actif=True).first() if admin and str(request.data.get("personnel") or "").isdigit() else None if admin else moi
    if not p:
        return Response({"error": "Choisissez la personne."}, status=400)
    with transaction.atomic():
        Personnel.objects.select_for_update().get(pk=p.pk)      # deux saisies en même temps : l'une après l'autre
        o = OccupationGH(hotel=True, personnel=p, occupant_nom=f"{p.prenom} {p.nom}".strip(), type_resident="transitoire", enregistre_par=request.user, statut="prevue")
        erreur = _enregistrer(o, request.data, request.user)
        if erreur:
            return Response({"error": erreur}, status=400)
    _prevenir(o, request.user, "indiqué" if not admin else "confirmé")
    if o.date_arrivee <= timezone.localdate():
        hotels_du_jour(timezone.localdate(), o.pk)
    return Response({"id": o.pk}, status=201)


@api_view(["GET"])
@permission_classes([GereHotels])
def sejours_hotel(request):
    """Qui dort à l'hôtel, où, quelle chambre : en cours et à venir."""
    l = OccupationGH.tous.filter(hotel=True, statut__in=OUVERTS).select_related("personnel").order_by("date_arrivee", "id")
    return Response({"date": timezone.localdate(), "sejours": [{
        "id": o.pk, "nom": _nom(o), "societe": getattr(o.personnel, "societe", "") or "", "telephone": getattr(o.personnel, "telephone", "") or "", "hotel_nom": o.hotel_nom, "hotel_adresse": o.hotel_adresse,
        "hotel_tel": o.hotel_tel, "hotel_chambre": o.hotel_chambre, "date_arrivee": o.date_arrivee, "date_depart": o.date_depart, "en_cours": o.statut == "en_cours"} for o in l]})


@api_view(["GET", "PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def hotel(request, pk):
    from .notifications import personnel_de
    moi = personnel_de(request.user)
    o = OccupationGH.tous.filter(pk=pk, hotel=True, statut__in=OUVERTS).select_related("personnel__user").first()
    if not o or not (gere_hotels(request.user) or (moi and o.personnel_id == moi.pk)):
        return Response({"error": "Séjour introuvable."}, status=404)
    if request.method == "DELETE":
        o.statut = "annulee"
        o.save(update_fields=["statut"])
        _prevenir(o, request.user, "annulé")
    elif request.method == "PATCH":
        avant = _texte(o)
        with transaction.atomic():
            erreur = _enregistrer(o, request.data, request.user)
        if erreur:
            return Response({"error": erreur}, status=400)
        if _texte(o) != avant:
            _prevenir(o, request.user, "modifié")
    return Response({"id": o.pk, "occupant": _nom(o), "date_arrivee": o.date_arrivee, "date_depart": o.date_depart, "provenance": o.provenance, "vers": o.vers,
                     "hotel_nom": o.hotel_nom, "hotel_adresse": o.hotel_adresse, "hotel_tel": o.hotel_tel, "hotel_chambre": o.hotel_chambre})


def hotels_du_jour(j, pk=None):
    """Personne ne tient la réception pour nous : à l'hôtel, le séjour commence et se termine à ses dates. Sauf si la personne est encore
    logée ailleurs, ou si son chauffeur n'a pas encore confirmé la dépose (guesthouse/transferts.py)."""
    from residences.models import Batiment
    qs = OccupationGH.tous.filter(hotel=True, **({"pk": pk} if pk else {}))
    for o in qs.filter(statut="prevue", date_arrivee__lte=j):
        ailleurs = Batiment.objects.filter(personnel_id=o.personnel_id, statut="Occupé").exists() or OccupationGH.objects.filter(personnel_id=o.personnel_id, statut="en_cours").exists()
        if o.personnel_id and not ailleurs and not o.transferts.filter(sens="arrivee", moyen="vehicule").exclude(statut="fait").exists():
            try:
                arriver(o.pk, o.date_arrivee)
            except SejourRefuse:
                continue
    for o in qs.filter(statut="en_cours", date_depart__lt=j).exclude(transferts__sens="depart", transferts__statut="en_route"):
        try:
            partir(o.pk, o.date_depart)
        except SejourRefuse:
            continue
