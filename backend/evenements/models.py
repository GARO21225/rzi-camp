
from django.db import models
from django.db.models import Q
from django.contrib.auth.models import User
from residences.models import Personnel, Batiment
from simple_history.models import HistoricalRecords

class GroupeDiffusion(models.Model):
    """
    Groupe de diffusion reutilisable pour cibler les notifications
    d'evenements - configure une fois dans Parametrage, choisi ensuite a
    la creation de chaque evenement (au lieu de refaire le choix "qui
    reçoit ca" a chaque fois, code en dur).
    """
    nom = models.CharField(max_length=100)
    description = models.CharField(max_length=255, blank=True, default="")
    # Filtres combinables (ET logique) - vide = pas de restriction sur ce critere.
    uniquement_residents_actifs = models.BooleanField(default=False,
        help_text="Seulement le personnel actuellement loge dans une chambre occupee")
    filtre_societe = models.CharField(max_length=100, blank=True, default="",
        help_text="Ex: ROXGOLD - vide = toutes societes")
    filtre_type_personnel = models.CharField(max_length=30, blank=True, default="",
        help_text="Ex: roxgold, sous_traitant, visiteur - vide = tous types")
    est_defaut = models.BooleanField(default=False,
        help_text="Pre-selectionne a la creation d'un nouvel evenement")
    # Catégories (codes séparés par des virgules, voir evenements/categories.py) : vide = pas de
    # restriction ; sinon seul le personnel de ces profils est ciblé, et « admin » ajoute tous les
    # comptes administrateurs (même sans fiche Personnel).
    categories = models.CharField(max_length=500, blank=True, default="",
        help_text="Ex: admin,securite,hse - vide = toutes catégories")
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["nom"]

    def __str__(self):
        return self.nom

    def personnel_cible(self):
        qs = Personnel.objects.filter(actif=True)
        if self.uniquement_residents_actifs:
            qs = qs.filter(batiments__statut="Occupé").distinct()
        if self.filtre_societe:
            qs = qs.filter(societe__iexact=self.filtre_societe)
        if self.filtre_type_personnel:
            qs = qs.filter(type_personnel=self.filtre_type_personnel)
        from .categories import lire_codes
        codes = lire_codes(self.categories)
        if codes:
            qs = qs.filter(Q(profil__in=codes) | Q(user__profile__role__in=codes)).distinct()
        return qs

    def comptes_supplementaires(self):
        """Comptes ciblés sans passer par une fiche Personnel (ex. administrateurs)."""
        from .categories import lire_codes, comptes_des_categories
        codes = lire_codes(self.categories)
        return comptes_des_categories(["admin"]) if "admin" in codes else User.objects.none()


class _TailleOctets(models.Func):
    """Taille d'un texte SANS le lire (PostgreSQL garde la taille à part)."""
    function = "octet_length"
    output_field = models.IntegerField()

    def as_sqlite(self, compiler, connection, **extra):
        return super().as_sql(compiler, connection, function="length", **extra)


class EvenementQuerySet(models.QuerySet):
    def sans_image(self):
        """À utiliser pour toute LISTE : l'image (jusqu'à 1,8 Mo par événement) reste en base, seule son
        adresse est calculée. Avant le 23/12/2026, chaque ouverture de l'accueil relisait toutes les images."""
        return self.defer("image_base64").annotate(image_octets=_TailleOctets("image_base64"))


class Evenement(models.Model):
    objects = EvenementQuerySet.as_manager()
    TYPE_CHOICES = [
        ("reunion","Réunion"),("securite","Sécurité"),("formation","Formation"),
        ("social","Social / Loisir"),("sport","Sport"),("alerte","Alerte"),
        ("maintenance","Maintenance campus"),("autre","Autre"),
    ]
    STATUT = [("planifie","Planifié"),("en_cours","En cours"),("termine","Terminé"),("annule","Annulé")]

    titre = models.CharField(max_length=200)
    description = models.TextField(blank=True, default="")   # facultative (le formulaire ne l'exige pas)
    type_event = models.CharField(max_length=30, choices=TYPE_CHOICES, default="reunion")
    statut = models.CharField(max_length=20, choices=STATUT, default="planifie")
    date_debut = models.DateTimeField()
    date_fin = models.DateTimeField(blank=True, null=True)
    lieu = models.CharField(max_length=200, blank=True)
    image_base64 = models.TextField(blank=True, default="")
    obligatoire = models.BooleanField(default=False)
    qr_requis = models.BooleanField(default=False,
                 help_text="Genere un QR individuel a usage unique par personne pour l'acces a cet evenement (ex: barbecue) - une fois scanne, le code ne peut plus etre reutilise")
    envoyer_sms = models.BooleanField(default=False,
        help_text="Prévenir aussi par SMS les personnes ciblées (si « SMS pour les événements » est activé dans Paramétrage)")
    # 10/12/2026 (demande d'Edgar) : nombre de boissons par QR / ticket = nombre de scans acceptés.
    boissons_par_qr = models.PositiveSmallIntegerField(default=1,
                 help_text="Nombre de boissons servies par QR personnel / ticket papier = nombre de scans acceptés")
    # Nombre propre à une catégorie de boisson ({"alcool": 2, "sucrerie": 3}) ; absente = boissons_par_qr.
    boissons_categories = models.JSONField(default=dict, blank=True)
    # Délai minimum entre deux scans du MÊME code (10/12/2026, demande d'Edgar : 1 à 2 min) — évite qu'un
    # code soit « flashé » deux fois de suite par erreur ou passé à un voisin dans la file. 0 = aucun délai.
    delai_entre_scans = models.PositiveIntegerField(default=60,
                 help_text="Secondes minimum entre deux scans du même QR / ticket (0 = aucun)")
    propose_boisson = models.BooleanField(default=False,
                 help_text="Proposer un choix alcool/sucrerie a la generation du QR de chaque personne, pour la logistique de l'evenement")
    guesthouse = models.BooleanField(default=False, help_text="Créé depuis l'espace Guest House (sinon : événement du camp)")
    groupe_diffusion = models.ForeignKey(GroupeDiffusion, on_delete=models.SET_NULL, null=True, blank=True,
                 related_name="evenements", help_text="Qui recoit la notification - configure dans Parametrage. Vide = comportement historique (residents actifs uniquement)")
    # Personnes désignées pour scanner les QR / tickets de CET événement (22/12/2026, demande d'Edgar).
    # Rien d'autre : ni rapport, ni liste des personnes, ni réglages. Les admins scannent toujours.
    scanneurs = models.ManyToManyField(User, blank=True, related_name="evenements_a_scanner")
    cree_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="evenements_crees")
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    def boissons_pour(self, categorie=""):
        """Boissons (= scans) d'un QR de cette catégorie : réglage de la catégorie, sinon réglage général."""
        try:
            n = int((self.boissons_categories or {}).get(categorie) or 0)
        except (TypeError, ValueError):
            n = 0
        return max(1, n or self.boissons_par_qr or 1)

    class Meta:
        ordering = ["-date_debut"]
        verbose_name = "Evenement"

    def __str__(self):
        return self.titre

    # ── Image de l'événement (facultative, demande d'Edgar 02/12) ───────────────
    # Stockée en base64 (JPEG déjà réduit par l'appli) ; servie par /api/evenements/<id>/image/?s=<signature>
    # sans connexion (une balise <img> et Firebase ne peuvent pas envoyer de jeton), mais avec une
    # signature HMAC impossible à deviner.
    def _taille_image(self):
        t = getattr(self, "image_octets", None)      # requête « sans_image() » : l'image n'est pas lue
        return len(self.image_base64 or "") if t is None else t

    def signature_image(self):
        from django.utils.crypto import salted_hmac
        return salted_hmac("image-evenement", f"{self.pk}:{self._taille_image()}").hexdigest()[:24]

    def chemin_image(self):
        return f"/api/evenements/{self.pk}/image/?s={self.signature_image()}" if self._taille_image() else None

    def url_image_publique(self):
        import os
        chemin = self.chemin_image()
        return (os.environ.get("URL_PUBLIQUE", "https://app.roxgold-sitelife.com:5173").rstrip("/") + chemin) if chemin else None

    def notifier_residents(self):
        from .push import image_push
        jeton = image_push.set(self.url_image_publique())
        try:
            return self._notifier_residents()
        finally:
            image_push.reset(jeton)

    def _notifier_residents(self):
        """Crée une notification pour le public cible (groupe_diffusion choisi, ou repli historique)"""
        if self.groupe_diffusion:
            residents = self.groupe_diffusion.personnel_cible()
        else:
            # Comportement historique, inchange pour un evenement qui n'a
            # jamais eu de groupe choisi (avant l'ajout de ce systeme).
            residents = Personnel.objects.filter(batiments__statut="Occupé").distinct()
        created = 0
        self.total_cible = 0
        nouveaux_ids = []
        urgent = self.type_event in ("alerte", "securite")
        titre_notif = ("🚨 " if urgent else "📅 ") + self.titre
        deja_prevenus = set()
        for p in residents:
            self.total_cible += 1
            _, ok = Notification.objects.get_or_create(
                evenement=self, personnel=p,
                defaults={"envoye_par": self.cree_par}
            )
            if ok:
                created += 1
                nouveaux_ids.append(p.id)
                # Notification « cloche » + son : sans cela, seul le personnel
                # (fiche liée) voyait la ligne dans la liste, jamais de signal
                # temps réel (le pulse ne suit que SimpleNotification).
                if p.user_id:
                    deja_prevenus.add(p.user_id)
                    SimpleNotification.objects.create(
                        user_id=p.user_id, evenement=self,
                        titre=titre_notif,
                        message=(self.description or "")[:200],
                        type_notif="alerte" if urgent else "info",
                    )
            elif p.user_id:
                deja_prevenus.add(p.user_id)
        # Comptes ciblés en plus des fiches Personnel : catégorie « admin » du groupe choisi, et
        # catégories du paramètre « evenements_copie_categories » (copie de TOUS les événements,
        # choisies dans Paramétrage → Groupes de diffusion). Une seule fois par compte et par
        # événement (le bouton « Notifier » peut être relancé), jamais en double avec un résident.
        from .categories import comptes_des_categories, codes_copie
        extra = set(comptes_des_categories(codes_copie()).values_list("id", flat=True))
        if self.groupe_diffusion:
            extra |= set(self.groupe_diffusion.comptes_supplementaires().values_list("id", flat=True))
        self.copies_categories = 0
        for uid in extra - deja_prevenus:
            if SimpleNotification.objects.filter(user_id=uid, titre=titre_notif, date_envoi__gte=self.date_creation).exists():
                continue
            self.copies_categories += 1
            SimpleNotification.objects.create(
                user_id=uid, evenement=self, titre=titre_notif, message=(self.description or "")[:200],
                type_notif="alerte" if urgent else "info",
            )
        # SMS : seulement aux personnes notifiées POUR LA 1re FOIS (relancer « Notifier » ne renvoie rien).
        from .sms_evenements import planifier_sms
        self.sms_prevus = planifier_sms(self, nouveaux_ids)
        return created


class Notification(models.Model):
    evenement = models.ForeignKey(Evenement, on_delete=models.CASCADE, related_name="notifications")
    personnel = models.ForeignKey(Personnel, on_delete=models.CASCADE, related_name="notifications")
    lu = models.BooleanField(default=False)
    date_lecture = models.DateTimeField(blank=True, null=True)
    envoye_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    date_envoi = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date_envoi"]
        unique_together = [["evenement","personnel"]]

    def __str__(self):
        return f"Notif {self.personnel} — {self.evenement.titre}"


class AlerteCampus(models.Model):
    """Messages d'alerte urgents affichés à tous les connectés"""
    TYPE = [("info","Info"),("warning","Attention"),("danger","Urgent"),("success","OK")]
    message = models.TextField()
    type_alerte = models.CharField(max_length=20, choices=TYPE, default="info")
    active = models.BooleanField(default=True)
    cree_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date_creation"]

    def __str__(self):
        return f"[{self.type_alerte}] {self.message[:50]}"


class SimpleNotification(models.Model):
    """System notification not tied to a specific event"""
    TYPE_CHOICES = [
        ("systeme","Système"),
        ("demande","Demande"),
        ("alerte","Alerte"),
        ("info","Info"),
    ]
    personnel = models.ForeignKey(
        "residences.Personnel", on_delete=models.CASCADE,
        related_name="simple_notifications", null=True, blank=True
    )
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="simple_notifications", null=True, blank=True)
    # Événement à l'origine de la notification (03/12/2026) : supprimer l'événement efface ses
    # notifications « 📅 titre » (elles restaient dans la cloche et l'« Activité récente »).
    evenement = models.ForeignKey("Evenement", on_delete=models.CASCADE, null=True, blank=True,
                                  related_name="notifications_cloche")
    titre = models.CharField(max_length=200)
    message = models.TextField(blank=True)
    type_notif = models.CharField(max_length=20, choices=TYPE_CHOICES, default="systeme")
    # Page ouverte en touchant la notification (cloche ET téléphone). Vide : déduite du titre.
    lien = models.CharField(max_length=200, blank=True, default="")
    # Module concerné, posé à la création (evenements/centre.categorie_de) : filtre du centre de notifications
    categorie = models.CharField(max_length=15, blank=True, default="", editable=False)
    lu = models.BooleanField(default=False)
    date_lecture = models.DateTimeField(blank=True, null=True)
    date_envoi = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date_envoi"]
        indexes = [models.Index(fields=["user", "-date_envoi"], name="notif_compte_date")]

    @property
    def page(self):
        from .signals import page_notification
        if self.evenement_id and not self.lien:      # son titre est libre (« Fête du départ ») : ne rien en déduire
            return "/evenements"
        return self.lien or page_notification(self.titre)

    def save(self, *args, **kwargs):
        if self._state.adding and not self.categorie:
            from .centre import categorie_de
            self.categorie = categorie_de(self.titre, self.page)
        super().save(*args, **kwargs)

    def marquer_lue(self):
        from django.utils import timezone
        self.lu = True
        self.date_lecture = timezone.now()
        self.save(update_fields=["lu","date_lecture"])


class QREvenement(models.Model):
    """
    QR individuel a usage unique donnant acces a un evenement (ex:
    barbecue) - meme principe que QRToken/RepasLog en restauration : un
    token par personne, marque "utilise" des le premier scan, tout scan
    suivant du meme code est refuse ("deja scanne").
    """
    BOISSON_CHOICES = [("alcool","🍺 Alcool"),("sucrerie","🥤 Sucrerie / Sans alcool"),("alcool_sucrerie","🍺🥤 Alcool + Sucrerie")]

    evenement   = models.ForeignKey(Evenement, on_delete=models.CASCADE, related_name="qr_codes")
    # Vide pour un TICKET PAPIER (02/12/2026) : ticket anonyme numéroté, imprimé en planche A4 par
    # l'admin (nombre choisi par catégorie de boisson), scanné comme un QR personnel (usage unique).
    personnel   = models.ForeignKey(Personnel, on_delete=models.CASCADE, related_name="qr_evenements", null=True, blank=True)
    numero      = models.PositiveIntegerField(null=True, blank=True, help_text="Numéro du ticket papier (vide pour un QR personnel)")
    token       = models.CharField(max_length=64, unique=True)
    preference_boisson = models.CharField(max_length=20, choices=BOISSON_CHOICES, blank=True, default="")
    cree_le     = models.DateTimeField(auto_now_add=True)
    # utilise / utilise_le = PREMIER scan ; nb_scans = boissons déjà servies (10/12/2026).
    utilise     = models.BooleanField(default=False)
    utilise_le  = models.DateTimeField(blank=True, null=True)
    nb_scans    = models.PositiveSmallIntegerField(default=0)
    dernier_scan_le = models.DateTimeField(blank=True, null=True)
    # Ticket papier : nombre de boissons IMPRIMÉ sur le ticket, figé à sa création.
    # Vide (QR personnel) = réglage de l'événement (boissons_par_qr), modifiable à tout moment.
    boissons_max = models.PositiveSmallIntegerField(blank=True, null=True)
    valide_par  = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="qr_evenements_valides")

    class Meta:
        ordering = ["-cree_le"]
        unique_together = [["evenement", "personnel"]]  # un seul QR par personne par evenement

    def __str__(self):
        return f"QR {self.evenement.titre} - {self.titulaire}"

    @property
    def boissons_total(self):
        return max(1, self.boissons_max or self.evenement.boissons_pour(self.preference_boisson))

    @property
    def boissons_restantes(self):
        return max(0, self.boissons_total - (self.nb_scans or 0))

    @property
    def est_ticket_papier(self):
        return self.personnel_id is None

    @property
    def titulaire(self):
        """Nom affiché au scan et dans les listes : la personne, ou « Ticket papier n°12 »."""
        if self.personnel_id:
            return f"{self.personnel.nom} {self.personnel.prenom}"
        return f"Ticket papier n°{self.numero or '?'}"



class ScanBoisson(models.Model):
    """Journal des scans d'un QR / ticket d'événement (1 ligne = 1 boisson servie) : statistiques par
    heure et par agent (10/12/2026)."""
    qr = models.ForeignKey(QREvenement, on_delete=models.CASCADE, related_name="scans")
    scanne_le = models.DateTimeField(db_index=True)
    valide_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        ordering = ["scanne_le"]


class TirageTombola(models.Model):
    """Tombola d'un évènement (10/12/2026) : un gagnant tiré au sort parmi les QR / tickets (présents =
    scannés au moins une fois, ou tous). Annulé (gagnant absent) = gardé dans l'historique, le code peut
    regagner ; ne compte plus comme gagnant."""
    SOURCES = [("presents", "Présents (QR / tickets scannés)"), ("tous", "Tous les QR / tickets")]
    evenement = models.ForeignKey(Evenement, on_delete=models.CASCADE, related_name="tirages")
    lot = models.CharField(max_length=150, blank=True)
    source = models.CharField(max_length=10, choices=SOURCES, default="presents")
    qr = models.ForeignKey(QREvenement, on_delete=models.SET_NULL, null=True, blank=True, related_name="tirages")
    gagnant = models.CharField(max_length=200)
    societe = models.CharField(max_length=200, blank=True)
    nb_participants = models.PositiveIntegerField(default=0)
    annule = models.BooleanField(default=False)
    tire_le = models.DateTimeField(auto_now_add=True)
    tire_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        ordering = ["-tire_le"]


class VapidCle(models.Model):
    """Paire de clés VAPID du serveur (Web Push). Générée automatiquement au premier usage, jamais exposée
    par l'API (seule la clé publique est servie). Une seule ligne."""
    publique = models.CharField(max_length=200)
    privee_pem = models.TextField()
    date_creation = models.DateTimeField(auto_now_add=True)


class PushSubscription(models.Model):
    """Abonnement Web Push d'un appareil (PWA installée / navigateur) d'un utilisateur."""
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="push_subscriptions")
    endpoint = models.TextField(unique=True)
    p256dh = models.CharField(max_length=200)
    auth = models.CharField(max_length=100)
    user_agent = models.CharField(max_length=300, blank=True, default="")
    date_creation = models.DateTimeField(auto_now_add=True)


class AppareilPushNatif(models.Model):
    """Jeton FCM d'un appareil de l'app NATIVE (Capacitor Android/iOS, compilée depuis le Play/App Store).
    Distinct de PushSubscription (Web Push, PWA/navigateur) : sur un WebView natif, le Push API web ne
    livre rien quand l'app est fermée (pas de processus navigateur en arrière-plan) — seul un vrai push
    système (FCM côté serveur, relayé à APNs par Firebase côté iOS) réveille le téléphone. Les deux canaux
    sont envoyés ensemble par evenements.push.envoyer() : aucun appel existant à modifier."""
    PLATEFORME = [("android", "Android"), ("ios", "iOS")]
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="appareils_push_natifs")
    token = models.TextField(unique=True)
    plateforme = models.CharField(max_length=10, choices=PLATEFORME)
    date_creation = models.DateTimeField(auto_now_add=True)
    date_maj = models.DateTimeField(auto_now=True)


class AlerteSOS(models.Model):
    """Appel à l'aide déclenché depuis le téléphone (bouton SOS de l'appli / raccourci de l'icône).
    Prévient immédiatement admins, sécurité, médical et HSE (cloche + push + copie WhatsApp « alertes »),
    avec la position GPS si le téléphone l'a fournie. Gardé pour la traçabilité (qui, où, quand, pris en charge par qui)."""
    STATUTS = [("ouvert", "En attente"), ("pris_en_charge", "Pris en charge"), ("clos", "Clos")]
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="alertes_sos")
    nom = models.CharField(max_length=200, blank=True, default="")
    telephone = models.CharField(max_length=40, blank=True, default="")
    chambre = models.CharField(max_length=60, blank=True, default="")
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    precision_m = models.FloatField(null=True, blank=True)
    # Suivi en direct : le téléphone renvoie sa position tant que le SOS n'est pas clos
    date_position = models.DateTimeField(null=True, blank=True)
    trajet = models.JSONField(default=list, blank=True)   # [[lat, lng, iso], …] (200 derniers points)
    message = models.CharField(max_length=300, blank=True, default="")
    statut = models.CharField(max_length=20, choices=STATUTS, default="ouvert")
    pris_en_charge_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="sos_pris_en_charge")
    # Secouriste guidé dans l'appli (« Me guider ») : sa position en direct, montrée à la personne en SOS
    # (« Les secours arrivent · à 120 m »). Dernier secouriste en route seulement.
    secours_nom = models.CharField(max_length=200, blank=True, default="")
    secours_latitude = models.FloatField(null=True, blank=True)
    secours_longitude = models.FloatField(null=True, blank=True)
    secours_date_position = models.DateTimeField(null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    date_prise_en_charge = models.DateTimeField(null=True, blank=True)
    date_cloture = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-date_creation"]
