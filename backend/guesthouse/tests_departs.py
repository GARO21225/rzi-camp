"""Quitter la Guest House ouvre un voyage (25/12/2026, Edgar : « pourquoi ça n'a pas déclenché un voyage et nous dire où il part »)."""
from evenements.models import SimpleNotification
from guesthouse.tests_sejours import BaseSejours
from voyages.automatisation import appliquer_voyages_du_jour
from voyages.models import Voyage


class DepartsTests(BaseSejours):
    def present(self, **k):
        return self.sejour("John Smith", -5, 0, personnel=self.expat, **k)

    def partir(self, o, attendu=200, action="partir", **d):
        with self.captureOnCommitCallbacks(execute=True):
            r = self.c.post(f"/api/guesthouse/occupations/{o.id}/{action}/", d, format="json")
        self.assertEqual(r.status_code, attendu, r.content)
        o.refresh_from_db()
        return r.json()

    def a_preciser(self):
        return [x["occupant"] for x in self.c.get("/api/guesthouse/tableau/").json()["departs_a_preciser"]]

    def test_depart_pour_un_vol_ouvre_le_voyage_et_dit_ou(self):
        o = self.present()
        self.partir(o, 400, vers="aeroport")      # destination obligatoire : la chambre n'est pas libérée à moitié
        self.assertEqual(o.statut, "en_cours")
        r = self.partir(o, vers="aeroport", destination="Toronto", vol="AF 703")
        v = Voyage.objects.get()
        self.assertEqual((v.origine, v.destination, v.statut, v.statut_validation, v.date_depart), ("Abidjan", "Toronto", "en_voyage", "valide", self.j))
        self.assertEqual((r["voyage"]["cree"], o.statut, o.destination, o.vol_depart_numero), (True, "terminee", "Toronto", "AF 703"))
        self.assertIn("Toronto", SimpleNotification.objects.filter(user=self.expat_user).latest("id").message)
        self.assertEqual(self.a_preciser(), [])

    def test_vers_le_camp_puis_arrivee_automatique(self):
        self.partir(self.present(), vers="camp")
        self.assertEqual(Voyage.objects.get().destination, "Camp Roxgold Sango")
        appliquer_voyages_du_jour()
        self.assertEqual(Voyage.objects.get().statut, "retour")

    def test_un_voyage_deja_valide_n_est_pas_double(self):
        o = self.present()
        Voyage.objects.create(personnel=self.expat, origine="Abidjan", destination="Paris", date_depart=self.d(1), date_retour_prevue=self.d(1), statut="planifie", statut_validation="valide")
        p = self.c.get(f"/api/guesthouse/occupations/{o.id}/destination/").json()
        self.assertEqual((p["destination"], p["voyage"]["destination"]), ("Paris", "Paris"))
        r = self.partir(o, vers="aeroport", destination="Paris")
        self.assertEqual((Voyage.objects.count(), r["voyage"]["cree"], Voyage.objects.get().statut), (1, False, "planifie"))      # vol demain

    def test_destination_inconnue_reste_a_preciser_puis_ouvre_le_voyage(self):
        o = self.present()
        self.assertIsNone(self.partir(o, vers="")["voyage"])
        self.assertEqual((o.statut, self.a_preciser()), ("terminee", ["John Smith"]))
        self.partir(o, action="destination", vers="autre", destination="Yamoussoukro")
        self.assertEqual((Voyage.objects.get().destination, self.a_preciser()), ("Yamoussoukro", []))
        self.partir(o, 400, action="destination", vers="camp")      # une seule fois
        self.assertEqual(Voyage.objects.count(), 1)

    def test_sans_voyage_a_ouvrir(self):
        o = self.present()
        self.partir(o, vers="autre", destination="Cocody, Abidjan")
        x = self.sejour("Visiteur", -2, 0, ch=1)
        self.partir(x, vers="camp")
        self.assertEqual((Voyage.objects.count(), x.destination, self.a_preciser()), (0, "Camp Roxgold Sango", []))

    def test_changer_de_chambre_n_est_pas_un_depart(self):
        o = self.present()
        self.partir(o)
        self.sejour("John Smith", 0, 3, ch=1, personnel=self.expat)
        self.assertEqual(self.a_preciser(), [])
