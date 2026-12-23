from django.test import TestCase
from django.contrib.auth.models import User
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from residences.models import Personnel, Batiment
from .models import Evenement, Notification, SimpleNotification, AlerteCampus
from .views import EvenementViewSet


class EvenementNotificationTests(TestCase):
    def setUp(self):
        self.rf = APIRequestFactory()
        self.admin = User.objects.create_superuser("adm", "a@a.com", "pass")
        self.u = User.objects.create_user("arlete", "ar@a.com", "pass")
        self.p = Personnel.objects.create(nom="Arlete", prenom="X", societe="ROXGOLD", numero="EV1", telephone="1", type_personnel="roxgold", user=self.u)
        Batiment.objects.create(residence="E01", bloc="E", statut="Occupé", personnel=self.p)

    def _creer(self, **extra):
        data = {"titre": "Incendie", "description": "Évacuer", "type_event": "alerte",
                "date_debut": timezone.now().isoformat(), **extra}
        req = self.rf.post("/api/evenements/", data, format="json")
        force_authenticate(req, user=self.admin)
        return EvenementViewSet.as_view({"post": "create"})(req)

    def test_creation_notifie_les_residents_et_declenche_la_cloche(self):
        r = self._creer(notifier_residents=True)
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["residents_notifies"], 1)
        self.assertEqual(Notification.objects.filter(personnel=self.p).count(), 1)
        n = SimpleNotification.objects.get(user=self.u)
        self.assertEqual(n.type_notif, "alerte")   # événement d'alerte => notification urgente

    def test_creation_sans_notification_si_refus_explicite(self):
        r = self._creer(notifier_residents=False)
        self.assertEqual(r.status_code, 201)
        self.assertEqual(Notification.objects.count(), 0)

    def test_pulse_expose_la_signature_des_alertes_a_tous(self):
        from rzi_camp.pulse import _calculer
        autre = User.objects.create_user("sansfiche", "s@a.com", "pass")
        avant = _calculer(autre)["alertes"]["sig"]
        AlerteCampus.objects.create(message="Danger", type_alerte="danger", cree_par=self.admin)
        apres = _calculer(autre)["alertes"]["sig"]
        self.assertNotEqual(avant, apres)


class WebPushTests(TestCase):
    def test_chiffrement_rfc8291_aller_retour(self):
        """Le message chiffré se déchiffre côté « navigateur » avec ses clés (RFC 8291)."""
        import base64
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from cryptography.hazmat.primitives.kdf.hkdf import HKDF
        from . import push
        ua = ec.generate_private_key(ec.SECP256R1())
        ua_pub = push._pub_bytes(ua.public_key())
        auth = b"0123456789abcdef"
        corps = push.chiffrer(b'{"titre":"ok"}', push._b64u(ua_pub), push._b64u(auth))
        sel, idlen = corps[:16], corps[20]
        as_pub, chiffre = corps[21:21 + idlen], corps[21 + idlen:]
        secret = ua.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub))
        prk = HKDF(hashes.SHA256(), 32, auth, b"WebPush: info\0" + ua_pub + as_pub).derive(secret)
        cek = HKDF(hashes.SHA256(), 16, sel, b"Content-Encoding: aes128gcm\0").derive(prk)
        nonce = HKDF(hashes.SHA256(), 12, sel, b"Content-Encoding: nonce\0").derive(prk)
        clair = AESGCM(cek).decrypt(nonce, chiffre, None)
        self.assertEqual(clair, b'{"titre":"ok"}\x02')

    def test_abonnement_et_push_sur_notification(self):
        from unittest import mock
        from django.contrib.auth.models import User
        from rest_framework.test import APIClient
        from .models import SimpleNotification, PushSubscription
        u = User.objects.create_user("pushu", "p@a.com", "pass")
        c = APIClient(); c.force_authenticate(u)
        self.assertTrue(c.get("/api/push/cle/").data["cle"])
        r = c.post("/api/push/abonner/", {"subscription": {"endpoint": "https://push.example/abc", "keys": {"p256dh": "BP" + "A" * 85, "auth": "A" * 22}}}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(PushSubscription.objects.filter(user=u).count(), 1)
        appels = []
        with mock.patch("evenements.push._envoyer_un", side_effect=lambda *a: appels.append(a)):
            with self.captureOnCommitCallbacks(execute=True):
                SimpleNotification.objects.create(user=u, titre="Événement", message="x", type_notif="alerte")
            import time; time.sleep(0.3)
        self.assertEqual(len(appels), 1)
        self.assertTrue(appels[0][2])  # urgent

    def test_push_natif_sans_credentials_fcm_ne_plante_pas(self):
        """FCM_SERVICE_ACCOUNT_JSON absent (cas par défaut tant qu'Edgar n'a pas créé le projet
        Firebase) : push.envoyer() doit continuer silencieusement, sans exception ni appel réseau."""
        from unittest import mock
        from django.contrib.auth.models import User
        from . import push, push_natif
        u = User.objects.create_user("sanscred", "s@a.com", "pass")
        with mock.patch.dict("os.environ", {}, clear=False):
            import os
            os.environ.pop("FCM_SERVICE_ACCOUNT_JSON", None)
            with mock.patch("requests.post") as m:
                with self.captureOnCommitCallbacks(execute=True):
                    push.envoyer([u.pk], "Titre", "corps")
                self.assertFalse(m.called)

    def test_enregistrement_jeton_natif_puis_envoi_fcm(self):
        """Un appareil Android enregistré reçoit bien un appel FCM v1 (requests.post mocké), avec le
        bon jeton OAuth2 signé à partir du compte de service."""
        import json as _json
        from unittest import mock
        from django.contrib.auth.models import User
        from rest_framework.test import APIClient
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.hazmat.primitives import serialization
        from .models import AppareilPushNatif
        from . import push_natif

        u = User.objects.create_user("natifu", "n@a.com", "pass")
        c = APIClient(); c.force_authenticate(u)
        r = c.post("/api/push/token-natif/", {"token": "FCM-TOKEN-ABC", "plateforme": "android"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(AppareilPushNatif.objects.filter(user=u, plateforme="android").count(), 1)

        r = c.post("/api/push/token-natif/", {"token": "mauvais", "plateforme": "windows"}, format="json")
        self.assertEqual(r.status_code, 400)

        cle = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        pem = cle.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
        compte = _json.dumps({"client_email": "svc@test.iam.gserviceaccount.com", "private_key": pem, "project_id": "rzi-camp-test"})

        appels = []
        def _post_fake(url, **kw):
            appels.append((url, kw))
            if "oauth2.googleapis.com" in url:
                return mock.Mock(status_code=200, json=lambda: {"access_token": "abc123", "expires_in": 3600}, raise_for_status=lambda: None)
            return mock.Mock(status_code=200, text="{}")

        with mock.patch.dict("os.environ", {"FCM_SERVICE_ACCOUNT_JSON": compte}):
            push_natif._jeton_cache.update({"valeur": None, "expire": 0})
            with mock.patch("requests.post", side_effect=_post_fake):
                with self.captureOnCommitCallbacks(execute=True):
                    push_natif.envoyer([u.pk], "Titre", "Corps", "/x")
                import time; time.sleep(0.3)
        self.assertEqual(len(appels), 2)  # 1 échange OAuth2 + 1 envoi FCM
        self.assertIn("fcm.googleapis.com/v1/projects/rzi-camp-test/messages:send", appels[1][0])
        self.assertEqual(appels[1][1]["headers"]["Authorization"], "Bearer abc123")

    def test_jwt_vapid_verifiable_avec_la_cle_publique(self):
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
        from . import push
        priv, pub = push.cles()
        jwt = push._jwt_vapid("https://fcm.googleapis.com/fcm/send/xyz", priv, "mailto:a@b.c")
        e, c, sig = jwt.split(".")
        raw = push._unb64u(sig)
        cle = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), push._unb64u(pub))
        cle.verify(encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")), f"{e}.{c}".encode(), ec.ECDSA(hashes.SHA256()))


class RelaisWhatsappNotificationsTests(TestCase):
    """Copie WhatsApp des notifications de la cloche, par catégorie (Paramétrage)."""

    def setUp(self):
        from django.contrib.auth.models import User
        from residences.models import Personnel
        from accounts.models import Parametre
        self.u = User.objects.create_user("tech_wa", password="x")
        Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD", user=self.u,
                                 telephone="0701234567", numero_whatsapp="0709999999")
        Parametre.objects.update_or_create(cle="whatsapp_provider", defaults={"valeur": "meta"})

    def _envois(self, **kw):
        from unittest import mock
        from evenements.models import SimpleNotification
        with mock.patch("accounts.notifications._en_arriere_plan") as bg:
            SimpleNotification.objects.create(user=self.u, **kw)
        return bg.call_args_list

    def test_maintenance_relayee_sur_le_numero_whatsapp(self):
        appels = self._envois(titre="🔧 Tâche assignée — incident #3", message="Fuite · R12", type_notif="info")
        self.assertEqual(len(appels), 1)
        self.assertEqual(appels[0].args[1], ["0709999999"])
        self.assertIn("Tâche assignée", appels[0].args[2])

    def test_categorie_autres_coupee_par_defaut(self):
        self.assertEqual(self._envois(titre="👋 Bienvenue", message="x", type_notif="info"), [])

    def test_interrupteur_maintenance_non(self):
        from accounts.models import Parametre
        Parametre.objects.update_or_create(cle="whatsapp_notif_maintenance", defaults={"valeur": "non"})
        self.assertEqual(self._envois(titre="🔧 Incident #4 — Clim", message="x", type_notif="info"), [])

    def test_rien_sans_meta(self):
        from accounts.models import Parametre
        Parametre.objects.filter(cle="whatsapp_provider").update(valeur="auto")
        self.assertEqual(self._envois(titre="🔧 Incident #5", message="x", type_notif="alerte"), [])

    def test_pas_de_doublon_pour_les_plaintes(self):
        from accounts.notifications import sans_relais_whatsapp
        with sans_relais_whatsapp():
            self.assertEqual(self._envois(titre="Nouvelle plainte", message="x", type_notif="alerte"), [])

    def test_categories(self):
        from accounts.notifications import categorie_whatsapp as c
        self.assertEqual(c("✅ Voyage validé", "voyage"), "voyages")
        self.assertEqual(c("📅 Convoi R1 replanifié", "info"), "voyages")
        self.assertEqual(c("⚠️ Conflit résidence", "alerte"), "alertes")
        self.assertEqual(c("💬 Maintenance — Clim", "info"), "maintenance")


class SosTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from residences.models import Personnel
        self.resident = User.objects.create_user("res_sos", password="x")
        Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD", user=self.resident, telephone="0701234567")
        self.admin = User.objects.create_user("adm_sos", password="x", is_staff=True)
        self.secu = User.objects.create_user("secu_sos", password="x")
        Personnel.objects.create(nom="BAMBA", prenom="ISSA", societe="ROXGOLD", user=self.secu, telephone="0702", profil="securite")
        self.autre = User.objects.create_user("autre_sos", password="x")
        self.c = APIClient()

    def test_sos_previent_admins_et_securite_avec_position(self):
        from evenements.models import SimpleNotification
        self.c.force_authenticate(self.resident)
        r = self.c.post("/api/sos/", {"latitude": 11.2, "longitude": -5.5, "precision": 12}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertIn("maps.google.com/?q=11.200000,-5.500000", r.data["carte"])
        dest = set(SimpleNotification.objects.filter(titre__startswith="🆘").values_list("user_id", flat=True))
        self.assertEqual(dest, {self.admin.id, self.secu.id})
        n = SimpleNotification.objects.filter(user=self.admin).first()
        self.assertIn("0701234567", n.message)
        self.assertEqual(n.type_notif, "alerte")

    def test_guidage_secours_visible_par_la_victime(self):
        # « Me guider » : la position du secouriste est montrée à la personne en SOS (« Les secours arrivent »)
        from datetime import timedelta
        from django.utils import timezone
        from evenements.models import AlerteSOS
        self.c.force_authenticate(self.resident)
        sid = self.c.post("/api/sos/", {"latitude": 8.111, "longitude": -6.822}, format="json").data["id"]
        self.c.force_authenticate(self.autre)   # simple résident : refusé
        self.assertEqual(self.c.post(f"/api/sos/{sid}/position-secours/", {"latitude": 8.11, "longitude": -6.82}, format="json").status_code, 403)
        self.c.force_authenticate(self.secu)
        self.assertEqual(self.c.post(f"/api/sos/{sid}/position-secours/", {"latitude": "x"}, format="json").status_code, 400)
        r = self.c.post(f"/api/sos/{sid}/position-secours/", {"latitude": 8.112, "longitude": -6.822}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["secours"]["nom"], "ISSA BAMBA")
        self.assertTrue(100 <= r.data["secours"]["distance_m"] <= 120)   # 0,001° de latitude ≈ 111 m
        self.c.force_authenticate(self.resident)
        sec = self.c.get("/api/sos/").data["alertes"][0]["secours"]
        self.assertEqual(sec["nom"], "ISSA BAMBA")
        # Position trop ancienne (secouriste qui a fermé le guidage) : plus affichée
        AlerteSOS.objects.filter(pk=sid).update(secours_date_position=timezone.now() - timedelta(minutes=5))
        self.assertIsNone(self.c.get("/api/sos/").data["alertes"][0]["secours"])
        # SOS clos : plus de position enregistrée
        self.c.force_authenticate(self.secu)
        self.c.post(f"/api/sos/{sid}/prise-en-charge/", {"action": "clore"}, format="json")
        r = self.c.post(f"/api/sos/{sid}/position-secours/", {"latitude": 8.112, "longitude": -6.822}, format="json")
        self.assertTrue(r.data["suivi_termine"])
        self.assertIsNone(r.data["secours"])

    def test_appuis_repetes_un_seul_sos(self):
        from evenements.models import AlerteSOS
        self.c.force_authenticate(self.resident)
        self.c.post("/api/sos/", {}, format="json")
        r = self.c.post("/api/sos/", {"latitude": 11.2, "longitude": -5.5}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(AlerteSOS.objects.count(), 1)
        self.assertEqual(AlerteSOS.objects.get().latitude, 11.2)

    def test_position_invalide_ignoree(self):
        self.c.force_authenticate(self.resident)
        r = self.c.post("/api/sos/", {"latitude": "abc", "longitude": 500}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["carte"], "")

    def test_prise_en_charge_reservee_et_prevenue(self):
        from evenements.models import SimpleNotification
        self.c.force_authenticate(self.resident)
        sid = self.c.post("/api/sos/", {}, format="json").data["id"]
        self.c.force_authenticate(self.autre)
        self.assertEqual(self.c.post(f"/api/sos/{sid}/prise-en-charge/").status_code, 403)
        self.assertEqual(self.c.get("/api/sos/").data["alertes"], [])
        self.c.force_authenticate(self.secu)
        r = self.c.post(f"/api/sos/{sid}/prise-en-charge/")
        self.assertEqual(r.data["statut"], "pris_en_charge")
        self.assertTrue(SimpleNotification.objects.filter(user=self.resident, titre__contains="pris en charge").exists())
        self.assertEqual(self.c.post(f"/api/sos/{sid}/prise-en-charge/", {"action": "clore"}).data["statut"], "clos")


class AlerteCampusPushTests(TestCase):
    def test_alerte_atteint_aussi_l_appli_installee(self):
        from unittest import mock
        from evenements.models import AlerteCampus, AppareilPushNatif
        u = User.objects.create_user("tel_natif", password="x")
        AppareilPushNatif.objects.create(user=u, token="jeton-fcm-1", plateforme="android")
        User.objects.create_user("sans_appareil", password="x")
        with mock.patch("evenements.push.envoyer") as env:
            AlerteCampus.objects.create(message="Incendie bloc B", type_alerte="danger", active=True)
        self.assertEqual(list(env.call_args.args[0]), [u.id])


class EvenementCategoriesTests(TestCase):
    """Destinataires des événements choisis par catégorie dans Paramétrage."""

    def setUp(self):
        from datetime import timedelta
        from residences.models import Personnel
        from evenements.models import Evenement
        self.admin = User.objects.create_user("adm_evt", password="x", is_staff=True)
        self.secu = User.objects.create_user("secu_evt", password="x")
        Personnel.objects.create(nom="BAMBA", prenom="ISSA", societe="ROXGOLD", user=self.secu, telephone="0702", profil="securite")
        self.tech = User.objects.create_user("tech_evt", password="x")
        Personnel.objects.create(nom="KONE", prenom="ALI", societe="ROXGOLD", user=self.tech, telephone="0703", profil="technicien")
        self.Evenement = Evenement
        self.demain = timezone.now() + timedelta(days=1)

    def _destinataires(self, evt):
        from evenements.models import SimpleNotification
        evt.notifier_residents(); evt.notifier_residents()   # « Notifier » relancé : pas de doublon
        ids = list(SimpleNotification.objects.filter(titre__contains=evt.titre).values_list("user_id", flat=True))
        self.assertEqual(len(ids), len(set(ids)), "doublon")
        return set(ids)

    def test_copie_par_defaut_aux_admins(self):
        evt = self.Evenement.objects.create(titre="Réunion A", description="x", date_debut=self.demain, cree_par=self.admin)
        self.assertIn(self.admin.id, self._destinataires(evt))

    def test_copie_parametrable(self):
        from accounts.models import Parametre
        Parametre.objects.update_or_create(cle="evenements_copie_categories", defaults={"valeur": "securite"})
        evt = self.Evenement.objects.create(titre="Réunion B", description="x", date_debut=self.demain, cree_par=self.admin)
        d = self._destinataires(evt)
        self.assertIn(self.secu.id, d)
        self.assertNotIn(self.admin.id, d)
        Parametre.objects.filter(cle="evenements_copie_categories").update(valeur="")
        evt2 = self.Evenement.objects.create(titre="Réunion C", description="x", date_debut=self.demain, cree_par=self.admin)
        self.assertEqual(self._destinataires(evt2), set())

    def test_groupe_par_categories(self):
        from accounts.models import Parametre
        from evenements.models import GroupeDiffusion
        Parametre.objects.update_or_create(cle="evenements_copie_categories", defaults={"valeur": ""})
        g = GroupeDiffusion.objects.create(nom="Sécurité + admins", categories="securite,admin")
        evt = self.Evenement.objects.create(titre="Exercice", description="x", date_debut=self.demain, cree_par=self.admin, groupe_diffusion=g)
        self.assertEqual(self._destinataires(evt), {self.secu.id, self.admin.id})
        from evenements.serializers import GroupeDiffusionSerializer
        self.assertEqual(GroupeDiffusionSerializer(g).data["nb_personnes"], 2)

    def test_liste_des_categories(self):
        from rest_framework.test import APIClient
        c = APIClient(); c.force_authenticate(self.admin)
        r = c.get("/api/groupes-diffusion/categories/")
        codes = [x["code"] for x in r.data["categories"]]
        self.assertEqual(codes[0], "admin")
        self.assertIn("securite", codes)
        self.assertEqual(r.data["copie"], ["admin"])


class EvenementImageTests(TestCase):
    def setUp(self):
        import base64
        from datetime import timedelta
        from rest_framework.test import APIClient
        self.admin = User.objects.create_user("adm_img", password="x", is_staff=True)
        self.c = APIClient(); self.c.force_authenticate(self.admin)
        self.jpeg = base64.b64encode(b"\xff\xd8\xff\xe0fauxjpeg").decode()
        self.demain = (timezone.now() + timedelta(days=1)).isoformat()

    def test_image_enregistree_servie_signee_et_jointe_au_push(self):
        from unittest import mock
        with mock.patch("evenements.push_natif.envoyer") as natif:
            r = self.c.post("/api/evenements/", {"titre": "Barbecue", "description": "Samedi", "date_debut": self.demain,
                                                 "image_base64": "data:image/jpeg;base64," + self.jpeg}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertNotIn("image_base64", r.data)
        url = r.data["image_url"]
        self.assertTrue(url.startswith(f"/api/evenements/{r.data['id']}/image/?s="))
        from django.test import Client
        brut = Client()
        rep = brut.get(url)
        self.assertEqual(rep.status_code, 200)
        self.assertEqual(rep["Content-Type"], "image/jpeg")
        self.assertEqual(rep.content[:3], b"\xff\xd8\xff")
        self.assertEqual(brut.get(url.split("?")[0] + "?s=mauvaise").status_code, 404)
        # la notification de l'admin (copie) porte l'image
        self.assertTrue(any(c.kwargs.get("image", "").endswith(url) for c in natif.call_args_list))

    def test_sans_image(self):
        r = self.c.post("/api/evenements/", {"titre": "Réunion", "description": "x", "date_debut": self.demain}, format="json")
        self.assertIsNone(r.data["image_url"])


class SosCarteCampTests(TestCase):
    """Carte SOS : au camp / hors camp d'après le SIG, suivi en direct."""
    def setUp(self):
        from django.core.cache import cache
        from rest_framework.test import APIClient
        from residences.models import Batiment, Personnel
        cache.clear()
        # 4 résidences aux coins d'un carré d'environ 220 m (camp fictif à Sango)
        for i, (la, lo) in enumerate([(8.110, -6.823), (8.110, -6.821), (8.112, -6.821), (8.112, -6.823)]):
            Batiment.objects.create(residence=f"R{i}", bloc="A", latitude=la, longitude=lo)
        self.resident = User.objects.create_user("res_carte", password="x")
        Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD", user=self.resident)
        self.admin = User.objects.create_user("adm_carte", password="x", is_staff=True)
        self.c = APIClient()

    def test_situer_dans_marge_et_loin(self):
        from evenements.sos_camp import situer
        self.assertTrue(situer(8.111, -6.822)["au_camp"])
        self.assertTrue(situer(8.1125, -6.822)["au_camp"])          # ~55 m au nord : dans la marge
        loin = situer(8.130, -6.822)                                   # ~2 km au nord
        self.assertFalse(loin["au_camp"])
        self.assertGreater(loin["distance_camp_m"], 1500)
        self.assertIsNone(situer(None, None)["au_camp"])

    def test_cloture_fermee_prioritaire(self):
        from evenements.sos_camp import situer, zone_camp
        from residences.models import CheminCirculation
        CheminCirculation.objects.create(type_chemin="cloture", points=[
            [8.1105, -6.8225], [8.1105, -6.8215], [8.1115, -6.8215], [8.1115, -6.8225], [8.1105, -6.8225]])
        z = zone_camp(rafraichir=True)
        self.assertEqual(z["source"], "cloture")
        self.assertFalse(situer(8.1121, -6.8229, z)["au_camp"])     # dans l'enveloppe mais hors clôture

    def test_suivi_direct_et_sortie_du_camp(self):
        from evenements.models import SimpleNotification
        self.c.force_authenticate(self.resident)
        r = self.c.post("/api/sos/", {"latitude": 8.111, "longitude": -6.822}, format="json")
        self.assertTrue(r.data["au_camp"])
        sid = r.data["id"]
        self.assertIn("au camp", SimpleNotification.objects.filter(user=self.admin).first().message)
        r = self.c.post(f"/api/sos/{sid}/position/", {"latitude": 8.130, "longitude": -6.822}, format="json")
        self.assertFalse(r.data["au_camp"])
        self.assertEqual(len(r.data["trajet"]), 2)
        self.assertTrue(SimpleNotification.objects.filter(user=self.admin, titre__contains="QUITTÉ le camp").exists())
        # Seule la personne en SOS envoie sa position
        self.c.force_authenticate(self.admin)
        self.assertEqual(self.c.post(f"/api/sos/{sid}/position/", {"latitude": 8.1, "longitude": -6.8}, format="json").status_code, 404)
        d = self.c.get("/api/sos/").data
        self.assertEqual(d["zone_camp"]["source"], "enveloppe")
        self.assertFalse(d["alertes"][0]["au_camp"])

    def test_suivi_termine_apres_cloture(self):
        from evenements.models import AlerteSOS
        self.c.force_authenticate(self.resident)
        sid = self.c.post("/api/sos/", {}, format="json").data["id"]
        AlerteSOS.objects.filter(pk=sid).update(statut="clos")
        r = self.c.post(f"/api/sos/{sid}/position/", {"latitude": 8.111, "longitude": -6.822}, format="json")
        self.assertTrue(r.data["suivi_termine"])


class PageNotificationTests(TestCase):
    def test_page_ouverte_au_toucher(self):
        from evenements.signals import page_notification as p
        self.assertEqual(p("🧹 Votre plainte a été traitée"), "/plaintes")
        self.assertEqual(p("🧹 Nouvelle plainte"), "/plaintes")
        self.assertEqual(p("💬 Maintenance — Clim"), "/maintenance")
        self.assertEqual(p("🔧 Tâche assignée — incident #3"), "/maintenance?incident=3")
        self.assertEqual(p("🆘 SOS — demande d'aide urgente"), "/sos")
        self.assertEqual(p("📅 Convoi R1 replanifié"), "/rotations")
        self.assertEqual(p("🖥️ Serveur : disque à agrandir"), "/status")
        self.assertEqual(p("Autre chose"), "/accueil")

    def test_la_cloche_et_le_telephone_ouvrent_la_meme_page(self):
        """23/12/2026 : la cloche recopiait la règle et envoyait inventaires, réformes, lots et
        chambres vers le Warehouse en général. Elle reçoit maintenant la page calculée ici."""
        from unittest.mock import patch
        from rest_framework.test import APIClient
        from evenements.models import SimpleNotification
        u = User.objects.create_user("cloche", password="x")
        w = "🏨 Guest House · Warehouse · "
        attendu = {w + "Inventaire à valider : INV-000007": "/warehouse?inventaire=7", w + "Réforme à valider : RF-000004": "/warehouse?reforme=4",
                   w + "Péremptions": "/warehouse?vue=lots", w + "Chambre à préparer": "/warehouse?vue=chambres"}
        with patch("evenements.push.envoyer") as envoyer:
            for t in attendu:
                SimpleNotification.objects.create(user=u, titre=t)
            SimpleNotification.objects.create(user=u, titre="📋 Demande: Validée", lien="/demandes?demande=12")
        attendu["📋 Demande: Validée"] = "/demandes?demande=12"
        self.assertEqual({a.args[1]: a.args[3] for a in envoyer.call_args_list}, attendu)
        c = APIClient(); c.force_authenticate(u)
        r = c.get("/api/notifications/compteur/")
        self.assertEqual({n["evenement_titre"]: n["lien"] for n in r.data["notifications"]}, attendu)


class SMSEvenementTests(TestCase):
    """SMS d'un événement (04/12/2026) : paramètre « sms_evenements » + case « Envoyer aussi par SMS »."""
    def setUp(self):
        from accounts.models import Parametre
        self.rf = APIRequestFactory()
        self.admin = User.objects.create_superuser("adm_sms", "a@a.com", "pass")
        self.p = Personnel.objects.create(nom="Koné", prenom="Awa", societe="R", numero="SMS1", telephone="0701234567")
        sans_tel = Personnel.objects.create(nom="Sans", prenom="Tel", societe="R", numero="SMS2")
        Batiment.objects.create(residence="S01", bloc="S", statut="Occupé", personnel=self.p)
        Batiment.objects.create(residence="S02", bloc="S", statut="Occupé", personnel=sans_tel)
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "test"})

    def _creer(self, **extra):
        data = {"titre": "Match de foot", "description": "Venez nombreux 🎉", "type_event": "sport",
                "lieu": "Terrain", "date_debut": timezone.now().isoformat(), "notifier_residents": True, **extra}
        req = self.rf.post("/api/evenements/", data, format="json")
        force_authenticate(req, user=self.admin)
        return EvenementViewSet.as_view({"post": "create"})(req)

    def _activer(self, v="oui"):
        from accounts.models import Parametre
        Parametre.objects.update_or_create(cle="sms_evenements", defaults={"valeur": v})

    def test_rien_sans_parametre_ou_sans_case(self):
        from accounts.models import SMSMessage
        self.assertEqual(self._creer(envoyer_sms=True).data["sms_prevus"], 0)      # paramètre « non » par défaut
        self._activer()
        self.assertEqual(self._creer(envoyer_sms=False).data["sms_prevus"], 0)     # case non cochée
        self.assertEqual(SMSMessage.objects.count(), 0)

    def test_sms_aux_personnes_avec_numero_une_seule_fois(self):
        from accounts.models import SMSMessage
        self._activer()
        r = self._creer(envoyer_sms=True)
        self.assertEqual(r.data["sms_prevus"], 1)                                   # celle sans numéro est ignorée
        msg = SMSMessage.objects.get()
        self.assertEqual((msg.destinataire, msg.campagne), ("0701234567", f"evenement-{r.data['id']}"))
        from .sms_evenements import texte_sms_evenement
        texte = texte_sms_evenement(Evenement.objects.get(pk=r.data["id"]))
        self.assertIn("Match de foot", texte); self.assertIn("Terrain", texte)
        self.assertNotIn("🎉", texte); self.assertLessEqual(len(texte), 160)
        req = self.rf.post(f"/api/evenements/{r.data['id']}/notifier/", {}, format="json")
        force_authenticate(req, user=self.admin)
        r2 = EvenementViewSet.as_view({"post": "notifier"})(req, pk=r.data["id"])
        self.assertEqual(r2.data["sms_prevus"], 0)                                  # relance : pas de 2e SMS
        self.assertEqual(SMSMessage.objects.count(), 1)


class RapportEvenementClotureTests(TestCase):
    """21/12/2026 : rapport, statistiques et analyse comparée accessibles après clôture."""

    def setUp(self):
        from rest_framework.test import APIClient
        self.client = APIClient()
        from datetime import timedelta
        from django.utils import timezone
        from .models import Evenement, QREvenement, ScanBoisson, Notification
        self.admin = User.objects.create_user("adm_rap", password="x", is_staff=True)
        self.agent = User.objects.create_user("agt_rap", password="x")
        debut = timezone.now() - timedelta(days=3)
        self.evt = Evenement.objects.create(titre="Barbecue", type_event="social", statut="termine",
                                            date_debut=debut, date_fin=debut + timedelta(hours=3), qr_requis=True)
        self.annule = Evenement.objects.create(titre="Réunion annulée", type_event="reunion", statut="annule", date_debut=debut)
        a = Personnel.objects.create(nom="KONE", prenom="AWA", societe="ROXGOLD", numero="R1", telephone="1")
        b = Personnel.objects.create(nom="BAMBA", prenom="ISSA", societe="SOTRA", numero="R2", telephone="2")
        Notification.objects.create(evenement=self.evt, personnel=a, lu=True)
        Notification.objects.create(evenement=self.evt, personnel=b)
        qa = QREvenement.objects.create(evenement=self.evt, personnel=a, token="ta", nb_scans=2, utilise=True,
                                        utilise_le=debut + timedelta(minutes=20))
        QREvenement.objects.create(evenement=self.evt, personnel=b, token="tb")
        QREvenement.objects.create(evenement=self.evt, numero=1, token="tc", nb_scans=1, utilise=True, utilise_le=debut)
        for m in (20, 40):
            ScanBoisson.objects.create(qr=qa, scanne_le=debut + timedelta(minutes=m), valide_par=self.admin)

    def test_rapport_d_un_evenement_termine(self):
        self.client.force_authenticate(self.admin)
        r = self.client.get(f"/api/evenements/{self.evt.id}/rapport/")
        self.assertEqual(r.status_code, 200, r.content)
        d = r.json()
        self.assertEqual(d["diffusion"]["notifies"], 2)
        self.assertEqual(d["diffusion"]["taux_lecture"], 50)
        p = d["participation"]
        self.assertEqual((p["qr_personnels"], p["presents"]), (2, 1))
        self.assertEqual((p["attendus"], p["taux_presence"]), (3, 67))   # tickets compris
        self.assertEqual((p["tickets_papier"], p["tickets_utilises"], p["participants"]), (1, 1, 2))
        self.assertEqual([s["nom"] for s in d["par_societe"]], ["ROXGOLD", "SOTRA"])
        self.assertEqual([x["nom"] for x in d["absents_liste"]], ["BAMBA ISSA"])
        self.assertEqual(d["arrivees"][-1]["cumul"], 2)
        self.assertEqual(sum(x["boissons"] for x in d["boissons_quart_heure"]), 2)
        self.assertEqual(d["evenement"]["duree_min"], 180)
        t = d["tickets"]
        self.assertEqual((t["imprimes"], t["utilises"], t["boissons_servies"], t["numeros_inutilises"]), (1, 1, 1, []))
        self.assertEqual(t["part_participants"], 50)
        # Les statistiques boissons restent aussi disponibles après clôture
        self.assertEqual(self.client.get(f"/api/evenements/{self.evt.id}/stats-boissons/").status_code, 200)

    def test_evenement_avec_des_tickets_seulement(self):
        from .models import QREvenement
        QREvenement.objects.filter(evenement=self.evt, personnel__isnull=False).delete()
        QREvenement.objects.create(evenement=self.evt, numero=2, token="td")
        self.client.force_authenticate(self.admin)
        p = self.client.get(f"/api/evenements/{self.evt.id}/rapport/").json()["participation"]
        self.assertEqual((p["presence_mesuree"], p["participants"], p["attendus"], p["taux_presence"]), (True, 1, 2, 50))

    def test_rapport_d_un_evenement_annule_sans_qr(self):
        self.client.force_authenticate(self.admin)
        d = self.client.get(f"/api/evenements/{self.annule.id}/rapport/").json()
        self.assertFalse(d["participation"]["presence_mesuree"])

    def test_analyse_comparee(self):
        self.client.force_authenticate(self.admin)
        d = self.client.get("/api/evenements/analyse/?statut=passes").json()
        self.assertEqual(d["total"]["evenements"], 2)
        self.assertEqual(d["total"]["participants"], 2)
        self.assertEqual(d["total"]["boissons"], 3)
        ligne = next(l for l in d["evenements"] if l["id"] == self.evt.id)
        self.assertEqual((ligne["participants"], ligne["attendus"], ligne["taux_presence"]), (2, 3, 67))
        self.assertEqual({t["cle"]: t["taux_presence"] for t in d["par_type"]}, {"social": 67, "reunion": None})
        self.assertEqual({t["cle"] for t in d["par_type"]}, {"social", "reunion"})

    def test_reserve_aux_admins(self):
        self.client.force_authenticate(self.agent)
        self.assertEqual(self.client.get(f"/api/evenements/{self.evt.id}/rapport/").status_code, 403)
        self.assertEqual(self.client.get("/api/evenements/analyse/").status_code, 403)
