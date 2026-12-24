"""Résident PERMANENT de la Guest House : même règle que le résident principal du camp (24/12/2026, Edgar).

* Partir libère sa chambre, comme pour tous (Edgar, 23/12/2026) ; son DROIT sur elle reste (`ResidentPermanentGH`, date_fin vide).
* Absent, sa chambre peut être prêtée. Un séjour qui chevauche son retour, ou un retour sans date, demande une confirmation explicite (409).
* Un voyage validé le ramène : sa chambre lui est rendue toute seule si elle est libre. Occupée ou en panne : lui et l'Admin Guest House
  sont prévenus, et personne n'est jamais déplacé tout seul.
* Le droit naît quand son séjour est classé « permanent ». Il finit par une décision : type modifié, changement de chambre, « Mettre fin ».
Équivalents du camp : ResidentPrincipal, conflit_residence_principale (residences/views.py), Voyage.revenir."""
import datetime
import logging

from django.db import transaction
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import APIException
from rest_framework.response import Response

from .models import OccupationGH, PieceGH, ResidentPermanentGH
from .views import AccesGuestHouse

logger = logging.getLogger(__name__)
OUI = ("1", "true", "yes", "oui")


class ChambreDUnResident(APIException):
    """La chambre est celle d'un résident permanent : 409, comme au camp ; `ignorer_conflit_residence` confirme."""
    status_code = 409


def _nom(p):
    return f"{p.prenom} {p.nom}".strip()


def actifs():
    return ResidentPermanentGH.objects.filter(date_fin__isnull=True).select_related("personnel__user", "piece")


def titulaires():
    """{piece_id: ResidentPermanentGH} des droits en cours."""
    return {r.piece_id: r for r in actifs()}


def present(r):
    return OccupationGH.objects.filter(personnel_id=r.personnel_id, piece_id=r.piece_id, statut="en_cours").exists()


def retour_prevu(r):
    """Date de son retour si elle est connue : séjour déjà prévu dans sa chambre, sinon son voyage (même recherche qu'au camp)."""
    from voyages.models import Voyage
    j = timezone.localdate()
    o = OccupationGH.objects.filter(personnel_id=r.personnel_id, piece_id=r.piece_id, statut="prevue", date_arrivee__gte=j).order_by("date_arrivee").first()
    if o:
        return o.date_arrivee
    qs = Voyage.objects.filter(personnel_id=r.personnel_id, date_retour_prevue__gte=j).exclude(statut="annule").order_by("-date_retour_prevue")
    v = qs.filter(statut__in=("planifie", "en_voyage")).first() or qs.first()
    return v.date_retour_prevue if v else None


def controler(piece, personnel_id, date_depart, ignorer=False):
    """Lever ChambreDUnResident si cette chambre est celle de quelqu'un d'autre dont le retour peut chevaucher le séjour."""
    r = actifs().filter(piece=piece).first()
    if not r or r.personnel_id == personnel_id or str(ignorer).lower() in OUI:
        return
    retour = retour_prevu(r)
    if retour and date_depart and date_depart < retour:
        return
    raise ChambreDUnResident({
        "error": f"La chambre {piece.code} est celle de {_nom(r.personnel)}, résident permanent, absent"
                 + (f", de retour le {retour:%d/%m/%Y}." if retour else ", sans date de retour connue."),
        "conflit_residence_principale": True, "resident_principal": _nom(r.personnel), "retour_prevu": str(retour) if retour else None})


def refus_declaration(piece, personnel_id):
    """Une chambre n'a qu'un résident permanent."""
    r = actifs().filter(piece=piece).exclude(personnel_id=personnel_id).first()
    return f"La chambre {piece.code} est déjà celle de {_nom(r.personnel)}, résident permanent." if r else ""


def _prevenir(p, titre, message):
    from evenements.models import SimpleNotification
    if p and p.user_id and p.user.is_active:
        SimpleNotification.objects.create(user=p.user, personnel=p, titre=titre, message=message, type_notif="info", lien="/accueil")


@receiver(post_save, sender=OccupationGH, dispatch_uid="gh_resident_permanent")
def declarer(sender, instance, raw=False, **kwargs):
    """Séjour classé « permanent » et relié à une fiche : la chambre devient la sienne. S'il en a déjà une, elle ne change que par
    « Changer de chambre » : loger ailleurs en dépannage ne lui fait pas perdre la sienne."""
    o = instance
    if raw or o.hotel or o.type_resident != "permanent" or not o.personnel_id or not o.piece_id or o.statut not in ("prevue", "en_cours"):
        return
    if actifs().filter(personnel_id=o.personnel_id).exists() or refus_declaration(o.piece, o.personnel_id):
        return
    r = ResidentPermanentGH.objects.create(personnel_id=o.personnel_id, piece_id=o.piece_id, date_debut=timezone.localdate(), affecte_par=o.enregistre_par)
    transaction.on_commit(lambda: _prevenir(r.personnel, "🏠 Votre chambre à la Guest House", f"Vous êtes résident permanent de la chambre {r.piece.code}. Après une absence, elle vous est rendue à votre retour."), robust=True)


def terminer(r, motif):
    r.date_fin, r.motif_fin = timezone.localdate(), motif[:200]
    r.save(update_fields=["date_fin", "motif_fin"])
    transaction.on_commit(lambda: _prevenir(r.personnel, "🏠 Chambre à la Guest House", f"La chambre {r.piece.code} ne vous est plus réservée comme résident permanent."), robust=True)


def type_modifie(o, avant):
    """L'Admin ne classe plus ce séjour « permanent » : le droit sur cette chambre se termine."""
    if avant == "permanent" and o.type_resident != "permanent" and o.personnel_id:
        for r in actifs().filter(personnel_id=o.personnel_id, piece_id=o.piece_id):
            terminer(r, "Type de résident modifié")


def rendre_les_chambres(j):
    """Les résidents permanents qu'un voyage validé ramène (veille comprise, comme le rattrapage du camp) retrouvent leur chambre.
    Appelée par liaison_voyages.appliquer. Renvoie (rendues, conflits)."""
    from django.core.cache import cache
    from voyages.automatisation import _convoi_suivi_en_cours
    from voyages.models import Voyage
    from .liaison_voyages import _emmene_ailleurs, _ramene_ici
    from .logement import quitter_camp
    from .notifications import notifier_guesthouse
    from .sejours import _logistique
    from .serializers import OccupationGHSerializer
    droits = {r.personnel_id: r for r in actifs()}
    if not droits:
        return 0, []
    rendues, conflits, vus = 0, [], set()
    veille = j - datetime.timedelta(days=1)
    voyages = list(Voyage.objects.filter(personnel_id__in=droits, statut_validation="valide", date_depart__gte=veille, date_depart__lte=j)
                   .exclude(statut="annule").order_by("-date_depart", "-id"))
    for v in voyages:
        r = droits[v.personnel_id]
        if v.personnel_id in vus or not _ramene_ici(v):
            continue
        vus.add(v.personnel_id)
        if any(x.personnel_id == v.personnel_id and x.pk != v.pk and x.date_depart >= v.date_depart and _emmene_ailleurs(x) for x in voyages):
            continue      # il ne fait que passer : il repart aussitôt
        siens = OccupationGH.tous.filter(personnel_id=v.personnel_id)
        # Déjà logé, déjà rendu, ou séjour annulé par l'Admin pour ce retour : rien à refaire
        if siens.filter(statut="en_cours").exists() or siens.filter(date_arrivee__gte=v.date_depart).exists() or _convoi_suivi_en_cours(v, j):
            continue
        try:
            with transaction.atomic():
                piece = PieceGH.objects.select_for_update().get(pk=r.piece_id)
                dernier = OccupationGH.objects.filter(piece=piece, statut="terminee", date_depart__isnull=False).order_by("-date_depart").values_list("date_depart", flat=True).first()
                fin = v.date_retour_prevue if v.date_retour_prevue and v.date_retour_prevue > j else None      # « je repars le », comme au camp
                s = OccupationGHSerializer(data={"piece": piece.pk, "personnel": v.personnel_id, "occupant_nom": _nom(r.personnel), "type_resident": "permanent",
                                                 "date_arrivee": max(v.date_depart, dernier) if dernier and dernier <= j else v.date_depart, "date_depart": fin, "statut": "en_cours"})
                motif = "" if piece.actif and piece.etat == "disponible" else "elle est indisponible"
                if not motif and not s.is_valid():
                    motif = str(next(iter(s.errors.values()))[0])
                if motif:
                    raise ValueError(motif)
                o = s.save()
                quitter_camp(o)
                _logistique(o, "arrivee")
        except ValueError as e:
            conflits.append(f"{piece.code} : {e}")
            if cache.add(f"gh_retour_{v.pk}", 1, 4 * 86400):
                _prevenir(r.personnel, "🏠 Votre chambre à la Guest House", f"Vous êtes de retour, mais votre chambre {piece.code} n'est pas libre. L'Admin Guest House est prévenu.")
                notifier_guesthouse("Chambre d'un résident à rendre", f"{_nom(r.personnel)}, résident permanent, est de retour. Sa chambre {piece.code} n'est pas libre : {e}")
            continue
        rendues += 1
        _prevenir(r.personnel, "🏠 Bon retour", f"Votre chambre {piece.code} à la Guest House vous a été rendue.")
        notifier_guesthouse("Chambre rendue", f"{_nom(r.personnel)}, résident permanent, est de retour chambre {piece.code}.")
    return rendues, conflits


def resume(r):
    ici = present(r)
    retour = None if ici else retour_prevu(r)
    return {"id": r.id, "personnel": r.personnel_id, "nom": _nom(r.personnel), "depuis": r.date_debut, "present": ici, "retour": retour}


@api_view(["POST"])
@permission_classes([AccesGuestHouse])
@transaction.atomic
def decider(request, pk):
    """{action: changer, piece} ou {action: fin, motif?} : décision de l'Admin Guest House sur le droit d'un résident permanent."""
    r = actifs().select_for_update(of=("self",)).filter(pk=pk).first()
    if not r:
        return Response({"error": "Ce droit est déjà terminé."}, status=404)
    if request.data.get("action") == "fin":
        terminer(r, str(request.data.get("motif") or "Fin de résidence permanente"))
        return Response({"ok": True})
    if request.data.get("action") != "changer":
        return Response({"error": "Choix inconnu."}, status=400)
    piece = PieceGH.objects.select_for_update().filter(pk=request.data.get("piece") or 0, actif=True, type_piece__est_chambre=True).first()
    if not piece:
        return Response({"error": "Choisissez une chambre."}, status=400)
    if piece.etat != "disponible":
        return Response({"error": f"La chambre {piece.code} est indisponible."}, status=400)
    refus = refus_declaration(piece, r.personnel_id)
    if refus or piece.pk == r.piece_id:
        return Response({"error": refus or "C'est déjà sa chambre."}, status=409)
    r.date_fin, r.motif_fin = timezone.localdate(), "Changement de chambre"
    r.save(update_fields=["date_fin", "motif_fin"])
    n = ResidentPermanentGH.objects.create(personnel_id=r.personnel_id, piece=piece, date_debut=timezone.localdate(), affecte_par=request.user)
    transaction.on_commit(lambda: _prevenir(r.personnel, "🏠 Votre chambre à la Guest House change", f"Chambre {r.piece.code} → {piece.code}."), robust=True)
    return Response(resume(n))
