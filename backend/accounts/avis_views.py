"""« 💬 Donner mon avis » (phase pilote, 07/12/2026) : tout connecté envoie ; les admins lisent / marquent traité."""
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import AvisUtilisateur


def _est_admin(u):
    return u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"


def _donnees(a):
    return {"id": a.id, "nom": a.nom, "type_avis": a.type_avis, "message": a.message, "page": a.page,
            "appareil": a.appareil, "traite": a.traite, "date_creation": a.date_creation.isoformat()}


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def avis(request):
    u = request.user
    if request.method == "GET":
        if not _est_admin(u):
            return Response({"detail": "Réservé aux administrateurs."}, status=403)
        qs = AvisUtilisateur.objects.all()
        if request.query_params.get("non_traites"):
            qs = qs.filter(traite=False)
        return Response({"non_traites": AvisUtilisateur.objects.filter(traite=False).count(),
                         "avis": [_donnees(a) for a in qs[:200]]})
    message = str(request.data.get("message") or "").strip()
    if len(message) < 3:
        return Response({"detail": "Écrivez votre message."}, status=400)
    type_avis = request.data.get("type_avis") if request.data.get("type_avis") in dict(AvisUtilisateur.TYPES) else "probleme"
    pers = getattr(u, "personnel", None)
    nom = (f"{pers.prenom} {pers.nom}".strip() if pers else "") or u.get_full_name() or u.username
    a = AvisUtilisateur.objects.create(user=u, nom=nom, type_avis=type_avis, message=message[:2000],
                                       page=str(request.data.get("page") or "")[:200],
                                       appareil=str(request.META.get("HTTP_USER_AGENT", ""))[:300])
    from accounts.destinataires import comptes_admin
    from evenements.models import SimpleNotification
    lib = dict(AvisUtilisateur.TYPES)[type_avis]
    for adm in comptes_admin():
        if adm.pk != u.pk:
            SimpleNotification.objects.create(user=adm, titre=f"🗣️ Avis pilote — {lib}", message=f"{nom} : {message[:200]}",
                                              type_notif="info")
    return Response(_donnees(a), status=201)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def avis_traiter(request, pk):
    if not _est_admin(request.user):
        return Response({"detail": "Réservé aux administrateurs."}, status=403)
    n = AvisUtilisateur.objects.filter(pk=pk).update(traite=bool(request.data.get("traite", True)))
    return Response({"ok": bool(n)}, status=200 if n else 404)
