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
        try:
            resp = requests.post(
                f"{self.BASE_URL}/sms/send",
                headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
                data={"recipient": destinataire, **({"sender_id": sender_id} if sender_id else {}),
                      "type": "plain", "message": message},
                timeout=15,
            )
            try:
                corps = resp.json()
            except ValueError:
                corps = {}
            texte = (corps.get("message") or "") if isinstance(corps, dict) else ""
            if resp.status_code == 401:
                return False, "SMS Pro : jeton d'API invalide ou compte sans accès API."
            if resp.status_code == 429:
                return False, "SMS Pro : limite de 60 envois par minute atteinte, réessayez dans une minute."
            if resp.status_code >= 400 or (isinstance(corps, dict) and corps.get("status") == "error"):
                return False, f"SMS Pro : envoi refusé ({resp.status_code}) — {texte or resp.text[:200]}"
            if isinstance(corps, dict) and corps.get("status") == "success":
                return True, "envoyé via SMS Pro"
            return False, f"SMS Pro : réponse inattendue ({resp.status_code}) — {resp.text[:200]}"
        except requests.exceptions.RequestException as e:
            return False, f"Erreur réseau SMS Pro : {e}"

    def get_balance(self):
        return None
