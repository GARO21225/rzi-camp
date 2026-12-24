"""Arrivées et départs confirmés (23/12/2026) : une chambre n'est jamais libérée par le seul passage de la date."""
import datetime
from unittest import mock

from django.core.cache import cache
from django.utils import timezone

from guesthouse.models import AppartementGH, BatimentGH, NiveauGH, OccupationGH, PieceGH, TypePieceGH
from guesthouse.tests import BaseGH
from maintenance.models import Incident


class BaseSejours(BaseGH):
    def setUp(self):
        super().setUp()
        self.c.force_authenticate(self.gh)
        self.j = timezone.localdate()
        self.b = BatimentGH.objects.create(code="GH", nom="GH")
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=self.b, numero=0), code="A1")
        t = TypePieceGH.objects.get(code="chambre")
        self.ch = [PieceGH.objects.create(appartement=a, code=f"A1-{i}", type_piece=t) for i in (1, 2, 3)]

    def d(self, n):
        return self.j + datetime.timedelta(days=n)

    def sejour(self, nom, arr, dep, statut="en_cours", ch=0, **k):
        return OccupationGH.objects.create(appartement=self.ch[ch].appartement, piece=self.ch[ch], occupant_nom=nom, date_arrivee=self.d(arr),
                                           date_depart=None if dep is None else self.d(dep), statut=statut, **k)

    def agir(self, o, action, date=None):
        return self.c.post(f"/api/guesthouse/occupations/{o.id}/{action}/", {"date": date.isoformat()} if date else {}, format="json")

    def libres(self, du, au):
        r = self.c.get(f"/api/guesthouse/chambres-libres/?du={self.d(du)}&au={self.d(au)}")
        return [c["code"] for c in r.json()["chambres"]]


class SejoursTests(BaseSejours):
    def test_depart_depasse_la_chambre_reste_bloquee(self):
        o = self.sejour("John", -10, -2)
        self.assertEqual(self.libres(0, 3), ["A1-2", "A1-3"])
        self.assertEqual(self.libres(1, 3), ["A1-1", "A1-2", "A1-3"])          # réservation à partir de demain : permise
        r = self.c.post("/api/guesthouse/occupations/", {"piece": self.ch[0].id, "occupant_nom": "Marie", "date_arrivee": self.d(0), "date_depart": self.d(4)}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("confirmez d'abord son départ", str(r.json()))
        l = {c["code"]: c for c in self.c.get("/api/guesthouse/residences/").json()["chambres"]}
        self.assertEqual((l["A1-1"]["etat"], l["A1-1"]["occupant"], l["A1-1"]["depart_depasse"]), ("occupe", "John", True))
        m = self.c.get(f"/api/guesthouse/batiments/{self.b.id}/maquette/").json()
        p = next(p for p in m["niveaux"][0]["appartements"][0]["pieces"] if p["code"] == "A1-1")
        self.assertEqual((p["etat_affiche"], p["occupants"][0]["occupant_nom"]), ("occupe", "John"))
        # départ confirmé à la date réelle → libre, dans l'historique
        self.assertEqual(self.agir(o, "partir", self.d(-1)).status_code, 200)
        o.refresh_from_db()
        self.assertEqual((o.statut, o.date_depart), ("terminee", self.d(-1)))
        self.assertIn("A1-1", self.libres(0, 3))
        self.assertIn("John", str(self.c.get("/api/guesthouse/historique/?type=sejour").json()))

    def test_jamais_confirme_arrive_ne_disparait_pas(self):
        """Les séjours « prévus » jamais passés « en cours » (boutons cachés jusqu'ici) bloquent aussi la chambre."""
        o = self.sejour("Ana", -5, -1, "prevue")
        self.assertNotIn("A1-1", self.libres(0, 0))
        self.assertEqual(self.agir(o, "partir").status_code, 200)

    def test_arrivee(self):
        ancien = self.sejour("Paul", -8, -1)
        o = self.sejour("Lea", 0, 5, "prevue")
        r = self.agir(o, "arriver")
        self.assertEqual((r.status_code, r.json()["error"]), (400, "Paul occupe encore la chambre A1-1 : confirmez d'abord son départ."))
        self.agir(ancien, "partir")
        self.assertEqual(self.agir(o, "arriver", self.d(1)).status_code, 400)        # futur
        self.assertEqual(self.agir(o, "arriver").json()["statut"], "en_cours")
        self.assertEqual(self.agir(o, "arriver").status_code, 400)                   # deux fois
        tot = self.sejour("Tom", 3, 6, "prevue", ch=1)                               # en avance : date réelle
        self.assertEqual(self.agir(tot, "arriver").json()["date_arrivee"], self.j.isoformat())

    def test_departs_refuses(self):
        self.assertEqual(self.agir(self.sejour("Futur", 2, 4, "prevue"), "partir").status_code, 400)
        o = self.sejour("Ivan", -3, 4, ch=1)
        for jour in (self.d(1), self.d(-4)):
            self.assertEqual(self.agir(o, "partir", jour).status_code, 400)
        self.assertEqual(self.c.post(f"/api/guesthouse/occupations/{o.id}/partir/", {"date": "demain"}, format="json").status_code, 400)
        self.assertEqual(self.c.patch(f"/api/guesthouse/occupations/{o.id}/", {"statut": "terminee"}, format="json").status_code, 400)
        self.assertEqual(self.agir(o, "partir").json()["date_depart"], self.j.isoformat())       # départ anticipé
        self.assertEqual(self.agir(o, "partir").status_code, 400)
        self.c.force_authenticate(self.camp)
        self.assertEqual(self.agir(self.sejour("X", -1, 1, ch=2), "partir").status_code, 403)

    def test_prolonger(self):
        o = self.sejour("Rita", -5, -1)
        self.sejour("Suivant", 6, 9, "prevue")
        url = f"/api/guesthouse/occupations/{o.id}/"
        self.assertEqual(self.c.patch(url, {"date_depart": self.d(3)}, format="json").status_code, 200)
        self.assertEqual(self.c.patch(url, {"date_depart": self.d(7)}, format="json").status_code, 400)

    def test_rapport_meme_taux_que_le_tableau_de_bord(self):
        """Départ dépassé et chambre en panne occupée comptent comme occupées ; un départ non confirmé n'est pas un départ."""
        self.sejour("Dépassé", -10, -2)
        self.sejour("En panne", -3, 5, ch=1)
        Incident.objects.create(titre="clim", description="d", categorie="p", residence="A1-2", auteur=self.gh)
        import re
        h = re.sub(r"<[^>]+>", " ", self.c.get("/api/guesthouse/rapport/?gh_jours=30").json()["html"])
        self.assertIn("67 %", h)
        self.assertRegex(re.sub(r"\s+", " ", h), r"0 Départs 13 Nuitées")      # 10 nuits (encore là) + 3

    def test_rappel_quotidien_une_seule_fois(self):
        from guesthouse import sejours
        self.sejour("Dépassé", -10, -2)
        self.sejour("Absent", -1, 5, "prevue", ch=1)
        self.sejour("Normal", -1, 5, ch=2)
        cache.clear()
        matin = timezone.localtime().replace(hour=9)
        with mock.patch.object(sejours.timezone, "localtime", return_value=matin.replace(hour=7)):
            self.assertEqual(sejours.rappeler_confirmations(), 0)
        with mock.patch.object(sejours.timezone, "localtime", return_value=matin):
            self.assertEqual((sejours.rappeler_confirmations(), sejours.rappeler_confirmations()), (1, 0))
        n = self.notifs(self.gh)[-1]
        self.assertIn("Dépassé, A1-1", n.message)
        self.assertIn("Absent, A1-2", n.message)
        self.assertNotIn("Normal", n.message)

    def test_renommer_garde_l_historique(self):
        """« F4 devient F3 » : les chambres suivent, la maintenance et les demandes aussi ; tout ou rien."""
        o = self.sejour("John", -2, 5)
        a = self.ch[0].appartement
        Incident.objects.create(titre="Fuite", residence="A1-1")
        Incident.objects.create(titre="Porte", residence="A1")
        r = self.c.patch(f"/api/guesthouse/appartements/{a.id}/", {"code": "f3"}, format="json")
        self.assertEqual((r.status_code, r.json()["code"]), (200, "F3"))
        self.assertEqual(sorted(PieceGH.objects.values_list("code", flat=True)), ["F3-1", "F3-2", "F3-3"])
        self.assertEqual(sorted(Incident.objects.values_list("residence", flat=True)), ["F3", "F3-1"])
        l = {c["code"]: c for c in self.c.get("/api/guesthouse/residences/").json()["chambres"]}
        self.assertEqual(l["F3-1"]["occupant"], "John")
        # un code déjà pris : refus, rien ne change
        b = AppartementGH.objects.create(niveau=a.niveau, code="F4")
        PieceGH.objects.create(appartement=b, code="F9-1", type_piece=self.ch[0].type_piece)
        self.assertEqual(self.c.patch(f"/api/guesthouse/appartements/{a.id}/", {"code": "F4"}, format="json").status_code, 400)
        self.assertEqual(self.c.patch(f"/api/guesthouse/appartements/{a.id}/", {"code": "F9"}, format="json").status_code, 400)
        a.refresh_from_db()
        self.assertEqual((a.code, PieceGH.objects.filter(code__startswith="F3-").count(), o.piece.pk), ("F3", 3, self.ch[0].pk))


class UnSeulLieuTests(BaseSejours):
    """Edgar, 23/12/2026 : « il ne peut pas être dans les 2 coins à la fois »."""

    def setUp(self):
        super().setUp()
        from django.contrib.auth.models import User
        from residences.models import Batiment, OccupationHistory, ResidentPrincipal
        self.chef = User.objects.create_superuser("chef_lieu", "", "x")
        self.r = Batiment.objects.create(residence="R-90", bloc="B", personnel=self.expat, occupant="X", statut="Occupé", date_arrivee=self.d(-20))
        OccupationHistory.objects.create(batiment=self.r, personnel=self.expat, occupant_nom="X", date_arrivee=self.d(-20))
        ResidentPrincipal.objects.create(batiment=self.r, personnel=self.expat, date_debut=self.d(-20))

    def logement(self):
        self.c.force_authenticate(self.expat.user)
        r = self.c.get("/api/guesthouse/mon-logement/").json()
        self.c.force_authenticate(self.gh)
        return r["camp"] and (r["camp"]["chambre"], r["camp"]["occupee"]), [(s["chambre"], s["en_cours"]) for s in r["guest_house"]]

    def test_arrivee_guest_house_libere_le_camp(self):
        from evenements.models import SimpleNotification
        from residences.models import ResidentPrincipal
        o = self.sejour("X", 0, 3, "prevue", personnel=self.expat)
        self.assertEqual(self.logement(), (("R-90", True), [("A1-1", False)]))
        with self.captureOnCommitCallbacks(execute=True):
            r = self.agir(o, "arriver")
        self.assertEqual((r.status_code, r.json()["camp_libere"]), (200, ["R-90"]))
        self.r.refresh_from_db()
        h = self.r.historique.first()
        self.assertEqual((self.r.statut, self.r.personnel_id, h.date_depart), ("Libre", None, self.d(0)))
        self.assertTrue(ResidentPrincipal.objects.filter(personnel=self.expat, date_fin__isnull=True).exists())      # son droit reste
        self.assertEqual(self.logement(), (("R-90", False), [("A1-1", True)]))
        self.assertTrue(SimpleNotification.objects.filter(user=self.chef, titre="🏠 Chambre R-90 libérée").exists())
        # pas non plus dans deux chambres de la Guest House : on propose de le déplacer, comme au camp
        r = self.agir(self.sejour("X", 0, 3, "prevue", ch=1, personnel=self.expat), "arriver")
        self.assertEqual((r.status_code, r.json()["reaffectation_requise"], r.json()["ancienne_chambre"]), (409, True, "A1-1"))

    def test_saisie_directe_en_cours(self):
        r = self.c.post("/api/guesthouse/occupations/", {"piece": self.ch[0].id, "personnel": self.expat.id, "date_arrivee": self.d(0), "date_depart": self.d(4), "statut": "en_cours"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.r.refresh_from_db()
        self.assertEqual(self.r.statut, "Libre")

    def _au_camp(self, **k):
        self.c.force_authenticate(self.chef)
        return self.c.patch(f"/api/batiments/{self.r.id}/", {"statut": "Occupé", "personnel": self.expat.id, "date_arrivee": self.d(0).isoformat(), "confirm": "true", **k}, format="json")

    def test_installation_au_camp_clot_la_guest_house(self):
        from evenements.models import SimpleNotification
        from residences.models import Batiment
        Batiment.objects.filter(pk=self.r.pk).update(statut="Libre", personnel=None)
        o = self.sejour("X", -3, 5, personnel=self.expat)
        self.assertEqual(self._au_camp(date_arrivee=self.d(2).isoformat()).json()["guesthouse_liberee"], [])        # arrivée future : rien
        self.assertEqual(self.logement(), (("R-90", False), [("A1-1", True)]))
        Batiment.objects.filter(pk=self.r.pk).update(statut="Libre", personnel=None)
        r = self._au_camp()
        self.assertEqual((r.status_code, r.json()["guesthouse_liberee"]), (200, ["A1-1"]))
        o.refresh_from_db()
        self.assertEqual((o.statut, o.date_depart), ("terminee", self.d(0)))
        self.assertTrue(SimpleNotification.objects.filter(user=self.gh, titre__contains="Départ enregistré", message__contains="A1-1").exists())
        self.assertEqual(self.logement(), (("R-90", True), []))

    def test_retour_de_voyage_au_camp(self):
        from residences.models import Batiment
        from voyages.models import Voyage
        Batiment.objects.filter(pk=self.r.pk).update(statut="Libre", personnel=None)
        o = self.sejour("X", -1, 0, personnel=self.expat)
        v = Voyage.objects.create(personnel=self.expat, origine="Camp Roxgold Sango", destination="Abidjan", date_depart=self.d(0), date_retour_prevue=self.d(0), statut="en_voyage")
        v.revenir()
        o.refresh_from_db()
        self.assertEqual(o.statut, "en_cours")                                                                  # arrivé en ville, pas au camp
        v = Voyage.objects.create(personnel=self.expat, origine="Abidjan", destination="Camp Roxgold Sango", date_depart=self.d(0), date_retour_prevue=self.d(0), statut="en_voyage")
        v.revenir()
        o.refresh_from_db()
        self.r.refresh_from_db()
        self.assertEqual((o.statut, self.r.personnel_id), ("terminee", self.expat.id))

    def test_anciens_doublons_signales_jamais_corriges_seuls(self):
        from evenements.models import SimpleNotification
        from guesthouse.sejours import rappeler_confirmations
        self.sejour("X", -3, 5, personnel=self.expat)
        self.assertEqual(self.logement(), (("R-90", False), [("A1-1", True)]))                                 # la plus récente arrivée
        cache.clear()
        with mock.patch("django.utils.timezone.localtime", return_value=timezone.localtime().replace(hour=9)):
            self.assertEqual(rappeler_confirmations(), 1)
        self.assertIn("Enregistrés à la fois ici et au camp (1)", SimpleNotification.objects.filter(user=self.gh).latest("id").message)
        self.r.refresh_from_db()
        self.assertEqual(self.r.statut, "Occupé")
