"""Récupère TOUT DE SUITE les vidéos tutos officielles (Guides), avec la progression.

    docker compose exec backend python manage.py recuperer_tutos

D'ordinaire inutile : le planificateur les télécharge tout seul, un peu chaque minute.
"""
from django.core.management.base import BaseCommand

from accounts.tutos_views import _assets_publies, _manquants, _telecharger_un


class Command(BaseCommand):
    help = "Télécharge maintenant les vidéos tutos officielles manquantes (Release tutos-videos)."

    def handle(self, *args, **o):
        publies = _assets_publies()
        if not publies:
            self.stdout.write(self.style.WARNING("Vidéos publiées introuvables (GitHub injoignable depuis le serveur ?)."))
        manquants = _manquants(publies)
        if not manquants:
            self.stdout.write(self.style.SUCCESS("Toutes les vidéos sont déjà là."))
            return
        for i, nom in enumerate(manquants, 1):
            taille = publies.get(nom, 0)
            self.stdout.write(f"[{i}/{len(manquants)}] {nom} ({round(taille / 1048576)} Mo)… ", ending="")
            self.stdout.flush()
            etat = "en_cours"
            for _ in range(20):                      # reprises automatiques si la connexion coupe
                etat = _telecharger_un(nom, taille)
                if etat != "en_cours":
                    break
            self.stdout.write(self.style.SUCCESS("ok") if etat == "fini" else self.style.ERROR(etat))
