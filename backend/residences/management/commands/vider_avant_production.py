"""Passage en production : efface demandes, plaintes, maintenance et événements passés (voir residences/vider_production.py).

    python manage.py vider_avant_production              # essai à blanc : compte, ne supprime rien
    python manage.py vider_avant_production --confirmer  # exécution (sauvegarde de moins de 3 h exigée)
Même action que Diagnostic → « Passage en production » dans l'appli (admins seulement).
"""
from django.core.management.base import BaseCommand, CommandError

from residences.vider_production import AGE_MAX_SAUVEGARDE_H, LIBELLES, age_derniere_sauvegarde_h, compter, effacer


class Command(BaseCommand):
    help = "Efface plaintes, maintenance et événements passés avant la mise en production (essai à blanc par défaut)."

    def add_arguments(self, parser):
        parser.add_argument("--confirmer", action="store_true", help="Effacer réellement.")
        parser.add_argument("--sans-sauvegarde", action="store_true", help="Ne pas exiger de sauvegarde récente (déconseillé).")

    def handle(self, *args, **o):
        self.stdout.write("À effacer :")
        for k, n in compter().items():
            self.stdout.write(f"  - {LIBELLES[k]} : {n}")
        if not o["confirmer"]:
            self.stdout.write(self.style.WARNING("Essai à blanc : RIEN n'a été effacé. Relancer avec --confirmer."))
            return
        age = age_derniere_sauvegarde_h()
        if not o["sans_sauvegarde"] and (age is None or age > AGE_MAX_SAUVEGARDE_H):
            raise CommandError("Pas de sauvegarde de moins de 3 h : Diagnostic → « Sauvegarder maintenant », attendre la fin, relancer.")
        efface = effacer()
        self.stdout.write(self.style.SUCCESS("Effacé : " + " · ".join(f"{LIBELLES[k]} {n}" for k, n in efface.items())))
