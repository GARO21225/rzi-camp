"""Écran Demandes de l'espace Guest House et sites d'origine (étape 6)."""
import datetime

from guesthouse.models import HebergementExterneGH, OccupationGH, SiteOrigineGH
from residences.models import Demande, Personnel

from .tests import BaseGH, _compte

URL, SITES = "/api/guesthouse/demandes/", "/api/guesthouse/sites-origine/"


class ListeDemandesTests(BaseGH):
    def get(self, user, **p):
        self.c.force_authenticate(user)
        return self.c.get(URL, p)

    def lignes(self, user=None, **p):
        r = self.get(user or self.gh, **p)
        self.assertEqual(r.status_code, 200, r.content)
        return {x["id"]: x for x in r.data["demandes"]}

    def heberge(self, user=None, ou="guesthouse", **x):
        d = datetime.date.fromisoformat(self.dans5)
        return Demande.objects.create(type_demande="reservation_residence", demandeur=user or self.expat_user, donnees={"hebergement": ou},
                                      **{"date_debut_souhaitee": d, "date_fin_souhaitee": d + datetime.timedelta(days=3), **x})

    def test_reserve_aux_administrateurs_guest_house(self):
        for u in (self.expat_user, self.local_user, self.camp):
            self.assertEqual(self.get(u).status_code, 403)

    def test_perimetre_et_contenu(self):
        site = SiteOrigineGH.objects.create(nom="Site fictif")
        Personnel.objects.filter(pk=self.expat.pk).update(site_origine=site)
        v, h, camp = self.creer_demande_voyage(self.expat_user), self.heberge(), self.heberge(ou="camp")
        local = self.creer_demande_voyage(self.local_user)
        for u in (self.gh, self.super):
            l = self.lignes(u)
            self.assertEqual(set(l), {v.id, h.id})
        self.assertEqual((l[v.id]["site"], l[v.id]["pays"], l[v.id]["vol"], l[v.id]["origine"]), ("Site fictif", "Canada", "AF 357", "Toronto"))
        self.assertIsNone(l[v.id]["logement"])                       # voyage sans passage par la Guest House
        self.assertEqual(l[h.id]["logement"]["genre"], "a_loger")
        self.assertFalse(l[h.id]["camp"])
        # Lien d'une notification : le Super Admin ouvre une demande du camp, l'Admin Guest House non
        self.assertTrue(self.lignes(self.super, demande=camp.id)[camp.id]["camp"])
        self.assertTrue(self.lignes(self.super, demande=local.id)[local.id]["camp"])
        for x in (camp.id, local.id, "abc", "9" * 30):
            self.assertEqual(self.get(self.gh, demande=x).status_code, 404)

    def test_logement_trouve_passe_ou_refuse(self):
        h, seul, refusee, passee = self.heberge(), self.heberge(), self.heberge(statut="rejetee"), self.heberge(
            date_debut_souhaitee=datetime.date(2020, 1, 1), date_fin_souhaitee=datetime.date(2020, 1, 4))
        OccupationGH.objects.create(hotel=True, hotel_nom="Ivoire", personnel=self.expat, occupant_nom="J", demande=h, date_arrivee=h.date_debut_souhaitee, statut="prevue")
        HebergementExterneGH.objects.create(demande=seul, solution="autonome")
        l = self.lignes()
        self.assertEqual((l[h.id]["logement"]["genre"], l[h.id]["logement"]["libelle"]), ("hotel", "Hôtel Ivoire"))
        self.assertEqual(l[seul.id]["logement"]["genre"], "autonome")
        self.assertIsNone(l[refusee.id]["logement"])
        self.assertIsNone(l[passee.id]["logement"])

    def test_nombre_de_requetes_independant_du_nombre_de_demandes(self):
        def compter():
            from django.db import connection
            from django.test.utils import CaptureQueriesContext
            with CaptureQueriesContext(connection) as q:
                self.lignes()
            return len(q)
        site = SiteOrigineGH.objects.create(nom="S")
        self.heberge()
        a = compter()
        for i in range(6):
            u = _compte(f"x{i}")
            Personnel.objects.create(nom=f"N{i}", prenom="P", societe="S", est_expatrie=True, user=u, site_origine=site)
            self.heberge(u)
        self.assertLessEqual(compter(), a + 1)


class SitesOrigineTests(BaseGH):
    def test_liste_vide_puis_geree_par_l_admin_guest_house(self):
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.get(SITES).data, [])                 # aucun site créé d'office
        s = self.c.post(SITES, {"nom": "  Site   fictif "}, format="json").data
        self.assertEqual(s["nom"], "Site fictif")
        self.assertEqual(self.c.post(SITES, {"nom": "site FICTIF"}, format="json").status_code, 400)
        r = self.c.patch(f"/api/personnel/{self.expat.pk}/", {"site_origine": s["id"]}, format="json")
        self.assertEqual((r.status_code, r.data["site_origine"]), (200, s["id"]))
        r = self.c.delete(f"{SITES}{s['id']}/")
        self.assertEqual(r.status_code, 409)
        self.assertIn("Une fiche", r.data["error"])
        self.assertEqual(self.c.patch(f"{SITES}{s['id']}/", {"nom": "Autre nom"}, format="json").status_code, 200)
        self.assertEqual(self.c.get(f"/api/guesthouse/fiches/{self.expat.pk}/").data["personne"]["site"], "Autre nom")
        self.assertEqual([p["site"] for p in self.c.get("/api/guesthouse/fiches/").data["personnes"]], ["Autre nom"])
        self.c.patch(f"/api/personnel/{self.expat.pk}/", {"site_origine": None}, format="json")
        self.assertEqual(self.c.delete(f"{SITES}{s['id']}/").status_code, 204)

    def test_l_admin_camp_choisit_un_site_mais_ne_change_pas_la_liste(self):
        SiteOrigineGH.objects.create(nom="S")
        self.c.force_authenticate(self.camp)
        self.assertEqual(len(self.c.get(SITES).data), 1)
        self.assertEqual(self.c.post(SITES, {"nom": "T"}, format="json").status_code, 403)
        self.c.force_authenticate(self.expat_user)
        self.assertEqual(self.c.get(SITES).status_code, 403)
