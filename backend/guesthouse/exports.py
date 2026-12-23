"""Exports Excel et PDF du warehouse (lot 5). Mêmes données et mêmes droits que les écrans ; un export coupé le dit."""
import datetime
import io
from decimal import Decimal
from xml.sax.saxutils import escape

from django.http import HttpResponse
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from . import achats, biens, lots
from .biens_views import LIEUX, VOIENT
from .droits_warehouse import exiger
from .inventaires import bilan
from .models import ArticleStockGH, BienGH, CommandeAchatGH, InventaireGH
from .preparations import consommations
from .synthese import familles_par_categorie, lire_periode, mouvements
from .warehouse import nombre, texte

MAX_PDF, MAX_EXCEL = 1500, 50000


def _stocks(debut, fin, request):
    familles, suivis, perdus = familles_par_categorie(), biens.suivis_par_article(), lots.inutilisables()
    l, total = [], Decimal(0)
    for a in ArticleStockGH.objects.filter(actif=True).prefetch_related("par_emplacement__emplacement").order_by("categorie", "nom"):
        v = a.stock * a.cmp if a.cmp is not None else None
        total += v or 0
        dispo = a.stock - perdus.get(a.pk, 0) + suivis.get(a.pk, {}).get("disponibles", 0)
        l.append([a.code, a.nom, familles.get(a.categorie.lower(), ""), a.categorie, a.stock, a.unite, suivis.get(a.pk, {}).get("total", ""), a.seuil_alerte or "", "Épuisé" if dispo <= 0 else "Stock bas" if a.seuil_alerte and dispo <= a.seuil_alerte else "En stock",
                  ", ".join(f"{x.emplacement.nom} : {texte(x.quantite)}" for x in a.par_emplacement.all() if x.quantite), round(a.cmp, 2) if a.cmp is not None else "", round(v) if v is not None else ""])
    return "État des stocks", ["Code", "Article", "Famille", "Catégorie", "Stock", "Unité", "Suivis à l'unité", "Seuil", "Niveau", "Emplacements", "Coût moyen", "Valeur"], l, ["", "Total", *[""] * 9, round(total)]


def _mouvements(debut, fin, request):
    l = []
    for m in mouvements(debut, fin).select_related("article", "emplacement", "lot").order_by("-date_reelle", "-id")[:MAX_EXCEL + 1]:
        l.append([m.numero, m.date_reelle, m.article.nom, m.get_type_mouvement_display(), m.get_motif_display(), m.quantite, m.article.unite, m.emplacement.nom if m.emplacement else "", m.lot.code if m.lot else "", round(m.cout_unitaire, 2) if m.cout_unitaire is not None else "", m.destination or m.fournisseur, m.reference, m.par_nom])
    return "Historique des mouvements", ["Numéro", "Date", "Article", "Type", "Motif", "Quantité", "Unité", "Emplacement", "Lot", "Coût unitaire", "Pour / fournisseur", "Référence", "Par"], l, None


def _inventaires(debut, fin, request):
    """?inventaire=12 : le détail d'un seul ; sinon la liste de ceux créés sur la période."""
    pk = request.query_params.get("inventaire") or ""
    if pk.isdigit():
        i = InventaireGH.objects.get(pk=pk)
        l, total = [], Decimal(0)
        for x in i.lignes.select_related("article", "emplacement", "lot", "bien").order_by("emplacement__nom", "article__nom", "bien__designation"):
            compte = x.comptee is not None
            e = x.comptee - (x.theorique or 0) if compte else None
            c = None if x.bien_id else x.cout if i.statut == "cloture" else x.article.cmp
            v = round(e * c) if e is not None and c is not None else ""
            total += v or 0
            if x.bien_id:
                l.append([x.bien.code, x.bien.designation, x.attendu, "", "", "Présent" if x.comptee else "Absent" if compte else "Pas contrôlé", "En plus" if e and e > 0 else "", "", x.justification, x.compte_par_nom])
            else:
                l.append([x.article.code, x.article.nom, x.emplacement.nom, x.lot.code if x.lot else "", x.theorique if compte else "", x.comptee if compte else "Pas compté", e if compte else "", v, x.justification, x.compte_par_nom])
        return f"{i.numero}, {i.perimetre_nom} ({i.get_statut_display().lower()})", ["Code", "Désignation", "Lieu", "Lot", "Attendu", "Compté", "Écart", "Valeur de l'écart", "Explication", "Compté par"], l, ["", "Total", *[""] * 5, round(total), "", ""]
    l = []
    for i in InventaireGH.objects.filter(date_creation__date__range=(debut, fin)):
        b = bilan(i)
        l.append([i.numero, timezone.localtime(i.date_creation).date(), i.perimetre_nom, i.get_statut_display(), b["lignes"], b["comptees"], b["ecarts"], -b["moins"], b["plus"], b["absents"], i.createur_nom])
    return "Inventaires", ["Numéro", "Créé le", "Périmètre", "Statut", "Lignes", "Comptées", "Écarts", "Valeur en moins", "Valeur en plus", "Objets absents", "Créé par"], l, None


def _approvisionnements(debut, fin, request):
    l, total = [], Decimal(0)
    for c in CommandeAchatGH.objects.filter(statut__in=achats.PASSEES, date_commande__range=(debut, fin)).select_related("fournisseur").prefetch_related("lignes__article"):
        lignes = list(c.lignes.all())
        s = achats.suivi(lignes)
        for x in lignes:
            total += x.montant or 0
            l.append([c.numero, c.date_commande, c.fournisseur.nom, c.get_statut_display(), x.article.nom, x.quantite, x.article.unite, s[x.pk]["recu"], s[x.pk]["rendu"], achats.reste(x, s[x.pk]) if c.statut in achats.ATTENDUES else 0, round(x.montant) if x.montant is not None else "", c.date_livraison_prevue or ""])
    return "Approvisionnements", ["Commande", "Date", "Fournisseur", "Statut", "Article", "Commandé", "Unité", "Reçu", "Rendu", "Attendu", "Montant", "Livraison prévue"], l, ["", "Total", *[""] * 8, round(total), ""]


def _consommations(debut, fin, request):
    l, total = [], 0
    for x in consommations(debut, fin):
        total += x["valeur"]
        l += [[x["destination"], a["nom"], a["quantite"], a["unite"], x["valeur"] if not i else "", x["sans_cout"] or "" if not i else ""] for i, a in enumerate(x["articles"])]
    return "Consommations par destination", ["Destination", "Article", "Quantité", "Unité", "Valeur de la destination", "Sorties sans coût connu"], l, ["Total", "", "", "", total, ""]


def _patrimoine(debut, fin, request):
    l, total = [], Decimal(0)
    for b in BienGH.objects.exclude(statut__in=biens.HORS_PARC).select_related(*LIEUX):
        total += b.cout_acquisition or 0
        l.append([b.code, b.get_genre_display(), b.designation, " ".join(x for x in (b.marque, b.modele) if x), b.numero_serie, biens.nom_lieu(b), f"Manquant depuis le {b.manquant_depuis:%d/%m/%Y}" if b.manquant_depuis else b.get_statut_display(), b.get_etat_display(), b.date_acquisition or "", round(b.cout_acquisition) if b.cout_acquisition is not None else "", b.garantie_fin or ""])
    return "Linge, équipements et mobilier", ["Code", "Genre", "Désignation", "Marque, modèle", "N° de série", "Lieu", "Statut", "État", "Acquis le", "Coût d'acquisition", "Garantie jusqu'au"], l, ["", "Total", *[""] * 7, round(total), ""]


# nom : (fonction, porte sur une période)
EXPORTS = {"stocks": (_stocks, False), "mouvements": (_mouvements, True), "inventaires": (_inventaires, True), "approvisionnements": (_approvisionnements, True), "consommations": (_consommations, True), "patrimoine": (_patrimoine, False)}


def _excel(titre, sous, colonnes, lignes, total):
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import Font, PatternFill
    wb = Workbook(write_only=True)
    ws = wb.create_sheet("Export")
    ws.freeze_panes = "A5"
    for i, c in enumerate(colonnes):
        ws.column_dimensions[chr(65 + i)].width = min(45, max(len(c) + 3, *(len(str(l[i])) + 2 for l in lignes[:300]), 9))

    def cellule(v, **style):
        c = WriteOnlyCell(ws, value=float(v) if isinstance(v, Decimal) else v)
        if isinstance(v, str):
            c.data_type = "s"            # un nom qui commence par « = » reste un texte, jamais une formule
        if isinstance(v, datetime.date):
            c.number_format = "DD/MM/YYYY"
        for k, x in style.items():
            setattr(c, k, x)
        return c
    ws.append([cellule(titre, font=Font(bold=True, size=14))])
    ws.append([cellule(sous)])
    ws.append([])
    ws.append([cellule(c, font=Font(bold=True, color="FFFFFF"), fill=PatternFill("solid", fgColor="33408B")) for c in colonnes])
    for l in lignes:
        ws.append([cellule(v) for v in l])
    if total:
        ws.append([cellule(v, font=Font(bold=True)) for v in total])
    f = io.BytesIO()
    wb.save(f)
    return f.getvalue()


def _texte(v):
    if isinstance(v, datetime.date):
        return f"{v:%d/%m/%Y}"
    if isinstance(v, (int, float, Decimal)) and not isinstance(v, bool):
        n = nombre(Decimal(str(v)))
        return f"{n:,}".replace(",", " ").replace(".", ",")
    return str(v)


def _pdf(titre, sous, colonnes, lignes, total):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    corps, droite = ParagraphStyle("c", fontName="Helvetica", fontSize=7.5, leading=9.2, splitLongWords=1), ParagraphStyle("d", fontName="Helvetica", fontSize=7.5, leading=9.2, alignment=2)
    tete, gras = ParagraphStyle("t", parent=corps, fontName="Helvetica-Bold", textColor=colors.white), ParagraphStyle("g", parent=corps, fontName="Helvetica-Bold")
    tete_d, gras_d = ParagraphStyle("td", parent=tete, alignment=2), ParagraphStyle("gd", parent=gras, alignment=2)
    chiffres = {i for i in range(len(colonnes)) if any(isinstance(l[i], (int, float, Decimal)) for l in lignes[:200])}
    P = lambda v, s=None: Paragraph(escape(_texte(v)), s or (droite if isinstance(v, (int, float, Decimal)) else corps))
    poids = [min(34, max(len(c) * .8, *(len(_texte(l[i])) for l in lignes[:200]) + 2.5, 8)) for i, c in enumerate(colonnes)]
    large = landscape(A4)[0] - 24 * mm
    t = Table([[P(c, tete_d if i in chiffres else tete) for i, c in enumerate(colonnes)], *([P(v) for v in l] for l in lignes), *([[P(v, gras_d if i in chiffres else gras) for i, v in enumerate(total)]] if total else [])], colWidths=[large * p / sum(poids) for p in poids], repeatRows=1)
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#33408b")), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f5f7fc")]),
                           ("LINEBELOW", (0, 0), (-1, -1), .25, colors.HexColor("#dfe3ee")), ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4), ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5)]))

    def pied(c, doc):
        c.setFont("Helvetica", 7.5)
        c.setFillColor(colors.HexColor("#5a6480"))
        c.drawRightString(landscape(A4)[0] - 12 * mm, 7 * mm, f"Page {doc.page}")
    f = io.BytesIO()
    SimpleDocTemplate(f, pagesize=landscape(A4), leftMargin=12 * mm, rightMargin=12 * mm, topMargin=12 * mm, bottomMargin=13 * mm, title=titre, author="Guest House").build(
        [Paragraph(escape(titre), ParagraphStyle("h", fontName="Helvetica-Bold", fontSize=15, leading=19)), Paragraph(escape(sous), ParagraphStyle("s", fontName="Helvetica", fontSize=9, leading=12)), Spacer(1, 4 * mm), t], onFirstPage=pied, onLaterPages=pied)
    return f.getvalue()


@api_view(["GET"])
@permission_classes([exiger(*VOIENT)])
def exporter(request, nom):
    """/warehouse/exports/<nom>/?fichier=xlsx|pdf&debut=&fin= (&inventaire= pour le détail d'un seul)."""
    genre = request.query_params.get("fichier") or "xlsx"
    if nom not in EXPORTS or genre not in ("xlsx", "pdf"):
        return Response({"error": "Export inconnu."}, status=404)
    try:
        debut, fin = lire_periode(request)
    except ValueError:
        return Response({"error": "Période invalide."}, status=400)
    faire, sur_periode = EXPORTS[nom]
    try:
        titre, colonnes, lignes, total = faire(debut, fin, request)
    except InventaireGH.DoesNotExist:
        return Response({"error": "Inventaire introuvable."}, status=404)
    if not lignes:
        return Response({"error": "Il n'y a rien à exporter sur cette période." if sur_periode else "Il n'y a rien à exporter."}, status=400)
    limite = MAX_PDF if genre == "pdf" else MAX_EXCEL
    sous = f"Guest House. {f'Du {debut:%d/%m/%Y} au {fin:%d/%m/%Y}' if sur_periode and not request.query_params.get('inventaire') else f'Au {timezone.localdate():%d/%m/%Y}'}. {len(lignes[:limite])} lignes."
    if len(lignes) > limite:
        sous += f" Liste coupée à {limite} lignes : {'prenez la version Excel' if genre == 'pdf' else 'réduisez la période'} pour tout avoir."
    contenu = (_pdf if genre == "pdf" else _excel)(titre, sous, colonnes, lignes[:limite], total)
    r = HttpResponse(contenu, content_type="application/pdf" if genre == "pdf" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    r["Content-Disposition"] = f'attachment; filename="{nom}_guest_house_{timezone.localdate().isoformat()}.{genre}"'
    return r
