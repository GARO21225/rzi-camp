"""Import de la liste des achats de la Guest House dans SON warehouse (réunion du 17/12/2026 ; warehouse séparé
du bar du camp le 18/12/2026).

Une ligne = un achat : Article, Quantité (+ facultatif : Prix d'achat, Fournisseur, Date, Référence, Catégorie,
Unité). Chaque ligne = une ENTRÉE « achat » (warehouse.enregistrer). Un article absent du catalogue du warehouse
est créé (catégorie / unité du fichier). Tout ou rien : la moindre ligne en erreur bloque l'import.

Jamais deux fois (23/12/2026) : le même fichier est refusé, et une ligne déjà enregistrée (même article, date,
quantité, prix et référence) est laissée de côté. Le mouvement porte la date d'achat du fichier."""
import datetime
import hashlib
import re
from collections import Counter
from difflib import get_close_matches

from django.db import IntegrityError, transaction
from django.utils import timezone

from .import_tableau import lire_tableau, normaliser
from .models import ArticleStockGH, ImportAchatGH, MouvementStockGH
from .warehouse import MAXIMUM, _nom, en_decimal, enregistrer, nombre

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


def lire_date(texte):
    """« 2026-11-01 », « 01/11/2026 », « 1-11-26 » → date ; None si illisible."""
    t = str(texte or "").strip()
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", t)
    if m:
        a, mois, j = map(int, m.groups())
    else:
        m = re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})", t)
        if not m:
            return None
        j, mois, a = map(int, m.groups())
        a += 2000 if a < 100 else 0
    try:
        return datetime.date(a, mois, j)
    except ValueError:
        return None


def _deja_importes():
    """Achats en vigueur (non annulés), pour reconnaître une ligne déjà enregistrée : avec la date, et sans la date
    (fichier qui ne donne qu'une référence de facture)."""
    l = list(MouvementStockGH.objects.filter(type_mouvement="entree", motif="achat", annulation__isnull=True)
             .values_list("article_id", "date_reelle", "quantite", "prix_unitaire", "reference"))
    return Counter(l) + Counter((a, None, q, p, r) for a, _, q, p, r in l if r)


def _import_precedent(empreinte):
    """Import du même fichier encore en vigueur. S'il a été entièrement annulé, son empreinte est libérée."""
    p = ImportAchatGH.objects.filter(empreinte=empreinte).first()
    if p and not p.mouvements.filter(annulation__isnull=True).exists():
        ImportAchatGH.objects.filter(pk=p.pk).update(empreinte=f"annule-{p.pk}")
        return None
    return p


def _refus_fichier(p):
    return ValueError(f"Ce fichier a déjà été importé le {timezone.localtime(p.date):%d/%m/%Y à %H:%M}"
                      f"{f' par {p.par_nom}' if p.par_nom else ''}. Rien n'a été ajouté au stock.")


def importer(fichier, user, confirmer=False):
    empreinte = hashlib.sha256(fichier.read()).hexdigest()
    fichier.seek(0)
    precedent = _import_precedent(empreinte)
    if precedent:
        raise _refus_fichier(precedent)
    lignes, manquantes = lire_tableau(fichier, COLONNES)
    manquantes = [c for c in manquantes if c in OBLIGATOIRES]
    if manquantes:
        return {"manquantes": manquantes, "erreurs": [], "lignes": [], "resume": {}, "importe": False}
    catalogue, homonymes = {}, set()
    for a in ArticleStockGH.objects.order_by("actif", "id"):
        cle = normaliser(a.nom)
        if cle in catalogue and catalogue[cle].actif and a.actif:
            homonymes.add(cle)
        catalogue[cle] = a
    connus, aujourdhui = _deja_importes(), timezone.localdate()
    erreurs, apercu, nouveaux = [], [], {}
    for l in lignes:
        n, nom = l["_ligne"], (l.get("article") or "").strip()

        def erreur(message, ligne=n):
            erreurs.append({"ligne": ligne, "message": message})
        q = en_decimal(l.get("quantite"), 3) if l.get("quantite") else None
        if not nom:
            erreur("Nom de l'article manquant.")
            continue
        if not q or q > MAXIMUM:
            erreur(f"Quantité « {l.get('quantite', '')} » invalide (nombre positif).")
            continue
        prix = en_decimal(l["prix"], 2) if l.get("prix") else None
        if l.get("prix") and prix is None:
            erreur(f"Prix d'achat « {l['prix']} » invalide (montant en FCFA).")
            continue
        date = lire_date(l["date"]) if l.get("date") else None
        if l.get("date") and (date is None or date.year < 2000):
            erreur(f"Date « {l['date']} » illisible (attendu : 31/12/2026).")
            continue
        if date and date > aujourdhui:
            erreur(f"Date « {l['date']} » dans le futur.")
            continue
        cle = normaliser(nom)
        art = catalogue.get(cle)
        if cle in homonymes:
            erreur(f"Deux articles du catalogue s'appellent « {nom} » : renommez ou retirez l'un des deux.")
            continue
        if art and not art.actif:
            erreur(f"« {art.nom} » est retiré du catalogue : remettez-le au catalogue avant l'import.")
            continue
        if art and q != int(q) and not art.fractionnable:
            erreur(f"« {art.nom} » se compte en nombres entiers (quantité {l['quantite']}). Si cet article se pèse ou se mesure, indiquez-le dans sa fiche.")
            continue
        proche = ""
        if not art:
            d = nouveaux.setdefault(cle, {"nom": nom[:150], "categorie": (l.get("categorie") or "")[:60], "unite": (l.get("unite") or "unité")[:30], "fractionnable": False})
            d["fractionnable"] |= q != int(q)
            p = get_close_matches(cle, catalogue, 1, 0.86)
            proche = catalogue[p[0]].nom if p else ""
        reference = (l.get("reference") or "")[:80]
        # Ligne déjà enregistrée : reconnue seulement si le fichier donne une date ou une référence (sinon rien ne prouve que c'est la même)
        signature = (art.pk if art else None, date, q, prix or None, reference)
        deja = bool(art and (date or reference) and connus[signature] > 0)
        if deja:
            connus[signature] -= 1
        apercu.append({"ligne": n, "article": art.nom if art else nom, "nouveau": not art, "proche": proche, "deja": deja, "quantite": nombre(q),
                       "prix_achat": nombre(prix), "fournisseur": l.get("fournisseur", ""),
                       "date": date.isoformat() if date else "", "reference": reference, "_q": q, "_prix": prix})
    neufs = [x for x in apercu if not x["deja"]]
    resume = {"achats": len(neufs), "unites": nombre(sum(x["_q"] for x in neufs)), "articles_crees": len(nouveaux),
              "valeur": round(sum((x["_prix"] or 0) * x["_q"] for x in neufs)), "deja": len(apercu) - len(neufs)}
    visibles = [{k: v for k, v in x.items() if k[0] != "_"} for x in apercu[:500]]
    if not confirmer or erreurs or not neufs:
        return {"manquantes": [], "erreurs": erreurs, "lignes": visibles, "resume": resume, "importe": False}
    try:
        with transaction.atomic():
            imp = ImportAchatGH.objects.create(empreinte=empreinte, nom_fichier=(getattr(fichier, "name", "") or "")[:200], nb_lignes=len(neufs),
                                               par=user if _nom(user) else None, par_nom=_nom(user))
            for cle, d in nouveaux.items():
                catalogue[cle] = ArticleStockGH.objects.create(**d)
            for x in neufs:
                enregistrer(catalogue[normaliser(x["article"])].pk, "entree", x["_q"], user, "achat", prix_unitaire=x["_prix"],
                            fournisseur=x["fournisseur"], reference=x["reference"], date_reelle=x["date"], import_achat=imp,
                            commentaire="Import de la liste des achats")
    except IntegrityError:
        precedent = ImportAchatGH.objects.filter(empreinte=empreinte).first()   # même fichier envoyé deux fois au même instant
        if precedent:
            raise _refus_fichier(precedent) from None
        raise
    return {"manquantes": [], "erreurs": [], "lignes": visibles, "resume": resume, "importe": True}
