"""Scénarios de validation de l'extension Guest House (cahier des charges § 8 + jumeau numérique)."""
import datetime

from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIClient

from evenements.models import SimpleNotification
from maintenance.models import Incident
from residences.models import Demande, Personnel
from voyages.models import Voyage

from .horaires import arrivee_estimee
from .models import AppartementGH, BatimentGH, NiveauGH, OccupationGH, PieceGH, TypePieceGH

GH = "🏨 Guest House"


def _compte(username, role=None, staff=False):
    u = User.objects.create_user(username, password="x", first_name=username.title(), is_staff=staff)
    if role:
        u.profile.role = role
        u.profile.save(update_fields=["role"])
    return u


class BaseGH(TestCase):
    def setUp(self):
        self.c = APIClient()
        self.super = _compte("superadmin", "admin", staff=True)
        self.camp = _compte("admincamp", "admin_camp", staff=True)
        self.gh = _compte("admingh", "admin_guesthouse")
        self.expat_user = _compte("expat")
        self.expat = Personnel.objects.create(nom="Smith", prenom="John", societe="ROXGOLD", est_expatrie=True,
                                              pays_origine="Canada", user=self.expat_user)
        self.local_user = _compte("local")
        Personnel.objects.create(nom="Kone", prenom="Awa", societe="ROXGOLD", user=self.local_user)
        # Toujours un lundi (≥ J+5) puis le mercredi suivant : certains trajets ne circulent que
        # lundi / mercredi / vendredi — sans ça le test échouait les jours où J+5 tombait un samedi.
        j5 = datetime.date.today() + datetime.timedelta(days=5)
        lundi = j5 + datetime.timedelta(days=(7 - j5.weekday()) % 7)
        self.dans5 = lundi.isoformat()
        self.dans8 = (lundi + datetime.timedelta(days=2)).isoformat()

    def notifs(self, user):
        return list(SimpleNotification.objects.filter(user=user, titre__startswith=GH).order_by("id"))

    def creer_demande_voyage(self, user, **don):
        self.c.force_authenticate(user)
        donnees = {"origine": "Toronto", "destination": "Abidjan", "motif": "rotation",
                   "heure_embarquement": "18:30", "lieu_embarquement": "Aéroport Pearson",
                   "fuseau_embarquement": "America/Toronto", "duree_trajet_min": 720, "numero_vol": "AF 357"}
        donnees.update(don)
        r = self.c.post("/api/demandes/", {"type_demande": "voyage", "date_debut_souhaitee": self.dans5,
                                           "date_fin_souhaitee": self.dans8, "donnees": donnees}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return Demande.objects.get(pk=r.data["id"])


class PannesMemeCodeTests(BaseGH):
    """Edgar, 25/12/2026 : « guest house maintenance, ça affiche les résidences du camp ». « A1 » existe des deux côtés."""
    def setUp(self):
        super().setUp()
        from residences.models import Batiment
        b = BatimentGH.objects.create(code="GH", nom="GH")
        self.apt = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=b, numero=0), code="A1")
        self.ch = PieceGH.objects.create(appartement=self.apt, code="A1-1", type_piece=TypePieceGH.objects.get(code="chambre"))
        Batiment.objects.create(residence="A1", bloc="Bloc_A1", statut="Libre")

    def declarer(self, user, residence, espace=None):
        self.c.force_authenticate(user)
        user.espace = espace
        r = self.c.post("/api/incidents/", {"titre": f"{residence} {espace or user.username}", "description": "x", "categorie": "Plomberie", "residence": residence}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return Incident.objects.latest("id")

    def liste(self, user, espace=None):
        self.c.force_authenticate(user)
        user.espace = espace
        r = self.c.get("/api/incidents/").json()
        n = self.c.get("/api/incidents/stats-sql/").json()["total"]
        titres = sorted(i["titre"] for i in (r["results"] if "results" in r else r))
        self.assertEqual(n, len(titres))      # compteurs et liste disent la même chose
        return titres

    def test_chaque_site_a_ses_pannes(self):
        self.declarer(self.super, "A1", "camp")
        self.declarer(self.super, "A1", "guesthouse")
        self.declarer(self.gh, "A1-1")
        self.assertEqual(self.liste(self.super, "guesthouse"), ["A1 guesthouse", "A1-1 admingh"])
        self.assertEqual(self.liste(self.gh), ["A1 guesthouse", "A1-1 admingh"])
        self.assertEqual(self.liste(self.super, "camp"), ["A1 camp"])
        self.assertEqual(self.liste(self.camp), ["A1 camp"])
        i = Incident.objects.get(titre="A1 camp")
        self.c.force_authenticate(self.gh)
        self.assertIn(self.c.post(f"/api/incidents/{i.id}/annuler/", {"raison": "x"}, format="json").status_code, (403, 404))
        self.assertEqual([x["titre"] for x in self.c.get(f"/api/guesthouse/appartements/{self.apt.id}/fiche/").json()["incidents"]].count("A1 camp"), 0)

    def test_un_resident_declare_la_ou_il_dort(self):
        self.assertFalse(self.declarer(self.expat_user, "A1").guesthouse)
        OccupationGH.objects.create(personnel=self.expat, occupant_nom="J", appartement=self.apt, piece=self.ch, date_arrivee=datetime.date.today(), statut="en_cours")
        u = User.objects.get(pk=self.expat_user.pk)
        self.assertTrue(self.declarer(u, "A1").guesthouse)

    def test_historique_montre_le_warehouse(self):
        from guesthouse.models import ArticleStockGH
        from guesthouse.warehouse import enregistrer
        a = ArticleStockGH.objects.create(nom="Savon", unite="pièce")
        enregistrer(a.pk, "entree", 10, self.gh)
        self.c.force_authenticate(self.gh)
        self.assertEqual([x["titre"] for x in self.c.get("/api/guesthouse/historique/?type=stock").json()["lignes"]], ["Savon · +10 pièce"])


class EvenementsGuestHouseTests(BaseGH):
    def test_l_espace_guest_house_ne_compte_pas_les_evenements_du_camp(self):
        """Edgar, 25/12/2026 : « on totalise 7 or il n'y en a eu aucun »."""
        from django.utils import timezone
        from evenements.models import Evenement
        hier = timezone.now() - datetime.timedelta(days=1)
        camp = Evenement.objects.create(titre="Barbecue du camp", date_debut=hier, statut="termine")

        def titres(user, espace=None, url="/api/evenements/"):
            self.c.force_authenticate(user)
            user.espace = espace
            r = self.c.get(url).json()
            return [e["titre"] for e in (r["results"] if "results" in r else r["lignes"])]
        self.assertEqual((titres(self.super, "guesthouse"), titres(self.gh)), ([], []))
        self.assertEqual((titres(self.super, "camp"), titres(self.local_user)), (["Barbecue du camp"],) * 2)
        self.c.force_authenticate(self.super)
        self.super.espace = "guesthouse"
        r = self.c.post("/api/evenements/", {"titre": "Pot de départ", "date_debut": hier.isoformat(), "notifier_residents": False}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((titres(self.super, "guesthouse"), titres(self.super, "camp")), (["Pot de départ"], ["Barbecue du camp"]))
        self.assertEqual(titres(self.gh, url="/api/guesthouse/historique/?type=evenement"), ["Pot de départ"])
        camp.scanneurs.add(self.gh)                      # désigné pour scanner : il le voit
        self.assertEqual(sorted(titres(self.gh)), ["Barbecue du camp", "Pot de départ"])


class NotificationsGuestHouseTests(BaseGH):
    def test_nouvelle_demande_de_voyage_expatrie_previent_l_admin_guest_house(self):
        self.creer_demande_voyage(self.expat_user)
        n = self.notifs(self.gh)
        self.assertEqual(len(n), 1)
        self.assertIn("nouvelle demande de voyage", n[0].titre)
        self.assertIn("AF 357", n[0].message)
        self.assertIn("18:30", n[0].message)
        self.assertIn("Arrivée estimée", n[0].message)
        self.assertEqual(self.notifs(self.camp), [])       # Admin Camp : jamais les notifications Guest House
        self.assertEqual(self.notifs(self.super), [])      # Super Admin : déjà prévenu par « 📋 Nouvelle demande »
        self.assertTrue(SimpleNotification.objects.filter(user=self.super, titre__startswith="📋").exists())

    def test_demande_d_un_non_expatrie_ne_previent_pas_la_guest_house(self):
        self.creer_demande_voyage(self.local_user)
        self.assertEqual(self.notifs(self.gh), [])

    def test_modification_des_dates_et_de_l_heure_previent_et_reste_tracee(self):
        d = self.creer_demande_voyage(self.expat_user)
        r = self.c.patch(f"/api/demandes/{d.id}/", {
            "date_debut_souhaitee": (datetime.date.fromisoformat(self.dans5) + datetime.timedelta(days=1)).isoformat(),
            "donnees": dict(d.donnees, heure_embarquement="21:15")}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        n = self.notifs(self.gh)[-1]
        self.assertIn("modifiée", n.titre)
        self.assertIn("Heure d'embarquement : 18:30 → 21:15", n.message)
        self.assertIn("Date de départ / d'arrivée", n.message)
        # Les admins du camp qui valident sont prévenus aussi (notification ordinaire, pas Guest House)
        self.assertTrue(SimpleNotification.objects.filter(user=self.camp, titre__startswith="✏️ Demande modifiée").exists())
        self.assertEqual(self.notifs(self.camp), [])
        self.assertEqual(Demande.history.filter(id=d.id, history_type="~").count(), 1)
        # …et la modification apparaît dans le tableau de bord Guest House
        self.c.force_authenticate(self.gh)
        t = self.c.get("/api/guesthouse/tableau/").data
        self.assertTrue(any(m["genre"] == "demande" for m in t["modifications"]))

    def test_demande_traitee_ne_peut_plus_etre_modifiee(self):
        d = self.creer_demande_voyage(self.expat_user)
        Demande.objects.filter(pk=d.pk).update(statut="validee")
        r = self.c.patch(f"/api/demandes/{d.id}/", {"message_demandeur": "changé"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_un_autre_utilisateur_ne_peut_pas_modifier(self):
        d = self.creer_demande_voyage(self.expat_user)
        self.c.force_authenticate(self.local_user)
        r = self.c.patch(f"/api/demandes/{d.id}/", {"message_demandeur": "x"}, format="json")
        self.assertIn(r.status_code, (403, 404))

    def test_modification_respecte_le_delai_de_48h(self):
        d = self.creer_demande_voyage(self.expat_user)
        demain = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
        r = self.c.patch(f"/api/demandes/{d.id}/", {"date_debut_souhaitee": demain}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_demande_d_hebergement_creee_puis_modifiee(self):
        self.c.force_authenticate(self.expat_user)
        r = self.c.post("/api/demandes/", {"type_demande": "reservation_residence", "date_debut_souhaitee": self.dans5,
                                           "date_fin_souhaitee": self.dans8, "donnees": {"hebergement": "guesthouse"}},
                        format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIn("hébergement", self.notifs(self.gh)[-1].titre)
        r = self.c.patch(f"/api/demandes/{r.data['id']}/", {"date_fin_souhaitee": self.dans5}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertIn("Date de fin", self.notifs(self.gh)[-1].message)

    def test_annulation_suit_le_circuit_existant_et_previent(self):
        d = self.creer_demande_voyage(self.expat_user)
        r = self.c.post(f"/api/demandes/{d.id}/annuler/")
        self.assertEqual(r.status_code, 200)
        d.refresh_from_db()
        self.assertEqual(d.statut, "annulee")
        self.assertIn("annulée", self.notifs(self.gh)[-1].titre)

    def test_sans_admin_guest_house_la_modification_va_aux_super_admins(self):
        self.gh.profile.role = "agent"
        self.gh.profile.save()
        d = self.creer_demande_voyage(self.expat_user)
        self.c.patch(f"/api/demandes/{d.id}/", {"message_demandeur": "nouveau"}, format="json")
        # Super Admin déjà prévenu par « ✏️ Demande modifiée » : pas de second message identique.
        self.assertEqual(self.notifs(self.super), [])
        self.assertTrue(SimpleNotification.objects.filter(user=self.super, titre__startswith="✏️").exists())

    def test_voyage_modifie_par_l_admin_previent_la_guest_house(self):
        v = Voyage.objects.create(personnel=self.expat, destination="Camp Roxgold Sango", origine="Abidjan",
                                  date_depart=self.dans5, date_retour_prevue=self.dans8)
        self.c.force_authenticate(self.camp)
        r = self.c.patch(f"/api/voyages/{v.id}/", {"heure_depart": "07:45", "point_rdv": "Gare routière"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        n = self.notifs(self.gh)[-1]
        self.assertIn("voyage modifié", n.titre)
        self.assertIn("Lieu d'embarquement : — → Gare routière", n.message)
        r = self.c.post(f"/api/voyages/{v.id}/annuler/")
        self.assertIn("voyage annulé", self.notifs(self.gh)[-1].titre)

    def test_nouvelle_demande_proche_d_un_voyage_prevu_est_signalee(self):
        Voyage.objects.create(personnel=self.expat, destination="Abidjan", origine="Camp Roxgold Sango",
                              date_depart=self.dans8, date_retour_prevue=self.dans8)
        self.creer_demande_voyage(self.expat_user)
        self.assertIn("changement de programme", self.notifs(self.gh)[-1].titre)


class PerimetresTests(BaseGH):
    def test_acces_au_module(self):
        for u, attendu in ((self.super, 200), (self.gh, 200), (self.camp, 403), (self.expat_user, 403)):
            self.c.force_authenticate(u)
            self.assertEqual(self.c.get("/api/guesthouse/tableau/").status_code, attendu, u.username)

    def test_profil_expose_les_perimetres(self):
        self.c.force_authenticate(self.camp)
        p = self.c.get("/api/auth/me/").data["profile"]
        self.assertFalse(p["super_admin"])
        self.assertFalse(p["acces_guesthouse"])
        self.c.force_authenticate(self.super)
        p = self.c.get("/api/auth/me/").data["profile"]
        self.assertTrue(p["super_admin"] and p["acces_guesthouse"])

    def test_seul_le_super_admin_attribue_un_role_d_administration(self):
        cible = _compte("cible")
        p = Personnel.objects.create(nom="C", prenom="Ible", societe="X", user=cible)
        self.c.force_authenticate(self.camp)
        for role in ("admin_guesthouse", "admin"):
            self.assertEqual(self.c.post(f"/api/admin/users/{cible.id}/role/", {"role": role}, format="json").status_code, 403)
            self.assertEqual(self.c.patch(f"/api/personnel/{p.id}/assigner_role/", {"role": role}, format="json").status_code, 403)
        # un Admin Camp ne peut pas non plus rétrograder un Super Admin
        self.assertEqual(self.c.post(f"/api/admin/users/{self.super.id}/role/", {"role": "agent"}, format="json").status_code, 403)
        # rôles métier ordinaires : inchangé
        self.assertEqual(self.c.post(f"/api/admin/users/{cible.id}/role/", {"role": "technicien"}, format="json").status_code, 200)
        self.c.force_authenticate(self.super)
        self.assertEqual(self.c.post(f"/api/admin/users/{cible.id}/role/", {"role": "admin_guesthouse"}, format="json").status_code, 200)

    def test_admin_camp_recoit_is_staff_admin_guest_house_non(self):
        cible = _compte("cible2")
        p = Personnel.objects.create(nom="C", prenom="Ible", societe="X", user=cible)
        self.c.force_authenticate(self.super)
        r = self.c.patch(f"/api/personnel/{p.id}/assigner_role/", {"role": "admin_camp"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        cible.refresh_from_db()
        self.assertTrue(cible.is_staff)
        r = self.c.patch(f"/api/personnel/{p.id}/assigner_role/", {"role": "admin_guesthouse"}, format="json")
        cible.refresh_from_db()
        self.assertFalse(cible.is_staff)

    def test_super_admin_voit_toujours_toutes_les_demandes(self):
        self.creer_demande_voyage(self.expat_user)
        self.c.force_authenticate(self.super)
        r = self.c.get("/api/demandes/")
        data = r.data.get("results", r.data)
        self.assertEqual(len(data), 1)


class JumeauNumeriqueTests(BaseGH):
    def setUp(self):
        super().setUp()
        self.c.force_authenticate(self.gh)
        self.b = self.c.post("/api/guesthouse/batiments/", {"code": "GH1", "nom": "Guest House"}, format="json").data
        self.n2 = self.c.post("/api/guesthouse/niveaux/", {"batiment": self.b["id"], "numero": 2}, format="json").data
        self.chambre = TypePieceGH.objects.get(code="chambre")

    def test_crud_appartement_et_pieces_puis_maquette(self):
        a = self.c.post("/api/guesthouse/appartements/", {"niveau": self.n2["id"], "code": "a201",
                                                          "equipements": "Climatiseur, TV"}, format="json")
        self.assertEqual(a.status_code, 201, a.content)
        self.assertEqual(a.data["code"], "A201")
        self.assertEqual(a.data["equipements"], ["Climatiseur", "TV"])
        p = self.c.post("/api/guesthouse/pieces/", {"appartement": a.data["id"], "type_piece": self.chambre.id,
                                                    "code": "A201-C1"}, format="json")
        self.assertEqual(p.status_code, 201, p.content)
        salon = TypePieceGH.objects.get(code="salon")
        self.c.post("/api/guesthouse/pieces/", {"appartement": a.data["id"], "type_piece": self.chambre.id, "code": "A201-C2"}, format="json")
        self.c.post("/api/guesthouse/pieces/", {"appartement": a.data["id"], "type_piece": salon.id, "code": "A201-S"}, format="json")
        # capacité = nombre de chambres (le salon ne compte pas)
        self.assertEqual(self.c.get(f"/api/guesthouse/appartements/{a.data['id']}/").data["capacite"], 2)
        # même identifiant interdit entre appartement et pièce (sert à la maintenance)
        r = self.c.post("/api/guesthouse/pieces/", {"appartement": a.data["id"], "type_piece": self.chambre.id,
                                                    "code": "A201"}, format="json")
        self.assertEqual(r.status_code, 400)
        # la géométrie ne passe PAS par la modification métier…
        self.c.patch(f"/api/guesthouse/appartements/{a.data['id']}/", {"geometrie": {"x": 1}}, format="json")
        self.assertIsNone(AppartementGH.objects.get(pk=a.data["id"]).geometrie)
        # …mais par l'action de modélisation
        g = self.c.patch(f"/api/guesthouse/appartements/{a.data['id']}/geometrie/",
                         {"geometrie": {"x": 0, "y": 0, "largeur": 9, "profondeur": 7}, "ref_modele_3d": "IfcSpace_A201"},
                         format="json")
        self.assertEqual(g.status_code, 200, g.content)
        bad = self.c.patch(f"/api/guesthouse/appartements/{a.data['id']}/geometrie/",
                           {"geometrie": {"x": 0, "y": 0, "largeur": -1, "profondeur": 7}}, format="json")
        self.assertEqual(bad.status_code, 400)
        m = self.c.get(f"/api/guesthouse/batiments/{self.b['id']}/maquette/").data
        apt = m["niveaux"][0]["appartements"][0]
        self.assertEqual(apt["etat_affiche"], "disponible")
        self.assertEqual(apt["pieces"][0]["code"], "A201-C1")
        self.assertEqual(apt["ref_modele_3d"], "IfcSpace_A201")

    def test_etats_reels_occupation_et_maintenance(self):
        from maintenance.models import Incident
        apt = AppartementGH.objects.create(niveau_id=self.n2["id"], code="A202")
        piece = PieceGH.objects.create(appartement=apt, type_piece=self.chambre, code="A202-C1")
        PieceGH.objects.create(appartement=apt, type_piece=self.chambre, code="A202-C2")
        OccupationGH.objects.create(appartement=apt, piece=piece, occupant_nom="John Smith",
                                    date_arrivee=datetime.date.today(), statut="en_cours")
        m = self.c.get(f"/api/guesthouse/batiments/{self.b['id']}/maquette/").data
        a = m["niveaux"][0]["appartements"][0]
        # 1 chambre occupée sur 2 : appartement « partiel », une place libre
        self.assertEqual((a["etat_affiche"], a["capacite"], a["chambres_libres"]), ("partiel", 2, 1))
        Incident.objects.create(titre="Fuite", description="x", categorie="Plomberie", residence="A202-C1", bloc="GH1")
        f = self.c.get(f"/api/guesthouse/pieces/{piece.id}/fiche/").data
        self.assertEqual(f["etat_affiche"], "maintenance")
        self.assertEqual(f["incidents"][0]["titre"], "Fuite")
        self.assertTrue(f["historique"])

    def test_une_personne_par_chambre_et_seulement_dans_une_chambre(self):
        apt = AppartementGH.objects.create(niveau_id=self.n2["id"], code="A203")
        ch = PieceGH.objects.create(appartement=apt, type_piece=self.chambre, code="A203-C1")
        salon = PieceGH.objects.create(appartement=apt, type_piece=TypePieceGH.objects.get(code="salon"), code="A203-S")
        base = {"piece": ch.id, "occupant_nom": "X", "date_arrivee": self.dans5, "date_depart": self.dans8}
        r = self.c.post("/api/guesthouse/occupations/", base, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data["appartement"], apt.id)
        self.assertEqual(self.c.post("/api/guesthouse/occupations/", dict(base, occupant_nom="Y"), format="json").status_code, 400)
        self.assertEqual(self.c.post("/api/guesthouse/occupations/", dict(base, piece=salon.id), format="json").status_code, 400)
        sans = {"appartement": apt.id, "occupant_nom": "Z", "date_arrivee": self.dans5}
        self.assertEqual(self.c.post("/api/guesthouse/occupations/", sans, format="json").status_code, 400)

    def test_suppression_logique_si_historique(self):
        apt = AppartementGH.objects.create(niveau_id=self.n2["id"], code="A204")
        OccupationGH.objects.create(appartement=apt, occupant_nom="X", date_arrivee=datetime.date.today(), statut="terminee")
        r = self.c.delete(f"/api/guesthouse/appartements/{apt.id}/")
        self.assertTrue(r.data["archive"])
        self.assertTrue(AppartementGH.objects.filter(pk=apt.id, actif=False).exists())
        vide = AppartementGH.objects.create(niveau_id=self.n2["id"], code="A205")
        self.assertEqual(self.c.delete(f"/api/guesthouse/appartements/{vide.id}/").status_code, 204)
        self.assertEqual(self.c.delete(f"/api/guesthouse/niveaux/{self.n2['id']}/").status_code, 409)

    def test_attribution_depuis_une_demande_puis_annulation(self):
        apt = AppartementGH.objects.create(niveau_id=self.n2["id"], code="A206")
        ch = PieceGH.objects.create(appartement=apt, type_piece=self.chambre, code="A206-C1")
        d = Demande.objects.create(type_demande="reservation_residence", demandeur=self.expat_user,
                                   date_debut_souhaitee=self.dans5, date_fin_souhaitee=self.dans8,
                                   donnees={"hebergement": "guesthouse"})
        r = self.c.post(f"/api/guesthouse/demandes/{d.id}/attribuer/", {"piece": ch.id}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        # attribuer = valider (statut, traité par, chambre, notification au demandeur)
        d.refresh_from_db()
        self.assertEqual((d.statut, d.traite_par, d.residence_attribuee), ("validee", self.gh, "A206-C1"))
        self.assertTrue(SimpleNotification.objects.filter(user=self.expat_user, titre__icontains="Validée").exists())
        t = self.c.get("/api/guesthouse/tableau/").data
        self.assertEqual(t["compteurs"]["a_preparer"], 1)
        self.assertTrue(t["demandes_hebergement"][0]["attribuee"])
        # Demande encore en attente avec un séjour déjà prévu : son annulation annule le séjour
        ch2 = PieceGH.objects.create(appartement=apt, type_piece=self.chambre, code="A206-C2")
        d2 = Demande.objects.create(type_demande="reservation_residence", demandeur=self.expat_user,
                                    date_debut_souhaitee=self.dans5, date_fin_souhaitee=self.dans8)
        r = self.c.post("/api/guesthouse/occupations/", {"piece": ch2.id, "occupant_nom": "John Smith", "demande": d2.id,
                                                         "date_arrivee": self.dans5, "date_depart": self.dans8}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.c.force_authenticate(self.expat_user)
        self.assertEqual(self.c.post(f"/api/demandes/{d.id}/annuler/").status_code, 400)   # déjà validée : règle existante
        self.c.post(f"/api/demandes/{d2.id}/annuler/")
        self.assertEqual(OccupationGH.objects.get(demande=d2).statut, "annulee")

    def test_georeferencement(self):
        r = self.c.patch(f"/api/guesthouse/batiments/{self.b['id']}/geometrie/",
                         {"latitude": 11.5, "longitude": -3.3, "largeur_m": 30, "profondeur_m": 15, "rotation_deg": 90},
                         format="json")
        self.assertEqual(r.status_code, 200, r.content)
        poly = r.data["emprise_geojson"]["coordinates"][0]
        self.assertEqual(len(poly), 5)
        self.assertEqual(poly[0], [-3.3, 11.5])
        # rotation 90° : l'axe X du modèle part vers le sud
        self.assertLess(poly[1][1], 11.5)
        self.assertEqual(self.c.patch(f"/api/guesthouse/batiments/{self.b['id']}/geometrie/",
                                      {"latitude": 200}, format="json").status_code, 400)


class HorairesTests(TestCase):
    def test_arrivee_estimee_avec_fuseaux(self):
        a = arrivee_estimee("2026-12-20", "18:30", "America/Toronto", 720)
        # 18:30 à Toronto (UTC-5) + 12 h = 11:30 UTC le lendemain = 11:30 à Abidjan (UTC+0)
        self.assertTrue(a["locale_camp"].startswith("2026-12-21T11:30"))
        self.assertEqual(a["decalage_h"], 5)

    def test_informations_incompletes(self):
        self.assertIsNone(arrivee_estimee("2026-12-20", "18:30", "", 720))
        self.assertIsNone(arrivee_estimee("2026-12-20", "18:30", "Pas/UnFuseau", 720))
        self.assertIsNone(arrivee_estimee("2026-12-20", "18:30", "Europe/Paris", 0))


class ValidationEtRolesTests(BaseGH):
    def test_refus_motive_par_l_admin_guest_house(self):
        d = Demande.objects.create(type_demande="reservation_residence", demandeur=self.expat_user,
                                   date_debut_souhaitee=self.dans5, donnees={"hebergement": "guesthouse"})
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.post(f"/api/guesthouse/demandes/{d.id}/refuser/", {}, format="json").status_code, 400)
        r = self.c.post(f"/api/guesthouse/demandes/{d.id}/refuser/", {"commentaire": "Complet"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        d.refresh_from_db()
        self.assertEqual(d.statut, "rejetee")
        # demande d'un non-expatrié : hors périmètre Guest House
        autre = Demande.objects.create(type_demande="reservation_residence", demandeur=self.local_user, date_debut_souhaitee=self.dans5)
        self.assertEqual(self.c.post(f"/api/guesthouse/demandes/{autre.id}/refuser/", {"commentaire": "x"}, format="json").status_code, 404)

    def test_roles_et_acces_reserves_au_super_admin(self):
        from accounts.models import RoleCustom
        role = RoleCustom.objects.get(code="admin_camp")
        self.c.force_authenticate(self.camp)
        self.assertEqual(self.c.patch(f"/api/roles/{role.id}/", {"menu_pages": ["/guesthouse"]}, format="json").status_code, 403)
        self.assertEqual(self.c.post("/api/roles/", {"code": "x_role", "label": "X"}, format="json").status_code, 403)
        self.assertEqual(self.c.get("/api/roles/").status_code, 200)   # lecture inchangée (menus)
        self.c.force_authenticate(self.super)
        self.assertEqual(self.c.patch(f"/api/roles/{role.id}/", {"label": "Admin Camp"}, format="json").status_code, 200)


class TransitEtGuestHouseCompleteTests(BaseGH):
    def setUp(self):
        super().setUp()
        self.c.force_authenticate(self.gh)
        b = BatimentGH.objects.create(code="GH1", nom="GH")
        n = NiveauGH.objects.create(batiment=b, numero=0)
        self.apt = AppartementGH.objects.create(niveau=n, code="A001")
        self.ch = PieceGH.objects.create(appartement=self.apt, type_piece=TypePieceGH.objects.get(code="chambre"), code="A001-C1")

    def demande_transit(self):
        d = self.creer_demande_voyage(self.expat_user, transit_guesthouse=True, gh_arrivee=self.dans5,
                                      gh_depart=(datetime.date.fromisoformat(self.dans5) + datetime.timedelta(days=1)).isoformat())
        self.c.force_authenticate(self.gh)
        return d

    def test_voyage_avec_transit_previent_et_apparait_a_prevoir(self):
        d = self.demande_transit()
        n = self.notifs(self.gh)[-1]
        self.assertIn("transit Guest House", n.titre)
        self.assertIn("chambre à prévoir", n.message)
        h = self.c.get("/api/guesthouse/tableau/").data["demandes_hebergement"]
        self.assertEqual([(x["id"], x["transit"], x["attribuee"]) for x in h], [(d.id, True, False)])

    def test_transit_dates_incoherentes_refusees(self):
        self.c.force_authenticate(self.expat_user)
        r = self.c.post("/api/demandes/", {"type_demande": "voyage", "date_debut_souhaitee": self.dans5, "donnees": {
            "origine": "Toronto", "destination": "Abidjan", "motif": "x", "transit_guesthouse": True,
            "gh_arrivee": self.dans8, "gh_depart": self.dans5}}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_attribution_d_un_transit_ne_valide_pas_le_voyage(self):
        d = self.demande_transit()
        r = self.c.post(f"/api/guesthouse/demandes/{d.id}/attribuer/", {"piece": self.ch.id}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        o = OccupationGH.objects.get(demande=d)
        self.assertEqual((str(o.date_arrivee), o.date_depart - o.date_arrivee), (self.dans5, datetime.timedelta(days=1)))
        d.refresh_from_db()
        self.assertEqual(d.statut, "en_attente")   # le voyage garde son circuit de validation
        self.assertTrue(SimpleNotification.objects.filter(user=self.expat_user, message__icontains="Passage par la Guest House").exists())
        # on ne refuse pas un voyage depuis la Guest House
        self.assertEqual(self.c.post(f"/api/guesthouse/demandes/{d.id}/refuser/", {"commentaire": "x"}, format="json").status_code, 404)

    def test_guest_house_complete_hotel_ou_par_ses_moyens(self):
        # la seule chambre est prise sur la période
        OccupationGH.objects.create(appartement=self.apt, piece=self.ch, occupant_nom="Autre",      # jusqu'après dans8 : « J+10 » échouait chaque jeudi
                                    date_arrivee=datetime.date.today(), date_depart=datetime.date.fromisoformat(self.dans8) + datetime.timedelta(days=2))
        libres = self.c.get(f"/api/guesthouse/chambres-libres/?du={self.dans5}&au={self.dans8}").data["chambres"]
        self.assertEqual(libres, [])
        d = Demande.objects.create(type_demande="reservation_residence", demandeur=self.expat_user,
                                   date_debut_souhaitee=self.dans5, date_fin_souhaitee=self.dans8, donnees={"hebergement": "guesthouse"})
        self.assertEqual(self.c.post(f"/api/guesthouse/demandes/{d.id}/hors-guest-house/", {"solution": "x"}, format="json").status_code, 400)
        r = self.c.post(f"/api/guesthouse/demandes/{d.id}/hors-guest-house/", {"solution": "hotel", "nom_hotel": "Hôtel du Lac"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        d.refresh_from_db()
        self.assertEqual(d.statut, "validee")
        self.assertTrue(SimpleNotification.objects.filter(user=self.expat_user, message__icontains="Hôtel du Lac").exists())
        h = self.c.get("/api/guesthouse/tableau/").data["demandes_hebergement"][0]
        self.assertEqual((h["attribuee"], h["solution"]["type"]), (True, "hotel"))
        # transit : « se loge par ses propres moyens », le voyage n'est pas touché
        t = self.demande_transit()
        r = self.c.post(f"/api/guesthouse/demandes/{t.id}/hors-guest-house/", {"solution": "autonome"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        t.refresh_from_db()
        self.assertEqual(t.statut, "en_attente")
        self.assertTrue(SimpleNotification.objects.filter(user=self.expat_user, message__icontains="propres moyens").exists())
        # annuler la demande annule aussi la solution hors Guest House
        self.c.force_authenticate(self.expat_user)
        self.c.post(f"/api/demandes/{t.id}/annuler/")
        from .models import HebergementExterneGH
        self.assertTrue(HebergementExterneGH.objects.get(demande=t).annule)


class AdminGuestHouseDroitsTests(BaseGH):
    """16/12/2026 (demande d'Edgar) : l'Admin Guest House administre le bar (warehouse), le Paramétrage,
    et ne voit en maintenance QUE la Guest House ; l'Admin Camp ne voit pas la Guest House."""

    def setUp(self):
        super().setUp()
        from maintenance.models import Incident
        self.c.force_authenticate(self.super)
        b = self.c.post("/api/guesthouse/batiments/", {"code": "GH", "nom": "Guest House"}, format="json").data
        n = self.c.post("/api/guesthouse/niveaux/", {"batiment": b["id"], "numero": 0}, format="json").data
        apt = AppartementGH.objects.create(niveau_id=n["id"], code="A001")
        PieceGH.objects.create(appartement=apt, type_piece=TypePieceGH.objects.get(code="chambre"), code="A001-C1")
        base = {"description": "x", "categorie": "plomberie", "auteur": self.local_user}
        self.inc_gh = Incident.objects.create(titre="Fuite GH", residence="A001-C1", **base)
        self.inc_camp = Incident.objects.create(titre="Fuite camp", residence="B12", **base)

    def ids(self, user):
        self.c.force_authenticate(user)
        r = self.c.get("/api/incidents/?page_size=1000")
        self.assertEqual(r.status_code, 200, r.content)
        return {x["id"] for x in (r.data.get("results", r.data) if isinstance(r.data, dict) else r.data)}

    def test_maintenance_par_perimetre(self):
        self.assertEqual(self.ids(self.gh), {self.inc_gh.id})
        self.assertEqual(self.ids(self.camp), {self.inc_camp.id})
        self.assertEqual(self.ids(self.super), {self.inc_gh.id, self.inc_camp.id})

    def test_admin_gh_assigne_un_incident_guest_house_mais_pas_un_incident_du_camp(self):
        tech = _compte("tech", "technicien")
        self.c.force_authenticate(self.gh)
        ok = self.c.post(f"/api/incidents/{self.inc_gh.id}/assigner/", {"technicien_id": tech.id}, format="json")
        self.assertEqual(ok.status_code, 200, ok.content)
        refus = self.c.post(f"/api/incidents/{self.inc_camp.id}/assigner/", {"technicien_id": tech.id}, format="json")
        self.assertIn(refus.status_code, (403, 404))

    def test_admin_gh_n_administre_plus_le_bar_du_camp(self):
        """18/12/2026 : le warehouse de la Guest House est séparé ; le bar du camp reste au camp."""
        self.c.force_authenticate(self.gh)
        r = self.c.post("/api/boutique/articles/", {"nom": "Eau 50 cl", "prix": 300, "stock": 10, "categorie": "boisson"}, format="json")
        self.assertEqual(r.status_code, 403)
        self.c.force_authenticate(self.super)
        r = self.c.post("/api/boutique/articles/", {"nom": "Eau 50 cl", "prix": 300, "stock": 10, "categorie": "boisson"}, format="json")
        self.assertIn(r.status_code, (200, 201), r.content)

    def test_parametrage_commun_ferme_a_l_admin_gh(self):
        """25/12/2026 (Edgar : « il voit assez qu'il ne devrait voir ») : l'Admin GH ne règle que la Guest House, jamais les listes
        communes (départements, motifs, groupes de diffusion), les réglages généraux, les secrets ni les rôles."""
        self.c.force_authenticate(self.super)
        r = self.c.post("/api/parametres/sauver/", {"parametres": [{"cle": "sla_haute_h", "valeur": "6"}]}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.get("/api/parametres/").status_code, 200)
        r = self.c.post("/api/parametres/sauver/", {"parametres": [{"cle": "sla_haute_h", "valeur": "7"}]}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.c.post("/api/departements/", {"nom": "Dépt GH"}, format="json").status_code, 403)
        self.assertEqual(self.c.get("/api/departements/").status_code, 200)            # il s'en sert pour créer une fiche
        self.assertEqual(self.c.post("/api/groupes-diffusion/", {"nom": "X"}, format="json").status_code, 403)
        r = self.c.post("/api/parametres/sauver/", {"parametres": [{"cle": "mobilite_motifs", "valeur": "Mission,Congé"}]}, format="json")
        self.assertEqual(r.status_code, 403)
        r = self.c.post("/api/parametres/sauver/", {"parametres": [{"cle": "mobilite_motifs", "valeur": "A"}, {"cle": "sms_smspro_token", "valeur": "x"}]}, format="json")
        self.assertEqual(r.status_code, 403)
        self.assertFalse(any(p["cle"] == "sms_smspro_token" for p in self.c.get("/api/parametres/").data))
        r = self.c.post("/api/roles/", {"code": "x_test", "label": "X"}, format="json")
        self.assertEqual(r.status_code, 403)
        self.c.force_authenticate(self.local_user)
        r = self.c.post("/api/parametres/sauver/", {"parametres": [{"cle": "sla_haute_h", "valeur": "1"}]}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_admin_gh_jamais_renvoye_vers_l_induction_camp(self):
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/induction-camp/statut/")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(r.data["requise"])

    def test_admin_gh_voit_et_cree_le_personnel_mais_ne_supprime_pas(self):
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.get("/api/personnel/").status_code, 200)
        r = self.c.post("/api/personnel/", {"nom": "Durand", "prenom": "Paul", "societe": "ROXGOLD",
                                            "type_personnel": "roxgold", "est_expatrie": True, "telephone": "0701020304", "numero_whatsapp": "0701020304"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        m = self.c.patch(f"/api/personnel/{r.data['id']}/", {"pays_origine": "France"}, format="json")
        self.assertEqual(m.status_code, 200, m.content)
        self.assertEqual(self.c.delete(f"/api/personnel/{r.data['id']}/").status_code, 403)
        self.c.force_authenticate(self.local_user)
        r2 = self.c.post("/api/personnel/", {"nom": "X", "prenom": "Y", "societe": "Z"}, format="json")
        self.assertEqual(r2.status_code, 403)

    def test_sos_admin_gh_console_limitee_a_la_guest_house(self):
        from evenements.models import AlerteSOS
        self.c.force_authenticate(self.expat_user)
        self.assertEqual(self.c.post("/api/sos/", {"message": "aide"}, format="json").status_code, 201)
        self.c.force_authenticate(self.local_user)
        self.c.post("/api/sos/", {"message": "camp"}, format="json")
        sos_expat = AlerteSOS.objects.get(user=self.expat_user)
        sos_camp = AlerteSOS.objects.get(user=self.local_user)
        # prévenu du SOS de l'expatrié seulement
        self.assertTrue(SimpleNotification.objects.filter(user=self.gh, titre__startswith="🆘").count() == 1)
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/sos/").data
        self.assertTrue(r["peut_traiter"])
        self.assertEqual([a["id"] for a in r["alertes"]], [sos_expat.id])
        self.assertEqual(self.c.post(f"/api/sos/{sos_expat.id}/prise-en-charge/", {}, format="json").status_code, 200)
        self.assertEqual(self.c.post(f"/api/sos/{sos_camp.id}/prise-en-charge/", {}, format="json").status_code, 403)

    def test_demandes_visibles_admin_gh(self):
        from residences.models import Demande
        d1 = self.creer_demande_voyage(self.expat_user)
        gh = Demande.objects.create(demandeur=self.expat_user, type_demande="reservation_residence",
                                    donnees={"hebergement": "guesthouse"}, date_debut_souhaitee=self.dans5)
        camp = Demande.objects.create(demandeur=self.expat_user, type_demande="reservation_residence",
                                      donnees={"hebergement": "camp"}, date_debut_souhaitee=self.dans5)
        local = Demande.objects.create(demandeur=self.local_user, type_demande="voyage", date_debut_souhaitee=self.dans5)
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/demandes/?page_size=1000").data
        ids = {x["id"] for x in (r["results"] if isinstance(r, dict) else r)}
        self.assertEqual(ids, {d1.id, gh.id})
        self.assertNotIn(camp.id, ids); self.assertNotIn(local.id, ids)

    def test_residences_et_rapports_guest_house(self):
        import datetime as dt
        from accounts.models import RapportPlanifie
        piece = PieceGH.objects.get(code="A001-C1")
        OccupationGH.objects.create(appartement=piece.appartement, piece=piece, personnel=self.expat, occupant_nom="Smith John",
                                    date_arrivee=dt.date.today(), date_depart=dt.date.today() + dt.timedelta(days=3), statut="en_cours")
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/guesthouse/residences/")
        self.assertEqual(r.status_code, 200, r.content)
        ch = {x["code"]: x for x in r.data["chambres"]}
        self.assertEqual(ch["A001-C1"]["etat"], "maintenance")   # panne ouverte : prioritaire sur l occupation
        self.assertEqual(ch["A001-C1"]["occupant"], "Smith John")
        self.assertEqual(ch["A001-C1"]["incidents"][0]["titre"], "Fuite GH")
        rap = self.c.get("/api/guesthouse/rapport/?gh_jours=7")
        self.assertEqual(rap.status_code, 200, rap.content)
        self.assertIn("Occupation des chambres", rap.data["html"])
        # rapports automatiques : seulement le type Guest House
        cree = self.c.post("/api/rapports-planifies/", {"nom": "GH hebdo", "type_rapport": "guesthouse", "frequence": "hebdomadaire",
                                                        "jour_semaine": 0, "destinataires": ["a@b.ci"]}, format="json")
        self.assertEqual(cree.status_code, 201, cree.content)
        refus = self.c.post("/api/rapports-planifies/", {"nom": "Camp", "type_rapport": "synthese", "frequence": "hebdomadaire",
                                                         "jour_semaine": 0, "destinataires": ["a@b.ci"]}, format="json")
        self.assertEqual(refus.status_code, 403)
        RapportPlanifie.objects.create(nom="Camp", type_rapport="synthese", destinataires=["x@y.ci"])
        noms = [x["nom"] for x in (lambda d: d["results"] if isinstance(d, dict) else d)(self.c.get("/api/rapports-planifies/").data)]
        self.assertEqual(noms, ["GH hebdo"])
        self.assertEqual(self.c.get("/api/rapports-planifies/instantane/?type=synthese").status_code, 403)
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.get("/api/guesthouse/residences/").status_code, 403)

    def test_historique_guest_house(self):
        import datetime as dt
        from maintenance.models import Incident
        piece = PieceGH.objects.get(code="A001-C1")
        hier = dt.date.today() - dt.timedelta(days=1)
        OccupationGH.objects.create(appartement=piece.appartement, piece=piece, occupant_nom="Ancien Résident",
                                    date_arrivee=hier - dt.timedelta(days=5), date_depart=hier, statut="terminee")
        Incident.objects.filter(pk=self.inc_gh.pk).update(statut="cloture")
        Incident.objects.filter(pk=self.inc_camp.pk).update(statut="cloture")
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/guesthouse/historique/")
        self.assertEqual(r.status_code, 200, r.content)
        titres = " ".join(x["titre"] for x in r.data["lignes"])
        self.assertIn("Ancien Résident", titres)
        self.assertIn("Fuite GH", titres)
        self.assertNotIn("Fuite camp", titres)


class MobilitePlaintesAdminGHTests(BaseGH):
    """16/12/2026 (Edgar : « Mobilité et Plaintes ») : Centre de Mobilité et Plaintes de l'Admin Guest House,
    limités aux expatriés / logés Guest House. 24/12/2026 : Mobilité = seulement ceux qui passent par la Guest House."""

    def setUp(self):
        super().setUp()
        from voyages.models import Rotation
        b = BatimentGH.objects.create(code="GH", nom="Riviera")
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=b, numero=0), code="A1")
        p = PieceGH.objects.create(appartement=a, type_piece=TypePieceGH.objects.get(code="chambre"), code="A1-1")
        self.sejour = OccupationGH.objects.create(appartement=a, piece=p, personnel=self.expat, occupant_nom="John Smith", date_arrivee=self.dans5, date_depart=self.dans8,
                                                  vers="aeroport", vol_depart_numero="AF 703", vol_depart_date=self.dans8, vol_depart_heure=datetime.time(22, 40))
        self.local = Personnel.objects.get(user=self.local_user)
        commun = {"destination": "Abidjan", "origine": "Camp Roxgold Sango", "date_depart": self.dans5, "date_retour_prevue": self.dans8}
        Rotation.objects.create(rotation_id="EXP1", date_depart=self.dans5, date_retour_prevue=self.dans5)
        Rotation.objects.create(rotation_id="CAMP1", date_depart=self.dans5, date_retour_prevue=self.dans5)
        self.v_expat = Voyage.objects.create(personnel=self.expat, rotation_id="EXP1", **commun)
        self.v_local_meme_convoi = Voyage.objects.create(personnel=self.local, rotation_id="EXP1", **commun)
        Voyage.objects.create(personnel=self.local, rotation_id="CAMP1", **{**commun, "date_depart": self.dans8})

    def test_liste_complete_des_personnes_sans_rien_taper(self):
        Personnel.objects.bulk_create([Personnel(nom=f"LISTE{i:02d}", prenom="X") for i in range(40)])
        self.c.force_authenticate(self.gh)
        self.assertGreaterEqual(len(self.c.get("/api/guesthouse/personnes/?tout=1").data), 40)
        self.assertEqual(len(self.c.get("/api/guesthouse/personnes/").data), 30)

    def test_mobilite_nombre_de_passagers_et_personnes_de_la_guest_house(self):
        autre = Personnel.objects.create(nom="Berg", prenom="Eva", est_expatrie=True)      # expatriée, mais ne passe pas par ici
        Voyage.objects.create(personnel=autre, rotation_id="EXP1", destination="Abidjan", origine="Camp Roxgold Sango", date_depart=self.dans5, date_retour_prevue=self.dans8)
        attendu = lambda r: [(t["cle"], t["nb_passagers"], [p["nom"] for p in t["personnes"]]) for t in r.json()["trajets"]]
        for compte, entete in ((self.gh, {}), (self.super, {"HTTP_X_ESPACE": "guesthouse"})):
            self.c.force_authenticate(compte)
            r = self.c.get("/api/guesthouse/mobilite/")
            self.assertEqual(attendu(r), [("cEXP1", 3, ["JOHN SMITH"])])
            s = r.json()["trajets"][0]["personnes"][0]["sejour"]
            self.assertEqual((s["lieu"], s["vers"], s["vol_arrivee"]), ("chambre A1-1", "aeroport", None))
            self.assertEqual(s["vol_depart"], {"numero": "AF 703", "date": self.dans8, "heure": "22:40", "complet": True})
            self.assertNotIn("BERG", r.content.decode()); self.assertNotIn("KONE", r.content.decode())
        self.c.force_authenticate(self.gh)
        for url in ("/api/voyages/", "/api/voyages/rotations/", "/api/voyages/rappels_rotation/", "/api/voyages/demandes_a_organiser/"):
            self.assertNotIn("BERG", self.c.get(url).content.decode(), url)
        self.sejour.date_arrivee = self.sejour.date_depart = datetime.date.fromisoformat(self.dans8) + datetime.timedelta(days=30)
        self.sejour.save()
        self.assertEqual(self.c.get("/api/guesthouse/mobilite/").json()["trajets"], [])      # séjour sans rapport avec ce trajet
        d = Demande.objects.create(demandeur=self.expat_user, type_demande="voyage", date_debut_souhaitee=self.dans5,
                                   donnees={"transit_guesthouse": True, "origine": "Camp", "destination": "Paris", "numero_vol": "AF 1", "heure_embarquement": "23:00"})
        Voyage.objects.filter(pk=self.v_expat.pk).update(demande_origine=d)
        s = self.c.get("/api/guesthouse/mobilite/").json()["trajets"][0]["personnes"][0]["sejour"]
        self.assertEqual((s["statut"], s["vol_depart"]["numero"], s["vol_depart"]["heure"]), ("a_prevoir", "AF 1", "23:00"))
        self.c.force_authenticate(self.camp)
        self.assertEqual(self.c.get("/api/guesthouse/mobilite/").status_code, 403)

    def test_convois_avec_expatries_seulement_et_passagers_expatries(self):
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/voyages/rotations/")
        self.assertEqual(r.status_code, 200, r.content)
        rots = {x["rotation_id"]: x for x in r.data["rotations"]}
        self.assertEqual(set(rots), {"EXP1"})
        self.assertEqual([p["personnel_id"] for p in rots["EXP1"]["passagers"]], [self.expat.id])
        self.assertEqual(rots["EXP1"]["nb_passagers"], 2)   # places : tout le convoi

    def test_admin_gh_agit_sur_le_voyage_d_un_expatrie_pas_sur_un_autre(self):
        self.c.force_authenticate(self.gh)
        ok = self.c.post(f"/api/voyages/{self.v_expat.id}/valider/", {}, format="json")
        self.assertEqual(ok.status_code, 200, ok.content)
        refus = self.c.post(f"/api/voyages/{self.v_local_meme_convoi.id}/valider/", {}, format="json")
        self.assertIn(refus.status_code, (403, 404))
        # convoi : reste à l'administration du camp
        self.assertEqual(self.c.post("/api/voyages/partir_rotation/", {"rotation_id": "EXP1"}, format="json").status_code, 403)

    def test_listes_nominatives_du_centre_de_mobilite_limitees(self):
        for url in ("/api/voyages/rappels_rotation/", "/api/voyages/demandes_a_organiser/"):
            self.c.force_authenticate(self.expat_user)
            self.assertEqual(self.c.get(url).status_code, 200, url)
        Voyage.objects.filter(pk=self.v_local_meme_convoi.pk).update(statut="en_voyage", date_retour_prevue=datetime.date.today())
        Voyage.objects.filter(pk=self.v_expat.pk).update(statut="en_voyage", date_retour_prevue=datetime.date.today())
        self.c.force_authenticate(self.expat_user)
        self.assertEqual([x["id"] for x in self.c.get("/api/voyages/rappels_rotation/").data], [self.v_expat.id])
        self.c.force_authenticate(self.gh)
        self.assertEqual([x["id"] for x in self.c.get("/api/voyages/rappels_rotation/").data], [self.v_expat.id])
        self.c.force_authenticate(self.super)
        self.assertEqual(len(self.c.get("/api/voyages/rappels_rotation/").data), 2)

    def test_plaintes_des_chambres_de_la_guest_house_seulement(self):
        from residences.models import Batiment, Plainte
        ch1 = Batiment.objects.create(residence="X01", bloc="X", statut="Occupé")
        ch2 = Batiment.objects.create(residence="X02", bloc="X", statut="Occupé")
        Plainte.objects.create(occupant=self.expat, batiment=ch1, type_occupant="resident_principal", categorie="Propreté", description="chambre du CAMP d'un expatrié")
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.get("/api/plaintes/dashboard/").data["total"], 0)
        p_exp = Plainte.objects.create(occupant=self.expat, chambre_gh="A1-1", type_occupant="occupant_temporaire", categorie="Propreté", description="a")
        Plainte.objects.create(occupant=self.local, batiment=ch2, type_occupant="resident_principal", categorie="Propreté", description="b")
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/plaintes/?page_size=1000")
        self.assertEqual(r.status_code, 200, r.content)
        lst = r.data.get("results", r.data) if isinstance(r.data, dict) else r.data
        self.assertEqual([x["id"] for x in lst], [p_exp.id])
        d = self.c.get("/api/plaintes/dashboard/")
        self.assertEqual((d.status_code, d.data["total"]), (200, 1), d.content)
        histo = lambda: [x["titre"] for x in self.c.get("/api/guesthouse/historique/?type=plainte").data["lignes"]]
        self.assertEqual(histo(), [])                    # encore ouverte
        Plainte.objects.filter(pk=p_exp.pk).update(statut="cloturee")
        self.assertEqual(histo(), ["A1-1 · SMITH JOHN"])
        self.c.force_authenticate(self.super)
        r = self.c.get("/api/plaintes/?page_size=1000")
        self.assertEqual(len(r.data.get("results", r.data) if isinstance(r.data, dict) else r.data), 3)


class ReunionGuestHouseTests(BaseGH):
    """Réunion Roxgold Site Life du 17/12/2026 : 3 types de résidents, dates de départ de tous les résidents,
    import de la liste des chambres, import de la liste des achats (stock)."""

    def setUp(self):
        super().setUp()
        self.c.force_authenticate(self.super)
        self.b = self.c.post("/api/guesthouse/batiments/", {"code": "GH", "nom": "Guest House"}, format="json").data

    def fichier(self, texte, nom="liste.csv"):
        from django.core.files.uploadedfile import SimpleUploadedFile
        return SimpleUploadedFile(nom, texte.encode("utf-8"), content_type="text/csv")

    def importer_chambres(self, texte, confirmer, nom="liste.csv", user=None):
        self.c.force_authenticate(user or self.gh)
        return self.c.post(f"/api/guesthouse/batiments/{self.b['id']}/import-chambres/",
                           {"fichier": self.fichier(texte, nom), "confirmer": "1" if confirmer else "0"}, format="multipart")

    def test_import_chambres_apercu_puis_import(self):
        csv_ = "Résidence;Étage;Chambre\nA1;RDC;1\nA1;RDC;2\nB2;1er;B2-1\n"
        r = self.importer_chambres(csv_, False)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["a_creer"], {"niveaux": 2, "appartements": 2, "chambres": 3})
        self.assertFalse(PieceGH.objects.exists())
        r = self.importer_chambres(csv_, True)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(sorted(PieceGH.objects.values_list("code", flat=True)), ["A1-1", "A1-2", "B2-1"])
        self.assertEqual(AppartementGH.objects.get(code="B2").niveau.numero, 1)
        self.assertTrue(all(p.type_piece.est_chambre for p in PieceGH.objects.all()))
        # 2e import du même fichier : rien de nouveau, rien de cassé
        r = self.importer_chambres(csv_, True)
        self.assertEqual(r.data["a_creer"], {"niveaux": 0, "appartements": 0, "chambres": 0})
        self.assertEqual(PieceGH.objects.count(), 3)

    def test_import_chambres_tout_ou_rien_et_colonnes(self):
        r = self.importer_chambres("Résidence;Étage;Chambre\nA1;RDC;1\nA1;2;3\nC1;toit;1\n", True)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertFalse(r.data["importe"])
        self.assertEqual({e["ligne"] for e in r.data["erreurs"]}, {3, 4})
        self.assertFalse(PieceGH.objects.exists())
        r = self.importer_chambres("Bloc;Lit\nA;1\n", False)
        self.assertEqual(set(r.data["manquantes"]), {"etage", "chambre"})
        self.assertEqual(self.importer_chambres("Résidence;Étage;Chambre\nA1;0;1\n", False, user=self.local_user).status_code, 403)

    def test_import_chambres_excel(self):
        import io
        from openpyxl import Workbook
        from django.core.files.uploadedfile import SimpleUploadedFile
        wb = Workbook(); ws = wb.active
        ws.append(["Residence", "Niveau", "N° chambre", "Nom"]); ws.append(["V1", 2, 1, "Chambre parentale"])
        buf = io.BytesIO(); wb.save(buf)
        self.c.force_authenticate(self.gh)
        r = self.c.post(f"/api/guesthouse/batiments/{self.b['id']}/import-chambres/",
                        {"fichier": SimpleUploadedFile("chambres.xlsx", buf.getvalue()), "confirmer": "1"}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        p = PieceGH.objects.get(code="V1-1")
        self.assertEqual((p.nom, p.appartement.niveau.numero), ("Chambre parentale", 2))

    def test_type_de_resident_et_dates_de_depart(self):
        self.importer_chambres("Résidence;Étage;Chambre\nA1;0;1\nA1;0;2\nA1;0;3\n", True)
        j = datetime.date.today()
        ch = {p.code: p for p in PieceGH.objects.all()}
        self.c.force_authenticate(self.gh)
        for code, typ, dep in (("A1-1", "permanent", None), ("A1-2", "transitoire", j + datetime.timedelta(days=3)),
                               ("A1-3", "", j + datetime.timedelta(days=10))):
            r = self.c.post("/api/guesthouse/occupations/", {"piece": ch[code].id, "occupant_nom": code, "type_resident": typ,
                                                             "date_arrivee": j.isoformat(), "statut": "en_cours",
                                                             "date_depart": dep.isoformat() if dep else None}, format="json")
            self.assertEqual(r.status_code, 201, r.content)
        r = self.c.get("/api/guesthouse/residents/")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([x["occupant"] for x in r.data["residents"]], ["A1-2", "A1-3", "A1-1"])   # sans date à la fin
        self.assertEqual(r.data["residents"][0]["jours_restants"], 3)
        self.assertEqual(r.data["par_type"], {"transitoire": 1, "semi_resident": 0, "permanent": 1, "aucun": 1})
        self.assertEqual(r.data["sans_date_depart"], 1)
        self.assertEqual([x["occupant"] for x in self.c.get("/api/guesthouse/residents/?type=permanent").data["residents"]], ["A1-1"])
        self.assertEqual(self.c.post("/api/guesthouse/occupations/", {"piece": ch["A1-1"].id, "type_resident": "vip",
                                                                       "date_arrivee": j.isoformat()}, format="json").status_code, 400)
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.get("/api/guesthouse/residents/").status_code, 403)

    def test_import_des_achats_dans_le_stock_du_bar_du_camp(self):
        from restauration.models import ArticleBoutique, MouvementStock
        eau = ArticleBoutique.objects.create(nom="Eau minérale 1,5 L", prix=500, stock=4, categorie="eau")
        csv_ = "Désignation;Qté;Prix d'achat;Fournisseur\nEAU MINERALE 1,5 L;24;300;Prosuma\nSavon;10;;\n"
        self.c.force_authenticate(self.super)
        url = "/api/boutique/articles/import-achats/"
        r = self.c.post(url, {"fichier": self.fichier(csv_), "confirmer": "0"}, format="multipart")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["resume"], {"achats": 2, "unites": 34, "articles_crees": 1, "valeur": 7200})
        eau.refresh_from_db(); self.assertEqual(eau.stock, 4)
        r = self.c.post(url, {"fichier": self.fichier(csv_), "confirmer": "1"}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        eau.refresh_from_db()
        self.assertEqual((eau.stock, eau.prix), (28, 500))   # prix de VENTE inchangé
        savon = ArticleBoutique.objects.get(nom="Savon")
        self.assertEqual((savon.stock, savon.actif, savon.prix), (10, False, 0))   # créé hors vente
        m = MouvementStock.objects.get(article=eau)
        self.assertEqual((m.type_mouvement, m.quantite, m.stock_avant, m.stock_apres), ("entree", 24, 4, 28))
        self.assertIn("PU achat 300 FCFA", m.motif)
        # une ligne invalide bloque tout
        r = self.c.post(url, {"fichier": self.fichier("Article;Quantité\nEau minérale 1,5 L;2\nSoda;deux\n"), "confirmer": "1"}, format="multipart")
        self.assertFalse(r.data["importe"]); eau.refresh_from_db(); self.assertEqual(eau.stock, 28)
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.post(url, {"fichier": self.fichier(csv_), "confirmer": "1"}, format="multipart").status_code, 403)


class WarehouseGuestHouseTests(BaseGH):
    """18/12/2026 : warehouse de la Guest House SÉPARÉ du bar du camp (catalogue, stock, mouvements, import)."""
    URL = "/api/guesthouse/warehouse/articles/"

    def creer(self, **d):
        self.c.force_authenticate(self.gh)
        r = self.c.post(self.URL, {"nom": "Draps 2 places", "categorie": "Linge", "unite": "pièce", "seuil_alerte": 5, **d}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.data

    def mvt(self, art, **d):
        # Par le service : l'API n'accepte ni achat direct, ni sortie ou correction sans demande validée (tests_demandes.py)
        from types import SimpleNamespace
        from .warehouse import MouvementRefuse, enregistrer
        try:
            enregistrer(art["id"], d.pop("type"), d.pop("quantite"), self.gh, **d)
        except MouvementRefuse as e:
            return SimpleNamespace(status_code=400, data={"error": str(e)})
        return SimpleNamespace(status_code=201)

    def test_stock_entrees_sorties_inventaire_et_alerte(self):
        from .models import ArticleStockGH, MouvementStockGH
        art = self.creer(stock_initial=10)
        a = ArticleStockGH.objects.get(pk=art["id"])
        self.assertEqual(a.stock, 10)
        self.assertEqual(self.mvt(art, type="entree", quantite=6, motif="achat", prix_unitaire=4500, fournisseur="CDCI").status_code, 201)
        self.assertEqual(self.mvt(art, type="sortie", quantite=12, motif="consommation", destination="A101").status_code, 201)
        r = self.mvt(art, type="sortie", quantite=5)
        self.assertEqual(r.status_code, 400)
        self.assertIn("Stock insuffisant", r.data["error"])
        self.assertEqual(self.mvt(art, type="entree", quantite=3, motif="perte").status_code, 400)   # motif incompatible
        self.assertEqual(self.mvt(art, type="sortie", quantite="deux").status_code, 400)
        a.refresh_from_db()
        self.assertEqual(a.stock, 4)
        self.assertTrue(a.stock_bas)
        self.assertEqual([x["id"] for x in self.c.get(self.URL + "?bas=1").data], [art["id"]])
        self.assertEqual(self.mvt(art, type="correction", quantite=7, commentaire="Comptage").status_code, 201)
        a.refresh_from_db()
        self.assertEqual(a.stock, 7)
        self.assertEqual(list(MouvementStockGH.objects.order_by("id").values_list("quantite", flat=True)), [10, 6, -12, 3])
        # le stock ne s'écrit jamais directement
        self.c.patch(f"{self.URL}{art['id']}/", {"stock": 999, "seuil_alerte": 2}, format="json")
        a.refresh_from_db()
        self.assertEqual((a.stock, a.seuil_alerte), (7, 2))
        j = self.c.get("/api/guesthouse/warehouse/mouvements/")
        self.assertEqual(j.status_code, 200, j.content)
        self.assertEqual(j.data["valeur_achats"], 27000)
        self.assertEqual(j.data["totaux"]["sortie"], {"quantite": 12, "lignes": 1})
        # supprimer un article qui a un historique = le retirer
        r = self.c.delete(f"{self.URL}{art['id']}/")
        self.assertTrue(r.data["archive"])
        self.assertTrue(ArticleStockGH.objects.filter(pk=art["id"], actif=False).exists())

    def test_separe_du_bar_du_camp_et_reserve_guest_house(self):
        from restauration.models import ArticleBoutique
        self.creer()
        self.assertFalse(ArticleBoutique.objects.exists())
        self.c.force_authenticate(self.camp)
        self.assertEqual(self.c.get(self.URL).status_code, 403)
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.get(self.URL).status_code, 403)
        self.c.force_authenticate(self.super)
        self.assertEqual(len(self.c.get(self.URL).data), 1)

    def test_import_des_achats_dans_le_warehouse(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from .models import ArticleStockGH
        art = self.creer(nom="Savon liquide", stock_initial=2)
        csv_ = "Désignation;Qté;Prix d'achat;Fournisseur;Catégorie\nSAVON LIQUIDE;10;1500;Prosuma;Hygiène\nServiettes;20;;;Linge\n"
        f = lambda: SimpleUploadedFile("achats.csv", csv_.encode(), content_type="text/csv")
        r = self.c.post(self.URL + "import-achats/", {"fichier": f(), "confirmer": "0"}, format="multipart")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["resume"], {"achats": 2, "unites": 30, "articles_crees": 1, "valeur": 15000, "deja": 0})
        r = self.c.post(self.URL + "import-achats/", {"fichier": f(), "confirmer": "1"}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(ArticleStockGH.objects.get(pk=art["id"]).stock, 12)
        s = ArticleStockGH.objects.get(nom="Serviettes")
        self.assertEqual((s.stock, s.categorie, s.actif), (20, "Linge", True))


class LogementExpatrieTests(BaseGH):
    def test_mon_logement_plainte_et_mobilite(self):
        from guesthouse.models import BatimentGH
        from django.utils import timezone
        from residences.models import Batiment, Personnel, Plainte, PlainteCategorie
        j = timezone.localdate()
        b = BatimentGH.objects.create(code="GHX", nom="Villa X")
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=b, numero=0), code="X1")
        t = TypePieceGH.objects.filter(est_chambre=True).first() or TypePieceGH.objects.create(code="ch", label="Chambre", est_chambre=True)
        ch = PieceGH.objects.create(appartement=a, type_piece=t, code="X1-1")
        URL = "/api/guesthouse/mon-logement/"
        self.c.force_authenticate(self.expat.user)
        self.assertEqual(self.c.get(URL).json(), {"camp": None, "guest_house": [], "parcours": None, "courses": []})
        PlainteCategorie.objects.get_or_create(nom="proprete")
        plainte = {"categorie": "proprete", "description": "Draps", "photo_base64": "x" * 200}
        self.assertEqual(self.c.post("/api/plaintes/", plainte, format="json").status_code, 403)
        Batiment.objects.create(residence="R-77", bloc="B", personnel=self.expat, statut="Occupé")
        o = OccupationGH.objects.create(appartement=a, piece=ch, personnel=self.expat, date_arrivee=j, statut="prevue")
        r = self.c.get(URL).json()
        self.assertEqual((r["camp"]["chambre"], [(s["chambre"], s["maison"], s["en_cours"]) for s in r["guest_house"]]), ("R-77", [("X1-1", "Villa X", False)]))
        self.assertEqual(self.c.post("/api/plaintes/", plainte, format="json").json()["batiment_residence"], "R-77")
        OccupationGH.objects.filter(pk=o.pk).update(statut="en_cours")
        p = self.c.post("/api/plaintes/", {**plainte, "description": "Climatiseur"}, format="json")
        self.assertEqual((p.status_code, p.json()["batiment_residence"]), (201, "X1-1"))             # il dort à la Guest House
        self.c.force_authenticate(self.gh)
        self.assertEqual(len([x for x in self.c.get("/api/plaintes/?residence=X1").json().get("results", [])]), 1)
        self.assertEqual(self.c.get("/api/plaintes/export-csv/").status_code in (200, 404), True)
        self.assertEqual(self.c.patch(f"/api/guesthouse/appartements/{a.pk}/", {"code": "X9"}, format="json").status_code, 200)
        self.assertEqual(Plainte.objects.get(pk=p.json()["id"]).lieu, "X9-1")                          # renommage suivi
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.get(URL).json()["guest_house"], [])                                      # chacun le sien
        self.assertEqual([Personnel(type_personnel="visiteur", est_expatrie=e, mobilite_exclue=x).a_droit_mobilite for e, x in ((True, False), (True, True), (False, False))], [True, False, False])

    def test_transit_depart_connu_a_l_avance(self):
        from unittest.mock import patch
        from django.core.cache import cache
        from django.utils import timezone
        from evenements.signals import page_notification
        from .sejours import annoncer_departs
        j = timezone.localdate()
        jour = lambda n: (j + datetime.timedelta(days=n)).isoformat()
        b = BatimentGH.objects.create(code="GHX", nom="Villa X")
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=b, numero=0), code="X1")
        t = TypePieceGH.objects.filter(est_chambre=True).first() or TypePieceGH.objects.create(code="ch", label="Chambre", est_chambre=True)
        ch, ch2 = (PieceGH.objects.create(appartement=a, type_piece=t, code=f"X1-{i}") for i in (1, 2))
        self.c.force_authenticate(self.gh)
        O = "/api/guesthouse/occupations/"
        base = {"piece": ch.pk, "personnel": self.expat.pk, "date_arrivee": jour(0), "type_resident": "transitoire"}
        self.assertIn("date de départ", str(self.c.post(O, base, format="json").json()))                 # de passage : départ obligatoire
        o = self.c.post(O, {**base, "date_depart": jour(3)}, format="json").json()
        # Il annonce lui-même qu'il part plus tôt, vers l'aéroport
        self.c.force_authenticate(self.expat.user)
        D = "/api/guesthouse/mon-depart/"
        with self.captureOnCommitCallbacks(execute=True):
            r = self.c.post(D, {"id": o["id"], "date": jour(1), "heure": "14:30", "vers": "aeroport"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        n = SimpleNotification.objects.filter(user=self.gh, titre__contains="Départ annoncé").get()
        self.assertTrue("à 14:30 → aéroport" in n.message and "Avant" in n.message, n.message)
        self.assertEqual([self.c.post(D, {"id": o["id"], **x}, format="json").status_code for x in ({"date": jour(-1)}, {"date": ""}, {"date": jour(1), "vers": "lune"})], [400] * 3)
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.post(D, {"id": o["id"], "date": jour(2)}, format="json").status_code, 404)  # pas le sien
        OccupationGH.objects.create(appartement=a, piece=ch2, occupant_nom="Sans Date", date_arrivee=j, statut="en_cours", type_resident="transitoire")
        cache.clear()
        with patch("guesthouse.sejours.timezone.localtime", return_value=timezone.localtime().replace(hour=9)):
            annoncer_departs(), annoncer_departs()
        m = SimpleNotification.objects.get(user=self.gh, titre__contains="Départs à venir").message
        self.assertTrue("14:30 → aéroport" in m and "Sans Date" in m, m)
        n = SimpleNotification.objects.get(user=self.expat.user, titre__startswith="🧳")
        self.assertEqual(page_notification(n.titre), "/accueil")
        self.c.force_authenticate(self.gh)
        r = self.c.get("/api/guesthouse/residents/").json()["residents"][0]
        self.assertEqual((r["vers"], r["heure_depart"]), ("aeroport", "14:30"))

    def test_transit_direction_deduite_du_voyage(self):
        from .views import vers_apres_transit
        d = lambda **x: vers_apres_transit(Demande(type_demande="voyage", donnees=x))
        self.assertEqual([d(destination="Camp Roxgold Sango"), d(origine="Camp Roxgold Sango", destination="Abidjan"), d(numero_vol="AF 702"), d()], ["camp", "aeroport", "aeroport", ""])
