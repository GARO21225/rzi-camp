"""Centre de Mobilité de la Guest House (24/12/2026, Edgar) : pour chaque trajet, le NOMBRE de passagers et les informations des seules
personnes qui passent par la Guest House (chambre, vol, suite du voyage). Lecture seule : les convois sont gérés par le camp, les
billets et les transferts dans « Parcours ». Qui passe par la Guest House : voyages/perimetre_gh.py, seule règle."""
import datetime

from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .models import OccupationGH
from .transferts import _hm, _tel, billet
from .views import AccesGuestHouse, transit_guesthouse

PASSES_JOURS = 90


def _vol(numero, d, h):
    return {"numero": numero or "", "date": d, "heure": _hm(h) or "", "complet": bool(numero and d)}


def _sejour(o):
    return {"id": o.id, "lieu": o.lieu, "maison": o.appartement.niveau.batiment.nom if o.appartement_id else "", "arrivee": o.date_arrivee, "depart": o.date_depart,
            "heure_depart": _hm(o.heure_depart) or "", "provenance": o.provenance, "vers": o.vers, "statut": o.statut,
            "vol_arrivee": _vol(*billet(o, "arrivee")) if o.provenance == "aeroport" else None,
            "vol_depart": _vol(*billet(o, "depart")) if o.vers == "aeroport" else None}


def _sans_sejour(d):
    """Passage demandé, chambre pas encore attribuée : ce que dit la demande."""
    from .views import provenance_transit, vers_apres_transit
    t = transit_guesthouse(d) if d else None
    if not t:
        return None
    o = OccupationGH(demande=d, provenance=provenance_transit(d), vers=vers_apres_transit(d))
    return {"id": None, "lieu": "", "maison": "", "arrivee": t[0], "depart": t[1], "heure_depart": "", "provenance": o.provenance, "vers": o.vers, "statut": "a_prevoir",
            "vol_arrivee": _vol(*billet(o, "arrivee")) if o.provenance == "aeroport" else None, "vol_depart": _vol(*billet(o, "depart")) if o.vers == "aeroport" else None}


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def mobilite(request):
    """?passes=1 : trajets terminés des 90 derniers jours ; sinon en cours et à venir."""
    from voyages.models import Rotation, SuiviConvoi, Voyage
    from voyages.perimetre_gh import fin_trajet, se_touchent, voyages_guesthouse
    j, passes = timezone.localdate(), request.query_params.get("passes") == "1"
    qs = Voyage.objects.filter(pk__in=voyages_guesthouse()).exclude(statut="annule").exclude(statut_validation="refuse").select_related("personnel", "demande_origine")
    qs = (qs.filter(statut="retour", date_depart__gte=j - datetime.timedelta(days=PASSES_JOURS)) if passes else qs.exclude(statut="retour"))
    voyages = list(qs.defer("vehicule_photo", "personnel__qr_code_data").order_by("date_depart", "heure_depart", "id"))
    sejours = {}
    for o in OccupationGH.objects.exclude(statut="annulee").filter(personnel__in={v.personnel_id for v in voyages}).select_related("piece", "demande", "appartement__niveau__batiment").order_by("date_arrivee"):
        sejours.setdefault(o.personnel_id, []).append(o)
    ids = {v.rotation_id for v in voyages if v.rotation_id}
    convois = {c.rotation_id: c for c in Rotation.objects.filter(rotation_id__in=ids).defer("vehicule_photo")}
    suivis = dict(SuiviConvoi.objects.filter(rotation__rotation_id__in=ids).values_list("rotation__rotation_id", "statut"))
    nombre = {}
    for r in Voyage.objects.filter(rotation_id__in=ids).exclude(statut="annule").exclude(statut_validation="refuse").values_list("rotation_id", flat=True):
        nombre[r] = nombre.get(r, 0) + 1
    trajets = {}
    for v in voyages:
        c = convois.get(v.rotation_id) if v.rotation_id else None
        cle = f"c{v.rotation_id}" if v.rotation_id else f"v{v.pk}"
        t = trajets.setdefault(cle, {
            "cle": cle, "convoi": bool(v.rotation_id), "date": c.date_depart if c else v.date_depart, "heure": _hm((c or v).heure_depart) or "",
            "origine": (c and c.origine) or v.origine, "destination": (c and c.destination) or v.destination, "statut": v.statut,
            "vehicule": (c or v).vehicule or "", "conducteur": (c or v).conducteur or "", "nb_passagers": nombre.get(v.rotation_id, 1) if v.rotation_id else 1, "personnes": []})
        if v.rotation_id in suivis:
            t["statut"] = "retour" if suivis[v.rotation_id] == "arrive" else "en_voyage"
        fin = fin_trajet(v.date_depart, v.date_retour_prevue, v.trajet_aller_seul, v.destination)
        siens = [o for o in sejours.get(v.personnel_id, []) if se_touchent(v.date_depart, fin, o.date_arrivee, None if o.statut == "en_cours" else o.date_depart)]
        p = v.personnel
        t["personnes"].append({
            "voyage": v.pk, "personnel": p.pk, "nom": f"{p.prenom} {p.nom}".strip(), "societe": p.societe or "", "telephone": _tel(p), "expatrie": p.est_expatrie,
            "origine": v.origine, "destination": v.destination, "a_valider": v.statut_validation == "en_attente",
            "sejour": _sejour(min(siens, key=lambda o: abs((o.date_arrivee - v.date_depart).days))) if siens else _sans_sejour(v.demande_origine)})
    liste = sorted(trajets.values(), key=lambda t: (t["date"], t["heure"]), reverse=passes)
    return Response({"date": j, "trajets": liste[:200]})
