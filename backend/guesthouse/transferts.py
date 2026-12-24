"""Transferts aéroport ↔ Guest House et PARCOURS complet d'une personne (23/12/2026, Edgar : « il manque la mobilité
Guest-aéroport afin d'avoir la boucle » : pays → aéroport → Guest House → camp → Guest House → aéroport → pays).

Rien n'est recopié : date et heure = le SÉJOUR ; vols et trajets du camp = les voyages existants ; seul le trajet
aéroport ↔ Guest House est nouveau (TransfertGH). Un trajet à organiser n'est pas une ligne en base : il se déduit du séjour
(« arrive de l'aéroport », « repart vers l'aéroport »). Aucune heure de convocation n'est inventée."""
import datetime
import logging

from django.db import transaction
from django.db.models import Q
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .reglages import reglage
from .models import OccupationGH, TransfertGH
from .sejours import OUVERTS, SejourRefuse, _j, _nom

logger = logging.getLogger(__name__)
SENS = ("arrivee", "depart")


def _hm(h):
    return h.strftime("%H:%M") if h else ""


def quand(o, sens):
    """(date, heure) du trajet, d'après le séjour."""
    return (o.date_arrivee, o.heure_arrivee) if sens == "arrivee" else (o.date_depart, o.heure_depart)


def concerne(o, sens):
    return (o.provenance if sens == "arrivee" else o.vers) == "aeroport"


def attendu(o, sens):
    """Le trajet est encore à faire : la personne n'est pas arrivée / pas repartie."""
    return concerne(o, sens) and (o.statut == "prevue" if sens == "arrivee" else o.statut in OUVERTS)


def manquants(o):
    faits = {t.sens for t in o.transferts.all()}
    return [s for s in SENS if attendu(o, s) and s not in faits]


def etat_transfert(t, aujourdhui=None):
    """« fait » aussi quand le séjour le prouve : arrivée confirmée, ou départ confirmé et jour passé."""
    o = t.sejour
    if t.statut == "fait" or (t.sens == "arrivee" and o.statut in ("en_cours", "terminee")):
        return "fait"
    if t.sens == "depart" and o.statut == "terminee" and (t.moyen != "vehicule" or o.date_depart < (aujourdhui or timezone.localdate())):
        return "fait"
    return t.statut


def billet(o, sens):
    """(numéro, date, heure d'embarquement) du billet : celui saisi sur le séjour, sinon celui de la demande de voyage."""
    from .views import provenance_transit
    num, d, h = (o.vol_arrivee_numero, o.vol_arrivee_date, None) if sens == "arrivee" else (o.vol_depart_numero, o.vol_depart_date, o.vol_depart_heure)
    dem = o.demande if o.demande_id else None
    don = dem.donnees if dem and isinstance(dem.donnees, dict) else {}
    if (don.get("numero_vol") or don.get("heure_embarquement")) and (provenance_transit(dem) == "aeroport") == (sens == "arrivee"):
        num = num or str(don.get("numero_vol") or "")[:30]
        d = d or dem.date_debut_souhaitee
        if h is None and don.get("heure_embarquement"):
            try:
                h = datetime.time.fromisoformat(str(don["heure_embarquement"])[:5])
            except ValueError:
                pass
    return num, d, h


def billet_manquant(o, sens):
    num, d, _ = billet(o, sens)
    return attendu(o, sens) and not (num and d)


def _maison(o):
    return o.lieu[:1].upper() + o.lieu[1:] if o.hotel else o.appartement.niveau.batiment.nom or "Guest House"


def _position(o):
    lat, lng = (o.hotel_lat, o.hotel_lng) if o.hotel else (o.appartement.niveau.batiment.latitude, o.appartement.niveau.batiment.longitude)
    return [lat, lng] if lat is not None and lng is not None else None


def libelle_sens(o, sens):
    ou = "Hôtel" if o.hotel else "Guest House"
    return f"Aéroport → {ou}" if sens == "arrivee" else f"{ou} → Aéroport"


def _tel(p):
    return (getattr(p, "telephone", "") or "") if p else ""


def en_json(o, sens, t=None):
    d, h = quand(o, sens)
    num, vd, vh = billet(o, sens)
    return {
        "id": t.id if t else None, "sejour": o.id, "sens": sens, "nom": _nom(o), "telephone": _tel(o.personnel), "societe": getattr(o.personnel, "societe", "") or "",
        "chambre": o.piece.code if o.piece else "", "maison": _maison(o), "hotel": o.hotel, "adresse": o.hotel_adresse, "position": _position(o), "date": d, "heure": _hm(h),
        "numero_vol": num, "date_vol": vd, "heure_vol": _hm(vh), "billet_manquant": billet_manquant(o, sens), "statut": etat_transfert(t) if t else "a_organiser",
        "moyen": t.moyen if t else "", "moyen_label": t.get_moyen_display() if t else "", "chauffeur": t.chauffeur_id if t else None,
        "chauffeur_nom": t.chauffeur_nom if t else "", "chauffeur_tel": t.chauffeur_tel if t else "", "vehicule": t.vehicule if t else "", "point_rdv": t.point_rdv if t else "",
    }


def _qs():
    return OccupationGH.tous.select_related("piece", "personnel__user", "demande", "appartement__niveau__batiment").prefetch_related("transferts")


# ── Notifications ──────────────────────────────────────────────────────────────────────────────

def _texte(o, t):
    d, h = quand(o, t.sens)
    num, vd, vh = billet(o, t.sens)
    emb = f", embarquement {'le ' + _j(vd) + ' ' if vd and vd != d else ''}à {_hm(vh)}" if vh and t.sens == "depart" else ""
    return f"{libelle_sens(o, t.sens)}{f' ({_maison(o)})' if o.hotel else ''}, {_j(d) if d else 'date à préciser'}" + (f" à {_hm(h)}" if h else "") + (f", vol {num}" if num else "") + emb


def _prevenir(user, titre, message):
    if user and user.is_active:
        from evenements.models import SimpleNotification
        SimpleNotification.objects.create(user=user, titre=titre, message=message, type_notif="info")


def _compte(p):
    return p.user if p and p.user_id else None


def _annoncer(o, t, suite="confirmé"):
    """La personne ET le chauffeur savent quand, où, avec qui."""
    titre, base = f"🚐 Transfert aéroport {suite}", _texte(o, t)
    qui = {"yango": "Vous prenez un Yango.", "autonome": "Vous vous déplacez par vos propres moyens."}.get(t.moyen) or (
        f"Chauffeur : {t.chauffeur_nom}" + (f", {t.chauffeur_tel}" if t.chauffeur_tel else "") + (f". Véhicule : {t.vehicule}" if t.vehicule else ""))
    rdv = f" Rendez-vous : {t.point_rdv}." if t.point_rdv else ""
    _prevenir(_compte(o.personnel), titre, f"{base}. {qui.rstrip('.')}.{rdv}")
    if t.moyen == "vehicule":
        tel = _tel(o.personnel)
        _prevenir(_compte(t.chauffeur), titre, f"Vous conduisez {_nom(o)}" + (f" ({tel})" if tel else "") + f". {base}." + (f" Véhicule : {t.vehicule}." if t.vehicule else "") + rdv)


def _retirer(o, t):
    _prevenir(_compte(o.personnel) if o.statut != "annulee" else None, "🚐 Transfert aéroport annulé", _texte(o, t) + ".")
    _prevenir(_compte(t.chauffeur), "🚐 Transfert aéroport annulé", f"{_nom(o)}. {_texte(o, t)}.")
    t.delete()


@receiver(post_save, sender=OccupationGH)
def suivre_sejour(sender, instance, created, raw=False, **kwargs):
    """Le séjour change (date, heure, direction, annulation) : le transfert déjà organisé suit et chacun est prévenu."""
    if created or raw:
        return
    o = instance
    for t in TransfertGH.objects.filter(sejour=o, statut="organise").select_related("chauffeur__user"):
        if o.statut == "annulee" or (o.statut in OUVERTS and not concerne(o, t.sens)):
            _retirer(o, t)
        elif attendu(o, t.sens):
            o = _qs().get(pk=instance.pk)      # vraies dates (le formulaire peut porter du texte)
            (d, h), num = quand(o, t.sens), billet(o, t.sens)[0]
            if (t.prevu_le, t.prevu_a, t.numero_vol) != (d, h, num):
                t.prevu_le, t.prevu_a, t.numero_vol = d, h, num
                t.save(update_fields=["prevu_le", "prevu_a", "numero_vol"])
                _annoncer(o, t, "modifié")


def _imprecis(o):
    """Arrivée ou départ dont on ne sait pas encore d'où / vers où : peut-être l'aéroport, à préciser (jamais deviné). Un résident sans départ
    prévu ni provenance fait la navette avec le camp : seul son départ daté compte."""
    r = []
    if o.statut == "prevue" and not o.provenance:
        r.append("arrivee")
    if o.statut in OUVERTS and o.date_depart and not o.vers:
        r.append("depart")
    return r


def sans_chambre(debut, fin):
    """[(demande, arrivée)] : personnes attendues entre ces dates, sans chambre ni autre solution. Celles qui viennent du camp n'y sont pas."""
    from residences.models import Demande
    from .models import HebergementExterneGH
    from .views import provenance_transit, transit_guesthouse
    pris = set(OccupationGH.tous.exclude(statut="annulee").exclude(demande=None).values_list("demande", flat=True)) | set(HebergementExterneGH.objects.filter(annule=False).values_list("demande", flat=True))
    out = []
    for d in Demande.objects.filter(type_demande="voyage", date_debut_souhaitee__gte=debut - datetime.timedelta(days=3), date_debut_souhaitee__lte=fin).exclude(statut__in=("annulee", "rejetee")).select_related("demandeur__personnel"):
        t = transit_guesthouse(d) if d.pk not in pris else None
        if t and debut <= t[0] <= fin and provenance_transit(d) != "camp":
            out.append((d, t[0]))
    return out


def _nom_demande(d):
    p = getattr(d.demandeur, "personnel", None)
    return f"{p.prenom} {p.nom}".strip() if p else d.demandeur.get_full_name() or d.demandeur.username


def annoncer_trajets(maintenant=None):
    """Planificateur (Edgar, 24/12/2026 : « l'élément déclencheur est l'arrivée ou le départ, notifié 48 h avant ») : chaque arrivée et chaque
    départ est annoncé une fois à l'Admin Guest House, 48 h avant (délai réglable) ou tout de suite s'il est plus proche. Heure inconnue : à
    l'heure des rappels du matin. Transfert déjà organisé : la personne et le chauffeur reçoivent aussi leur rappel."""
    from .models import AnnonceTrajetGH
    from .notifications import notifier_guesthouse
    ici = timezone.localtime(maintenant)
    j, avance = ici.date(), datetime.timedelta(days=reglage("gh_jours_rappel_transfert"))
    fin, matin = j + avance + datetime.timedelta(days=1), datetime.time(reglage("gh_heure_rappels"))

    def a_annoncer(cle, d, h):
        if not d or not j <= d <= fin or ici.replace(tzinfo=None) < datetime.datetime.combine(d, h or matin) - avance:
            return False
        return AnnonceTrajetGH.objects.get_or_create(cle=f"{cle}:{d.isoformat()}", defaults={"date": d})[1]

    n, lien = 0, "/rotations?vue=aeroport"
    for o in _qs().filter(statut__in=OUVERTS).filter(Q(statut="prevue", date_arrivee__range=(j, fin)) | Q(date_depart__range=(j, fin))):
        flous, ts = _imprecis(o), {t.sens: t for t in o.transferts.all()}
        for s in SENS:
            if not (attendu(o, s) or s in flous):
                continue
            d, h = quand(o, s)
            if not a_annoncer(f"s{o.pk}:{s}", d, h):
                continue
            t, quoi = ts.get(s), "arrive" if s == "arrivee" else "part"
            num = billet(o, s)[0]
            suite = ((f"Transfert organisé : {t.chauffeur_nom or t.get_moyen_display()}" + (f", {t.vehicule}" if t.vehicule else "") + ".") if t
                     else ("Indiquez d'où il ou elle arrive." if s == "arrivee" else "Indiquez où il ou elle va.") if s in flous
                     else "Personne n'est encore prévu pour aller le ou la chercher à l'aéroport." if s == "arrivee" else "Personne n'est encore prévu pour le ou la déposer à l'aéroport.")
            texte = f"{_nom(o)} {quoi} le {_j(d)}" + (f" à {_hm(h)}" if h else ", heure à préciser") + (f", vol {num}" if num else "") + f" ({o.lieu}). {suite}"
            notifier_guesthouse("Transfert, " + ("arrivée" if s == "arrivee" else "départ") + ("" if t else " à organiser"), texte, lien=lien)
            if t and t.statut == "organise":
                _annoncer(o, t, "à venir")
            n += 1
    for dem, d in sans_chambre(j, fin):
        if a_annoncer(f"d{dem.pk}:arrivee", d, None):
            notifier_guesthouse("Transfert, arrivée à organiser", f"{_nom_demande(dem)} arrive le {_j(d)}. Attribuez d'abord sa chambre, puis organisez son trajet depuis l'aéroport.", lien=lien)
            n += 1
    AnnonceTrajetGH.objects.filter(date__lt=j - datetime.timedelta(days=30)).delete()
    return n


def rappeler_transferts(j):
    """Avec le rappel de 8 h : trajets d'aujourd'hui et de demain que personne n'assure encore, malgré l'annonce faite 48 h avant."""
    from .notifications import notifier_guesthouse
    l = []
    for o in _qs().filter(statut__in=OUVERTS):
        for s in manquants(o):
            d, h = quand(o, s)
            if d and j <= d <= j + datetime.timedelta(days=1):
                l.append((d, _hm(h), f"• {_nom(o)}, {libelle_sens(o, s)}, {_j(d)}" + (f" à {_hm(h)}" if h else "")))
    if l:
        notifier_guesthouse(f"Transferts toujours pas organisés ({len(l)})", "\n".join(x[2] for x in sorted(l)[:15]), lien="/rotations?vue=aeroport")
    return len(l)


# ── API ────────────────────────────────────────────────────────────────────────────────────────

def _gere(u):
    from accounts.perimetres import est_admin_guesthouse
    return est_admin_guesthouse(u)


REFUS = {"error": "Réservé au Super Admin et à l'Admin Guest House."}


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def liste(request):
    """Trajets aéroport à organiser, organisés et en route (terminés : hier et aujourd'hui) + chauffeurs et véhicules proposés."""
    if not _gere(request.user):
        return Response(REFUS, status=403)
    from residences.models import Personnel
    from voyages.models import Rotation, VehiculeFlotte
    j = timezone.localdate()
    out = []
    for o in _qs().filter(Q(statut__in=OUVERTS) | Q(statut="terminee", date_depart__gte=j - datetime.timedelta(days=1))):
        faits = {t.sens: t for t in o.transferts.all()}
        for s in SENS:
            t = faits.get(s)
            if not t and not attendu(o, s):
                continue
            x = en_json(o, s, t)
            if x["statut"] != "fait" or (x["date"] and x["date"] >= j - datetime.timedelta(days=1)):
                out.append(x)
    out.sort(key=lambda x: (x["date"] is None, x["date"] or j, x["heure"] or "99"))
    # Arrivées et départs proches dont on ne sait pas s'ils passent par l'aéroport, et personnes attendues sans chambre
    fin, flous = j + datetime.timedelta(days=14), []
    for o in _qs().filter(statut__in=OUVERTS, hotel=False).filter(Q(statut="prevue", date_arrivee__lte=fin) | Q(date_depart__lte=fin)):
        for s in _imprecis(o):
            d, h = quand(o, s)
            if j <= d <= fin:
                flous.append({"id": o.id, "sens": s, "date": d, "heure": _hm(h), "occupant": _nom(o), "chambre": o.piece.code if o.piece else "", "appartement": o.appartement.code, "provenance": o.provenance,
                              "vers": o.vers, "heure_arrivee": _hm(o.heure_arrivee), "date_depart": o.date_depart, "heure_depart": _hm(o.heure_depart)})
    flous.sort(key=lambda x: (x["date"], x["occupant"]))
    # Chauffeurs : ceux qui ont déjà conduit (convois ou transferts) d'abord ; la recherche de personnes complète
    ids = set(Rotation.objects.exclude(conducteur_personnel=None).order_by("-id").values_list("conducteur_personnel", flat=True)[:300])
    ids |= set(TransfertGH.objects.exclude(chauffeur=None).values_list("chauffeur", flat=True))
    return Response({"date": j, "annonce_jours": reglage("gh_jours_rappel_transfert"), "transferts": out, "a_preciser": flous, "sans_chambre": [{"demande": d.pk, "nom": _nom_demande(d), "date": x} for d, x in sans_chambre(j, fin)], "moyens": [{"code": k, "label": v} for k, v in TransfertGH.MOYENS],
                     "chauffeurs": [{"id": p.id, "nom": f"{p.prenom} {p.nom}".strip(), "telephone": _tel(p)} for p in Personnel.objects.filter(pk__in=ids, actif=True).order_by("nom", "prenom")],
                     "vehicules": [f"{v.nom} {v.matricule}".strip() for v in VehiculeFlotte.objects.filter(actif=True).exclude(categorie__in=("avion", "bateau")).only("nom", "matricule")]})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def organiser(request):
    """{sejours: [ids], sens, moyen, chauffeur?, chauffeur_nom?, chauffeur_tel?, vehicule?, point_rdv?, heure?} : une voiture
    peut prendre plusieurs personnes. {retirer: true} : le transfert n'est plus assuré."""
    if not _gere(request.user):
        return Response(REFUS, status=403)
    from residences.models import Personnel
    r = request.data
    sens, moyen = r.get("sens"), r.get("moyen") or "vehicule"
    ids = r.get("sejours") if isinstance(r.get("sejours"), list) else []
    if sens not in SENS or moyen not in dict(TransfertGH.MOYENS) or not ids:
        return Response({"error": "Choisissez la personne, le sens et le moyen de transport."}, status=400)
    heure = None
    if r.get("heure"):
        try:
            heure = datetime.time.fromisoformat(str(r["heure"])[:5])
        except ValueError:
            return Response({"error": "Heure invalide."}, status=400)
    p = Personnel.objects.filter(pk=r.get("chauffeur"), actif=True).select_related("user").first() if str(r.get("chauffeur") or "").isdigit() else None
    nom = (f"{p.prenom} {p.nom}".strip() if p else str(r.get("chauffeur_nom") or "").strip())[:150]
    if moyen == "vehicule" and not nom and not r.get("retirer"):
        return Response({"error": "Indiquez le chauffeur."}, status=400)
    v = moyen == "vehicule"
    commun = {"moyen": moyen, "chauffeur": p if v else None, "chauffeur_nom": nom if v else "", "chauffeur_tel": (str(r.get("chauffeur_tel") or "").strip() or _tel(p))[:40] if v else "",
              "vehicule": str(r.get("vehicule") or "").strip()[:120] if v else "", "point_rdv": str(r.get("point_rdv") or "").strip()[:200]}
    avertissement = ""
    with transaction.atomic():
        sejours = list(_qs().select_for_update(of=("self",)).filter(pk__in=[i for i in ids if str(i).isdigit()]).order_by("pk"))
        if len(sejours) != len(set(map(str, ids))):
            return Response({"error": "Séjour introuvable."}, status=404)
        for o in sejours:
            if not attendu(o, sens):
                return Response({"error": f"{_nom(o)} : ce trajet n'est plus à faire."}, status=400)
            if o.personnel_id and p and o.personnel_id == p.pk:
                return Response({"error": "Le chauffeur ne peut pas être la personne transportée."}, status=400)
        for o in sejours:
            t = TransfertGH.objects.filter(sejour=o, sens=sens).select_related("chauffeur__user").first()
            if t and t.statut != "organise":
                return Response({"error": f"{_nom(o)} est déjà en route."}, status=400)
            if r.get("retirer"):
                if t:
                    _retirer(o, t)
                continue
            ancien = t.chauffeur if t else None
            if heure and heure != quand(o, sens)[1]:
                champ = "heure_arrivee" if sens == "arrivee" else "heure_depart"
                setattr(o, champ, heure)
                if t:      # l'annonce qui suit suffit : pas de seconde notification par suivre_sejour
                    TransfertGH.objects.filter(pk=t.pk).update(prevu_a=heure, prevu_le=quand(o, sens)[0])
                o.save(update_fields=[champ])
            d, h = quand(o, sens)
            if not d:
                return Response({"error": f"{_nom(o)} : indiquez d'abord la date du trajet."}, status=400)
            nouveau = t is None
            t = t or TransfertGH(sejour=o, sens=sens, cree_par=request.user)
            for k, val in commun.items():
                setattr(t, k, val)
            t.numero_vol = billet(o, sens)[0]
            t.prevu_le, t.prevu_a = d, h
            t.save()
            if ancien and ancien != t.chauffeur:
                _prevenir(_compte(ancien), "🚐 Transfert aéroport annulé", f"{_nom(o)}. {_texte(o, t)}. Un autre chauffeur s'en charge.")
            _annoncer(o, t, "confirmé" if nouveau else "modifié")
        if p and not r.get("retirer"):
            from voyages.views import _conducteur_en_conflit
            jour = quand(sejours[0], sens)[0]
            if _conducteur_en_conflit(p.pk, "", jour, jour):
                avertissement = f"{nom} conduit aussi un convoi ce jour-là : vérifiez que les horaires sont compatibles."
    return Response({"ok": True, "avertissement": avertissement})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def etape(request, pk):
    """{etape: en_route | fait} par le chauffeur ou l'Admin Guest House. La prise en charge à la Guest House confirme le DÉPART
    de la chambre ; la dépose à la Guest House confirme l'ARRIVÉE (guesthouse/sejours.py)."""
    from .notifications import notifier_guesthouse, personnel_de
    from .sejours import arriver, partir
    e = request.data.get("etape")
    if e not in ("en_route", "fait"):
        return Response({"error": "Étape inconnue."}, status=400)
    avertissement = ""
    with transaction.atomic():
        t = TransfertGH.objects.select_for_update().filter(pk=pk).first()
        moi = personnel_de(request.user)
        if not t or not (_gere(request.user) or (moi and t.chauffeur_id == moi.pk)):
            return Response({"error": "Transfert introuvable."}, status=404)
        o = _qs().get(pk=t.sejour_id)
        if t.statut == "fait" or t.statut == e:
            return Response({"ok": True, "avertissement": ""})      # double appui : rien de plus
        d = quand(o, t.sens)[0]
        if d and d > timezone.localdate():
            return Response({"error": f"Ce trajet est prévu le {_j(d)}."}, status=400)
        maintenant = timezone.now()
        t.statut = e
        t.pris_en_charge_le = t.pris_en_charge_le or maintenant
        if e == "fait":
            t.depose_le = maintenant
        t.save(update_fields=["statut", "pris_en_charge_le", "depose_le"])
        agir = arriver if t.sens == "arrivee" and e == "fait" and o.statut == "prevue" else partir if t.sens == "depart" and o.statut in OUVERTS else None
        if agir:
            try:
                with transaction.atomic():
                    agir(o.pk, timezone.localdate())
            except SejourRefuse as err:      # ex. chambre encore occupée : le trajet, lui, a bien eu lieu
                avertissement = str(err)
        if not _gere(request.user):
            notifier_guesthouse("Transfert " + ("terminé" if e == "fait" else "en route"), f"{_nom(o)}, {libelle_sens(o, t.sens)}. Chauffeur : {t.chauffeur_nom}."
                                + (f"\nÀ régler : {avertissement}" if avertissement else ""))
    return Response({"ok": True, "avertissement": avertissement})


def mes_courses(personnel):
    """Transferts que cette personne conduit : pas encore terminés, d'hier aux 14 jours suivants."""
    j = timezone.localdate()
    l = [t for t in TransfertGH.objects.filter(chauffeur=personnel, moyen="vehicule", statut__in=("organise", "en_route"), prevu_le__gte=j - datetime.timedelta(days=1), prevu_le__lte=j + datetime.timedelta(days=14))
         .select_related("sejour__piece", "sejour__personnel", "sejour__demande", "sejour__appartement__niveau__batiment").order_by("prevu_le", "prevu_a") if etat_transfert(t) != "fait"]
    return [{**en_json(t.sejour, t.sens, t), "possible": t.prevu_le <= j} for t in l[:20]]


# ── Parcours : pays → aéroport → Guest House → camp → Guest House → aéroport → pays ─────────────

ENTREE = ("vol_arrivee", "guest_arrivee", "vers_camp")
SORTIE = ("depuis_camp", "guest_depart", "vol_depart")


def _boucles(sejours, voyages):
    """Range séjours et voyages, dans l'ordre des dates, en boucles {étape: objet}. Une boucle finie, ou une étape déjà prise,
    en ouvre une nouvelle."""
    from voyages.trajets import est_camp
    evts = sorted([(o.date_arrivee, 1, o.id, o) for o in sejours] + [(v.date_depart, 0 if est_camp(v.origine) or not est_camp(v.destination) else 2, v.id, v) for v in voyages], key=lambda e: e[:3])
    boucles = [{}]
    for *_, x in evts:
        b = boucles[-1]
        sorti = any(k in b for k in SORTIE)
        if isinstance(x, OccupationGH):
            if x.provenance == "camp" or (x.vers == "aeroport" and x.provenance != "aeroport"):
                k = "guest_depart"
            elif x.provenance == "aeroport" or x.vers == "camp":
                k = "guest_arrivee"
            else:
                k = "guest_depart" if "depuis_camp" in b and "guest_depart" not in b else "guest_arrivee"
        elif est_camp(x.destination):
            k = "vers_camp"
        elif est_camp(x.origine):
            k = "depuis_camp"
        else:
            k = "vol_depart" if sorti or "vers_camp" in b else "vol_arrivee"
        if k in b or (k in ENTREE and sorti):
            boucles.append({})
        boucles[-1][k] = x
        if k == "guest_depart" and _chez_lui(x):      # un résident revenu chez lui : sa prochaine navette part de là
            boucles.append({"guest_arrivee": x})
    return [b for b in boucles if b]


def _chez_lui(o):
    """Résident (permanent, semi-résident) dont le séjour ne passe pas par l'aéroport : il fait la navette avec le camp."""
    return o.type_resident in OccupationGH.RESIDENTS and not concerne(o, "arrivee") and not concerne(o, "depart")


def _finie(b):
    o = b.get("guest_depart")
    if o and o.statut == "en_cours" and _chez_lui(o):
        b = {k: x for k, x in b.items() if k != "guest_depart"}
    return all((x.statut in ("terminee", "annulee")) if isinstance(x, OccupationGH) else x.statut in ("retour", "annule") for x in b.values()) and not any(
        etat_transfert(t) != "fait" for x in b.values() if isinstance(x, OccupationGH) for t in x.transferts.all())


def _etapes(b, personnel, chambre_camp):
    j = timezone.localdate()
    ga, gd, vc, dc = (b.get(k) for k in ("guest_arrivee", "guest_depart", "vers_camp", "depuis_camp"))
    # Simple escale : le même séjour repart directement vers l'aéroport, sans passer par le camp
    escale = ga if ga and ga.vers == "aeroport" and not gd else None

    def ligne(cle, etat="vide", date=None, fin=None, heure="", detail="", **k):
        return {"cle": cle, "etat": etat, "date": date, "fin": fin, "heure": heure, "detail": detail, "action": "", **k}

    def trajet(cle, v, date=None):
        if not v:
            return ligne(cle)
        don = v.demande_origine.donnees if v.demande_origine_id and isinstance(v.demande_origine.donnees, dict) else {}
        etat = {"planifie": "prevu", "en_voyage": "en_cours", "retour": "fait"}[v.statut]
        vol = cle.startswith("vol") and don.get("numero_vol")
        return ligne(cle, etat, date or v.date_depart, heure=_hm(v.heure_depart) or (don.get("heure_embarquement") or "" if cle.startswith("vol") else ""), detail=(f"{v.origine} → {v.destination}" + (f", vol {vol}" if vol else "")))

    def vol(cle, o, sens):
        """Le billet : sur le voyage déclaré s'il existe, complété par le séjour ; réclamé s'il manque."""
        x = trajet(cle, b.get(cle))
        if not o or not concerne(o, sens):
            return x
        num, d, h = billet(o, sens)
        if x["etat"] == "vide":
            passe = o.statut != "prevue" if sens == "arrivee" else o.statut == "terminee" and bool(d) and d < j
            x = ligne(cle, "fait" if passe else "prevu" if num or d else "a_organiser", d, heure=_hm(h), detail=f"Vol {num}" if num else "")
        elif num and num not in x["detail"]:
            x["detail"] += f", vol {num}"
        if billet_manquant(o, sens):
            x["action"] = "billet"
        return {**x, "sejour": o.id, "sens": sens, "numero_vol": num, "date_vol": d, "heure_vol": _hm(h)}

    def guest(cle, o):
        if not o:
            return ligne(cle)
        etat = {"prevue": "prevu", "en_cours": "en_cours", "terminee": "fait"}[o.statut]
        flou = o.type_resident not in OccupationGH.RESIDENTS and o.statut in OUVERTS and (not o.vers or not o.provenance)
        if o.hotel:
            return ligne(cle, etat, o.date_arrivee, o.date_depart, detail=", ".join(x for x in (_maison(o) if o.hotel_nom else "", f"chambre {o.hotel_chambre}" if o.hotel_chambre else "", o.hotel_adresse) if x), telephone=o.hotel_tel, hotel=True,
                         action="hotel" if not o.hotel_nom and o.statut in OUVERTS else "preciser" if flou else "", sejour=o.id)
        return ligne(cle, etat, o.date_arrivee, o.date_depart, detail=f"Chambre {o.piece.code}" if o.piece else _maison(o), action="preciser" if flou else "", sejour=o.id)

    def transfert(cle, o, sens):
        t = next((t for t in o.transferts.all() if t.sens == sens), None) if o else None
        if not o or not (t or concerne(o, sens)):
            return ligne(cle)
        x = en_json(o, sens, t)
        if not t and not attendu(o, sens):      # arrivé ou reparti sans transfert enregistré
            return ligne(cle, "fait", x["date"], sejour=o.id)
        etat = {"a_organiser": "a_organiser", "organise": "prevu", "en_route": "en_cours", "fait": "fait"}[x["statut"]]
        qui = (x["chauffeur_nom"] or x["moyen_label"]) if t else ""
        return ligne(cle, etat, x["date"], heure=x["heure"], detail=", ".join(v for v in (qui, x["vehicule"]) if v),
                     action="transfert" if not t else "", sejour=o.id, sens=sens, hotel=o.hotel, telephone=x["chauffeur_tel"])

    vers = trajet("vers_camp", vc, max(vc.date_depart, ga.date_depart) if vc and ga and ga.vers == "camp" and ga.date_depart else None)
    if ga and ga.vers == "camp" and not vc and ga.statut in OUVERTS:
        vers = ligne("vers_camp", "a_organiser", ga.date_depart, heure=_hm(ga.heure_depart), action="voyage")
    au_camp = ligne("camp")
    if dc and dc.statut in ("en_voyage", "retour"):
        au_camp = ligne("camp", "fait", vers["date"], dc.date_depart_effective or dc.date_depart)
    elif chambre_camp and not (vc and vc.statut != "retour") and not (ga and ga.statut == "prevue"):      # déjà au camp, pas encore reparti
        au_camp = ligne("camp", "en_cours", chambre_camp.date_arrivee, dc.date_depart if dc else chambre_camp.date_depart, detail=f"Chambre {chambre_camp.residence}")
    elif vc or dc or (ga and ga.vers == "camp"):
        au_camp = ligne("camp", "fait" if vc and vc.statut == "retour" and gd and gd.statut != "prevue" else "prevu", vers["date"], dc.date_depart if dc else None)
    return [vol("vol_arrivee", ga, "arrivee"), transfert("transfert_arrivee", ga, "arrivee"), guest("guest_arrivee", ga), vers, au_camp,
            trajet("depuis_camp", dc), guest("guest_depart", gd), transfert("transfert_depart", gd or escale, "depart"), vol("vol_depart", gd or escale, "depart")]


def parcours(personnes):
    """{id: parcours en cours} en 4 requêtes, quel que soit le nombre de personnes. Sans boucle ouverte : absent."""
    from residences.models import Batiment
    from voyages.models import Voyage
    from .logement import lieu_actuel
    ids = [p.pk for p in personnes]
    depuis = timezone.localdate() - datetime.timedelta(days=120)
    sej, voy = {}, {}
    for o in _qs().filter(personnel__in=ids).exclude(statut="annulee").filter(Q(statut__in=OUVERTS) | Q(date_depart__gte=depuis)):
        for t in o.transferts.all():
            t.sejour = o
        sej.setdefault(o.personnel_id, []).append(o)
    for v in Voyage.objects.filter(personnel__in=ids, date_depart__gte=depuis).exclude(statut="annule").exclude(statut_validation="refuse").select_related("demande_origine").defer("vehicule_photo"):
        voy.setdefault(v.personnel_id, []).append(v)
    camp = {b.personnel_id: b for b in Batiment.objects.filter(personnel__in=ids, statut="Occupé").defer("geojson_geometry")}
    out = {}
    for p in personnes:
        boucles = _boucles(sej.get(p.pk, []), voy.get(p.pk, []))
        chambre = camp.get(p.pk)
        if chambre and any(o.statut == "en_cours" for o in sej.get(p.pk, [])):
            chambre = lieu_actuel(p)[0]
        b = next((b for b in boucles if not _finie(b)), None)
        if b and len(b) == 1 and b.get("guest_arrivee") and _chez_lui(b["guest_arrivee"]) and b["guest_arrivee"].statut == "en_cours":
            continue      # chez lui, rien de prévu : rien à suivre
        # Revenu au camp, rien de prévu ensuite : la dernière boucle reste celle en cours
        if b is None and chambre and boucles and "vers_camp" in boucles[-1] and not any(k in boucles[-1] for k in SORTIE):
            b = boucles[-1]
        if b is None:
            continue
        etapes = _etapes(b, p, chambre)
        # Les 9 étapes sont surtout celles des transitaires ; un résident ne voit que les siennes (navette, avion s'il en prend un)
        resident = any(isinstance(x, OccupationGH) and x.type_resident in OccupationGH.RESIDENTS for x in b.values())
        if resident:
            if b.get("depuis_camp") and not b.get("guest_depart"):      # sa chambre a été libérée au départ
                etapes[6].update(etat="a_organiser", date=b["depuis_camp"].date_depart, action="chambre")
        # Tout le monde ne passe pas par le camp (Edgar, 23/12/2026) : la boucle entière seulement pour un transitaire qui y va,
        # sinon ses étapes à lui (ex. aéroport → Guest House → aéroport), jamais un « camp : non prévu »
        if resident or all(e["etat"] == "vide" for e in etapes[3:6]):
            etapes = [e for e in etapes if e["etat"] != "vide"]
        out[p.pk] = _fiche(p, "resident" if resident else "transit", etapes)
    return out


def _fiche(p, genre, etapes):
    return {"personnel": p.pk, "nom": f"{p.prenom} {p.nom}".strip(), "societe": p.societe or "", "pays": p.pays_origine or "", "genre": genre, "etapes": etapes,
            "a_faire": sum(1 for e in etapes if e["action"]), "prochaine": min((e["date"] for e in etapes if e["date"] and e["etat"] in ("prevu", "a_organiser")), default=None)}


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def mon_billet(request):
    """{sejour, sens, numero, date, heure?} : la personne (ou l'Admin Guest House) renseigne le billet. Heure = embarquement au
    départ, atterrissage à l'arrivée. Le chauffeur est prévenu si cela change son trajet."""
    from .notifications import notifier_guesthouse, personnel_de
    from .serializers import OccupationGHSerializer
    r, sens = request.data, request.data.get("sens")
    moi, admin = personnel_de(request.user), _gere(request.user)
    o = _qs().filter(pk=r.get("sejour") if str(r.get("sejour") or "").isdigit() else 0, statut__in=OUVERTS).first()
    if sens not in SENS or not o or not (admin or (moi and o.personnel_id == moi.pk)):
        return Response({"error": "Séjour introuvable."}, status=404)
    numero = " ".join(str(r.get("numero") or "").upper().split())
    if not numero or not r.get("date"):
        return Response({"error": "Indiquez le numéro du vol et la date du billet."}, status=400)
    champs = {f"vol_{sens}_numero": numero, f"vol_{sens}_date": r["date"], ("heure_arrivee" if sens == "arrivee" else "vol_depart_heure"): r.get("heure") or None}
    s = OccupationGHSerializer(o, data=champs, partial=True)
    if not s.is_valid():
        return Response({"error": str(next(iter(s.errors.values()))[0])}, status=400)
    o = s.save()
    if not admin:
        d = billet(o, sens)[1]
        notifier_guesthouse("Transfert, billet reçu", f"{_nom(o)}, {'arrivée' if sens == 'arrivee' else 'départ'} : vol {numero} du {_j(d)}" + (f" à {str(r['heure'])[:5]}" if r.get("heure") else "") + ".")
    return Response({"ok": True})


def parcours_de(p):
    return parcours([p]).get(p.pk)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def liste_parcours(request):
    """Boucles en cours de tous les expatriés et des personnes logées à la Guest House, les plus urgentes d'abord."""
    if not _gere(request.user):
        return Response(REFUS, status=403)
    from residences.models import Personnel
    l = list(Personnel.objects.filter(actif=True).filter(Q(est_expatrie=True) | Q(occupations_guesthouse__statut__in=OUVERTS)).distinct().only("id", "nom", "prenom", "societe", "pays_origine"))
    out = sorted(parcours(l).values(), key=lambda x: (not x["a_faire"], str(x["prochaine"] or "9"), x["nom"]))
    return Response({"date": timezone.localdate(), "parcours": out})
