"""Coût moyen pondéré (CMP) du warehouse (lot 2b). Calculs purs, sans base de données : utilisés par warehouse.py et par la
migration de départ.

CMP = (valeur du stock existant + valeur de l'entrée) / quantité totale. Exemple du cahier des charges : 100 à 1 000 puis 50 à
1 200 = 1 066,67. Un prix n'est JAMAIS inventé :
- une entrée sans prix (don, retour) ne change pas le CMP ;
- un stock sans prix connu prend le prix de la première entrée qui en a un ;
- un article sans aucun prix reste « non valorisé » (None).
Gardé à 6 décimales pour ne pas dériver, affiché à 2."""
from decimal import Decimal

SIX = Decimal("0.000001")


def cout_entree(quantite, prix_unitaire, montant):
    """Coût exact d'une unité entrée, ou None si aucun prix n'a été saisi."""
    if montant and quantite:
        return (Decimal(montant) / Decimal(quantite)).quantize(SIX)
    return Decimal(prix_unitaire) if prix_unitaire else None


def nouveau_cmp(stock, cmp, variation, cout):
    """CMP après un mouvement qui a son PROPRE coût (entrée achetée, retour au fournisseur, article rendu). cout None : CMP inchangé."""
    if cout is None:
        return cmp
    if variation > 0 and (cmp is None or stock <= 0):
        return Decimal(cout).quantize(SIX)
    apres = stock + variation
    if cmp is None or apres <= 0:
        return cmp                                     # stock vidé : le dernier CMP connu reste affiché
    n = (stock * cmp + variation * cout) / apres
    return n.quantize(SIX) if n > 0 else cmp


def cmp_du_journal(mouvements):
    """CMP refait depuis le journal, dans l'ordre d'enregistrement. mouvements : (type, motif, quantite, prix_unitaire, montant,
    cout_unitaire), SANS les mouvements annulés ni leurs annulations : c'est ainsi qu'une annulation rend sa valeur d'origine."""
    stock, cmp = Decimal(0), None
    for type_mouvement, motif, q, prix, montant, cout in mouvements:
        if type_mouvement == "transfert":
            continue
        propre = cout if motif in ("retour_fourn", "retour_sejour") else cout_entree(q, prix, montant) if type_mouvement == "entree" else None
        cmp = nouveau_cmp(stock, cmp, q, propre)
        stock = max(stock + q, Decimal(0))
    return cmp
