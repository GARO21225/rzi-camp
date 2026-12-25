"""Guest House — jumeau numérique (15/12/2026).

Deux opérations distinctes, reliées par les mêmes identifiants :
* administration MÉTIER (nom, capacité, équipements, état, occupation) : champs ordinaires ;
* modélisation GÉOMÉTRIQUE (emprise, position sur le niveau, lien avec un objet du modèle 3D) :
  champs ``geometrie`` / ``ref_modele_3d``, modifiés UNIQUEMENT par les actions ``geometrie`` de l'API.

Rien n'est inventé : aucun appartement, aucune pièce, aucune numérotation n'est créée d'office.
L'administrateur saisit la structure réelle transmise par le client.
Maintenance : on réutilise ``maintenance.Incident`` (lien par ``Incident.residence`` = code de
l'appartement ou de la pièce, ``Incident.bloc`` = code du bâtiment) — pas de second circuit.
"""
from django.contrib.auth.models import User
from django.db import models
from simple_history.models import HistoricalRecords

ETATS = [
    ("disponible", "Disponible"),
    ("maintenance", "En maintenance"),
    ("hors_service", "Hors service"),
]


class BatimentGH(models.Model):
    code = models.CharField(max_length=20, unique=True)
    nom = models.CharField(max_length=150)
    description = models.TextField(blank=True, default="")
    nb_niveaux_prevus = models.PositiveSmallIntegerField(default=6)
    # Géoréférencement : origine du repère local du modèle (mètres, X vers l'est une fois tourné de
    # rotation_deg, Y vers le nord) placée en latitude / longitude / altitude.
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    altitude_m = models.FloatField(null=True, blank=True, help_text="Altitude du rez-de-chaussée (m)")
    rotation_deg = models.FloatField(default=0, help_text="Rotation du repère du modèle par rapport au nord (degrés, sens horaire)")
    largeur_m = models.FloatField(null=True, blank=True, help_text="Emprise du bâtiment dans le repère du modèle (axe X)")
    profondeur_m = models.FloatField(null=True, blank=True, help_text="Emprise du bâtiment dans le repère du modèle (axe Y)")
    emprise_geojson = models.JSONField(null=True, blank=True, help_text="Emprise au sol (Polygon GeoJSON, WGS84)")
    crs_modele = models.CharField(max_length=60, blank=True, default="local-m",
                                  help_text="Système de coordonnées du modèle source (ex. local-m, EPSG:32630)")
    modele_3d = models.FileField(upload_to="guesthouse/modeles/", blank=True, null=True)
    modele_3d_format = models.CharField(max_length=10, blank=True, default="")
    actif = models.BooleanField(default=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["code"]
        verbose_name = "Bâtiment Guest House"

    def __str__(self):
        return f"{self.code} — {self.nom}"


class NiveauGH(models.Model):
    batiment = models.ForeignKey(BatimentGH, on_delete=models.CASCADE, related_name="niveaux")
    numero = models.SmallIntegerField(help_text="0 = rez-de-chaussée")
    nom = models.CharField(max_length=80, blank=True, default="")
    altitude_m = models.FloatField(null=True, blank=True, help_text="Hauteur du plancher au-dessus du rez-de-chaussée (m)")
    hauteur_m = models.FloatField(default=3.0)
    history = HistoricalRecords()

    class Meta:
        ordering = ["batiment", "numero"]
        unique_together = [("batiment", "numero")]
        verbose_name = "Niveau Guest House"

    @property
    def altitude_effective(self):
        return self.altitude_m if self.altitude_m is not None else self.numero * (self.hauteur_m or 3.0)

    def __str__(self):
        return self.nom or f"Niveau {self.numero}"


class TypePieceGH(models.Model):
    """Types de pièces configurables par l'administration (pas de liste figée)."""
    code = models.SlugField(max_length=30, unique=True)
    label = models.CharField(max_length=60)
    icone = models.CharField(max_length=8, blank=True, default="")
    couleur = models.CharField(max_length=9, blank=True, default="#94a3b8")
    est_chambre = models.BooleanField(default=False, help_text="Pièce où l'on loge (lits, occupation)")
    ordre = models.PositiveSmallIntegerField(default=0)
    actif = models.BooleanField(default=True)

    class Meta:
        ordering = ["ordre", "label"]

    def __str__(self):
        return self.label


class AppartementGH(models.Model):
    niveau = models.ForeignKey(NiveauGH, on_delete=models.PROTECT, related_name="appartements")
    code = models.CharField(max_length=20, unique=True, help_text="Identifiant unique (sert aussi aux demandes de maintenance)")
    nom = models.CharField(max_length=100, blank=True, default="")
    surface_m2 = models.DecimalField(max_digits=7, decimal_places=1, null=True, blank=True)
    # Pas de champ « capacité » : on ne loge que dans les CHAMBRES (une personne par chambre) —
    # capacité de l'appartement = nombre de chambres actives (propriété ci-dessous).
    description = models.TextField(blank=True, default="")
    equipements = models.JSONField(default=list, blank=True)
    etat = models.CharField(max_length=15, choices=ETATS, default="disponible")
    # Modélisation géométrique (rectangle dans le repère du niveau, en mètres) + lien vers le modèle 3D
    geometrie = models.JSONField(null=True, blank=True)
    ref_modele_3d = models.CharField(max_length=120, blank=True, default="",
                                     help_text="Nom de l'objet dans le modèle 3D (glTF) ou GlobalId IFC")
    actif = models.BooleanField(default=True, db_index=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["niveau__numero", "code"]
        verbose_name = "Appartement Guest House"

    @property
    def capacite(self):
        return self.pieces.filter(actif=True, type_piece__est_chambre=True).count()

    def __str__(self):
        return self.nom or self.code


class PieceGH(models.Model):
    appartement = models.ForeignKey(AppartementGH, on_delete=models.PROTECT, related_name="pieces")
    type_piece = models.ForeignKey(TypePieceGH, on_delete=models.PROTECT, related_name="pieces")
    code = models.CharField(max_length=20, unique=True)
    nom = models.CharField(max_length=100, blank=True, default="")
    surface_m2 = models.DecimalField(max_digits=7, decimal_places=1, null=True, blank=True)
    description = models.TextField(blank=True, default="")
    equipements = models.JSONField(default=list, blank=True)
    etat = models.CharField(max_length=15, choices=ETATS, default="disponible")
    geometrie = models.JSONField(null=True, blank=True)
    ref_modele_3d = models.CharField(max_length=120, blank=True, default="")
    actif = models.BooleanField(default=True, db_index=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["appartement", "code"]
        verbose_name = "Pièce Guest House"

    def __str__(self):
        return self.nom or self.code


class HotelGH(models.Model):
    """Hôtels proposés quand on ne loge pas à la Guest House (Paramétrage → Guest House · Administration). Le séjour garde sa propre
    copie du nom, de l'adresse et du téléphone : supprimer un hôtel de la liste n'efface l'historique de personne."""
    nom = models.CharField(max_length=150, unique=True)
    adresse = models.CharField(max_length=250, blank=True, default="")
    telephone = models.CharField(max_length=40, blank=True, default="")
    # Position sur la carte : itinéraire du chauffeur, et « Rentrer à mon hôtel » dans Sorties
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["nom"]
        verbose_name = "Hôtel"

    def __str__(self):
        return self.nom


class SiteOrigineGH(models.Model):
    """Site d'où vient une personne (étape 6, 23/12/2026) : liste remplie par l'Admin Guest House dans Paramétrage, VIDE au départ,
    aucun site n'est créé d'office. Un site utilisé ne se supprime pas, il se renomme."""
    nom = models.CharField(max_length=120, unique=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["nom"]
        verbose_name = "Site d'origine"

    def __str__(self):
        return self.nom


class SejoursGuestHouse(models.Manager):
    """Séjours DANS la Guest House : tout ce qui compte des chambres (occupation, plan, rapports) ignore donc l'hôtel."""

    def get_queryset(self):
        return super().get_queryset().filter(hotel=False)


class OccupationGH(models.Model):
    """Séjour (réel ou prévu) dans une CHAMBRE d'un appartement (une personne par chambre).
    Créé depuis une demande d'hébergement existante (residences.Demande) ou saisi par l'Admin GH."""
    STATUTS = [
        ("prevue", "Prévue"),
        ("en_cours", "En cours"),
        ("terminee", "Terminée"),
        ("annulee", "Annulée"),
    ]
    appartement = models.ForeignKey(AppartementGH, on_delete=models.PROTECT, null=True, blank=True, related_name="occupations")
    # Pas à la Guest House ? à l'HÔTEL, et on sait lequel (Edgar, 23/12/2026). Même séjour, donc mêmes billets, transferts et
    # parcours ; `objects` n'en voit aucun, `tous` les voit tous (guesthouse/hotels.py)
    hotel = models.BooleanField(default=False, db_index=True)
    hotel_nom = models.CharField(max_length=150, blank=True, default="")
    hotel_adresse = models.CharField(max_length=250, blank=True, default="")
    hotel_tel = models.CharField(max_length=40, blank=True, default="")
    hotel_chambre = models.CharField(max_length=30, blank=True, default="", help_text="Numéro de chambre à l'hôtel, souvent connu à l'arrivée")
    hotel_lat = models.FloatField(null=True, blank=True)
    hotel_lng = models.FloatField(null=True, blank=True)
    piece = models.ForeignKey(PieceGH, on_delete=models.PROTECT, null=True, blank=True, related_name="occupations")
    personnel = models.ForeignKey("residences.Personnel", on_delete=models.SET_NULL, null=True, blank=True,
                                  related_name="occupations_guesthouse")
    occupant_nom = models.CharField(max_length=200, blank=True, default="")
    demande = models.ForeignKey("residences.Demande", on_delete=models.SET_NULL, null=True, blank=True,
                                related_name="occupations_guesthouse")
    # Les 3 types de résidents de la Guest House (réunion Roxgold Site Life, 17/12/2026). Simple classement saisi
    # par l'Admin GH, sans durée. « Permanent » donne un droit sur la chambre (ResidentPermanentGH, 24/12/2026). Vide = non précisé.
    TYPES_RESIDENT = [
        ("transitoire", "Résident transitoire"),
        ("semi_resident", "Semi-résident"),
        ("permanent", "Résident permanent"),
    ]
    RESIDENTS = ("permanent", "semi_resident")      # logés ici, vont souvent au camp ; partir libère leur chambre comme pour tous
    type_resident = models.CharField(max_length=15, choices=TYPES_RESIDENT, blank=True, default="", db_index=True)
    date_arrivee = models.DateField()
    date_depart = models.DateField(null=True, blank=True)
    # La Guest House est un lieu de transit (Edgar, 23/12/2026) : où va-t-on ensuite, et à quelle heure part-on
    VERS = [("aeroport", "Aéroport"), ("camp", "Camp"), ("autre", "Autre")]
    vers = models.CharField(max_length=10, choices=VERS, blank=True, default="")
    heure_depart = models.TimeField(null=True, blank=True)
    destination = models.CharField(max_length=150, blank=True, default="", help_text="Où est partie la personne (guesthouse/departs.py)")
    # D'où elle arrive et à quelle heure on l'attend (boucle pays → aéroport → Guest House → camp → …, Edgar, 23/12/2026)
    provenance = models.CharField(max_length=10, choices=VERS, blank=True, default="")
    heure_arrivee = models.TimeField(null=True, blank=True)
    # Billets (Edgar, 23/12/2026) : ils pilotent le suivi. Vides = ceux de la demande de voyage, s'il y en a (transferts.billet)
    vol_arrivee_numero = models.CharField(max_length=30, blank=True, default="")
    vol_arrivee_date = models.DateField(null=True, blank=True, help_text="Date du billet (embarquement), parfois la veille de l'arrivée")
    vol_depart_numero = models.CharField(max_length=30, blank=True, default="")
    vol_depart_date = models.DateField(null=True, blank=True)
    vol_depart_heure = models.TimeField(null=True, blank=True)
    statut = models.CharField(max_length=10, choices=STATUTS, default="prevue", db_index=True)
    # Ce que la demande souhaitait à la dernière décision : un changement depuis = écart à traiter (guesthouse/suivi.py)
    demande_vue = models.JSONField(null=True, blank=True, editable=False)
    preparee = models.BooleanField(default=False, help_text="Logement préparé pour l'arrivée")
    preparee_le = models.DateTimeField(null=True, blank=True)
    preparee_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    notes = models.TextField(blank=True, default="")
    enregistre_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    date_creation = models.DateTimeField(auto_now_add=True)
    objects = SejoursGuestHouse()
    tous = models.Manager()
    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_arrivee"]
        verbose_name = "Occupation Guest House"
        constraints = [models.CheckConstraint(condition=models.Q(hotel=True) | models.Q(appartement__isnull=False), name="hotel_ou_appartement")]

    @property
    def lieu(self):
        """« chambre A1-2 », « hôtel Ivoire » : où l'on dort, en clair."""
        if self.hotel:
            return self.hotel_nom if self.hotel_nom.lower().startswith(("hôtel", "hotel")) else f"hôtel {self.hotel_nom}".strip()
        return f"chambre {self.piece.code}" if self.piece_id else "sans chambre"

    def __str__(self):
        return f"{self.occupant_nom} — {self.lieu} ({self.date_arrivee})"


class ResidentPermanentGH(models.Model):
    """Droit d'un résident permanent sur SA chambre de la Guest House : l'équivalent de residences.ResidentPrincipal (24/12/2026).
    Distinct de qui y dort (OccupationGH) : absent, il garde son droit même si la chambre est prêtée. date_fin vide = en cours.
    Règles et seul endroit qui écrit : guesthouse/residents_permanents.py."""
    personnel = models.ForeignKey("residences.Personnel", on_delete=models.CASCADE, related_name="chambres_permanentes_gh")
    piece = models.ForeignKey(PieceGH, on_delete=models.PROTECT, related_name="residents_permanents")
    date_debut = models.DateField()
    date_fin = models.DateField(null=True, blank=True)
    motif_fin = models.CharField(max_length=200, blank=True, default="")
    affecte_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_debut", "-id"]
        verbose_name = "Résident permanent Guest House"
        constraints = [models.UniqueConstraint(fields=["piece"], condition=models.Q(date_fin=None), name="gh_un_permanent_par_chambre"),
                       models.UniqueConstraint(fields=["personnel"], condition=models.Q(date_fin=None), name="gh_une_chambre_par_permanent")]

    def __str__(self):
        return f"{self.personnel} — {self.piece.code}"


class TransfertGH(models.Model):
    """Trajet aéroport ↔ Guest House d'un séjour (guesthouse/transferts.py). La date et l'heure sont celles du SÉJOUR ;
    « prevu_le » / « prevu_a » = ce qui a été annoncé au chauffeur, pour le prévenir si cela change."""
    SENS = [("arrivee", "Aéroport → Guest House"), ("depart", "Guest House → Aéroport")]
    MOYENS = [("vehicule", "Véhicule et chauffeur"), ("yango", "Yango"), ("autonome", "Par ses propres moyens")]
    STATUTS = [("organise", "Organisé"), ("en_route", "En route"), ("fait", "Terminé")]
    sejour = models.ForeignKey(OccupationGH, on_delete=models.CASCADE, related_name="transferts")
    sens = models.CharField(max_length=8, choices=SENS)
    moyen = models.CharField(max_length=10, choices=MOYENS, default="vehicule")
    chauffeur = models.ForeignKey("residences.Personnel", on_delete=models.SET_NULL, null=True, blank=True, related_name="transferts_conduits")
    chauffeur_nom = models.CharField(max_length=150, blank=True, default="")
    chauffeur_tel = models.CharField(max_length=40, blank=True, default="")
    vehicule = models.CharField(max_length=120, blank=True, default="")
    numero_vol = models.CharField(max_length=30, blank=True, default="", help_text="Vol annoncé au chauffeur (le billet est sur le séjour)")
    point_rdv = models.CharField(max_length=200, blank=True, default="")
    statut = models.CharField(max_length=10, choices=STATUTS, default="organise", db_index=True)
    prevu_le = models.DateField(null=True, blank=True)
    prevu_a = models.TimeField(null=True, blank=True)
    pris_en_charge_le = models.DateTimeField(null=True, blank=True)
    depose_le = models.DateTimeField(null=True, blank=True)
    cree_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["sejour", "sens"], name="un_transfert_par_sens")]
        verbose_name = "Transfert aéroport"

    def __str__(self):
        return f"{self.get_sens_display()} — {self.sejour.occupant_nom}"


class AnnonceTrajetGH(models.Model):
    """Arrivée ou départ déjà annoncé à l'Admin Guest House (48 h avant, transferts.annoncer_trajets) : une seule fois par trajet et par date."""
    cle = models.CharField(max_length=60, unique=True)
    date = models.DateField(db_index=True)

    class Meta:
        verbose_name = "Annonce d'un trajet aéroport"


class HebergementExterneGH(models.Model):
    """Réponse « pas de chambre libre à la Guest House » à une demande d'expatrié (hébergement ou transit) :
    la personne est logée à l'HÔTEL, ou se loge PAR SES PROPRES MOYENS. Gardé pour la logistique
    (qui dort où, quand) et l'historique ; la personne est prévenue par la cloche (+ push / WhatsApp)."""
    SOLUTIONS = [
        ("hotel", "Hébergé à l'hôtel"),
        ("autonome", "Se loge par ses propres moyens"),
    ]
    demande = models.ForeignKey("residences.Demande", on_delete=models.CASCADE, related_name="hebergements_externes_gh")
    personnel = models.ForeignKey("residences.Personnel", on_delete=models.SET_NULL, null=True, blank=True,
                                  related_name="hebergements_externes_gh")
    occupant_nom = models.CharField(max_length=200, blank=True, default="")
    solution = models.CharField(max_length=10, choices=SOLUTIONS)
    nom_hotel = models.CharField(max_length=150, blank=True, default="")
    adresse = models.CharField(max_length=250, blank=True, default="")
    date_arrivee = models.DateField(null=True, blank=True)
    date_depart = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    annule = models.BooleanField(default=False)
    cree_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_creation"]
        verbose_name = "Hébergement hors Guest House"

    def __str__(self):
        return f"{self.occupant_nom} — {self.get_solution_display()}"


# ── Warehouse de la Guest House (18/12/2026, Edgar : « le warehouse n'a pas la même configuration que le bar du
# camp » → entrepôt de stock SÉPARÉ : son catalogue, ses catégories, ses unités, ses seuils ; entrées / sorties /
# inventaire ; ni caisse, ni bons de caisse). Le stock ne se modifie QUE par un mouvement (warehouse.py), en
# mise à jour atomique côté base (F()), jamais par un save() de l'article.
class EmplacementStockGH(models.Model):
    """Où l'on range le stock (lot 1c) : magasin principal, réserve, local technique… Liste réglable ; un seul principal."""
    nom = models.CharField(max_length=80, unique=True)
    description = models.CharField(max_length=200, blank=True, default="")
    principal = models.BooleanField(default=False, editable=False)
    actif = models.BooleanField(default=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-principal", "nom"]
        verbose_name = "Emplacement du warehouse Guest House"
        constraints = [models.UniqueConstraint(fields=["principal"], condition=models.Q(principal=True), name="gh_un_seul_emplacement_principal")]

    def __str__(self):
        return self.nom


class FamilleGH(models.Model):
    """Grande famille d'articles (lot 2a). Les six du cahier des charges sont créées par la migration ; on peut en ajouter."""
    nom = models.CharField(max_length=60, unique=True)
    ordre = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ["ordre", "nom"]
        verbose_name = "Famille d'articles Guest House"

    def __str__(self):
        return self.nom


class CategorieGH(models.Model):
    """Fiche d'une catégorie (lot 2a). L'article garde le NOM de sa catégorie ; renommer la fiche renomme ses articles
    (guesthouse/achats_views.py). famille vide = « à classer », jamais devinée."""
    nom = models.CharField(max_length=60, unique=True)
    famille = models.ForeignKey(FamilleGH, on_delete=models.PROTECT, null=True, blank=True, related_name="categories")
    alerte_peremption = models.PositiveSmallIntegerField(null=True, blank=True, help_text="Alerter tant de jours avant la péremption (vide = aucune alerte). L'article peut avoir son propre délai")
    history = HistoricalRecords()

    class Meta:
        ordering = ["nom"]
        verbose_name = "Catégorie d'articles Guest House"

    def __str__(self):
        return self.nom


class FournisseurGH(models.Model):
    code = models.CharField(max_length=20, unique=True, null=True, blank=True, editable=False)
    nom = models.CharField(max_length=150, help_text="Raison sociale")
    contact = models.CharField(max_length=150, blank=True, default="")
    telephone = models.CharField(max_length=40, blank=True, default="")
    email = models.EmailField(blank=True, default="")
    adresse = models.CharField(max_length=250, blank=True, default="")
    categories = models.ManyToManyField(CategorieGH, blank=True, related_name="fournisseurs")
    conditions = models.TextField(blank=True, default="", help_text="Conditions commerciales : paiement, remise, livraison")
    actif = models.BooleanField(default=True, db_index=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["nom"]
        verbose_name = "Fournisseur Guest House"

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if not self.code:
            self.code = f"FO-{self.pk:05d}"
            type(self).objects.filter(pk=self.pk).update(code=self.code)

    def __str__(self):
        return self.nom


class ArticleStockGH(models.Model):
    code = models.CharField(max_length=20, unique=True, null=True, blank=True, editable=False, help_text="Code permanent, attribué par le système")
    nom = models.CharField(max_length=150)
    categorie = models.CharField(max_length=60, blank=True, default="")
    unite = models.CharField(max_length=30, blank=True, default="unité")
    reference = models.CharField(max_length=60, blank=True, default="", help_text="Code / référence interne (facultatif)")
    fractionnable = models.BooleanField(default=False, help_text="Se mesure (2,5 kg, 0,5 litre) au lieu de se compter")
    seuil_alerte = models.DecimalField(max_digits=12, decimal_places=3, default=0, help_text="Alerte « stock bas » à ce niveau ou en dessous (0 = aucune)")
    stock = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    # Coût moyen pondéré (lot 2b), écrit par warehouse.py SEULEMENT ; vide = aucun prix connu, jamais estimé
    cmp = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True, editable=False)
    # Lots et péremptions (lot 3b, guesthouse/lots.py)
    par_lot = models.BooleanField(default=False, help_text="Suivi par lot : chaque entrée demande une date de péremption")
    alerte_peremption = models.PositiveSmallIntegerField(null=True, blank=True, help_text="Jours avant péremption ; vide = délai de la catégorie")
    conservation = models.CharField(max_length=120, blank=True, default="", help_text="Conditions de conservation : au frais, au sec…")
    # Approvisionnement (lot 2a), tout est facultatif et saisi, jamais calculé d'office
    stock_cible = models.DecimalField(max_digits=12, decimal_places=3, default=0, help_text="Niveau à atteindre quand on commande (0 = non défini)")
    delai_appro = models.PositiveSmallIntegerField(null=True, blank=True, help_text="Délai habituel d'approvisionnement, en jours")
    fournisseur_habituel = models.ForeignKey(FournisseurGH, on_delete=models.SET_NULL, null=True, blank=True, related_name="articles_habituels")
    emplacement = models.ForeignKey(EmplacementStockGH, on_delete=models.SET_NULL, null=True, blank=True, related_name="+", help_text="Emplacement habituel (vide = magasin principal)")
    description = models.TextField(blank=True, default="")
    actif = models.BooleanField(default=True, db_index=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["categorie", "nom"]
        verbose_name = "Article du warehouse Guest House"

    def save(self, *args, **kwargs):
        self.categorie = " ".join((self.categorie or "").split())
        if self.categorie:      # une fiche par catégorie, à la même écriture (« boissons » = « Boissons »)
            fiche = CategorieGH.objects.filter(nom__iexact=self.categorie).first() or CategorieGH.objects.get_or_create(nom=self.categorie)[0]
            self.categorie = fiche.nom
        super().save(*args, **kwargs)
        if not self.code:
            self.code = f"GH-{self.pk:05d}"
            type(self).objects.filter(pk=self.pk).update(code=self.code)

    @property
    def stock_bas(self):
        return self.seuil_alerte > 0 and self.stock <= self.seuil_alerte

    def __str__(self):
        return self.nom


class ConditionnementGH(models.Model):
    """« 1 carton = 24 bouteilles » (lot 1c). Le stock est TOUJOURS dans l'unité de l'article ; le mouvement garde une copie
    du conditionnement utilisé, donc changer ou retirer un conditionnement ne change pas l'historique."""
    article = models.ForeignKey(ArticleStockGH, on_delete=models.CASCADE, related_name="conditionnements")
    nom = models.CharField(max_length=30)
    quantite = models.DecimalField(max_digits=10, decimal_places=3, help_text="Nombre d'unités de stock dans un conditionnement")
    achat = models.BooleanField(default=False, help_text="Unité d'achat habituelle, proposée dans les demandes et commandes")
    history = HistoricalRecords()

    class Meta:
        ordering = ["quantite", "id"]
        verbose_name = "Conditionnement du warehouse Guest House"
        constraints = [models.UniqueConstraint(fields=["article", "nom"], name="gh_conditionnement_unique")]


class StockEmplacementGH(models.Model):
    """Quantité d'un article dans un emplacement : total gardé en mémoire, écrit par warehouse.py seulement. La somme
    par article est toujours égale à ArticleStockGH.stock."""
    article = models.ForeignKey(ArticleStockGH, on_delete=models.CASCADE, related_name="par_emplacement")
    emplacement = models.ForeignKey(EmplacementStockGH, on_delete=models.PROTECT, related_name="stocks")
    quantite = models.DecimalField(max_digits=12, decimal_places=3, default=0)

    class Meta:
        ordering = ["-emplacement__principal", "emplacement__nom"]
        constraints = [models.UniqueConstraint(fields=["article", "emplacement"], name="gh_stock_emplacement_unique"),
                       models.CheckConstraint(condition=models.Q(quantite__gte=0), name="gh_stock_emplacement_positif")]


class ImportAchatGH(models.Model):
    """Un fichier d'achats importé. L'empreinte (contenu exact) empêche de compter deux fois le même fichier ;
    elle est libérée si TOUS les mouvements de l'import ont été annulés."""
    empreinte = models.CharField(max_length=80, unique=True)
    nom_fichier = models.CharField(max_length=200, blank=True, default="")
    nb_lignes = models.PositiveIntegerField(default=0)
    date = models.DateTimeField(auto_now_add=True)
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")

    class Meta:
        ordering = ["-date"]
        verbose_name = "Import d'achats du warehouse Guest House"


class LotStockGH(models.Model):
    """Lot d'une denrée ou d'une boisson (lot 3b). Sa quantité n'est PAS gardée ici : elle se calcule depuis le journal
    (lots.quantites), donc elle ne peut pas s'écarter du stock."""
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, related_name="lots")
    reference = models.CharField(max_length=60, blank=True, default="", help_text="Numéro de lot du fournisseur, s'il y en a un")
    peremption = models.DateField(db_index=True)
    fournisseur = models.ForeignKey(FournisseurGH, on_delete=models.SET_NULL, null=True, blank=True, related_name="lots")
    date_reception = models.DateField(null=True, blank=True)
    isole = models.BooleanField(default=False, help_text="Endommagé ou douteux : plus proposé, ne sort que pour être détruit ou rendu")
    raison = models.CharField(max_length=250, blank=True, default="", help_text="Pourquoi il est isolé")
    annonce_bientot = models.BooleanField(default=False)
    annonce_perime = models.BooleanField(default=False)
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["peremption", "id"]
        verbose_name = "Lot du warehouse Guest House"
        constraints = [models.UniqueConstraint(fields=["article", "reference", "peremption"], name="gh_lot_unique")]

    @property
    def code(self):
        return self.reference or f"L-{self.pk:05d}"


class MouvementStockGH(models.Model):
    TYPES = [
        ("entree", "Entrée"),
        ("sortie", "Sortie"),
        ("correction", "Correction d'inventaire"),
        ("annulation", "Annulation"),
        ("transfert", "Transfert"),   # entre deux emplacements : deux lignes liées, stock total inchangé
    ]
    # Motif précis (choisi à la saisie) ; « achat » pour les entrées importées
    MOTIFS = [
        ("achat", "Achat"),
        ("don", "Don ou dotation"),
        ("retour", "Retour en stock"),
        ("consommation", "Consommation / utilisation"),
        ("perte", "Perte / casse / péremption"),
        ("transfert", "Transfert"),
        ("retour_fourn", "Retour au fournisseur"),
        ("suivi_unite", "Passé en suivi à l'unité"),
        ("mise_en_lot", "Mise en lot"),
        ("retour_sejour", "Rendu après un séjour"),
        ("inventaire", "Inventaire"),
        ("annulation", "Annulation d'un mouvement"),
        ("autre", "Autre"),
    ]
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, related_name="mouvements")
    type_mouvement = models.CharField(max_length=12, choices=TYPES, db_index=True)
    motif = models.CharField(max_length=15, choices=MOTIFS, default="autre")
    quantite = models.DecimalField(max_digits=12, decimal_places=3, help_text="Variation du stock (+ entrée, − sortie)")
    stock_avant = models.DecimalField(max_digits=12, decimal_places=3)
    stock_apres = models.DecimalField(max_digits=12, decimal_places=3)
    prix_unitaire = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, help_text="Prix d'achat unitaire (FCFA)")
    fournisseur = models.CharField(max_length=150, blank=True, default="")
    fournisseur_fiche = models.ForeignKey(FournisseurGH, on_delete=models.SET_NULL, null=True, blank=True, related_name="mouvements", help_text="Fiche du fournisseur nommé (lot 2a)")
    reference = models.CharField(max_length=80, blank=True, default="", help_text="Facture, bon de livraison…")
    destination = models.CharField(max_length=80, blank=True, default="", help_text="Appartement / chambre / service (sorties)")
    commentaire = models.TextField(blank=True, default="")
    date = models.DateTimeField(auto_now_add=True, db_index=True, help_text="Moment de l'enregistrement")
    # Jour où l'opération a EU LIEU (date d'achat du fichier, sortie saisie le lendemain…) : rapports et périodes
    date_reelle = models.DateField(null=True, blank=True, db_index=True)
    date_reprise = models.BooleanField(default=False, help_text="Date relue dans le commentaire d'un ancien import (reprise du 23/12/2026)")
    # Clé envoyée par l'écran : le même envoi répété (double clic, réseau lent) ne compte qu'une fois
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    annule_de = models.OneToOneField("self", on_delete=models.PROTECT, null=True, blank=True, related_name="annulation",
                                     help_text="Mouvement d'origine annulé par ce contre-mouvement")
    # Lot 1c. Vide = mouvement d'avant les emplacements, compté au magasin principal
    emplacement = models.ForeignKey(EmplacementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="mouvements")
    emplacement_apres = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True, help_text="Quantité dans l'emplacement après ce mouvement")
    transfert_de = models.OneToOneField("self", on_delete=models.PROTECT, null=True, blank=True, related_name="transfert_vers",
                                        help_text="Arrivée d'un transfert → sa ligne de départ")
    conditionnement = models.CharField(max_length=30, blank=True, default="", help_text="Saisi en cartons, packs… : nom, nombre et contenu au moment de la saisie")
    conditionnement_nb = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    conditionnement_quantite = models.DecimalField(max_digits=10, decimal_places=3, null=True, blank=True)
    montant = models.DecimalField(max_digits=16, decimal_places=2, null=True, blank=True, help_text="Prix total exact quand le prix est saisi par conditionnement")
    # Lot 2b : valorisation figée au moment du mouvement. Vide = coût inconnu, ou mouvement d'avant le lot 2b
    cout_unitaire = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True, help_text="Entrée : prix payé ; sortie : coût moyen du moment")
    cmp_apres = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True, help_text="Coût moyen de l'article après ce mouvement")
    lot = models.ForeignKey("LotStockGH", on_delete=models.PROTECT, null=True, blank=True, related_name="mouvements")
    ligne_demande = models.ForeignKey("LigneDemandeStockGH", on_delete=models.PROTECT, null=True, blank=True, related_name="mouvements")
    import_achat = models.ForeignKey(ImportAchatGH, on_delete=models.PROTECT, null=True, blank=True, related_name="mouvements")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")

    @property
    def numero(self):
        return f"MV-{self.pk:06d}"

    class Meta:
        ordering = ["-date", "-id"]
        verbose_name = "Mouvement du warehouse Guest House"


# ── Warehouse : qui fait quoi, et circuit des sorties (lot 1b, 23/12/2026) ──
class FonctionWarehouseGH(models.Model):
    """Fonctions d'un compte dans le warehouse (Paramétrage → Guest House · Warehouse). Sans ligne : Super Admin et
    Admin Guest House ont toutes les fonctions, les autres aucune (guesthouse/droits_warehouse.py)."""
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="fonctions_warehouse")
    fonctions = models.JSONField(default=list, blank=True)
    modifie_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    modifie_le = models.DateTimeField(auto_now=True)
    history = HistoricalRecords()

    class Meta:
        verbose_name = "Fonctions warehouse Guest House"


class DemandeStockGH(models.Model):
    """Sortie de stock ou correction d'inventaire, soumise à validation. Le stock ne bouge qu'à la délivrance (sortie)
    ou à la validation (correction). Toutes les transitions passent par guesthouse/demandes_stock.py."""
    GENRES = [("sortie", "Sortie"), ("correction", "Correction d'inventaire")]
    STATUTS = [
        ("brouillon", "Brouillon"), ("en_attente", "En attente de validation"), ("validee", "Validée"), ("rejetee", "Rejetée"),
        ("en_preparation", "En préparation"), ("partielle", "Partiellement délivrée"), ("delivree", "Délivrée"), ("annulee", "Annulée"),
    ]
    genre = models.CharField(max_length=12, choices=GENRES, default="sortie")
    statut = models.CharField(max_length=15, choices=STATUTS, default="brouillon", db_index=True)
    motif = models.CharField(max_length=15, choices=MouvementStockGH.MOTIFS, default="consommation")
    destination = models.CharField(max_length=80, blank=True, default="", help_text="Chambre, appartement ou service")
    justification = models.CharField(max_length=250, blank=True, default="")
    emplacement = models.ForeignKey(EmplacementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+", help_text="Correction : emplacement compté")
    demandeur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="demandes_stock_gh")
    demandeur_nom = models.CharField(max_length=150, blank=True, default="")
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True, db_index=True)
    recue_le = models.DateTimeField(null=True, blank=True)
    # Qui a validé : une AUTRE personne remet les articles (étape 5, guesthouse/demandes_stock.empechement)
    valide_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        ordering = ["-id"]
        verbose_name = "Demande de stock Guest House"

    @property
    def numero(self):
        return f"DS-{self.pk:06d}"


class LigneDemandeStockGH(models.Model):
    demande = models.ForeignKey(DemandeStockGH, on_delete=models.CASCADE, related_name="lignes")
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, related_name="lignes_demandes")
    quantite = models.DecimalField(max_digits=12, decimal_places=3, help_text="Demandée ; correction : quantité comptée")
    lot = models.ForeignKey(LotStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="lignes_demandes", help_text="Lot compté, à détruire… ; vide = le plus proche de sa péremption")
    theorique = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True, help_text="Correction : quantité affichée au moment du comptage")
    validee = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    delivree = models.DecimalField(max_digits=12, decimal_places=3, default=0)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["demande", "article"], condition=models.Q(lot=None), name="gh_ligne_demande_unique"),
                       models.UniqueConstraint(fields=["demande", "article", "lot"], name="gh_ligne_demande_lot_unique")]


class EtapeDemandeStockGH(models.Model):
    """Qui a fait quoi, quand : jamais modifié ni effacé."""
    demande = models.ForeignKey(DemandeStockGH, on_delete=models.CASCADE, related_name="etapes")
    action = models.CharField(max_length=20)
    detail = models.CharField(max_length=300, blank=True, default="")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")
    le = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


# ── Achats (lot 2a) : demande d'achat → validation → commande fournisseur. Transitions : guesthouse/achats.py SEULEMENT.
# Le stock ne change qu'à la réception (lot 2b, guesthouse/receptions.py).
class DemandeAchatGH(models.Model):
    STATUTS = [
        ("brouillon", "Brouillon"), ("en_attente", "En attente de validation"), ("validee", "Validée"), ("rejetee", "Rejetée"),
        ("commandee_partie", "Commandée en partie"), ("commandee", "Commandée"), ("cloturee", "Clôturée"), ("annulee", "Annulée"),
    ]
    PRIORITES = [("basse", "Basse"), ("normale", "Normale"), ("urgente", "Urgente")]
    statut = models.CharField(max_length=16, choices=STATUTS, default="brouillon", db_index=True)
    motif = models.CharField(max_length=250, blank=True, default="")
    priorite = models.CharField(max_length=8, choices=PRIORITES, default="normale")
    date_souhaitee = models.DateField(null=True, blank=True)
    demandeur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="demandes_achat_gh")
    demandeur_nom = models.CharField(max_length=150, blank=True, default="")
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-id"]
        verbose_name = "Demande d'achat Guest House"

    @property
    def numero(self):
        return f"DA-{self.pk:06d}"


class LigneDemandeAchatGH(models.Model):
    demande = models.ForeignKey(DemandeAchatGH, on_delete=models.CASCADE, related_name="lignes")
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, related_name="lignes_achat")
    quantite = models.DecimalField(max_digits=12, decimal_places=3, help_text="Souhaitée, dans l'unité de l'article")
    validee = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["demande", "article"], name="gh_ligne_achat_unique")]


class PieceAchatGH(models.Model):
    """Pièce justificative : devis sur la demande, bon de livraison ou facture sur la commande. Servie seulement par l'API."""
    demande = models.ForeignKey(DemandeAchatGH, on_delete=models.CASCADE, null=True, blank=True, related_name="pieces")
    commande = models.ForeignKey("CommandeAchatGH", on_delete=models.CASCADE, null=True, blank=True, related_name="pieces")
    fichier = models.FileField(upload_to="guesthouse/achats/")
    nom = models.CharField(max_length=150)
    par_nom = models.CharField(max_length=150, blank=True, default="")
    le = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class CommandeAchatGH(models.Model):
    STATUTS = [("brouillon", "Brouillon"), ("attente", "En attente d'autorisation"), ("autorisee", "Achat autorisé"), ("passee", "Commandée"), ("partielle", "Reçue en partie"), ("recue", "Reçue"),
               ("cloturee", "Clôturée"), ("annulee", "Annulée")]
    statut = models.CharField(max_length=10, choices=STATUTS, default="brouillon", db_index=True)
    fournisseur = models.ForeignKey(FournisseurGH, on_delete=models.PROTECT, related_name="commandes")
    date_commande = models.DateField(null=True, blank=True)
    date_livraison_prevue = models.DateField(null=True, blank=True)
    conditions = models.TextField(blank=True, default="", help_text="Copie des conditions du fournisseur au moment de la commande")
    notes = models.CharField(max_length=250, blank=True, default="")
    autorisee_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    rapprochee = models.BooleanField(default=False, db_index=True, help_text="Tout ce qui a été gardé est facturé, sans écart non justifié (calculé)")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
        verbose_name = "Commande fournisseur Guest House"

    @property
    def numero(self):
        return f"BC-{self.pk:06d}"


class LigneCommandeGH(models.Model):
    commande = models.ForeignKey(CommandeAchatGH, on_delete=models.CASCADE, related_name="lignes")
    ligne_demande = models.ForeignKey(LigneDemandeAchatGH, on_delete=models.PROTECT, related_name="commandes")
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, related_name="lignes_commande")
    quantite = models.DecimalField(max_digits=12, decimal_places=3, help_text="Dans l'unité de l'article")
    conditionnement = models.CharField(max_length=30, blank=True, default="")
    conditionnement_nb = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    conditionnement_quantite = models.DecimalField(max_digits=10, decimal_places=3, null=True, blank=True)
    prix = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, help_text="Par conditionnement s'il y en a un, sinon par unité")
    montant = models.DecimalField(max_digits=16, decimal_places=2, null=True, blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["commande", "ligne_demande"], name="gh_ligne_commande_unique")]


# ── Réceptions, retours et factures (lot 2b). Écrits par guesthouse/receptions.py SEULEMENT.
class ReceptionGH(models.Model):
    """Ce qui est réellement arrivé pour une commande, après contrôle. Jamais modifiée : on annule son entrée dans le journal."""
    commande = models.ForeignKey(CommandeAchatGH, on_delete=models.PROTECT, related_name="receptions")
    date_reception = models.DateField()
    bon_livraison = models.CharField(max_length=80, blank=True, default="", help_text="Numéro du bon de livraison du fournisseur")
    notes = models.CharField(max_length=250, blank=True, default="")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        verbose_name = "Réception Guest House"

    @property
    def numero(self):
        return f"BR-{self.pk:06d}"


class LigneReceptionGH(models.Model):
    """Arrivé = accepté (entré en stock) + refusé (jamais entré en stock, toujours attendu du fournisseur)."""
    reception = models.ForeignKey(ReceptionGH, on_delete=models.CASCADE, related_name="lignes")
    ligne_commande = models.ForeignKey(LigneCommandeGH, on_delete=models.PROTECT, related_name="receptions")
    acceptee = models.DecimalField(max_digits=12, decimal_places=3)
    refusee = models.DecimalField(max_digits=12, decimal_places=3, default=0)
    motif_refus = models.CharField(max_length=250, blank=True, default="")
    raison_ecart = models.CharField(max_length=250, blank=True, default="", help_text="Accepté au-delà de ce qui était attendu : pourquoi")
    mouvement = models.OneToOneField(MouvementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="ligne_reception")

    class Meta:
        ordering = ["id"]


class RetourFournisseurGH(models.Model):
    """Article accepté puis rendu au fournisseur. Comme toute sortie, validé par une AUTRE personne ; le stock baisse à ce moment-là."""
    STATUTS = [("en_attente", "En attente de validation"), ("valide", "Rendu"), ("rejete", "Rejeté"), ("annule", "Annulé")]
    ligne = models.ForeignKey(LigneReceptionGH, on_delete=models.PROTECT, related_name="retours")
    quantite = models.DecimalField(max_digits=12, decimal_places=3)
    motif = models.CharField(max_length=250)
    remplacement = models.BooleanField(default=False, help_text="Le fournisseur doit relivrer cette quantité")
    emplacement = models.ForeignKey(EmplacementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    statut = models.CharField(max_length=10, choices=STATUTS, default="en_attente", db_index=True)
    demandeur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    demandeur_nom = models.CharField(max_length=150, blank=True, default="")
    mouvement = models.OneToOneField(MouvementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="retour_fournisseur")
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class FactureAchatGH(models.Model):
    """Facture du fournisseur pour une commande. Les écarts sont CALCULÉS (receptions.ecarts_factures), leur justification est gardée."""
    commande = models.ForeignKey(CommandeAchatGH, on_delete=models.PROTECT, related_name="factures")
    numero = models.CharField(max_length=80)
    date_facture = models.DateField()
    montant = models.DecimalField(max_digits=16, decimal_places=2, help_text="Total écrit sur la facture")
    annulee = models.BooleanField(default=False)
    ecarts_justifies = models.JSONField(default=list, blank=True)
    justification = models.CharField(max_length=250, blank=True, default="")
    justifiee_par = models.CharField(max_length=150, blank=True, default="")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        verbose_name = "Facture fournisseur Guest House"


class LigneFactureGH(models.Model):
    facture = models.ForeignKey(FactureAchatGH, on_delete=models.CASCADE, related_name="lignes")
    ligne_commande = models.ForeignKey(LigneCommandeGH, on_delete=models.PROTECT, related_name="factures")
    quantite = models.DecimalField(max_digits=12, decimal_places=3, help_text="Dans l'unité de l'article")
    prix = models.DecimalField(max_digits=14, decimal_places=2, help_text="Par conditionnement de la commande s'il y en a un, sinon par unité")
    montant = models.DecimalField(max_digits=16, decimal_places=2)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["facture", "ligne_commande"], name="gh_ligne_facture_unique")]


class EtapeAchatGH(models.Model):
    """Qui a fait quoi, quand, sur une demande d'achat ou une commande : jamais modifié ni effacé."""
    demande = models.ForeignKey(DemandeAchatGH, on_delete=models.CASCADE, null=True, blank=True, related_name="etapes")
    commande = models.ForeignKey(CommandeAchatGH, on_delete=models.CASCADE, null=True, blank=True, related_name="etapes")
    action = models.CharField(max_length=20)
    detail = models.CharField(max_length=300, blank=True, default="")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")
    le = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


# ── Biens suivis à l'unité (lot 3a) : linge, équipements, mobilier. Écrits par guesthouse/biens.py SEULEMENT.
class BienGH(models.Model):
    """UN objet : un drap, un téléviseur, un lit. Il est à UN seul endroit : un emplacement du warehouse, ou un lieu de la Guest
    House, ou nulle part (blanchisserie, réformé). Jamais compté dans le stock des articles : pas de double compte."""
    GENRES = [("linge", "Linge"), ("equipement", "Équipement"), ("mobilier", "Mobilier")]
    PREFIXES = {"linge": "LG", "equipement": "EQ", "mobilier": "MB"}
    STATUTS = [
        # linge
        ("disponible", "Disponible en magasin"), ("affecte", "Affecté"), ("en_utilisation", "En utilisation"), ("a_recuperer", "À récupérer"),
        ("blanchisserie", "En blanchisserie"), ("propre", "Retourné propre, à contrôler"), ("endommage", "Endommagé"),
        # équipements et mobilier
        ("en_stock", "En stock"), ("maintenance", "En maintenance"), ("reparation", "En réparation"), ("indisponible", "Indisponible"),
        ("reforme", "Réformé"), ("annule", "Fiche annulée"),
    ]
    ETATS = [("neuf", "Neuf"), ("bon", "Bon"), ("use", "Usé"), ("abime", "Abîmé")]
    code = models.CharField(max_length=20, unique=True, null=True, blank=True, editable=False)
    genre = models.CharField(max_length=10, choices=GENRES, db_index=True)
    designation = models.CharField(max_length=150)
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens")
    marque = models.CharField(max_length=80, blank=True, default="")
    modele = models.CharField(max_length=80, blank=True, default="")
    numero_serie = models.CharField(max_length=80, blank=True, default="")
    date_acquisition = models.DateField(null=True, blank=True)
    cout_acquisition = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, help_text="Son propre coût (jamais le coût moyen recalculé). Vide = inconnu")
    fournisseur = models.ForeignKey(FournisseurGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens")
    garantie_fin = models.DateField(null=True, blank=True)
    etat = models.CharField(max_length=8, choices=ETATS, default="bon")
    statut = models.CharField(max_length=15, choices=STATUTS, db_index=True)
    manquant_depuis = models.DateField(null=True, blank=True, db_index=True)
    nb_cycles = models.PositiveIntegerField(default=0, help_text="Retours de blanchisserie")
    emplacement = models.ForeignKey(EmplacementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens")
    batiment = models.ForeignKey(BatimentGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens")
    niveau = models.ForeignKey(NiveauGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens")
    appartement = models.ForeignKey(AppartementGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens")
    piece = models.ForeignKey(PieceGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens")
    mouvement = models.ForeignKey(MouvementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="biens", help_text="Sortie du stock compté qui l'a créé")
    notes = models.CharField(max_length=250, blank=True, default="")
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["genre", "designation", "id"]
        verbose_name = "Bien suivi Guest House"
        constraints = [models.CheckConstraint(name="gh_bien_un_seul_lieu", condition=models.Q(emplacement=None, batiment=None, niveau=None, appartement=None) | models.Q(emplacement=None, batiment=None, niveau=None, piece=None)
                                              | models.Q(emplacement=None, batiment=None, appartement=None, piece=None) | models.Q(emplacement=None, niveau=None, appartement=None, piece=None)
                                              | models.Q(batiment=None, niveau=None, appartement=None, piece=None))]

    def __str__(self):
        return f"{self.code} {self.designation}"


class ReformeBienGH(models.Model):
    """Sortie définitive, justifiée puis validée par une AUTRE personne. Les fiches restent consultables."""
    STATUTS = [("en_attente", "En attente de validation"), ("validee", "Validée"), ("rejetee", "Rejetée"), ("annulee", "Annulée")]
    biens = models.ManyToManyField(BienGH, related_name="reformes")
    motif = models.CharField(max_length=250)
    statut = models.CharField(max_length=10, choices=STATUTS, default="en_attente", db_index=True)
    raison = models.CharField(max_length=250, blank=True, default="", help_text="Rejet : pourquoi")
    demandeur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    demandeur_nom = models.CharField(max_length=150, blank=True, default="")
    decideur_nom = models.CharField(max_length=150, blank=True, default="")
    date_creation = models.DateTimeField(auto_now_add=True)
    decidee_le = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-id"]

    @property
    def numero(self):
        return f"RF-{self.pk:06d}"


class JournalBienGH(models.Model):
    """Où est passé cet objet, dans quel état, et qui l'a fait : jamais modifié ni effacé. Les noms des lieux sont gardés en texte."""
    bien = models.ForeignKey(BienGH, on_delete=models.PROTECT, related_name="journal")
    action = models.CharField(max_length=20)
    de_statut = models.CharField(max_length=15, blank=True, default="")
    statut = models.CharField(max_length=15)
    de_lieu = models.CharField(max_length=150, blank=True, default="")
    lieu = models.CharField(max_length=150, blank=True, default="")
    etat = models.CharField(max_length=8)
    commentaire = models.CharField(max_length=300, blank=True, default="")
    incident = models.ForeignKey("maintenance.Incident", on_delete=models.SET_NULL, null=True, blank=True, related_name="biens_gh")
    par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    par_nom = models.CharField(max_length=150, blank=True, default="")
    le = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]


# ── Préparation des chambres et retours au départ (lot 4). Écrits par guesthouse/preparations.py SEULEMENT.
class ModelePreparationGH(models.Model):
    """« Séjour court », « Séjour long »… : liste proposée, modifiable à chaque préparation. Créée par l'Admin, jamais d'office."""
    nom = models.CharField(max_length=80, unique=True)
    jours_min = models.PositiveSmallIntegerField(null=True, blank=True, help_text="Proposé pour les séjours d'au moins tant de jours (facultatif)")
    jours_max = models.PositiveSmallIntegerField(null=True, blank=True)
    consignes = models.TextField(blank=True, default="")
    actif = models.BooleanField(default=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["nom"]


class LigneModeleGH(models.Model):
    """Un article du stock (ou ses pièces suivies à l'unité), sinon une désignation d'objets suivis (« Drap 2 places »)."""
    modele = models.ForeignKey(ModelePreparationGH, on_delete=models.CASCADE, related_name="lignes")
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    designation = models.CharField(max_length=150, blank=True, default="")
    quantite = models.DecimalField(max_digits=12, decimal_places=3)

    class Meta:
        ordering = ["id"]


class PreparationChambreGH(models.Model):
    """Suivi logistique d'UN séjour : ce qu'on prépare, ce qui est remis, ce qui revient. Ne touche jamais au stock elle-même : les
    articles passent par une demande de sortie validée, le linge par biens.agir."""
    STATUTS = [("en_cours", "En préparation"), ("prete", "Prête"), ("cloturee", "Clôturée"), ("annulee", "Annulée")]
    sejour = models.OneToOneField(OccupationGH, on_delete=models.PROTECT, related_name="preparation")
    modele_nom = models.CharField(max_length=80, blank=True, default="")
    statut = models.CharField(max_length=10, choices=STATUTS, default="en_cours", db_index=True)
    demande = models.OneToOneField(DemandeStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="preparation")
    remarque = models.CharField(max_length=250, blank=True, default="", help_text="Prête malgré un manque : pourquoi")
    par_nom = models.CharField(max_length=150, blank=True, default="")
    prete_par = models.CharField(max_length=150, blank=True, default="")
    prete_le = models.DateTimeField(null=True, blank=True)
    controle_par = models.CharField(max_length=150, blank=True, default="")
    controle_le = models.DateTimeField(null=True, blank=True)
    controle_note = models.CharField(max_length=250, blank=True, default="")
    controle = models.JSONField(default=list, blank=True, help_text="Résumé du contrôle de départ, en clair")
    date_creation = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-id"]


class LignePreparationGH(models.Model):
    preparation = models.ForeignKey(PreparationChambreGH, on_delete=models.CASCADE, related_name="lignes")
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    designation = models.CharField(max_length=150)
    quantite = models.DecimalField(max_digits=12, decimal_places=3)
    suivi = models.BooleanField(default=False, help_text="Objets suivis à l'unité, à poser un par un")
    biens = models.ManyToManyField("BienGH", blank=True, related_name="preparations")

    class Meta:
        ordering = ["id"]


# ── Inventaires (lot 5) ──
class InventaireGH(models.Model):
    """Comptage d'un périmètre. Le magasin reste ouvert : la quantité théorique de chaque ligne est figée au moment où ELLE est comptée, et
    la validation applique l'écart. Tout passe par guesthouse/inventaires.py ; un inventaire clôturé ne change plus."""
    PERIMETRES = [("general", "Général"), ("famille", "Par famille"), ("emplacement", "Par emplacement"), ("articles", "Articles choisis"), ("lieu", "Linge, équipements et meubles d'un lieu")]
    STATUTS = [("en_cours", "Comptage en cours"), ("a_valider", "À valider"), ("cloture", "Clôturé"), ("annule", "Annulé")]
    perimetre = models.CharField(max_length=12, choices=PERIMETRES)
    perimetre_nom = models.CharField(max_length=150, blank=True, default="")
    lieu = models.CharField(max_length=30, blank=True, default="", help_text="« emplacement:4 », « piece:12 »… : où l'on compte, si c'est un seul endroit")
    statut = models.CharField(max_length=10, choices=STATUTS, default="en_cours", db_index=True)
    agents = models.ManyToManyField(User, blank=True, related_name="inventaires_gh")
    createur = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    createur_nom = models.CharField(max_length=150, blank=True, default="")
    soumis_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    date_creation = models.DateTimeField(auto_now_add=True)
    cloture_le = models.DateTimeField(null=True, blank=True)
    cle = models.CharField(max_length=64, unique=True, null=True, blank=True)
    etapes = models.JSONField(default=list, blank=True, help_text="[{action, par, le, detail}], dans l'ordre")
    history = HistoricalRecords()

    class Meta:
        ordering = ["-id"]
        verbose_name = "Inventaire du warehouse Guest House"

    @property
    def numero(self):
        return f"INV-{self.pk:06d}"


class LigneInventaireGH(models.Model):
    """Un article dans un emplacement (et un lot), OU un objet suivi à l'unité (comptee : 1 présent, 0 absent)."""
    inventaire = models.ForeignKey(InventaireGH, on_delete=models.CASCADE, related_name="lignes")
    article = models.ForeignKey(ArticleStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    emplacement = models.ForeignKey(EmplacementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    lot = models.ForeignKey(LotStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    bien = models.ForeignKey(BienGH, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    attendu = models.CharField(max_length=150, blank=True, default="", help_text="Objet : où sa fiche le situait à la création")
    prevu = models.BooleanField(default=True, help_text="Faux : trouvé en plus de la liste")
    theorique = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True, help_text="Quantité du journal au moment du comptage")
    comptee = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    nb_comptages = models.PositiveSmallIntegerField(default=0)
    compte_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    compte_par_nom = models.CharField(max_length=150, blank=True, default="")
    compte_le = models.DateTimeField(null=True, blank=True)
    justification = models.CharField(max_length=250, blank=True, default="")
    mouvement = models.OneToOneField(MouvementStockGH, on_delete=models.PROTECT, null=True, blank=True, related_name="ligne_inventaire")
    cout = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True, help_text="Coût unitaire à la clôture ; vide = inconnu")

    class Meta:
        ordering = ["id"]
        constraints = [models.CheckConstraint(name="gh_inventaire_article_ou_bien", condition=models.Q(bien=None, article__isnull=False, emplacement__isnull=False) | models.Q(bien__isnull=False, article=None, emplacement=None, lot=None)),
                       models.UniqueConstraint(fields=["inventaire", "bien"], name="gh_inventaire_bien_unique"),
                       models.UniqueConstraint(fields=["inventaire", "article", "emplacement", "lot"], name="gh_inventaire_lot_unique"),
                       models.UniqueConstraint(fields=["inventaire", "article", "emplacement"], condition=models.Q(lot=None), name="gh_inventaire_article_unique")]


# ── Sorties en ville (23/12/2026, Edgar : l'expatrié va au restaurant, au marché, au cinéma, au maquis… voit la
# distance, l'itinéraire, et peut toujours rentrer à la Guest House). Lieux RÉELS repris d'OpenStreetMap autour de
# la position du bâtiment (guesthouse/sorties.py) ou ajoutés à la main ; jamais inventés.
class ZoneSortieGH(models.Model):
    """Carré d'environ 11 km dont les lieux ont été chargés parce que quelqu'un s'y trouvait. Aucune position ni personne
    n'est enregistrée : seulement le centre arrondi du carré."""
    cle = models.CharField(max_length=40, unique=True)
    vu_le = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Zone de sorties chargée"


class LieuSortieGH(models.Model):
    CATEGORIES = [
        ("restaurant", "Restaurants"), ("maquis", "Maquis et bars"), ("cafe", "Cafés et pâtisseries"),
        ("supermarche", "Supermarchés"), ("marche", "Marchés"), ("hotel", "Hôtels"), ("loisir", "Cinémas et loisirs"),
        ("sante", "Pharmacies et santé"), ("banque", "Banques et distributeurs"), ("quartier", "Quartiers et communes"),
    ]
    nom = models.CharField(max_length=160)
    categorie = models.CharField(max_length=12, choices=CATEGORIES, db_index=True)
    latitude = models.FloatField()
    longitude = models.FloatField()
    adresse = models.CharField(max_length=200, blank=True, default="")
    telephone = models.CharField(max_length=60, blank=True, default="")
    horaires = models.CharField(max_length=200, blank=True, default="", help_text="Tels que publiés sur OpenStreetMap ou saisis")
    note = models.CharField(max_length=250, blank=True, default="", help_text="Mot de l'Admin Guest House aux résidents")
    recommande = models.BooleanField(default=False, help_text="Recommandé par l'Admin Guest House")
    osm_id = models.CharField(max_length=30, unique=True, null=True, blank=True)
    modifie = models.BooleanField(default=False, help_text="Corrigé à la main : la mise à jour automatique ne l'écrase plus")
    actif = models.BooleanField(default=True, db_index=True)
    # Par la route depuis la Guest House (recalculé à chaque mise à jour) ; vide = inconnu
    distance_m = models.PositiveIntegerField(null=True, blank=True)
    duree_s = models.PositiveIntegerField(null=True, blank=True)
    vu_le = models.DateTimeField(null=True, blank=True, help_text="Dernière mise à jour depuis OpenStreetMap")
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["nom"]
        verbose_name = "Lieu de sortie"

    def __str__(self):
        return self.nom
