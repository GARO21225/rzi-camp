"""Qui fait quoi dans le warehouse de la Guest House (lot 1b, 23/12/2026). SEULE règle : droits_de(user).

Edgar : « lui-même par défaut [l'Admin Guest House valide], il aura son assistant qui peut demander », réglable dans le
Paramétrage. Sans réglage : Super Admin et Admin Guest House ont toutes les fonctions, les autres aucune. Personne ne
valide SA PROPRE demande, sauf un Super Admin (`valide_la_sienne`)."""
from django.contrib.auth.models import User
from rest_framework import permissions

from accounts.perimetres import comptes_admin_guesthouse, comptes_super_admin, est_admin_guesthouse_seul, est_super_admin

from .models import FonctionWarehouseGH

FONCTIONS = [
    ("consulter", "Consulter", "Voir le stock, le journal et toutes les demandes"),
    ("demander", "Demander", "Demander une sortie, un achat, ou signaler un écart de stock"),
    ("valider", "Valider", "Accepter ou refuser les demandes des autres, annuler un mouvement"),
    ("delivrer", "Préparer et délivrer", "Remettre les articles validés"),
    ("autoriser", "Autoriser un achat", "Donner l'accord avant qu'une commande préparée par une autre personne soit passée"),
    ("approvisionner", "Acheter", "Fournisseurs et commandes, à partir des demandes d'achat validées"),
    ("gerer", "Gérer", "Catalogue, entrées en stock et import des achats"),
]
CODES = {c for c, _, _ in FONCTIONS}
SENSIBLES = {"autoriser"}      # donnée et retirée par le Super Admin seulement. « Valider » : l'Admin GH la délègue (Edgar, 25/12/2026)
CLE_PERSONNES = "gh_personnes_sortie"
CLE_DEMARRAGE = "gh_demarrage_termine"      # vide = démarrage en cours ; sinon la date où le Super Admin l'a terminé
MESSAGE_DEMARRAGE = "Le démarrage du warehouse est terminé : un achat entre en stock par la réception de sa commande. Seul le Super Admin peut le rouvrir."


def demarrage_termine():
    """Date de fin du démarrage, ou "". Une fois terminé (décision du 24/12/2026) : plus d'import d'achats ni de stock initial."""
    from accounts.models import Parametre
    return Parametre.get(CLE_DEMARRAGE, "") or ""


def personnes_sortie():
    """Personnes différentes pour une sortie de stock : 3 (demander, valider, remettre), décision d'Edgar du 23/12/2026. Le Super
    Admin peut descendre à 2 si l'équipe est trop petite : celui qui valide peut alors remettre, jamais le demandeur."""
    from accounts.models import Parametre
    return 2 if Parametre.get_int(CLE_PERSONNES, 3) == 2 else 3


def equipe_suffisante():
    """Ce que l'équipe actuelle ne peut PAS faire, en clair (Super Admins compris : ils ont toutes les fonctions)."""
    comptes = User.objects.filter(is_active=True, pk__in=[*comptes_admin_guesthouse().values_list("pk", flat=True), *comptes_super_admin().values_list("pk", flat=True),
                                                          *FonctionWarehouseGH.objects.values_list("user_id", flat=True)])
    d = {u.pk: droits_de(u) for u in comptes}
    ont = lambda f: {k for k, x in d.items() if f in x}
    d3 = personnes_sortie() == 3
    seuls = {u.pk for u in comptes if valide_la_sienne(u)}
    sortie = any((v != a or a in seuls) and (r in seuls or (r != a and (not d3 or r != v))) for a in ont("demander") for v in ont("valider") for r in ont("delivrer"))
    achat = any(x != y or x in seuls for x in ont("approvisionner") for y in ont("autoriser"))
    return [*([] if sortie else [f"Aucune sortie de stock n'est possible : il faut {personnes_sortie()} personnes différentes pour demander, valider et remettre."]),
            *([] if achat else ["Aucun achat n'est possible : la personne qui autorise doit être différente de celle qui commande."])]


def droits_de(user):
    if not (user and user.is_authenticated and user.is_active):
        return set()
    if est_super_admin(user):
        return set(CODES)
    ligne = FonctionWarehouseGH.objects.filter(user=user).first()
    if ligne:
        return set(ligne.fonctions) & CODES
    return set(CODES) if est_admin_guesthouse_seul(user) else set()


def valide_la_sienne(user):
    """Un Super Admin valide aussi ses propres demandes de stock et d'achat (Edgar, 25/12/2026 : « je suis superadmin donc je dois
    pouvoir valider ») et remet les articles qu'il a demandés ou validés (« ça s'arrête à bon de préparation »). Tout autre compte a
    besoin d'une autre personne. De même il donne l'accord d'achat et passe la commande. Les retours au fournisseur,
    les inventaires et les réformes restent à quelqu'un d'autre."""
    return est_super_admin(user)


def comptes_ayant(fonction, sauf=None, exclus=()):
    """Comptes à prévenir. Les Super Admins seulement si personne d'autre n'a la fonction (l'Admin GH s'en charge)."""
    candidats = User.objects.filter(is_active=True, pk__in=[*comptes_admin_guesthouse().values_list("pk", flat=True),
                                                            *FonctionWarehouseGH.objects.values_list("user_id", flat=True)])
    exclu = {getattr(sauf, "pk", None), *exclus}
    l = [u for u in candidats if u.pk not in exclu and not est_super_admin(u) and fonction in droits_de(u)]
    return l or [u for u in comptes_super_admin() if u.pk not in exclu]


def qui_peut(fonction, exclus=()):
    """Affiché au demandeur : qui peut faire l'étape suivante. `super_admin` : un Super Admin non cité le peut aussi."""
    comptes = comptes_ayant(fonction, exclus=exclus)
    cites = {u.pk for u in comptes}
    return {"par": [u.get_full_name() or u.username for u in comptes][:6],
            "super_admin": any(u.pk not in cites and u.pk not in exclus for u in comptes_super_admin())}


def exiger(*fonctions):
    """Permission DRF : au moins une de ces fonctions."""
    class Droit(permissions.BasePermission):
        message = "Votre compte n'a pas cette fonction dans le warehouse de la Guest House."

        def has_permission(self, request, view):
            return bool(droits_de(request.user) & set(fonctions))
    return Droit
