"""Transferts aéroport ↔ Guest House et parcours complet (23/12/2026)."""
import datetime

from evenements.models import SimpleNotification
from evenements.signals import page_notification
from residences.models import Batiment, Personnel
from voyages.models import Voyage

from .models import OccupationGH, TransfertGH
from .tests import _compte
from .tests_sejours import BaseSejours


class TransfertsTests(BaseSejours):
    U = "/api/guesthouse/"

    def setUp(self):
        super().setUp()
        self.cu = _compte("chauffeur")
        self.ch_p = Personnel.objects.create(nom="Traore", prenom="Ali", telephone="0700", user=self.cu)

    def org(self, o, sens, **k):
        return self.c.post(self.U + "transferts/organiser/", {"sejours": [x.id for x in (o if isinstance(o, list) else [o])], "sens": sens, "chauffeur": self.ch_p.id, "vehicule": "Prado", **k}, format="json")

    def etape(self, t, e, user=None):
        self.c.force_authenticate(user or self.cu)
        r = self.c.post(f"{self.U}transferts/{t.id}/etape/", {"etape": e}, format="json")
        self.c.force_authenticate(self.gh)
        return r

    def etapes(self, p=None):
        l = self.c.get(self.U + "parcours/").json()["parcours"]
        x = next((x for x in l if x["personnel"] == (p or self.expat).id), None)
        return x and {e["cle"]: e for e in x["etapes"]}

    def notes(self, u):
        return list(SimpleNotification.objects.filter(user=u, titre__startswith="🚐").order_by("id").values_list("titre", "message"))

    def test_boucle_complete(self):
        """pays → aéroport → Guest House → camp → Guest House → aéroport → pays."""
        a = self.sejour("John", 0, 1, "prevue", personnel=self.expat, provenance="aeroport", vers="camp")
        e = self.etapes()
        self.assertEqual([(k, e[k]["action"]) for k in e if e[k]["action"]], [("vol_arrivee", "billet"), ("transfert_arrivee", "transfert"), ("vers_camp", "voyage")])
        # Le voyageur donne son billet
        self.c.force_authenticate(self.expat_user)
        r = self.c.post(self.U + "mon-billet/", {"sejour": a.id, "sens": "arrivee", "numero": "af 702", "date": self.d(-1), "heure": "17:40"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self.c.post(self.U + "transferts/organiser/", {}, format="json").status_code, 403)
        self.c.force_authenticate(self.gh)
        self.assertEqual(page_notification(self.notifs(self.gh)[-1].titre), "/parcours")
        self.assertEqual(self.org(a, "arrivee").status_code, 200)
        self.assertIn("vol AF 702", self.notes(self.cu)[0][1])
        self.assertIn("17:40", self.notes(self.expat_user)[0][1])
        self.assertIn("TRAORE", self.notes(self.expat_user)[0][1])
        t = TransfertGH.objects.get()
        self.c.force_authenticate(self.cu)
        self.assertEqual([(x["nom"], x["possible"]) for x in self.c.get(self.U + "mon-logement/").json()["courses"]], [("John", True)])
        self.assertEqual(self.etape(t, "en_route", self.local_user).status_code, 404)
        self.assertEqual(self.etape(t, "en_route").status_code, 200)
        self.assertEqual(self.etapes()["transfert_arrivee"]["etat"], "en_cours")
        self.assertEqual(self.etape(t, "fait").json()["avertissement"], "")
        a.refresh_from_db()
        self.assertEqual(a.statut, "en_cours")                                                     # déposé = arrivé dans sa chambre
        v = Voyage.objects.create(personnel=self.expat, origine="Abidjan", destination="Camp Roxgold Sango", date_depart=self.d(1), date_retour_prevue=self.d(1))
        self.assertEqual((self.etapes()["vers_camp"]["etat"], self.etapes()["guest_arrivee"]["etat"]), ("prevu", "en_cours"))
        Batiment.objects.create(residence="R-50", bloc="B", personnel=None, statut="Libre")
        OccupationGH.objects.filter(pk=a.pk).update(statut="terminee", date_depart=self.d(0))
        Voyage.objects.filter(pk=v.pk).update(statut="retour", date_depart=self.d(0))
        Batiment.objects.filter(residence="R-50").update(statut="Occupé", personnel=self.expat, date_arrivee=self.d(0))
        # Au retour
        Voyage.objects.create(personnel=self.expat, origine="Camp Roxgold Sango", destination="Abidjan", date_depart=self.d(20), date_retour_prevue=self.d(20))
        b = self.sejour("John", 20, 21, "prevue", personnel=self.expat, provenance="camp", vers="aeroport")
        e = self.etapes()
        self.assertEqual([e[k]["etat"] for k in e], ["fait", "fait", "fait", "fait", "en_cours", "prevu", "prevu", "a_organiser", "a_organiser"])
        self.assertEqual((e["camp"]["detail"], e["guest_depart"]["sejour"]), ("Chambre R-50", b.id))

    def test_depart_vers_aeroport_confirme_la_sortie(self):
        o = self.sejour("John", -2, 0, personnel=self.expat, provenance="camp", vers="aeroport", heure_depart=datetime.time(14, 0), vol_depart_numero="AF 703", vol_depart_date=self.d(0), vol_depart_heure=datetime.time(18, 0))
        self.org(o, "depart")
        t = TransfertGH.objects.get()
        self.assertIn("vol AF 703, embarquement à 18:00", self.notes(self.cu)[0][1])
        self.etape(t, "en_route")
        o.refresh_from_db()
        self.assertEqual(o.statut, "terminee")
        self.assertEqual(self.etapes()["transfert_depart"]["etat"], "en_cours")                    # parti de la chambre, pas encore déposé
        self.etape(t, "fait")
        self.assertEqual(self.etape(t, "fait").status_code, 200)                                   # double appui
        self.assertEqual(self.notifs(self.gh)[-1].message.count("John"), 1)

    def test_changement_previent_le_chauffeur(self):
        o = self.sejour("John", -1, 3, personnel=self.expat, provenance="camp", vers="aeroport")
        self.org(o, "depart", heure="10:00")
        n = len(self.notes(self.cu))
        self.assertEqual(n, 1)
        P = f"{self.U}occupations/{o.id}/"
        self.c.patch(P, {"notes": "x"}, format="json")
        self.assertEqual(len(self.notes(self.cu)), n)                                              # rien de changé pour lui
        self.c.patch(P, {"date_depart": self.d(4)}, format="json")
        self.c.patch(P, {"vol_depart_numero": "ET 935", "vol_depart_date": self.d(4)}, format="json")
        self.assertEqual([x[0] for x in self.notes(self.cu)[n:]], ["🚐 Transfert aéroport modifié"] * 2)
        self.assertIn("ET 935", self.notes(self.cu)[-1][1])
        self.assertEqual(self.c.patch(P, {"date_depart": self.d(5)}, format="json").status_code, 400)  # après l'embarquement
        self.assertEqual(self.etape(TransfertGH.objects.get(), "en_route").status_code, 400)       # pas avant le jour prévu
        self.c.patch(P, {"vers": "camp"}, format="json")
        self.assertEqual((TransfertGH.objects.count(), self.notes(self.cu)[-1][0]), (0, "🚐 Transfert aéroport annulé"))

    def test_une_voiture_plusieurs_personnes_et_refus(self):
        a = self.sejour("John", 1, 3, "prevue", personnel=self.expat, provenance="aeroport")
        b = self.sejour("Ana", 1, 3, "prevue", ch=1, provenance="aeroport")
        c = self.sejour("Bob", 1, 3, "prevue", ch=2, provenance="camp")
        self.assertEqual(self.org([a, c], "arrivee").status_code, 400)
        self.assertEqual(TransfertGH.objects.count(), 0)                                           # tout ou rien
        self.assertEqual(self.org(a, "arrivee", chauffeur="").status_code, 400)
        self.assertEqual(self.org([a, b], "arrivee").status_code, 200)
        l = self.c.get(self.U + "transferts/").json()["transferts"]
        self.assertEqual({(x["nom"], x["statut"]) for x in l}, {("John", "organise"), ("Ana", "organise")})
        self.assertEqual(self.org(a, "arrivee", retirer=True).status_code, 200)
        self.assertEqual(TransfertGH.objects.count(), 1)

    def test_chambre_encore_occupee_le_trajet_est_quand_meme_fait(self):
        self.sejour("Avant", -5, 0)
        o = self.sejour("John", 0, 3, "prevue", personnel=self.expat, provenance="aeroport")
        self.org(o, "arrivee")
        r = self.etape(TransfertGH.objects.get(), "fait")
        self.assertEqual((r.status_code, "occupe encore" in r.json()["avertissement"]), (200, True))
        o.refresh_from_db()
        self.assertEqual((o.statut, TransfertGH.objects.get().statut), ("prevue", "fait"))

    def test_billet_repris_de_la_demande(self):
        d = self.creer_demande_voyage(self.expat_user, transit_guesthouse=True, numero_vol="AC 880", gh_arrivee=self.dans5, gh_depart=self.dans8)
        type(d).objects.filter(pk=d.pk).update(donnees={**d.donnees, "destination": "Camp Roxgold Sango"})
        self.c.force_authenticate(self.gh)
        r = self.c.post(f"{self.U}demandes/{d.pk}/attribuer/", {"piece": self.ch[0].id}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()["provenance"], r.json()["vers"]), ("aeroport", "camp"))
        e = self.etapes()
        self.assertEqual((e["vol_arrivee"]["numero_vol"], e["vol_arrivee"]["action"], e["transfert_arrivee"]["action"]), ("AC 880", "", "transfert"))

    def test_resident_navette_vers_le_camp(self):
        """Un résident va souvent au camp. Partir libère sa chambre ; au retour il faut lui en prévoir une."""
        o = self.sejour("John", -30, None, personnel=self.expat, type_resident="permanent")
        self.assertIsNone(self.etapes())                                                           # chez lui, rien à suivre
        aller = Voyage.objects.create(personnel=self.expat, origine="Abidjan", destination="Camp Roxgold Sango", date_depart=self.d(0), date_retour_prevue=self.d(0), batiment=Batiment.objects.create(residence="R-60", bloc="B"))
        etats = lambda: [(k, x["etat"]) for k, x in self.etapes().items()]
        self.assertEqual(etats(), [("guest_arrivee", "en_cours"), ("vers_camp", "prevu"), ("camp", "prevu")])
        aller.partir()
        aller.revenir()                                                                            # arrivé au camp
        o.refresh_from_db()
        self.assertEqual((o.statut, Batiment.objects.get(residence="R-60").personnel_id), ("terminee", self.expat.id))
        self.assertEqual(etats(), [("guest_arrivee", "fait"), ("vers_camp", "fait"), ("camp", "en_cours")])
        Voyage.objects.filter(pk=aller.pk).update(date_depart=self.d(-3))
        OccupationGH.objects.filter(pk=o.pk).update(date_depart=self.d(-3))
        retour = Voyage.objects.create(personnel=self.expat, origine="Camp Roxgold Sango", destination="Abidjan", date_depart=self.d(0), date_retour_prevue=self.d(0))
        self.assertEqual((etats()[-1], self.etapes()["guest_depart"]["action"]), (("guest_depart", "a_organiser"), "chambre"))
        retour.partir()
        retour.revenir()
        n = self.sejour("John", 0, None, personnel=self.expat, type_resident="permanent")
        self.assertIsNone(self.etapes())                                                           # revenu, logé : boucle finie
        Voyage.objects.create(personnel=self.expat, origine="Abidjan", destination="Camp Roxgold Sango", date_depart=self.d(5), date_retour_prevue=self.d(5))
        self.assertEqual((etats(), self.etapes()["guest_arrivee"]["sejour"]), ([("guest_arrivee", "en_cours"), ("vers_camp", "prevu"), ("camp", "prevu")], n.id))

    def test_sans_passer_par_le_camp(self):
        """Tout le monde ne passe pas par le camp : aucune étape du camp affichée."""
        o = self.sejour("John", 1, 3, "prevue", personnel=self.expat, provenance="aeroport", vers="aeroport")
        self.assertEqual(list(self.etapes()), ["vol_arrivee", "transfert_arrivee", "guest_arrivee", "transfert_depart", "vol_depart"])
        OccupationGH.objects.filter(pk=o.pk).update(vers="autre")
        self.assertEqual(list(self.etapes()), ["vol_arrivee", "transfert_arrivee", "guest_arrivee"])
        OccupationGH.objects.filter(pk=o.pk).update(vers="camp")
        self.assertEqual(len(self.etapes()), 9)

    def test_nombre_de_requetes_constant(self):
        def mesure():
            from django.db import connection
            from django.test.utils import CaptureQueriesContext
            with CaptureQueriesContext(connection) as q:
                self.assertEqual(self.c.get(self.U + "parcours/").status_code, 200)
            return len(q)
        self.sejour("John", 1, 3, "prevue", personnel=self.expat, provenance="aeroport")
        n = mesure()
        for i in range(2):
            p = Personnel.objects.create(nom=f"N{i}", prenom="P", est_expatrie=True)
            self.sejour(p.nom, 1, 3, "prevue", ch=i + 1, personnel=p, provenance="aeroport")
        self.assertEqual(mesure(), n)

    def test_annonce_48_h_avant_chaque_arrivee_et_depart(self):
        """24/12/2026 : l'arrivée ou le départ déclenche l'annonce, 48 h avant, une seule fois ; la date change = nouvelle annonce."""
        from django.utils import timezone
        from .transferts import annoncer_trajets
        midi = lambda n, h=12: timezone.make_aware(datetime.datetime.combine(self.d(n), datetime.time(h)))
        dites = lambda: [n.message for n in self.notifs(self.gh) if "Transfert, " in n.titre]
        o = self.sejour("John", 4, 9, "prevue", personnel=self.expat, provenance="aeroport", vers="camp", heure_arrivee=datetime.time(15, 0))
        self.sejour("Ana", 4, 9, "prevue", ch=1, provenance="camp", vers="camp")                   # pas d'aéroport : rien
        self.assertEqual((annoncer_trajets(midi(2, 14)), annoncer_trajets(midi(2, 15)), annoncer_trajets(midi(2, 16))), (0, 1, 0))
        self.assertIn("chercher à l'aéroport", dites()[0])
        self.assertEqual(self.notifs(self.gh)[-1].page, "/rotations?vue=aeroport")
        OccupationGH.objects.filter(pk=o.pk).update(date_arrivee=self.d(5))
        self.org(OccupationGH.objects.get(pk=o.pk), "arrivee")
        avant = len(self.notes(self.cu))
        self.assertEqual(annoncer_trajets(midi(3, 16)), 1)
        self.assertIn("Transfert organisé : ", dites()[-1])
        self.assertEqual((len(self.notes(self.cu)), self.notes(self.cu)[-1][0]), (avant + 1, "🚐 Transfert aéroport à venir"))      # le chauffeur aussi

    def test_arrivee_imprecise_ou_sans_chambre_jamais_oubliee(self):
        from .transferts import annoncer_trajets
        self.sejour("Bob", 1, None, "prevue")
        d = self.creer_demande_voyage(self.expat_user, transit_guesthouse=True, gh_arrivee=self.dans5, gh_depart=self.dans8)
        self.c.force_authenticate(self.gh)
        r = self.c.get(self.U + "transferts/").json()
        self.assertEqual(([(x["occupant"], x["sens"]) for x in r["a_preciser"]], [x["demande"] for x in r["sans_chambre"]]), ([("Bob", "arrivee")], [d.pk]))
        from django.utils import timezone
        self.assertEqual(annoncer_trajets(timezone.now()), 1)
        lundi = timezone.make_aware(datetime.datetime.combine(datetime.date.fromisoformat(self.dans5), datetime.time(9)))
        self.assertEqual((annoncer_trajets(lundi), annoncer_trajets(lundi)), (1, 0))
        self.assertIn("Attribuez d'abord sa chambre", self.notifs(self.gh)[-1].message)
