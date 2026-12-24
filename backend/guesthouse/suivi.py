"""Un voyage change : la chambre, les préparateurs et le résident suivent (étape 2 du plan validé, 23/12/2026).

Avant, l'expatrié modifiait ses dates, l'Admin était prévenu, mais la réservation gardait les anciennes et rien ne le
disait. Règles choisies par Edgar :
* rien ne se déplace tout seul : l'ÉCART est affiché et l'Admin Guest House l'applique d'un geste, si la chambre est libre ;
* un écart est un CHANGEMENT de la demande depuis la dernière décision (`OccupationGH.demande_vue`), pas une simple
  différence : des dates choisies exprès par l'Admin ne sont jamais signalées ;
* le résident et les préparateurs sont prévenus de tout changement du séjour, une fois chacun, jamais son auteur."""
import datetime
import logging

from django.db import transaction
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.perimetres import comptes_admin_guesthouse

from .models import OccupationGH
from .notifications import LIBELLES_CHAMPS, PREFIXE, _fmt
from .views import AccesGuestHouse

logger = logging.getLogger(__name__)
OUVERTS = ("prevue", "en_cours")
LIBELLES = {"date_arrivee": "Arrivée", "date_depart": "Départ", "heure_arrivee": "Heure d'arrivée", "vers": "Repart vers", "provenance": "Arrive de"}


# ── Écart entre la demande et la chambre réservée ──────────────────────────────────────────────

def _voyage_deplace(d):
    """Voyage déjà créé, puis déplacé ou annulé par le Centre de mobilité : à voir, jamais appliqué tout seul."""
    v = d.voyages_generes.order_by("-id").first() if d.pk else None
    if not v:
        return ""
    if v.statut == "annule":
        return "annulé"
    return v.date_depart.isoformat() if v.date_depart != d.date_debut_souhaitee else ""


def souhait(d, voyage=None):
    """Ce que la demande veut pour la chambre, en valeurs simples ; {} = plus de logement demandé."""
    from .views import _heure_arrivee_vol, besoin_hebergement, provenance_transit, vers_apres_transit
    b = besoin_hebergement(d) if d.statut not in ("annulee", "rejetee") else None
    if not b or not b[0]:
        return {}
    arr, dep, transit = b
    x = {"date_arrivee": str(arr), "date_depart": str(dep) if dep else ""}
    if transit:
        x.update(vers=vers_apres_transit(d), provenance=provenance_transit(d))
        h = _heure_arrivee_vol(d, arr) if x["provenance"] == "aeroport" else None
        x["heure_arrivee"] = h.strftime("%H:%M") if h else ""
    x["voyage"] = _voyage_deplace(d) if voyage is None else voyage
    return x


def _vue(o):
    """La demande telle qu'elle était à la dernière décision ; séjours d'avant cette règle : lue dans l'historique."""
    if o.demande_vue is not None:
        return o.demande_vue
    h = o.demande.history.filter(history_date__lte=o.date_creation).order_by("-history_date").first()
    return souhait(h.instance, voyage="") if h else None


def _valeur(o, c):
    v = getattr(o, c)
    return v.strftime("%H:%M") if isinstance(v, datetime.time) else str(v) if v else ""


def ecart(o):
    """None, ou {changements: [{champ, libelle, chambre, demande}], appliquer: {…}, plus_besoin, voyage}."""
    if not o.demande_id or o.statut not in OUVERTS:
        return None
    veut, vu = souhait(o.demande), _vue(o)
    if vu is None or veut == vu:
        return None
    base = {"sejour": o.id, "nom": o.occupant_nom, "lieu": o.piece.code if o.piece_id else o.lieu, "hotel": o.hotel, "demande": o.demande_id, "date": o.date_arrivee}
    if not veut:
        return {**base, "plus_besoin": True, "changements": [], "appliquer": {}, "voyage": ""} if vu and o.statut == "prevue" else None
    champs = ["date_depart", "vers"] if o.statut == "en_cours" else list(LIBELLES)      # arrivé : la date réelle ne bouge plus
    lib = dict(OccupationGH.VERS)
    dit = lambda c, v: lib.get(v, "non précisé") if c in ("vers", "provenance") else _fmt(v)
    l = [{"champ": c, "libelle": LIBELLES[c], "chambre": dit(c, _valeur(o, c)), "demande": dit(c, veut[c])}
         for c in champs if c in veut and veut[c] != vu.get(c, "") and veut[c] != _valeur(o, c)]
    voyage = veut.get("voyage", "") if veut.get("voyage", "") != vu.get("voyage", "") else ""
    if not l and not voyage:
        return None
    return {**base, "plus_besoin": False, "changements": l, "appliquer": {x["champ"]: veut[x["champ"]] or None if x["champ"].startswith(("date", "heure")) else veut[x["champ"]] for x in l},
            "voyage": "Le voyage a été annulé" if voyage == "annulé" else f"Le voyage est maintenant le {_fmt(voyage)}" if voyage else ""}


def ecarts():
    qs = (OccupationGH.tous.filter(statut__in=OUVERTS, demande__isnull=False)
          .select_related("piece", "demande").prefetch_related("demande__voyages_generes").order_by("date_arrivee")[:300])
    return [e for e in map(ecart, qs) if e]


def noter_vue(o):
    """Décision prise (chambre attribuée, dates appliquées ou gardées) : l'écart repart de la demande d'aujourd'hui."""
    if o.demande_id:
        o.demande_vue = souhait(o.demande)
        o.save(update_fields=["demande_vue"])


@api_view(["POST"])
@permission_classes([AccesGuestHouse])
def suivre_demande(request, pk):
    """{action: appliquer | garder | annuler, piece?} : l'Admin Guest House décide quoi faire de l'écart."""
    from .sejours import _verrouiller
    from .serializers import OccupationGHSerializer
    action = request.data.get("action")
    if action not in ("appliquer", "garder", "annuler"):
        return Response({"error": "Choix inconnu."}, status=400)
    if not OccupationGH.tous.filter(pk=pk).exists():
        return Response({"error": "Séjour introuvable."}, status=404)
    with transaction.atomic():
        o = _verrouiller(pk)
        e = ecart(o)
        if not e:
            return Response({"error": "Rien à appliquer : la chambre suit déjà la demande."}, status=409)
        avant = instantane(o)
        if action == "annuler":
            if not e["plus_besoin"]:
                return Response({"error": "La demande a toujours besoin d'un logement."}, status=400)
            o.statut = "annulee"
            o.save(update_fields=["statut"])
        elif action == "appliquer":
            if not e["appliquer"]:
                return Response({"error": "Il n'y a pas de dates à appliquer : modifiez le séjour, ou gardez-le tel quel."}, status=400)
            data = dict(e["appliquer"])
            if request.data.get("piece") and not o.hotel:
                data.update(piece=request.data["piece"], ignorer_conflit_residence=request.data.get("ignorer_conflit_residence"))
            s = OccupationGHSerializer(o, data=data, partial=True)
            if not s.is_valid():
                m = str(next(iter(s.errors.values()))[0])
                return Response({"error": m, "chambre_prise": "déjà attribuée" in m or "devait quitter" in m}, status=400)
            o = s.save()
        if action != "annuler":
            noter_vue(o)
    if action != "garder":
        annoncer(o, avant, request.user)
    return Response({"ok": True, "lieu": o.piece.code if o.piece_id else o.lieu, "date_arrivee": o.date_arrivee, "date_depart": o.date_depart})


# ── Prévenir le résident et les préparateurs ───────────────────────────────────────────────────

def instantane(o):
    """Ce qui compte pour préparer une chambre et pour la personne qui y dort."""
    return {"Chambre": (o.piece.code if o.piece_id else "") if not o.hotel else o.lieu, "Arrivée": o.date_arrivee, "Heure d'arrivée": o.heure_arrivee,
            "Départ": o.date_depart, "Heure de départ": o.heure_depart, "statut": o.statut}


def _a_preparer(o, *dates):
    """Un préparateur n'est dérangé que si la chambre est proche, déjà préparée ou occupée : le reste arrive avec le rappel de 8 h."""
    from .reglages import reglage
    if o.hotel or not o.piece_id:
        return False
    limite = timezone.localdate() + datetime.timedelta(days=reglage("gh_jours_preparation"))
    p = getattr(o, "preparation", None)
    return o.statut == "en_cours" or o.preparee or bool(p and p.statut in ("en_cours", "prete")) or any(d and d <= limite for d in dates)


def _creer(user, titre, message, lien, genre="info"):
    from evenements.models import SimpleNotification
    SimpleNotification.objects.create(user=user, titre=titre[:200], message=message, type_notif=genre, lien=lien)


def _preparateurs(o, sujet, message, auteur, sauf=()):
    from .droits_warehouse import comptes_ayant
    p = getattr(o, "preparation", None)
    lien = f"/warehouse?preparation={p.pk}" if p else "/warehouse?vue=chambres"
    for u in comptes_ayant("delivrer", sauf=auteur):
        if u.pk not in sauf:
            _creer(u, f"{PREFIXE} · Warehouse · Chambre {o.piece.code} : {sujet}", message, lien, "demande")


def annoncer(o, avant, auteur, sauf=()):
    """Après tout changement d'un séjour. `avant` = instantane(), None à la création. Ne lève jamais."""
    try:
        o = OccupationGH.tous.select_related("piece", "personnel__user", "preparation").get(pk=o.pk)
        apres, nom = instantane(o), o.occupant_nom or "Le résident"
        dates = f"du {_fmt(o.date_arrivee)}" + (f" au {_fmt(o.date_depart)}" if o.date_depart else "")
        if avant is None:
            if o.statut != "prevue" or o.date_arrivee < timezone.localdate():
                return      # séjour déjà commencé saisi après coup : rien à annoncer
            sujet_r, texte = "🏨 Votre chambre à la Guest House", f"{o.lieu[:1].upper() + o.lieu[1:]}, {dates}."
            sujet_p, texte_p = "à préparer", f"{nom}, {dates}."
        elif apres["statut"] == "annulee":
            if avant["statut"] == "annulee":
                return
            sujet_r, texte = "🏨 Votre réservation à la Guest House est annulée", f"{o.lieu[:1].upper() + o.lieu[1:]}, {dates}."
            sujet_p, texte_p = "réservation annulée", f"{nom} ne vient plus ({dates})."
        else:
            l = [f"• {k} : {_fmt(avant[k])} → {_fmt(v)}" for k, v in apres.items() if k != "statut" and _fmt(avant[k]) != _fmt(v)]
            if not l:
                return
            sujet_r, texte = "🏨 Votre séjour à la Guest House a changé", "\n".join(l)
            sujet_p, texte_p = "séjour modifié", f"{nom}\n" + "\n".join(l)
            if avant["Chambre"] != apres["Chambre"] and o.preparee:
                texte_p += f"\nLa chambre {avant['Chambre']} avait été préparée : tout est à refaire dans la {apres['Chambre']}."
                OccupationGH.objects.filter(pk=o.pk).update(preparee=False, preparee_le=None, preparee_par=None)
        u = o.personnel.user if o.personnel and o.personnel.user_id else None
        if u and u.is_active and u.pk != getattr(auteur, "pk", None) and u.pk not in sauf:
            _creer(u, sujet_r, texte, "/accueil")
        if _a_preparer(o, o.date_arrivee, avant and avant["Arrivée"]):
            _preparateurs(o, sujet_p, texte_p, auteur, sauf)
    except Exception:
        logger.warning("annoncer : échec ignoré (non bloquant)", exc_info=True)


def demande_modifiee(demande, auteur):
    """La demande vient de changer : texte à ajouter pour l'Admin, et préparateurs prévenus tout de suite si la chambre est proche."""
    try:
        o = (OccupationGH.tous.filter(demande=demande, statut__in=OUVERTS).select_related("piece", "demande", "preparation").order_by("-id").first())
        e = ecart(o) if o else None
        if not e:
            return ""
        quoi = "\n".join(f"• {x['libelle']} : {x['chambre']} → {x['demande']}" for x in e["changements"]) or "Il ne demande plus de logement."
        admins = set(comptes_admin_guesthouse().values_list("pk", flat=True))      # l'Admin a déjà sa propre notification
        nouvelle = e["appliquer"].get("date_arrivee")
        if _a_preparer(o, o.date_arrivee, nouvelle and datetime.date.fromisoformat(nouvelle)):
            _preparateurs(o, "changement demandé", f"{o.occupant_nom} demande :\n{quoi}\nLa réservation n'a pas encore changé : l'Admin Guest House doit confirmer.", auteur, admins)
        return f"\n⚠️ {o.lieu[:1].upper() + o.lieu[1:]} : la réservation garde ses dates actuelles tant que vous ne les appliquez pas."
    except Exception:
        logger.warning("demande_modifiee : échec ignoré (non bloquant)", exc_info=True)
        return ""


# ── Historique complet d'une demande ───────────────────────────────────────────────────────────

SEJOUR = {"date_arrivee": "Arrivée à la Guest House", "date_depart": "Départ de la Guest House", "heure_arrivee": "Heure d'arrivée", "heure_depart": "Heure de départ",
          "piece": "Chambre", "statut": "Séjour", "hotel_nom": "Hôtel", "hotel_chambre": "Chambre d'hôtel", "vers": "Repart vers"}
DEMANDE = {**LIBELLES_CHAMPS, "date_debut_souhaitee": "Date de départ", "date_fin_souhaitee": "Date de retour", "statut": "Demande", "commentaire_admin": "Réponse",
           "message_demandeur": "Message", "residence_attribuee": "Chambre attribuée"}


def _dit(modele, champ, v):
    if champ == "piece":
        from .models import PieceGH
        return PieceGH.objects.filter(pk=v).values_list("code", flat=True).first() or "—" if v else "—"
    if champ in ("transit_guesthouse",) or isinstance(v, bool):
        return "Oui" if str(v).lower() in ("1", "true", "oui") else "Non"
    if champ == "hebergement":
        return {"guesthouse": "Guest House", "camp": "Camp"}.get(v, _fmt(v))
    if champ in ("statut", "vers"):
        return str(dict(modele._meta.get_field(champ).flatchoices).get(v, v) or "—")
    return _fmt(v)


def _plat(h, champs):
    out = {c: getattr(h, "piece_id" if c == "piece" else c) for c in champs if hasattr(h, "piece_id" if c == "piece" else c)}
    don = getattr(h, "donnees", None)
    if isinstance(don, dict):
        out.update({k: v for k, v in don.items() if k in champs and k not in out})
    return out


def _versions(objet, champs, genre, initiale):
    modele, prec, out = type(objet), None, []
    for h in objet.history.select_related("history_user").order_by("history_date", "history_id"):
        plat = _plat(h, champs)
        u = h.history_user
        ligne = {"date": h.history_date, "genre": genre, "par": (u.get_full_name() or u.username) if u else "Automatique"}
        if prec is None:
            out.append({**ligne, "titre": initiale, "valeurs": [{"champ": champs[k], "valeur": _dit(modele, k, plat[k])} for k in champs if plat.get(k) not in (None, "", {})]})
        else:
            l = [{"champ": champs[k], "avant": _dit(modele, k, prec.get(k)), "apres": _dit(modele, k, plat.get(k))} for k in champs if k in plat or k in prec]
            l = [x for x in l if x["avant"] != x["apres"]]
            if l:
                out.append({**ligne, "titre": "", "changements": l})
        prec = plat
    return out


def historique_demande(d, avec_noms):
    """Tout ce qui s'est passé, dans l'ordre : la demande d'origine, chaque changement, le voyage et la chambre."""
    from evenements.models import SimpleNotification
    noms = DEMANDE if d.type_demande == "voyage" else {**DEMANDE, "date_debut_souhaitee": "Date souhaitée", "date_fin_souhaitee": "Date de fin"}
    l = _versions(d, noms, "demande", "Demande d'origine")
    if d.type_demande in ("voyage", "reservation_residence"):
        champs_v = {c: LIBELLES_CHAMPS[c] for c in ("date_depart", "date_retour_prevue", "heure_depart", "point_rdv", "origine", "destination")} | {"statut": "Voyage"}
        for v in d.voyages_generes.all():
            l += _versions(v, champs_v, "voyage", "Voyage créé")
        for o in OccupationGH.tous.filter(demande=d):
            l += _versions(o, SEJOUR, "sejour", "Hôtel réservé" if o.hotel else "Chambre réservée")
    l.sort(key=lambda x: x["date"])
    if avec_noms:
        # Personnes prévenues : notifications rattachées à cette demande (lien enregistré depuis le 23/12/2026)
        propres = [x for x in l if x["genre"] == "demande"]
        for n in SimpleNotification.objects.filter(lien=f"/demandes?demande={d.pk}").select_related("user").order_by("id"):
            x = next((x for x in reversed(propres) if x["date"] <= n.date_envoi), None)
            if x and n.user:
                x.setdefault("prevenus", {})[n.user.get_full_name() or n.user.username] = n.lu
        for x in propres:
            x["prevenus"] = [{"nom": k, "lu": v} for k, v in x.get("prevenus", {}).items()]
    return l
