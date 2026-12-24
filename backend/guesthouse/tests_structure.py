"""Construire la Guest House (étages, appartements, pièces) et situer un SOS par rapport à elle (24/12/2026)."""
from django.core.cache import cache

from evenements.models import AlerteSOS, SimpleNotification

from .models import AppartementGH, BatimentGH, NiveauGH, OccupationGH, PieceGH, TypePieceGH
from .tests import BaseGH

B = "/api/guesthouse"


class StructureTests(BaseGH):
    def setUp(self):
        super().setUp()
        self.b = BatimentGH.objects.create(code="GH", nom="Guest House")
        self.chambre, self.salon = (TypePieceGH.objects.get(code=c).pk for c in ("chambre", "salon"))
        self.sdb = TypePieceGH.objects.get(code="salle_de_bains").pk
        self.c.force_authenticate(self.gh)

    def poster(self, url, d, attendu=201):
        r = self.c.post(f"{B}/{url}/", d, format="json")
        self.assertEqual(r.status_code, attendu, r.content)
        return r.json()

    def test_etages_puis_appartements_puis_pieces(self):
        e = self.poster(f"batiments/{self.b.pk}/ajouter-etages", {"nombre": 3})
        self.assertEqual([(x["numero"], x["nom"]) for x in e], [(0, "Rez-de-chaussée"), (1, "Étage 1"), (2, "Étage 2")])
        self.assertEqual(self.poster(f"batiments/{self.b.pk}/ajouter-etages", {})[0]["nom"], "Étage 3")
        self.assertEqual([x["numero"] for x in self.poster(f"batiments/{self.b.pk}/ajouter-etages", {"nombre": 2, "sous_sol": True})], [-1, -2])
        a = self.poster(f"niveaux/{e[1]['id']}/ajouter-appartements", {"codes": ["a11", "A12"], "pieces": {self.chambre: 2, self.salon: 1, self.sdb: 2}})
        self.assertEqual([(x["code"], x["capacite"], x["nb_pieces"]) for x in a], [("A11", 2, 5), ("A12", 2, 5)])
        self.assertEqual(set(PieceGH.objects.filter(appartement__code="A11").values_list("code", flat=True)), {"A11-1", "A11-2", "A11-SALON", "A11-SDB", "A11-SDB2"})
        p = self.poster(f"appartements/{a[0]['id']}/ajouter-pieces", {"pieces": {self.chambre: 1}})
        self.assertEqual([x["code"] for x in p], ["A11-3"])
        self.assertEqual(len(self.c.get(f"{B}/pieces/?batiment={self.b.pk}").json()), 11)

    def test_tout_ou_rien_et_refus_en_clair(self):
        n = NiveauGH.objects.create(batiment=self.b, numero=0)
        AppartementGH.objects.create(niveau=n, code="A2")
        r = self.poster(f"niveaux/{n.pk}/ajouter-appartements", {"codes": ["A1", "A2"], "pieces": {self.chambre: 1}}, 400)
        self.assertIn("A2", r["error"])
        self.assertFalse(AppartementGH.objects.filter(code="A1").exists())
        for d in ({"codes": ["B1", "b1"]}, {"codes": []}, {"codes": "B1"}, {"codes": [""]}, {"codes": ["B1"], "pieces": {"999": 1}},
                  {"codes": ["B1"], "pieces": {self.chambre: -1}}, {"codes": ["B1"], "pieces": [1]}, {"codes": ["UN-CODE-VRAIMENT-LONG"], "pieces": {self.salon: 1}}):
            self.assertTrue(self.poster(f"niveaux/{n.pk}/ajouter-appartements", d, 400)["error"], d)
        self.poster(f"batiments/{self.b.pk}/ajouter-etages", {"nombre": 0}, 400)
        self.poster(f"appartements/{AppartementGH.objects.get().pk}/ajouter-pieces", {"pieces": {}}, 400)
        self.assertEqual((AppartementGH.objects.count(), PieceGH.objects.count(), NiveauGH.objects.count()), (1, 0, 1))
        self.c.force_authenticate(self.camp)
        self.poster(f"batiments/{self.b.pk}/ajouter-etages", {"nombre": 1}, 403)


class SosGuestHouseTests(BaseGH):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.b = BatimentGH.objects.create(code="GH", nom="Riviera", latitude=5.36, longitude=-3.95)
        n = NiveauGH.objects.create(batiment=self.b, numero=0)
        a = AppartementGH.objects.create(niveau=n, code="A1")
        p = PieceGH.objects.create(appartement=a, type_piece=TypePieceGH.objects.get(code="chambre"), code="A1-1")
        import datetime
        OccupationGH.objects.create(appartement=a, piece=p, personnel=self.expat, occupant_nom="John Smith", date_arrivee=datetime.date.today(), statut="en_cours")

    def sos(self, **d):
        self.c.force_authenticate(self.expat_user)
        return self.c.post("/api/sos/", d, format="json").json()

    def test_situe_a_la_guest_house_puis_sortie(self):
        r = self.sos(latitude=5.3605, longitude=-3.95)
        self.assertEqual((r["site"]["type"], r["site"]["nom"]), ("guesthouse", "Riviera"))
        self.assertIn("à la Guest House (Riviera)", SimpleNotification.objects.get(user=self.gh, titre__startswith="🆘").message)
        r = self.c.post(f"/api/sos/{r['id']}/position/", {"latitude": 5.38, "longitude": -3.95}, format="json").json()
        self.assertIsNone(r["site"])
        self.assertEqual(r["proche"]["nom"], "Riviera")
        self.assertTrue(1900 < r["proche"]["distance_m"] < 2200, r["proche"])
        n = SimpleNotification.objects.get(user=self.gh, titre__contains="QUITTÉ la Guest House")      # l'Admin GH est prévenu aussi
        self.assertIn("HORS de la Guest House (Riviera), à 2,1 km", n.message)

    def test_sans_gps_on_donne_son_logement(self):
        r = self.sos()
        self.assertEqual((r["logement"]["nom"], r["logement"]["latitude"]), ("chambre A1-1, Riviera", 5.36))
        self.assertIn("loge : chambre A1-1, Riviera (https://maps.google.com/?q=5.360000,-3.950000)", SimpleNotification.objects.get(user=self.gh, titre__startswith="🆘").message)

    def test_carte_de_chaque_espace(self):
        self.sos(latitude=5.36, longitude=-3.95)
        AlerteSOS.objects.create(user=self.local_user, nom="Kone")
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/sos/").json()
        self.assertEqual((r["vue"], r["zone_camp"], [s["nom"] for s in r["sites"]], len(r["alertes"])), ("guesthouse", None, ["Riviera"], 1))
        self.c.force_authenticate(self.super)
        r = self.c.get("/api/sos/").json()
        self.assertEqual((r["vue"], len(r["alertes"])), ("camp", 2))
        self.c.force_authenticate(self.expat_user)
        self.assertEqual(self.c.get("/api/sos/").json()["sites"], [])

    def test_rayon_reglable_et_emprise(self):
        from accounts.models import Parametre
        from evenements.sos_camp import sites_guesthouse, situer
        self.assertIsNotNone(situer(5.361, -3.95)["site"])
        Parametre.objects.create(cle="gh_rayon_sos", valeur="50")
        self.assertIsNone(situer(5.361, -3.95)["site"])
        self.c.force_authenticate(self.gh)
        r = self.c.patch(f"{B}/batiments/{self.b.pk}/geometrie/", {"largeur_m": 200, "profondeur_m": 200}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(sites_guesthouse()[0]["emprise"]), 5)
        self.assertIsNotNone(situer(5.361, -3.9495)["site"])
