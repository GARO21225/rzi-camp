"""Tableau de bord du warehouse (lot 5) : uniquement des chiffres calculés depuis la base. Ce qui n'a pas de prix ou de famille est compté
à part, jamais estimé."""
import datetime
from decimal import Decimal

from django.db.models import Count, DecimalField, F, Q, Sum
from django.db.models.functions import Coalesce, TruncMonth
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from . import achats, biens, lots
from .biens_views import VOIENT
from .droits_warehouse import exiger
from .inventaires import OUVERTS, bilan
from .models import ArticleStockGH, BienGH, CategorieGH, CommandeAchatGH, DemandeAchatGH, InventaireGH, LotStockGH, MouvementStockGH
from .preparations import consommations

ARGENT = DecimalField(max_digits=24, decimal_places=9)
HORS_CONSO = ("retour_fourn", "suivi_unite")


def lire_periode(request, jours=30):
    """(début, fin) ; ValueError si une date est illisible ou si la période est à l'envers."""
    j = timezone.localdate()
    fin = datetime.date.fromisoformat(request.query_params.get("fin") or j.isoformat())
    debut = datetime.date.fromisoformat(request.query_params.get("debut") or (fin - datetime.timedelta(days=jours - 1)).isoformat())
    if debut > fin:
        raise ValueError("période")
    return debut, fin


def mouvements(debut, fin):
    return MouvementStockGH.objects.filter(date_reelle__range=(debut, fin), annulation=None).exclude(type_mouvement="annulation").order_by()


def achetes(qs):
    return qs.filter(type_mouvement="entree", motif="achat")


def consommes(qs):
    """Sorties réelles et retours après séjour (en moins)."""
    return qs.filter(Q(type_mouvement="sortie") | Q(motif="retour_sejour")).exclude(motif__in=HORS_CONSO)


VALEUR_ACHAT = Sum(Coalesce(F("montant"), F("prix_unitaire") * F("quantite"), output_field=ARGENT))
VALEUR_CONSO = Sum(-F("quantite") * F("cout_unitaire"), output_field=ARGENT)


def familles_par_categorie():
    return {n.lower(): f for n, f in CategorieGH.objects.exclude(famille=None).values_list("nom", "famille__nom")}


def _par_famille():
    familles, out = familles_par_categorie(), {}
    for cat, stock, cmp in ArticleStockGH.objects.filter(stock__gt=0).values_list("categorie", "stock", "cmp"):
        x = out.setdefault(familles.get((cat or "").lower()) or "À classer", {"articles": 0, "valeur": Decimal(0), "sans_prix": 0})
        x["articles"] += 1
        x["sans_prix"] += cmp is None
        x["valeur"] += stock * (cmp or 0)
    return [{"nom": n, **x, "valeur": round(x["valeur"])} for n, x in sorted(out.items(), key=lambda k: -k[1]["valeur"])]


def _par_mois(fin):
    """Six derniers mois, celui de `fin` compris : achats et consommation en FCFA."""
    a, m, mois = fin.year, fin.month, []
    for _ in range(6):
        mois.insert(0, datetime.date(a, m, 1))
        a, m = (a, m - 1) if m > 1 else (a - 1, 12)
    qs = mouvements(mois[0], fin).annotate(mois=TruncMonth("date_reelle"))
    achat = dict(achetes(qs).values_list("mois").annotate(v=VALEUR_ACHAT))
    conso = dict(consommes(qs).values_list("mois").annotate(v=VALEUR_CONSO))
    return [{"mois": d, "achats": round(achat.get(d) or 0), "consommation": round(conso.get(d) or 0)} for d in mois]


def _stocks():
    """Mêmes règles que l'écran Stock : disponible = stock utilisable + objets suivis en magasin."""
    suivis, perdus, bas, epuises, n = biens.suivis_par_article(), lots.inutilisables(), 0, 0, 0
    for pk, stock, seuil in ArticleStockGH.objects.filter(actif=True).values_list("pk", "stock", "seuil_alerte"):
        dispo = stock - perdus.get(pk, 0) + suivis.get(pk, {}).get("disponibles", 0)
        n += 1
        if dispo <= 0:
            epuises += 1
        elif seuil > 0 and dispo <= seuil:
            bas += 1
    return n, bas, epuises


def _lots():
    q, delais, j = {k[0] for k, v in lots.quantites().items() if v > 0}, lots.delais(), timezone.localdate()
    perimes = bientot = 0
    for a, d in LotStockGH.objects.filter(pk__in=q).values_list("article", "peremption"):
        perimes += d < j
        bientot += d >= j and a in delais and d <= j + datetime.timedelta(days=delais[a])
    return perimes, bientot


@api_view(["GET"])
@permission_classes([exiger(*VOIENT)])
def synthese(request):
    """?debut=&fin= (30 jours par défaut) : les indicateurs « période » ; les autres sont ceux d'aujourd'hui."""
    try:
        debut, fin = lire_periode(request)
    except ValueError:
        return Response({"error": "Période invalide."}, status=400)
    n, bas, epuises = _stocks()
    perimes, bientot = _lots()
    familles, mv = _par_famille(), mouvements(debut, fin)
    a = achetes(mv).aggregate(n=Count("id"), v=VALEUR_ACHAT, sans=Count("id", filter=Q(prix_unitaire=None, montant=None)))
    c = consommes(mv).aggregate(n=Count("id", filter=Q(type_mouvement="sortie")), v=VALEUR_CONSO, sans=Count("id", filter=Q(cout_unitaire=None)))
    parc = BienGH.objects.exclude(statut__in=biens.HORS_PARC)
    statuts = {(g, s): k for g, s, k in parc.filter(manquant_depuis=None).order_by().values_list("genre", "statut").annotate(k=Count("id"))}
    total = dict(parc.order_by().values_list("genre").annotate(k=Count("id")))
    par = lambda g, *s: sum(statuts.get((g, x), 0) for x in s)
    meubles = parc.filter(genre="mobilier", manquant_depuis=None).annotate(app=Coalesce("piece__appartement__code", "appartement__code")).exclude(app=None).order_by("app").values_list("app").annotate(k=Count("id"))
    commandes = CommandeAchatGH.objects.filter(statut__in=achats.ATTENDUES)
    da = DemandeAchatGH.objects.filter(statut="en_attente").count()
    inv = [{"id": i.pk, "numero": i.numero, "nom": i.perimetre_nom, "date": i.cloture_le, **bilan(i)} for i in InventaireGH.objects.filter(statut="cloture")[:5]]
    conso = consommations(debut, fin)
    top = consommes(mv).values_list("article__nom", "article__unite").annotate(q=-Sum("quantite"), v=VALEUR_CONSO).order_by(F("v").desc(nulls_last=True))[:8]
    return Response({
        "debut": debut, "fin": fin,
        "articles": {"actifs": n, "bas": bas, "epuises": epuises, "lots_bientot": bientot, "lots_perimes": perimes},
        "valeur": {"total": sum(f["valeur"] for f in familles), "sans_prix": sum(f["sans_prix"] for f in familles), "familles": familles},
        "periode": {"entrees": a["n"], "achats": round(a["v"] or 0), "achats_sans_prix": a["sans"], "sorties": c["n"], "consommation": round(c["v"] or 0), "sorties_sans_cout": c["sans"]},
        "mois": _par_mois(fin),
        "linge": {"total": total.get("linge", 0), "disponible": par("linge", "disponible"), "chambres": par("linge", "affecte", "en_utilisation", "a_recuperer"), "blanchisserie": par("linge", "blanchisserie"), "a_controler": par("linge", "propre"), "endommage": par("linge", "endommage")},
        "equipements": {"total": total.get("equipement", 0), "affectes": par("equipement", "affecte"), "en_stock": par("equipement", "en_stock"), "maintenance": par("equipement", "maintenance", "reparation", "indisponible")},
        "mobilier": {"total": total.get("mobilier", 0), "appartements": [{"code": x, "nb": k} for x, k in meubles]},
        "manquants": parc.exclude(manquant_depuis=None).count(),
        "achats": {"demandes": da, "commandes": commandes.count(), "retards": commandes.filter(date_livraison_prevue__lt=timezone.localdate()).count()},
        "inventaires": {"ouverts": InventaireGH.objects.filter(statut__in=OUVERTS).count(), "derniers": inv},
        "chambres": [{"destination": x["destination"], "valeur": x["valeur"], "sans_cout": x["sans_cout"]} for x in conso[:8]],
        "articles_consommes": [{"nom": x, "unite": u, "quantite": float(q), "valeur": round(v) if v is not None else None} for x, u, q, v in top if q > 0],
    })
