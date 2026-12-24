"""Pour quel endroit sort un article (24/12/2026, Edgar : « les chambres, bureaux… liste déroulante et/ou saisie »).
La liste vient des espaces créés dans le bâtiment et des destinations déjà utilisées ; on peut toujours écrire autre chose.
Écrit « a11-1 » ou choisi « A11-1 », c'est le même endroit : une seule écriture, sinon les consommations par destination se dispersent."""
from django.db.models import Max
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .droits_warehouse import CODES, exiger
from .models import AppartementGH, DemandeStockGH, PieceGH


def _espaces():
    """[(groupe, valeur, nom)] : chambres d'abord, puis bureaux et autres pièces, puis appartements entiers."""
    pieces = list(PieceGH.objects.filter(actif=True, appartement__actif=True, appartement__niveau__batiment__actif=True).select_related("type_piece", "appartement").order_by("code"))
    dire = lambda p: " ".join(x for x in (p.code, p.nom or ("" if p.type_piece.est_chambre else p.type_piece.label)) if x)
    return ([("Chambres", p.code, dire(p)) for p in pieces if p.type_piece.est_chambre]
            + [("Bureaux et autres pièces", p.code, dire(p)) for p in sorted((p for p in pieces if not p.type_piece.est_chambre), key=lambda p: (p.type_piece.code != "bureau", p.code))]
            + [("Appartements entiers", a.code, a.code) for a in AppartementGH.objects.filter(actif=True, niveau__batiment__actif=True).order_by("code")])


def _deja_ecrites(limite=30):
    return list(DemandeStockGH.objects.exclude(destination="").values_list("destination").annotate(d=Max("id")).order_by("-d").values_list("destination", flat=True)[:limite])


def normaliser(texte):
    """La même écriture que l'espace ou que la destination déjà utilisée ; sinon le texte tel quel."""
    t = " ".join(str(texte or "").split())[:80]
    if not t:
        return ""
    for modele in (PieceGH, AppartementGH):
        code = modele.objects.filter(actif=True, code__iexact=t).values_list("code", flat=True).first()
        if code:
            return code
    return DemandeStockGH.objects.filter(destination__iexact=t).order_by("id").values_list("destination", flat=True).first() or t


@api_view(["GET"])
@permission_classes([exiger(*CODES)])
def destinations(request):
    espaces, groupes = _espaces(), {}
    for g, v, n in espaces:
        groupes.setdefault(g, []).append({"valeur": v, "nom": n})
    connus = {v.lower() for _, v, _ in espaces}
    autres, vus = [], set()
    for d in _deja_ecrites():
        if d.lower() not in connus | vus:
            vus.add(d.lower())
            autres.append({"valeur": d, "nom": d})
    return Response([{"groupe": g, "lieux": l} for g, l in groupes.items()] + ([{"groupe": "Déjà utilisées", "lieux": autres}] if autres else []))
