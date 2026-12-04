"""
Tests du systeme SMS/OTP - premiers tests reels du projet (aucun
n'existait avant, confirme par l'audit prealable). Tous les fournisseurs
SMS sont MOCKES - aucun test ici n'envoie de vrai SMS ni n'appelle un
reseau externe (exigence explicite du prompt d'integration SMS).
"""
from unittest.mock import patch, MagicMock
from django.test import TestCase
from django.contrib.auth.models import User
from django.utils import timezone
from datetime import timedelta

from .models import Parametre, CodeOTP, SMSMessage
from .phone import normaliser, vers_international
from .sms import envoyer_sms
from .sms_providers import ProviderFactory


class PhoneNumberServiceTests(TestCase):
    """Normalisation des numeros ivoiriens - les 3 formats du prompt."""

    def test_format_local_inchange(self):
        self.assertEqual(normaliser("0701234567"), "0701234567")

    def test_format_avec_indicatif_plus(self):
        self.assertEqual(normaliser("+2250701234567"), "0701234567")

    def test_format_avec_indicatif_sans_plus(self):
        self.assertEqual(normaliser("2250701234567"), "0701234567")

    def test_neuf_chiffres_sans_zero(self):
        # Cas Excel: le 0 initial a disparu a l'import
        self.assertEqual(normaliser("701234567"), "0701234567")

    def test_espaces_tirets_points(self):
        self.assertEqual(normaliser("07 01 23 45 67"), "0701234567")
        self.assertEqual(normaliser("07-01-23-45-67"), "0701234567")

    def test_valeur_vide(self):
        self.assertEqual(normaliser(""), "")
        self.assertEqual(normaliser(None), "")

    def test_vers_international(self):
        self.assertEqual(vers_international("0701234567"), "+2250701234567")


class ProviderFactoryTests(TestCase):
    def test_tous_les_fournisseurs_connus_sont_accessibles(self):
        for code in ["test", "meta", "smspro"]:
            provider = ProviderFactory.get(code)
            self.assertIsNotNone(provider, f"fournisseur {code} introuvable")
            self.assertEqual(provider.code, code)

    def test_anciens_fournisseurs_basculent_sur_smspro(self):
        """HSMS, proSMS, Orange, Africa's Talking retirés (04/12/2026) : une base encore réglée dessus
        envoie par SMS Pro au lieu d'échouer."""
        for code in ["hsms", "prosms", "orange", "africastalking"]:
            self.assertEqual(ProviderFactory.get(code).code, "smspro")

    def test_fournisseur_inconnu_renvoie_none(self):
        self.assertIsNone(ProviderFactory.get("inexistant"))

    def test_smspro_sans_config_echoue_proprement(self):
        ok, info = ProviderFactory.get("smspro").envoyer("0701234567", "test")
        self.assertFalse(ok)
        self.assertIn("non configuré", info)

    @patch("requests.post")
    def test_smspro_envoi_reussi_mocke(self, mock_post):
        """Format exact de l'exemple officiel app.smspro.africa (formulaire, Bearer, numéro sans +)."""
        Parametre.objects.update_or_create(cle="sms_smspro_token", defaults={"valeur": "tok"})
        Parametre.objects.update_or_create(cle="sms_smspro_sender_id", defaults={"valeur": "ROXGOLD"})
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"status": "success", "message": None, "data": {}}
        ok, info = ProviderFactory.get("smspro").envoyer("0701234567", "Bonjour")
        self.assertTrue(ok, info)
        appel = mock_post.call_args
        self.assertEqual(appel.args[0], "https://app.smspro.africa/api/v3/sms/send")
        self.assertEqual(appel.kwargs["headers"]["Authorization"], "Bearer tok")
        self.assertEqual(appel.kwargs["data"], {"recipient": "2250701234567", "sender_id": "ROXGOLD", "type": "plain", "message": "Bonjour"})

    @patch("requests.post")
    def test_smspro_sans_sender_id_envoie_quand_meme(self, mock_post):
        """Sender ID vide → envoi sans ce champ (expéditeur par défaut du compte SMS Pro)."""
        Parametre.objects.update_or_create(cle="sms_smspro_token", defaults={"valeur": "tok"})
        Parametre.objects.filter(cle="sms_smspro_sender_id").delete()
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"status": "success", "message": None, "data": {}}
        ok, info = ProviderFactory.get("smspro").envoyer("0701234567", "Code 1234")
        self.assertTrue(ok, info)
        self.assertNotIn("sender_id", mock_post.call_args.kwargs["data"])

    @patch("requests.post")
    def test_smspro_formulaire_non_lu_reessaie_en_json(self, mock_post):
        """Production 04/12/2026 : « The recipient field is required. (and 1 more error) » → 2e essai en JSON."""
        from unittest.mock import MagicMock
        Parametre.objects.update_or_create(cle="sms_smspro_token", defaults={"valeur": "tok"})
        r1 = MagicMock(status_code=200, headers={}); r1.json.return_value = {"status": "error", "message": "The recipient field is required. (and 1 more error)", "errors": {"recipient": ["The recipient field is required."], "message": ["The message field is required."]}}
        r2 = MagicMock(status_code=200, headers={}); r2.json.return_value = {"status": "success", "message": None, "data": {}}
        mock_post.side_effect = [r1, r2]
        ok, info = ProviderFactory.get("smspro").envoyer("0701234567", "Code 1234")
        self.assertTrue(ok, info)
        self.assertEqual(mock_post.call_args_list[1].kwargs["json"]["recipient"], "2250701234567")

    @patch("requests.post")
    def test_smspro_redirection_garde_le_contenu(self, mock_post):
        from unittest.mock import MagicMock
        Parametre.objects.update_or_create(cle="sms_smspro_token", defaults={"valeur": "tok"})
        r1 = MagicMock(status_code=301, headers={"Location": "https://app.smspro.africa/api/v3/sms/send/"})
        r2 = MagicMock(status_code=200, headers={}); r2.json.return_value = {"status": "success", "message": None, "data": {}}
        mock_post.side_effect = [r1, r2]
        ok, info = ProviderFactory.get("smspro").envoyer("0701234567", "x")
        self.assertTrue(ok, info)
        self.assertEqual(mock_post.call_args_list[1].args[0], "https://app.smspro.africa/api/v3/sms/send/")
        self.assertEqual(mock_post.call_args_list[1].kwargs["data"]["recipient"], "2250701234567")

    @patch("requests.post")
    def test_smspro_erreur_et_limite(self, mock_post):
        Parametre.objects.update_or_create(cle="sms_smspro_token", defaults={"valeur": "tok"})
        Parametre.objects.update_or_create(cle="sms_smspro_sender_id", defaults={"valeur": "ROXGOLD"})
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"status": "error", "message": "Sender ID non autorisé"}
        ok, info = ProviderFactory.get("smspro").envoyer("0701234567", "x")
        self.assertFalse(ok); self.assertIn("Sender ID non autorisé", info)
        mock_post.return_value.status_code = 429
        mock_post.return_value.json.return_value = {"status": "error", "message": "Too Many Attempts."}
        ok, info = ProviderFactory.get("smspro").envoyer("0701234567", "x")
        self.assertFalse(ok); self.assertIn("60 envois par minute", info)

class EnvoyerSMSTests(TestCase):
    """Le point d'entree unique envoyer_sms() - signature et comportement inchanges."""

    def setUp(self):
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "test"})

    def test_mode_test_reussit_sans_reseau(self):
        ok, info = envoyer_sms("0701234567", "message de test")
        self.assertTrue(ok)
        self.assertEqual(info, "mode_test")

    def test_normalise_le_numero_avant_envoi(self):
        ok, info = envoyer_sms("+2250701234567", "test")
        self.assertTrue(ok)
        msg = SMSMessage.objects.latest("date_creation")
        self.assertEqual(msg.destinataire, "0701234567")

    def test_historique_trace_correctement(self):
        envoyer_sms("0701234567", "test", type_message="otp")
        msg = SMSMessage.objects.latest("date_creation")
        self.assertEqual(msg.type_message, "otp")
        self.assertEqual(msg.statut, "sent")
        self.assertEqual(msg.fournisseur, "test")

    def test_fournisseur_inconnu_echoue_proprement(self):
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "bidule"})
        ok, info = envoyer_sms("0701234567", "test")
        self.assertFalse(ok)
        self.assertIn("inconnu", info)

    @patch("accounts.sms_providers.smspro.SMSProAfricaProvider.envoyer")
    def test_provider_selection_bascule_correctement(self, mock_envoyer):
        """Changer sms_provider change bien le fournisseur appele, sans toucher au code appelant."""
        mock_envoyer.return_value = (True, "envoyé via SMS Pro")
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "smspro"})
        ok, info = envoyer_sms("0701234567", "test")
        self.assertTrue(ok)
        mock_envoyer.assert_called_once()

    def test_whatsapp_sans_meta_configure_echoue_proprement(self):
        """Twilio retire du projet - sans whatsapp_provider=meta, le canal WhatsApp doit echouer proprement, jamais silencieusement."""
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "orange"})
        Parametre.objects.update_or_create(cle="whatsapp_provider", defaults={"valeur": "auto"})
        ok, info = envoyer_sms("0701234567", "test", canal="whatsapp")
        self.assertFalse(ok)
        self.assertIn("non configuré", info)

    @patch("accounts.sms_providers.meta_whatsapp.MetaWhatsAppProvider.envoyer")
    def test_whatsapp_meta_bascule_correctement(self, mock_envoyer):
        mock_envoyer.return_value = (True, "envoyé via l'API Meta WhatsApp")
        Parametre.objects.update_or_create(cle="whatsapp_provider", defaults={"valeur": "meta"})
        ok, info = envoyer_sms("0701234567", "test", canal="whatsapp")
        self.assertTrue(ok)
        mock_envoyer.assert_called_once()


class OTPFlowTests(TestCase):
    """Le systeme OTP existant - transport SMS change, logique OTP elle-meme non touchee."""

    def setUp(self):
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "test"})
        self.user = User.objects.create_user("agent_otp", "a@a.com", "pass")
        from residences.models import Personnel
        self.personnel = Personnel.objects.create(
            nom="Test", prenom="OTP", societe="ROXGOLD", numero="OTPX1",
            telephone="0701234567", type_personnel="roxgold", user=self.user,
        )

    def test_demander_otp_accepte_numero_avec_indicatif(self):
        """Le bug trouve pendant l'audit : le numero avec indicatif doit
        maintenant matcher le format local stocke en base."""
        from rest_framework.test import APIRequestFactory
        from .views import demander_otp
        rf = APIRequestFactory()
        req = rf.post("/api/auth/otp/demander/", {"telephone": "+2250701234567"}, format="json")
        resp = demander_otp(req)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(CodeOTP.objects.filter(telephone="0701234567").exists())

    def test_rate_limit_otp_toujours_actif(self):
        from rest_framework.test import APIRequestFactory
        from .views import demander_otp
        rf = APIRequestFactory()
        for _ in range(3):
            CodeOTP.objects.create(telephone="0701234567", code="123456", expire_le=timezone.now() + timedelta(minutes=5))
        req = rf.post("/api/auth/otp/demander/", {"telephone": "0701234567"}, format="json")
        resp = demander_otp(req)
        self.assertEqual(resp.status_code, 429)

    def test_otp_expiration_toujours_active(self):
        otp = CodeOTP.objects.create(
            telephone="0701234567", code="123456",
            expire_le=timezone.now() - timedelta(minutes=1),
        )
        self.assertFalse(otp.est_valide())

    def test_otp_max_tentatives_toujours_actif(self):
        otp = CodeOTP.objects.create(
            telephone="0701234567", code="123456",
            expire_le=timezone.now() + timedelta(minutes=5), tentatives=5,
        )
        self.assertFalse(otp.est_valide())

    def test_demander_otp_exception_imprevue_avant_envoi_sms_reste_json(self):
        """
        Regression : la page HTML 500 muette de Django (DEBUG=False en
        prod) est revenue plusieurs fois en production malgre le
        try/except deja pose autour du seul appel envoyer_sms() - preuve
        qu'une exception imprevue AILLEURS dans la vue (avant l'envoi du
        SMS : CodeOTP.generer, Parametre.get, la requete Personnel...)
        n'etait pas couverte. Le try/except couvre maintenant TOUT le
        corps de demander_otp - ce test simule une exception a un endroit
        qui n'etait PAS protege avant (CodeOTP.generer) et verifie qu'elle
        ne remonte plus jamais comme exception Python brute : toujours une
        Response DRF (donc du JSON), jamais autre chose.
        """
        from unittest.mock import patch
        from rest_framework.test import APIRequestFactory
        from rest_framework.response import Response as DRFResponse
        from .views import demander_otp
        rf = APIRequestFactory()
        req = rf.post("/api/auth/otp/demander/", {"telephone": "0701234567"}, format="json")
        with patch("accounts.views.CodeOTP.generer", side_effect=RuntimeError("panne imprevue simulee")):
            resp = demander_otp(req)
        self.assertIsInstance(resp, DRFResponse)
        self.assertEqual(resp.status_code, 500)
        self.assertIn("panne imprevue simulee", resp.data.get("error", ""))

    def test_demander_otp_via_client_complet_reste_json_meme_si_exception(self):
        """
        Comme le test ci-dessus, mais via self.client.post() - passe par
        TOUTE la chaine reelle (middleware, resolution d'URL, dispatch
        DRF), pas seulement la fonction de vue appelee directement. Utile
        car le 500 HTML muet a persiste en production malgre un
        try/except deja complet dans la vue elle-meme (voir le test
        precedent, qui prouve le code de la vue solide) - ce test verifie
        qu'aucune couche AUTOUR de la vue (middleware, dispatch DRF) ne
        transforme une exception en reponse HTML brute. S'il passe ici
        mais que la prod montre encore du HTML, la difference se situe
        forcement dans l'environnement de deploiement (gunicorn/uvicorn/
        nginx), pas dans le code Django/DRF.
        """
        from unittest.mock import patch
        with patch("accounts.views.CodeOTP.generer", side_effect=RuntimeError("panne imprevue simulee 2")):
            resp = self.client.post(
                "/api/auth/otp/demander/", {"telephone": "0701234567"}, content_type="application/json",
            )
        self.assertEqual(resp.status_code, 500)
        self.assertEqual(resp["Content-Type"], "application/json")
        self.assertIn("panne imprevue simulee 2", resp.json().get("error", ""))

    def test_demander_otp_canal_email_sans_adresse_echoue_proprement(self):
        """Nouveau canal 'email' (ajoute suite aux echecs de livraison SMS
        constates en production) : si canal_otp=email mais que le
        Personnel n'a pas d'adresse email renseignee, l'echec doit etre
        clair (404), jamais une exception."""
        from rest_framework.test import APIRequestFactory
        from .views import demander_otp
        Parametre.objects.update_or_create(cle="canal_otp", defaults={"valeur": "email"})
        rf = APIRequestFactory()
        req = rf.post("/api/auth/otp/demander/", {"telephone": "0701234567"}, format="json")
        resp = demander_otp(req)
        self.assertEqual(resp.status_code, 404)
        self.assertIn("email", resp.data.get("error", "").lower())

    def test_demander_otp_canal_email_mode_test_reussit_et_message_est_canal_aware(self):
        """canal_otp=email + Personnel.email renseigne + email_provider=test
        (par defaut) : doit reussir sans reseau, et le message renvoye au
        frontend doit mentionner l'email (pas 'SMS'), demande explicite de
        l'utilisateur ('notifier qu'un mail a ete envoye par mail ou SMS
        selon ce qui a ete choisi')."""
        from rest_framework.test import APIRequestFactory
        from .views import demander_otp
        Parametre.objects.update_or_create(cle="canal_otp", defaults={"valeur": "email"})
        self.personnel.email = "agent.otp@example.com"
        self.personnel.save()
        rf = APIRequestFactory()
        req = rf.post("/api/auth/otp/demander/", {"telephone": "0701234567"}, format="json")
        resp = demander_otp(req)
        self.assertEqual(resp.status_code, 200)
        self.assertIn("email", resp.data.get("message", "").lower())
        self.assertIn("agent.otp@example.com", resp.data.get("message", ""))
        self.assertNotIn("SMS", resp.data.get("message", ""))
        otp = CodeOTP.objects.filter(telephone="0701234567").order_by("-date_creation").first()
        self.assertIsNotNone(otp)

    def test_demander_otp_canal_sms_message_mentionne_sms_pas_email(self):
        """Non-regression : le canal par defaut (sms) doit garder un
        message mentionnant SMS, pas 'email' - le message est bien
        canal-aware dans les deux sens."""
        from rest_framework.test import APIRequestFactory
        from .views import demander_otp
        rf = APIRequestFactory()
        req = rf.post("/api/auth/otp/demander/", {"telephone": "0701234567"}, format="json")
        resp = demander_otp(req)
        self.assertEqual(resp.status_code, 200)
        self.assertIn("SMS", resp.data.get("message", ""))


class EmailProviderTests(TestCase):
    """Fournisseurs email (accounts/email_providers/) - meme structure de
    tests que ProviderFactoryTests pour les fournisseurs SMS."""

    def test_test_provider_reussit_sans_reseau(self):
        from .email_providers import EmailProviderFactory
        provider = EmailProviderFactory.get("test")
        ok, info = provider.envoyer("agent@example.com", "Sujet", "<p>Corps</p>", "Corps")
        self.assertTrue(ok)
        self.assertEqual(info, "mode_test")

    def test_fournisseur_inconnu_renvoie_none(self):
        from .email_providers import EmailProviderFactory
        self.assertIsNone(EmailProviderFactory.get("inconnu"))

    def test_resend_sans_cle_api_echoue_proprement(self):
        from .email_providers import EmailProviderFactory
        provider = EmailProviderFactory.get("resend")
        ok, info = provider.envoyer("agent@example.com", "Sujet", "<p>Corps</p>")
        self.assertFalse(ok)
        self.assertIn("clé API", info)

    @patch("requests.post")
    def test_resend_envoi_reussi_mocke(self, mock_post):
        Parametre.objects.update_or_create(cle="resend_api_key", defaults={"valeur": "re_test_key"})
        Parametre.objects.update_or_create(cle="resend_email_from", defaults={"valeur": "onboarding@resend.dev"})
        mock_post.return_value.status_code = 200
        mock_post.return_value.content = b'{"id": "abc-123"}'
        mock_post.return_value.json.return_value = {"id": "abc-123"}
        from .email_providers import EmailProviderFactory
        provider = EmailProviderFactory.get("resend")
        ok, info = provider.envoyer("agent@example.com", "Sujet", "<p>Corps</p>", "Corps")
        self.assertTrue(ok)
        appel = mock_post.call_args
        self.assertEqual(appel.args[0], "https://api.resend.com/emails")
        self.assertEqual(appel.kwargs["json"]["to"], ["agent@example.com"])
        self.assertEqual(appel.kwargs["headers"]["Authorization"], "Bearer re_test_key")
        self.assertIn("abc-123", info)

    @patch("requests.post")
    def test_resend_utilise_toujours_ladresse_configuree_jamais_une_valeur_en_dur(self, mock_post):
        """
        Regression explicite suite a un signalement ("tu ne dois pas coder
        en dur, tu dois t'appuyer sur l'adresse introduite dans Paramétrage")
        : configure un domaine PERSONNALISE (celui reellement verifie et
        utilise en production : notifications@mail.roxgold-sitelife.com,
        different de la valeur par defaut onboarding@resend.dev) et verifie
        que c'est EXACTEMENT cette adresse qui part dans la requete Resend -
        preuve que rien n'est code en dur, le code lit bien
        Parametre.get("resend_email_from") a chaque envoi.
        """
        Parametre.objects.update_or_create(cle="resend_api_key", defaults={"valeur": "re_test_key"})
        Parametre.objects.update_or_create(cle="resend_email_from", defaults={"valeur": "notifications@mail.roxgold-sitelife.com"})
        Parametre.objects.update_or_create(cle="resend_email_from_nom", defaults={"valeur": "Roxgold SiteLife"})
        mock_post.return_value.status_code = 200
        mock_post.return_value.content = b'{"id": "abc-123"}'
        mock_post.return_value.json.return_value = {"id": "abc-123"}
        from .email_providers import EmailProviderFactory
        provider = EmailProviderFactory.get("resend")
        ok, info = provider.envoyer("agent@example.com", "Sujet", "<p>Corps</p>", "Corps")
        self.assertTrue(ok)
        appel = mock_post.call_args
        self.assertEqual(appel.kwargs["json"]["from"], "Roxgold SiteLife <notifications@mail.roxgold-sitelife.com>")
        self.assertNotIn("onboarding@resend.dev", appel.kwargs["json"]["from"])

    @patch("requests.post")
    def test_resend_domaine_non_verifie_403_message_clair(self, mock_post):
        """Cas attendu tant qu'aucun domaine n'est vérifié dans Resend
        (ou onboarding@resend.dev utilisé hors mode test) - le message
        doit expliquer la cause, jamais un 500 muet."""
        Parametre.objects.update_or_create(cle="resend_api_key", defaults={"valeur": "re_test_key"})
        mock_post.return_value.status_code = 403
        mock_post.return_value.content = b'{}'
        mock_post.return_value.json.return_value = {}
        from .email_providers import EmailProviderFactory
        provider = EmailProviderFactory.get("resend")
        ok, info = provider.envoyer("agent@example.com", "Sujet", "<p>Corps</p>")
        self.assertFalse(ok)
        self.assertIn("domaine", info.lower())


class AuditLoginTrackingTests(TestCase):
    """
    Les connexions (mot de passe ET OTP) doivent desormais laisser une
    trace dans AuditLog (accounts/audit.py::journaliser_connexion) - avant
    ce correctif, aucune connexion n'etait journalisee, ce qui donnait
    l'impression que seules les actions admin (ajustement stock boutique)
    apparaissaient dans l'audit trail.
    """

    def setUp(self):
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "test"})
        self.user = User.objects.create_user("jdoe", "j@example.com", "motdepasse123")
        from residences.models import Personnel
        self.personnel = Personnel.objects.create(
            nom="Doe", prenom="Jane", societe="ROXGOLD", numero="AUD1",
            telephone="0709998877", type_personnel="roxgold", user=self.user,
        )

    def test_login_reussi_journalise(self):
        from restauration.models import AuditLog
        resp = self.client.post("/api/auth/login/", {"username": "jdoe", "password": "motdepasse123"}, format="json")
        self.assertEqual(resp.status_code, 200)
        entry = AuditLog.objects.filter(module="connexion", action="login_reussi").first()
        self.assertIsNotNone(entry)
        self.assertEqual(entry.utilisateur, self.user)

    def test_login_mauvais_mot_de_passe_journalise_echec_sans_utilisateur(self):
        from restauration.models import AuditLog
        resp = self.client.post("/api/auth/login/", {"username": "jdoe", "password": "faux"}, format="json")
        self.assertEqual(resp.status_code, 401)
        entry = AuditLog.objects.filter(module="connexion", action="login_echec").first()
        self.assertIsNotNone(entry)
        self.assertIsNone(entry.utilisateur)
        self.assertIn("jdoe", entry.detail)

    def test_login_compte_desactive_journalise(self):
        """
        Django's ModelBackend.authenticate() rejette deja les comptes
        is_active=False (user_can_authenticate()) - authenticate() renvoie
        donc None avant meme d'atteindre le controle is_active explicite de
        custom_login. Le compte desactive est donc journalise comme un
        echec d'authentification standard (branche 'not user'), avec
        l'identifiant tente dans le detail - toujours tracable, meme si ce
        n'est pas le message 'compte desactive' specifique.
        """
        from restauration.models import AuditLog
        self.user.is_active = False
        self.user.save()
        resp = self.client.post("/api/auth/login/", {"username": "jdoe", "password": "motdepasse123"}, format="json")
        self.assertEqual(resp.status_code, 401)
        entry = AuditLog.objects.filter(module="connexion", action="login_echec").first()
        self.assertIsNotNone(entry)
        self.assertIsNone(entry.utilisateur)
        self.assertIn("jdoe", entry.detail)

    def test_verifier_otp_reussi_journalise(self):
        from restauration.models import AuditLog
        from rest_framework.test import APIRequestFactory
        from .views import verifier_otp
        otp = CodeOTP.objects.create(
            telephone="0709998877", code="654321",
            expire_le=timezone.now() + timedelta(minutes=5),
        )
        rf = APIRequestFactory()
        req = rf.post("/api/auth/otp/verifier/", {"telephone": "0709998877", "code": "654321"}, format="json")
        resp = verifier_otp(req)
        self.assertEqual(resp.status_code, 200)
        entry = AuditLog.objects.filter(module="connexion", action="login_reussi").first()
        self.assertIsNotNone(entry)
        self.assertEqual(entry.utilisateur, self.user)


class LoginAntiBruteforceTests(TestCase):
    """custom_login (rzi_camp/urls.py) n'avait aucune limite de tentatives — seulement une trace
    dans l'Audit après coup (AuditLoginTrackingTests ci-dessus). Même mécanisme que
    forgot_password/reset_password (accounts/views.py) : compteur en cache, clé IP+identifiant."""

    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        self.user = User.objects.create_user("bruteforce_cible", "b@example.com", "bonmotdepasse")

    def test_bloque_apres_10_echecs_sur_le_meme_identifiant(self):
        for _ in range(10):
            r = self.client.post("/api/auth/login/", {"username": "bruteforce_cible", "password": "faux"}, format="json")
            self.assertEqual(r.status_code, 401)
        r = self.client.post("/api/auth/login/", {"username": "bruteforce_cible", "password": "faux"}, format="json")
        self.assertEqual(r.status_code, 429)
        # Même avec le BON mot de passe : le compteur est déjà plein, pas de contournement.
        r = self.client.post("/api/auth/login/", {"username": "bruteforce_cible", "password": "bonmotdepasse"}, format="json")
        self.assertEqual(r.status_code, 429)

    def test_un_autre_identifiant_depuis_la_meme_ip_n_est_pas_bloque(self):
        for _ in range(10):
            self.client.post("/api/auth/login/", {"username": "bruteforce_cible", "password": "faux"}, format="json")
        autre = User.objects.create_user("quelquun_dautre", "a@example.com", "motdepasse456")
        r = self.client.post("/api/auth/login/", {"username": "quelquun_dautre", "password": "motdepasse456"}, format="json")
        self.assertEqual(r.status_code, 200)

    def test_un_login_reussi_ne_declenche_pas_le_compteur(self):
        for _ in range(9):
            self.client.post("/api/auth/login/", {"username": "bruteforce_cible", "password": "faux"}, format="json")
        r = self.client.post("/api/auth/login/", {"username": "bruteforce_cible", "password": "bonmotdepasse"}, format="json")
        self.assertEqual(r.status_code, 200)


class ModeTestVisibiliteTests(TestCase):
    """
    Signalement : "le mail n'est pas parti" alors que la reponse ne
    montrait aucune erreur - cause probable : le fournisseur configure
    (Paramétrage) est reste sur 'test' (qui repond toujours ok=True sans
    rien envoyer reellement), ce qui etait indiscernable d'un vrai envoi
    reussi cote reponse API/interface. Ces tests verifient que le mode
    test est desormais signale EXPLICITEMENT, pour que ce cas ne puisse
    plus passer inapercu.
    """

    def setUp(self):
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "test"})
        Parametre.objects.update_or_create(cle="canal_otp", defaults={"valeur": "sms"})
        self.user = User.objects.create_user("modetest", "m@m.com", "pass")
        from residences.models import Personnel
        self.personnel = Personnel.objects.create(
            nom="Mode", prenom="Test", societe="ROXGOLD", numero="MTX1",
            telephone="0700001111", numero_whatsapp="0700001111",
            type_personnel="roxgold", user=self.user,
        )

    def test_demander_otp_signale_le_mode_test_dans_le_message(self):
        from rest_framework.test import APIRequestFactory
        from .views import demander_otp
        rf = APIRequestFactory()
        req = rf.post("/api/auth/otp/demander/", {"telephone": "0700001111"}, format="json")
        resp = demander_otp(req)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.data.get("mode_test"))
        self.assertIn("mode test", resp.data.get("message", "").lower())

    def test_envoyer_identifiants_signale_le_mode_test_sms(self):
        from .notifications import envoyer_identifiants
        envoi = envoyer_identifiants(self.personnel, "u_test", "Xx1!aaaa")
        self.assertTrue(envoi["ok"])
        self.assertTrue(envoi["mode_test"])

    def test_envoyer_identifiants_signale_le_mode_test_email(self):
        Parametre.objects.update_or_create(cle="canal_otp", defaults={"valeur": "email"})
        Parametre.objects.update_or_create(cle="email_provider", defaults={"valeur": "test"})
        self.personnel.email = "mode.test@example.com"
        self.personnel.save()
        from .notifications import envoyer_identifiants
        envoi = envoyer_identifiants(self.personnel, "u_test", "Xx1!aaaa")
        self.assertTrue(envoi["ok"])
        self.assertTrue(envoi["mode_test"])

    def test_envoyer_identifiants_mode_test_false_quand_fournisseur_reel_configure(self):
        """Une fois un vrai fournisseur configure (resend), mode_test doit
        redevenir False - sinon l'avertissement s'afficherait a tort meme
        sur un envoi reellement livre."""
        from unittest.mock import patch as _patch
        Parametre.objects.update_or_create(cle="canal_otp", defaults={"valeur": "email"})
        Parametre.objects.update_or_create(cle="email_provider", defaults={"valeur": "resend"})
        Parametre.objects.update_or_create(cle="resend_api_key", defaults={"valeur": "re_test_key"})
        Parametre.objects.update_or_create(cle="resend_email_from", defaults={"valeur": "notifications@mail.roxgold-sitelife.com"})
        self.personnel.email = "reel@example.com"
        self.personnel.save()
        with _patch("requests.post") as mock_post:
            mock_post.return_value.status_code = 200
            mock_post.return_value.content = b'{"id": "abc-123"}'
            mock_post.return_value.json.return_value = {"id": "abc-123"}
            from .notifications import envoyer_identifiants
            envoi = envoyer_identifiants(self.personnel, "u_test", "Xx1!aaaa")
        self.assertTrue(envoi["ok"])
        self.assertFalse(envoi["mode_test"])


class AuthMeRoleTests(TestCase):
    """/api/auth/me/ doit renvoyer le VRAI rôle (avant : 'agent' pour tout non-superadmin)."""

    def test_role_reel_renvoye(self):
        from django.contrib.auth.models import User
        from rest_framework.test import APIClient
        from accounts.models import Profile
        u = User.objects.create_user("bar", password="x", first_name="Koffi", last_name="Bar")
        Profile.objects.update_or_create(user=u, defaults={"role": "boutique"})
        c = APIClient(); c.force_authenticate(User.objects.get(pk=u.pk))
        d = c.get("/api/auth/me/").data
        self.assertEqual(d["profile"]["role"], "boutique")
        self.assertEqual((d["first_name"], d["last_name"]), ("Koffi", "Bar"))


class SynchroniserProfilsTests(TestCase):
    def test_alignement_sans_toucher_aux_admins(self):
        from django.contrib.auth.models import User
        from accounts.models import Profile, RoleCustom
        from accounts.profils import synchroniser_profils
        from residences.models import Personnel
        for code in ("hse", "restauration"):
            RoleCustom.objects.get_or_create(code=code, defaults={"label": code})
        def perso(nom, profil, role, staff=False):
            u = User.objects.create_user(nom, password="x", is_staff=staff)
            Profile.objects.update_or_create(user=u, defaults={"role": role})
            return Personnel.objects.create(nom=nom, prenom="T", societe="S", profil=profil, user=u), u
        a, ua = perso("a", "hse", "agent")                 # nouveau profil, rôle par défaut -> rôle = hse
        b, ub = perso("b", "agent", "restauration")        # rôle explicite, profil défaut -> profil = restauration
        c, uc = perso("c", "restaurant", "agent")          # ancien code -> restauration
        d, ud = perso("d", "hse", "agent", staff=True)     # admin : intact
        r = synchroniser_profils()
        for u in (ua, ub, uc, ud): u.profile.refresh_from_db()
        for x in (a, b, c, d): x.refresh_from_db()
        self.assertEqual(ua.profile.role, "hse")
        self.assertEqual((ub.profile.role, b.profil), ("restauration", "restauration"))
        self.assertEqual(uc.profile.role, "restauration")
        self.assertEqual((ud.profile.role, d.profil), ("agent", "hse"))
        self.assertEqual(synchroniser_profils()["role_mis_a_jour"], 0)  # idempotent


class RapportsEmailTests(TestCase):
    def test_types_et_options(self):
        from django.utils import timezone
        from .models import RapportPlanifie
        from .rapports_email import generer_contenu_rapport, envoyer_rapports_dus, options_effectives
        for t in ("synthese", "residences", "occupation", "maintenance", "mobilite", "boutique"):
            sujet, html = generer_contenu_rapport("Test", t, {"details": True, "horizon_jours": 3})
            self.assertIn("Test", sujet)
            self.assertIn("<div", html)
        _, h = generer_contenu_rapport("T", "boutique")
        self.assertNotIn("Résidences", h)
        self.assertEqual(options_effectives({"horizon_jours": "999"})["horizon_jours"], 60)
        # rattrapage : un rapport dont l'heure est passée part (via Resend), une seule fois
        r = RapportPlanifie.objects.create(nom="R", frequence="quotidien", heure="00:00", destinataires=["a@b.com", "c@d.com"], type_rapport="mobilite")
        self.assertEqual(envoyer_rapports_dus()[0], [])  # mode test : rien n'est envoyé ni marqué
        from .models import Parametre
        Parametre.objects.update_or_create(cle="email_provider", defaults={"valeur": "resend"})
        with patch("accounts.email.envoyer_email", return_value=(True, "ok")) as m:
            env, err = envoyer_rapports_dus()
            self.assertEqual((env, err), (["R"], []))
            self.assertEqual(m.call_count, 2)
            self.assertEqual(envoyer_rapports_dus()[0], [])
        # tous les envois échouent -> pas marqué comme envoyé
        r.derniere_execution = None; r.save()
        with patch("accounts.email.envoyer_email", return_value=(False, "403")):
            env, err = envoyer_rapports_dus()
            self.assertEqual(env, []); self.assertEqual(len(err), 1)


class RapportsEmailAvecDonneesTests(TestCase):
    def test_sections_avec_donnees(self):
        from datetime import date
        from django.contrib.auth.models import User
        from residences.models import Batiment, Personnel
        from maintenance.models import Incident
        from voyages.models import Voyage
        from restauration.models import ArticleBoutique
        from .rapports_email import generer_contenu_rapport
        u = User.objects.create_user("rapp")
        p = Personnel.objects.create(nom="A", prenom="B", societe="ROXGOLD", actif=True)
        Batiment.objects.create(residence="ZZ1", bloc="B1", statut="Occupé", occupant="A B", personnel=p, date_depart=date.today())
        Batiment.objects.create(residence="ZZ2", bloc="B1", statut="Libre")
        Incident.objects.create(titre="Fuite", description="d", categorie="Plomberie", priorite="haute", residence="ZZ1", auteur=u)
        Voyage.objects.create(personnel=p, origine="Camp", destination="Abidjan", date_depart=date.today(), date_retour_prevue=date.today())
        ArticleBoutique.objects.create(nom="Eau", stock=2, categorie="boisson")
        ArticleBoutique.objects.create(nom="Pain", stock=0)
        _, h = generer_contenu_rapport("Synth", "synthese", {"details": True, "horizon_jours": 3})
        for mot in ("Répartition par statut", "Incidents ouverts par priorité", "Voyages par statut", "Stocks les plus bas", "Eau"):
            self.assertIn(mot, h)


class MotDePasseOublieTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from django.core.cache import cache
        cache.clear()
        self.user = User.objects.create_user("jean", email="jean@exemple.ci", password="ancien1", first_name="Jean")
        self.c = APIClient()

    @patch("accounts.email.envoyer_email")
    def test_code_envoye_par_email_pas_dans_la_reponse(self, m):
        m.return_value = (True, "ok")
        r = self.c.post("/api/forgot-password/", {"username": "jean"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("token", r.json())
        self.assertEqual(m.call_count, 1)
        dest, sujet, html = m.call_args[0][:3]
        self.assertEqual(dest, "jean@exemple.ci")
        import re
        code = re.search(r"letter-spacing:4px'>([A-Z0-9]{8})<", html).group(1)
        self.assertNotIn(code, r.content.decode())
        r2 = self.c.post("/api/reset-password-confirm/", {"token": code.lower(), "password": "nouveau1"}, format="json")
        self.assertEqual(r2.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("nouveau1"))
        # usage unique
        r3 = self.c.post("/api/reset-password-confirm/", {"token": code, "password": "autre123"}, format="json")
        self.assertEqual(r3.status_code, 400)

    @patch("accounts.email.envoyer_email")
    def test_compte_inconnu_meme_reponse_sans_envoi(self, m):
        r = self.c.post("/api/forgot-password/", {"username": "inconnu"}, format="json")
        self.assertEqual(r.status_code, 200)
        m.assert_not_called()


class CampOccupancyTests(TestCase):
    def test_chiffres_par_departement_soustraitant_visiteur(self):
        import datetime
        from django.utils import timezone
        from residences.models import Personnel, Batiment, OccupationHistory
        from .rapports_email import generer_contenu_rapport
        today = timezone.localtime(timezone.now()).date()
        def loge(nom, **kw):
            p = Personnel.objects.create(nom=nom, prenom="x", **kw)
            OccupationHistory.objects.create(batiment=Batiment.objects.create(residence=f"R{nom}", bloc="A", statut="Occupé", personnel=p),
                                             personnel=p, occupant_nom=nom, societe=p.societe, date_arrivee=today - datetime.timedelta(days=2))
        loge("A", societe="ROXGOLD", type_personnel="roxgold", departement="Mining")
        loge("B", societe="ROXGOLD", type_personnel="roxgold", departement="Mining")
        loge("C", societe="ATS", type_personnel="sous_traitant")
        loge("D", societe="JACHRIS", type_personnel="sous_traitant")
        loge("E", societe="EXT", type_personnel="visiteur", departement="Finance")
        _, h = generer_contenu_rapport("Occ", "occupation")
        self.assertIn("Camp Occupancy", h)
        self.assertIn("ATS - (Site Admin)", h)
        self.assertIn("JACHRIS - MOTA", h)
        self.assertIn("Visitors Finance", h)
        self.assertRegex(h, r"Total Daily Camp Occupancy</td>\s*<td[^>]*>5</td>")
        self.assertRegex(h, r"Invoice figures</td>\s*<td[^>]*>4</td>")
        # options : sections masquables
        _, h2 = generer_contenu_rapport("Occ", "occupation", {"occ_soustraitants": False, "occ_visiteurs": False, "occ_tendance": False})
        self.assertNotIn("Main Contractors", h2)
        self.assertNotIn("Visitors Finance", h2)


class CampOccupancyChambresTests(TestCase):
    def test_une_chambre_compte_une_fois_meme_avec_deux_personnes_dans_l_historique(self):
        import datetime
        from django.utils import timezone
        from residences.models import Personnel, Batiment, OccupationHistory
        from .rapports_email import generer_contenu_rapport
        today = timezone.localtime(timezone.now()).date()
        b = Batiment.objects.create(residence="B104", bloc="B", statut="Occupé")
        for nom in ("P1", "P2"):
            p = Personnel.objects.create(nom=nom, prenom="x", societe="ROXGOLD", type_personnel="roxgold", departement="Mining")
            OccupationHistory.objects.create(batiment=b, personnel=p, occupant_nom=nom, societe="ROXGOLD", date_arrivee=today - datetime.timedelta(days=3))
        _, h = generer_contenu_rapport("Occ", "occupation")
        self.assertRegex(h, r"Total Daily Camp Occupancy</td>\s*<td[^>]*>1</td>")


class DiagnosticLectureSeuleTests(TestCase):
    def test_diagnostic_public_minimal_et_detail_authentifie_sans_seed(self):
        from rest_framework.test import APIClient
        from django.contrib.auth.models import User
        c = APIClient()
        d = c.get("/api/diagnostic/").json()
        self.assertEqual(d["database"], "connected"); self.assertNotIn("compteurs", d)
        c.force_authenticate(User.objects.create_user("dg", password="x"))
        d = c.get("/api/diagnostic/").json()
        self.assertIn("compteurs", d); self.assertEqual(d["migrations_en_attente"], 0)
        self.assertEqual(c.post("/api/force-seed/", {"secret": "roxgold2026"}, format="json").status_code, 404)


class RapportInstantaneTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        self.admin = User.objects.create_superuser("adm_ri", "a@a.com", "pass")
        self.simple = User.objects.create_user("simple_ri", "s@a.com", "pass")
        self.c = APIClient()

    def test_admin_obtient_le_rapport_restauration_en_html_riche(self):
        self.c.force_authenticate(self.admin)
        r = self.c.get("/api/rapports-planifies/instantane/", {"type": "restauration", "resto_periode": "7j"})
        self.assertEqual(r.status_code, 200)
        self.assertIn("TABLEAU DE BORD RESTAURATION", r.data["html"])

    def test_type_inconnu_et_non_admin(self):
        self.c.force_authenticate(self.admin)
        self.assertEqual(self.c.get("/api/rapports-planifies/instantane/", {"type": "x"}).status_code, 400)
        self.c.force_authenticate(self.simple)
        self.assertEqual(self.c.get("/api/rapports-planifies/instantane/", {"type": "occupation"}).status_code, 403)


class AnalyticsEndpointTests(TestCase):
    def test_structure_et_auth(self):
        from django.contrib.auth.models import User
        from rest_framework.test import APIClient
        c = APIClient()
        self.assertEqual(c.get("/api/analytics/").status_code, 401)
        c.force_authenticate(User.objects.create_user("an1", "a@a.com", "pass"))
        r = c.get("/api/analytics/?jours=14")
        self.assertEqual(r.status_code, 200)
        for k in ("parc", "personnel", "incidents", "voyages", "plaintes", "evenements", "alertes"):
            self.assertIn(k, r.data)
        self.assertEqual(len(r.data["parc"]["tendance"]), 14)
        self.assertEqual(len(r.data["voyages"]["programme"]), 14)


class RapportBilingueTests(TestCase):
    def test_rapport_en_francais_et_en_anglais(self):
        from .rapports_email import generer_contenu_rapport
        from residences.models import Batiment
        Batiment.objects.create(residence="R1", bloc="A", statut="Occupé")
        sujet, html = generer_contenu_rapport("Synthèse", "synthese", {"details": True})
        self.assertIn("FR / EN", sujet)
        self.assertIn("FRANÇAIS", html); self.assertIn("ENGLISH", html)
        fr, en = html.split("ENGLISH", 1)
        self.assertIn("Taux d", fr); self.assertIn("occupation", fr)
        self.assertIn("Occupancy rate", en)
        for fr_txt in ("Taux d&#x27;occupation", "Taux d'occupation", "Dépassement SLA", "Dans les 1 prochain", "TABLEAU DE BORD", "aucun superviseur", "pas de période"):
            self.assertNotIn(fr_txt, en)

    def test_libelles_des_modeles_traduits(self):
        from maintenance.models import Incident
        from voyages.models import Voyage
        from residences.models import Personnel
        from .traduction_rapport import libelles_manquants
        labels = [l for _, l in Incident.PRIORITE] + [l for _, l in Incident.CATEGORIE] + [l for _, l in Incident.STATUT] \
                 + [l for _, l in Voyage.STATUT] + [l for _, l in Personnel.TYPE_CHOICES]
        self.assertEqual(libelles_manquants(labels), [])


class RenommerProfilTests(TestCase):
    """Paramétrage → Rôles & Accès : renommer un profil existant."""

    def setUp(self):
        from rest_framework.test import APIClient
        from django.contrib.auth.models import User
        from .models import RoleCustom
        self.RoleCustom = RoleCustom
        self.c = APIClient()
        self.admin = User.objects.create_superuser("renadmin", "r@r.com", "pass")
        self.simple = User.objects.create_user("rensimple", password="x")
        self.r1 = RoleCustom.objects.create(code="rn_un", label="Profil Un")
        self.r2 = RoleCustom.objects.create(code="rn_deux", label="Profil Deux")

    def test_admin_renomme(self):
        self.c.force_authenticate(self.admin)
        r = self.c.patch(f"/api/roles/{self.r1.id}/", {"label": "Chef de poste"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.r1.refresh_from_db()
        self.assertEqual(self.r1.label, "Chef de poste")
        self.assertEqual(self.r1.code, "rn_un")   # le code technique ne bouge jamais

    def test_nom_vide_refuse(self):
        self.c.force_authenticate(self.admin)
        self.assertEqual(self.c.patch(f"/api/roles/{self.r1.id}/", {"label": "  "}, format="json").status_code, 400)

    def test_doublon_refuse(self):
        self.c.force_authenticate(self.admin)
        self.assertEqual(self.c.patch(f"/api/roles/{self.r1.id}/", {"label": "profil deux"}, format="json").status_code, 400)

    def test_non_admin_refuse(self):
        self.c.force_authenticate(self.simple)
        self.assertEqual(self.c.patch(f"/api/roles/{self.r1.id}/", {"label": "X"}, format="json").status_code, 403)


class TexteSMSTests(TestCase):
    def test_emojis_et_caracteres_hors_alphabet_retires(self):
        from accounts.sms_texte import texte_sms
        self.assertEqual(texte_sms("🔐 Roxgold — votre code : 123456 😄"), "Roxgold - votre code : 123456")
        self.assertEqual(texte_sms("Fête «réussie» à l’hôtel, ça va"), "Fete \"réussie\" à l'hotel, ca va")

    def test_textes_sms_sans_emoji_et_courts(self):
        from accounts.messages_bienvenue import message_code_otp, message_bienvenue_identifiants, message_nouveaux_identifiants
        from accounts.sms_texte import texte_sms
        otp = message_code_otp("Roxgold SiteLife", "Awa", "123456", 10)[0]
        self.assertEqual(texte_sms(otp), otp)          # déjà propre : rien à retirer
        self.assertLessEqual(len(otp), 160)            # 1 seul SMS
        self.assertIn("123456", otp)
        bienvenue = message_bienvenue_identifiants("Roxgold SiteLife", "Awa", "a_kone", "Xy#12345")[0]
        self.assertIn("/telecharger/android", bienvenue)
        self.assertIn("Safari", bienvenue)
        self.assertLessEqual(len(bienvenue), 306)      # 2 SMS au plus
        for t in (bienvenue,
                  message_nouveaux_identifiants("Roxgold SiteLife", "Awa", "a_kone", "Xy#12345")[0]):
            self.assertEqual(texte_sms(t), t)

    @patch("requests.post")
    def test_smspro_envoie_un_texte_sans_emoji(self, mock_post):
        Parametre.objects.update_or_create(cle="sms_smspro_token", defaults={"valeur": "tok"})
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"status": "success", "message": None, "data": {}}
        ProviderFactory.get("smspro").envoyer("0701234567", "👋 Bonjour — test")
        self.assertEqual(mock_post.call_args.kwargs["data"]["message"], "Bonjour - test")


class FileSMSTests(TestCase):
    """SMS en nombre (04/12/2026) : file en base vidée par le planificateur — rien ne se perd si le
    processus est recyclé, et jamais plus de N SMS par minute."""
    def test_la_file_respecte_le_maximum_et_garde_le_reste(self):
        from accounts.models import SMSEnAttente, SMSMessage
        from accounts.sms_file import mettre_en_file, envoyer_file
        Parametre.objects.update_or_create(cle="sms_provider", defaults={"valeur": "test"})
        self.assertEqual(mettre_en_file(["0701000001", "0701000002", "0701000003", ""], "Bonjour", campagne="c1"), 3)
        self.assertEqual(envoyer_file(maximum=2), 2)
        self.assertEqual(SMSEnAttente.objects.count(), 1)
        self.assertEqual(envoyer_file(maximum=50), 1)
        self.assertEqual(SMSEnAttente.objects.count(), 0)
        self.assertEqual(SMSMessage.objects.filter(campagne="c1").count(), 3)


class ParametresSecretsTests(TestCase):
    """04/12/2026 : /api/parametres/ renvoyait à TOUT compte connecté le jeton SMS Pro, le jeton Meta,
    la clé Resend et les secrets d'anciens fournisseurs."""
    def test_agent_ne_voit_aucun_secret_admin_si(self):
        from rest_framework.test import APIClient
        for cle in ("sms_smspro_token", "sms_hsms_password", "sms_prosms_client_secret", "resend_api_key", "jmp_logo_base64"):
            Parametre.objects.update_or_create(cle=cle, defaults={"valeur": "SECRET"})
        agent = User.objects.create_user("ps_ag", password="x")
        c = APIClient(); c.force_authenticate(agent)
        lignes = c.get("/api/parametres/").json()
        self.assertFalse([x["cle"] for x in lignes if x["valeur"] == "SECRET"])
        self.assertIn("nom_application", [x["cle"] for x in lignes])
        adm = User.objects.create_user("ps_adm", password="x", is_staff=True)
        c.force_authenticate(adm)
        self.assertIn("sms_smspro_token", [x["cle"] for x in c.get("/api/parametres/").json()])


class RetrogradationAdminTests(TestCase):
    def test_retrograder_un_admin_lui_retire_is_staff(self):
        from rest_framework.test import APIClient
        chef = User.objects.create_user("rg_chef", password="x", is_staff=True)
        ex = User.objects.create_user("rg_ex", password="x")
        c = APIClient(); c.force_authenticate(chef)
        c.post(f"/api/admin/users/{ex.id}/role/", {"role": "admin"}, format="json")
        ex.refresh_from_db(); self.assertTrue(ex.is_staff)
        c.post(f"/api/admin/users/{ex.id}/role/", {"role": "agent"}, format="json")
        ex.refresh_from_db(); self.assertFalse(ex.is_staff)
