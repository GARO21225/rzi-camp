"""Réceptions, retours au fournisseur et factures (lot 2b) : SEUL endroit qui les écrit, et qui fait passer une commande de
« commandée » à « reçue en partie » puis « reçue ».

- Le stock n'augmente que de ce qui a été contrôlé et ACCEPTÉ. Un article refusé n'entre jamais en stock et reste attendu.
- Recevoir plus que ce qui est attendu est possible, avec une explication : l'écart reste visible.
- Un retour au fournisseur est une sortie : une AUTRE personne la valide, et elle part au coût de son entrée d'origine.
- Rapprochement demande / commande / réception / facture : les écarts sont calculés à chaque lecture, leur justification est gardée.
  La facture ne change ni le stock ni le coût moyen (l'entrée est valorisée au prix de la commande).
Verrous toujours dans le même ordre : la commande, les demandes, puis les articles."""
from decimal import Decimal

from django.db import IntegrityError, transaction

from .achats import PASSEES, _date, _demandes_de, _etape, _recalculer, reste, suivi
from .demandes_stock import PasLeDroit, _prevenir
from .droits_warehouse import comptes_ayant, droits_de
from .models import CommandeAchatGH, DemandeAchatGH, FactureAchatGH, LigneFactureGH, LigneReceptionGH, MouvementStockGH, ReceptionGH, RetourFournisseurGH
from .warehouse import MouvementRefuse, _argent, _date_reelle, _nom, _quantite, en_decimal, enregistrer, nombre, texte, trouver_emplacement

CENT = Decimal("0.01")
ZERO = Decimal(0)


def _fcfa(n):
    return f"{nombre(n):,}".replace(",", " ").replace(".", ",") + " FCFA"


def _ouvrir(pk, user, action):
    from .achats import actions_commande
    c = CommandeAchatGH.objects.select_for_update().get(pk=pk)
    if action not in actions_commande(c, user):
        if not droits_de(user) & {"gerer", "approvisionner"} or (action in ("recevoir", "retourner") and "gerer" not in droits_de(user)):
            raise PasLeDroit("Votre compte n'a pas la fonction nécessaire dans le warehouse.")
        raise MouvementRefuse(f"Action impossible : la commande {c.numero} est « {c.get_statut_display().lower()} ».")
    return c


def _lignes(donnees, quoi):
    l = donnees.get("lignes")
    if not isinstance(l, list) or not l or not all(isinstance(x, dict) for x in l):
        raise MouvementRefuse(f"Indiquez au moins un article {quoi}.")
    return l


def _choisie(parmi, valeur):
    x = parmi.get(int(valeur)) if str(valeur or "").isdigit() else None
    if not x:
        raise MouvementRefuse("Un article ne fait pas partie de cette commande.")
    return x


def actualiser_commande(c, user, ids=None):
    """Statut et rapprochement d'après ce qui a été reçu, rendu et facturé. Commande DÉJÀ verrouillée."""
    lignes = list(c.lignes.all())
    s = suivi(lignes)
    statut = c.statut
    if statut in ("passee", "partielle", "recue"):
        statut = "passee" if not any(x["recu"] for x in s.values()) else "partielle" if any(reste(l, s[l.pk]) for l in lignes) else "recue"
    rapprochee = statut in ("recue", "cloturee", "annulee") and all(s[l.pk]["facture"] >= s[l.pk]["garde"] for l in lignes) and not any(f["a_justifier"] for f in factures(c, lignes, s))
    if (statut, rapprochee) != (c.statut, c.rapprochee):
        c.statut, c.rapprochee = statut, rapprochee
        c.save(update_fields=["statut", "rapprochee"])
    _recalculer(_demandes_de(c) if ids is None else ids, user)


# ── Réception ──
def recevoir(pk, donnees, user):
    """{date_reception?, bon_livraison?, notes?, cle?, lignes: [{ligne, recue, refusee?, motif_refus?, raison_ecart?, emplacement?}]}
    Quantités dans l'unité de l'article. recue = tout ce qui est arrivé, refusée comprise."""
    cle = str(donnees.get("cle") or "")[:64] or None
    with transaction.atomic():
        c = CommandeAchatGH.objects.select_for_update().get(pk=pk)
        if cle and "gerer" in droits_de(user) and ReceptionGH.objects.filter(cle=cle, commande=c).exists():
            return c                                       # même saisie envoyée deux fois
        c = _ouvrir(pk, user, "recevoir")
        ids = _demandes_de(c)
        lignes = {l.pk: l for l in c.lignes.select_related("article")}
        s, vues, prets = suivi(lignes.values()), set(), []
        for x in _lignes(donnees, "reçu"):
            l = _choisie(lignes, x.get("ligne"))
            nom, unite = l.article.nom, l.article.unite
            if l.pk in vues:
                raise MouvementRefuse(f"« {nom} » figure deux fois.")
            vues.add(l.pk)
            if en_decimal(x.get("recue"), 3) == 0:
                continue
            recue = _quantite(l.article, "entree", x.get("recue"))
            refusee = _quantite(l.article, "correction", x.get("refusee") or 0)
            motif, raison = (str(x.get(k) or "").strip()[:250] for k in ("motif_refus", "raison_ecart"))
            if refusee > recue:
                raise MouvementRefuse(f"« {nom} » : la quantité refusée dépasse la quantité arrivée.")
            if refusee and not motif:
                raise MouvementRefuse(f"« {nom} » : indiquez pourquoi une partie est refusée ({texte(refusee)} {unite}).")
            acceptee, attendu = recue - refusee, reste(l, s[l.pk])
            if acceptee > attendu and not raison:
                raise MouvementRefuse(f"« {nom} » : attendu {texte(attendu)} {unite}, accepté {texte(acceptee)}. Expliquez cet écart, ou refusez ce qui est en trop.")
            prets.append((l, acceptee, refusee, motif, raison if acceptee > attendu else "", x.get("emplacement"), max(acceptee - attendu, ZERO), {"peremption": x.get("peremption"), "reference_lot": x.get("reference_lot")}))
        if not prets:
            raise MouvementRefuse("Indiquez au moins une quantité arrivée.")
        r = ReceptionGH.objects.create(commande=c, date_reception=_date_reelle(donnees.get("date_reception")), bon_livraison=str(donnees.get("bon_livraison") or "").strip()[:80],
                                       notes=str(donnees.get("notes") or "").strip()[:250], par=user, par_nom=_nom(user), cle=cle)
        detail, soucis = [], []
        for l, acceptee, refusee, motif, raison, emplacement, trop, lot in sorted(prets, key=lambda p: p[0].article_id):      # articles verrouillés toujours dans le même ordre
            m = enregistrer(l.article_id, "entree", acceptee, user, "achat", date_reelle=r.date_reception, emplacement=emplacement, **lot, fournisseur_fiche=c.fournisseur,
                            reference=" ".join(v for v in (r.numero, r.bon_livraison) if v), commentaire=f"Commande {c.numero}{f'. {raison}' if raison else ''}",
                            prix_unitaire=(l.montant / l.quantite).quantize(CENT) if l.montant else None, montant=(l.montant * acceptee / l.quantite).quantize(CENT) if l.montant else None) if acceptee else None
            LigneReceptionGH.objects.create(reception=r, ligne_commande=l, acceptee=acceptee, refusee=refusee, motif_refus=motif, raison_ecart=raison, mouvement=m)
            detail.append(f"{l.article.nom} : {texte(acceptee)}")
            if refusee:
                soucis.append(f"• {l.article.nom} : refusé {texte(refusee)} {l.article.unite}, {motif}")
            if trop:
                soucis.append(f"• {l.article.nom} : {texte(trop)} {l.article.unite} de plus que prévu, {raison}")
        _etape("recue", user, f"{r.numero}. " + " ; ".join(detail), commande=c)
        actualiser_commande(c, user, ids)
        recus = {l.ligne_demande_id for l, a, *_ in prets if a}
        for d in DemandeAchatGH.objects.filter(lignes__in=recus).distinct().order_by("pk"):
            if d.demandeur_id != user.pk:
                _prevenir([d.demandeur], d, "Achat arrivé :", f"{c.numero}, {c.fournisseur.nom}.\n" + "\n".join(f"• {x}" for x in detail))
        if soucis:
            _prevenir(comptes_ayant("approvisionner", sauf=user), c, "Livraison à vérifier :", f"{c.fournisseur.nom}, {r.numero}\n" + "\n".join(soucis))
        return c


# ── Retour au fournisseur ──
def _rendable(ligne):
    """Accepté, pas encore rendu ni en attente de l'être."""
    return ligne.acceptee - sum((r.quantite for r in ligne.retours.filter(statut__in=("en_attente", "valide"))), ZERO)


@transaction.atomic
def retourner(pk, donnees, user):
    """{ligne (réception), quantite, motif, remplacement?, emplacement?, cle?} : demande, sans effet sur le stock."""
    cle = str(donnees.get("cle") or "")[:64] or None
    c = CommandeAchatGH.objects.select_for_update().get(pk=pk)
    if cle and RetourFournisseurGH.objects.filter(cle=cle, demandeur=user, ligne__reception__commande=c).exists():
        return c
    c = _ouvrir(pk, user, "retourner")
    lignes = {x.pk: x for x in LigneReceptionGH.objects.filter(reception__commande=c, mouvement__isnull=False, mouvement__annulation__isnull=True).select_related("ligne_commande__article", "mouvement")}
    l = _choisie(lignes, donnees.get("ligne"))
    art, motif = l.ligne_commande.article, str(donnees.get("motif") or "").strip()[:250]
    q, possible = _quantite(art, "sortie", donnees.get("quantite")), _rendable(l)
    if not motif:
        raise MouvementRefuse("Indiquez pourquoi ces articles sont rendus.")
    if q > possible:
        raise MouvementRefuse(f"« {art.nom} » : on peut rendre au plus {texte(possible)} {art.unite} de cette réception.")
    e = donnees.get("emplacement")
    r = RetourFournisseurGH.objects.create(ligne=l, quantite=q, motif=motif, remplacement=bool(donnees.get("remplacement")), emplacement=trouver_emplacement(e) if e not in (None, "") else l.mouvement.emplacement,
                                           demandeur=user, demandeur_nom=_nom(user), cle=cle)
    _etape("retour_demande", user, f"{art.nom} : {texte(q)}. {motif}", commande=c)
    _prevenir(comptes_ayant("valider", sauf=user), c, "Retour fournisseur à valider :", f"{_nom(user)} veut rendre {texte(q)} {art.unite} de « {art.nom} » à {c.fournisseur.nom}.\n{r.motif}")
    return c


def peut_decider(r, user, droits=None):
    return r.statut == "en_attente" and r.demandeur_id != user.pk and "valider" in (droits_de(user) if droits is None else droits)


def _retour(pk, donnees, user):
    c = CommandeAchatGH.objects.select_for_update().get(pk=pk)
    r = RetourFournisseurGH.objects.filter(pk=donnees.get("retour") if str(donnees.get("retour") or "").isdigit() else None, ligne__reception__commande=c).select_related("ligne__ligne_commande__article", "ligne__mouvement").first()
    if not r:
        raise MouvementRefuse("Retour introuvable.")
    if "valider" not in droits_de(user):
        raise PasLeDroit("Votre compte n'a pas la fonction « Valider » dans le warehouse.")
    if r.demandeur_id == user.pk:
        raise PasLeDroit("Vous ne pouvez pas valider votre propre retour : une autre personne doit le faire.")
    if r.statut != "en_attente":
        raise MouvementRefuse(f"Ce retour est déjà « {r.get_statut_display().lower()} ».")
    return c, r


@transaction.atomic
def valider_retour(pk, donnees, user):
    c, r = _retour(pk, donnees, user)
    ids = _demandes_de(c)
    art = r.ligne.ligne_commande.article
    r.mouvement = enregistrer(art.pk, "sortie", r.quantite, user, "retour_fourn", emplacement=r.emplacement, fournisseur_fiche=c.fournisseur, fournisseur=c.fournisseur.nom, reference=c.numero,
                              commentaire=r.motif, lot=r.ligne.mouvement.lot_id, cout=r.ligne.mouvement.cout_unitaire)
    r.statut = "valide"
    r.save()
    _etape("retour_valide", user, f"{art.nom} : {texte(r.quantite)}", commande=c)
    actualiser_commande(c, user, ids)
    _prevenir([r.demandeur], c, "Retour validé :", f"Par {_nom(user)}. Sorti du stock : {texte(r.quantite)} {art.unite} de « {art.nom} ».")
    return c


@transaction.atomic
def rejeter_retour(pk, donnees, user):
    c, r = _retour(pk, donnees, user)
    raison = str(donnees.get("raison") or "").strip()
    if not raison:
        raise MouvementRefuse("Indiquez pourquoi ce retour est rejeté.")
    r.statut = "rejete"
    r.save()
    _etape("retour_rejete", user, f"{r.ligne.ligne_commande.article.nom} : {raison}", commande=c)
    _prevenir([r.demandeur], c, "Retour rejeté :", f"Par {_nom(user)} : {raison}")
    return c


# ── Annulation d'un mouvement depuis le journal (warehouse.annuler) ──
def avant_annulation(mouvement_id):
    """Entrée d'une réception ou sortie d'un retour : verrouille SA commande avant l'article. Renvoie la commande, ou None."""
    m = MouvementStockGH.objects.filter(pk=mouvement_id).values("ligne_reception__reception__commande", "retour_fournisseur__ligne__reception__commande", "ligne_reception").first() or {}
    pk = m.get("ligne_reception__reception__commande") or m.get("retour_fournisseur__ligne__reception__commande")
    if not pk:
        return None
    c = CommandeAchatGH.objects.select_for_update().get(pk=pk)
    _demandes_de(c)
    if m["ligne_reception"] and RetourFournisseurGH.objects.filter(ligne=m["ligne_reception"], statut__in=("en_attente", "valide")).exists():
        raise MouvementRefuse("Un retour au fournisseur porte sur cette réception : traitez-le d'abord.")
    return c


def apres_annulation(c, m, justification, user):
    RetourFournisseurGH.objects.filter(mouvement=m).update(statut="annule")
    _etape("mouvement_annule", user, f"{m.article.nom} : {m.numero}. {justification}", commande=c)
    actualiser_commande(c, user)


# ── Factures ──
def factures(c, lignes, s):
    """[{facture, ecarts, a_justifier}] des factures non annulées, dans l'ordre. s = suivi(lignes)."""
    par_ligne, cumul, out = {l.pk: l for l in lignes}, {}, []
    toutes = [f for f in c.factures.prefetch_related("lignes") if not f.annulee]
    ailleurs = {}
    if toutes:
        for numero, autre in FactureAchatGH.objects.filter(annulee=False, commande__fournisseur=c.fournisseur_id).exclude(commande=c).values_list("numero", "commande"):
            ailleurs.setdefault(numero.lower(), autre)
    for f in toutes:
        ecarts = []
        for x in f.lignes.all():
            l = par_ligne[x.ligne_commande_id]
            a = l.article
            cumul[l.pk] = cumul.get(l.pk, ZERO) + x.quantite
            garde = s[l.pk]["garde"]
            if cumul[l.pk] > garde:
                ecarts.append(f"{a.nom} : facturé {texte(cumul[l.pk])}, reçu et gardé {texte(garde)} (unité : {a.unite})")
            if l.prix is not None and x.prix != l.prix:
                ecarts.append(f"{a.nom} : facturé {_fcfa(x.prix)}, commandé à {_fcfa(l.prix)}")
        somme = sum((x.montant for x in f.lignes.all()), ZERO)
        if abs(f.montant - somme) >= 1:
            ecarts.append(f"Total de la facture : {_fcfa(f.montant)}, somme des articles : {_fcfa(somme)}")
        if f.numero.lower() in ailleurs:
            ecarts.append(f"Même numéro de facture que sur la commande BC-{ailleurs[f.numero.lower()]:06d}")
        out.append({"facture": f, "ecarts": ecarts, "a_justifier": bool(set(ecarts) - set(f.ecarts_justifies or []))})
    return out


def facturer(pk, donnees, user):
    """{numero, date_facture, montant, cle?, lignes: [{ligne, quantite, prix}]}. quantite dans le conditionnement de la commande s'il y en a un."""
    cle = str(donnees.get("cle") or "")[:64] or None
    with transaction.atomic():
        c = _ouvrir(pk, user, "facturer")
        if cle and FactureAchatGH.objects.filter(cle=cle, commande=c).exists():
            return c
        numero, montant = " ".join(str(donnees.get("numero") or "").split())[:80], _argent(donnees.get("montant"))
        if not numero or not montant:
            raise MouvementRefuse("Indiquez le numéro et le total de la facture.")
        if c.factures.filter(numero__iexact=numero, annulee=False).exists():
            raise MouvementRefuse(f"La facture {numero} est déjà enregistrée pour cette commande.")
        lignes, vues, prets = {l.pk: l for l in c.lignes.select_related("article")}, set(), []
        for x in _lignes(donnees, "facturé"):
            l = _choisie(lignes, x.get("ligne"))
            n, prix = en_decimal(x.get("quantite"), 3), _argent(x.get("prix"))
            if n == 0:
                continue
            if l.pk in vues or not n or not prix:
                raise MouvementRefuse(f"« {l.article.nom} » : indiquez la quantité et le prix facturés, une seule fois.")
            vues.add(l.pk)
            q = _quantite(l.article, "entree", (n * l.conditionnement_quantite).normalize() if l.conditionnement else n)
            prets.append(LigneFactureGH(ligne_commande=l, quantite=q, prix=prix, montant=(n * prix).quantize(CENT)))
        if not prets:
            raise MouvementRefuse("Indiquez au moins un article facturé.")
        f = FactureAchatGH.objects.create(commande=c, numero=numero, date_facture=_date(donnees.get("date_facture"), "Date de la facture", future=False) or _date_reelle(None), montant=montant, par=user, par_nom=_nom(user), cle=cle)
        for x in prets:
            x.facture = f
        LigneFactureGH.objects.bulk_create(prets)
        _etape("facture", user, f"{numero}, {_fcfa(montant)}", commande=c)
        actualiser_commande(c, user)
        return c


def _facture(c, donnees):
    f = c.factures.filter(pk=donnees.get("facture") if str(donnees.get("facture") or "").isdigit() else None, annulee=False).first()
    raison = str(donnees.get("raison") or "").strip()[:250]
    if not f:
        raise MouvementRefuse("Facture introuvable.")
    if not raison:
        raise MouvementRefuse("Donnez une explication.")
    return f, raison


@transaction.atomic
def justifier(pk, donnees, user):
    c = _ouvrir(pk, user, "justifier")
    f, raison = _facture(c, donnees)
    lignes = list(c.lignes.select_related("article"))
    x = next(x for x in factures(c, lignes, suivi(lignes)) if x["facture"].pk == f.pk)
    if not x["a_justifier"]:
        raise MouvementRefuse("Cette facture n'a pas d'écart à justifier.")
    f.ecarts_justifies, f.justification, f.justifiee_par = x["ecarts"], raison, _nom(user)
    f.save()
    _etape("ecart_justifie", user, f"{f.numero} : {raison}", commande=c)
    actualiser_commande(c, user)
    return c


@transaction.atomic
def annuler_facture(pk, donnees, user):
    c = _ouvrir(pk, user, "annulerfacture")
    f, raison = _facture(c, donnees)
    f.annulee = True
    f.save(update_fields=["annulee"])
    _etape("facture_annulee", user, f"{f.numero} : {raison}", commande=c)
    actualiser_commande(c, user)
    return c


ACTIONS = {"recevoir": recevoir, "retourner": retourner, "validerretour": valider_retour, "rejeterretour": rejeter_retour, "facturer": facturer, "justifier": justifier, "annulerfacture": annuler_facture}
