
from django.db import models
from django.contrib.auth.models import User
from residences.models import Personnel
from simple_history.models import HistoricalRecords
import secrets, hashlib

class QRToken(models.Model):
    REPAS_CHOICES = [
        ("petit_dejeuner","Petit-déjeuner"),
        ("dejeuner","Déjeuner"),
        ("diner","Dîner"),
    ]
    token = models.CharField(max_length=64, unique=True)
    personnel = models.ForeignKey(Personnel, on_delete=models.SET_NULL, null=True, blank=True)
    residence = models.CharField(max_length=20, blank=True)
    resident = models.CharField(max_length=100)
    type_repas = models.CharField(max_length=20, choices=REPAS_CHOICES, default="dejeuner")
    genere_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="qr_generes")
    cree_le = models.DateTimeField(auto_now_add=True)
    expire_le = models.DateTimeField()
    utilise = models.BooleanField(default=False)
    utilise_le = models.DateTimeField(blank=True, null=True)
    device_id = models.CharField(max_length=200, blank=True)

    def __str__(self):
        return f"QR {self.token[:8]} - {self.resident} ({self.type_repas})"


class Restaurant(models.Model):
    """Lieu de restauration du camp (Camp, Process, Atelier...) - parametrable
    depuis l'ecran Restaurants (ajout, renommage, desactivation)."""
    nom   = models.CharField(max_length=100, unique=True)
    ordre = models.PositiveIntegerField(default=0)
    actif = models.BooleanField(default=True)

    class Meta:
        ordering = ["ordre", "id"]

    def __str__(self):
        return self.nom


class SuperviseurRestaurant(models.Model):
    """Superviseur affecte a un restaurant par le Camp Boss : c'est lui qui
    scanne les QR des agents a l'entree de CE restaurant."""
    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="superviseurs")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="restaurants_supervises")
    affecte_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    date_affectation = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("restaurant", "user")

    def __str__(self):
        return f"{self.user} -> {self.restaurant}"


class RepasLog(models.Model):
    qr_token = models.OneToOneField(QRToken, on_delete=models.CASCADE, related_name="repas")
    restaurant = models.ForeignKey(Restaurant, on_delete=models.SET_NULL, null=True, blank=True, related_name="repas")
    personnel = models.ForeignKey(Personnel, on_delete=models.SET_NULL, null=True, blank=True, related_name="repas_pris")
    valide_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    date_validation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_validation"]

    def __str__(self):
        return f"{self.qr_token.resident} - {self.qr_token.type_repas} - {self.date_validation}"


class AuditLog(models.Model):
    utilisateur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    action = models.CharField(max_length=100)
    module = models.CharField(max_length=50)
    detail = models.TextField(blank=True)
    ip = models.GenericIPAddressField(blank=True, null=True)
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-timestamp"]


# ── Bar & Boutique ──────────────────────────────────────────────────
class ArticleBoutique(models.Model):
    nom        = models.CharField(max_length=150)
    categorie  = models.CharField(max_length=50, default='autre')
    prix       = models.DecimalField(max_digits=10, decimal_places=0, default=0)
    stock      = models.IntegerField(default=0)
    unite      = models.CharField(max_length=30, default='pièce')
    actif      = models.BooleanField(default=True)
    image_url  = models.TextField(blank=True, default='')   # URL externe OU data:image/... base64
    cree_le    = models.DateTimeField(auto_now_add=True)

    def __str__(self): return f"{self.nom} ({self.prix} FCFA)"

class ConsommationBoutique(models.Model):
    from residences.models import Personnel
    MODE_PAIEMENT = [
        ('especes','Espèces'),
        ('bon','Bon de caisse'),
        ('credit','Crédit'),
        ('om','Orange Money'),
        ('wave','Wave'),
        ('mtn','MTN Money'),
        ('moov','Moov Money'),
    ]
    personnel    = models.ForeignKey('residences.Personnel', on_delete=models.SET_NULL, null=True, blank=True)
    article      = models.ForeignKey(ArticleBoutique, on_delete=models.CASCADE)
    quantite     = models.IntegerField(default=1)
    montant      = models.DecimalField(max_digits=10, decimal_places=0, default=0)
    mode_paiement= models.CharField(max_length=20, choices=MODE_PAIEMENT, default='especes')
    notes        = models.TextField(blank=True)
    valide_par   = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    date_conso   = models.DateTimeField(auto_now_add=True, db_index=True)
    # Nom de l'acheteur au moment de la vente (reste lisible si la fiche personnel est supprimée)
    agent_nom_cache = models.CharField(max_length=200, blank=True, default='')

    def save(self, *args, **kwargs):
        self.montant = self.article.prix * self.quantite
        super().save(*args, **kwargs)

    def __str__(self): return f"{self.article.nom} x{self.quantite}"


class MouvementStock(models.Model):
    """Suivi du stock du bar / Warehouse (16/12/2026, Edgar : « le bar devient le warehouse, on doit pouvoir
    faire les suivis ») : UNE ligne par mouvement — vente, entrée (réception), sortie (perte, casse,
    consommation interne), correction d'inventaire — avec le stock avant / après, qui et pourquoi.
    Avant, seule une ligne de texte dans AuditLog gardait les ajustements, et les ventes rien du tout."""
    TYPES = [("vente", "Vente"), ("entree", "Entrée"), ("sortie", "Sortie"), ("correction", "Correction d'inventaire")]
    article = models.ForeignKey(ArticleBoutique, on_delete=models.CASCADE, related_name="mouvements")
    type_mouvement = models.CharField(max_length=20, choices=TYPES, db_index=True)
    quantite = models.IntegerField(help_text="Variation du stock : positive (entrée) ou négative (vente, sortie)")
    stock_avant = models.IntegerField(null=True, blank=True)
    stock_apres = models.IntegerField(null=True, blank=True)
    motif = models.CharField(max_length=255, blank=True, default="")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    par_nom = models.CharField(max_length=150, blank=True, default="")
    vente = models.ForeignKey(ConsommationBoutique, on_delete=models.SET_NULL, null=True, blank=True)
    date = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-date", "-id"]

    def __str__(self):
        return f"{self.get_type_mouvement_display()} {self.article_id} {self.quantite:+d}"


class BonCaisse(models.Model):
    """Ticket de caisse annuel — 100 000 FCFA par résident"""
    personnel      = models.ForeignKey('residences.Personnel', on_delete=models.CASCADE, related_name='bons_caisse')
    annee          = models.IntegerField(default=2026)
    credit_initial = models.DecimalField(max_digits=10, decimal_places=0, default=100000)
    credit_restant = models.DecimalField(max_digits=10, decimal_places=0, default=100000)
    cree_le        = models.DateTimeField(auto_now_add=True)
    mis_a_jour     = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ('personnel', 'annee')
        ordering = ['-annee']

    def __str__(self):
        return f"{self.personnel} — {self.annee} — {self.credit_restant} FCFA restants"

    @property
    def credit_utilise(self):
        return self.credit_initial - self.credit_restant

    @property
    def pourcentage_utilise(self):
        if self.credit_initial == 0: return 0
        return int((self.credit_utilise / self.credit_initial) * 100)

    @classmethod
    def get_or_create_for_year(cls, personnel, annee=None):
        """Obtenir ou créer le bon de l'année courante"""
        from django.utils import timezone
        if annee is None:
            annee = timezone.now().year
        bon, created = cls.objects.get_or_create(
            personnel=personnel, annee=annee,
            defaults={'credit_initial': 100000, 'credit_restant': 100000}
        )
        return bon, created

    def deduire(self, montant):
        """Déduire un montant du crédit restant"""
        self.credit_restant = max(0, self.credit_restant - montant)
        self.save(update_fields=['credit_restant', 'mis_a_jour'])
        return self.credit_restant


class RemboursementBon(models.Model):
    """
    Restitution du solde restant d'un bon de caisse à l'agent, par mobile
    money — typiquement en fin d'année ou au départ définitif de l'employé,
    quand il reste un crédit non consommé sur son bon.
    """
    MODE_PAIEMENT = [
        ('om',   'Orange Money'),
        ('wave', 'Wave'),
        ('mtn',  'MTN Money'),
        ('moov', 'Moov Money'),
    ]
    bon              = models.ForeignKey(BonCaisse, on_delete=models.CASCADE, related_name='remboursements')
    montant          = models.DecimalField(max_digits=10, decimal_places=0)
    mode_paiement    = models.CharField(max_length=10, choices=MODE_PAIEMENT)
    numero_telephone = models.CharField(max_length=20, blank=True, default='')
    effectue_par     = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    notes            = models.TextField(blank=True, default='')
    date_creation    = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-date_creation']
        verbose_name = "Remboursement de bon"

    def __str__(self):
        return f"{self.bon.personnel} — {self.montant} FCFA via {self.get_mode_paiement_display()}"


class MenuJour(models.Model):
    """Menu du jour/semaine pour la restauration."""
    TYPES = [
        ('entree',   'Entrée'),
        ('plat',     'Plat principal'),
        ('dessert',  'Dessert'),
        ('boisson',  'Boisson'),
        ('special',  'Plat spécial'),
    ]
    nom         = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    type_plat   = models.CharField(max_length=20, choices=TYPES, default='plat')
    date_service = models.DateField()
    repas        = models.CharField(max_length=20, choices=[
        ('matin','Petit déjeuner'), ('midi','Déjeuner'), ('soir','Dîner')
    ], default='midi')
    disponible  = models.BooleanField(default=True)
    image_url   = models.URLField(blank=True)
    photo_base64 = models.TextField(blank=True, default='',
        help_text="Photo du plat en base64 — même mécanisme que les autres photos de "
                   "l'application (Maintenance, Voyages), plus simple ici qu'exiger une "
                   "URL d'image déjà hébergée ailleurs (image_url, gardé pour compatibilité).")
    created_at  = models.DateTimeField(auto_now_add=True)
    updated_at  = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['date_service', 'repas', 'type_plat']
        verbose_name = 'Menu du jour'

    def __str__(self):
        return f"{self.date_service} — {self.get_repas_display()} — {self.nom}"


class AvisRestauration(models.Model):
    """
    Avis du personnel sur les repas — démarche d'amélioration continue.
    Anonyme optionnel : le personnel peut donner son avis sans se
    connecter à un compte lié (le scan repas n'implique pas de session
    utilisateur pour l'agent lui-même, seulement pour le staff qui scanne).
    """
    REPAS_CHOICES = [
        ('matin','Petit déjeuner'), ('midi','Déjeuner'), ('soir','Dîner'),
    ]
    personnel    = models.ForeignKey('residences.Personnel', on_delete=models.SET_NULL, null=True, blank=True)
    repas        = models.CharField(max_length=20, choices=REPAS_CHOICES, default='midi')
    note         = models.PositiveSmallIntegerField(default=5)  # 1 à 5 — conservé pour compat, question "globale" par défaut
    commentaire  = models.TextField(blank=True, default='')
    date_avis    = models.DateField(auto_now_add=True)
    date_creation= models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-date_creation']
        verbose_name = "Avis restauration"

    def __str__(self):
        return f"{self.date_avis} — {self.get_repas_display()} — {self.note}/5"


class QuestionAvis(models.Model):
    """
    Question personnalisable posée dans le sondage repas — configurable
    depuis Paramétrage. Sans question active configurée, le formulaire
    retombe sur une note globale 1-5 étoiles simple.
    """
    TYPES = [
        ("etoiles",  "⭐ Note en étoiles (1-5)"),
        ("texte",    "💬 Texte libre"),
        ("oui_non",  "✅ Oui / Non"),
        ("choix",    "🔘 Choix parmi une liste"),
    ]
    label        = models.CharField(max_length=200)
    type_question= models.CharField(max_length=20, choices=TYPES, default="etoiles")
    options      = models.JSONField(blank=True, default=list)  # utilisé seulement si type_question='choix'
    ordre        = models.PositiveIntegerField(default=0)
    actif        = models.BooleanField(default=True)
    obligatoire  = models.BooleanField(default=False)
    date_creation= models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["ordre", "id"]
        verbose_name = "Question d'avis"

    def __str__(self):
        return self.label


class ReponseAvis(models.Model):
    """Réponse à une QuestionAvis, rattachée à un AvisRestauration."""
    avis          = models.ForeignKey(AvisRestauration, on_delete=models.CASCADE, related_name="reponses")
    question      = models.ForeignKey(QuestionAvis, on_delete=models.CASCADE, related_name="reponses")
    valeur_etoiles= models.PositiveSmallIntegerField(null=True, blank=True)
    valeur_texte  = models.TextField(blank=True, default="")
    valeur_choix  = models.CharField(max_length=200, blank=True, default="")
    valeur_oui_non= models.BooleanField(null=True, blank=True)

    class Meta:
        verbose_name = "Réponse d'avis"
