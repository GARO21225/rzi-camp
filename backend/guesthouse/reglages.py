"""Délais et rappels de la Guest House, réglables dans Paramétrage → Guest House · Administration (23/12/2026, Edgar : « que tout soit
paramétrable dans la Guest comme dans le camp »). Tout nouveau délai va ICI, jamais en dur dans une tâche. Valeurs gardées dans
accounts.Parametre ; hors bornes ou illisible = valeur par défaut."""
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.models import Parametre
from accounts.perimetres import est_admin_guesthouse

# clé : (défaut, minimum, maximum, unité, libellé, aide)
REGLAGES = {
    "gh_heure_rappels": (8, 5, 20, "h", "Heure des rappels du matin", "Départs, arrivées, chambres, livraisons, péremptions et inventaires"),
    "gh_jours_preparation": (14, 1, 60, "jours", "Arrivées à préparer affichées", "Combien de jours à l'avance une arrivée apparaît dans « Chambres »"),
    "gh_jours_rappel_chambre": (2, 0, 14, "jours", "Rappel des chambres pas prêtes", "Combien de jours avant l'arrivée"),
    "gh_jours_rappel_depart": (2, 0, 14, "jours", "Annonce des départs", "Combien de jours à l'avance les départs vous sont annoncés"),
    "gh_jours_rappel_transfert": (2, 0, 14, "jours", "Annonce des trajets aéroport", "Combien de jours avant chaque arrivée et chaque départ vous êtes prévenu (2 jours = 48 h)"),
    "gh_jours_rappel_inventaire": (1, 1, 30, "jours", "Rappel des inventaires en attente", "Après combien de jours sans être terminé ou validé"),
    "gh_rayon_sos": (150, 20, 2000, "m", "SOS : distance autour de la Guest House", "Jusqu'à cette distance, une personne en SOS est indiquée « à la Guest House »"),
}


def reglage(cle):
    defaut, mini, maxi = REGLAGES[cle][:3]
    v = Parametre.get_int(cle, defaut)
    return v if mini <= v <= maxi else defaut


class _AdminGH(permissions.BasePermission):
    message = "Réservé à l'Admin Guest House et au Super Admin."

    def has_permission(self, request, view):
        return est_admin_guesthouse(request.user)


@api_view(["GET", "POST"])
@permission_classes([_AdminGH])
def reglages(request):
    """GET : la liste. POST {cle: valeur, …} : tout ou rien ; null = valeur par défaut."""
    if request.method == "POST":
        nouveaux = {}
        for cle, v in request.data.items():
            if cle not in REGLAGES:
                return Response({"error": "Réglage inconnu."}, status=400)
            defaut, mini, maxi, unite, libelle, _ = REGLAGES[cle]
            t = str(defaut if v in (None, "") else v).strip()
            if not t.isdigit() or not mini <= int(t) <= maxi:
                return Response({"error": f"{libelle} : indiquez un nombre entre {mini} et {maxi}."}, status=400)
            nouveaux[cle] = int(t)
        for cle, n in nouveaux.items():
            Parametre.objects.update_or_create(cle=cle, defaults={"valeur": str(n), "description": f"Guest House : {REGLAGES[cle][4]}"[:255]})
    return Response([{"cle": c, "valeur": reglage(c), "defaut": d, "min": a, "max": b, "unite": u, "libelle": l, "aide": x} for c, (d, a, b, u, l, x) in REGLAGES.items()])
