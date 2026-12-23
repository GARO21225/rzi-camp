"""Point de contrôle ultra-léger interrogé toutes les 3 s par le navigateur (appli affichée).

Renvoie de simples « signatures » (comptes + dates max) : le frontend ne recharge une page
que lorsque la signature de son domaine change.

À 500 applis ouvertes, c'est ~170 appels par seconde, dont presque aucun n'apporte du neuf. Donc
(23/12/2026) : chaque domaine a un REPÈRE en cache, changé par TOUTE écriture dans ses tables (voir
surveiller_ecritures : ORM, update(), SQL brut, tâches planifiées). Tant que les repères n'ont pas bougé,
la réponse déjà calculée est rendue par PoulsRapide (asgi.py), sans fil Django ni requête SQL ; sinon
seuls les domaines touchés sont recalculés. Filet : tout est recalculé au bout de TTL_S.
"""
import json
import re
import uuid

from django.core.cache import cache
from django.db.models import Count, Max, Q
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
import logging
logger = logging.getLogger(__name__)

TTL_S = 30          # écriture faite hors de l'appli (psql) ou droits modifiés : pris en compte sous 30 s
PARTAGES = ("alertes", "resto")      # identiques pour tout le monde
DOMAINES = ("notifs", "alertes", "demandes", "incidents", "plaintes", "resto")
TABLES = {
    "evenements_simplenotification": ("notifs",), "evenements_notification": ("notifs",),
    "evenements_alertecampus": ("alertes",), "evenements_evenement": ("alertes",),
    "residences_demande": ("demandes",), "residences_plainte": ("plaintes",),
    "maintenance_incident": ("incidents",), "maintenance_commentaireincident": ("incidents",),
    "restauration_repaslog": ("resto",), "restauration_menujour": ("resto",), "restauration_avisrestauration": ("resto",),
}
_ECRITURE = re.compile(r'\s*(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"?(\w+)', re.I)


def _cle_repere(domaine):
    return f"pouls:repere:{domaine}"


def _reperes(domaines=DOMAINES):
    """{domaine: repère}. Un repère absent (Redis redémarré ou plein) est recréé."""
    vus = cache.get_many([_cle_repere(d) for d in domaines])
    out = {}
    for d in domaines:
        c = _cle_repere(d)
        out[d] = vus.get(c) or cache.get_or_set(c, lambda: uuid.uuid4().hex, None)
    return out


def _toucher(domaines):
    try:
        cache.set_many({_cle_repere(d): uuid.uuid4().hex for d in domaines}, None)
    except Exception:
        logger.warning("_toucher : échec ignoré (non bloquant)", exc_info=True)


def surveiller_ecritures(sender, connection, **kwargs):
    """Branché sur connection_created (accounts/apps.py) : voit passer toutes les écritures SQL."""
    def noter(execute, sql, params, many, context):
        resultat = execute(sql, params, many, context)
        m = _ECRITURE.match(sql) if isinstance(sql, str) else None
        domaines = TABLES.get(m.group(2).lower()) if m else None
        # rowcount 0 : rien n'a changé (la liste des événements fait un UPDATE de clôture à chaque lecture)
        # (INSERT : toujours compté ; SQLite annonce 0 tant que le résultat n'est pas lu)
        if domaines and (m.group(1)[0] in "Ii" or getattr(context["cursor"], "rowcount", -1) != 0):
            # APRÈS validation : un autre processus relirait sinon l'ancienne valeur sous le nouveau repère
            connection.on_commit(lambda: _toucher(domaines))
        return resultat
    if not any(getattr(w, "_pouls", False) for w in connection.execute_wrappers):
        noter._pouls = True
        connection.execute_wrappers.append(noter)


def _sig(d):
    return "|".join(str(v) for v in d.values())


def _repartition(qs, champ="statut"):
    """Signature des statuts (une annulation, un retrait d'assignation... ne
    changent aucune date mais doivent quand même rafraîchir les écrans)."""
    return ",".join(f"{k}:{n}" for k, n in sorted(qs.values_list(champ).annotate(n=Count("id")).order_by()))


def _notifs(u):
    from evenements.models import SimpleNotification
    n = SimpleNotification.objects.filter(user=u)
    a = n.aggregate(non_lues=Count("id", filter=Q(lu=False)), dernier=Max("id"))
    ev, dernier_ev = 0, 0
    try:
        if hasattr(u, "personnel"):
            from evenements.centre import evenements_seuls      # un événement ne compte qu'une fois
            e = evenements_seuls(u).aggregate(
                non_lues=Count("id", filter=Q(lu=False)), dernier=Max("id"))
            ev, dernier_ev = e["non_lues"] or 0, e["dernier"] or 0
    except Exception:
        logger.warning("_notifs : échec ignoré (non bloquant)", exc_info=True)
    # dernier_ev : une invitation / notification d'ÉVÉNEMENT doit aussi faire sonner la cloche
    return {"non_lues": (a["non_lues"] or 0) + ev, "dernier": a["dernier"] or 0, "dernier_ev": dernier_ev}


def _calculer(u, domaines=DOMAINES, reperes=None):
    """Signatures demandées. `reperes` (lus AVANT le calcul) : les parties communes sont partagées en cache
    sous leur repère ; sans repères, tout est relu en base."""
    from residences.models import Plainte
    profil = getattr(getattr(u, "profile", None), "role", "")
    admin = bool(u.is_staff or u.is_superuser or profil == "admin")

    def commun(d, calcul):
        if reperes is None:
            return calcul()
        return _partage(d if d in PARTAGES else f"{d}_admin", reperes[d], calcul)

    if admin:
        plaintes = lambda: commun("plaintes", lambda: _plaintes(Plainte.objects.all()))
    else:
        mes = Q(utilisateur=u) | Q(affecte_a=u) if profil == "technicien" else Q(utilisateur=u)
        plaintes = lambda: _plaintes(Plainte.objects.filter(mes))
    calculs = {
        "notifs": lambda: _notifs(u),
        # Alertes campus + événements d'urgence : visibles de TOUT utilisateur connecté (même sans fiche
        # personnel, ex. compte admin) pour déclencher bannière + sirène en temps réel.
        "alertes": lambda: commun("alertes", _alertes),
        "demandes": lambda: commun("demandes", lambda: _demandes(None)) if admin else _demandes(u),
        "incidents": lambda: commun("incidents", lambda: _incidents(None)) if admin else _incidents(u),
        "plaintes": plaintes,
        "resto": lambda: commun("resto", _resto),
    }
    return {d: calculs[d]() for d in domaines}


def _partage(nom, repere, calcul):
    """Partie IDENTIQUE pour tous (ou pour tous les admins) : calculée une fois par changement."""
    cle = f"pouls:commun:{nom}"
    garde = cache.get(cle)
    if garde and garde[0] == repere:
        return garde[1]
    d = calcul()
    cache.set(cle, (repere, d), TTL_S)
    return d


def _alertes():
    # Alertes campus + événements d'urgence : visibles de TOUT utilisateur connecté (même sans fiche
    # personnel, ex. compte admin) pour déclencher bannière + sirène en temps réel.
    from evenements.models import AlerteCampus, Evenement
    al = AlerteCampus.objects.filter(active=True).aggregate(n=Count("id"), dernier=Max("id"))
    ev = Evenement.objects.filter(type_event__in=["alerte", "securite"], statut__in=["planifie", "en_cours"]).aggregate(n=Count("id"), dernier=Max("id"))
    return {"sig": _sig({**al, "e": ev["n"], "ed": ev["dernier"]})}


def _demandes(u):
    from residences.models import Demande
    dq = Demande.objects.all() if u is None else Demande.objects.filter(demandeur=u)
    a = dq.aggregate(n=Count("id"), att=Count("id", filter=Q(statut="en_attente")), prop=Count("id", filter=Q(statut="proposition")),
                     dernier=Max("id"), t=Max("date_traitement"), r=Max("date_reponse"))
    return {"sig": _sig(a)}


def _incidents(u):
    from maintenance.models import Incident
    from maintenance.models import CommentaireIncident
    # Tout non-admin voit ses dossiers déclarés ET ceux qui lui sont assignés
    # (un admin peut assigner à un rôle autre que « technicien »).
    iq = Incident.objects.all() if u is None else Incident.objects.filter(Q(assigne_a=u) | Q(auteur=u))
    a = iq.aggregate(n=Count("id"), nouv=Count("id", filter=Q(statut="declare")), dernier=Max("id"), asg=Max("date_assignation"),
                     deb=Max("date_debut"), res=Max("date_resolution"), clo=Max("date_cloture"))
    # Messages, photos avant/après, escalades : nouveaux commentaires
    a["cmt"] = CommentaireIncident.objects.filter(incident__in=iq).aggregate(m=Max("id"))["m"]
    a["st"] = _repartition(iq)
    return {"sig": _sig(a)}


def _plaintes(pq):
    a = pq.aggregate(n=Count("id"), nouv=Count("id", filter=Q(statut="nouvelle")), dernier=Max("id"), aff=Max("date_affectation"),
                     pec=Max("date_prise_en_charge"), res=Max("date_resolution"), clo=Max("date_cloture"), qua=Max("date_qualification"),
                     conf=Max("date_confirmation"))
    a["st"] = _repartition(pq)
    return {"sig": _sig(a)}


def _resto():
    # Restauration : repas scannés, menu, avis (tableau de bord et écran de scan)
    from restauration.models import RepasLog, MenuJour, AvisRestauration
    return {"sig": _sig({
        "repas": RepasLog.objects.aggregate(m=Max("id"))["m"], "nrepas": RepasLog.objects.count(),
        "menu": MenuJour.objects.aggregate(m=Max("id"))["m"], "nmenu": MenuJour.objects.count(),
        "avis": AvisRestauration.objects.aggregate(m=Max("id"))["m"],
    })}


def _cle_utilisateur(uid):
    return f"pouls:u:{uid}"


def reponse_en_cache(uid, emis_le):
    """Corps JSON déjà calculé et toujours valable pour ce compte, ou None (→ vue Django)."""
    from accounts.jetons import _CLE as CLE_SESSIONS
    cu, cs = _cle_utilisateur(uid), CLE_SESSIONS.format(uid)
    vus = cache.get_many([cu, cs, *(_cle_repere(d) for d in DOMAINES)])
    garde, limite = vus.get(cu), vus.get(cs)
    if not garde or limite is None or (limite and int(emis_le or 0) < limite):
        return None         # inconnu, ou session peut-être révoquée : la vue tranche
    if any(vus.get(_cle_repere(d)) is None or garde["reperes"][d] != vus[_cle_repere(d)] for d in DOMAINES):
        return None
    return garde["json"]


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def pulse(request):
    import time
    cle = _cle_utilisateur(request.user.id)
    reperes = _reperes()      # AVANT le calcul : une écriture pendant le calcul sera vue au prochain appel
    garde = cache.get(cle)
    d = json.loads(garde["json"]) if garde else {}
    a_faire = [x for x in DOMAINES if x not in d or garde["reperes"][x] != reperes[x]]
    d.update(_calculer(request.user, a_faire, reperes))
    # L'échéance ne recule pas quand un seul domaine bouge : tout est bien relu au bout de TTL_S.
    fin = garde["fin"] if garde else time.time() + TTL_S
    cache.set(cle, {"reperes": reperes, "json": json.dumps(d), "fin": fin}, max(1, int(fin - time.time())))
    return Response(d)


class PoulsRapide:
    """ASGI : répond à GET /api/pulse/ depuis le cache quand rien n'a changé ; tout le reste (et le
    moindre doute : jeton invalide, cache en panne…) passe à Django, qui garde le contrôle des accès."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        corps = None
        if scope["type"] == "http" and scope["path"] == "/api/pulse/" and scope["method"] == "GET":
            corps = self._corps(scope)
        if corps is None:
            return await self.app(scope, receive, send)
        await send({"type": "http.response.start", "status": 200, "headers": [
            (b"content-type", b"application/json"), (b"content-length", str(len(corps)).encode()), (b"vary", b"Accept, origin")]})
        await send({"type": "http.response.body", "body": corps})

    @staticmethod
    def _corps(scope):
        from rest_framework_simplejwt.tokens import AccessToken
        from rest_framework_simplejwt.exceptions import TokenError
        entete = dict(scope["headers"]).get(b"authorization", b"").split()
        if len(entete) != 2 or entete[0] != b"Bearer":
            return None
        try:
            jeton = AccessToken(entete[1].decode("latin-1"))
            corps = reponse_en_cache(jeton["user_id"], jeton.get("iat"))
            return corps.encode() if corps else None
        except (TokenError, KeyError, UnicodeError):
            return None
        except Exception:
            logger.warning("PoulsRapide : échec ignoré (non bloquant)", exc_info=True)
            return None
