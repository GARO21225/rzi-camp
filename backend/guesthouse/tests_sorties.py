"""Sorties en ville : droits, lieux, itinéraire, retour. Aucun appel réseau réel."""
from unittest import mock

from django.core.cache import cache

from guesthouse import sorties
from guesthouse.models import BatimentGH, LieuSortieGH, ZoneSortieGH
from guesthouse.tests import BaseGH

URL = "/api/guesthouse/sorties/"


def noeud(i, nom, lat, lng, **tags):
    return {"type": "node", "id": i, "lat": lat, "lon": lng, "tags": {"name": nom, **tags}}


class SortiesTests(BaseGH):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.b = BatimentGH.objects.create(code="GH", nom="Guest House", latitude=5.35, longitude=-3.98)
        ZoneSortieGH.objects.create(cle=sorties.VERSION_FICHIER)      # fichier de lieux : seulement dans LieuxDuFichierTests

    def osm(self, *elements, distances=None):
        def rep(url, donnees=None, delai=8):
            if "overpass" in url:
                return {"elements": list(elements)}
            n = url.split("/driving/")[1].split("?")[0].count(";")
            return {"distances": [[0] + [1234.4] * n], "durations": [[0] + [300.2] * n]}
        return mock.patch.object(sorties, "_json", side_effect=rep)

    def test_droits(self):
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.get(URL).status_code, 403)
        self.assertFalse(self.c.get("/api/auth/me/").json().get("profile", {}).get("acces_sorties"))
        self.c.force_authenticate(self.expat.user)
        r = self.c.get(URL).json()
        self.assertEqual((r["guest_houses"][0]["latitude"], r["admin"]), (5.35, False))
        for m, u in (("post", URL), ("post", URL + "actualiser/")):
            self.assertEqual(getattr(self.c, m)(u, {"nom": "X"}, format="json").status_code, 403)

    def test_agent_de_passage_acces_automatique(self):
        from datetime import timedelta
        from django.utils import timezone
        from evenements.models import SimpleNotification
        from evenements.signals import page_notification
        from guesthouse.models import AppartementGH, NiveauGH, PieceGH, TypePieceGH
        from residences.models import Demande
        agent, j = self.local_user, timezone.localdate()
        acces = lambda: sorties.acces_sorties(type(agent).objects.get(pk=agent.pk))
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=self.b, numero=9), code="Z9")
        t = TypePieceGH.objects.filter(est_chambre=True).first() or TypePieceGH.objects.create(code="ch", label="Chambre", est_chambre=True)
        ch = PieceGH.objects.create(appartement=a, type_piece=t, code="Z9-1")
        self.assertFalse(acces())
        self.c.force_authenticate(self.gh)
        d = {"piece": ch.pk, "date_arrivee": j.isoformat(), "date_depart": (j + timedelta(days=2)).isoformat()}
        r = self.c.post("/api/guesthouse/occupations/", {**d, "occupant_nom": "Awa Kone"}, format="json")
        etat = lambda: self.c.get("/api/guesthouse/residents/").json()["residents"][0]["acces"]
        self.assertEqual(etat(), "non_relie")
        self.assertEqual((r.status_code, acces()), (201, False))                                  # nom libre : personne à qui l'ouvrir
        url = f"/api/guesthouse/occupations/{r.json()['id']}/"
        self.assertEqual(self.c.patch(url, {"personnel": agent.personnel.pk}, format="json").status_code, 200)
        self.assertTrue(acces())
        self.assertEqual(etat(), "ok")
        type(agent).objects.filter(pk=agent.pk).update(is_active=False)
        self.assertEqual(etat(), "sans_compte")
        type(agent).objects.filter(pk=agent.pk).update(is_active=True)
        self.c.patch(url, {"notes": "x"}, format="json")
        n = SimpleNotification.objects.get(user=agent, titre=sorties.TITRE_ACCES)
        self.assertEqual(page_notification(n.titre), "/sorties")
        self.c.post(url + "arriver/", {}, format="json")
        self.assertTrue(acces())
        self.assertEqual(self.c.post(url + "partir/", {}, format="json").status_code, 200)
        self.assertFalse(acces())                                                                # parti : l'accès se ferme tout seul
        v = Demande.objects.create(type_demande="voyage", demandeur=agent, date_debut_souhaitee=j, donnees={"transit_guesthouse": True}, statut="en_attente")
        self.assertFalse(acces())
        for depart, attendu in ((j, True), (j - timedelta(days=1), False)):
            Demande.objects.filter(pk=v.pk).update(statut="validee", donnees={"transit_guesthouse": True, "gh_arrivee": (j - timedelta(days=2)).isoformat(), "gh_depart": depart.isoformat()})
            self.assertEqual(acces(), attendu)

    def test_mise_a_jour_garde_les_choix_de_l_admin(self):
        a, b_, c = noeud(1, "Chez Awa", 5.36, -3.98, amenity="restaurant"), noeud(2, "Maquis du Port", 5.351, -3.98, amenity="restaurant"), noeud(3, "Cinéma", 5.4, -3.98, amenity="cinema")
        doublon = {"type": "way", "id": 9, "center": {"lat": 5.36001, "lon": -3.98001}, "tags": a["tags"]}
        with self.osm(a, b_, c, doublon, noeud(4, "", 5.3, -3.9, amenity="bar"), noeud(5, "Garage", 5.3, -3.9, shop="car")):
            self.assertEqual(sorties.actualiser_lieux(), 3)
        self.assertEqual(list(LieuSortieGH.objects.order_by("osm_id").values_list("nom", "categorie", "distance_m")),
                         [("Chez Awa", "restaurant", 1234), ("Maquis du Port", "maquis", 1234), ("Cinéma", "loisir", 1234)])
        self.c.force_authenticate(self.gh)
        awa, port, cine = LieuSortieGH.objects.order_by("osm_id")
        self.assertEqual(self.c.patch(f"{URL}{awa.id}/", {"nom": "Chez Awa Plateau", "recommande": True}, format="json").status_code, 200)
        self.assertTrue(self.c.delete(f"{URL}{port.id}/").data["masque"])
        with self.osm(a, b_):                                   # le cinéma a disparu d'OpenStreetMap
            sorties.actualiser_lieux()
        self.assertEqual(list(LieuSortieGH.objects.order_by("osm_id").values_list("nom", "actif")), [("Chez Awa Plateau", True), ("Maquis du Port", False)])
        with self.osm(*[noeud(100 + i, f"Bar {i}", 5.36, -3.98 + i / 100, amenity="bar") for i in range(6)]):
            sorties.actualiser_lieux()
        with self.osm(a):                                       # réponse anormalement courte : rien n'est retiré
            sorties.actualiser_lieux()
        self.assertEqual(LieuSortieGH.objects.filter(categorie="maquis", actif=True).count(), 6)
        LieuSortieGH.objects.filter(nom__startswith="Bar ").delete()
        with self.osm():                                        # réponse vide : rien n'est effacé
            self.assertEqual(sorties.actualiser_lieux(), 0)
        self.assertEqual(LieuSortieGH.objects.count(), 2)
        self.c.force_authenticate(self.expat.user)
        self.assertEqual([x["nom"] for x in self.c.get(URL).json()["lieux"]], ["Chez Awa Plateau"])

    def test_serveur_refuse_le_telephone_prend_le_relais(self):
        from unittest.mock import patch
        self.c.force_authenticate(self.gh)
        with patch("guesthouse.sorties._json", side_effect=OSError("406")):
            r = self.c.post(URL + "actualiser/")
        self.assertEqual((r.status_code, r.json()["lieux"], len(r.json()["a_lire"])), (200, 0, 1))
        m = r.json()["a_lire"][0]
        self.assertIn("around:12000,5.35", m["requete"])
        bon = noeud(1, "Chez Awa", 5.36, -3.98, amenity="restaurant")
        with self.osm():
            for mauvais in (None, {}, {"elements": [1]}, {"elements": [{"type": "node", "id": 1, "lat": 48.8, "lon": 2.3}]}, {"elements": [{**bon, "tags": {"name": 3}}]}):
                self.assertEqual(self.c.post(URL + "recevoir/", {"maison": m["maison"], "reponse": mauvais}, format="json").status_code, 400, mauvais)
            self.assertEqual(self.c.post(URL + "recevoir/", {"maison": m["maison"], "reponse": {"elements": [bon]}}, format="json").json(), {"lieux": 1})
            self.assertEqual(self.c.post(URL + "recevoir/", {"maison": 0, "reponse": {"elements": [bon]}}, format="json").status_code, 400)
            self.c.force_authenticate(self.expat.user)
            self.assertEqual(self.c.post(URL + "recevoir/", {"maison": m["maison"], "reponse": {"elements": [bon]}}, format="json").status_code, 403)
        self.assertTrue(LieuSortieGH.objects.filter(nom="Chez Awa").exists())

    def test_une_mise_a_jour_par_semaine(self):
        with self.osm(noeud(1, "A", 5.36, -3.98, amenity="bar")) as m:
            self.assertEqual((sorties.actualiser_si_besoin(), sorties.actualiser_si_besoin()), (1, 0))
        self.assertEqual(m.call_count, 2)
        BatimentGH.objects.update(latitude=None)
        self.assertEqual(sorties.actualiser_si_besoin(), 0)

    def test_lieux_autour_de_la_personne_sans_guest_house(self):
        BatimentGH.objects.update(latitude=None, longitude=None)
        self.c.force_authenticate(self.expat.user)
        autour = lambda de="5.3512,-3.9876": self.c.post(URL + "autour/", {"de": de}, format="json").json()
        with self.osm(noeud(1, "Chez Awa", 5.36, -3.98, amenity="restaurant"), noeud(2, "Cocody", 5.35, -3.99, place="suburb")) as m:
            r = autour()
            self.assertEqual(([x["nom"] for x in r["lieux"]], r["etat"]), (["Chez Awa", "Cocody"], "ok"))
            envoye = m.call_args_list[0][0][1].decode()
            self.assertIn("5.400000%2C-4.000000", envoye)                      # centre arrondi du carré…
            self.assertNotIn("5.3512", envoye)                                 # … jamais la position exacte
            autour("5.3699,-4.01")
            self.assertEqual(m.call_count, 1)                                  # même carré : déjà connu
        with self.osm(noeud(3, "Bar du Camp", 8.11, -6.82, amenity="bar")):
            self.assertEqual([x["nom"] for x in autour("8.111,-6.822")["lieux"]], ["Bar du Camp"])
        self.assertEqual(LieuSortieGH.objects.count(), 3)                      # charger une zone n'efface pas les autres
        self.assertEqual(self.c.get(URL).json()["lieux"], [])
        with mock.patch.object(sorties, "_json", side_effect=OSError) as m:
            self.assertEqual((autour("7.69,-5.03")["etat"], autour("7.69,-5.03")["etat"]), ("panne", "panne"))
            self.assertEqual(m.call_count, 2)                                  # deux serveurs, puis on attend 2 minutes
        cache.add("gh_zone_chargement", 1, 60)
        self.assertEqual(autour("6.8,-5.3")["etat"], "en_cours")
        self.assertEqual(self.c.post(URL + "autour/", {"de": "abc"}, format="json").status_code, 400)
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.post(URL + "autour/", {"de": "5.3,-4"}, format="json").status_code, 403)

    def test_itineraire_et_panne(self):
        self.c.force_authenticate(self.expat.user)
        route = {"routes": [{"distance": 2500.6, "duration": 420, "geometry": {"coordinates": [[-3.98, 5.35], [-3.97, 5.36]]}, "legs": [{"steps": [
            {"distance": 100, "name": "Rue des Jardins", "maneuver": {"type": "depart", "location": [-3.98, 5.35]}},
            {"distance": 900, "name": "", "maneuver": {"type": "turn", "modifier": "left", "location": [-3.975, 5.352]}},
            {"distance": 50, "name": "Bd Latrille", "maneuver": {"type": "roundabout", "exit": 2, "modifier": "right", "location": [-3.972, 5.355]}},
            {"distance": 0, "name": "", "maneuver": {"type": "arrive", "location": [-3.97, 5.36]}}]}]}]}
        with mock.patch.object(sorties, "_json", return_value=route) as m:
            r = self.c.get(URL + "itineraire/?de=5.35,-3.98&vers=5.36,-3.97").json()
            self.c.get(URL + "itineraire/?de=5.35,-3.98&vers=5.36,-3.97")
        self.assertEqual((m.call_count, r["source"], r["distance_m"], r["trace"][0]), (1, "route", 2501, [5.35, -3.98]))
        self.assertEqual([(e["genre"], e["sens"], e["sortie"], e["rue"]) for e in r["etapes"]],
                         [("depart", "", None, "Rue des Jardins"), ("turn", "left", None, ""), ("roundabout", "right", 2, "Bd Latrille"), ("arrive", "", None, "")])
        with mock.patch.object(sorties, "_json", side_effect=OSError):
            self.assertEqual(self.c.get(URL + "itineraire/?de=5.35,-3.98&vers=5.45,-3.98").status_code, 503)      # jamais une ligne droite
        self.assertEqual(self.c.get(URL + "itineraire/?de=abc&vers=1,2").status_code, 400)
        with mock.patch.object(sorties, "_json", return_value=route):
            self.assertEqual([self.c.get(URL + "itineraire/?de=5.35,-3.98&vers=5.36,-3.97").status_code for _ in range(32)][-1], 429)

    def test_retour_au_batiment_ou_l_on_loge(self):
        self.assertEqual(sorties.maisons(self.expat.user), ([self.b], None))
        from django.utils import timezone
        from guesthouse.models import AppartementGH, NiveauGH, OccupationGH
        b2 = BatimentGH.objects.create(code="GH2", nom="Villa 2", latitude=5.30, longitude=-3.90)
        a = AppartementGH.objects.create(niveau=NiveauGH.objects.create(batiment=b2, numero=0), code="V2")
        OccupationGH.objects.create(appartement=a, personnel=self.expat, date_arrivee=timezone.localdate(), statut="en_cours")
        self.c.force_authenticate(self.expat.user)
        self.assertEqual([(m["nom"], m["mienne"]) for m in self.c.get(URL).json()["guest_houses"]], [("Guest House", False), ("Villa 2", True)])
        with self.osm(noeud(1, "A", 5.31, -3.91, amenity="bar"), noeud(2, "B", 5.349, -3.979, amenity="bar")) as m:
            sorties.actualiser_si_besoin(), sorties.actualiser_si_besoin()
        self.assertEqual(sum("overpass" in c[0][0] for c in m.call_args_list), 2)          # une zone par maison
        self.c.force_authenticate(self.gh)
        G = "/api/guesthouse/batiments/"
        self.assertIn("séjour", self.c.delete(f"{G}{b2.pk}/").json()["error"])               # quelqu'un y loge : on ne la retire pas
        OccupationGH.objects.update(statut="terminee")
        self.assertTrue(self.c.delete(f"{G}{b2.pk}/").json()["archive"])
        self.assertEqual((len(self.c.get(G).json()), len(self.c.get(G + "?tous=1").json()), len(self.c.get(URL).json()["guest_houses"])), (1, 2, 1))
        self.assertEqual(self.c.patch(f"{G}{b2.pk}/", {"actif": True}, format="json").status_code, 200)
        self.assertEqual(len(self.c.get(URL).json()["guest_houses"]), 2)
        BatimentGH.objects.update(latitude=None, longitude=None)
        self.c.force_authenticate(self.expat.user)
        self.assertEqual(self.c.get(URL).json()["guest_houses"], [])
        self.c.force_authenticate(self.gh)
        self.assertEqual(self.c.post(URL + "actualiser/").status_code, 400)


class LieuxDuFichierTests(BaseGH):
    """23/12/2026, Edgar : « les points d'intérêt ne marchent pas ». OpenStreetMap refuse le serveur : les lieux sont là quand même."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.c.force_authenticate(self.gh)

    def test_lieux_sans_aucun_service_exterieur(self):
        LieuSortieGH.objects.create(osm_id="n1", nom="PHARMACIE des Allées", categorie="sante", latitude=1, longitude=1)
        with mock.patch.object(sorties, "_json", side_effect=OSError("coupé")) as appel:
            r = self.c.post("/api/guesthouse/sorties/autour/", {"de": "5.354,-4.002"}, format="json").json()
            self.assertEqual(r["etat"], "ok")
            appel.assert_not_called()
        self.assertGreater(len(r["lieux"]), 300)
        for c in ("restaurant", "maquis", "hotel", "supermarche", "marche", "cafe", "loisir", "sante", "banque", "quartier"):
            self.assertTrue(any(x["categorie"] == c for x in r["lieux"]), c)
        n = LieuSortieGH.objects.count()
        self.assertEqual((sorties.semer_lieux(), LieuSortieGH.objects.count()), (0, n))      # une seule fois

    def test_au_camp_et_recherche_dans_tout_le_pays(self):
        """Edgar : « les lieux sont introuvables ». Aucun lieu connu à moins de 20 km du camp : les plus proches, tout de suite."""
        with mock.patch.object(sorties, "_json", side_effect=OSError("coupé")) as appel:
            r = self.c.post("/api/guesthouse/sorties/autour/", {"de": "8.11,-6.85"}, format="json").json()
            self.assertEqual((r["etat"], len([x for x in r["lieux"] if x["categorie"] != "quartier"])), ("ok", 40))
            for q in ("cocody", "PLATEAU", "séguéla"):
                l = self.c.post("/api/guesthouse/sorties/chercher/", {"q": q, "de": "8.11,-6.85"}, format="json").json()["lieux"]
                self.assertTrue(l, q)
            self.assertEqual(self.c.post("/api/guesthouse/sorties/chercher/", {"q": "Cocody", "de": "8.11,-6.85"}, format="json").json()["lieux"][0]["nom"], "Cocody")
            appel.assert_not_called()
        self.assertEqual(self.c.post("/api/guesthouse/sorties/chercher/", {"q": "a"}, format="json").json()["lieux"], [])
        # La zone est complétée ensuite, en arrière-plan, une seule fois
        with mock.patch.object(sorties, "_json", return_value={"elements": [noeud(7, "Maquis du Village", 8.11, -6.84, amenity="bar")]}):
            self.assertEqual((sorties.actualiser_si_besoin(), sorties.actualiser_si_besoin()), (1, 0))
        r = self.c.post("/api/guesthouse/sorties/autour/", {"de": "8.11,-6.85"}, format="json").json()
        self.assertIn("Maquis du Village", [x["nom"] for x in r["lieux"]])
        # Edgar : « Je cherchais soccoce (hyper marché) et on dit impossible »
        for q in ("soccoce", "Sococé", "hyper marche soccoce", "hypermarché sococe", "sokoce", "socosse"):
            l = [x["nom"].lower() for x in self.c.post("/api/guesthouse/sorties/chercher/", {"q": q, "de": "5.35,-3.99"}, format="json").json()["lieux"]]
            self.assertTrue(l and "sococ" in l[0].replace("é", "e"), (q, l[:5]))
        l = self.c.post("/api/guesthouse/sorties/chercher/", {"q": "hyper marché", "de": "5.35,-3.99"}, format="json").json()["lieux"]
        self.assertTrue(len(l) > 20 and l[0]["categorie"] == "supermarche")
        self.assertEqual(self.c.post("/api/guesthouse/sorties/chercher/", {"q": "zzqxwv"}, format="json").json()["lieux"], [])
        self.c.force_authenticate(self.local_user)
        self.assertEqual(self.c.post("/api/guesthouse/sorties/chercher/", {"q": "cocody"}, format="json").status_code, 403)

    def test_nouvelle_version_garde_les_choix_et_pas_de_doublon(self):
        sorties.semer_lieux()
        a, b = LieuSortieGH.objects.filter(categorie="restaurant").order_by("id")[:2]
        LieuSortieGH.objects.filter(pk=a.pk).update(nom="Corrigé", modifie=True)
        LieuSortieGH.objects.filter(pk=b.pk).delete()
        LieuSortieGH.objects.create(osm_id="n9", nom=b.nom.upper(), categorie="restaurant", latitude=b.latitude, longitude=b.longitude)
        ZoneSortieGH.objects.all().delete()
        self.assertEqual(sorties.semer_lieux(), 0)
        a.refresh_from_db()
        self.assertEqual(a.nom, "Corrigé")
        # OpenStreetMap répond ensuite : ni doublon, ni lieu du fichier effacé
        n = LieuSortieGH.objects.filter(osm_id__startswith="v").count()
        el = {"type": "node", "id": 5, "lat": a.latitude, "lon": a.longitude, "tags": {"name": "Corrigé", "amenity": "restaurant"}}
        with mock.patch.object(sorties, "_json", return_value={"elements": [el]}):
            sorties.copier_lieux((a.latitude, a.longitude))
        self.assertEqual((LieuSortieGH.objects.filter(osm_id__startswith="v").count(), LieuSortieGH.objects.filter(osm_id="n5").count()), (n, 0))
