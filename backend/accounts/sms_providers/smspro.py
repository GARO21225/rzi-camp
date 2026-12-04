"""
Fournisseur SMS Pro Africa (app.smspro.africa) — documentation officielle
(app.smspro.africa/developers/docs, section Introduction) transmise par
Edgar le 04/12/2026. Rien d'inventé : seuls l'endpoint, l'authentification
et les champs de l'exemple officiel sont utilisés.

URL de base : https://app.smspro.africa/api/v3
Authentification : en-tête « Authorization: Bearer {api_token} » +
« Accept: application/json ».
Envoi : POST /sms/send, corps en formulaire (curl -d) :
  recipient=22890000000   (numéro international SANS « + »)
  sender_id=MyBrand
  type=plain
  message=Hello world
Réponse : {"status": "success"|"error", "message": ..., "data": {...}}.
Limite : 60 requêtes / minute / compte → 429 « Too Many Attempts. ».

Comme proSMS / HSMS : sert UNIQUEMENT de transport du SMS. Le code OTP reste
géré par le modèle CodeOTP du projet (pas par l'API OTP de SMS Pro).
Pas de lecture du solde : l'endpoint « Profil » n'a pas été fourni → None.
"""
import requests

from .base import SMSProvider
from ..models import Parametre
from ..phone import vers_international


class SMSProAfricaProvider(SMSProvider):
    code = "smspro"
    BASE_URL = "https://app.smspro.africa/api/v3"

    def envoyer(self, numero, message, canal="sms"):
        if canal == "whatsapp":
            return False, "SMS Pro : le canal WhatsApp n'est pas branché ici — configurez whatsapp_provider=meta pour ce canal."
        token = Parametre.get("sms_smspro_token", "")
        if not token:
            return False, "SMS Pro non configuré (jeton d'API manquant — à copier depuis app.smspro.africa, paramètres du compte)"
        # Sender ID FACULTATIF (04/12/2026) : vide → champ non envoyé, SMS Pro utilise l'expéditeur par
        # défaut du compte ; s'il en exige un, son propre message d'erreur est renvoyé tel quel.
        sender_id = (Parametre.get("sms_smspro_sender_id", "") or "").strip()

        destinataire = vers_international(numero).lstrip("+")
        if not destinataire.isdigit():
            return False, f"SMS Pro : numéro invalide ({numero})"
        from ..sms_texte import texte_sms
        message = texte_sms(message)   # jamais d'emoji ni de caractère hors alphabet SMS
        champs = {"recipient": destinataire, **({"sender_id": sender_id} if sender_id else {}),
                  "type": "plain", "message": message}
        try:
            resp = self._poster(token, champs, en_json=False)
            corps = self._json(resp)
            # « The recipient field is required » alors que le champ est envoyé : le formulaire n'a pas été
            # lu (constaté le 04/12/2026 en production) → un seul nouvel essai, mêmes champs, en JSON.
            if self._champ_manquant(corps):
                resp = self._poster(token, champs, en_json=True)
                corps = self._json(resp)
            texte = self._texte_erreur(corps)
            if resp.status_code == 401:
                return False, "SMS Pro : jeton d'API invalide ou compte sans accès API."
            if resp.status_code == 429:
                return False, "SMS Pro : limite de 60 envois par minute atteinte, réessayez dans une minute."
            if resp.status_code >= 400 or corps.get("status") == "error" or corps.get("errors"):
                return False, f"SMS Pro : envoi refusé ({resp.status_code}) — {texte or resp.text[:300]}"
            if corps.get("status") == "success":
                return True, "envoyé via SMS Pro"
            return False, f"SMS Pro : réponse inattendue ({resp.status_code}) — {resp.text[:300]}"
        except requests.exceptions.RequestException as e:
            return False, f"Erreur réseau SMS Pro : {e}"

    def _poster(self, token, champs, en_json):
        """POST qui suit lui-même les redirections EN GARDANT le contenu (requests transforme un POST
        redirigé en GET sans corps → SMS Pro voyait un formulaire vide)."""
        url = f"{self.BASE_URL}/sms/send"
        entetes = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        corps = {"json": champs} if en_json else {"data": champs}
        for _ in range(4):
            resp = requests.post(url, headers=entetes, timeout=15, allow_redirects=False, **corps)
            if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("Location"):
                url = requests.compat.urljoin(url, resp.headers["Location"])
                continue
            return resp
        return resp

    @staticmethod
    def _json(resp):
        try:
            d = resp.json()
        except ValueError:
            return {}
        return d if isinstance(d, dict) else {}

    @staticmethod
    def _champ_manquant(corps):
        erreurs = corps.get("errors") or {}
        texte = str(corps.get("message") or "") + str(erreurs)
        return "recipient" in texte and "required" in texte

    @staticmethod
    def _texte_erreur(corps):
        erreurs = corps.get("errors")
        if isinstance(erreurs, dict) and erreurs:
            return " ; ".join(f"{k} : {' '.join(v) if isinstance(v, list) else v}" for k, v in erreurs.items())
        return str(corps.get("message") or "")

    def get_balance(self):
        return None
