"""Destination d'une sortie : liste des espaces réels, et saisie libre (24/12/2026)."""
from guesthouse.models import AppartementGH, BatimentGH, DemandeStockGH, NiveauGH, PieceGH, TypePieceGH
from guesthouse.tests_demandes import W, DemandesTests as _Base


class DestinationsTests(_Base):
    def setUp(self):
        super().setUp()
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=BatimentGH.objects.create(code="GH", nom="GH"), numero=0), code="A11")
        for code, t in (("A11-1", "chambre"), ("A11-CUISINE", "cuisine"), ("A11-BUREAU", "bureau")):
            PieceGH.objects.create(appartement=a, code=code, type_piece=TypePieceGH.objects.get(code=t))
        PieceGH.objects.create(appartement=a, code="A11-9", type_piece=TypePieceGH.objects.get(code="chambre"), actif=False)

    def sortie(self, destination):
        return self.post("demandes/", {"genre": "sortie", "motif": "consommation", "destination": destination, "soumettre": True, "lignes": [{"article": self.savon.pk, "quantite": 1}]}, 201)["destination"]

    def liste(self):
        r = self.c.get(W + "destinations/")
        self.assertEqual(r.status_code, 200)
        return {g["groupe"]: [x["valeur"] for x in g["lieux"]] for g in r.json()}

    def test_liste_et_saisie(self):
        self.en(self.ass)                    # une assistante qui ne fait que demander
        self.assertEqual(self.liste(), {"Chambres": ["A11-1"], "Bureaux et autres pièces": ["A11-BUREAU", "A11-CUISINE"], "Appartements entiers": ["A11"]})
        self.assertEqual(self.sortie(" a11-1 "), "A11-1")                       # écrit à la main : même endroit que la liste
        self.assertEqual(self.sortie("Accueil  du camp"), "Accueil du camp")    # hors liste : accepté tel quel
        self.assertEqual(self.sortie("ACCUEIL DU CAMP"), "Accueil du camp")
        self.assertEqual(self.liste()["Déjà utilisées"], ["Accueil du camp"])
        self.assertEqual(DemandeStockGH.objects.values("destination").distinct().count(), 2)

    def test_reserve_aux_comptes_du_warehouse(self):
        self.assertEqual(self.en(self.local_user).c.get(W + "destinations/").status_code, 403)
