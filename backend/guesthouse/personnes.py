"""Fiche d'une personne suivie par la Guest House (étape 4 du plan validé, 23/12/2026) : logement, parcours, séjours, hôtels,
transferts, voyages, demandes et plaintes au même endroit. Lecture seule ; chaque ligne renvoie à son écran.
Accès : Admin Guest House et Super Admin, et seulement les expatriés ou les personnes qui logent (ou ont logé) ici."""
from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .models import OccupationGH
from .views import AccesGuestHouse

LIMITE = 100      # par rubrique ; `total` dit s'il y en a plus


def _suivies():
    from residences.models import Personnel
    return Personnel.objects.filter(Q(est_expatrie=True) | Q(pk__in=OccupationGH.tous.filter(personnel__isnull=False).values("personnel_id")))


def _hm(h):
    return h.strftime("%H:%M") if h else ""


def lieux(ids):
    """{personne: {genre, libelle}} : là où elle est maintenant, en 3 requêtes. Rien d'enregistré = absente du résultat."""
    from residences.models import Batiment
    from voyages.models import Voyage
    j, out, camp = timezone.localdate(), {}, {}
    for b in Batiment.objects.filter(personnel__in=ids, statut="Occupé").only("personnel_id", "residence", "date_arrivee"):
        camp[b.personnel_id] = b
        out[b.personnel_id] = {"genre": "camp", "libelle": f"Camp, chambre {b.residence}"}
    for o in OccupationGH.tous.filter(personnel__in=ids, statut="en_cours").select_related("piece").order_by("date_arrivee"):
        b = camp.get(o.personnel_id)
        if b and b.date_arrivee and o.date_arrivee < b.date_arrivee <= j:      # même règle que logement.lieu_actuel
            continue
        out[o.personnel_id] = {"genre": "hotel" if o.hotel else "guesthouse", "libelle": o.lieu[:1].upper() + o.lieu[1:]}
    for v in Voyage.objects.filter(personnel__in=ids, statut="en_voyage").only("personnel_id", "origine", "destination"):
        if v.personnel_id not in out:
            out[v.personnel_id] = {"genre": "voyage", "libelle": f"En route vers {v.destination or 'destination non précisée'}"}
    return out


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def liste(request):
    """Expatriés et personnes logées ou attendues ici : où elles sont, ce qui vient ensuite."""
    from .transferts import parcours
    ouverts = OccupationGH.tous.filter(statut__in=("prevue", "en_cours"), personnel__isnull=False).values("personnel_id")
    l = list(_suivies().filter(actif=True).filter(Q(est_expatrie=True) | Q(pk__in=ouverts)).select_related("site_origine").only("id", "nom", "prenom", "societe", "pays_origine", "est_expatrie", "site_origine__nom").order_by("nom", "prenom"))
    ou, suivi = lieux([p.pk for p in l]), parcours(l)
    return Response({"personnes": [{
        "id": p.pk, "nom": f"{p.prenom} {p.nom}".strip(), "societe": p.societe or "", "pays": p.pays_origine or "", "site": p.site_origine.nom if p.site_origine_id else "", "expatrie": p.est_expatrie, "lieu": ou.get(p.pk),
        "prochaine": suivi[p.pk]["prochaine"] if p.pk in suivi else None, "a_faire": suivi[p.pk]["a_faire"] if p.pk in suivi else 0} for p in l]})


def _coupe(qs, rendu):
    n = qs.count()
    return {"total": n, "lignes": [rendu(x) for x in qs[:LIMITE]]}


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def fiche(request, pk):
    from residences.models import Demande, Plainte
    from voyages.models import Voyage
    from .transferts import billet, etat_transfert, libelle_sens, parcours_de
    p = _suivies().select_related("user", "site_origine").filter(pk=pk).first()
    if not p:
        return Response({"error": "Personne introuvable, ou qui n'est pas suivie par la Guest House."}, status=404)
    j = timezone.localdate()

    def sejour(o):
        fin = min(o.date_depart, j) if o.date_depart and o.statut == "terminee" else j if o.statut == "en_cours" else None
        vols = [f"{'arrivée' if s == 'arrivee' else 'départ'} {billet(o, s)[0]}" for s in ("arrivee", "depart") if billet(o, s)[0]]
        return {"id": o.id, "lieu": o.lieu[:1].upper() + o.lieu[1:], "hotel": o.hotel, "date_arrivee": o.date_arrivee, "date_depart": o.date_depart, "statut": o.statut,
                "statut_label": o.get_statut_display(), "type_resident": o.get_type_resident_display() if o.type_resident else "", "nuits": max((fin - o.date_arrivee).days, 0) if fin else None,
                "vols": vols, "transferts": [{"sens": libelle_sens(o, t.sens), "statut": etat_transfert(t), "qui": t.chauffeur_nom or t.get_moyen_display()} for t in o.transferts.all()],
                "demande": o.demande_id, "piece": o.piece_id}

    sejours = _coupe(OccupationGH.tous.filter(personnel=p).select_related("piece", "demande").prefetch_related("transferts").order_by("-date_arrivee", "-id"), sejour)
    demandes = Demande.objects.filter(demandeur=p.user) if p.user_id else Demande.objects.none()
    plaintes = Plainte.objects.filter(occupant=p)
    return Response({
        "personne": {"id": p.pk, "nom": f"{p.prenom} {p.nom}".strip(), "societe": p.societe or "", "departement": p.departement or "", "pays": p.pays_origine or "", "site": p.site_origine.nom if p.site_origine_id else "", "expatrie": p.est_expatrie,
                     "actif": p.actif, "telephone": p.telephone or "", "telephone_2": p.telephone_2 or "", "whatsapp": p.numero_whatsapp or "", "email": p.email or "",
                     "compte": bool(p.user_id and p.user.is_active)},
        "lieu": lieux([p.pk]).get(p.pk), "parcours": parcours_de(p), "sejours": sejours,
        # Nuits comptées sur les séjours commencés seulement, jusqu'à aujourd'hui pour celui en cours
        "nuits": {"guesthouse": sum(s["nuits"] or 0 for s in sejours["lignes"] if not s["hotel"]), "hotel": sum(s["nuits"] or 0 for s in sejours["lignes"] if s["hotel"])},
        "voyages": _coupe(Voyage.objects.filter(personnel=p).defer("vehicule_photo").order_by("-date_depart", "-id"), lambda v: {
            "id": v.id, "origine": v.origine, "destination": v.destination, "date_depart": v.date_depart, "heure": _hm(v.heure_depart), "date_retour": v.date_retour_prevue,
            "statut": v.statut, "statut_label": v.get_statut_display(), "validation": v.statut_validation, "convoi": v.rotation_id or ""}),
        "demandes": _coupe(demandes.order_by("-date_creation"), lambda d: {
            "id": d.id, "type": d.get_type_demande_display(), "statut": d.statut, "statut_label": d.get_statut_display(), "date": d.date_creation, "debut": d.date_debut_souhaitee, "fin": d.date_fin_souhaitee}),
        "plaintes": _coupe(plaintes.defer("photo_base64", "photo_resolution_base64").order_by("-date_creation"), lambda x: {
            "id": x.id, "categorie": x.categorie, "lieu": x.lieu, "statut": x.statut, "statut_label": x.get_statut_display(), "date": x.date_creation}),
    })
