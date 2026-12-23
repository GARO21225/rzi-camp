"""Planning des chambres et fiche d'une personne (étape 4, 23/12/2026)."""
import datetime

from residences.models import Batiment, Demande, Personnel, Plainte
from voyages.models import Voyage

from .models import OccupationGH
from .tests import _compte
from .tests_sejours import BaseSejours


class PlanningTests(BaseSejours):
    U = "/api/guesthouse/"

    def get(self, url, user=None, **p):
        self.c.force_authenticate(user or self.gh)
        return self.c.get(self.U + url, p)

    def test_sejours_de_la_periode(self):
        d = self.d
        self.sejour("Passé", -20, -10, "terminee")
        self.sejour("Parti hier", -5, -1, "terminee")
        retard = self.sejour("En retard", -4, -2, "en_cours", personnel=self.expat)
        r = self.get("planning/", jours=14).json()
        self.assertEqual((r["du"], r["au"]), (str(d(0)), str(d(13))))
        noms = {s["nom"]: s for s in r["sejours"]}
        self.assertEqual(list(noms), ["En retard"])      # toujours là tant que le départ n'est pas confirmé
        self.assertEqual((noms["En retard"]["fin"], noms["En retard"]["retard"]), (str(d(0)), "depart"))
        self.assertTrue(any(c["id"] == retard.piece_id for c in r["chambres"]))
        r = self.get("planning/", du=d(-15), jours=20).json()
        self.assertEqual([s["nom"] for s in r["sejours"]], ["Passé", "Parti hier", "En retard"])

    def test_annule_absent_et_parametres_absurdes(self):
        self.sejour("Annulé", 1, 3, "annulee")
        self.assertEqual(self.get("planning/").json()["sejours"], [])
        for p in ({"jours": "abc"}, {"jours": 99999}, {"jours": -4}, {"du": "hier"}):
            self.assertEqual(self.get("planning/", **p).status_code, 200, p)

    def test_droits(self):
        for u in (self.expat_user, self.local_user, self.camp):
            for url in ("planning/", "fiches/", f"fiches/{self.expat.pk}/"):
                self.assertEqual(self.get(url, u).status_code, 403, (u.username, url))
        self.assertEqual(self.get("fiches/", self.super).status_code, 200)

    def test_fiche_rassemble_tout(self):
        self.sejour("John", -30, -25, "terminee", personnel=self.expat)
        self.sejour("John", -3, 2, "en_cours", personnel=self.expat)
        OccupationGH.tous.create(hotel=True, hotel_nom="Ivoire", personnel=self.expat, occupant_nom="John", date_arrivee=self.d(-10), date_depart=self.d(-8), statut="terminee")
        Voyage.objects.create(personnel=self.expat, origine="Toronto", destination="Abidjan", date_depart=self.d(-31), date_retour_prevue=self.d(-31), statut="retour")
        Demande.objects.create(demandeur=self.expat_user, type_demande="voyage", donnees={})
        Plainte.objects.create(occupant=self.expat, utilisateur=self.expat_user, categorie="proprete")
        r = self.get(f"fiches/{self.expat.pk}/")
        self.assertEqual(r.status_code, 200, r.content)
        x = r.json()
        self.assertEqual([x[k]["total"] for k in ("sejours", "voyages", "demandes", "plaintes")], [3, 1, 1, 1])
        self.assertEqual(x["nuits"], {"guesthouse": 8, "hotel": 2})
        self.assertEqual(x["lieu"]["genre"], "guesthouse")
        self.assertNotIn("password_genere", r.content.decode())

    def test_fiche_hors_perimetre(self):
        p = Personnel.objects.get(user=self.local_user)
        self.assertEqual(self.get(f"fiches/{p.pk}/").status_code, 404)
        self.sejour("Awa", -9, -7, "terminee", personnel=p)      # a logé ici : sa fiche existe, elle n'est plus dans la liste
        self.assertEqual(self.get(f"fiches/{p.pk}/").status_code, 200)
        self.assertNotIn(p.pk, [x["id"] for x in self.get("fiches/").json()["personnes"]])

    def test_liste_dit_ou_est_chacun(self):
        Batiment.objects.create(residence="R-77", bloc="B", personnel=self.expat, statut="Occupé", date_arrivee=self.d(-2))
        b = Personnel.objects.create(nom="Berg", prenom="Sven", societe="X", est_expatrie=True, user=_compte("sven"))
        Voyage.objects.create(personnel=b, origine="Oslo", destination="Abidjan", date_depart=self.d(0), date_retour_prevue=self.d(0), statut="en_voyage")
        Personnel.objects.create(nom="Zed", prenom="Zoe", societe="X", est_expatrie=True)
        l = {x["nom"].upper(): x["lieu"] for x in self.get("fiches/").json()["personnes"]}
        self.assertEqual((l["JOHN SMITH"]["libelle"], l["SVEN BERG"]["genre"], l["ZOE ZED"]), ("Camp, chambre R-77", "voyage", None))

    def test_nombre_de_requetes_stable(self):
        for i in range(12):
            Personnel.objects.create(nom=f"N{i}", prenom="P", societe="X", est_expatrie=True)
        self.c.force_authenticate(self.gh)
        with self.assertNumQueries(self._compte()):
            self.c.get(self.U + "fiches/")

    def _compte(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        with CaptureQueriesContext(connection, ) as q:
            self.c.get(self.U + "fiches/")
        self.assertLess(len(q), 16)
        return len(q)
