"""Centre de notifications (étape 3 du plan validé, 23/12/2026) : TOUTES les notifications d'un compte, pas les 10 dernières.

Une notification = une `SimpleNotification` (cloche, téléphone, WhatsApp). Un événement crée EN PLUS une `Notification` liée
à la fiche (suivi « lus » du rapport) : la même chose apparaissait donc deux fois dans la cloche et comptait double.
`evenements_seuls` ne garde que celles qui n'ont pas de jumelle ; lire l'une marque l'autre."""
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.response import Response

PAR_PAGE = 30
CATEGORIES = [("sos", "SOS"), ("voyages", "Voyages et demandes"), ("guesthouse", "Guest House"), ("warehouse", "Warehouse"), ("residences", "Résidences"),
              ("maintenance", "Maintenance"), ("plaintes", "Plaintes"), ("evenements", "Événements"), ("serveur", "Serveur"), ("autres", "Autres")]
_PAR_PAGE = {"/sos": "sos", "/demandes": "voyages", "/rotations": "voyages", "/guesthouse": "guesthouse", "/parcours": "guesthouse", "/hotels": "guesthouse",
             "/sorties": "guesthouse", "/warehouse": "warehouse", "/": "residences", "/maintenance": "maintenance", "/plaintes": "plaintes",
             "/evenements": "evenements", "/status": "serveur"}


def categorie_de(titre, page):
    """Le module concerné : celui de la page ouverte ; sinon les premiers mots du titre."""
    c = _PAR_PAGE.get((page or "").split("?")[0])
    if c:
        return c
    t = (titre or "").lower()
    if t.startswith(("🏨", "🧳", "🚐 transfert")):
        return "guesthouse"
    if t.startswith("🚐"):
        return "voyages"
    return "residences" if t.startswith("🏠") else "autres"


def evenements_seuls(user):
    """Notifications d'événement de la fiche qui n'ont pas de jumelle dans la cloche."""
    from .models import Notification, SimpleNotification
    p = getattr(user, "personnel", None)
    if not p:
        return Notification.objects.none()
    return Notification.objects.filter(personnel=p).exclude(
        evenement_id__in=SimpleNotification.objects.filter(user=user, evenement__isnull=False).values("evenement_id"))


def marquer(user, simples=None, evenements=None, lu=True):
    """Lu / non lu, jumelle comprise. `simples`, `evenements` : querysets déjà limités à ce compte."""
    from .models import Notification
    champs = {"lu": lu, "date_lecture": timezone.now() if lu else None}
    if simples is not None:
        ids = list(simples.exclude(lu=lu).values_list("id", "evenement_id"))
        simples.model.objects.filter(pk__in=[i for i, _ in ids]).update(**champs)
        ev, p = [e for _, e in ids if e], getattr(user, "personnel", None)
        if ev and p:
            Notification.objects.filter(personnel=p, evenement_id__in=ev).update(**champs)
    if evenements is not None:
        evenements.exclude(lu=lu).update(**champs)


def _filtrer(user, p):
    from .models import SimpleNotification
    s, e = SimpleNotification.objects.filter(user=user), evenements_seuls(user)
    cat, q = p.get("categorie") or "", (p.get("q") or "").strip()
    if p.get("etat") == "non_lues":
        s, e = s.filter(lu=False), e.filter(lu=False)
    if cat:
        s, e = s.filter(categorie=cat), e if cat == "evenements" else e.none()
    if str(p.get("urgent") or "") in ("1", "true", "True"):
        s, e = s.filter(type_notif="alerte"), e.filter(evenement__type_event__in=("alerte", "securite"))
    if q:
        s, e = s.filter(Q(titre__icontains=q) | Q(message__icontains=q)), e.filter(Q(evenement__titre__icontains=q) | Q(evenement__lieu__icontains=q))
    return s, e


def centre(request):
    """?etat=non_lues&categorie=&urgent=1&q=&avant=<date> : une page, la plus récente d'abord."""
    u, p = request.user, request.query_params
    s, e = _filtrer(u, p)
    avant = parse_datetime((p.get("avant") or "").replace(" ", "+")) if p.get("avant") else None
    if avant:
        s, e = s.filter(date_envoi__lt=avant), e.filter(date_envoi__lt=avant)
    l = [{"id": f"s{n.id}", "titre": n.titre, "message": n.message, "categorie": n.categorie or "autres", "urgent": n.type_notif == "alerte", "lu": n.lu,
          "date": n.date_envoi, "lien": n.page} for n in s.order_by("-date_envoi")[:PAR_PAGE + 1]]
    l += [{"id": str(n.id), "titre": n.evenement.titre, "message": n.evenement.lieu or "", "categorie": "evenements", "urgent": n.evenement.type_event in ("alerte", "securite"),
           "lu": n.lu, "date": n.date_envoi, "lien": "/evenements"} for n in e.select_related("evenement").defer("evenement__image_base64").order_by("-date_envoi")[:PAR_PAGE + 1]]
    l.sort(key=lambda x: x["date"], reverse=True)
    suite = len(l) > PAR_PAGE
    l = l[:PAR_PAGE]
    r = {"notifications": l, "suite": l[-1]["date"].isoformat() if suite else None}
    if not avant:      # les compteurs ne changent pas d'une page à l'autre
        ts, te = _filtrer(u, {})
        n = {k: [t, nl] for k, t, nl in ts.values_list("categorie").annotate(t=Count("id"), nl=Count("id", filter=Q(lu=False))).order_by()}
        ev = te.aggregate(t=Count("id"), nl=Count("id", filter=Q(lu=False)))
        if ev["t"]:
            a = n.setdefault("evenements", [0, 0])
            a[0], a[1] = a[0] + ev["t"], a[1] + ev["nl"]
        if "" in n:
            a, b = n.setdefault("autres", [0, 0]), n.pop("")
            a[0], a[1] = a[0] + b[0], a[1] + b[1]
        r["categories"] = [{"code": k, "libelle": lib, "total": n[k][0], "non_lues": n[k][1]} for k, lib in CATEGORIES if k in n]
        r["non_lues"] = sum(x[1] for x in n.values())
    return Response(r)


def tout_lire(user, filtres):
    s, e = _filtrer(user, filtres)
    marquer(user, s, e)
