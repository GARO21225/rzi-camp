"""Destinataires communs des notifications (04/12/2026).

Chaque module calculait « les admins » à sa façon : 5 premiers comptes is_staff seulement (demande de
voyage : les autres admins et ceux définis par leur rôle ne recevaient rien), oubli des super-admins
ou des rôles « admin », comptes désactivés inclus… Une seule règle, la même que la catégorie « admin »
des événements (evenements/categories.py)."""
from django.contrib.auth.models import User
from django.db.models import Q


def comptes_admin():
    return (User.objects.filter(is_active=True)
            .filter(Q(is_staff=True) | Q(is_superuser=True) | Q(profile__role="admin")).distinct())
