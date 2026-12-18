"""Import de la liste des chambres fournie par la Guest House (réunion du 17/12/2026 : « liste des chambres
indiquant la résidence et l'étage »).

Une ligne = une chambre : Résidence (= appartement / villa du jumeau numérique), Étage, Chambre (+ Nom facultatif).
Crée ce qui manque (niveau, appartement, chambre) dans le bâtiment choisi, réutilise ce qui existe déjà, ne
modifie et ne supprime rien. Tout ou rien : la moindre ligne en erreur bloque l'import (l'aperçu les liste).

Codes : un code doit être unique dans toute la Guest House (il sert aussi aux demandes de maintenance). Le code
de la chambre = la valeur « Chambre » si elle commence déjà par le code de la résidence, sinon
« <résidence>-<chambre> » (ex. Résidence A1, Chambre 2 → A1-2) ; le libellé lu reste le nom de la chambre."""
import re

from django.db import transaction

from .import_tableau import lire_tableau, normaliser
from .models import AppartementGH, NiveauGH, PieceGH, TypePieceGH

COLONNES = {
    "residence": ("residence", "residences", "appartement", "appart", "villa", "logement", "bloc", "batiment"),
    "etage": ("etage", "niveau", "level", "floor", "etages"),
    "chambre": ("chambre", "chambres", "n chambre", "no chambre", "n° chambre", "numero chambre", "code chambre", "room"),
    "nom": ("nom", "libelle", "designation", "nom chambre"),
}
OBLIGATOIRES = ("residence", "etage", "chambre")
_RDC = ("rdc", "rez de chaussee", "rez de chausse", "rez", "rez chaussee", "ground", "ground floor")


def numero_etage(valeur):
    """« RDC » / « Rez-de-chaussée » → 0 ; « 1 », « 1er », « Étage 2 », « R+3 » → le nombre ; sinon None."""
    t = normaliser(valeur)
    if t in _RDC or t.startswith("rez"):
        return 0
    m = re.search(r"-?\d+", t)
    return int(m.group()) if m else None


def code_chambre(residence, chambre):
    return chambre if chambre.upper().startswith(residence.upper()) else f"{residence}-{chambre}"


def importer(batiment, fichier, confirmer=False):
    lignes, manquantes = lire_tableau(fichier, COLONNES)
    manquantes = [c for c in manquantes if c in OBLIGATOIRES]
    if manquantes:
        return {"manquantes": manquantes, "erreurs": [], "lignes": [], "a_creer": {}, "importe": False}
    type_chambre = TypePieceGH.objects.filter(code="chambre").first() or TypePieceGH.objects.filter(est_chambre=True, actif=True).first()
    erreurs, apercu = [], []
    niveaux = {n.numero: n for n in NiveauGH.objects.filter(batiment=batiment)}
    apts = {a.code.upper(): a for a in AppartementGH.objects.select_related("niveau")}
    pieces = {p.code.upper(): p for p in PieceGH.objects.select_related("appartement")}
    a_creer = {"niveaux": set(), "appartements": {}, "chambres": {}}
    for l in lignes:
        n, res, ch = l["_ligne"], l.get("residence", "").strip(), l.get("chambre", "").strip()
        num = numero_etage(l.get("etage", ""))
        if not res or not ch:
            erreurs.append({"ligne": n, "message": "Résidence et chambre obligatoires."})
            continue
        if num is None:
            erreurs.append({"ligne": n, "message": f"Étage « {l.get('etage', '')} » non reconnu (RDC, 0, 1, 2…)."})
            continue
        code_a, code_p = res[:20], code_chambre(res, ch)
        if len(code_p) > 20:
            erreurs.append({"ligne": n, "message": f"Code de chambre « {code_p} » trop long (20 caractères au plus)."})
            continue
        apt = apts.get(code_a.upper())
        if apt and (apt.niveau.batiment_id != batiment.id or apt.niveau.numero != num):
            erreurs.append({"ligne": n, "message": f"La résidence {code_a} existe déjà à un autre étage / dans un autre bâtiment."})
            continue
        prevu = a_creer["appartements"].get(code_a.upper())
        if prevu is not None and prevu != num:
            erreurs.append({"ligne": n, "message": f"La résidence {code_a} est indiquée à deux étages différents."})
            continue
        p = pieces.get(code_p.upper())
        if p and p.appartement.code.upper() != code_a.upper():
            erreurs.append({"ligne": n, "message": f"La chambre {code_p} existe déjà dans la résidence {p.appartement.code}."})
            continue
        if code_p.upper() in a_creer["chambres"]:
            erreurs.append({"ligne": n, "message": f"Chambre {code_p} en double dans le fichier."})
            continue
        action = "existe" if p else "creer"
        if num not in niveaux:
            a_creer["niveaux"].add(num)
        if not apt:
            a_creer["appartements"][code_a.upper()] = num
        if not p:
            a_creer["chambres"][code_p.upper()] = (code_a, num, code_p, (l.get("nom") or ch)[:100])
        apercu.append({"ligne": n, "residence": code_a, "etage": num, "chambre": code_p, "nom": l.get("nom") or ch, "action": action})
    if not type_chambre:
        erreurs.append({"ligne": 0, "message": "Aucun type de pièce « chambre » n'est paramétré."})
    resume = {"niveaux": len(a_creer["niveaux"]), "appartements": len(a_creer["appartements"]), "chambres": len(a_creer["chambres"])}
    if not confirmer or erreurs:
        return {"manquantes": [], "erreurs": erreurs, "lignes": apercu[:500], "a_creer": resume, "importe": False}
    with transaction.atomic():
        for num in sorted(a_creer["niveaux"]):
            niveaux[num] = NiveauGH.objects.create(batiment=batiment, numero=num, nom="Rez-de-chaussée" if num == 0 else "")
        for code_a, num in a_creer["appartements"].items():
            orig = next(x["residence"] for x in apercu if x["residence"].upper() == code_a)
            apts[code_a] = AppartementGH.objects.create(niveau=niveaux[num], code=orig)
        for code_a, num, code_p, nom in a_creer["chambres"].values():
            PieceGH.objects.create(appartement=apts[code_a.upper()], type_piece=type_chambre, code=code_p, nom=nom)
    return {"manquantes": [], "erreurs": [], "lignes": apercu[:500], "a_creer": resume, "importe": True}
