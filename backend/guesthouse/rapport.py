"""Rapport Guest House (16/12/2026, Edgar : « les rapports … uniquement pour la Guest House ») : même format
que les rapports par e-mail du camp (accounts/rapports_email : tableaux HTML lisibles par tous les clients
mail), mais UNIQUEMENT les données de la Guest House. Sert à la page Rapports de l'Admin Guest House ET aux
rapports automatiques de type « guesthouse ». Aucune donnée inventée : tout vient de la base."""
import datetime

from django.db.models import Q, Sum


def periode(o, today):
    """(début, fin) : gh_debut / gh_fin si donnés, sinon les gh_jours (défaut 30) derniers jours."""
    def d(x):
        try:
            return datetime.date.fromisoformat(str(x))
        except (TypeError, ValueError):
            return None
    fin = d(o.get("gh_fin")) or today
    debut = d(o.get("gh_debut"))
    if not debut:
        try:
            jours = max(1, min(366, int(o.get("gh_jours") or 30)))
        except (TypeError, ValueError):
            jours = 30
        debut = fin - datetime.timedelta(days=jours - 1)
    return debut, fin


def section_guesthouse(o, today):
    from accounts.rapports_email import _barres, _jauge, _kpis, _liste, _titre
    from maintenance.models import Incident
    from residences.models import Demande
    from voyages.models import Voyage
    from accounts.perimetres import codes_guesthouse
    from .etats import chambres_avec_etat
    from .models import HebergementExterneGH, OccupationGH
    from .sejours import fin_effective

    debut, fin = periode(o, today)
    out = [f"<p style='font-size:13px;color:#475569;margin:0 0 6px'>Période : du <b>{debut:%d/%m/%Y}</b> au <b>{fin:%d/%m/%Y}</b> "
           f"· situation des chambres au {today:%d/%m/%Y}</p>"]

    # ── Occupation des chambres (une personne par chambre) ──
    chambres = chambres_avec_etat(today)
    etats = {}
    for c in chambres:
        etats[c["etat"]] = etats.get(c["etat"], 0) + 1
    total = len(chambres)
    # Chambres où quelqu'un dort, y compris celles qui ont une panne : même chiffre que le tableau de bord
    occ = sum(1 for c in chambres if c["occupant"])
    taux = round(occ / total * 100) if total else 0
    out.append(_titre("🏨 Occupation des chambres"))
    out.append(_kpis([("Chambres", total, "#0F2A5C"), ("Occupées", occ, "#2563EB"), ("Réservées", etats.get("reserve", 0), "#D97706"),
                      ("Libres", etats.get("disponible", 0), "#16A34A"), ("Taux d'occupation", f"{taux} %", "#0F2A5C")]))
    if total:
        out.append(_jauge(f"Taux d'occupation : {taux} %", taux, "#2563EB"))

    # ── Séjours (arrivées / départs de la période) ──
    sejours = OccupationGH.objects.exclude(statut="annulee").select_related("appartement", "piece")
    arrivees = sejours.filter(date_arrivee__gte=debut, date_arrivee__lte=fin)
    # Un départ compte une fois confirmé (ou s'il est encore à venir) : pas les départs dépassés non confirmés
    departs = sejours.filter(date_depart__gte=debut, date_depart__lte=fin).filter(Q(statut="terminee") | Q(date_depart__gte=today))
    nuitees = 0
    for s in sejours.filter(date_arrivee__lte=fin):
        a = max(s.date_arrivee, debut)
        b = min(fin_effective(s, today) or fin, fin)
        nuitees += max(0, (b - a).days)
    externes = HebergementExterneGH.objects.filter(annule=False).filter(
        Q(date_arrivee__isnull=True) | Q(date_arrivee__lte=fin)).filter(Q(date_depart__isnull=True) | Q(date_depart__gte=debut))
    out.append(_titre("🛬 Séjours"))
    out.append(_kpis([("Arrivées", arrivees.count(), "#047857"), ("Départs", departs.count(), "#7C3AED"),
                      ("Nuitées", nuitees, "#0F2A5C"), ("Hors Guest House (hôtel / autonome)", externes.count(), "#B45309")]))
    if o.get("details"):
        out.append(_liste([f"{s.date_arrivee:%d/%m} → {s.date_depart:%d/%m} · {s.occupant_nom or s.personnel or '—'} · {s.piece.code if s.piece else s.appartement.code}"
                           if s.date_depart else f"{s.date_arrivee:%d/%m} → … · {s.occupant_nom or s.personnel or '—'} · {s.piece.code if s.piece else s.appartement.code}"
                           for s in arrivees.order_by("date_arrivee")]))

    # ── Demandes (voyages des expatriés + hébergement Guest House) ──
    dem = Demande.objects.filter(demandeur__personnel__est_expatrie=True, date_creation__date__gte=debut, date_creation__date__lte=fin).filter(
        Q(type_demande="voyage") | Q(type_demande="reservation_residence", donnees__hebergement="guesthouse"))
    voyages = Voyage.objects.filter(personnel__est_expatrie=True, date_depart__gte=debut, date_depart__lte=fin).exclude(statut="annule")
    out.append(_titre("📝 Demandes & voyages des expatriés"))
    out.append(_kpis([("Demandes de voyage", dem.filter(type_demande="voyage").count(), "#1D4ED8"),
                      ("Demandes d'hébergement", dem.filter(type_demande="reservation_residence").count(), "#0E7490"),
                      ("En attente", dem.filter(statut__in=("en_attente", "proposition", "acceptee")).count(), "#B45309"),
                      ("Voyages (départs)", voyages.count(), "#0F2A5C")]))
    from django.db.models import Count
    libelles = dict(Demande._meta.get_field("statut").choices or [])
    out.append(_barres("Demandes par statut", [(libelles.get(k, k), n) for k, n in
                                               dem.values_list("statut").annotate(n=Count("id")).order_by("-n")], "#1D4ED8"))

    # ── Maintenance de la Guest House ──
    codes = codes_guesthouse()
    inc = Incident.objects.filter(residence__in=codes)
    inc_p = inc.filter(date_creation__date__gte=debut, date_creation__date__lte=fin)
    ouverts = inc.exclude(statut__in=("resolu", "cloture", "annule"))
    out.append(_titre("🛠️ Maintenance Guest House"))
    out.append(_kpis([("Déclarées sur la période", inc_p.count(), "#0F2A5C"), ("Ouvertes aujourd'hui", ouverts.count(), "#1D4ED8"),
                      ("SLA dépassé", ouverts.filter(sla_depasse=True).count(), "#DC2626"),
                      ("Résolues sur la période", inc.filter(date_resolution__date__gte=debut, date_resolution__date__lte=fin).count(), "#16A34A")]))
    out.append(_barres("Par catégorie (période)", list(inc_p.values_list("categorie").annotate(n=Count("id")).order_by("-n"))[:10], "#EA580C"))
    if o.get("details"):
        out.append(_liste([f"{i.residence} · {i.titre} · {i.get_statut_display()}" for i in ouverts.order_by("-date_creation")]))

    # ── Warehouse de la Guest House (entrepôt séparé du bar du camp, 18/12/2026) ──
    from django.db.models import DecimalField, F
    from django.db.models.functions import Coalesce
    from .models import ArticleStockGH, MouvementStockGH
    arts = ArticleStockGH.objects.filter(actif=True)
    from .warehouse import nombre, texte
    mv = MouvementStockGH.objects.filter(date_reelle__gte=debut, date_reelle__lte=fin, annulation__isnull=True)
    entrees = nombre(mv.filter(type_mouvement="entree").aggregate(q=Sum("quantite"))["q"] or 0)
    sorties = -nombre(mv.filter(type_mouvement="sortie").aggregate(q=Sum("quantite"))["q"] or 0)
    valeur = round(mv.filter(type_mouvement="entree", prix_unitaire__isnull=False).aggregate(v=Sum(Coalesce(F("montant"), F("prix_unitaire") * F("quantite"), output_field=DecimalField(max_digits=20, decimal_places=5))))["v"] or 0)
    stock = round(arts.filter(cmp__isnull=False).aggregate(v=Sum(F("stock") * F("cmp"), output_field=DecimalField(max_digits=24, decimal_places=9)))["v"] or 0)
    arts = arts.annotate(dispo=F("stock") + Count("biens", filter=Q(biens__statut__in=("disponible", "en_stock"), biens__manquant_depuis=None)))
    bas = arts.filter(seuil_alerte__gt=0, dispo__lte=F("seuil_alerte"))
    out.append(_titre("🏬 Warehouse Guest House"))
    out.append(_kpis([("Articles", arts.count(), "#0F2A5C"), ("Entrées (unités)", f"+{entrees}", "#047857"),
                      ("Sorties (unités)", sorties, "#B45309"), ("Valeur des achats", f"{valeur:,} FCFA".replace(",", " "), "#1D4ED8"), ("Valeur du stock (coût moyen)", f"{stock:,} FCFA".replace(",", " "), "#0F2A5C"),
                      ("Stock bas / épuisé", bas.count() + arts.filter(dispo__lte=0, seuil_alerte=0).count(), "#DC2626")]))
    top = [(a, nombre(q)) for a, q in mv.filter(type_mouvement="sortie").exclude(motif__in=("suivi_unite", "retour_fourn")).values_list("article__nom").annotate(n=-Sum("quantite")).order_by("-n")[:8]]
    out.append(_barres("Articles les plus sortis (quantité)", top, "#B45309", pct_total=False))
    liste_bas = list(bas.order_by("dispo").values_list("nom", "dispo", "unite")[:12])
    if liste_bas:
        out.append(_liste([f"{n} — {'épuisé' if s <= 0 else f'{texte(s)} {u}'}" for n, s, u in liste_bas]))
    return "".join(out)
