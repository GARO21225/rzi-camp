from django.db import models
from django.contrib.auth.models import User

class Profile(models.Model):
    # ROLES reste comme reference historique (labels par defaut, code deja
    # utilise ailleurs) mais n'est PLUS la source de verite : RoleCustom
    # ci-dessous permet desormais a l'admin de creer/supprimer des roles
    # depuis Parametrage, sans toucher au code. Le champ role n'a plus de
    # choices= impose - n'importe quel code de RoleCustom est accepte,
    # valide au niveau applicatif (serializer) plutot qu'au niveau DB.
    ROLES = [
        ('admin',        'Administrateur'),
        ('agent',        'Agent Terrain'),
        ('restauration', 'Equipe Restauration'),
        ('technicien',   'Technicien Maintenance'),
        ('menage',       'Equipe Ménage'),
        ('boutique',     'Bar & Boutique'),
        ('securite',     'Sécurité'),
        ('medical',      'Médical'),
        ('hse',          'HSE / QHSE'),
        ('accueil',      "Agent d'accueil"),
        ('manager',      'Manager / Responsable'),
    ]
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='profile')
    role = models.CharField(max_length=30, default='agent')
    # Changement / réinitialisation du mot de passe : toute session (jeton) émise AVANT est refusée
    # (accounts/jetons.py) → les autres téléphones / navigateurs sont déconnectés.
    sessions_valides_depuis = models.DateTimeField(null=True, blank=True)
    societe = models.CharField(max_length=100, blank=True, default='ROXGOLD')
    telephone = models.CharField(max_length=20, blank=True)

    def __str__(self):
        return f"{self.user.username} ({self.role})"


class RoleCustom(models.Model):
    """
    Role configurable depuis Parametrage -> Roles & Acces : remplace la
    liste figee Profile.ROLES par une vraie table que l'admin peut
    completer ou reduire sans deploiement. 'admin' reste toujours protege
    (est_systeme=True, jamais supprimable depuis l'interface) pour eviter
    qu'un admin se retrouve sans acces complet par erreur.
    """
    code         = models.SlugField(max_length=30, unique=True)
    label        = models.CharField(max_length=100)
    menu_pages   = models.JSONField(default=list, blank=True)
    # Sous-ensemble de menu_pages en lecture seule pour ce role - le reste
    # de menu_pages reste modifiable normalement. Remplace l'ancien
    # 'readonly' (booleen global, tout ou rien) par une granularite par
    # page : un role peut ecrire sur Maintenance mais rester en lecture
    # seule sur Induction, par exemple.
    pages_readonly = models.JSONField(default=list, blank=True)
    est_systeme  = models.BooleanField(default=False)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['label']

    def __str__(self):
        return self.label


class RapportPlanifie(models.Model):
    """
    Rapport envoye automatiquement par email a intervalle regulier -
    execute par une commande Django (envoyer_rapports_planifies),
    elle-meme declenchee par une entree crontab sur le serveur (meme
    principe que la sauvegarde quotidienne deja en place). Pas de Celery/
    Redis-broker necessaire : un cron + une commande suffit pour ce besoin.
    """
    FREQUENCES = [
        ('quotidien', 'Quotidien'),
        ('hebdomadaire', 'Hebdomadaire'),
        ('mensuel', 'Mensuel'),
    ]
    JOURS_SEMAINE = [
        (0,'Lundi'),(1,'Mardi'),(2,'Mercredi'),(3,'Jeudi'),(4,'Vendredi'),(5,'Samedi'),(6,'Dimanche'),
    ]
    nom            = models.CharField(max_length=150)
    # Type de rapport (voir accounts/rapports_email.py : TYPES) + options (horizon_jours, seuil_stock, details)
    type_rapport   = models.CharField(max_length=20, default='synthese')
    options        = models.JSONField(default=dict, blank=True)
    frequence      = models.CharField(max_length=20, choices=FREQUENCES, default='hebdomadaire')
    jour_semaine   = models.PositiveSmallIntegerField(choices=JOURS_SEMAINE, null=True, blank=True)  # pour hebdomadaire
    jour_mois      = models.PositiveSmallIntegerField(null=True, blank=True)  # pour mensuel (1-28)
    heure          = models.TimeField(default='07:00')
    destinataires  = models.JSONField(default=list, blank=True)  # liste d'adresses email
    actif          = models.BooleanField(default=True)
    derniere_execution = models.DateTimeField(null=True, blank=True)
    cree_par       = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    date_creation  = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['nom']

    def __str__(self):
        return f"{self.nom} ({self.get_frequence_display()})"

    def est_du(self, maintenant):
        """Ce rapport doit-il partir maintenant, compte tenu de sa derniere execution ?"""
        if not self.actif:
            return False
        if self.derniere_execution and self.derniere_execution.date() == maintenant.date():
            return False  # deja envoye aujourd'hui, jamais 2x le meme jour
        # Rattrapage : part dès l'heure atteinte, même si la vérification (cron ou
        # hook paresseux) n'a pas tourné pile pendant cette heure.
        if maintenant.time() < self.heure:
            return False
        if self.frequence == 'quotidien':
            return True
        if self.frequence == 'hebdomadaire':
            return self.jour_semaine is not None and maintenant.weekday() == self.jour_semaine
        if self.frequence == 'mensuel':
            return self.jour_mois is not None and maintenant.day == self.jour_mois
        return False


class Parametre(models.Model):
    """
    Paramétrage général de l'application — clé/valeur unique, modifiable
    depuis la page Paramétrage (réservée aux administrateurs).
    """
    cle          = models.CharField(max_length=100, unique=True)
    valeur       = models.TextField(blank=True, default='')
    description  = models.CharField(max_length=255, blank=True, default='')
    modifie_le   = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.cle} = {self.valeur}"

    @staticmethod
    def get(cle, defaut=None):
        try:
            return Parametre.objects.get(cle=cle).valeur
        except Parametre.DoesNotExist:
            return defaut

    @staticmethod
    def get_int(cle, defaut):
        try:
            return int(Parametre.objects.get(cle=cle).valeur)
        except (Parametre.DoesNotExist, ValueError, TypeError):
            return defaut


class CodeOTP(models.Model):
    """
    Code de connexion a usage unique envoye par SMS - alternative a
    identifiant/mot de passe, en plus (pas a la place) du systeme
    existant. Le numero doit correspondre au telephone d'un Personnel
    ayant deja un compte utilisateur (cree via Personnel.creer_utilisateur()).
    """
    telephone      = models.CharField(max_length=20, db_index=True)
    code           = models.CharField(max_length=6)
    date_creation  = models.DateTimeField(auto_now_add=True)
    expire_le      = models.DateTimeField()
    utilise        = models.BooleanField(default=False)
    tentatives     = models.PositiveSmallIntegerField(default=0)  # anti brute-force

    DUREE_VALIDITE_MIN = 5
    MAX_TENTATIVES = 5

    class Meta:
        ordering = ['-date_creation']

    def est_valide(self):
        from django.utils import timezone
        return not self.utilise and self.tentatives < self.MAX_TENTATIVES and timezone.now() < self.expire_le

    @staticmethod
    def generer(telephone):
        import random
        from django.utils import timezone
        from datetime import timedelta
        code = f"{random.randint(0, 999999):06d}"
        return CodeOTP.objects.create(
            telephone=telephone, code=code,
            expire_le=timezone.now() + timedelta(minutes=CodeOTP.DUREE_VALIDITE_MIN),
        )


class SMSMessage(models.Model):
    """
    Historique des envois SMS/WhatsApp externes - aucun modele existant
    ne convenait pour ce besoin precis (SimpleNotification est pour les
    notifications INTERNES a l'application, pas pour tracer un envoi vers
    un fournisseur externe avec son statut de livraison). Permet de
    repondre a "qui a recu quoi, par quel fournisseur, avec quel statut" -
    utile pour le support, le diagnostic, et plus tard les statistiques
    de campagnes.

    Ne stocke JAMAIS le contenu d'un code OTP (donnee sensible et
    ephemere par nature - CodeOTP.code reste la seule source, pas
    duplique ici) - uniquement le TYPE d'envoi.
    """
    TYPE_CHOICES = [
        ("otp", "Code de connexion (OTP)"),
        ("identifiants", "Identifiants de compte"),
        ("notification", "Notification"),
        ("alerte", "Alerte"),
        ("rappel", "Rappel"),
        ("campagne", "Campagne"),
        ("systeme", "Système"),
    ]
    STATUT_CHOICES = [
        ("pending", "En attente"),
        ("sending", "Envoi en cours"),
        ("sent", "Envoyé"),
        ("delivered", "Livré"),
        ("failed", "Échec"),
        ("rejected", "Rejeté"),
        ("expired", "Expiré"),
    ]
    CANAL_CHOICES = [("sms", "SMS"), ("whatsapp", "WhatsApp"), ("email", "Email")]

    destinataire = models.CharField(max_length=254, db_index=True, help_text="Numéro au format local (Personnel.telephone) pour sms/whatsapp, adresse email (Personnel.email) pour le canal email — 254 = longueur max RFC 5321 d'une adresse email")
    pays = models.CharField(max_length=2, default="CI")
    canal = models.CharField(max_length=10, choices=CANAL_CHOICES, default="sms")
    type_message = models.CharField(max_length=20, choices=TYPE_CHOICES, default="systeme")
    fournisseur = models.CharField(max_length=30, blank=True, default="", help_text="Code du fournisseur utilisé (test, twilio, orange, prosms, hsms, meta...)")
    fournisseur_message_id = models.CharField(max_length=100, blank=True, default="", help_text="Identifiant renvoyé par le fournisseur, pour le suivi/webhook")
    statut = models.CharField(max_length=20, choices=STATUT_CHOICES, default="pending", db_index=True)
    erreur = models.TextField(blank=True, default="")
    campagne = models.CharField(max_length=100, blank=True, default="", help_text="Regroupement pour un envoi en masse — vide pour un envoi individuel")
    date_creation = models.DateTimeField(auto_now_add=True)
    date_envoi = models.DateTimeField(null=True, blank=True)
    date_livraison = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-date_creation"]
        indexes = [models.Index(fields=["campagne", "date_creation"])]

    def __str__(self):
        return f"{self.get_type_message_display()} -> {self.destinataire} ({self.statut})"


def _chemin_tuto(instance, nom):
    import os
    import uuid
    ext = os.path.splitext(nom)[1].lower() or ".mp4"
    return f"tutos/{uuid.uuid4().hex}{ext}"   # nom imprévisible : la vidéo n'est trouvable que par l'appli


class TutoVideo(models.Model):
    """Vidéo tuto déposée par un admin (page Guides de l'appli). Stockée et servie par NOTRE serveur
    (nginx, /media/tutos/…) : aucune provenance externe (HeyGen, GitHub…) n'apparaît."""
    titre = models.CharField(max_length=150)
    description = models.CharField(max_length=300, blank=True, default="")
    fichier = models.FileField(upload_to=_chemin_tuto)
    pour_tous = models.BooleanField(default=True, help_text="Visible par tous les comptes (sinon : admins seulement)")
    ordre = models.PositiveIntegerField(default=0)
    ajoute_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    date_ajout = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["ordre", "-date_ajout"]

    def __str__(self):
        return self.titre


class MesureServeur(models.Model):
    """Une ligne par jour : place disque et mémoire du serveur (écran Diagnostic → Ressources du serveur).
    Sert à voir la tendance et à prévoir QUAND il faudra plus de disque ou de RAM (accounts/ressources_serveur.py).
    Mesuré toutes les 10 min par le planificateur d'asgi.py : on garde le pic et la moyenne du jour."""
    date = models.DateField(unique=True)
    disque_total = models.BigIntegerField(default=0)
    disque_utilise = models.BigIntegerField(default=0)
    ram_total = models.BigIntegerField(default=0)
    ram_pic = models.BigIntegerField(default=0)           # mémoire utilisée maximale de la journée
    ram_somme = models.BigIntegerField(default=0)         # pour la moyenne (somme / nb_mesures)
    nb_mesures = models.PositiveIntegerField(default=0)
    swap_pic = models.BigIntegerField(default=0)
    charge_pic = models.FloatField(default=0)             # charge processeur max (1 = tous les cœurs occupés)
    base_octets = models.BigIntegerField(null=True, blank=True)
    medias_octets = models.BigIntegerField(null=True, blank=True)
    sauvegardes_octets = models.BigIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["-date"]

    @property
    def ram_moyenne(self):
        return self.ram_somme // self.nb_mesures if self.nb_mesures else 0


class SMSEnAttente(models.Model):
    """File d'attente des SMS envoyés en nombre (SMS d'un événement…), 04/12/2026. Avant : un fil
    d'exécution en mémoire, perdu dès que gunicorn recycle le processus (--max-requests 1000) →
    une partie des SMS ne partait jamais. Vidée par le planificateur d'asgi.py, ≤ 50 SMS / minute
    (limite SMS Pro : 60 requêtes / minute). Une ligne est supprimée une fois envoyée (réussie ou non :
    le résultat est tracé dans SMSMessage)."""
    numero = models.CharField(max_length=30)
    texte = models.TextField()
    type_message = models.CharField(max_length=20, default="notification")
    campagne = models.CharField(max_length=100, blank=True, default="")
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class AvisUtilisateur(models.Model):
    """« 💬 Donner mon avis » (07/12/2026, phase pilote) : problème ou suggestion envoyé depuis l'appli
    (Mon compte), lu par les admins dans Diagnostic. La page d'où vient l'avis aide à reproduire."""
    TYPES = [("probleme", "Problème"), ("suggestion", "Suggestion"), ("autre", "Autre")]
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="avis_envoyes")
    nom = models.CharField(max_length=200, blank=True, default="")
    type_avis = models.CharField(max_length=20, choices=TYPES, default="probleme")
    message = models.TextField(max_length=2000)
    page = models.CharField(max_length=200, blank=True, default="")
    appareil = models.CharField(max_length=300, blank=True, default="")
    traite = models.BooleanField(default=False)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date_creation"]
