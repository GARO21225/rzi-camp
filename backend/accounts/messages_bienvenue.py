"""
Textes des notifications envoyees au Personnel (identifiants de connexion
+ code OTP) - point UNIQUE pour le ton "courtois et taquin" demande
explicitement ("Bienvenue sur le site de vie de ROXGOLD... de maniere
courtois et taquin"), partage entre :
- l'envoi des identifiants a la creation (accounts/notifications.py)
- l'envoi du code de connexion OTP (accounts/views.py::demander_otp)
pour que le style ne diverge pas entre les deux si l'un des deux change
plus tard. Renvoie systematiquement (texte_brut, corps_html) - le texte
brut sert au SMS/WhatsApp, le HTML a l'email (Resend).
"""
from django.conf import settings


def _lien_connexion():
    # settings.APP_URL est TOUJOURS défini (voir rzi_camp/settings.py) - ce
    # 2e argument n'est qu'un filet de sécurité si jamais ce n'était plus le
    # cas ; sa valeur suit celle de settings.py. Le lien est repris ICI
    # TEL QUEL (aucune concaténation de chemin) - si APP_URL se termine par
    # "/", le lien envoyé se termine aussi par "/".
    return getattr(settings, "APP_URL", "https://app.roxgold-sitelife.com:5173")


def _lien_android():
    # Même adresse que URL_APK_ANDROID (frontend/src/utils/appliAndroid.js) : nginx → dernière APK.
    return _lien_connexion().rstrip("/") + "/telecharger/android"


def message_bienvenue_identifiants(nom_app, prenom, username, password):
    lien = _lien_connexion()
    # Texte SMS (04/12/2026, demande d'Edgar) : AUCUN emoji, court. Un emoji ou un caractère hors de
    # l'alphabet SMS fait passer le message en Unicode (70 caractères par SMS au lieu de 160) et
    # s'affiche mal sur certains téléphones. L'e-mail (corps_html) garde son ton et ses emojis.
    texte = (
        f"Bienvenue sur {nom_app}, {prenom} !\n"
        f"Identifiant : {username}\n"
        f"Mot de passe : {password}\n"
        f"Connexion : {lien}\n"
        f"Appli Android : {_lien_android()}\n"
        "iPhone : ouvrez le lien Connexion dans Safari > Partager > Sur l'écran d'accueil"
    )
    corps_html = (
        f"<p>Bienvenue sur le site de vie <strong>{nom_app}</strong> 👋 {prenom}, on est ravis "
        "de vous compter parmi nous !</p>"
        "<p>Voici vos paramètres d'authentification (à garder bien au chaud, on ne les "
        "répète pas deux fois 😉) :</p>"
        f"<p>Identifiant : <strong>{username}</strong><br>"
        f"Mot de passe : <strong>{password}</strong></p>"
        f"<p>Connexion ici : <a href=\"{lien}\">{lien}</a></p>"
        f"<p>📱 Appli Android : <a href=\"{_lien_android()}\">{_lien_android()}</a><br>"
        "🍎 iPhone : ouvrez le lien de connexion dans Safari, touchez Partager puis « Sur l'écran d'accueil ».</p>"
        "<p>Conservez ce message, il ne sera plus jamais affiché.</p>"
    )
    return texte, corps_html


def message_nouveaux_identifiants(nom_app, prenom, username, password):
    """Mot de passe régénéré par l'admin (fiche Personnel, bouton 🔑)."""
    lien = _lien_connexion()
    texte = (
        f"{nom_app} : {prenom}, vos identifiants ont été réinitialisés.\n"
        f"Identifiant : {username}\n"
        f"Nouveau mot de passe : {password}\n"
        f"Connexion : {lien}\n"
        "Pas vous ? Prévenez l'administration du camp."
    )
    corps_html = (
        f"<p>🔑 {prenom}, vos identifiants <strong>{nom_app}</strong> ont été réinitialisés.</p>"
        f"<p>Identifiant : <strong>{username}</strong><br>"
        f"Nouveau mot de passe : <strong>{password}</strong></p>"
        f"<p>Connexion ici : <a href=\"{lien}\">{lien}</a></p>"
        "<p>L'ancien mot de passe ne fonctionne plus. Si vous n'êtes pas à l'origine "
        "de cette demande, prévenez l'administration du camp.</p>"
    )
    return texte, corps_html


def message_code_otp(nom_app, prenom, code, duree_min):
    texte = (
        f"{nom_app} : votre code de connexion est {code} (valable {duree_min} min). "
        "Ne le communiquez à personne."
    )
    corps_html = (
        f"<p>🔐 {nom_app} frappe à votre porte, {prenom} !</p>"
        f"<p>Votre code de connexion est "
        f"<strong style=\"font-size:20px;letter-spacing:2px\">{code}</strong> "
        f"(valable {duree_min} minutes).</p>"
        "<p>Gardez-le pour vous, même votre plus grand fan n'y a pas droit 😄</p>"
    )
    return texte, corps_html
