"""API des sorties en ville : /api/guesthouse/sorties/… (droits : sorties.acces_sorties ; modification : Admin Guest House)."""
import logging

from django.core.cache import cache
from django.db.models import Q
from rest_framework import permissions, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from accounts.perimetres import est_admin_guesthouse

from .models import LieuSortieGH
from .sorties import RAYON_M, acces_sorties, actualiser_ou_deleguer, chercher, itineraire, lieux_autour, maisons, mon_hotel, pres_de, recevoir_lieux, semer_lieux

logger = logging.getLogger(__name__)


class AccesSorties(permissions.BasePermission):
    message = "Réservé aux résidents de la Guest House et aux expatriés."

    def has_permission(self, request, view):
        if request.method in permissions.SAFE_METHODS or view.action in ("autour", "rechercher"):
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
        """Lieux de la ville de la Guest House ; ceux autour de la personne : POST autour/. Un lieu ajouté à la main est toujours là."""
        semer_lieux()
        toutes, mienne = maisons(request.user)
        hotel = mon_hotel(request.user)
        ids = {x.pk for b in toutes for x in pres_de((b.latitude, b.longitude), RAYON_M + 8000)}
        qs = self.get_queryset().filter(Q(pk__in=ids) | Q(osm_id__isnull=True) | Q(recommande=True))
        return Response({
            "guest_houses": [{"id": b.id, "nom": b.nom, "latitude": b.latitude, "longitude": b.longitude, "mienne": b == mienne and not hotel} for b in toutes] + ([hotel] if hotel else []),
            "categories": [{"code": c, "libelle": l} for c, l in LieuSortieGH.CATEGORIES],
            "lieux": self.get_serializer(qs, many=True).data, "admin": est_admin_guesthouse(request.user)})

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

    def _trop(self, quoi, maximum):
        cle = f"gh_{quoi}_nb_{self.request.user.pk}"
        cache.add(cle, 0, 60)
        try:
            return cache.incr(cle) > maximum
        except ValueError:
            return False

    @action(detail=False, methods=["post"])
    def autour(self, request):
        """{de: "lat,lng"} dans le corps (jamais dans l'adresse : elle est journalisée) → {lieux, etat: ok|en_cours|panne}."""
        de = _point(request.data.get("de"))
        if not de:
            return Response({"error": "Position invalide."}, status=400)
        if self._trop("autour", 20):
            return Response({"error": "Trop de demandes. Réessayez dans une minute."}, status=429)
        lieux, etat = lieux_autour(de)
        admin = est_admin_guesthouse(request.user)
        return Response({"lieux": self.get_serializer([x for x in lieux if x.actif or admin], many=True).data, "etat": etat})

    @action(detail=False, methods=["post"], url_path="chercher")
    def rechercher(self, request):
        """{q, de?: "lat,lng"} → lieux de tout le pays. La position reste dans le corps, jamais dans l'adresse."""
        if self._trop("chercher", 60):
            return Response({"error": "Trop de demandes. Réessayez dans une minute."}, status=429)
        semer_lieux()
        return Response({"lieux": self.get_serializer(chercher(str(request.data.get("q") or "")[:80], _point(request.data.get("de"))), many=True).data})

    @action(detail=False, methods=["get"])
    def itineraire(self, request):
        de, vers = _point(request.query_params.get("de")), _point(request.query_params.get("vers"))
        if not de or not vers:
            return Response({"error": "Départ ou arrivée invalide."}, status=400)
        if self._trop("itineraire", 30):
            return Response({"error": "Trop de demandes. Réessayez dans une minute."}, status=429)
        r = itineraire(de, vers)
        return Response(r) if r else Response({"error": "Le service d'itinéraire ne répond pas."}, status=503)

    @action(detail=False, methods=["post"])
    def actualiser(self, request):
        if not maisons()[0]:
            return Response({"error": "Placez d'abord la Guest House sur la carte."}, status=400)
        if not cache.add("gh_sorties_manuel", 1, 300):
            return Response({"error": "Mise à jour déjà lancée. Réessayez dans 5 minutes."}, status=429)
        try:
            n, a_lire = actualiser_ou_deleguer()
        finally:
            cache.delete("gh_sorties_manuel")
        return Response({"lieux": n, "a_lire": a_lire})

    @action(detail=False, methods=["post"])
    def recevoir(self, request):
        """Lieux lus dans OpenStreetMap par le téléphone de l'administrateur, quand le serveur est refusé (sorties.actualiser_ou_deleguer)."""
        b = next((m for m in maisons()[0] if str(m.pk) == str(request.data.get("maison"))), None)
        if not b:
            return Response({"error": "Guest House inconnue ou pas placée sur la carte."}, status=400)
        try:
            return Response({"lieux": recevoir_lieux(b, request.data.get("reponse"))})
        except ValueError:
            logger.warning("Sorties : réponse du téléphone refusée", exc_info=True)
            return Response({"error": "La réponse d'OpenStreetMap est illisible : rien n'a été changé."}, status=400)
