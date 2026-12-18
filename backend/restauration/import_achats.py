"""Import de la liste des achats de la Guest House dans le stock du Warehouse (réunion du 17/12/2026 : « les
responsables de la Guest House doivent fournir la liste des achats »).

Une ligne = un achat : Article, Quantité (+ facultatif : Prix d'achat, Fournisseur, Date, Référence, Catégorie,
Unité). Chaque ligne = une ENTRÉE de stock (journal MouvementStock, même mise à jour atomique que l'ajustement
manuel). Le prix d'achat est noté dans le motif du mouvement : il ne remplace JAMAIS le prix de VENTE de l'article.
Un article absent du catalogue est créé HORS VENTE (actif = non, prix de vente 0) : à activer dans le catalogue
une fois son prix de vente fixé. Tout ou rien : la moindre ligne en erreur bloque l'import (l'aperçu les liste)."""
import re

from django.db import transaction
from django.db.models import F

from guesthouse.import_tableau import lire_tableau, normaliser

from .models import ArticleBoutique
from .stock import enregistrer_mouvement

COLONNES = {
    "article": ("article", "articles", "designation", "produit", "libelle", "nom", "nom article", "description"),
    "quantite": ("quantite", "qte", "qty", "nombre", "nb", "quantite achetee"),
    "prix": ("prix", "prix achat", "prix d achat", "prix unitaire", "pu", "cout", "cout unitaire", "prix unitaire achat"),
    "fournisseur": ("fournisseur", "vendeur", "magasin"),
    "date": ("date", "date achat", "date d achat"),
    "reference": ("reference", "ref", "facture", "n facture", "bon", "bon de commande"),
    "categorie": ("categorie", "famille", "type"),
    "unite": ("unite", "conditionnement", "format"),
}
OBLIGATOIRES = ("article", "quantite")


def _entier(valeur):
    t = str(valeur or "").replace("\u00a0", "").replace(" ", "").replace(",", ".")
    if not re.fullmatch(r"-?\d+(\.0+)?", t):
        return None
    return int(float(t))


def importer(fichier, user, confirmer=False):
    lignes, manquantes = lire_tableau(fichier, COLONNES)
    manquantes = [c for c in manquantes if c in OBLIGATOIRES]
    if manquantes:
        return {"manquantes": manquantes, "erreurs": [], "lignes": [], "resume": {}, "importe": False}
    catalogue = {normaliser(a.nom): a for a in ArticleBoutique.objects.all()}
    erreurs, apercu, nouveaux = [], [], {}
    for l in lignes:
        n, nom = l["_ligne"], (l.get("article") or "").strip()
        q = _entier(l.get("quantite"))
        if not nom:
            erreurs.append({"ligne": n, "message": "Nom de l'article manquant."})
            continue
        if q is None or q <= 0 or q > 100000:
            erreurs.append({"ligne": n, "message": f"Quantité « {l.get('quantite', '')} » invalide (nombre entier positif)."})
            continue
        prix = l.get("prix") or ""
        if prix and _entier(prix) is None:
            erreurs.append({"ligne": n, "message": f"Prix d'achat « {prix} » invalide (montant en FCFA, sans décimale)."})
            continue
        art = catalogue.get(normaliser(nom))
        cle = normaliser(nom)
        if not art and cle not in nouveaux:
            nouveaux[cle] = {"nom": nom[:150], "categorie": (l.get("categorie") or "autre")[:50], "unite": (l.get("unite") or "pièce")[:30]}
        apercu.append({"ligne": n, "article": art.nom if art else nom, "article_id": art.id if art else None,
                       "nouveau": not art, "quantite": q, "prix_achat": _entier(prix) if prix else None,
                       "fournisseur": l.get("fournisseur", ""), "date": l.get("date", ""), "reference": l.get("reference", "")})
    resume = {"achats": len(apercu), "unites": sum(x["quantite"] for x in apercu),
              "articles_crees": len(nouveaux), "valeur": sum((x["prix_achat"] or 0) * x["quantite"] for x in apercu)}
    if not confirmer or erreurs or not apercu:
        return {"manquantes": [], "erreurs": erreurs, "lignes": apercu[:500], "resume": resume, "importe": False}
    with transaction.atomic():
        for cle, d in nouveaux.items():
            catalogue[cle] = ArticleBoutique.objects.create(nom=d["nom"], categorie=d["categorie"], unite=d["unite"],
                                                            prix=0, stock=0, actif=False)
        for x in apercu:
            art = catalogue[normaliser(x["article"])]
            avant = ArticleBoutique.objects.filter(pk=art.pk).values_list("stock", flat=True).first() or 0
            ArticleBoutique.objects.filter(pk=art.pk).update(stock=F("stock") + x["quantite"])
            details = [d for d in (
                x["fournisseur"], f"réf. {x['reference']}" if x["reference"] else "", x["date"],
                f"PU achat {x['prix_achat']} FCFA" if x["prix_achat"] is not None else "") if d]
            enregistrer_mouvement(art.pk, "entree", x["quantite"], avant, avant + x["quantite"],
                                  "Achat (import)" + (" · " + " · ".join(details) if details else ""), user)
    return {"manquantes": [], "erreurs": [], "lignes": apercu[:500], "resume": resume, "importe": True}
