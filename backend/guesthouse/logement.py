"""Où loge une personne (23/12/2026, Edgar : l'expatrié « doit avoir la vue sur sa chambre, Guest et camp »).
Chacun ne voit que SON logement ; la chambre n'est jamais choisie par la personne.

UN SEUL LIEU À LA FOIS (Edgar : « il ne peut pas être dans les 2 coins à la fois ») : arriver à un endroit clôt l'autre.
  arrivée confirmée à la Guest House → `quitter_camp` ; installation ou retour au camp → `quitter_guesthouse`.
Le droit du résident principal sur sa chambre du camp (ResidentPrincipal) n'est jamais touché.
Partir libère la chambre, pour les résidents permanents aussi (Edgar, 23/12/2026 : « il part et garde sa chambre ? C'est logique ? »)."""
import datetime
import logging

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import OccupationGH

logger = logging.getLogger(__name__)


def sejours_ouverts(personnel):
    """Séjours en cours puis prévus à la Guest House."""
    return OccupationGH.tous.filter(personnel=personnel, statut__in=("en_cours", "prevue")).select_related(
        "piece", "appartement__niveau__batiment").order_by("statut", "date_arrivee")


def lieu_actuel(personnel):
    """(chambre du camp, séjour Guest House) : un seul des deux au plus, là où la personne dort. Si d'anciennes données
    l'enregistrent aux deux endroits, l'arrivée la plus récente l'emporte."""
    from django.utils import timezone
    from residences.models import Batiment
    if not personnel:
        return None, None
    o = OccupationGH.tous.filter(personnel=personnel, statut="en_cours").select_related("piece").order_by("-date_arrivee").first()
    b = Batiment.objects.filter(personnel=personnel, statut="Occupé").first()
    if o and b:
        if b.date_arrivee and o.date_arrivee < b.date_arrivee <= timezone.localdate():
            return b, None
        return None, o
    return b, o


def chambre_guesthouse(personnel):
    """Code de la chambre où la personne DORT en ce moment à la Guest House, sinon ''."""
    o = lieu_actuel(personnel)[1]
    return o.piece.code if o and o.piece else ""


def quitter_camp(o):
    """Séjour Guest House commencé : la chambre que la personne occupait au camp est libérée. À appeler dans la transaction
    de l'arrivée. Renvoie les chambres libérées."""
    from django.db import transaction
    from residences.models import Batiment
    from residences.views import _cloturer_sejour_personnel
    if not o.personnel_id or o.statut != "en_cours" or o.date_arrivee > datetime.date.today():
        return []
    chambres = list(Batiment.objects.select_for_update().filter(personnel_id=o.personnel_id, statut="Occupé"))
    if not chambres:
        return []
    _cloturer_sejour_personnel(o.personnel, max([o.date_arrivee, *[b.date_arrivee for b in chambres if b.date_arrivee and b.date_arrivee <= datetime.date.today()]]))
    codes = [b.residence for b in chambres]
    transaction.on_commit(lambda: _prevenir_camp(o, codes))
    return codes


def quitter_hotels(o):
    """Il arrive dans une chambre (ou un autre hôtel) : son séjour à l'hôtel est terminé."""
    from .sejours import partir
    if o.personnel_id:
        for h in OccupationGH.tous.filter(personnel_id=o.personnel_id, hotel=True, statut="en_cours").exclude(pk=o.pk):
            partir(h.pk, max(h.date_arrivee, o.date_arrivee))


def quitter_guesthouse(personnel, date, ou):
    """La personne est arrivée au camp (« ou » = chambre ou lieu) : son séjour en cours à la Guest House se termine à cette date
    et l'Admin Guest House est prévenu. Une arrivée future ne clôt rien. Renvoie les chambres libérées."""
    from django.utils import timezone
    from .notifications import notifier_guesthouse
    from .sejours import SejourRefuse, partir
    j = timezone.localdate()
    if not personnel or (date and date > j):
        return []
    codes = []
    for o in OccupationGH.tous.filter(personnel=personnel, statut="en_cours", date_arrivee__lte=j).select_related("piece"):
        try:
            partir(o.pk, max(date or j, o.date_arrivee))
        except SejourRefuse:      # clos entre-temps par quelqu'un d'autre
            continue
        OccupationGH.tous.filter(pk=o.pk).update(vers="camp", destination="Camp Roxgold Sango")
        if o.hotel:      # parti de l'hôtel : aucune chambre à libérer ici
            continue
        codes.append(o.piece.code if o.piece else "")
        notifier_guesthouse("Départ enregistré", f"{o.occupant_nom or personnel} est au camp ({ou}). Son séjour est terminé"
                            + (f" et la chambre {o.piece.code} est libérée." if o.piece else "."))
    return codes


def _prevenir_camp(o, codes):
    try:
        from accounts.destinataires import comptes_admin
        from evenements.models import SimpleNotification
        ou = f"est maintenant à l'{o.lieu}" if o.hotel else "est arrivé(e) à la Guest House"
        for u in comptes_admin():
            SimpleNotification.objects.create(user=u, titre=f"🏠 Chambre {', '.join(codes)} libérée"[:200], type_notif="info",
                                              message=f"{o.occupant_nom or o.personnel} {ou} : sa chambre au camp est libre.")
    except Exception:
        logger.warning("_prevenir_camp : échec ignoré (non bloquant)", exc_info=True)


def doublons():
    """Séjours en cours de personnes encore enregistrées au camp (données d'avant la règle) : à vérifier par une personne."""
    return list(OccupationGH.tous.filter(statut="en_cours", personnel__batiments__statut="Occupé").select_related("piece", "personnel").distinct())


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def mon_logement(request):
    from residences.models import ResidentPrincipal
    from .notifications import personnel_de
    p = personnel_de(request.user)
    if not p:
        return Response({"camp": None, "guest_house": []})
    from .transferts import mes_courses, parcours_de
    b, actuel = lieu_actuel(p)
    rp = ResidentPrincipal.objects.filter(personnel=p, date_fin__isnull=True).select_related("batiment").first()
    camp = b or (rp.batiment if rp else None)
    # Séjour resté ouvert alors que la personne est au camp : pas affiché comme un logement
    sejours = [o for o in sejours_ouverts(p)[:6] if o.statut == "prevue" or (actuel and o.pk == actuel.pk)]
    return Response({
        "camp": {"chambre": camp.residence, "bloc": camp.bloc or "", "occupee": bool(b), "titulaire": bool(rp and rp.batiment_id == camp.pk)} if camp else None,
        "guest_house": [{
            "id": o.id, "chambre": o.piece.code if o.piece else "", "nom_chambre": o.piece.nom if o.piece else "", "appartement": o.appartement.code if o.appartement_id else "",
            "maison": o.appartement.niveau.batiment.nom if o.appartement_id else "", "hotel": o.hotel, "hotel_nom": o.hotel_nom, "hotel_chambre": o.hotel_chambre, "hotel_adresse": o.hotel_adresse, "hotel_tel": o.hotel_tel, "position": [o.hotel_lat, o.hotel_lng] if o.hotel_lat is not None and o.hotel_lng is not None else None, "arrivee": o.date_arrivee, "depart": o.date_depart, "en_cours": o.statut == "en_cours",
            "vers": o.vers, "heure_depart": o.heure_depart.strftime("%H:%M") if o.heure_depart else "", "transitoire": o.type_resident == "transitoire"} for o in sejours],
        "parcours": parcours_de(p) if p.est_expatrie or sejours else None, "courses": mes_courses(p)})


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
    from .suivi import annoncer, instantane
    photo = instantane(o)
    s = OccupationGHSerializer(o, data={"date_depart": request.data.get("date"), "heure_depart": request.data.get("heure") or None, "vers": request.data.get("vers") or ""}, partial=True)
    if not s.is_valid():
        return Response({"error": str(next(iter(s.errors.values()))[0])}, status=400)
    if not s.validated_data.get("date_depart") or s.validated_data["date_depart"] < timezone.localdate():
        return Response({"error": "Indiquez une date de départ à partir d'aujourd'hui."}, status=400)
    o = s.save()
    if (o.date_depart, o.heure_depart, o.vers) != avant:
        notifier_guesthouse("Départ annoncé", resume_depart(o) + (f"\nAvant : {avant[0]:%d/%m/%Y}" if avant[0] and avant[0] != o.date_depart else ""), deja_prevenus=(request.user,))
        from accounts.perimetres import comptes_admin_guesthouse
        annoncer(o, photo, request.user, sauf=set(comptes_admin_guesthouse().values_list("pk", flat=True)))
    return Response({"ok": True})
