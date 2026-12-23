"""Où loge une personne (23/12/2026, Edgar : l'expatrié « doit avoir la vue sur sa chambre, Guest et camp »).
Chacun ne voit que SON logement ; la chambre n'est jamais choisie par la personne."""
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import OccupationGH


def sejours_ouverts(personnel):
    """Séjours en cours puis prévus à la Guest House."""
    return OccupationGH.objects.filter(personnel=personnel, statut__in=("en_cours", "prevue")).select_related(
        "piece", "appartement__niveau__batiment").order_by("statut", "date_arrivee")


def chambre_guesthouse(personnel):
    """Code de la chambre où la personne DORT en ce moment à la Guest House, sinon ''."""
    o = sejours_ouverts(personnel).filter(statut="en_cours", piece__isnull=False).first()
    return o.piece.code if o else ""


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def mon_logement(request):
    from residences.models import Batiment, ResidentPrincipal
    from .notifications import personnel_de
    p = personnel_de(request.user)
    if not p:
        return Response({"camp": None, "guest_house": []})
    b = Batiment.objects.filter(personnel=p, statut="Occupé").first()
    rp = ResidentPrincipal.objects.filter(personnel=p, date_fin__isnull=True).select_related("batiment").first()
    camp = b or (rp.batiment if rp else None)
    return Response({
        "camp": {"chambre": camp.residence, "bloc": camp.bloc or "", "occupee": bool(b), "titulaire": bool(rp and rp.batiment_id == camp.pk)} if camp else None,
        "guest_house": [{
            "id": o.id, "chambre": o.piece.code if o.piece else "", "nom_chambre": o.piece.nom if o.piece else "", "appartement": o.appartement.code,
            "maison": o.appartement.niveau.batiment.nom, "arrivee": o.date_arrivee, "depart": o.date_depart, "en_cours": o.statut == "en_cours",
            "vers": o.vers, "heure_depart": o.heure_depart.strftime("%H:%M") if o.heure_depart else "", "transitoire": o.type_resident == "transitoire"} for o in sejours_ouverts(p)[:5]]})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def mon_depart(request):
    """{id, date, heure?, vers?} : la personne annonce ou change SON départ de la Guest House ; l'Admin Guest House est prévenu."""
    from django.utils import timezone
    from .notifications import notifier_guesthouse, personnel_de
    from .sejours import resume_depart
    from .serializers import OccupationGHSerializer
    p = personnel_de(request.user)
    o = sejours_ouverts(p).filter(pk=request.data.get("id") or 0).first() if p else None
    if not o:
        return Response({"error": "Séjour introuvable."}, status=404)
    avant = (o.date_depart, o.heure_depart, o.vers)
    s = OccupationGHSerializer(o, data={"date_depart": request.data.get("date"), "heure_depart": request.data.get("heure") or None, "vers": request.data.get("vers") or ""}, partial=True)
    if not s.is_valid():
        return Response({"error": str(next(iter(s.errors.values()))[0])}, status=400)
    if not s.validated_data.get("date_depart") or s.validated_data["date_depart"] < timezone.localdate():
        return Response({"error": "Indiquez une date de départ à partir d'aujourd'hui."}, status=400)
    o = s.save()
    if (o.date_depart, o.heure_depart, o.vers) != avant:
        notifier_guesthouse("Départ annoncé", resume_depart(o) + (f"\nAvant : {avant[0]:%d/%m/%Y}" if avant[0] and avant[0] != o.date_depart else ""), deja_prevenus=(request.user,))
    return Response({"ok": True})
