"""Demandes vues depuis l'espace Guest House (étape 6 du plan validé, 23/12/2026) : chaque demande avec la personne, son logement et son
voyage, pour chercher, trier et décider au même endroit. Lecture seule : valider, loger ou refuser gardent leurs adresses et leurs règles.
Périmètre : celui de la liste existante (accounts.perimetres.q_demandes_guesthouse), plus ses propres demandes."""
from django.db.models import Case, IntegerField, Prefetch, Q, Value, When
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .models import HebergementExterneGH, OccupationGH
from .views import AccesGuestHouse, besoin_hebergement

LIMITE = 1000      # les demandes ouvertes d'abord ; `total` dit s'il y en a plus
OUVERTES = ("en_attente", "proposition", "acceptee")


def _logements(ids):
    """{demande: {genre, libelle, debut, fin}} : la solution déjà trouvée, chambre ou hôtel avant « se loge seul »."""
    out = {}
    for e in HebergementExterneGH.objects.filter(annule=False, demande__in=ids):
        out[e.demande_id] = {"genre": e.solution, "libelle": (f"Hôtel {e.nom_hotel}".strip() if e.solution == "hotel" else "Se loge par ses propres moyens"), "debut": None, "fin": None}
    for o in OccupationGH.tous.filter(demande__in=ids).exclude(statut="annulee").select_related("piece", "appartement").order_by("id"):
        out[o.demande_id] = {"genre": "hotel" if o.hotel else "chambre", "libelle": o.lieu[:1].upper() + o.lieu[1:], "debut": o.date_arrivee, "fin": o.date_depart}
    return out


def _ligne(d, logements, a_revoir, j):
    don = d.donnees if isinstance(d.donnees, dict) else {}
    p = getattr(d.demandeur, "personnel", None)
    vivante, b = d.statut not in ("annulee", "rejetee"), besoin_hebergement(d)
    guest = d.type_demande == "voyage" or (d.type_demande == "reservation_residence" and don.get("hebergement") == "guesthouse")
    logement = logements.get(d.id) if vivante else None
    if not logement and vivante and guest and b and b[0] and (b[1] or b[0]) >= j:
        logement = {"genre": "a_loger", "libelle": "À loger", "debut": b[0], "fin": b[1]}
    v = next(iter(d.voyages_generes.all()), None)
    return {
        "id": d.id, "type_demande": d.type_demande, "type_label": d.get_type_demande_display(), "statut": d.statut, "statut_label": d.get_statut_display(),
        "nom": d.demandeur.get_full_name() or d.demandeur.username, "personnel": p.id if p else None, "expatrie": bool(p and p.est_expatrie), "societe": p.societe if p else "",
        "pays": p.pays_origine if p else "", "site": p.site_origine.nom if p and p.site_origine_id else "",
        "debut": d.date_debut_souhaitee, "fin": d.date_fin_souhaitee, "creee": d.date_creation, "traitee": d.date_traitement,
        "origine": don.get("origine") or "", "destination": don.get("destination") or "", "motif": don.get("motif") or "", "vol": don.get("numero_vol") or "",
        "message": d.message_demandeur, "reponse": d.commentaire_admin, "traite_par": (d.traite_par.get_full_name() or d.traite_par.username) if d.traite_par else "",
        "transit": bool(b and b[2]), "camp": not (p and p.est_expatrie and guest), "logement": logement, "ecart": d.id in a_revoir,
        "voyage": {"id": v.id, "statut": v.statut, "statut_label": v.get_statut_display(), "date": v.date_depart} if v else None,
    }


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def liste(request):
    """?demande=<id> : une seule demande, même hors du périmètre quand le compte peut déjà l'ouvrir (lien d'une notification)."""
    from accounts.perimetres import q_demandes_guesthouse
    from residences.models import Demande
    from voyages.models import Voyage
    from .suivi import ecarts
    u, seule = request.user, request.query_params.get("demande")
    perimetre = q_demandes_guesthouse() | Q(demandeur=u)
    if seule:
        if not seule.isdigit() or len(seule) > 9:
            return Response({"error": "Demande introuvable."}, status=404)
        qs = Demande.objects.filter(pk=seule)
        qs = qs if u.is_staff or u.is_superuser else qs.filter(perimetre)
    else:
        qs = Demande.objects.filter(perimetre)
    total = qs.count()
    l = list(qs.select_related("demandeur__personnel__site_origine", "traite_par").defer("demandeur__personnel__qr_code_data")
             .prefetch_related(Prefetch("voyages_generes", queryset=Voyage.objects.only("id", "statut", "date_depart", "demande_origine_id").order_by("-id")))
             .annotate(rang=Case(When(statut__in=OUVERTES, then=Value(0)), default=Value(1), output_field=IntegerField())).order_by("rang", "-date_creation")[:LIMITE])
    if seule and not l:
        return Response({"error": "Cette demande n'existe plus, ou n'est pas suivie par la Guest House."}, status=404)
    logements, a_revoir, j = _logements([d.id for d in l]), {e["demande"] for e in ecarts()}, timezone.localdate()
    return Response({"total": total, "demandes": [_ligne(d, logements, a_revoir, j) for d in l]})
