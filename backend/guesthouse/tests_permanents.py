"""Résident permanent de la Guest House : même règle que le résident principal du camp (24/12/2026)."""
from django.core.cache import cache

from evenements.models import SimpleNotification
from guesthouse.liaison_voyages import appliquer
from guesthouse.models import OccupationGH, ResidentPermanentGH
from guesthouse.residents_permanents import actifs
from guesthouse.tests import _compte
from guesthouse.tests_sejours import BaseSejours
from residences.models import Batiment, Personnel
from voyages.models import Voyage

O = "/api/guesthouse/occupations/"


class PermanentsTests(BaseSejours):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.o = self.sejour("John Smith", -30, None, personnel=self.expat, type_resident="permanent")
        self.autre = Personnel.objects.create(nom="Diallo", prenom="Fatou", societe="ROXGOLD", user=_compte("fatou"))

    def voyage(self, origine, destination, n=0, retour=None, **k):
        return Voyage.objects.create(personnel=self.expat, origine=origine, destination=destination, date_depart=self.d(n), date_retour_prevue=self.d(n if retour is None else retour),
                                     **{"statut": "planifie", "statut_validation": "valide", **k})

    def absent(self, retour=None):
        """Parti il y a 5 jours ; retour = dans combien de jours il a dit revenir."""
        self.assertEqual(self.agir(self.o, "partir", self.d(-5)).status_code, 200)
        if retour is not None:
            self.voyage("Abidjan", "Paris", -5, retour, statut="en_voyage")

    def loger(self, dep, attendu=201, ch=0, **k):
        r = self.c.post(O, {"piece": self.ch[ch].id, "personnel": self.autre.id, "date_arrivee": self.j.isoformat(), "date_depart": dep and self.d(dep).isoformat(), **k}, format="json")
        self.assertEqual(r.status_code, attendu, r.content)
        return r.json()

    def messages(self, user):
        return " ".join(f"{n.titre} {n.message}" for n in SimpleNotification.objects.filter(user=user))

    def test_partir_libere_la_chambre_mais_garde_le_droit(self):
        self.assertEqual(actifs().get().piece, self.ch[0])
        self.absent(10)
        self.assertIn("A1-1", self.libres(0, 2))
        c = {x["code"]: x for x in self.c.get("/api/guesthouse/residences/").json()["chambres"]}["A1-1"]
        self.assertEqual((c["etat"], c["titulaire"]["nom"], c["titulaire"]["present"], c["titulaire"]["retour"]), ("disponible", "JOHN SMITH", False, self.d(10).isoformat()))
        l = self.c.get(f"/api/guesthouse/chambres-libres/?du={self.d(0)}&au={self.d(2)}").json()["chambres"]
        self.assertEqual([x["code"] for x in l][-1], "A1-1")            # proposée en dernier
        self.assertEqual(l[-1]["titulaire"], "JOHN SMITH")

    def test_preter_la_chambre(self):
        self.absent(10)
        self.loger(9)                                                   # part avant son retour : rien à confirmer
        OccupationGH.objects.filter(personnel=self.autre).delete()
        r = self.loger(10, 409)
        self.assertTrue(r["conflit_residence_principale"])
        self.assertIn("de retour le", r["error"])
        self.loger(None, 409)                                           # sans date de départ : on ne peut pas exclure
        self.assertFalse(OccupationGH.objects.filter(personnel=self.autre).exists())
        self.loger(10, ignorer_conflit_residence=True)

    def test_sans_date_de_retour_on_demande(self):
        self.absent()
        self.assertIn("sans date de retour", self.loger(2, 409)["error"])
        r = self.c.post(O, {"piece": self.ch[0].id, "personnel": self.expat.id, "date_arrivee": self.j.isoformat()}, format="json")
        self.assertEqual(r.status_code, 201, r.content)                 # lui-même : jamais bloqué

    def test_son_retour_lui_rend_sa_chambre(self):
        self.absent(0)
        b = Batiment.objects.create(residence="B9", bloc="B", statut="Occupé", personnel=self.expat, occupant="Smith John", date_arrivee=self.d(-5))
        self.voyage("Camp Roxgold Sango", "Abidjan", 0, 12)
        self.assertEqual(appliquer()["arrivees"], 1)
        o = OccupationGH.objects.get(personnel=self.expat, statut="en_cours")
        self.assertEqual((o.piece, o.date_arrivee, o.date_depart, o.type_resident), (self.ch[0], self.j, self.d(12), "permanent"))
        b.refresh_from_db()
        self.assertEqual(b.statut, "Libre")
        self.assertIn("vous a été rendue", self.messages(self.expat_user))
        self.assertEqual(appliquer()["arrivees"], 0)                    # rejouée chaque minute
        o.statut = "annulee"
        o.save()
        self.assertEqual(appliquer()["arrivees"], 0)                    # annulé par l'Admin : pas recréé
        self.assertEqual(ResidentPermanentGH.objects.count(), 1)

    def test_chambre_pretee_a_son_retour_personne_n_est_deplace(self):
        self.absent(0)
        self.loger(6, statut="en_cours", ignorer_conflit_residence=True)
        self.voyage("Paris", "Abidjan")
        for _ in range(2):
            self.assertEqual(len(appliquer()["conflits"]), 1)
        self.assertEqual(OccupationGH.objects.get(statut="en_cours").personnel, self.autre)
        self.assertEqual(self.messages(self.gh).count("Chambre d'un résident à rendre"), 1)
        self.assertIn("n'est pas libre", self.messages(self.expat_user))
        self.agir(OccupationGH.objects.get(statut="en_cours"), "partir")      # l'hôte s'en va : elle lui revient
        self.assertEqual(appliquer()["arrivees"], 1)

    def test_il_ne_fait_que_passer(self):
        self.absent(0)
        self.voyage("Camp Roxgold Sango", "Abidjan")
        self.voyage("Abidjan", "Paris")
        self.assertEqual(appliquer()["arrivees"], 0)

    def test_sans_voyage_valide_ou_non_permanent_rien(self):
        self.absent(0)
        self.voyage("Paris", "Abidjan", statut_validation="en_attente")
        self.assertEqual(appliquer()["arrivees"], 0)
        ResidentPermanentGH.objects.all().delete()
        self.voyage("Paris", "Abidjan")
        self.assertEqual(appliquer()["arrivees"], 0)

    def test_decisions(self):
        u = f"/api/guesthouse/residents-permanents/{actifs().get().pk}/"
        self.loger(None, 400, type_resident="permanent")                # occupée
        self.assertEqual(self.c.post(u, {"action": "changer", "piece": self.ch[0].id}, format="json").status_code, 409)
        r = self.c.post(u, {"action": "changer", "piece": self.ch[1].id}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(actifs().get().piece, self.ch[1])
        self.assertIn("déjà celle de JOHN SMITH", str(self.loger(None, 400, ch=1, type_resident="permanent")))
        self.assertEqual(self.c.delete(f"/api/guesthouse/pieces/{self.ch[1].id}/").status_code, 400)
        u = f"/api/guesthouse/residents-permanents/{actifs().get().pk}/"
        self.c.force_authenticate(self.expat_user)
        self.assertEqual(self.c.post(u, {"action": "fin"}, format="json").status_code, 403)
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.post(u, {"action": "fin"}, format="json").status_code, 200)
        self.assertFalse(actifs().exists())
        self.assertEqual(self.c.post(u, {"action": "fin"}, format="json").status_code, 404)

    def test_type_modifie_termine_le_droit(self):
        r = self.c.patch(f"{O}{self.o.pk}/", {"type_resident": "semi_resident"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(actifs().exists())
        self.assertEqual(self.c.patch(f"{O}{self.o.pk}/", {"type_resident": "permanent"}, format="json").status_code, 200)
        self.assertEqual(actifs().get().piece, self.ch[0])
