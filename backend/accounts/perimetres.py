"""Périmètres d'administration (extension Guest House, 15/12/2026).

Audit préalable : dans tout le serveur, le droit « admin » repose en pratique sur ``User.is_staff``
(± ``is_superuser`` / ``Profile.role == "admin"``), ~250 contrôles. Plutôt que de les réécrire :

* **Super Admin** = les administrateurs actuels (is_superuser, rôle « admin », ou is_staff sans rôle
  de périmètre). Rien ne change pour eux : visibilité globale.
* **Admin Camp** = rôle ``admin_camp`` : ``is_staff`` posé à l'attribution (comme « admin »), donc
  administrateur de tout le périmètre RZI-CAMP existant ; mais pas de Guest House, et ne peut pas
  attribuer les rôles d'administration (réservé au Super Admin).
* **Admin Guest House** = rôle ``admin_guesthouse`` : PAS ``is_staff`` (aucun droit sur le camp) ;
  accès au module Guest House et aux voyages / hébergements de TOUS les expatriés.
"""
from django.contrib.auth.models import User
from django.db.models import Q

ROLE_SUPER_ADMIN = "admin"
ROLE_ADMIN_CAMP = "admin_camp"
ROLE_ADMIN_GUESTHOUSE = "admin_guesthouse"
# Rôles qui donnent is_staff (administration du camp).
ROLES_STAFF = (ROLE_SUPER_ADMIN, ROLE_ADMIN_CAMP)
# Rôles qu'un Super Admin seul peut attribuer.
ROLES_ADMINISTRATION = (ROLE_SUPER_ADMIN, ROLE_ADMIN_CAMP, ROLE_ADMIN_GUESTHOUSE)


def role_de(user):
    return getattr(getattr(user, "profile", None), "role", "") or ""


def est_admin(user):
    """Administrateur du camp (Super Admin OU Admin Camp) — même règle que l'existant."""
    if not user or not user.is_authenticated:
        return False
    return bool(user.is_staff or user.is_superuser or role_de(user) == ROLE_SUPER_ADMIN)


def est_super_admin(user):
    if not est_admin(user):
        return False
    return bool(user.is_superuser or role_de(user) != ROLE_ADMIN_CAMP)


def est_admin_guesthouse(user):
    """Accès au module Guest House : Super Admin ou Admin Guest House (jamais l'Admin Camp seul)."""
    if not user or not user.is_authenticated or not user.is_active:
        return False
    return est_super_admin(user) or role_de(user) == ROLE_ADMIN_GUESTHOUSE


def est_admin_guesthouse_seul(user):
    """Rôle Admin Guest House (et pas administrateur du camp) : ses écrans sont limités au périmètre GH."""
    return bool(user and user.is_authenticated and user.is_active and not est_admin(user)
                and role_de(user) == ROLE_ADMIN_GUESTHOUSE)


# ── Espace de travail du Super Admin (23/12/2026, Edgar : « je n'arrive pas à faire la différence entre le camp
# et la guest ») : l'appli envoie X-Espace: camp | guesthouse (interrupteur en haut de l'écran). Ses LISTES et
# compteurs sont alors ceux de l'Admin Camp ou de l'Admin Guest House. Simple tri : ses DROITS ne changent pas,
# et une fiche ouverte directement (lien, notification) reste accessible. Sans en-tête : tout, comme avant.
ESPACES = ("camp", "guesthouse")


def poser_espace(request, user):
    """Appelé à l'authentification (accounts/jetons.py). Ignoré pour tout autre compte qu'un Super Admin."""
    espace = request.META.get("HTTP_X_ESPACE", "")
    if espace in ESPACES and est_super_admin(user):
        user.espace = espace


def espace_de(user):
    return getattr(user, "espace", None)


def liste_guesthouse(user):
    """La liste demandée se limite au périmètre Guest House (Admin GH, ou Super Admin dans cet espace)."""
    return est_admin_guesthouse_seul(user) or espace_de(user) == "guesthouse"


def q_evenements(user):
    """Événements de l'espace affiché (25/12/2026 : l'espace Guest House comptait les 7 événements du camp). Un Admin GH garde
    en plus ceux où il est invité ou désigné pour scanner ; hors espace (agents), rien n'est filtré."""
    from evenements.models import Evenement, Notification
    if est_admin_guesthouse_seul(user):
        return (Q(guesthouse=True) | Q(pk__in=Evenement.scanneurs.through.objects.filter(user=user).values("evenement"))
                | Q(pk__in=Notification.objects.filter(personnel__user=user).values("evenement")))
    espace = espace_de(user)
    return Q(guesthouse=espace == "guesthouse") if espace else Q()


def q_demandes_guesthouse():
    """Voyages des expatriés + leurs demandes d'hébergement à la Guest House."""
    return Q(demandeur__personnel__est_expatrie=True) & (
        Q(type_demande="voyage") | Q(type_demande="reservation_residence", donnees__hebergement="guesthouse"))


def q_personnel_guesthouse(champ=""):
    """Filtre « personne du périmètre Guest House » sur un champ qui pointe vers Personnel : expatrié, ou logé
    (ou attendu) à la Guest House."""
    from guesthouse.models import OccupationGH
    loges = OccupationGH.objects.filter(statut__in=("prevue", "en_cours")).values("personnel_id")
    if not champ:   # filtre directement sur Personnel
        return Q(est_expatrie=True) | Q(pk__in=loges)
    return Q(**{f"{champ}__est_expatrie": True}) | Q(**{f"{champ}__in": loges})


def q_plaintes_guesthouse():
    """Plaintes de la Guest House = celles qui concernent une de ses CHAMBRES. Avant le 24/12/2026, celle d'un expatrié sur sa chambre
    du camp y était comptée aussi (Edgar : « je vois 1, or il n'y a jamais eu de plainte »)."""
    return ~Q(chambre_gh="")


def comptes_admin_guesthouse():
    """Comptes actifs ayant le rôle Admin Guest House (destinataires des notifications Guest House)."""
    return User.objects.filter(is_active=True, profile__role=ROLE_ADMIN_GUESTHOUSE).distinct()


def comptes_super_admin():
    return (User.objects.filter(is_active=True)
            .filter(Q(is_staff=True) | Q(is_superuser=True) | Q(profile__role=ROLE_SUPER_ADMIN))
            .exclude(Q(profile__role=ROLE_ADMIN_CAMP) & Q(is_superuser=False)).distinct())


def est_admin_parametrage(user):
    """Peut MODIFIER les réglages du Paramétrage (valables pour toute l'application) : Super Admin et Admin Camp
    (16/12/2026, Edgar : « oui il peut modifier »). L'Admin Guest House les voit en lecture ; il gère seulement
    le catalogue de son entrepôt (bar)."""
    if not user or not user.is_authenticated or not user.is_active:
        return False
    return est_admin(user)


from rest_framework.permissions import BasePermission  # noqa: E402


def peut_modifier_referentiels(user):
    """Peut modifier les référentiels du Paramétrage qu'il VOIT : Super Admin, Admin Camp ET Admin Guest House
    (16/12/2026, Edgar : « je t'ai dit que les admin guest house peuvent modifier ») — départements & sociétés,
    groupes de diffusion, motifs de déplacement. Les réglages généraux, secrets et rôles restent à
    est_admin_parametrage / Super Admin."""
    return est_admin_parametrage(user) or est_admin_guesthouse(user)


# Paramètres (table Parametre) que l'Admin Guest House peut enregistrer : ceux de SES onglets seulement.
CLES_PARAMETRES_ADMIN_GH = {"mobilite_motifs"}


class EstAdminParametrage(BasePermission):
    message = "Réservé aux administrateurs."

    def has_permission(self, request, view):
        return est_admin_parametrage(request.user)


# ── Maintenance par périmètre (16/12/2026, demande d'Edgar : « il ne doit voir que celle de son camp ») ──
# Un incident Guest House = Incident.guesthouse (25/12/2026), jamais déduit du code seul : « A1 » existe aussi au camp.
# Admin Guest House : SEULEMENT ces incidents (+ ceux qu'il a déclarés / qui lui sont assignés) ; Admin Camp : tout SAUF
# ceux-là ; Super Admin : tout.

def lieu_guesthouse(residence, user=None):
    """Ce lieu, déclaré par cette personne, est-il à la Guest House ? Code propre à l'un des deux sites : sans ambiguïté. Code porté
    par les DEUX : l'espace où elle se trouve, son rôle, ou la chambre où elle dort ; sinon le camp."""
    from guesthouse.models import AppartementGH, PieceGH
    from residences.models import Batiment
    r = (residence or "").strip()
    if not r or not (AppartementGH.objects.filter(code=r).exists() or PieceGH.objects.filter(code=r).exists()):
        return False
    if not Batiment.objects.filter(residence=r).exists():
        return True
    if not user:
        return False
    if liste_guesthouse(user):
        return True
    from guesthouse.logement import lieu_actuel
    _, sejour = lieu_actuel(getattr(user, "personnel", None))
    return bool(sejour and sejour.piece_id and r in (sejour.piece.code, sejour.appartement.code))


def perimetre_maintenance(user, fiche=False):
    """'tout' (Super Admin), 'camp' (Admin Camp, sans la Guest House), 'guesthouse' (Admin GH) ou None
    (autre compte : seulement ses propres incidents, règle existante)."""
    if espace_de(user) and not fiche:      # listes et compteurs du Super Admin dans un espace
        return espace_de(user)
    if est_admin(user):
        return "camp" if (role_de(user) == ROLE_ADMIN_CAMP and not user.is_superuser) else "tout"
    if user and user.is_authenticated and role_de(user) == ROLE_ADMIN_GUESTHOUSE:
        return "guesthouse"
    return None


def ses_incidents_aussi(user):
    """L'Admin GH garde à l'écran ce qu'il a déclaré ailleurs ; le Super Admin dans l'espace Guest House, non."""
    return espace_de(user) != "guesthouse"


def administre_incident(user, est_gh):
    """Peut agir en administrateur sur un incident (assigner, modifier, annuler…) ; est_gh = Incident.guesthouse."""
    p = perimetre_maintenance(user, fiche=True)
    if p == "tout":
        return True
    if p == "camp":
        return not est_gh
    if p == "guesthouse":
        return bool(est_gh)
    return False
