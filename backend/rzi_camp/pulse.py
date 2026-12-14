"""Point de contrôle ultra-léger interrogé toutes les 3 s par le navigateur (appli affichée).

Renvoie de simples « signatures » (comptes + dates max) : le frontend ne recharge une page
que lorsque la signature de son domaine change. Résultat mis en cache 3 s par utilisateur,
donc quelle que soit l'affluence la base reçoit au plus ~1 calcul / 3 s / utilisateur.
"""
from django.core.cache import cache
from django.db.models import Count, Max, Q
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
import logging
logger = logging.getLogger(__name__)

TTL_S = 3


def _sig(d):
    return "|".join(str(v) for v in d.values())


def _repartition(qs, champ="statut"):
    """Signature des statuts (une annulation, un retrait d'assignation... ne
    changent aucune date mais doivent quand même rafraîchir les écrans)."""
    return ",".join(f"{k}:{n}" for k, n in sorted(qs.values_list(champ).annotate(n=Count("id")).order_by()))


def _calculer(u):
    profil = getattr(getattr(u, "profile", None), "role", "")
    admin = bool(u.is_staff or u.is_superuser or profil == "admin")
    technicien = profil == "technicien"
    out = {}

    from evenements.models import SimpleNotification, Notification
    n = SimpleNotification.objects.filter(user=u)
    a = n.aggregate(non_lues=Count("id", filter=Q(lu=False)), dernier=Max("id"))
    ev, dernier_ev = 0, 0
    try:
        if hasattr(u, "personnel"):
            e = Notification.objects.filter(personnel=u.personnel).aggregate(
                non_lues=Count("id", filter=Q(lu=False)), dernier=Max("id"))
            ev, dernier_ev = e["non_lues"] or 0, e["dernier"] or 0
    except Exception:
        logger.warning("_calculer : échec ignoré (non bloquant)", exc_info=True)
    # dernier_ev : une invitation / notification d'ÉVÉNEMENT doit aussi faire sonner la cloche
    out["notifs"] = {"non_lues": (a["non_lues"] or 0) + ev, "dernier": a["dernier"] or 0, "dernier_ev": dernier_ev}

    # Alertes campus + événements d'urgence : visibles de TOUT utilisateur
    # connecté (même sans fiche personnel, ex. compte admin) pour déclencher
    # bannière + sirène en temps réel.
    out["alertes"] = _alertes()   # jamais partagé : une alerte / sirène doit apparaître sans attendre

    from residences.models import Plainte
    out["demandes"] = _partage("demandes_admin", lambda: _demandes(None)) if admin else _demandes(u)
    out["incidents"] = _partage("incidents_admin", lambda: _incidents(None)) if admin else _incidents(u)
    if admin:
        out["plaintes"] = _partage("plaintes_admin", lambda: _plaintes(Plainte.objects.all()))
    else:
        out["plaintes"] = _plaintes(Plainte.objects.filter(Q(affecte_a=u) | Q(utilisateur=u)) if technicien else Plainte.objects.filter(utilisateur=u))
    out["resto"] = _partage("resto", _resto)
    return out


def _partage(nom, calcul):
    """Partie IDENTIQUE pour tous (ou pour tous les admins) : calculée au plus une fois par TTL_S pour
    tout le camp au lieu d'une fois par utilisateur (03/12/2026 — test de charge 400 utilisateurs : le
    pouls, appelé toutes les 3 s par chaque appli ouverte, coûtait ~40 ms de calcul par appel)."""
    cle = f"pulse_partage:{nom}"
    d = cache.get(cle)
    if d is None:
        d = calcul()
        cache.set(cle, d, TTL_S)
    return d


def _alertes():
    # Alertes campus + événements d'urgence : visibles de TOUT utilisateur connecté (même sans fiche
    # personnel, ex. compte admin) pour déclencher bannière + sirène en temps réel.
    from evenements.models import AlerteCampus, Evenement
    al = AlerteCampus.objects.filter(active=True).aggregate(n=Count("id"), dernier=Max("id"))
    ev = Evenement.objects.filter(type_event__in=["alerte", "securite"], statut__in=["planifie", "en_cours"]).aggregate(n=Count("id"), dernier=Max("id"))
    return {"sig": _sig({**al, "e": ev["n"], "ed": ev["dernier"]})}


def _demandes(u):
    from residences.models import Demande
    dq = Demande.objects.all() if u is None else Demande.objects.filter(demandeur=u)
    a = dq.aggregate(n=Count("id"), att=Count("id", filter=Q(statut="en_attente")), prop=Count("id", filter=Q(statut="proposition")),
                     dernier=Max("id"), t=Max("date_traitement"), r=Max("date_reponse"))
    return {"sig": _sig(a)}


def _incidents(u):
    from maintenance.models import Incident
    from maintenance.models import CommentaireIncident
    # Tout non-admin voit ses dossiers déclarés ET ceux qui lui sont assignés
    # (un admin peut assigner à un rôle autre que « technicien »).
    iq = Incident.objects.all() if u is None else Incident.objects.filter(Q(assigne_a=u) | Q(auteur=u))
    a = iq.aggregate(n=Count("id"), nouv=Count("id", filter=Q(statut="declare")), dernier=Max("id"), asg=Max("date_assignation"),
                     deb=Max("date_debut"), res=Max("date_resolution"), clo=Max("date_cloture"))
    # Messages, photos avant/après, escalades : nouveaux commentaires
    a["cmt"] = CommentaireIncident.objects.filter(incident__in=iq).aggregate(m=Max("id"))["m"]
    a["st"] = _repartition(iq)
    return {"sig": _sig(a)}


def _plaintes(pq):
    a = pq.aggregate(n=Count("id"), nouv=Count("id", filter=Q(statut="nouvelle")), dernier=Max("id"), aff=Max("date_affectation"),
                     pec=Max("date_prise_en_charge"), res=Max("date_resolution"), clo=Max("date_cloture"), qua=Max("date_qualification"),
                     conf=Max("date_confirmation"))
    a["st"] = _repartition(pq)
    return {"sig": _sig(a)}


def _resto():
    # Restauration : repas scannés, menu, avis (tableau de bord et écran de scan)
    from restauration.models import RepasLog, MenuJour, AvisRestauration
    return {"sig": _sig({
        "repas": RepasLog.objects.aggregate(m=Max("id"))["m"], "nrepas": RepasLog.objects.count(),
        "menu": MenuJour.objects.aggregate(m=Max("id"))["m"], "nmenu": MenuJour.objects.count(),
        "avis": AvisRestauration.objects.aggregate(m=Max("id"))["m"],
    })}


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def pulse(request):
    cle = f"pulse:{request.user.id}"
    d = cache.get(cle)
    if d is None:
        d = _calculer(request.user)
        cache.set(cle, d, TTL_S)
    return Response(d)
