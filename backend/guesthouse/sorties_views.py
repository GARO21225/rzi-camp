"""API des sorties en ville : /api/guesthouse/sorties/… (droits : sorties.acces_sorties ; modification : Admin Guest House)."""
import logging

from django.core.cache import cache
from rest_framework import permissions, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from accounts.perimetres import est_admin_guesthouse

from .models import LieuSortieGH
from .sorties import acces_sorties, actualiser_lieux, guest_house, itineraire

logger = logging.getLogger(__name__)


class AccesSorties(permissions.BasePermission):
    message = "Réservé aux résidents de la Guest House et aux expatriés."

    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS:
            return acces_sorties(request.user)
        return est_admin_guesthouse(request.user)


class LieuSortieSerializer(serializers.ModelSerializer):
    class Meta:
        model = LieuSortieGH
        fields = ["id", "nom", "categorie", "latitude", "longitude", "adresse", "telephone", "horaires", "note", "recommande", "actif",
                  "distance_m", "duree_s"]
        read_only_fields = ["distance_m", "duree_s"]
        extra_kwargs = {"latitude": {"min_value": -90, "max_value": 90}, "longitude": {"min_value": -180, "max_value": 180}}


def _point(texte):
    try:
        lat, lng = (float(x) for x in str(texte or "").split(","))
    except ValueError:
        return None
    return (lat, lng) if -90 <= lat <= 90 and -180 <= lng <= 180 else None


class LieuSortieViewSet(viewsets.ModelViewSet):
    serializer_class = LieuSortieSerializer
    permission_classes = [AccesSorties]
    pagination_class = None

    def get_queryset(self):
        qs = LieuSortieGH.objects.all()
        return qs if est_admin_guesthouse(self.request.user) else qs.filter(actif=True)

    def list(self, request, *args, **kwargs):
        b = guest_house(request.user)
        return Response({
            "guest_house": {"nom": b.nom, "latitude": b.latitude, "longitude": b.longitude} if b else None,
            "categories": [{"code": c, "libelle": l} for c, l in LieuSortieGH.CATEGORIES],
            "lieux": self.get_serializer(self.get_queryset(), many=True).data, "admin": est_admin_guesthouse(request.user)})

    def perform_create(self, serializer):
        serializer.save(modifie=True)

    def perform_update(self, serializer):
        d = serializer.validated_data
        deplace = any(k in d and d[k] != getattr(serializer.instance, k) for k in ("latitude", "longitude"))
        serializer.save(modifie=True, **({"distance_m": None, "duree_s": None} if deplace else {}))

    def destroy(self, request, *args, **kwargs):
        """Lieu repris d'OpenStreetMap : masqué (sinon la prochaine mise à jour le remettrait)."""
        x = self.get_object()
        if x.osm_id:
            LieuSortieGH.objects.filter(pk=x.pk).update(actif=False, modifie=True)
            return Response({"masque": True})
        x.delete()
        return Response(status=204)

    @action(detail=False, methods=["get"])
    def itineraire(self, request):
        de, vers = _point(request.query_params.get("de")), _point(request.query_params.get("vers"))
        if not de or not vers:
            return Response({"error": "Départ ou arrivée invalide."}, status=400)
        cle = f"gh_itineraire_nb_{request.user.pk}"
        cache.add(cle, 0, 60)
        try:
            trop = cache.incr(cle) > 30
        except ValueError:
            trop = False
        if trop:
            return Response({"error": "Trop de demandes. Réessayez dans une minute."}, status=429)
        return Response(itineraire(de, vers))

    @action(detail=False, methods=["post"])
    def actualiser(self, request):
        if not guest_house():
            return Response({"error": "Placez d'abord la Guest House sur la carte."}, status=400)
        if not cache.add("gh_sorties_manuel", 1, 300):
            return Response({"error": "Mise à jour déjà lancée. Réessayez dans 5 minutes."}, status=429)
        try:
            n = actualiser_lieux()
        except Exception:
            logger.exception("Sorties : mise à jour des lieux en échec")
            cache.delete("gh_sorties_manuel")
            return Response({"error": "Le service des lieux ne répond pas. Réessayez plus tard ; les lieux déjà connus sont gardés."}, status=502)
        return Response({"lieux": n})
