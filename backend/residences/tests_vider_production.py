import json
import os
import tempfile
from datetime import datetime, timedelta, timezone as tz
from pathlib import Path
from unittest import mock

from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

URL = "/api/admin/vider-avant-production/"


class ViderAvantProductionTests(TestCase):
    def setUp(self):
        from evenements.models import Evenement, SimpleNotification
        from maintenance.models import CommentaireIncident, Incident
        from residences.models import Batiment, Personnel, Plainte
        self.admin = User.objects.create_user("adm_prod", password="x", is_staff=True)
        self.agent = User.objects.create_user("agent_prod", password="x")
        pers = Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD", user=self.agent)
        ch = Batiment.objects.create(residence="A1", bloc="A", statut="Occupé", personnel=pers)
        Plainte.objects.create(occupant=pers, batiment=ch, categorie="Propreté", description="sale")
        inc = Incident.objects.create(titre="Fuite", description="x", categorie=Incident._meta.get_field("categorie").choices[0][0],
                                      residence="A1", auteur=self.agent)
        CommentaireIncident.objects.create(incident=inc, auteur=self.agent, contenu="msg")
        now = timezone.now()
        self.passe = Evenement.objects.create(titre="Fête passée", date_debut=now - timedelta(days=5), date_fin=now - timedelta(days=4))
        self.futur = Evenement.objects.create(titre="Réunion à venir", date_debut=now + timedelta(days=3))
        SimpleNotification.objects.create(user=self.agent, titre="🧹 Votre plainte a été traitée")
        from residences.models import Demande
        Demande.objects.create(type_demande="reservation_residence", demandeur=self.agent)
        SimpleNotification.objects.create(user=self.agent, titre="✅ Voyage validé")
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"SAUVEGARDES_DIR": self.tmp.name}); self.env.start()
        self.c = APIClient()

    def tearDown(self):
        self.env.stop(); self.tmp.cleanup()

    def _sauvegarde(self, heures):
        d = Path(self.tmp.name) / "controle"; d.mkdir(exist_ok=True)
        date = (datetime.now(tz.utc) - timedelta(hours=heures)).strftime("%Y-%m-%dT%H:%M:%SZ")
        (d / "etat.json").write_text(json.dumps({"sauvegardes": [{"date": date}]}))

    def test_reserve_aux_admins(self):
        self.c.force_authenticate(self.agent)
        self.assertEqual(self.c.get(URL).status_code, 403)
        self.assertEqual(self.c.post(URL, {"confirmation": "EFFACER"}, format="json").status_code, 403)

    def test_essai_puis_effacement_cible(self):
        from evenements.models import Evenement, SimpleNotification
        from maintenance.models import CommentaireIncident, Incident
        from residences.models import Personnel, Plainte
        self.c.force_authenticate(self.admin)
        r = self.c.get(URL)
        self.assertEqual(r.data["a_effacer"], {"demandes": 1, "plaintes": 1, "incidents": 1, "commentaires": 1, "evenements": 1, "notifications": 1})
        self.assertFalse(r.data["sauvegarde_ok"])
        self.assertEqual(self.c.post(URL, {"confirmation": "EFFACER"}, format="json").status_code, 409)   # pas de sauvegarde
        self._sauvegarde(1)
        self.assertEqual(self.c.post(URL, {"confirmation": "oui"}, format="json").status_code, 400)       # mauvaise phrase
        r = self.c.post(URL, {"confirmation": "effacer"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        from residences.models import Demande
        self.assertEqual(Plainte.objects.count() + Incident.objects.count() + CommentaireIncident.objects.count() + Demande.objects.count(), 0)
        self.assertEqual(list(Evenement.objects.values_list("titre", flat=True)), ["Réunion à venir"])
        self.assertEqual(list(SimpleNotification.objects.values_list("titre", flat=True)), ["✅ Voyage validé"])
        self.assertEqual(Personnel.objects.count(), 1)       # le réel n'est jamais touché

    def test_sauvegarde_trop_ancienne_refusee(self):
        self._sauvegarde(10)
        self.c.force_authenticate(self.admin)
        self.assertEqual(self.c.post(URL, {"confirmation": "EFFACER"}, format="json").status_code, 409)

    def test_commande_essai_a_blanc(self):
        from io import StringIO
        from django.core.management import call_command
        from residences.models import Plainte
        out = StringIO()
        call_command("vider_avant_production", stdout=out)
        self.assertIn("RIEN n'a été effacé", out.getvalue())
        self.assertEqual(Plainte.objects.count(), 1)
