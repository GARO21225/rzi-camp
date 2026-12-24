"""Construire la Guest House dans l'ordre : étages, puis appartements, puis pièces (24/12/2026, Edgar : « je ne comprends rien à ton
paramétrage »). Chaque geste crée plusieurs espaces d'un coup, tout ou rien. Rien n'est créé sans avoir été demandé."""
import re
import unicodedata

from django.db import transaction
from rest_framework import serializers

from .models import AppartementGH, NiveauGH, PieceGH, TypePieceGH
from .serializers import AppartementGHSerializer

MAXI = 30


def _entier(v, mini, maxi, message):
    try:
        n = int(str(v).strip())
    except (TypeError, ValueError):
        n = mini - 1
    if not mini <= n <= maxi:
        raise serializers.ValidationError({"error": message})
    return n


def nom_etage(numero):
    if numero == 0:
        return "Rez-de-chaussée"
    return f"Étage {numero}" if numero > 0 else f"Sous-sol {-numero}" if numero < -1 else "Sous-sol"


def ajouter_etages(batiment, nombre, sous_sol=False):
    """Au-dessus du plus haut (le premier est le rez-de-chaussée), ou sous le plus bas."""
    nombre = _entier(nombre, 1, MAXI, f"Nombre d'étages : entre 1 et {MAXI}.")
    with transaction.atomic():
        type(batiment).objects.select_for_update().get(pk=batiment.pk)
        numeros = list(batiment.niveaux.values_list("numero", flat=True))
        depart = min(numeros + [0]) - 1 if sous_sol else max(numeros) + 1 if numeros else 0
        return [NiveauGH.objects.create(batiment=batiment, numero=n, nom=nom_etage(n))
                for n in (depart + (-i if sous_sol else i) for i in range(nombre))]


def lire_pieces(d):
    """{identifiant du type: nombre} → [(type, nombre)], dans l'ordre des types."""
    if d in (None, ""):
        return []
    if not isinstance(d, dict):
        raise serializers.ValidationError({"error": "Pièces : un nombre par type est attendu."})
    voulu = {str(k): _entier(v, 0, MAXI, f"Nombre de pièces : entre 0 et {MAXI} par type.") for k, v in d.items()}
    types = [t for t in TypePieceGH.objects.filter(actif=True) if voulu.pop(str(t.pk), None) is not None]
    if any(voulu.values()):
        raise serializers.ValidationError({"error": "Type de pièce inconnu ou retiré."})
    return [(t, int(d.get(str(t.pk), d.get(t.pk, 0)))) for t in types if int(d.get(str(t.pk), d.get(t.pk, 0)))]


def _abrege(label):
    """« Salle de bains » → SDB, « Cuisine » → CUISINE."""
    t = unicodedata.normalize("NFD", label).encode("ascii", "ignore").decode().upper()
    mots = re.findall(r"[A-Z0-9]+", t)
    return ("".join(m[0] for m in mots) if len(mots) > 1 else mots[0][:8]) if mots else "PIECE"


def creer_pieces(appartement, pieces):
    """Chambres : A1-1, A1-2… (comme l'import) ; autres pièces : A1-SALON, A1-SDB2."""
    pris = {c.upper() for m in (PieceGH, AppartementGH) for c in m.objects.filter(code__istartswith=f"{appartement.code}-").values_list("code", flat=True)}
    faites = []
    for t, nombre in pieces:
        n = 0
        for _ in range(nombre):
            while True:
                n += 1
                code = f"{appartement.code}-{n}" if t.est_chambre else f"{appartement.code}-{_abrege(t.label)}{n if n > 1 else ''}"
                if code.upper() not in pris:
                    break
            if len(code) > 20:
                raise serializers.ValidationError({"error": f"Le code « {code} » serait trop long (20 caractères au plus) : raccourcissez celui de l'appartement."})
            pris.add(code.upper())
            faites.append(PieceGH.objects.create(appartement=appartement, type_piece=t, code=code))
    return faites


def ajouter_appartements(niveau, codes, pieces):
    if not isinstance(codes, list) or not 1 <= len(codes) <= MAXI:
        raise serializers.ValidationError({"error": f"Indiquez entre 1 et {MAXI} appartements."})
    codes = [str(c or "").strip().upper() for c in codes]
    double = next((c for c in codes if c and codes.count(c) > 1), None)
    if double:
        raise serializers.ValidationError({"error": f"L'appartement {double} est indiqué deux fois."})
    pieces, faits = lire_pieces(pieces), []
    with transaction.atomic():
        for c in codes:
            s = AppartementGHSerializer(data={"niveau": niveau.pk, "code": c})
            if not s.is_valid():
                raise serializers.ValidationError({"error": f"{c or 'Appartement sans code'} : {next(iter(s.errors.values()))[0]}"})
            a = s.save()
            creer_pieces(a, pieces)
            faits.append(a)
    return faits


def ajouter_pieces(appartement, pieces):
    if not appartement.actif:
        raise serializers.ValidationError({"error": "Appartement retiré : remettez-le en service d'abord."})
    pieces = lire_pieces(pieces)
    if not pieces:
        raise serializers.ValidationError({"error": "Choisissez au moins une pièce."})
    with transaction.atomic():
        AppartementGH.objects.select_for_update().get(pk=appartement.pk)
        return creer_pieces(appartement, pieces)
