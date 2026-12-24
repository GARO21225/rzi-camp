"""Espace de travail du Super Admin : X-Espace trie ses listes, sans jamais changer ses droits (23/12/2026)."""
import datetime

from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import Profile
from guesthouse.models import ArticleStockGH, AppartementGH, BatimentGH, NiveauGH, OccupationGH
from guesthouse.warehouse import enregistrer
from maintenance.models import Incident
from residences.models import Demande, Personnel
from voyages.models import Voyage


def compte(nom, role, **kw):
    u = User.objects.create_user(nom, password="x", **kw)
    Profile.objects.update_or_create(user=u, defaults={"role": role})
    return User.objects.get(pk=u.pk)


class EspaceTests(TestCase):
    def setUp(self):
        self.sa = compte("sa", "admin", is_staff=True, is_superuser=True)
        b = BatimentGH.objects.create(code="GH", nom="GH")
        n = NiveauGH.objects.create(batiment=b, numero=0)
        a = AppartementGH.objects.create(niveau=n, code="GH-A1")
        self.gh = Incident.objects.create(titre="clim GH", description="d", categorie="p", residence="GH-A1", auteur=self.sa)
        self.camp = Incident.objects.create(titre="camp", description="d", categorie="p", residence="B12", auteur=compte("ag", "agent"))
        j = datetime.date.today()
        for nom, expat in (("Expat", True), ("Local", False)):
            u = compte(nom.lower(), "agent")
            p = Personnel.objects.create(nom=nom, prenom="X", societe="S", est_expatrie=expat, user=u)
            Voyage.objects.create(personnel=p, date_depart=j, date_retour_prevue=j)
            Demande.objects.create(type_demande="voyage", demandeur=u)
            if expat:      # passe par la Guest House : son voyage la concerne
                OccupationGH.objects.create(appartement=a, personnel=p, date_arrivee=j, date_depart=j)

    def _get(self, url, espace=None, u=None):
        c = APIClient()
        h = {"HTTP_AUTHORIZATION": f"Bearer {AccessToken.for_user(u or self.sa)}", **({"HTTP_X_ESPACE": espace} if espace else {})}
        r = c.get(url, **h)
        self.assertEqual(r.status_code, 200, (url, r.content[:200]))
        return r.json()

    def _nb(self, url, *a, **k):
        d = self._get(url, *a, **k)
        return len(d["results"] if isinstance(d, dict) and "results" in d else d)

    def test_listes_par_espace(self):
        for url, tout, camp, gh in (("/api/voyages/", 2, 2, 1), ("/api/demandes/", 2, 2, 1), ("/api/incidents/", 2, 1, 1), ("/api/incidents/liste/", 2, 1, 1)):
            self.assertEqual([self._nb(url), self._nb(url, "camp"), self._nb(url, "guesthouse"), self._nb(url, "n'importe quoi")], [tout, camp, gh, tout], url)
        Incident.objects.create(titre="camp par sa", description="d", categorie="p", residence="B13", auteur=self.sa)
        self.assertEqual([self._nb(u, "guesthouse") for u in ("/api/incidents/", "/api/incidents/liste/")], [1, 1])
        self.assertEqual([self._get("/api/incidents/stats-sql/", e)["ouverts"] for e in (None, "camp", "guesthouse")], [3, 2, 1])

    def test_droits_inchanges(self):
        self.assertEqual(self._get(f"/api/incidents/{self.gh.id}/", "camp")["titre"], "clim GH")      # lien direct
        self.assertEqual(self._get(f"/api/incidents/{self.camp.id}/", "guesthouse")["titre"], "camp")
        ag = User.objects.get(username="local")
        self.assertEqual(self._nb("/api/voyages/", "guesthouse", ag), self._nb("/api/voyages/", None, ag))   # en-tête ignoré
        ac = compte("ac", "admin_camp", is_staff=True)
        self.assertEqual(self._nb("/api/incidents/", "guesthouse", ac), 1)      # Admin Camp : jamais la Guest House
        self.assertNotIn("clim GH", str(self._get("/api/incidents/", "guesthouse", ac)))

    def test_entrepot_prix_et_sorties(self):
        a = ArticleStockGH.objects.create(nom="Savon", seuil_alerte=5)
        ArticleStockGH.objects.create(nom="Neuf")
        enregistrer(a.pk, "entree", 10, self.sa, prix_unitaire=1000, fournisseur="A")
        enregistrer(a.pk, "entree", 10, self.sa, prix_unitaire=1500, fournisseur="B")
        enregistrer(a.pk, "entree", 1, self.sa)
        enregistrer(a.pk, "sortie", 4, self.sa)
        enregistrer(a.pk, "sortie", 3, self.sa)
        l = {x["nom"]: x for x in self._get("/api/guesthouse/warehouse/articles/")}
        self.assertEqual([l["Savon"][k] for k in ("stock", "dernier_prix", "dernier_fournisseur", "sorties_30j", "nb_mouvements")], [14, 1500, "B", 7, 5])
        self.assertEqual([l["Neuf"][k] for k in ("dernier_prix", "sorties_30j", "dernier_mouvement")], [None, 0, None])
