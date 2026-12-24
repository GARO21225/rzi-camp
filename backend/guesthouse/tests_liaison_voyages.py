"""Liaison voyage ↔ chambre de la Guest House : mêmes règles qu'au camp (24/12/2026)."""
from django.core.cache import cache

from evenements.models import SimpleNotification
from guesthouse.liaison_voyages import appliquer
from guesthouse.models import OccupationGH, TransfertGH
from guesthouse.tests_sejours import BaseSejours
from residences.models import Batiment, Demande
from voyages.automatisation import appliquer_voyages_du_jour
from voyages.models import Voyage


class LiaisonVoyagesTests(BaseSejours):
    def setUp(self):
        super().setUp()
        cache.clear()

    def voyage(self, origine, destination, n=0, **k):
        return Voyage.objects.create(personnel=self.expat, origine=origine, destination=destination, date_depart=self.d(n), date_retour_prevue=self.d(n),
                                     **{"statut": "planifie", "statut_validation": "valide", **k})

    def attendu(self, arr=0, dep=3, **k):
        return self.sejour("John Smith", arr, dep, "prevue", personnel=self.expat, **k)

    def present(self, arr=-3, dep=0, **k):
        return self.sejour("John Smith", arr, dep, personnel=self.expat, **k)

    def etat(self, o):
        o.refresh_from_db()
        return o.statut, o.date_arrivee, o.date_depart

    def test_du_camp_a_la_guest_house_tout_suit_le_voyage(self):
        """Camp → Abidjan : chambre du camp libérée ET chambre de la Guest House occupée, sans aucun clic."""
        b = Batiment.objects.create(residence="B9", bloc="B", statut="Occupé", personnel=self.expat, occupant="Smith John", date_arrivee=self.d(-20))
        o = self.attendu(heure_arrivee=None)
        self.voyage("Camp Roxgold Sango", "Abidjan", trajet_aller_seul=True)
        r = appliquer_voyages_du_jour()
        self.assertEqual((r["departs"], r["guesthouse"]["arrivees"]), (1, 1))
        b.refresh_from_db()
        self.assertEqual((b.statut, b.personnel_id), ("Libre", None))
        self.assertEqual(self.etat(o)[0], "en_cours")
        self.assertIn("vous êtes logé chambre A1-1", " ".join(SimpleNotification.objects.filter(user=self.expat_user).values_list("message", flat=True)))
        n = SimpleNotification.objects.count()
        self.assertEqual(appliquer()["arrivees"], 0)      # rejouée chaque minute sans effet
        self.assertEqual(SimpleNotification.objects.count(), n)

    def test_vol_de_depart_libere_la_chambre_le_jour_j(self):
        o = self.present()
        v = self.voyage("Abidjan", "Paris", 1)
        appliquer()
        self.assertEqual(self.etat(o)[0], "en_cours")      # la veille : rien
        Voyage.objects.filter(pk=v.pk).update(date_depart=self.j)
        self.assertEqual(appliquer()["departs"], 1)
        self.assertEqual(self.etat(o), ("terminee", self.d(-3), self.j))
        self.assertIn("A1-1", self.libres(0, 2))
        self.assertTrue(any("Départ enregistré" in n.titre for n in SimpleNotification.objects.filter(user=self.gh)))

    def test_sans_voyage_valide_rien_d_automatique(self):
        """Comme au camp : sans voyage, la chambre reste occupée jusqu'à la décision."""
        o, p = self.present(dep=-1), self.attendu(ch=1)
        self.voyage("Abidjan", "Paris", statut_validation="en_attente")
        self.voyage("Abidjan", "Paris", statut="annule")
        self.assertEqual((appliquer()["departs"], appliquer()["arrivees"]), (0, 0))
        self.assertEqual((self.etat(o)[0], self.etat(p)[0]), ("en_cours", "prevue"))

    def test_un_autre_trajet_ne_touche_pas_la_chambre(self):
        o = self.present(arr=0, dep=4)
        self.voyage("Paris", "Abidjan")                     # le vol qui l'a amené
        self.voyage("Camp Roxgold Sango", "Bouaké")
        appliquer()
        self.assertEqual(self.etat(o)[0], "en_cours")

    def test_vers_le_camp_une_arrivee_jamais_confirmee_est_quand_meme_close(self):
        """Avant : séjour « prévu » jamais confirmé, la chambre restait prise après le départ au camp."""
        d = Demande.objects.create(demandeur=self.expat_user, type_demande="voyage", statut="validee", date_debut_souhaitee=self.j, donnees={"origine": "Abidjan", "destination": "Camp Roxgold Sango", "transit_guesthouse": True})
        o = self.attendu(arr=-1, dep=0, demande=d)
        self.voyage("Abidjan", "Camp Roxgold Sango", demande_origine=d, trajet_aller_seul=False)
        appliquer_voyages_du_jour()
        self.assertEqual(self.etat(o)[0], "terminee")

    def test_le_chauffeur_confirme_le_jour_meme_rattrapage_ensuite(self):
        o = self.present(vers="aeroport")
        TransfertGH.objects.create(sejour=o, sens="depart", moyen="vehicule")
        self.voyage("Abidjan", "Paris")
        self.assertEqual(appliquer()["departs"], 0)
        self.assertEqual(appliquer(self.d(1))["departs"], 1)

    def test_chambre_encore_occupee_signalee_une_fois(self):
        self.sejour("Paul", -8, -1)
        o = self.attendu()
        self.voyage("Paris", "Abidjan")
        for _ in range(2):
            self.assertIn("Paul occupe encore la chambre", appliquer()["conflits"][0])
        self.assertEqual(self.etat(o)[0], "prevue")
        self.assertEqual(sum("Arrivée à régler" in n.titre for n in SimpleNotification.objects.filter(user=self.gh)), 1)

    def test_reaffectation_comme_au_camp(self):
        o = self.present(arr=-3, dep=5)
        corps = {"piece": self.ch[1].id, "personnel": self.expat.id, "occupant_nom": "John Smith", "date_arrivee": self.j.isoformat(), "date_depart": self.d(5).isoformat(), "statut": "en_cours"}
        poster = lambda **k: self.c.post("/api/guesthouse/occupations/", {**corps, **k}, format="json")
        r = poster()
        self.assertEqual((r.status_code, r.json()["reaffectation_requise"], r.json()["ancienne_chambre"]), (409, True, "A1-1"))
        self.sejour("Lea", -1, 9, ch=2)
        self.assertEqual(poster(piece=self.ch[2].id, reaffectation=True).status_code, 400)      # nouvelle chambre prise : il garde la sienne
        self.assertEqual(self.etat(o)[0], "en_cours")
        self.assertEqual(poster(reaffectation=True).status_code, 201)
        self.assertEqual(self.etat(o), ("terminee", self.d(-3), self.j))
        # même règle avec « Arrivé »
        p = self.attendu()
        self.assertEqual(self.agir(p, "arriver").status_code, 409)
        r = self.c.post(f"/api/guesthouse/occupations/{p.id}/arriver/", {"reaffectation": True}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(OccupationGH.objects.filter(personnel=self.expat, statut="en_cours").get().pk, p.pk)
