"""Lecture d'un tableau fourni par la Guest House (réunion du 17/12/2026 : liste des chambres, liste des achats).

Accepte un fichier Excel (.xlsx) ou CSV (séparateur « ; », « , » ou tabulation, UTF-8 ou Windows-1252).
La 1re ligne non vide = les en-têtes. Les en-têtes sont comparés sans casse, sans accents et sans espaces superflus,
puis rapprochés des noms attendus par une liste de synonymes (ex. « Étage » = « niveau »). Rien n'est deviné au-delà :
une colonne obligatoire introuvable est signalée."""
import csv
import io
import unicodedata

TAILLE_MAX = 5 * 1024 * 1024   # 5 Mo
LIGNES_MAX = 5000


def normaliser(texte):
    t = unicodedata.normalize("NFKD", str(texte or "")).encode("ascii", "ignore").decode().lower()
    for c in "_-'.()/":
        t = t.replace(c, " ")
    return " ".join(t.split())


def _cellule(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if hasattr(v, "isoformat"):
        return v.isoformat()[:10]
    return str(v).strip()


def _lignes_brutes(fichier):
    nom = (getattr(fichier, "name", "") or "").lower()
    contenu = fichier.read()
    if len(contenu) > TAILLE_MAX:
        raise ValueError("Fichier trop volumineux (5 Mo au plus).")
    if nom.endswith((".xlsx", ".xlsm")) or contenu[:2] == b"PK":
        from openpyxl import load_workbook
        try:
            feuille = load_workbook(io.BytesIO(contenu), read_only=True, data_only=True).worksheets[0]
        except Exception as e:   # fichier abîmé ou pas un vrai Excel
            raise ValueError(f"Fichier Excel illisible ({e.__class__.__name__}).") from e
        return [[_cellule(c) for c in ligne] for ligne in feuille.iter_rows(values_only=True)]
    if nom.endswith(".xls"):
        raise ValueError("Ancien format Excel (.xls) : enregistrez le fichier en .xlsx ou en CSV.")
    for enc in ("utf-8-sig", "cp1252"):
        try:
            texte = contenu.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError("Encodage du fichier non reconnu (UTF-8 ou Windows attendu).")
    premiere = next((l for l in texte.splitlines() if l.strip()), "")
    sep = max([";", ",", "\t"], key=premiere.count)
    return [[_cellule(c) for c in ligne] for ligne in csv.reader(io.StringIO(texte), delimiter=sep)]


def lire_tableau(fichier, colonnes):
    """colonnes = {"cle": ("synonyme 1", "synonyme 2", …)} (synonymes déjà normalisés).
    Renvoie (lignes, manquantes) : lignes = [{"_ligne": n°, cle: valeur, …}] (lignes vides ignorées),
    manquantes = clés sans colonne correspondante."""
    brutes = [l for l in _lignes_brutes(fichier) if any(c for c in l)]
    if not brutes:
        raise ValueError("Le fichier est vide.")
    if len(brutes) - 1 > LIGNES_MAX:
        raise ValueError(f"Trop de lignes ({len(brutes) - 1}) : {LIGNES_MAX} au plus par import.")
    entetes = [normaliser(c) for c in brutes[0]]
    index = {}
    for cle, synonymes in colonnes.items():
        for i, e in enumerate(entetes):
            if e in synonymes and i not in index.values():
                index[cle] = i
                break
    manquantes = [c for c in colonnes if c not in index]
    lignes = []
    for n, l in enumerate(brutes[1:], start=2):
        d = {cle: (l[i] if i < len(l) else "") for cle, i in index.items()}
        if any(d.values()):
            d["_ligne"] = n
            lignes.append(d)
    return lignes, manquantes
