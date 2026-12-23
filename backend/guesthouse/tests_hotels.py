"""Séjours à l'hôtel (23/12/2026)."""
from evenements.models import SimpleNotification
from residences.models import Batiment

from .hotels import hotels_du_jour
from .models import HotelGH, OccupationGH, TransfertGH
from .tests_sejours import BaseSejours


class HotelsTests(BaseSejours):
    U = "/api/guesthouse/"

    def loger(self, du, au, user=None, **k):
        self.c.force_authenticate(user or self.gh)
        r = self.c.post(self.U + "hotels/", {"personnel": self.expat.id, "hotel_nom": "Ivoire", "hotel_adresse": "Cocody", "hotel_tel": "2722", "date_arrivee": self.d(du), "date_depart": self.d(au), **k}, format="json")
        self.c.force_authenticate(self.gh)
        return r

    def logement(self):
        self.c.force_authenticate(self.expat_user)
        r = self.c.get(self.U + "mon-logement/").json()
        self.c.force_authenticate(self.gh)
        return r

    def test_l_expatrie_sait_dans_quel_hotel(self):
        r = self.loger(1, 3, provenance="aeroport", vers="aeroport")
        self.assertEqual(r.status_code, 201, r.content)
        n = SimpleNotification.objects.filter(user=self.expat_user, titre__startswith="🏨").latest("id")
        for x in ("Hôtel Ivoire", "Cocody", "2722"):
            self.assertIn(x, n.message)
        s = self.logement()["guest_house"][0]
        self.assertEqual((s["hotel"], s["hotel_nom"], s["en_cours"]), (True, "Ivoire", False))
        # jamais compté comme une chambre de la Guest House
        self.assertEqual((OccupationGH.objects.count(), OccupationGH.tous.count()), (0, 1))
        self.assertEqual(self.c.get(self.U + "residents/").json()["residents"], [])
        for u in ("tableau/", "residences/", "rapport/", "historique/", "occupations/", f"batiments/{self.b.id}/maquette/"):
            self.assertEqual(self.c.get(self.U + u).status_code, 200, u)
        # même parcours, mêmes transferts, vers l'hôtel
        e = {x["cle"]: x for x in self.c.get(self.U + "parcours/").json()["parcours"][0]["etapes"]}
        self.assertEqual((e["guest_arrivee"]["hotel"], e["guest_arrivee"]["detail"], e["transfert_arrivee"]["action"]), (True, "Hôtel Ivoire, Cocody", "transfert"))
        r = self.c.post(self.U + "transferts/organiser/", {"sejours": [r.json()["id"]], "sens": "arrivee", "chauffeur_nom": "Ali"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertIn("Aéroport → Hôtel (Hôtel Ivoire)", SimpleNotification.objects.filter(user=self.expat_user).latest("id").message)
        self.assertEqual(TransfertGH.objects.get().sejour.hotel_nom, "Ivoire")

    def test_la_personne_l_indique_elle_meme(self):
        self.assertEqual(self.loger(1, 3, self.expat_user, hotel_nom="").status_code, 400)
        self.assertEqual(self.loger(1, 3, self.local_user).status_code, 403)
        r = self.loger(1, 3, self.expat_user)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIn("Hôtel Ivoire", self.notifs(self.gh)[-1].message)
        self.assertEqual(self.loger(2, 5).status_code, 400)                                     # déjà un hébergement ces nuits-là
        self.assertEqual(self.loger(3, 5).status_code, 201)                                     # change d'hôtel le jour du départ
        u = f"{self.U}hotels/{r.json()['id']}/"
        self.assertEqual(self.c.patch(u, {"hotel_nom": "Azalaï"}, format="json").status_code, 200)
        self.assertIn("Azalaï", SimpleNotification.objects.filter(user=self.expat_user).latest("id").message)
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.delete(u).status_code, 404)
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.delete(u).status_code, 200)

    def test_l_admin_du_camp_communique_hotel_et_chambre(self):
        r = self.loger(1, 3, self.camp)
        self.assertEqual(r.status_code, 201, r.content)
        self.c.force_authenticate(self.camp)
        self.assertEqual(self.c.get(self.U + "parcours/").status_code, 403)                     # toujours pas la Guest House
        self.assertEqual(self.c.get(self.U + "personnes/?q=smi").json()[0]["nom"].upper(), "SMITH")
        self.assertEqual(self.c.patch(f"{self.U}hotels/{r.json()['id']}/", {"hotel_chambre": "412"}, format="json").status_code, 200)
        self.assertIn("Hôtel Ivoire, chambre 412", SimpleNotification.objects.filter(user=self.expat_user).latest("id").message)
        self.assertEqual([(x["nom"], x["hotel_chambre"]) for x in self.c.get(self.U + "hotels/sejours/").json()["sejours"]], [("JOHN SMITH", "412")])
        self.assertEqual(self.logement()["guest_house"][0]["hotel_chambre"], "412")
        for u in (self.expat_user, self.local_user):
            self.c.force_authenticate(u)
            self.assertEqual((self.c.get(self.U + "hotels/sejours/").status_code, self.c.get(self.U + "personnes/?q=smi").status_code), (403, 403))
        # indiqué par la personne : l'admin du camp est prévenu aussi
        self.loger(5, 6, self.expat_user)
        self.assertTrue(SimpleNotification.objects.filter(user=self.camp, titre="🏨 Hôtel indiqué").exists())

    def test_un_seul_lieu(self):
        self.loger(0, 2)
        self.assertTrue(self.logement()["guest_house"][0]["en_cours"])                           # il y est, dès aujourd'hui
        h = OccupationGH.tous.get()
        o = self.sejour("X", 0, 3, "prevue", personnel=self.expat)
        self.assertEqual(self.agir(o, "arriver").status_code, 200)                              # une chambre s'est libérée
        h.refresh_from_db()
        self.assertEqual(h.statut, "terminee")
        OccupationGH.objects.all().update(statut="terminee", date_depart=self.d(0))
        Batiment.objects.create(residence="R-70", bloc="B", personnel=self.expat, statut="Occupé", date_arrivee=self.d(-9))
        self.loger(0, 2)
        self.assertEqual(OccupationGH.tous.latest("id").statut, "prevue")                       # encore logé au camp
        Batiment.objects.update(statut="Libre", personnel=None)
        hotels_du_jour(self.d(0))
        hotels_du_jour(self.d(0))
        self.assertEqual(OccupationGH.tous.latest("id").statut, "en_cours")
        OccupationGH.tous.filter(statut="en_cours").update(date_arrivee=self.d(-3), date_depart=self.d(-1))
        hotels_du_jour(self.d(0))
        self.assertEqual(OccupationGH.tous.latest("id").statut, "terminee")

    def test_liste_des_hotels(self):
        L = self.U + "liste-hotels/"
        self.c.force_authenticate(self.expat_user)
        self.assertEqual(self.c.post(L, {"nom": "X"}, format="json").status_code, 403)
        self.c.force_authenticate(self.gh)
        h = self.c.post(L, {"nom": "Ivoire", "adresse": "Cocody", "telephone": "1"}, format="json").json()
        self.assertEqual(self.c.post(L, {"nom": "ivoire "}, format="json").status_code, 400)
        self.loger(1, 3)
        self.assertEqual(self.c.patch(f"{L}{h['id']}/", {"telephone": "99"}, format="json").status_code, 200)
        self.assertEqual(OccupationGH.tous.get().hotel_tel, "99")
        self.assertEqual(self.c.patch(f"{L}{h['id']}/", {"latitude": 95}, format="json").status_code, 400)
        self.c.patch(f"{L}{h['id']}/", {"latitude": 5.32, "longitude": -4.01}, format="json")
        self.assertEqual(self.logement()["guest_house"][0]["position"], [5.32, -4.01])
        self.c.force_authenticate(self.expat_user)
        self.assertEqual([(m["nom"], m["mienne"]) for m in self.c.get(self.U + "sorties/").json()["guest_houses"]], [("Ivoire", True)])   # « Rentrer à mon hôtel »
        self.c.force_authenticate(self.expat_user)
        self.assertEqual([x["nom"] for x in self.c.get(self.U + "hotels/").json()], ["Ivoire"])
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.delete(f"{L}{h['id']}/").status_code, 204)
        self.assertEqual((HotelGH.objects.count(), OccupationGH.tous.get().hotel_nom), (0, "Ivoire"))

    def test_guest_house_complete_puis_chambre(self):
        d = self.creer_demande_voyage(self.expat_user, transit_guesthouse=True, gh_arrivee=self.dans5, gh_depart=self.dans8)
        self.c.force_authenticate(self.gh)
        r = self.c.post(f"{self.U}demandes/{d.pk}/hors-guest-house/", {"solution": "hotel", "nom_hotel": "Ivoire"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        o = OccupationGH.tous.get()
        self.assertEqual((o.hotel_nom, o.statut, o.provenance), ("Ivoire", "prevue", "aeroport"))
        self.assertEqual(self.c.post(f"{self.U}demandes/{d.pk}/attribuer/", {"piece": self.ch[0].id}, format="json").status_code, 201)
        o.refresh_from_db()
        self.assertEqual(o.statut, "annulee")
