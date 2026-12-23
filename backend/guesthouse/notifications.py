"""Notifications Guest House (15/12/2026).

Réutilise le mécanisme existant : une ``SimpleNotification`` par compte (cloche, lu / non-lu), qui
déclenche à elle seule le push téléphone + la copie WhatsApp selon la catégorie
(evenements/signals.py). Le titre commence toujours par « 🏨 Guest House » : la cloche et le
téléphone ouvrent la page de `lien`, sinon /guesthouse (evenements/signals.page_notification).

Ciblage :
* les comptes Admin Guest House reçoivent les événements de voyage / hébergement de TOUS les
  expatriés (quel que soit leur rattachement) ;
* l'Admin Camp ne les reçoit jamais (ce ne sont pas des notifications de gestion du camp) ;
* s'il n'existe encore aucun Admin Guest House et que l'événement n'a été annoncé à personne
  d'autre (modification, annulation), les Super Admins sont prévenus : une modification ne doit
  jamais passer inaperçue. Une même personne n'est jamais notifiée deux fois du même événement.
"""
import logging

logger = logging.getLogger(__name__)

PREFIXE = "🏨 Guest House"

LIBELLES_CHAMPS = {
    "date_debut_souhaitee": "Date de départ / d'arrivée",
    "date_fin_souhaitee": "Date de fin",
    "date_depart": "Date de départ",
    "date_retour_prevue": "Date de retour",
    "heure_depart": "Heure de départ",
    "point_rdv": "Lieu d'embarquement",
    "origine": "Origine",
    "destination": "Destination",
    "statut": "Statut",
    "numero_vol": "N° de vol",
    "heure_embarquement": "Heure d'embarquement",
    "lieu_embarquement": "Lieu d'embarquement",
    "fuseau_embarquement": "Fuseau horaire",
    "duree_trajet_min": "Durée du trajet (min)",
    "hebergement": "Hébergement",
    "transit_guesthouse": "Passage par la Guest House",
    "gh_arrivee": "Arrivée à la Guest House",
    "gh_depart": "Départ de la Guest House",
    "message_demandeur": "Message",
    "motif": "Motif",
    "itineraire_modele": "Itinéraire",
}

# Champs d'une demande / d'un voyage qui changent l'organisation logistique.
CHAMPS_LOGISTIQUES = set(LIBELLES_CHAMPS) - {"message_demandeur", "motif"}


def personnel_de(user):
    if not user:
        return None
    try:
        return user.personnel
    except Exception:
        return None


def est_expatrie(personnel):
    return bool(personnel and getattr(personnel, "est_expatrie", False))


def _fmt(v):
    import datetime
    if v in (None, ""):
        return "—"
    if isinstance(v, datetime.date):
        return v.strftime("%d/%m/%Y")
    if isinstance(v, datetime.time):
        return v.strftime("%H:%M")
    s = str(v)
    if len(s) == 10 and s[4] == "-" and s[7] == "-":
        try:
            return datetime.date.fromisoformat(s).strftime("%d/%m/%Y")
        except ValueError:
            pass
    return s[:80]


def changements(avant, apres, champs=None):
    """[(libellé, ancien, nouveau)] pour les champs qui ont changé (dicts « à plat »)."""
    champs = champs or (set(avant) | set(apres))
    out = []
    for c in sorted(champs, key=lambda k: list(LIBELLES_CHAMPS).index(k) if k in LIBELLES_CHAMPS else 99):
        a, b = avant.get(c), apres.get(c)
        if _fmt(a) != _fmt(b):
            out.append((LIBELLES_CHAMPS.get(c, c), _fmt(a), _fmt(b)))
    return out


def texte_changements(liste):
    return "\n".join(f"• {lib} : {a} → {b}" for lib, a, b in liste)


def resume_voyage(nom, date, heure, origine, destination, vol=None, arrivee=None):
    lignes = [f"👤 {nom}", f"📅 {_fmt(date)}" + (f" · embarquement {_fmt(heure)}" if heure else "")]
    if origine or destination:
        lignes.append(f"📍 {origine or '—'} → {destination or '—'}")
    if vol:
        lignes.append(f"✈️ Vol {vol}")
    if arrivee:
        lignes.append(f"🕒 Arrivée estimée : {arrivee}")
    return "\n".join(lignes)


def notifier_guesthouse(sujet, message, *, deja_prevenus=(), repli_super_admin=True, lien=""):
    """Crée la notification pour chaque Admin Guest House (repli : Super Admins). Ne lève jamais.
    Renvoie le nombre de notifications créées."""
    try:
        from accounts.perimetres import comptes_admin_guesthouse, comptes_super_admin
        from evenements.models import SimpleNotification
        exclus = {getattr(u, "pk", u) for u in deja_prevenus}
        cibles = [u for u in comptes_admin_guesthouse() if u.pk not in exclus]
        if not cibles and repli_super_admin and not list(comptes_admin_guesthouse()):
            cibles = [u for u in comptes_super_admin() if u.pk not in exclus]
        vus = set()
        n = 0
        for u in cibles:
            if u.pk in vus:
                continue
            vus.add(u.pk)
            SimpleNotification.objects.create(user=u, titre=f"{PREFIXE} · {sujet}"[:200], message=message,
                                              type_notif="demande", lien=lien)
            n += 1
        return n
    except Exception:
        logger.warning("notifier_guesthouse : échec ignoré (non bloquant)", exc_info=True)
        return 0


# ── Événements « demande » (voyage / hébergement) ──────────────────────────────────────────────

def _infos_demande(demande):
    from .horaires import arrivee_depuis_donnees
    d = demande.donnees if isinstance(demande.donnees, dict) else {}
    arr = arrivee_depuis_donnees(d, demande.date_debut_souhaitee)
    arr_txt = None
    if arr:
        import datetime
        t = datetime.datetime.fromisoformat(arr["locale_camp"])
        arr_txt = t.strftime("%d/%m/%Y %H:%M") + " (heure du camp)"
    nom = demande.demandeur.get_full_name() or demande.demandeur.username
    return nom, d, arr_txt


def demande_concernee(demande):
    return demande.type_demande in ("voyage", "reservation_residence") and \
        est_expatrie(personnel_de(demande.demandeur))


def voyages_proches(demande, jours=7):
    """Un expatrié qui redemande un voyage à quelques jours d'un voyage DÉJÀ prévu change souvent
    son programme sans le dire : on le signale au gestionnaire au lieu de le laisser passer."""
    if demande.type_demande != "voyage" or not demande.date_debut_souhaitee:
        return ""
    import datetime
    from voyages.models import Voyage
    p = personnel_de(demande.demandeur)
    if not p:
        return ""
    dd = demande.date_debut_souhaitee
    qs = (Voyage.objects.filter(personnel=p, statut="planifie",
                                date_depart__gte=dd - datetime.timedelta(days=jours),
                                date_depart__lte=dd + datetime.timedelta(days=jours))
          .order_by("date_depart")[:3])
    return "\n".join(f"• {_fmt(v.date_depart)} : {v.origine or '—'} → {v.destination or '—'}" for v in qs)


def notifier_demande_creee(demande):
    if not demande_concernee(demande):
        return 0
    nom, d, arr = _infos_demande(demande)
    if demande.type_demande == "voyage":
        sujet = f"nouvelle demande de voyage — {nom}"
        msg = resume_voyage(nom, demande.date_debut_souhaitee, d.get("heure_embarquement"),
                            d.get("lieu_embarquement") or d.get("origine"), d.get("destination"),
                            d.get("numero_vol"), arr)
        from .views import transit_guesthouse
        t = transit_guesthouse(demande)
        if t:
            sujet = f"transit Guest House — {nom}"
            msg += f"\n🏨 Passe par la Guest House du {_fmt(t[0])} au {_fmt(t[1])} : chambre à prévoir"
    else:
        sujet = f"nouvelle demande d'hébergement — {nom}"
        msg = (f"👤 {nom}\n🏠 {('Guest House' if d.get('hebergement') == 'guesthouse' else 'Camp')}"
               f"\n📅 du {_fmt(demande.date_debut_souhaitee)} au {_fmt(demande.date_fin_souhaitee)}")
    if demande.message_demandeur:
        msg += f"\n💬 {demande.message_demandeur[:150]}"
    alerte = voyages_proches(demande)
    if alerte:
        sujet = f"⚠️ {sujet} (changement de programme ?)"
        msg += "\n⚠️ Déjà prévu à des dates proches :\n" + alerte
    # Les Super Admins reçoivent déjà « 📋 Nouvelle demande » (Demande.notifier_admin) : pas de doublon.
    return notifier_guesthouse(sujet, msg, repli_super_admin=False, lien=f"/demandes?demande={demande.pk}")


def notifier_demande_modifiee(demande, liste_changements, deja_prevenus=(), suite=""):
    if not demande_concernee(demande) or not liste_changements:
        return 0
    nom, d, arr = _infos_demande(demande)
    quoi = "voyage" if demande.type_demande == "voyage" else "hébergement"
    msg = f"👤 {nom} a modifié sa demande de {quoi} :\n{texte_changements(liste_changements)}"
    if arr:
        msg += f"\n🕒 Nouvelle arrivée estimée : {arr}"
    msg += suite
    return notifier_guesthouse(f"⚠️ demande de {quoi} modifiée — {nom}", msg, deja_prevenus=deja_prevenus,
                               lien=f"/demandes?demande={demande.pk}")


def notifier_demande_annulee(demande, deja_prevenus=()):
    if not demande_concernee(demande):
        return 0
    nom, d, _ = _infos_demande(demande)
    quoi = "voyage" if demande.type_demande == "voyage" else "hébergement"
    msg = f"👤 {nom} a annulé sa demande de {quoi} du {_fmt(demande.date_debut_souhaitee)}."
    return notifier_guesthouse(f"❌ demande de {quoi} annulée — {nom}", msg, deja_prevenus=deja_prevenus,
                               lien=f"/demandes?demande={demande.pk}")


def notifier_reponse_proposition(demande, oui, deja_prevenus=()):
    if not demande_concernee(demande):
        return 0
    nom, _, _ = _infos_demande(demande)
    return notifier_guesthouse(f"{'✅ proposition acceptée' if oui else '❌ proposition refusée'} — {nom}",
                               f"👤 {nom} a {'accepté' if oui else 'refusé'} la proposition." + (" La demande reste à valider." if oui else ""),
                               deja_prevenus=deja_prevenus, lien=f"/demandes?demande={demande.pk}")


# ── Événements « voyage » (modifiés par l'administration du camp) ──────────────────────────────

CHAMPS_VOYAGE = ("date_depart", "date_retour_prevue", "heure_depart", "point_rdv", "origine", "destination", "statut")


def instantane_voyage(voyage):
    return {c: getattr(voyage, c, None) for c in CHAMPS_VOYAGE}


def notifier_voyage_modifie(voyage, avant, par=None):
    if not est_expatrie(voyage.personnel):
        return 0
    liste = changements(avant, instantane_voyage(voyage), CHAMPS_VOYAGE)
    if not liste:
        return 0
    nom = f"{voyage.personnel.prenom} {voyage.personnel.nom}".strip()
    annule = voyage.statut == "annule" and avant.get("statut") != "annule"
    sujet = f"{'❌ voyage annulé' if annule else '⚠️ voyage modifié'} — {nom}"
    msg = resume_voyage(nom, voyage.date_depart, voyage.heure_depart, voyage.origine, voyage.destination)
    msg += "\n" + texte_changements(liste)
    return notifier_guesthouse(sujet, msg, deja_prevenus=[par] if par else (), lien="/rotations")
