"""Qui fait quoi dans le warehouse de la Guest House (lot 1b, 23/12/2026). SEULE règle : droits_de(user).

Edgar : « lui-même par défaut [l'Admin Guest House valide], il aura son assistant qui peut demander », réglable dans le
Paramétrage. Sans réglage : Super Admin et Admin Guest House ont toutes les fonctions, les autres aucune. Personne ne
valide SA PROPRE demande, quel que soit son rôle (guesthouse/demandes_stock.py)."""
from django.contrib.auth.models import User
from rest_framework import permissions

from accounts.perimetres import comptes_admin_guesthouse, comptes_super_admin, est_admin_guesthouse_seul, est_super_admin

from .models import FonctionWarehouseGH

FONCTIONS = [
    ("consulter", "Consulter", "Voir le stock, le journal et toutes les demandes"),
    ("demander", "Demander", "Demander une sortie, un achat, ou signaler un écart de stock"),
    ("valider", "Valider", "Accepter ou refuser les demandes des autres, annuler un mouvement"),
    ("delivrer", "Préparer et délivrer", "Remettre les articles validés"),
    ("approvisionner", "Acheter", "Fournisseurs et commandes, à partir des demandes d'achat validées"),
    ("gerer", "Gérer", "Catalogue, entrées en stock et import des achats"),
]
CODES = {c for c, _, _ in FONCTIONS}


def droits_de(user):
    if not (user and user.is_authenticated and user.is_active):
        return set()
    if est_super_admin(user):
        return set(CODES)
    ligne = FonctionWarehouseGH.objects.filter(user=user).first()
    if ligne:
        return set(ligne.fonctions) & CODES
    return set(CODES) if est_admin_guesthouse_seul(user) else set()


def comptes_ayant(fonction, sauf=None):
    """Comptes à prévenir. Les Super Admins seulement si personne d'autre n'a la fonction (l'Admin GH s'en charge)."""
    candidats = User.objects.filter(is_active=True, pk__in=[*comptes_admin_guesthouse().values_list("pk", flat=True),
                                                            *FonctionWarehouseGH.objects.values_list("user_id", flat=True)])
    exclu = getattr(sauf, "pk", None)
    l = [u for u in candidats if u.pk != exclu and not est_super_admin(u) and fonction in droits_de(u)]
    return l or [u for u in comptes_super_admin() if u.pk != exclu]


def exiger(*fonctions):
    """Permission DRF : au moins une de ces fonctions."""
    class Droit(permissions.BasePermission):
        message = "Votre compte n'a pas cette fonction dans le warehouse de la Guest House."

        def has_permission(self, request, view):
            return bool(droits_de(request.user) & set(fonctions))
    return Droit
