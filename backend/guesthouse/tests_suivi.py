"""Étape 2 du plan (23/12/2026) : un voyage change, la chambre, les préparateurs et le résident suivent."""
import datetime

from evenements.models import SimpleNotification
from residences.models import Demande
from voyages.models import Voyage

from .models import AppartementGH, BatimentGH, FonctionWarehouseGH, NiveauGH, OccupationGH, PieceGH, TypePieceGH
from .tests import BaseGH, _compte


class SuiviTests(BaseGH):
    def setUp(self):
        super().setUp()
        apt = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=BatimentGH.objects.create(nom="GH"), numero=0), code="S1")
        t = TypePieceGH.objects.filter(est_chambre=True).first() or TypePieceGH.objects.create(code="ch", libelle="Chambre", est_chambre=True)
        self.p1, self.p2 = (PieceGH.objects.create(appartement=apt, code=f"S1-{i}", type_piece=t) for i in (1, 2))
        self.prep = _compte("preparateur")
        FonctionWarehouseGH.objects.create(user=self.prep, fonctions=["delivrer"])
        self.d = self.creer_demande_voyage(self.expat_user, transit_guesthouse=True, gh_arrivee=self.j(0), gh_depart=self.j(1))
        r = self.appel(self.gh, "post", f"/api/guesthouse/demandes/{self.d.pk}/attribuer/", {"piece": self.p1.pk})
        self.assertEqual(r.status_code, 201, r.content)
        self.o = OccupationGH.objects.get()
        SimpleNotification.objects.all().delete()

    def j(self, n):
        return (datetime.date.fromisoformat(self.dans5) + datetime.timedelta(days=n)).isoformat()

    def appel(self, user, verbe, url, data=None):
        self.c.force_authenticate(user)
        return getattr(self.c, verbe)(url, data, format="json") if data is not None else getattr(self.c, verbe)(url)

    def modifier(self, **don):
        r = self.appel(self.expat_user, "patch", f"/api/demandes/{self.d.pk}/", {"donnees": {**self.d.donnees, **don}})
        self.assertEqual(r.status_code, 200, r.content)
        self.d.refresh_from_db()

    def ecarts(self):
        return self.appel(self.gh, "get", "/api/guesthouse/tableau/").json()["ecarts"]

    def suivre(self, action, user=None, **k):
        return self.appel(user or self.gh, "post", f"/api/guesthouse/sejours/{self.o.pk}/suivre-demande/", {"action": action, **k})

    def recus(self, user):
        return list(SimpleNotification.objects.filter(user=user).order_by("id"))

    def test_l_ecart_est_signale_puis_applique_d_un_geste(self):
        self.assertEqual(self.ecarts(), [])
        self.modifier(gh_arrivee=self.j(2), gh_depart=self.j(4))
        self.o.refresh_from_db()
        self.assertEqual(self.o.date_arrivee.isoformat(), self.j(0))      # rien ne bouge tout seul
        e, = self.ecarts()
        self.assertEqual(e["appliquer"], {"date_arrivee": self.j(2), "date_depart": self.j(4)})
        self.assertIn("la réservation garde ses dates", self.recus(self.gh)[0].message)
        # Le préparateur sait tout de suite que la date est en question (arrivée proche)
        n, = self.recus(self.prep)
        self.assertIn("changement demandé", n.titre)
        SimpleNotification.objects.all().delete()
        self.assertEqual(self.suivre("appliquer").status_code, 200)
        self.o.refresh_from_db()
        self.assertEqual((self.o.date_arrivee.isoformat(), self.o.date_depart.isoformat()), (self.j(2), self.j(4)))
        self.assertEqual((len(self.recus(self.expat_user)), len(self.recus(self.prep)), len(self.recus(self.gh))), (1, 1, 0))
        self.assertIn("Arrivée", self.recus(self.expat_user)[0].message)
        self.assertEqual(self.ecarts(), [])
        self.assertEqual(self.suivre("appliquer").status_code, 409)       # deux clics : une seule fois

    def test_chambre_deja_prise_on_en_choisit_une_autre(self):
        OccupationGH.objects.create(appartement=self.p1.appartement, piece=self.p1, occupant_nom="Autre", date_arrivee=self.j(2), date_depart=self.j(6))
        self.modifier(gh_arrivee=self.j(3), gh_depart=self.j(4))
        r = self.suivre("appliquer")
        self.assertEqual((r.status_code, r.json()["chambre_prise"]), (400, True))
        self.o.refresh_from_db()
        self.assertEqual(self.o.date_arrivee.isoformat(), self.j(0))
        self.assertEqual(self.suivre("appliquer", piece=self.p2.pk).json()["lieu"], "S1-2")
        self.assertIn("Chambre : S1-1 → S1-2", self.recus(self.expat_user)[-1].message)

    def test_garder_les_dates_ne_derange_personne(self):
        self.modifier(gh_arrivee=self.j(2), gh_depart=self.j(4))
        SimpleNotification.objects.all().delete()
        self.assertEqual(self.suivre("garder").status_code, 200)
        self.assertEqual((self.ecarts(), SimpleNotification.objects.count()), ([], 0))
        self.modifier(gh_arrivee=self.j(1), gh_depart=self.j(4))            # un NOUVEAU changement se signale à nouveau
        self.assertEqual(len(self.ecarts()), 1)

    def test_dates_choisies_expres_par_l_admin_jamais_signalees(self):
        r = self.appel(self.gh, "patch", f"/api/guesthouse/occupations/{self.o.pk}/", {"date_depart": self.j(3)})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self.ecarts(), [])
        self.assertIn("Départ", self.recus(self.expat_user)[0].message)
        self.assertIn("séjour modifié", self.recus(self.prep)[0].titre)

    def test_sejour_d_avant_la_regle_lu_dans_l_historique(self):
        OccupationGH.objects.update(demande_vue=None)
        self.assertEqual(self.ecarts(), [])
        self.modifier(gh_arrivee=self.j(1), gh_depart=self.j(4))
        self.assertEqual(len(self.ecarts()), 1)

    def test_plus_de_logement_demande(self):
        self.modifier(transit_guesthouse=False)
        e, = self.ecarts()
        self.assertTrue(e["plus_besoin"])
        self.assertEqual(self.suivre("annuler").status_code, 200)
        self.o.refresh_from_db()
        self.assertEqual(self.o.statut, "annulee")
        self.assertIn("réservation annulée", self.recus(self.prep)[-1].titre)

    def test_annuler_refuse_si_le_logement_est_toujours_demande(self):
        self.modifier(gh_arrivee=self.j(1))
        self.assertEqual(self.suivre("annuler").status_code, 400)

    def test_voyage_deplace_par_le_centre_de_mobilite(self):
        v = Voyage.objects.create(personnel=self.expat, demande_origine=self.d, origine="Toronto", destination="Abidjan",
                                  date_depart=self.dans5, date_retour_prevue=self.dans8)
        self.assertEqual(self.ecarts(), [])
        v.date_depart = self.j(1)
        v.save()
        e, = self.ecarts()
        self.assertIn("Le voyage est maintenant le", e["voyage"])
        self.assertEqual(self.suivre("appliquer").status_code, 400)      # aucune date de chambre déduite
        self.assertEqual(self.suivre("garder").status_code, 200)
        self.assertEqual(self.ecarts(), [])

    def test_arrivee_lointaine_pas_de_notification_aux_preparateurs(self):
        self.o.date_arrivee, self.o.date_depart = datetime.date.today() + datetime.timedelta(days=60), datetime.date.today() + datetime.timedelta(days=62)
        self.o.save()
        self.appel(self.gh, "patch", f"/api/guesthouse/occupations/{self.o.pk}/", {"date_depart": (datetime.date.today() + datetime.timedelta(days=63)).isoformat()})
        self.assertEqual((len(self.recus(self.expat_user)), len(self.recus(self.prep))), (1, 0))

    def test_droits(self):
        self.modifier(gh_arrivee=self.j(1))
        for u in (self.expat_user, self.local_user, self.prep, self.camp):
            self.assertEqual(self.suivre("appliquer", u).status_code, 403, u.username)
        for u, code in ((self.expat_user, 200), (self.gh, 200), (self.super, 200), (self.local_user, 404), (self.prep, 404)):
            self.assertEqual(self.appel(u, "get", f"/api/demandes/{self.d.pk}/historique/").status_code, code, u.username)

    def test_historique_complet(self):
        self.modifier(gh_arrivee=self.j(2), gh_depart=self.j(4), numero_vol="AF 999")
        self.suivre("appliquer")
        r = self.appel(self.gh, "get", f"/api/demandes/{self.d.pk}/historique/").json()["lignes"]
        self.assertEqual((r[0]["titre"], r[0]["par"]), ("Demande d'origine", "Expat"))
        self.assertIn({"champ": "N° de vol", "valeur": "AF 357"}, r[0]["valeurs"])      # la demande initiale reste lisible
        ch = next(x for x in r if any(c["champ"] == "N° de vol" for c in x.get("changements", [])))
        self.assertIn({"champ": "N° de vol", "avant": "AF 357", "apres": "AF 999"}, ch["changements"])
        self.assertIn("Admingh", [p["nom"] for p in ch["prevenus"]])
        self.assertTrue(any(x["genre"] == "sejour" and x.get("changements") for x in r))
        # L'expatrié voit l'historique, pas la liste des personnes prévenues ni l'écart
        r = self.appel(self.expat_user, "get", f"/api/demandes/{self.d.pk}/historique/").json()
        self.assertNotIn("prevenus", r["lignes"][0])
        self.assertIsNone(r["ecart"])
        self.assertEqual(Demande.objects.count(), 1)
