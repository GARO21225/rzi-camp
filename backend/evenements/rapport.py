"""Rapport complet d'un événement + analyse comparée de tous les événements (21/12/2026).

Demande d'Edgar : « lorsqu'un événement est clôturé on n'a plus accès aux données (rapports,
statistiques, graphes, toute analyse possible) ». Ces calculs ne dépendent PAS du statut : ils
fonctionnent aussi bien pour un événement en cours que terminé ou annulé.

Uniquement des chiffres réels lus en base (notifications, QR / tickets, journal des scans) — rien n'est estimé ni inventé. Quand une mesure n'existe pas (ex. événement sans QR :
la présence n'est pas mesurée), on le dit (`presence_mesuree = False`) au lieu d'afficher 0 %.
"""
from collections import Counter, OrderedDict

from django.db.models import Count, Q, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone

LIMITE_NOMS = 500   # listes nominatives (absents, présents) : bornées pour garder la réponse légère


def _pct(n, d):
    return round(100 * n / d) if d else 0


def _quart_heure(dt):
    dt = timezone.localtime(dt)
    return dt.replace(minute=(dt.minute // 15) * 15, second=0, microsecond=0)


def rapport_evenement(evt):
    from .models import Notification, QREvenement, ScanBoisson
    from .views import _stats_boissons

    # ── Diffusion : qui a été prévenu, qui a lu ──────────────────────────────────────────
    notifs = Notification.objects.filter(evenement=evt)
    nb_notifies = notifs.count()
    nb_lus = notifs.filter(lu=True).count()
    notifies_ids = set(notifs.values_list("personnel_id", flat=True))

    # ── Participation : QR personnels / tickets papier scannés au moins une fois ─────────
    qrs = list(QREvenement.objects.filter(evenement=evt).select_related("personnel")
               .only("id", "personnel_id", "numero", "nb_scans", "utilise_le", "preference_boisson", "boissons_max",
                     "personnel__nom", "personnel__prenom", "personnel__societe", "personnel__departement"))
    perso = [q for q in qrs if q.personnel_id]
    tickets = [q for q in qrs if not q.personnel_id]
    presents_perso = [q for q in perso if q.nb_scans]
    tickets_utilises = [q for q in tickets if q.nb_scans]
    presence_mesuree = bool(qrs)

    # ── Par société / département (QR personnels : c'est là qu'on connaît la personne) ──
    def regrouper(cle):
        g = OrderedDict()
        for q in sorted(perso, key=lambda x: (cle(x) or "—")):
            k = cle(q) or "—"
            b = g.setdefault(k, {"nom": k, "invites": 0, "presents": 0, "boissons": 0})
            b["invites"] += 1
            b["presents"] += 1 if q.nb_scans else 0
            b["boissons"] += q.nb_scans
        out = [{**b, "taux": _pct(b["presents"], b["invites"])} for b in g.values()]
        return sorted(out, key=lambda b: (-b["presents"], -b["invites"], b["nom"]))

    par_societe = regrouper(lambda q: (q.personnel.societe or "").strip().upper())
    par_departement = regrouper(lambda q: (q.personnel.departement or "").strip())

    # ── Arrivées (1er scan de chaque code) par quart d'heure + cumul ────────────────────
    arrivees = Counter(_quart_heure(q.utilise_le) for q in qrs if q.utilise_le)
    cumul, courbe = 0, []
    for t in sorted(arrivees):
        cumul += arrivees[t]
        courbe.append({"heure": t.strftime("%H:%M"), "jour": t.strftime("%d/%m"), "arrivees": arrivees[t], "cumul": cumul})
    pic = max(courbe, key=lambda c: c["arrivees"]) if courbe else None

    # ── Boissons par quart d'heure (journal des scans) ──────────────────────────────────
    scans_qh = Counter(_quart_heure(d) for d in ScanBoisson.objects.filter(qr__evenement=evt)
                       .values_list("scanne_le", flat=True))
    boissons_qh = [{"heure": t.strftime("%H:%M"), "boissons": scans_qh[t]} for t in sorted(scans_qh)]

    # ── Nombre de boissons prises par personne (distribution) ───────────────────────────
    distribution = Counter(q.nb_scans for q in qrs)
    repartition_boissons = [{"boissons": k, "codes": distribution[k]} for k in sorted(distribution)]

    # ── Listes nominatives ──────────────────────────────────────────────────────────────
    def nom(q):
        return {"nom": q.titulaire, "societe": q.personnel.societe if q.personnel_id else "",
                "boissons": q.nb_scans, "arrivee": q.utilise_le}
    absents = sorted((q for q in perso if not q.nb_scans), key=lambda q: q.titulaire.lower())
    presents = sorted(presents_perso, key=lambda q: q.utilise_le or timezone.now())

    # Invités (notifiés) sans QR personnel : présence non mesurable pour eux.
    avec_qr_ids = {q.personnel_id for q in perso}
    notifies_sans_qr = len(notifies_ids - avec_qr_ids)

    # ── Tickets papier (personnes NON inscrites, « occasionnels ») ──────────────────────
    labels_boisson = dict(QREvenement.BOISSON_CHOICES)
    def prevues(q):   # nombre imprimé sur le ticket, sinon réglage de l'événement (sans requête de plus)
        return max(1, q.boissons_max or evt.boissons_pour(q.preference_boisson))
    cats_t = OrderedDict()
    for q in sorted(tickets, key=lambda x: x.preference_boisson or ""):
        c = cats_t.setdefault(q.preference_boisson or "", {"categorie": q.preference_boisson or "",
                              "label": labels_boisson.get(q.preference_boisson, "Sans préférence"),
                              "imprimes": 0, "utilises": 0, "boissons_prevues": 0, "boissons_servies": 0})
        c["imprimes"] += 1
        c["utilises"] += 1 if q.nb_scans else 0
        c["boissons_prevues"] += prevues(q)
        c["boissons_servies"] += q.nb_scans
    for c in cats_t.values():
        c["taux"] = _pct(c["utilises"], c["imprimes"])
        c["taux_boissons"] = min(100, _pct(c["boissons_servies"], c["boissons_prevues"]))
    t_prevues = sum(prevues(q) for q in tickets)
    t_servies = sum(q.nb_scans for q in tickets)
    arr_t = Counter(_quart_heure(q.utilise_le) for q in tickets if q.utilise_le)
    # Numéros jamais présentés, regroupés en plages (« 12–18, 25 ») pour rester lisibles.
    libres, plages = sorted(q.numero for q in tickets if not q.nb_scans and q.numero), []
    for n in libres:
        if plages and n == plages[-1][1] + 1:
            plages[-1][1] = n
        else:
            plages.append([n, n])
    bloc_tickets = {
        "imprimes": len(tickets), "utilises": len(tickets_utilises), "jamais_utilises": len(tickets) - len(tickets_utilises),
        "taux": _pct(len(tickets_utilises), len(tickets)),
        "epuises": sum(1 for q in tickets if q.nb_scans >= prevues(q)),
        "boissons_prevues": t_prevues, "boissons_servies": t_servies,
        "taux_boissons": min(100, _pct(t_servies, t_prevues)),
        "moyenne_boissons": round(t_servies / len(tickets_utilises), 1) if tickets_utilises else 0,
        "par_categorie": list(cats_t.values()),
        "arrivees": [{"heure": t.strftime("%H:%M"), "tickets": arr_t[t]} for t in sorted(arr_t)],
        "numeros_inutilises": [f"{a}" if a == b else f"{a}–{b}" for a, b in plages],
        "part_participants": _pct(len(tickets_utilises), len(presents_perso) + len(tickets_utilises)),
    }

    duree_min = None
    if evt.date_fin and evt.date_debut and evt.date_fin > evt.date_debut:
        duree_min = int((evt.date_fin - evt.date_debut).total_seconds() // 60)

    return {
        "evenement": {
            "id": evt.id, "titre": evt.titre, "type": evt.type_event, "type_label": evt.get_type_event_display(),
            "statut": evt.statut, "statut_label": evt.get_statut_display(), "date_debut": evt.date_debut,
            "date_fin": evt.date_fin, "duree_min": duree_min, "lieu": evt.lieu, "image_url": evt.chemin_image(), "description": evt.description,
            "obligatoire": evt.obligatoire, "qr_requis": evt.qr_requis,
            "groupe": evt.groupe_diffusion.nom if evt.groupe_diffusion_id else "",
            "cree_par": (evt.cree_par.get_full_name() or evt.cree_par.username) if evt.cree_par_id else "",
        },
        "diffusion": {"notifies": nb_notifies, "lus": nb_lus, "non_lus": nb_notifies - nb_lus,
                      "taux_lecture": _pct(nb_lus, nb_notifies), "notifies_sans_qr": notifies_sans_qr},
        "participation": {
            "presence_mesuree": presence_mesuree,
            "qr_personnels": len(perso), "presents": len(presents_perso), "absents": len(perso) - len(presents_perso),
            # Présence = TOUTES les personnes venues, QR personnels ET tickets papier (22/12/2026, demande
            # d'Edgar : un événement fait uniquement avec des tickets affichait « — »).
            "attendus": len(qrs),
            "taux_presence": _pct(len(presents_perso) + len(tickets_utilises), len(qrs)),
            "tickets_papier": len(tickets), "tickets_utilises": len(tickets_utilises),
            "taux_tickets": _pct(len(tickets_utilises), len(tickets)),
            "participants": len(presents_perso) + len(tickets_utilises),
        },
        "tickets": bloc_tickets,
        "par_societe": par_societe,
        "par_departement": par_departement,
        "arrivees": courbe,
        "pic_arrivees": pic,
        "boissons_quart_heure": boissons_qh,
        "repartition_boissons": repartition_boissons,
        "boissons": _stats_boissons(evt),
        "presents_liste": [nom(q) for q in presents[:LIMITE_NOMS]],
        "absents_liste": [nom(q) for q in absents[:LIMITE_NOMS]],
        "listes_tronquees": len(presents) > LIMITE_NOMS or len(absents) > LIMITE_NOMS,
    }


def analyse_evenements(qs):
    """Une ligne par événement (mêmes définitions que `rapport_evenement`) + totaux par type et par
    mois. Tout est calculé par agrégats SQL : 4 requêtes quel que soit le nombre d'événements."""
    from .models import Notification, QREvenement

    evts = list(qs.order_by("-date_debut").only("id", "titre", "type_event", "statut", "date_debut", "lieu"))
    ids = [e.id for e in evts]
    notifs = {r["evenement_id"]: r for r in Notification.objects.filter(evenement_id__in=ids)
              .values("evenement_id").annotate(n=Count("id"), lus=Count("id", filter=Q(lu=True)))}
    qr = {r["evenement_id"]: r for r in QREvenement.objects.filter(evenement_id__in=ids).values("evenement_id").annotate(
        perso=Count("id", filter=Q(personnel__isnull=False)),
        presents=Count("id", filter=Q(personnel__isnull=False, nb_scans__gt=0)),
        tickets=Count("id", filter=Q(personnel__isnull=True)),
        tickets_utilises=Count("id", filter=Q(personnel__isnull=True, nb_scans__gt=0)),
        boissons=Coalesce(Sum("nb_scans"), 0))}
    labels_type = dict(evts[0].TYPE_CHOICES) if evts else {}

    lignes = []
    for e in evts:
        n, q = notifs.get(e.id, {}), qr.get(e.id, {})
        perso, presents = q.get("perso", 0), q.get("presents", 0)
        lignes.append({
            "id": e.id, "titre": e.titre, "type": e.type_event, "type_label": labels_type.get(e.type_event, e.type_event),
            "statut": e.statut, "date": e.date_debut, "lieu": e.lieu,
            "notifies": n.get("n", 0), "lus": n.get("lus", 0), "taux_lecture": _pct(n.get("lus", 0), n.get("n", 0)),
            "qr_personnels": perso, "presents": presents,
            "attendus": perso + q.get("tickets", 0),
            "taux_presence": _pct(presents + q.get("tickets_utilises", 0), perso + q.get("tickets", 0)),
            "presence_mesuree": bool(perso or q.get("tickets")),
            "tickets_papier": q.get("tickets", 0), "tickets_utilises": q.get("tickets_utilises", 0),
            "participants": presents + q.get("tickets_utilises", 0), "boissons": q.get("boissons", 0),
        })

    def cumuler(cle_fn, libelle_fn):
        g = OrderedDict()
        for l in lignes:
            k = cle_fn(l)
            b = g.setdefault(k, {"cle": k, "libelle": libelle_fn(l), "evenements": 0, "termines": 0, "annules": 0,
                                 "notifies": 0, "participants": 0, "boissons": 0, "attendus": 0})
            b["evenements"] += 1
            b["termines"] += l["statut"] == "termine"
            b["annules"] += l["statut"] == "annule"
            b["notifies"] += l["notifies"]
            b["participants"] += l["participants"]
            b["boissons"] += l["boissons"]
            b["attendus"] += l["attendus"]
        out = []
        for b in g.values():
            b["taux_presence"] = _pct(b["participants"], b["attendus"]) if b["attendus"] else None   # None = non mesurée
            out.append(b)
        return out

    par_type = sorted(cumuler(lambda l: l["type"], lambda l: l["type_label"]), key=lambda b: -b["evenements"])
    par_mois = sorted(cumuler(lambda l: timezone.localtime(l["date"]).strftime("%Y-%m"),
                              lambda l: timezone.localtime(l["date"]).strftime("%m/%Y")), key=lambda b: b["cle"])
    total = {
        "evenements": len(lignes),
        "termines": sum(l["statut"] == "termine" for l in lignes),
        "annules": sum(l["statut"] == "annule" for l in lignes),
        "notifies": sum(l["notifies"] for l in lignes),
        "participants": sum(l["participants"] for l in lignes),
        "boissons": sum(l["boissons"] for l in lignes),
        "tickets_imprimes": sum(l["tickets_papier"] for l in lignes),
        "tickets_utilises": sum(l["tickets_utilises"] for l in lignes),
        "taux_lecture_moyen": _pct(sum(l["lus"] for l in lignes), sum(l["notifies"] for l in lignes)),
        "taux_presence_moyen": _pct(sum(l["participants"] for l in lignes), sum(l["attendus"] for l in lignes)),
    }
    return {"total": total, "evenements": lignes, "par_type": par_type, "par_mois": par_mois}
