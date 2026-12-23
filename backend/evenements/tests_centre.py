"""Centre de notifications (étape 3, 23/12/2026)."""
import datetime
from unittest import mock

from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from residences.models import Personnel

from .models import Evenement, Notification, SimpleNotification


class CentreTests(TestCase):
    U = "/api/notifications/"

    def setUp(self):
        self.u = User.objects.create_user("awa", password="x")
        self.p = Personnel.objects.create(nom="Koné", prenom="Awa", societe="R", numero="C1", user=self.u)
        SimpleNotification.objects.filter(user=self.u).delete()
        self.c = APIClient()
        self.c.force_authenticate(self.u)

    def n(self, titre, **k):
        return SimpleNotification.objects.create(user=k.pop("user", self.u), titre=titre, **k)

    def centre(self, **p):
        r = self.c.get(self.U + "centre/", p)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def evenement(self, titre="Fête du départ"):
        e = Evenement.objects.create(titre=titre, date_debut=timezone.now() + datetime.timedelta(days=2))
        with mock.patch.object(Evenement, "groupe_diffusion", None), mock.patch("residences.models.Personnel.objects.filter") as f:
            f.return_value.distinct.return_value = [self.p]
            e.notifier_residents()
        return e

    def test_categorie_rangee_a_la_creation(self):
        for titre, cat in (("🏨 Guest House · Warehouse · Demande à valider : DS-000003", "warehouse"), ("🏨 Guest House · Départs à venir", "guesthouse"),
                           ("🔧 Tâche assignée — incident #3", "maintenance"), ("📋 Nouvelle demande: Voyage", "voyages"), ("🆘 SOS", "sos"),
                           ("🏠 Départ résidence dépassé — décision requise", "residences"), ("🏨 Votre séjour à la Guest House a changé", "guesthouse"),
                           ("💾 Sauvegardes du serveur : action requise", "serveur"), ("👋 Bienvenue", "autres")):
            self.assertEqual(self.n(titre).categorie, cat, titre)

    def test_un_evenement_ne_compte_qu_une_fois(self):
        self.evenement()
        self.assertEqual((Notification.objects.count(), SimpleNotification.objects.count()), (1, 1))
        d = self.c.get(self.U + "compteur/").json()
        self.assertEqual((d["non_lues"], len(d["notifications"])), (1, 1))
        l = self.centre()
        self.assertEqual((l["non_lues"], len(l["notifications"]), l["notifications"][0]["lien"]), (1, 1, "/evenements"))   # pas « départ » → /rotations
        # Lire la ligne compte aussi comme « lu » dans le rapport de l'événement
        self.c.post(self.U + "lire/", {"id": l["notifications"][0]["id"]}, format="json")
        self.assertTrue(Notification.objects.get().lu)
        self.assertEqual(self.c.get(self.U + "compteur/").json()["non_lues"], 0)

    def test_evenement_sans_jumelle_reste_visible(self):
        Notification.objects.create(evenement=Evenement.objects.create(titre="Ancien", date_debut=timezone.now()), personnel=self.p)
        x, = self.centre(categorie="evenements")["notifications"]
        self.assertEqual((x["titre"], x["lu"]), ("Ancien", False))
        self.c.post(self.U + "lire/", {"id": x["id"]}, format="json")
        self.assertEqual(self.centre(etat="non_lues")["notifications"], [])

    def test_filtres_recherche_et_droits(self):
        self.n("🔧 Tâche assignée — incident #3", type_notif="alerte", message="Clim A1-2")
        self.n("📋 Nouvelle demande: Voyage", lu=True)
        self.n("🆘 secret", user=User.objects.create_user("autre", password="x"))
        titres = lambda **p: [x["titre"][:2] for x in self.centre(**p)["notifications"]]
        self.assertEqual(len(titres()), 2)
        for p in ({"etat": "non_lues"}, {"categorie": "maintenance"}, {"urgent": 1}, {"q": "clim"}):
            self.assertEqual(titres(**p), ["🔧 "[:2]], p)
        self.assertEqual({c["code"]: (c["total"], c["non_lues"]) for c in self.centre(q="rien")["categories"]}, {"voyages": (1, 0), "maintenance": (1, 1)})
        self.c.force_authenticate(None)
        self.assertEqual(self.c.get(self.U + "centre/").status_code, 401)

    def test_pages_sans_trou_ni_doublon(self):
        for i in range(70):
            self.n(f"n{i}")
        vus, avant, tours = [], None, 0
        while tours < 5:
            r = self.centre(**({"avant": avant} if avant else {}))
            vus += [x["titre"] for x in r["notifications"]]
            avant, tours = r["suite"], tours + 1
            if not avant:
                break
        self.assertEqual((vus, tours), ([f"n{i}" for i in reversed(range(70))], 3))

    def test_non_lu_et_tout_lire_du_filtre(self):
        a, b = self.n("🔧 Tâche — incident #3"), self.n("📋 Nouvelle demande: Voyage")
        self.c.post(self.U + "tout_lire/", {"categorie": "maintenance"}, format="json")
        a.refresh_from_db(); b.refresh_from_db()
        self.assertEqual((a.lu, b.lu), (True, False))
        self.c.post(self.U + "lire/", {"id": f"s{a.pk}", "lu": False}, format="json")
        a.refresh_from_db()
        self.assertEqual((a.lu, a.date_lecture), (False, None))
        autre = self.n("x", user=User.objects.create_user("autre", password="x"))
        self.c.post(self.U + "lire/", {"id": f"s{autre.pk}"}, format="json")
        autre.refresh_from_db()
        self.assertFalse(autre.lu)

    def test_anciennes_notifications_rangees(self):
        import importlib
        from django.apps import apps
        self.n("🔧 Tâche — incident #3")
        SimpleNotification.objects.update(categorie="")
        importlib.import_module("evenements.migrations.0025_ranger_notifications").ranger(apps, None)
        self.assertEqual(SimpleNotification.objects.get().categorie, "maintenance")
