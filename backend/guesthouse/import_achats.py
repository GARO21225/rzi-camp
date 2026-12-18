"""Import de la liste des achats de la Guest House dans SON warehouse (réunion du 17/12/2026 ; warehouse séparé
du bar du camp le 18/12/2026).

Une ligne = un achat : Article, Quantité (+ facultatif : Prix d'achat, Fournisseur, Date, Référence, Catégorie,
Unité). Chaque ligne = une ENTRÉE « achat » (warehouse.enregistrer). Un article absent du catalogue du warehouse
est créé (catégorie / unité du fichier). Tout ou rien : la moindre ligne en erreur bloque l'import."""
import re

from django.db import transaction

from .import_tableau import lire_tableau, normaliser
from .models import ArticleStockGH
from .warehouse import enregistrer

COLONNES = {
    "article": ("article", "articles", "designation", "produit", "libelle", "nom", "nom article", "description"),
    "quantite": ("quantite", "qte", "qty", "nombre", "nb", "quantite achetee"),
    "prix": ("prix", "prix achat", "prix d achat", "prix unitaire", "pu", "cout", "cout unitaire", "prix unitaire achat"),
    "fournisseur": ("fournisseur", "vendeur", "magasin"),
    "date": ("date", "date achat", "date d achat"),
    "reference": ("reference", "ref", "facture", "n facture", "bon", "bon de commande", "bon de livraison"),
    "categorie": ("categorie", "famille", "type"),
    "unite": ("unite", "conditionnement", "format"),
}
OBLIGATOIRES = ("article", "quantite")


def _entier(valeur):
    t = str(valeur or "").replace("\u00a0", "").replace(" ", "").replace(",", ".")
    if not re.fullmatch(r"\d+(\.0+)?", t):
        return None
    return int(float(t))


def importer(fichier, user, confirmer=False):
    lignes, manquantes = lire_tableau(fichier, COLONNES)
    manquantes = [c for c in manquantes if c in OBLIGATOIRES]
    if manquantes:
        return {"manquantes": manquantes, "erreurs": [], "lignes": [], "resume": {}, "importe": False}
    catalogue = {normaliser(a.nom): a for a in ArticleStockGH.objects.all()}
    erreurs, apercu, nouveaux = [], [], {}
    for l in lignes:
        n, nom = l["_ligne"], (l.get("article") or "").strip()
        q = _entier(l.get("quantite"))
        if not nom:
            erreurs.append({"ligne": n, "message": "Nom de l'article manquant."})
            continue
        if not q or q > 1_000_000:
            erreurs.append({"ligne": n, "message": f"Quantité « {l.get('quantite', '')} » invalide (nombre entier positif)."})
            continue
        prix = l.get("prix") or ""
        if prix and _entier(prix) is None:
            erreurs.append({"ligne": n, "message": f"Prix d'achat « {prix} » invalide (montant en FCFA, sans décimale)."})
            continue
        cle = normaliser(nom)
        art = catalogue.get(cle)
        if not art and cle not in nouveaux:
            nouveaux[cle] = {"nom": nom[:150], "categorie": (l.get("categorie") or "")[:60], "unite": (l.get("unite") or "unité")[:30]}
        apercu.append({"ligne": n, "article": art.nom if art else nom, "nouveau": not art, "quantite": q,
                       "prix_achat": _entier(prix) if prix else None, "fournisseur": l.get("fournisseur", ""),
                       "date": l.get("date", ""), "reference": l.get("reference", "")})
    resume = {"achats": len(apercu), "unites": sum(x["quantite"] for x in apercu), "articles_crees": len(nouveaux),
              "valeur": sum((x["prix_achat"] or 0) * x["quantite"] for x in apercu)}
    if not confirmer or erreurs or not apercu:
        return {"manquantes": [], "erreurs": erreurs, "lignes": apercu[:500], "resume": resume, "importe": False}
    with transaction.atomic():
        for cle, d in nouveaux.items():
            catalogue[cle] = ArticleStockGH.objects.create(**d)
        for x in apercu:
            enregistrer(catalogue[normaliser(x["article"])].pk, "entree", x["quantite"], user, "achat",
                        prix_unitaire=x["prix_achat"], fournisseur=x["fournisseur"], reference=x["reference"],
                        commentaire=f"Import de la liste des achats{(' · ' + x['date']) if x['date'] else ''}")
    return {"manquantes": [], "erreurs": [], "lignes": apercu[:500], "resume": resume, "importe": True}
