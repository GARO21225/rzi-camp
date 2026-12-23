"""Lots et péremptions des denrées et boissons (lot 3b).

- La quantité d'un lot = somme de ses mouvements dans le journal, par emplacement. Rien d'autre n'est gardé : elle ne peut pas diverger.
- Stock d'un article suivi = ses lots + ce qui n'a pas encore de date (« à dater » : stock d'avant le suivi, ou trouvé au comptage).
- Sortie : le lot le plus proche de sa péremption est proposé d'abord (FEFO) ; ce qui n'a pas de date vient en dernier.
- Un lot périmé ou isolé ne se consomme JAMAIS : il ne sort que détruit (motif « perte ») ou rendu au fournisseur.
- Alerte : délai de l'article, sinon de sa catégorie, sinon aucune. Jamais de délai inventé.
L'article est verrouillé par l'appelant (warehouse.py, demandes_stock.py) chaque fois qu'un lot change."""
import datetime
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from .models import ArticleStockGH, CategorieGH, EmplacementStockGH, LotStockGH, MouvementStockGH, StockEmplacementGH

ZERO = Decimal(0)
DETRUIT = ("perte", "retour_fourn")      # seules sorties possibles d'un lot périmé ou isolé


def _refus(message):
    from .warehouse import MouvementRefuse
    return MouvementRefuse(message)


def _texte(q):
    from .warehouse import texte
    return texte(q)


# ── Quantités ──
def quantites(articles=None):
    """{(lot, emplacement): quantité}, lots vides exclus."""
    from .warehouse import emplacement_principal
    principal, out = emplacement_principal().pk, {}
    qs = MouvementStockGH.objects.exclude(lot=None)
    if articles is not None:
        qs = qs.filter(article__in=articles)
    for lot, e, q in qs.order_by().values_list("lot", "emplacement").annotate(q=Sum("quantite")):
        out[(lot, e or principal)] = out.get((lot, e or principal), ZERO) + q
    return {k: q for k, q in out.items() if q}


def sans_date(articles=None):
    """{(article, emplacement): quantité pas encore rattachée à un lot} pour les articles suivis."""
    arts = ArticleStockGH.objects.filter(par_lot=True)
    if articles is not None:
        arts = arts.filter(pk__in=articles)
    ids = list(arts.values_list("pk", flat=True))
    reste = {(a, e): q for a, e, q in StockEmplacementGH.objects.filter(article__in=ids).values_list("article", "emplacement", "quantite")}
    article = dict(LotStockGH.objects.filter(article__in=ids).values_list("pk", "article"))
    for (lot, e), q in quantites(ids).items():
        k = (article[lot], e)
        reste[k] = reste.get(k, ZERO) - q
    return {k: q for k, q in reste.items() if q > 0}


def dans_lot(art, lot, emplacement):
    """Quantité de ce lot dans cet emplacement ; lot None = tout l'emplacement, ou la part sans date si l'article est suivi par lot."""
    ici = StockEmplacementGH.objects.filter(article=art, emplacement=emplacement).values_list("quantite", flat=True).first() or ZERO
    if not art.par_lot and lot is None:
        return ici
    q = quantites([art.pk])
    return q.get((lot.pk, emplacement), ZERO) if lot else ici - sum(v for (_, e), v in q.items() if e == emplacement)


def utilisable(lot, jour=None):
    return not lot.isole and lot.peremption >= (jour or timezone.localdate())


def inutilisables(articles=None):
    """{article: quantité périmée ou isolée}."""
    q, out = quantites(articles), {}
    for l in LotStockGH.objects.filter(pk__in={k[0] for k in q}):
        if not utilisable(l):
            out[l.article_id] = out.get(l.article_id, ZERO) + sum(v for (i, _), v in q.items() if i == l.pk)
    return out


def trouver_lot(art, valeur):
    if valeur in (None, "", 0, "0"):
        return None
    pk = getattr(valeur, "pk", valeur)
    l = LotStockGH.objects.filter(pk=pk, article=art).first() if str(pk).isdigit() else None
    if not l:
        raise _refus(f"Ce lot n'appartient pas à « {art.nom} ».")
    return l


# ── Choix des lots pour une sortie ──
def _disponibles(art, motif, lot=None):
    """[(lot ou None, emplacement, quantité)] dans l'ordre de sortie."""
    q = quantites([art.pk])
    lots = {l.pk: l for l in LotStockGH.objects.filter(pk__in={k[0] for k in q})}
    l = [(lots[i], e, n) for (i, e), n in q.items() if n > 0 and (lots[i] == lot if lot else motif in DETRUIT or utilisable(lots[i]))]
    l.sort(key=lambda x: (x[0].peremption, x[0].pk, -x[2]))
    return l + ([] if lot else [(None, e, n) for (_, e), n in sans_date([art.pk]).items()])


def candidats(art, motif, lot, besoin):
    """Pour l'écran de remise : lots possibles, avec la quantité proposée (péremption la plus proche d'abord)."""
    from .warehouse import nombre
    noms, out, reste = dict(EmplacementStockGH.objects.values_list("pk", "nom")), [], besoin or ZERO
    for l, e, n in _disponibles(art, motif, lot):
        p = max(min(reste, n), ZERO)
        reste -= p
        out.append({"lot": l.pk if l else None, "code": l.code if l else "", "peremption": l.peremption if l else None, "emplacement": e, "emplacement_nom": noms.get(e, ""), "quantite": nombre(n), "propose": nombre(p), "perime": bool(l) and l.peremption < timezone.localdate(), "isole": bool(l) and l.isole})
    return out


def repartir(art, q, emplacement, motif, lot=None, choix=None):
    """[(lot, emplacement, quantité)] à enregistrer pour une sortie de q. Article DÉJÀ verrouillé."""
    from .warehouse import _quantite
    if not art.par_lot:
        return [(None, emplacement, q)]
    if choix not in (None, "", []):
        if not isinstance(choix, list) or not all(isinstance(c, dict) for c in choix):
            raise _refus("Choix des lots invalide.")
        l = [(trouver_lot(art, c.get("lot")), c.get("emplacement"), _quantite(art, "sortie", c.get("quantite"))) for c in choix if str(c.get("quantite") or "0") not in ("0", "0.0")]
        if sum(x[2] for x in l) != q:
            raise _refus(f"« {art.nom} » : les lots choisis font {_texte(sum(x[2] for x in l))}, pas {_texte(q)}.")
        return l
    out, reste = [], q
    for x, e, n in _disponibles(art, motif, lot):
        if emplacement not in (None, "") and str(e) != str(getattr(emplacement, "pk", emplacement)):
            continue
        p = min(reste, n)
        out.append((x, e, p))
        reste -= p
        if not reste:
            return out
    raise _refus(f"« {art.nom} » : il n'y a que {_texte(q - reste)} {art.unite} utilisable(s){' ici' if emplacement else ''} (hors lots périmés ou isolés).")


# ── Appelés par warehouse.py, article verrouillé ──
def _peremption(valeur):
    try:
        d = valeur if isinstance(valeur, datetime.date) else datetime.date.fromisoformat(str(valeur or "")[:10])
    except ValueError:
        raise _refus("Indiquez la date de péremption.") from None
    if not 2000 <= d.year <= 2100:
        raise _refus("Date de péremption invalide.")
    return d


def _fiche(art, peremption, reference="", fournisseur=None, date_reception=None):
    """Même référence et même date = même lot."""
    ref = " ".join(str(reference or "").split())[:60]
    return LotStockGH.objects.get_or_create(article=art, reference=ref, peremption=_peremption(peremption), defaults={"fournisseur": fournisseur, "date_reception": date_reception})[0]


def pour_mouvement(art, type_mouvement, motif, ecart, emplacement, ici, details):
    """Lot du mouvement en cours, contrôlé. None pour un article qui n'est pas suivi par lot."""
    if not art.par_lot:
        return None
    if type_mouvement == "entree" and motif == "retour_sejour":      # rendu après un séjour : il retourne dans SON lot, même périmé
        return trouver_lot(art, details.get("lot"))
    if type_mouvement == "entree":
        if details.get("peremption") in (None, ""):
            raise _refus(f"« {art.nom} » est suivi par lot : indiquez la date de péremption.")
        jour = _peremption(details["peremption"])
        if jour < timezone.localdate():
            raise _refus(f"« {art.nom} » : ce lot est déjà périmé ({jour:%d/%m/%Y}). Refusez-le.")
        lot = _fiche(art, jour, details.get("reference_lot"), details.get("fiche"), details.get("date_reelle"))
        if lot.isole:
            raise _refus(f"Le lot {lot.code} est isolé : remettez-le d'abord en service, ou indiquez un autre numéro de lot.")
        return lot
    lot = trouver_lot(art, details.get("lot"))
    if type_mouvement == "sortie" and lot is None and "lot" not in details:      # sortie sans choix : un seul lot doit suffire
        l = repartir(art, -ecart, emplacement, motif)
        if len(l) > 1:
            raise _refus(f"« {art.nom} » : cette quantité vient de plusieurs lots. Passez par une demande de sortie.")
        lot = l[0][0]
    if type_mouvement == "sortie" and lot and motif not in DETRUIT and not utilisable(lot):
        raise _refus(f"Le lot {lot.code} de « {art.nom} » est {'isolé' if lot.isole else f'périmé depuis le {lot.peremption:%d/%m/%Y}'} : il ne peut sortir que pour être détruit ou rendu.")
    if ecart < 0 and dans_lot(art, lot, emplacement.pk) + ecart < 0:
        raise _refus(f"« {art.nom} » : il n'y a que {_texte(max(dans_lot(art, lot, emplacement.pk), ZERO))} {art.unite} {f'du lot {lot.code}' if lot else 'sans date'} dans « {emplacement.nom} ».")
    return lot


def a_deplacer(art, valeur, de, q, r):
    if not art.par_lot:
        return None
    lot, ici = trouver_lot(art, valeur), [(l, n) for l, e, n in _disponibles(art, "perte") if e == de.pk]
    if valeur in (None, ""):
        if len(ici) > 1:
            raise _refus(f"« {art.nom} » : choisissez le lot à déplacer.")
        lot = ici[0][0] if ici else None
    if q > dans_lot(art, lot, de.pk):
        raise _refus(f"Il n'y a que {_texte(max(dans_lot(art, lot, de.pk), ZERO))} {art.unite} de ce lot dans « {de.nom} ».")
    return lot


def verifier_annulation(art, lignes):
    """Annuler une entrée retire la quantité de SON lot : il doit encore être là."""
    from .warehouse import emplacement_principal
    for x in lignes:
        if (x.lot_id or art.par_lot) and x.quantite > 0:
            e = x.emplacement_id or emplacement_principal().pk
            n = quantites([art.pk]).get((x.lot_id, e), ZERO) if x.lot_id else dans_lot(art, None, e)
            if n - x.quantite < 0:
                raise _refus(f"Annulation impossible : une partie {f'du lot {x.lot.code}' if x.lot else 'de cette quantité'} est déjà sortie, déplacée ou mise en lot.")


# ── Gestion des lots ──
def dater(article_id, donnees, user):
    """Donne une date à du stock qui n'en a pas : deux lignes liées dans le journal, stock total inchangé."""
    from .warehouse import _deja_enregistre, _ecrire, _quantite, _repartition, trouver_emplacement
    cle, e = str(donnees.get("cle") or "")[:64] or None, trouver_emplacement(donnees.get("emplacement"))
    with transaction.atomic():
        art = ArticleStockGH.objects.select_for_update().get(pk=article_id)
        if not art.par_lot:
            raise _refus(f"« {art.nom} » n'est pas suivi par lot.")
        if _deja_enregistre(cle):
            return
        q, r = _quantite(art, "transfert", donnees.get("quantite")), _repartition(art)
        libre = dans_lot(art, None, e.pk)
        if q > libre:
            raise _refus(f"Il n'y a que {_texte(max(libre, ZERO))} {art.unite} sans date dans « {e.nom} ».")
        lot = _fiche(art, donnees.get("peremption"), donnees.get("reference_lot"))      # un lot déjà périmé peut être daté : c'est le but
        champs = {"date_reelle": timezone.localdate(), "commentaire": f"Lot {lot.code}, à consommer avant le {lot.peremption:%d/%m/%Y}"}
        depart = _ecrire(art, "transfert", "mise_en_lot", -q, e, r[e.pk], user, total=False, cle=cle, **champs)
        _ecrire(art, "transfert", "mise_en_lot", q, e, r[e.pk] - q, user, total=False, transfert_de=depart, lot=lot, **champs)


@transaction.atomic
def modifier(pk, donnees, user):
    """Corriger la date ou la référence, isoler ou remettre en service. Historisé (qui, quand, avant, après)."""
    art = LotStockGH.objects.values_list("article", flat=True).get(pk=pk)
    ArticleStockGH.objects.select_for_update().get(pk=art)
    l = LotStockGH.objects.get(pk=pk)
    if "isole" in donnees:
        l.isole, l.raison = bool(donnees["isole"]), str(donnees.get("raison") or "").strip()[:250]
        if l.isole and not l.raison:
            raise _refus("Indiquez pourquoi ce lot est isolé.")
    if "peremption" in donnees:
        nouvelle = _peremption(donnees["peremption"])
        if nouvelle != l.peremption:
            l.peremption, l.annonce_bientot, l.annonce_perime = nouvelle, False, False
    if "reference" in donnees:
        l.reference = " ".join(str(donnees["reference"] or "").split())[:60]
    if LotStockGH.objects.filter(article=l.article, reference=l.reference, peremption=l.peremption).exclude(pk=l.pk).exists():
        raise _refus("Un autre lot de cet article a déjà ce numéro et cette date.")
    l._history_user = user
    l.save()
    return l


# ── Alertes ──
def delais():
    """{article: jours avant péremption}, articles sans délai absents."""
    cat = {n.lower(): j for n, j in CategorieGH.objects.exclude(alerte_peremption=None).values_list("nom", "alerte_peremption")}
    l = ((a, j if j is not None else cat.get(c.lower())) for a, c, j in ArticleStockGH.objects.filter(par_lot=True).values_list("pk", "categorie", "alerte_peremption"))
    return {a: j for a, j in l if j is not None}


def alerter_peremptions():
    """Planificateur, une fois par jour à l'heure des rappels : UN récapitulatif à ceux qui gèrent. Chaque lot est annoncé une fois « bientôt », une fois « périmé »."""
    from django.core.cache import cache
    from evenements.models import SimpleNotification
    from .droits_warehouse import comptes_ayant
    from .notifications import PREFIXE
    m = timezone.localtime()
    from .reglages import reglage
    if m.hour < reglage("gh_heure_rappels") or not cache.add(f"gh_peremptions_{m.date().isoformat()}", 1, 26 * 3600):
        return 0
    q, d, jour = quantites(), delais(), m.date()
    perimes, bientot = [], []
    for l in LotStockGH.objects.filter(pk__in={k[0] for k in q}, annonce_perime=False).select_related("article"):
        n = sum(v for (i, _), v in q.items() if i == l.pk)
        ligne = f"• {l.article.nom}, lot {l.code} : {_texte(n)} {l.article.unite}, {l.peremption:%d/%m/%Y}"
        if l.peremption < jour:
            perimes.append((l.pk, ligne))
        elif not l.annonce_bientot and l.article_id in d and l.peremption <= jour + datetime.timedelta(days=d[l.article_id]):
            bientot.append((l.pk, ligne))
    if perimes or bientot:
        titre = " et ".join(x for x in (f"{len(perimes)} lot(s) périmé(s)" if perimes else "", f"{len(bientot)} à consommer bientôt" if bientot else "") if x)
        message = "\n".join([*(["Périmés, à retirer :"] + [x for _, x in perimes[:12]] if perimes else []), *(["À consommer bientôt :"] + [x for _, x in bientot[:12]] if bientot else [])])
        for u in comptes_ayant("gerer"):
            SimpleNotification.objects.create(user=u, titre=f"{PREFIXE} · Warehouse · Péremptions : {titre}"[:200], message=message, type_notif="demande")
        LotStockGH.objects.filter(pk__in=[i for i, _ in perimes]).update(annonce_perime=True)
        LotStockGH.objects.filter(pk__in=[i for i, _ in bientot]).update(annonce_bientot=True)
    return len(perimes) + len(bientot)
