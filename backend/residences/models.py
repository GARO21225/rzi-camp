
from django.db import models
from django.contrib.auth.models import User
from simple_history.models import HistoricalRecords
import qrcode, io, base64, unicodedata, re, secrets, string
import logging
logger = logging.getLogger(__name__)

def slugify_fr(text):
    """Remove accents and special chars"""
    text = unicodedata.normalize("NFD", text)
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]", "", text.lower())

class Departement(models.Model):
    """Départements de ROXGOLD (Mining, Process, IT...). Tout employé Roxgold appartient à l'un
    d'eux ; un visiteur est rattaché à l'un d'eux ; un sous-traitant est rattaché à l'un d'eux
    (directement ou via MOTA). Géré dans Paramétrage → Départements & sous-traitants."""
    nom   = models.CharField(max_length=100, unique=True)
    ordre = models.PositiveSmallIntegerField(default=0)
    actif = models.BooleanField(default=True)

    class Meta:
        ordering = ["ordre", "nom"]

    def __str__(self):
        return self.nom


class Entreprise(models.Model):
    """Sous-traitant / entreprise présente au camp. Rattachée SOIT à un département de ROXGOLD,
    SOIT à une entreprise mère (typiquement MOTA ENGIL pour JACHRIS, NEEMBA, MAXAM, BIA)."""
    nom            = models.CharField(max_length=100, unique=True)
    departement    = models.ForeignKey(Departement, on_delete=models.PROTECT, null=True, blank=True, related_name="entreprises")
    entreprise_mere = models.ForeignKey("self", on_delete=models.PROTECT, null=True, blank=True, related_name="sous_traitants")
    actif          = models.BooleanField(default=True)

    class Meta:
        ordering = ["nom"]

    def __str__(self):
        return self.nom

    @property
    def departement_effectif(self):
        """Département Roxgold dont dépend l'entreprise (en remontant via l'entreprise mère)."""
        e, vus = self, set()
        while e and e.pk not in vus:
            if e.departement_id:
                return e.departement
            vus.add(e.pk)
            e = e.entreprise_mere
        return None


class Personnel(models.Model):
    TYPE_CHOICES = [
        ("roxgold",       "Agent Roxgold"),
        ("sous_traitant", "Sous-traitant"),
        ("visiteur",      "Visiteur temporaire"),
    ]

    PROFIL_CHOICES = [
        ("admin",       "Administrateur"),
        ("agent",       "Agent"),
        ("technicien",  "Technicien"),
        ("restaurant",  "Restauration"),
        ("boutique",    "Bar & Boutique"),
        ("securite",    "Sécurité"),
        ("medical",     "Médical"),
        ("hse",         "HSE / QHSE"),
        ("accueil",     "Agent d'accueil"),
        ("manager",     "Manager / Responsable"),
    ]
    TYPE_PREFIX = {"roxgold": "a", "sous_traitant": "s", "visiteur": "v"}

    nom = models.CharField(max_length=100)
    prenom = models.CharField(max_length=100)
    societe = models.CharField(max_length=100)
    departement = models.CharField(max_length=100, blank=True, default="",
                     help_text="Département/service au sein de la société (ex: Maintenance, RH, Logistique) — distinct de la société elle-même")
    numero = models.CharField(max_length=20, blank=True)
    telephone = models.CharField(max_length=30, blank=True, default="")
    numero_whatsapp = models.CharField(max_length=30, blank=True, default="")
    telephone_2 = models.CharField("Second numéro", max_length=30, blank=True, default="")
    type_personnel = models.CharField(max_length=20, choices=TYPE_CHOICES, default="roxgold")
    email = models.EmailField(blank=True)
    qr_code_data = models.TextField(blank=True)
    qr_code_string = models.CharField(max_length=500, blank=True)
    actif            = models.BooleanField(default=True, db_index=True)
    # Accès temporaire (sous-traitants créés en masse, 03/12/2026) : à cette date, fiche ET compte
    # de connexion désactivés par le planificateur (residences/acces_temporaires.py). Vide = permanent.
    acces_expire_le  = models.DateTimeField(null=True, blank=True, db_index=True)
    # Fiche créée par « 🎫 Badges QR en masse » (08/12/2026) : filtre « Codes en masse » de Personnel.
    cree_en_masse    = models.BooleanField(default=False, db_index=True)
    profil           = models.CharField(max_length=30,
                       default='agent', blank=True,
                       help_text="Profil metier libre, aligne sur les roles configures dans Parametrage -> Roles & Acces (RoleCustom) - PROFIL_CHOICES ci-dessus garde a titre de reference/valeurs par defaut, mais n'est plus applique comme contrainte stricte : un role personnalise cree par l'admin doit pouvoir etre assigne ici sans etre rejete.")
    est_expatrie     = models.BooleanField(default=False,
                       help_text="Personnel expatrié — nécessite des billets d'avion pour les rotations pays d'origine <-> mine")
    pays_origine     = models.CharField(max_length=100, blank=True, default="",
                       help_text="Pays d'origine — point de départ des billets d'avion pour le personnel expatrié")
    site_origine     = models.ForeignKey("guesthouse.SiteOrigineGH", on_delete=models.PROTECT, null=True, blank=True, related_name="personnes",
                       help_text="Site d'où vient la personne (liste dans Paramétrage → Guest House · Administration)")
    eligible_mobilite = models.BooleanField(default=False,
                       help_text="Droit d'utiliser le Centre de Mobilité (voyages/rotations) — automatique pour Roxgold et sous-traitants, doit être déclaré explicitement pour un visiteur même logé")

    mobilite_exclue = models.BooleanField(default=False,
                       help_text="Roxgold/sous-traitant à qui on a RETIRÉ le droit au Centre de Mobilité (par défaut ils l'ont)")

    date_creation = models.DateTimeField(auto_now_add=True)
    user = models.OneToOneField(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="personnel")
    login_genere = models.CharField(max_length=100, blank=True)
    password_genere = models.CharField(max_length=100, blank=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["nom", "prenom"]
        verbose_name = "Personnel"

    def __str__(self):
        return f"{self.nom} {self.prenom} - {self.societe}"

    @property
    def a_droit_mobilite(self):
        """
        Regle d'or : Roxgold et sous-traitants ont acces au Centre de
        Mobilite par defaut. Un visiteur (meme loge) n'y a PAS droit tant
        qu'un responsable ne l'a pas explicitement declare eligible.
        """
        if self.type_personnel in ("roxgold", "sous_traitant") or self.est_expatrie:   # un expatrié signale ses voyages (Edgar, 23/12/2026)
            return not self.mobilite_exclue
        return bool(self.eligible_mobilite)

    def generer_login_password(self):
        prefix = self.TYPE_PREFIX.get(self.type_personnel, "u")
        prenom_slug = slugify_fr(self.prenom)
        nom_init = slugify_fr(self.nom[0]) if self.nom else "x"
        username = f"{prefix}_{nom_init}{prenom_slug}"
        password = self._generer_mot_de_passe_fort()
        return username, password

    @staticmethod
    def _generer_mot_de_passe_fort(longueur=10):
        """
        Mot de passe genere aleatoirement via `secrets` (cryptographiquement
        sur, pas `random`) - remplace l'ancien schema
        Initiale-Nom+Initiale-Prenom+4-derniers-chiffres-du-telephone (ex:
        "KA0000" pour Kone Awa avec un numero finissant par 0000) : bien trop
        devinable des qu'on connait juste le nom de la personne et la fin de
        son numero, souvent visibles ailleurs (badge, annuaire...). Le nouveau
        mot de passe n'a plus aucun lien avec les infos publiques de la
        personne et garantit au moins une majuscule, une minuscule, un
        chiffre et un caractere special - envoye automatiquement via
        accounts/notifications.py, personne n'a besoin de le retenir/taper
        de tete.
        """
        majuscules, minuscules, chiffres, speciaux = (
            string.ascii_uppercase, string.ascii_lowercase, string.digits, "!@#$%&*",
        )
        tous = majuscules + minuscules + chiffres + speciaux
        obligatoires = [
            secrets.choice(majuscules), secrets.choice(minuscules),
            secrets.choice(chiffres), secrets.choice(speciaux),
        ]
        reste = [secrets.choice(tous) for _ in range(max(longueur - len(obligatoires), 0))]
        caracteres = obligatoires + reste
        secrets.SystemRandom().shuffle(caracteres)
        return "".join(caracteres)

    def creer_utilisateur(self):
        username, password = self.generer_login_password()
        base_username = username
        counter = 1
        while User.objects.filter(username=username).exclude(pk=self.user_id if self.user else None).exists():
            username = f"{base_username}{counter}"
            counter += 1
        if self.user:
            u = self.user
            u.username = username
            u.set_password(password)
            u.first_name = self.prenom
            u.last_name = self.nom
            u.save()
            from accounts.jetons import revoquer_sessions
            revoquer_sessions(u)    # identifiants régénérés : l'ancienne session ne doit plus valoir
        else:
            u = User.objects.create_user(
                username=username, password=password,
                first_name=self.prenom, last_name=self.nom
            )
            from accounts.models import Profile
            from accounts.profils import code_role
            from accounts.models import RoleCustom
            role_init = code_role(self.profil)
            if role_init == "admin" or not RoleCustom.objects.filter(code=role_init).exists():
                role_init = "agent"  # jamais d'admin implicite, ni de rôle inexistant
            Profile.objects.get_or_create(user=u, defaults={"role": role_init, "societe": self.societe})
            self.user = u
        self.login_genere = username
        self.password_genere = password
        self.save(update_fields=["user", "login_genere", "password_genere"])
        return username, password

    @staticmethod
    def qr_signe(pk):
        """Contenu du QR signé d'une fiche : « 000123.ABCDEF1234 » (HMAC-SHA256 tronqué)."""
        import hmac, hashlib
        from django.conf import settings
        qr_id = f"{int(pk):06d}"
        sig = hmac.new(settings.SECRET_KEY.encode(), qr_id.encode(), hashlib.sha256).hexdigest()[:10].upper()
        return f"{qr_id}.{sig}"

    def generer_qr(self):
        """QR signé : le PK seul serait un identifiant séquentiel (0001, 0002...)
        trivialement devinable/forgeable — n'importe qui aurait pu écrire un
        chiffre à la main et se faire passer pour un autre employé au
        restaurant. On signe désormais l'identifiant avec la clé secrète du
        serveur (HMAC-SHA256, tronqué) : impossible à forger sans connaître
        cette clé, mais reste court en restant dans l'alphabet alphanumérique
        du QR (chiffres + A-F + point) pour garder des cases larges et un
        scan fiable depuis un écran, comme avant.
        """
        import qrcode.constants
        import hmac, hashlib
        from django.conf import settings

        qr_string = self.qr_signe(self.pk)
        self.qr_code_string = qr_string
        # Génération haute qualité
        qr_obj = qrcode.QRCode(
            version=1,
            error_correction=qrcode.constants.ERROR_CORRECT_H,
            box_size=20,
            border=6,
        )
        qr_obj.add_data(qr_string, optimize=0)
        qr_obj.make(fit=True)
        img = qr_obj.make_image(fill_color="#000000", back_color="#ffffff")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        self.qr_code_data = base64.b64encode(buf.getvalue()).decode()
        self.save(update_fields=["qr_code_data", "qr_code_string"])
    def save(self, *args, **kwargs):
        # Forcer les majuscules pour tous les champs texte
        if self.nom: self.nom = self.nom.strip().upper()
        if self.prenom: self.prenom = self.prenom.strip().upper()
        if self.societe: self.societe = self.societe.strip().upper()
        if self.numero: self.numero = self.numero.strip()
        super().save(*args, **kwargs)
        if not self.qr_code_data and self.pk:
            self.generer_qr()


class Batiment(models.Model):
    STATUT_CHOICES = [
        ("Libre", "Libre"),
        ("Occupé", "Occupé"),
        ("Réservé", "Réservé"),
        ("Maintenance", "Maintenance"),
    ]
    residence = models.CharField(max_length=20, unique=True)
    bloc = models.CharField(max_length=30)
    statut = models.CharField(max_length=20, choices=STATUT_CHOICES, default="Libre", db_index=True)
    personnel = models.ForeignKey(Personnel, on_delete=models.SET_NULL, null=True, blank=True, related_name="batiments")
    occupant = models.CharField(max_length=100, blank=True, null=True)
    societe = models.CharField(max_length=100, blank=True, null=True)
    date_arrivee = models.DateField(blank=True, null=True)
    date_depart = models.DateField(blank=True, null=True)
    latitude = models.FloatField(blank=True, null=True)
    longitude = models.FloatField(blank=True, null=True)
    geojson_geometry = models.JSONField(blank=True, null=True)
    # Niveau pour les residences a etages : 0 = rez-de-chaussee, 1 = 1er etage...
    # Les etages d'un meme batiment partagent la meme emprise sur la carte ;
    # la carte SIG filtre par etage pour les afficher separement.
    etage = models.IntegerField(default=0)
    # Chambres partagées (doubles) : voir residences/chambres_partagees.py.
    groupe_chambre = models.CharField(max_length=20, blank=True, default="", db_index=True,
        help_text="Chambre partagée : les places (ex. B104-A, B104-B) portent le même groupe (« B104 »).")
    residents_principaux_max = models.PositiveSmallIntegerField(default=1,
        help_text="Nombre maximal de résidents principaux actifs pour la chambre / le groupe (1 = chambre ordinaire).")
    history = HistoricalRecords()

    class Meta:
        ordering = ["residence"]
        verbose_name = "Batiment"

    def __str__(self):
        return f"{self.residence} ({self.statut})"


class PointInteret(models.Model):
    """
    Points d'intérêt sur la carte (hors résidences) : restaurant, salle de
    sport, rampe/héliport, sécurité, infirmerie, parking, etc. Placés
    manuellement par un admin (clic sur la carte) car les coordonnées GPS
    réelles du camp ne sont connues que sur place — impossible à deviner
    depuis le code.
    """
    CATEGORIES = [
        ("restaurant",       "🍽️ Restaurant"),
        ("bar",              "🍺 Bar & Boutique"),
        ("sport",            "🏋️ Salle de sport"),
        ("terrain_sport",    "🏟️ Terrain de sport"),
        ("rampe",            "🚁 Rampe / Héliport"),
        ("securite",         "🛡️ Sécurité"),
        ("guerite",          "💂 Guérite"),
        ("infirmerie",       "⚕️ Infirmerie"),
        ("parking",          "🅿️ Parking"),
        ("bureau",           "🏢 Bureau / Administration"),
        ("communautaire",    "🏢 Bureau communautaire"),
        ("accueil",          "🛎️ Bureau d'accueil"),
        ("reunion",          "🗣️ Salle de réunion"),
        ("serveur",          "🖥️ Salle serveur"),
        ("ats",              "🏢 Bureau ATS"),
        ("toilette",         "🚽 Toilette"),
        ("toilette_commune", "🚻 Toilette commune"),
        ("loisirs",          "🎮 Loisirs"),
        ("autre",            "📍 Autre"),
    ]
    nom          = models.CharField(max_length=100)
    categorie    = models.CharField(max_length=20, choices=CATEGORIES, default="autre")
    latitude     = models.FloatField()
    longitude    = models.FloatField()
    description  = models.TextField(blank=True, default="")
    actif        = models.BooleanField(default=True)
    # Empreinte reelle (Polygon GeoJSON, lon/lat) quand l'element vient
    # d'un tracé SIG (import_sig) plutôt que d'un simple clic admin —
    # meme principe que Batiment.geojson_geometry (centroide + geometrie).
    geojson_geometry = models.JSONField(blank=True, null=True)
    # Cle stable "SIG_V2/<couche>/.../<nom>" posee par import_sig pour
    # rendre le reimport idempotent (jamais de doublon) - null pour les
    # points crees manuellement (aucune contrainte pour ceux-la).
    source_ref   = models.CharField(max_length=150, blank=True, null=True, unique=True)
    cree_par     = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    date_creation= models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["categorie", "nom"]
        verbose_name = "Point d'intérêt"

    def __str__(self):
        return f"{self.get_categorie_display()} — {self.nom}"


class CheminCirculation(models.Model):
    """
    Réseau de circulation piéton réel du camp : rampes, galeries couvertes,
    dallettes fixées au sol, escaliers, chemins praticables. Les points sont
    tracés à la main sur la carte par un admin (aucune coordonnée réelle
    n'est connue depuis le code). Sert de base au calcul d'itinéraire à pied
    (le trajet suit ces tronçons plutôt qu'une ligne droite qui ignorerait
    le terrain réel).
    """
    TYPES = [
        ("rampe",      "🛤️ Rampe"),
        ("galerie",    "🏛️ Galerie couverte"),
        ("dallette",   "🧱 Dallettes / passerelle au sol"),
        ("escalier",   "🪜 Escalier"),
        ("chemin",     "🚶 Chemin praticable"),
        ("passerelle", "🌉 Passerelle"),
        ("voirie",     "🛣️ Voirie"),
        ("talus",      "⛰️ Talus en pierre"),
        ("cloture",    "🚧 Clôture"),
        ("autre",      "➰ Autre"),
    ]
    nom          = models.CharField(max_length=100, blank=True, default="")
    type_chemin  = models.CharField(max_length=20, choices=TYPES, default="chemin")
    points       = models.JSONField()  # liste de [lat, lng], au moins 2 points
    actif        = models.BooleanField(default=True)
    # Cle stable posee par import_sig (voir PointInteret.source_ref) -
    # rend le reimport de SIG_V2.kml idempotent.
    source_ref   = models.CharField(max_length=150, blank=True, null=True, unique=True)
    cree_par     = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    date_creation= models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["type_chemin", "nom"]
        verbose_name = "Chemin de circulation"

    def __str__(self):
        return f"{self.get_type_chemin_display()} — {self.nom or self.id}"


class EquipementEPI(models.Model):
    """
    Suivi des équipements de protection individuelle remis à chaque
    employé — casque, chaussures de sécurité, gilet, gants, etc. Alerte
    avant péremption pour anticiper le renouvellement (conformité QHSE).
    """
    TYPES = [
        ("casque",       "⛑️ Casque"),
        ("chaussures",   "🥾 Chaussures de sécurité"),
        ("gilet",        "🦺 Gilet haute visibilité"),
        ("gants",        "🧤 Gants"),
        ("lunettes",     "🥽 Lunettes de protection"),
        ("auditive",     "🎧 Protection auditive"),
        ("harnais",      "🪢 Harnais"),
        ("masque",       "😷 Masque"),
        ("autre",        "📦 Autre"),
    ]
    ETATS = [
        ("bon",    "Bon état"),
        ("use",    "Usé"),
        ("a_remplacer", "À remplacer"),
    ]
    personnel        = models.ForeignKey(Personnel, on_delete=models.CASCADE, related_name="equipements_epi")
    type_epi         = models.CharField(max_length=20, choices=TYPES)
    date_remise      = models.DateField()
    date_expiration  = models.DateField(null=True, blank=True)
    etat             = models.CharField(max_length=15, choices=ETATS, default="bon")
    notes            = models.TextField(blank=True, default="")
    cree_par         = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    date_creation    = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["date_expiration"]
        verbose_name = "Équipement EPI"

    def __str__(self):
        return f"{self.personnel} — {self.get_type_epi_display()}"

    @property
    def statut_peremption(self):
        """'expire' | 'bientot' (<30j) | 'ok' | None (pas de date d'expiration)"""
        if not self.date_expiration:
            return None
        from django.utils import timezone
        delta = (self.date_expiration - timezone.now().date()).days
        if delta < 0: return "expire"
        if delta <= 30: return "bientot"
        return "ok"


class OccupationHistory(models.Model):
    batiment = models.ForeignKey(Batiment, on_delete=models.CASCADE, related_name="historique")
    personnel = models.ForeignKey(Personnel, on_delete=models.SET_NULL, null=True, blank=True, related_name="historique_residence")
    occupant_nom = models.CharField(max_length=200)
    societe = models.CharField(max_length=100, blank=True)
    date_arrivee = models.DateField()
    date_depart = models.DateField(blank=True, null=True)
    motif_depart = models.CharField(max_length=200, blank=True)
    enregistre_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date_arrivee"]


class ResidentPrincipal(models.Model):
    """
    Distinction OBLIGATOIRE entre resident principal (droit prioritaire
    persistant sur une chambre) et occupant actuel (Batiment.personnel,
    qui reste l'occupation physique effective a un instant donne -
    inchange, reutilise tel quel). Un resident principal absent du camp
    (voyage en cours via le Centre de Mobilite) garde son droit sur sa
    chambre meme si quelqu'un d'autre l'occupe temporairement entre-temps.

    Le meme motif date_debut/date_fin (actif = date_fin NULL) que
    OccupationHistory est repris ici volontairement, pour la coherence et
    pour permettre l'historique complet sans jamais supprimer une ligne
    (une chambre peut avoir plusieurs residents principaux successifs
    dans le temps, jamais plus d'un actif simultanement).
    """
    personnel   = models.ForeignKey(Personnel, on_delete=models.CASCADE, related_name="residences_principales")
    batiment    = models.ForeignKey(Batiment, on_delete=models.PROTECT, related_name="residents_principaux")
    date_debut  = models.DateField()
    date_fin    = models.DateField(null=True, blank=True,
                   help_text="NULL = toujours actif. Renseigne uniquement quand ce mandat de residence principale se termine (changement de chambre, fin de residence).")
    motif_fin   = models.CharField(max_length=200, blank=True, default="")
    affecte_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="residences_principales_affectees")
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_debut"]

    def __str__(self):
        return f"{self.personnel} — résident principal {self.batiment.residence if self.batiment_id else '?'}"




class Demande(models.Model):
    TYPE_CHOICES = [
        ("reservation_residence", "Réservation de résidence"),
        ("voyage", "Planification de voyage"),
        ("maintenance", "Signalement maintenance"),
    ]
    STATUT_CHOICES = [
        ("en_attente", "En attente de validation"),
        ("validee", "Validée par l'admin"),
        ("rejetee", "Rejetée par l'admin"),
        ("proposition", "Proposition admin — En attente réponse"),
        ("acceptee", "Proposition acceptée"),
        ("annulee", "Annulée par le demandeur"),
    ]
    # Une proposition acceptée par la personne attend encore la validation de l'admin (avant le 24/12/2026 : impossible, impasse)
    A_VALIDER = ("en_attente", "acceptee")
    A_DECIDER = ("en_attente", "proposition", "acceptee")

    type_demande = models.CharField(max_length=30, choices=TYPE_CHOICES)
    statut = models.CharField(max_length=20, choices=STATUT_CHOICES, default="en_attente")
    demandeur = models.ForeignKey(User, on_delete=models.CASCADE, related_name="demandes_soumises")
    traite_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="demandes_traitees")

    # Payload JSON: contient les détails de la demande
    donnees = models.JSONField(default=dict)

    # Résidence demandée
    residence_souhaitee = models.CharField(max_length=20, blank=True)
    residence_attribuee = models.CharField(max_length=20, blank=True)

    # Message & commentaires
    message_demandeur = models.TextField(blank=True)
    commentaire_admin = models.TextField(blank=True)
    proposition_admin = models.JSONField(default=dict, blank=True)

    # Dates
    date_debut_souhaitee = models.DateField(null=True, blank=True)
    date_fin_souhaitee = models.DateField(null=True, blank=True)

    date_creation = models.DateTimeField(auto_now_add=True)
    date_traitement = models.DateTimeField(null=True, blank=True)
    date_reponse = models.DateTimeField(null=True, blank=True)

    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_creation"]
        verbose_name = "Demande"

    def __str__(self):
        return f"[{self.get_type_demande_display()}] {self.demandeur.get_full_name()} — {self.get_statut_display()}"

    def notifier_admin(self):
        """Notifie tous les admins d'une nouvelle demande"""
        try:
            from evenements.models import SimpleNotification
            from accounts.models import Profile
            # Chercher tous les admins: is_staff OU role=admin
            from accounts.destinataires import comptes_admin
            admin_users = set(comptes_admin())
            nom = self.demandeur.get_full_name() or self.demandeur.username
            for admin in admin_users:
                SimpleNotification.objects.create(
                    user=admin,
                    titre=f"📋 Nouvelle demande: {self.get_type_demande_display()}",
                    message=f"De: {nom} · {self.message_demandeur[:120]}",
                    type_notif="demande", lien=f"/demandes?demande={self.pk}",
                )
        except Exception:
            logger.warning("notifier_admin : échec ignoré (non bloquant)", exc_info=True)

    def notifier_demandeur(self, message):
        """Notifie le demandeur du traitement"""
        try:
            from evenements.models import SimpleNotification
            SimpleNotification.objects.create(
                user=self.demandeur,
                titre=f"📋 Demande: {self.get_statut_display()}",
                message=message,
                type_notif="demande", lien=f"/demandes?demande={self.pk}",
            )
        except Exception:
            logger.warning("notifier_demandeur : échec ignoré (non bloquant)", exc_info=True)


class PlainteCategorie(models.Model):
    """
    Categories/sous-categories de Plainte, rendues configurables depuis
    Parametrage (demande : "mettre a jour les parametres : gestion des
    plaintes") - avant ce modele, Plainte.CATEGORIES etait un dict Python
    en dur, duplique cote frontend dans constants/plaintes.js, et modifier
    la liste necessitait un deploiement. Meme principe que ItineraireModele
    (voyages/models.py) : lecture ouverte a tout connecte, ecriture admin
    uniquement (voir PlainteCategorieViewSet).

    Le champ Plainte.categorie n'a PLUS de "choices=" fige en dur (voir
    plus bas) - la validation se fait desormais contre les categories
    actives ici, cote serializer.
    """
    nom = models.CharField(max_length=50, unique=True)
    sous_categories = models.JSONField(default=list, blank=True,
        help_text="Liste de sous-categories (texte libre), ex: ['sol','plafond','autre']")
    actif = models.BooleanField(default=True)
    ordre = models.IntegerField(default=0)

    class Meta:
        ordering = ["ordre", "nom"]
        verbose_name = "Catégorie de plainte"
        verbose_name_plural = "Catégories de plainte"

    def __str__(self):
        return self.nom


class Plainte(models.Model):
    """
    Fonctionnalite DISTINCTE de Maintenance (regle absolue du document,
    section 21/29/38 des regles non negociables) : une plainte est le
    signalement initial d'un occupant heberge, qui peut ENSUITE se relier
    a Maintenance (incident_lie) si un probleme technique est identifie -
    jamais l'inverse, jamais de duplication du systeme Maintenance
    existant (backend/maintenance/models.py::Incident, deja mature :
    statuts, SLA, assignation, commentaires, photos, historique).

    La chambre n'est JAMAIS choisie par l'occupant (regle 36/37) - elle
    est determinee cote backend a partir de son hebergement actif reel
    (Batiment.personnel, deja le champ existant pour l'occupation
    courante - pas duplique ici).
    """
    TYPE_OCCUPANT_CHOICES = [
        ("resident_principal", "Résident principal"),
        ("resident_temporaire", "Résident temporaire"),
        ("visiteur", "Visiteur hébergé"),
        ("autre", "Autre occupant hébergé"),
    ]
    # Seed historique uniquement (migration 00XX_seed_plainte_categories) -
    # la source de verite pour l'admin est desormais PlainteCategorie
    # (ci-dessus), plus ce dict. Conserve pour ne rien casser sur les
    # plaintes deja enregistrees avec l'une de ces valeurs.
    CATEGORIES = {
        "Proprete": ["poubelle","sol","plafond","murs","fenetres","porte","mobilier","douche","wc","lavabo","miroir","autre"],
        "Fournitures": ["couverture","drap","serviette","savon","gel_lave_mains","serpillere","insecticide","desodorisant","autre"],
        "Electricite": ["lumiere","interrupteur","prise","autre"],
        "Equipements": ["ordinateur","climatiseur","refrigerateur","television","autre"],
        "Plomberie": ["douche","wc","lavabo","fuite","canalisation","autre"],
        "Securite": ["serrure","poignee","porte","fenetre","cle","autre"],
        "Etat_chambre": ["peinture","humidite","degradation","autre"],
        "Autre": ["autre"],
    }

    STATUT_CHOICES = [
        ("nouvelle", "Nouvelle"),
        ("a_qualifier", "À qualifier"),
        ("affectee", "Affectée"),
        ("prise_en_charge", "Prise en charge"),
        ("en_cours", "En cours"),
        ("en_attente", "En attente"),
        ("resolue", "Résolue"),
        ("confirmee", "Confirmée par l'occupant"),
        ("cloturee", "Clôturée"),
        ("reouverte", "Réouverte"),
        ("rejetee", "Rejetée"),
    ]
    PRIORITE_CHOICES = [("critique","🔴 Critique"),("haute","🟠 Haute"),("moyenne","🟡 Moyenne"),("basse","🟢 Basse")]
    MOTIF_ATTENTE_CHOICES = [
        ("piece_indisponible", "Pièce indisponible"),
        ("fournisseur_attendu", "Fournisseur attendu"),
        ("resident_absent", "Résident absent"),
        ("acces_impossible", "Accès impossible"),
        ("autre_service", "Autre service nécessaire"),
        ("autre", "Autre"),
    ]

    # Section 25 - recuperes automatiquement a la creation
    occupant = models.ForeignKey(Personnel, on_delete=models.CASCADE, related_name="plaintes")
    utilisateur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="plaintes_deposees")
    batiment = models.ForeignKey(Batiment, on_delete=models.PROTECT, null=True, blank=True, related_name="plaintes")
    chambre_gh = models.CharField(max_length=20, blank=True, default="", db_index=True, help_text="Chambre de la Guest House (alors pas de chambre du camp)")
    type_occupant = models.CharField(max_length=30, choices=TYPE_OCCUPANT_CHOICES)

    # Plus de "choices=" fige en dur : validee cote serializer contre
    # PlainteCategorie.objects.filter(actif=True) (voir PlainteSerializer),
    # pour que l'ajout d'une categorie depuis Parametrage soit immediat,
    # sans migration ni redeploiement.
    categorie = models.CharField(max_length=30)
    sous_categorie = models.CharField(max_length=50, blank=True, default="")
    description = models.TextField()
    commentaire = models.TextField(blank=True, default="")
    photo_base64 = models.TextField(blank=True, default="")

    statut = models.CharField(max_length=20, choices=STATUT_CHOICES, default="nouvelle", db_index=True)
    priorite = models.CharField(max_length=20, choices=PRIORITE_CHOICES, default="moyenne")

    # Qualification (section 27)
    service = models.CharField(max_length=50, blank=True, default="")
    maintenance_necessaire = models.BooleanField(default=False)
    incident_lie = models.ForeignKey("maintenance.Incident", on_delete=models.SET_NULL, null=True, blank=True, related_name="plaintes_liees")

    # Affectation (section 28)
    affecte_a = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="plaintes_affectees")

    # Prise en charge (section 31)
    prise_en_charge_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="plaintes_prises_en_charge")
    date_prise_en_charge = models.DateTimeField(null=True, blank=True)

    # Mise en attente (section 33)
    motif_attente = models.CharField(max_length=30, choices=MOTIF_ATTENTE_CHOICES, blank=True, default="")

    # Resolution (section 34)
    resolu_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="plaintes_resolues")
    action_resolution = models.TextField(blank=True, default="")
    resultat_resolution = models.TextField(blank=True, default="")
    commentaire_resolution = models.TextField(blank=True, default="")
    photo_resolution_base64 = models.TextField(blank=True, default="")
    date_resolution = models.DateTimeField(null=True, blank=True)

    # Confirmation / reouverture (section 35)
    date_confirmation = models.DateTimeField(null=True, blank=True)
    motif_reouverture = models.TextField(blank=True, default="")

    # Rejet
    motif_rejet = models.TextField(blank=True, default="")

    # Cloture
    date_cloture = models.DateTimeField(null=True, blank=True)
    motif_cloture = models.TextField(blank=True, default="", help_text="Fermée par l'administration sans réponse de l'occupant : pourquoi")

    date_creation = models.DateTimeField(auto_now_add=True)
    date_qualification = models.DateTimeField(null=True, blank=True)
    date_affectation = models.DateTimeField(null=True, blank=True)

    # SLA : délai de traitement selon la priorité (voir sla_heures) — échéance calculée depuis le dépôt.
    sla_echeance = models.DateTimeField(null=True, blank=True)

    history = HistoricalRecords()

    SLA_DEFAUT_H = {"critique": 4, "haute": 24, "moyenne": 48, "basse": 72}
    STATUTS_FIN = ("resolue", "confirmee", "cloturee", "rejetee")

    @classmethod
    def sla_heures(cls):
        """Délais (heures) par priorité, surchargeables depuis Paramétrage (sla_plainte_<priorité>_h)."""
        try:
            from accounts.models import Parametre
            return {k: Parametre.get_int(f"sla_plainte_{k}_h", v) for k, v in cls.SLA_DEFAUT_H.items()}
        except Exception:
            return dict(cls.SLA_DEFAUT_H)

    def recalculer_sla(self):
        """Échéance = date de dépôt + délai de la priorité (recalculée si la priorité change à la qualification)."""
        from django.utils import timezone as _tz
        debut = self.date_creation or _tz.now()
        self.sla_echeance = debut + _tz.timedelta(hours=self.sla_heures().get(self.priorite, 48))

    @property
    def sla_depasse(self):
        """Dépassé si l'échéance est passée avant la résolution (ou maintenant si encore ouverte). Rejetée = hors SLA."""
        from django.utils import timezone as _tz
        if not self.sla_echeance or self.statut == "rejetee":
            return False
        ref = (self.date_resolution or _tz.now()) if self.statut in self.STATUTS_FIN else _tz.now()
        return ref > self.sla_echeance

    def save(self, *args, **kwargs):
        if not self.sla_echeance:
            self.recalculer_sla()
        super().save(*args, **kwargs)

    class Meta:
        ordering = ["-date_creation"]
        verbose_name = "Plainte"

    def __str__(self):
        return f"Plainte #{self.id} — {self.occupant} — {self.get_statut_display()}"

    @staticmethod
    def hebergement_actif_de(personnel):
        """
        Determine la chambre ACTUELLEMENT occupee par cette personne -
        seule source de verite acceptee pour associer une plainte a une
        chambre (regle 36/37 : jamais choisie par l'occupant). Reutilise
        Batiment.personnel, deja le champ existant pour l'occupant
        courant (distinct du resident principal) - pas de duplication.
        """
        return Batiment.objects.filter(personnel=personnel, statut="Occupé").first()

    @staticmethod
    def lieu_actuel_de(personnel):
        """(chambre du camp, code Guest House) : là où la personne dort. En séjour à la Guest House, c'est elle qui compte,
        même si sa chambre du camp lui est gardée."""
        from guesthouse.logement import chambre_guesthouse
        code = chambre_guesthouse(personnel)
        return (None, code) if code else (Plainte.hebergement_actif_de(personnel), "")

    @property
    def lieu(self):
        return self.chambre_gh or (self.batiment.residence if self.batiment_id else "")


class InductionRecord(models.Model):
    """Suivi de l'induction QHSE pour chaque membre du personnel."""
    STATUTS = [
        ('en_cours', 'En cours'),
        ('valide',   'Validé — Induit'),
        ('refuse',   'Refusé'),
        ('expire',   'Expiré'),
    ]
    personnel    = models.OneToOneField(Personnel, on_delete=models.CASCADE,
                    related_name='induction')
    statut       = models.CharField(max_length=20, choices=STATUTS, default='en_cours')
    motif_refus  = models.TextField(blank=True, default='')
    # Étapes complétées (JSON)
    etapes_data  = models.JSONField(default=dict, blank=True)
    # Données saisies
    form_data    = models.JSONField(default=dict, blank=True)
    docs_data    = models.JSONField(default=dict, blank=True)
    medical_data = models.JSONField(default=dict, blank=True)
    # Quiz
    quiz_score   = models.PositiveIntegerField(null=True, blank=True)
    quiz_tentatives = models.PositiveIntegerField(default=0)
    # Dates
    date_debut   = models.DateTimeField(auto_now_add=True)
    date_fin     = models.DateTimeField(null=True, blank=True)
    # Badge
    badge_emis   = models.BooleanField(default=False)
    badge_date   = models.DateTimeField(null=True, blank=True)
    badge_expire = models.DateField(null=True, blank=True)

    class Meta:
        verbose_name = 'Induction QHSE'
        ordering = ['-date_debut']

    def __str__(self):
        return f"{self.personnel.nom} {self.personnel.prenom} — {self.statut}"

    def progression_pct(self):
        etapes = ['accueil','documents','formation','quiz','medical','badge']
        done = sum(1 for e in etapes if self.etapes_data.get(e,{}).get('done'))
        return int(done / len(etapes) * 100)


# ═══════════════════════════════════════════════════════════════════
#  CONTENU ÉDITABLE — Induction Camp
#  Remplace le contenu codé en dur côté frontend (CAMP/INFRAS/REGLES/QUIZ
#  dans InductionCamp.jsx) par des données administrables : un admin peut
#  ajouter/modifier/supprimer infrastructures, règles, questions de quiz,
#  et joindre de vraies photos (même pattern base64 que Incident.photo_base64
#  et Evenement.image_base64 — TextField, pas de stockage fichier externe).
# ═══════════════════════════════════════════════════════════════════

class InductionCampConfig(models.Model):
    """Configuration générale du camp affichée à l'écran d'accueil de l'induction.
    Singleton applicatif : on utilise toujours l'enregistrement le plus récent."""
    nom        = models.CharField(max_length=200, default="Camp Résidentiel")
    site       = models.CharField(max_length=200, blank=True, default="")
    capacite   = models.PositiveIntegerField(default=0)
    superficie = models.CharField(max_length=50, blank=True, default="")
    altitude   = models.CharField(max_length=50, blank=True, default="")
    duree_parcours_min = models.PositiveIntegerField(default=15)
    date_maj   = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Configuration Induction Camp"

    def __str__(self):
        return self.nom


class InductionInfra(models.Model):
    """Une infrastructure présentée dans l'étape 2 de l'induction (résidences,
    restauration, médical, etc.). Remplace le tableau INFRAS codé en dur."""
    titre      = models.CharField(max_length=100)
    emoji      = models.CharField(max_length=10, blank=True, default="🏠")
    couleur    = models.CharField(max_length=20, blank=True, default="#3b82f6")
    description = models.TextField(blank=True, default="")
    details    = models.JSONField(default=list, blank=True)  # liste de courtes lignes
    photo_base64 = models.TextField(blank=True, default="")
    photo_mime   = models.CharField(max_length=50, blank=True, default="image/jpeg")
    # Video de presentation de l'infrastructure : soit un fichier uploade
    # (stocke sur disque, PAS en base - une video en base64 dans Postgres
    # ferait exploser la taille des requetes et du dump de sauvegarde),
    # soit un lien externe (YouTube, Vimeo...) si l'admin prefere heberger
    # ailleurs. Les deux sont optionnels et independants.
    video      = models.FileField(upload_to="induction_infras/videos/", blank=True, null=True)
    video_url  = models.URLField(max_length=500, blank=True, default="")
    ordre      = models.PositiveIntegerField(default=0)
    actif      = models.BooleanField(default=True)
    date_maj   = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["ordre", "id"]
        verbose_name = "Infrastructure (Induction)"

    def __str__(self):
        return self.titre


class InductionRegle(models.Model):
    """Une règle de vie du camp présentée dans l'étape 3. Remplace REGLES."""
    NIVEAUX = [
        ("critique",  "Critique"),
        ("important", "Important"),
        ("standard",  "Standard"),
    ]
    titre   = models.CharField(max_length=150)
    emoji   = models.CharField(max_length=10, blank=True, default="📋")
    niveau  = models.CharField(max_length=20, choices=NIVEAUX, default="standard")
    texte   = models.TextField()
    ordre   = models.PositiveIntegerField(default=0)
    actif   = models.BooleanField(default=True)
    date_maj = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["ordre", "id"]
        verbose_name = "Règle (Induction)"

    def __str__(self):
        return self.titre


class InductionQuizQuestion(models.Model):
    """Une question du quiz de validation (étape 4). Remplace QUIZ.
    `options` est une liste de chaînes, `bonne_reponse` est l'index (0-based)."""
    question      = models.TextField()
    options       = models.JSONField(default=list)
    bonne_reponse = models.PositiveSmallIntegerField(default=0)
    explication   = models.TextField(blank=True, default="")
    ordre         = models.PositiveIntegerField(default=0)
    actif         = models.BooleanField(default=True)
    date_maj      = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["ordre", "id"]
        verbose_name = "Question Quiz (Induction)"

    def __str__(self):
        return self.question[:60]


class ControleChambre(models.Model):
    """
    Contrôle de chambre (section 19 + 42) - avant l'arrivee d'un occupant,
    OU en libre-service par l'occupant lui-meme depuis son "Espace
    occupant". Chaque critere de PROPRETE est note 1 a 5 (etoiles) ;
    Fournitures/Equipements/Etat general sont des cases Oui/Non
    (present et en bon etat, ou anomalie a signaler).

    Regle metier ajoutee (demandee explicitement) : toute note de
    proprete strictement inferieure a 2 declenche automatiquement un
    "signal de mecontentement" - une Plainte categorie=proprete est
    creee toute seule, reliee au(x) critere(s) concerne(s), sans que
    l'occupant ait besoin de la creer manuellement en plus.
    """
    PROPRETE_CRITERES = ["poubelle","sol","plafond","murs","fenetres","porte","mobilier","douche","wc","lavabo","miroir"]
    FOURNITURES_CRITERES = ["couverture","drap","serviette","savon","serpillere","insecticide","desodorisant","gel_lave_mains"]
    EQUIPEMENTS_CRITERES = ["ordinateur","lumieres","climatiseur","refrigerateur"]
    ETAT_GENERAL_CRITERES = ["serrure","poignee","porte","fenetres","peinture","humidite","fuite","plomberie"]

    batiment = models.ForeignKey(Batiment, on_delete=models.CASCADE, related_name="controles")
    occupant = models.ForeignKey(Personnel, on_delete=models.SET_NULL, null=True, blank=True, related_name="controles_effectues")
    utilisateur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="controles_effectues")

    # Propreté - notes 1 a 5 (etoiles), stockees en JSON {critere: note}
    notes_proprete = models.JSONField(default=dict, blank=True)
    # Fournitures/Equipements/Etat general - JSON {critere: true/false}
    fournitures = models.JSONField(default=dict, blank=True)
    equipements = models.JSONField(default=dict, blank=True)
    etat_general = models.JSONField(default=dict, blank=True)

    commentaire = models.TextField(blank=True, default="")
    photo_base64 = models.TextField(blank=True, default="")
    plainte_generee = models.ForeignKey(Plainte, on_delete=models.SET_NULL, null=True, blank=True, related_name="controle_origine")

    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_creation"]
        verbose_name = "Contrôle de chambre"

    def note_minimale_proprete(self):
        valeurs = [v for v in self.notes_proprete.values() if isinstance(v, (int, float))]
        return min(valeurs) if valeurs else None

    def __str__(self):
        return f"Contrôle {self.batiment.residence if self.batiment_id else '—'} — {self.date_creation:%d/%m/%Y}"


class InductionCampRecord(models.Model):
    """Fin du parcours immersif « Induction Camp » (bienvenue, règles, quiz, engagement signé).
    Distinct d'InductionRecord (suivi QHSE) : le parcours Camp n'avait AUCUNE persistance
    (l'ancienne route /api/induction-camp/ n'existait pas) -> il recommençait à chaque visite."""
    user = models.OneToOneField('auth.User', on_delete=models.CASCADE, related_name='induction_camp')
    signature_base64 = models.TextField(blank=True, default='')
    appareils = models.JSONField(default=list, blank=True)
    quiz_score = models.PositiveIntegerField(null=True, blank=True)
    date_completion = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'Induction Camp (parcours)'

    def __str__(self):
        return f"Induction Camp — {self.user}"


class InductionCampExemption(models.Model):
    """Personne dispensée de l'induction Camp (ex. direction, intervenant de passage, déjà formé ailleurs).
    Une exemption est motivée, tracée (qui, quand) et révocable ; elle sort la personne des « non commencés »."""
    personnel = models.OneToOneField('Personnel', on_delete=models.CASCADE, related_name='exemption_induction_camp')
    motif = models.CharField(max_length=200)
    accorde_par = models.ForeignKey('auth.User', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'Exemption induction Camp'

    def __str__(self):
        return f"Exemption — {self.personnel} ({self.motif})"
