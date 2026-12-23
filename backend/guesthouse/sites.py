"""Sites d'origine (étape 6 du plan validé, 23/12/2026) : liste réglable par l'Admin Guest House, lue par tous ceux qui remplissent
une fiche du personnel. Vide au départ : aucun site n'est inventé."""
from django.db.models import Count
from rest_framework import permissions, serializers, viewsets
from rest_framework.response import Response

from accounts.perimetres import est_admin_guesthouse

from .models import SiteOrigineGH


class _Droit(permissions.BasePermission):
    message = "Réservé à l'Admin Guest House et au Super Admin."

    def has_permission(self, request, view):
        u = request.user
        if not (u and u.is_authenticated):
            return False
        if request.method in permissions.SAFE_METHODS:
            from residences.views import PersonnelViewSet
            return bool(PersonnelViewSet._gere_fiches(u) or est_admin_guesthouse(u))
        return est_admin_guesthouse(u)


class SiteOrigineSerializer(serializers.ModelSerializer):
    personnes = serializers.IntegerField(source="nb", read_only=True, default=0)

    class Meta:
        model = SiteOrigineGH
        fields = ["id", "nom", "personnes"]

    def validate_nom(self, v):
        v = " ".join(v.split())
        if SiteOrigineGH.objects.filter(nom__iexact=v).exclude(pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError("Ce site est déjà dans la liste.")
        return v


class SiteOrigineViewSet(viewsets.ModelViewSet):
    serializer_class = SiteOrigineSerializer
    permission_classes = [_Droit]
    pagination_class = None
    queryset = SiteOrigineGH.objects.annotate(nb=Count("personnes")).order_by("nom")

    def destroy(self, request, *args, **kwargs):
        s = self.get_object()
        if s.nb:
            qui = "Une fiche du personnel a ce site : changez-la" if s.nb == 1 else f"{s.nb} fiches du personnel ont ce site : changez-les"
            return Response({"error": f"{qui} d'abord, ou renommez le site."}, status=409)
        return super().destroy(request, *args, **kwargs)
