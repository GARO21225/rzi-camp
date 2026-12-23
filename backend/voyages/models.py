
from django.db import models
from django.contrib.auth.models import User
from residences.models import Personnel, Batiment
from simple_history.models import HistoricalRecords
import logging
logger = logging.getLogger(__name__)


class Rotation(models.Model):
    """
    Existence INDEPENDANTE d'une rotation (vehicule + chauffeur + dates),
    separee des personnes qui y voyagent. Bug reel corrige ici : avant ce
    modele, une "rotation" n'existait QUE comme valeur de rotation_id
    partagee entre plusieurs lignes Voyage - creer une rotation avec 0
    passager ne persistait donc RIEN du tout (la boucle de creation de
    Voyage ne s'executait jamais), rendant impossible d'organiser d'abord
    le vehicule/chauffeur puis d'ajouter les personnes ensuite (section 11
    du document de refonte Centre de Mobilite : "les personnes ne doivent
    pas obligatoirement etre toutes selectionnees au moment de creer la
    rotation").

    rotation_id reste la cle de regroupement historique (deja utilisee
    partout, Voyage.rotation_id la reference toujours) - ce modele lui
    donne desormais une existence propre, qui survit meme sans aucun
    passager assigne.
    """
    rotation_id = models.CharField(max_length=20, unique=True, db_index=True)
    vehicule = models.CharField(max_length=100, blank=True, default="")
    vehicule_matricule = models.CharField(max_length=30, blank=True, default="")
    vehicule_photo = models.TextField(blank=True, default="")
    conducteur = models.CharField(max_length=100, blank=True, default="")
    conducteur_personnel = models.ForeignKey(Personnel, on_delete=models.SET_NULL, null=True, blank=True, related_name="rotations_conduites")
    conducteur_secondaire = models.CharField(max_length=100, blank=True, default="")
    conducteur_secondaire_personnel = models.ForeignKey(Personnel, on_delete=models.SET_NULL, null=True, blank=True, related_name="rotations_conduites_second")
    destination = models.CharField(max_length=200, blank=True, default="")
    origine = models.CharField(max_length=200, blank=True, default="")
    date_depart = models.DateField()
    date_retour_prevue = models.DateField()
    heure_depart = models.TimeField(null=True, blank=True)
    point_rdv = models.CharField(max_length=200, blank=True, default="")
    motif = models.CharField(max_length=200, blank=True, default="")
    nb_places_total = models.PositiveIntegerField(default=15)
    niveau_alerte = models.PositiveSmallIntegerField(default=1)
    trajet_aller_seul = models.BooleanField(default=False)
    itineraire_modele = models.ForeignKey("ItineraireModele", on_delete=models.SET_NULL, null=True, blank=True,
                 related_name="rotations",
                 help_text="Itineraire type choisi a la creation du convoi (memoire meme sans aucun passager) "
                           "- applique automatiquement aux etapes du voyage de CHAQUE passager qui rejoint "
                           "ensuite ce convoi, tant que celui-ci n'a pas deja ses propres etapes.")
    statut = models.CharField(max_length=20, default="planifie",
                 help_text="Statut de la rotation elle-meme (independant du statut de chaque Voyage individuel) - utile tant qu'aucun passager n'est encore assigne.")
    enregistre_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Rotation {self.rotation_id} — {self.vehicule_matricule}"


class Voyage(models.Model):
    STATUT = [
        ("planifie","Planifié"),
        ("en_voyage","En voyage"),
        ("retour","Retour au camp"),
        ("annule","Annulé"),
    ]
    personnel = models.ForeignKey(Personnel, on_delete=models.CASCADE, related_name="voyages")
    batiment = models.ForeignKey(Batiment, on_delete=models.SET_NULL, null=True, blank=True, related_name="voyages")
    destination = models.CharField(max_length=200, blank=True)
    origine     = models.CharField(max_length=200, blank=True, default="Camp Roxgold Sango",
                   help_text="Point de départ réel — pas toujours le camp (ex: premier voyage d'un nouvel employé, qui part de chez lui VERS le camp)")
    lieu_montee_retour   = models.CharField(max_length=200, blank=True, default="",
                   help_text="Où CE passager monte precisement pour le RETOUR, si different du reste du convoi (ex: recupere en cours de route) — vide = meme point que le convoi")
    lieu_descente_retour = models.CharField(max_length=200, blank=True, default="",
                   help_text="Où CE passager descend precisement pour le RETOUR, si different (ex: depose avant l'arrivee finale du convoi) — vide = destination normale (origine)")
    motif = models.TextField(blank=True)
    date_depart = models.DateField()
    date_depart_effective = models.DateField(blank=True, null=True)
    date_retour_prevue = models.DateField()
    date_retour_effective = models.DateField(blank=True, null=True)
    statut = models.CharField(max_length=20, choices=STATUT, default="planifie", db_index=True)
    enregistre_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    # ── Champs Rotation (convoi groupe) ──
    rotation_id       = models.CharField(max_length=50, blank=True, null=True, db_index=True,
                         help_text="ID partagé entre tous les voyageurs du même convoi")
    vehicule          = models.CharField(max_length=50, blank=True,
                         help_text="BUS-01, 4WD-02, VOL-AIR...")
    vehicule_matricule = models.CharField(max_length=30, blank=True, default="",
                         help_text="Plaque d'immatriculation — aide l'agent à repérer le bon véhicule au parking")
    vehicule_photo    = models.TextField(blank=True, default="",
                         help_text="Photo du véhicule en base64 — usage exceptionnel, pour reconnaissance visuelle rapide au parking")
    conducteur        = models.CharField(max_length=100, blank=True, default="",
                         help_text="Nom du conducteur assigné pour l'ALLER — change trop souvent pour être lié au véhicule lui-même")
    conducteur_secondaire = models.CharField(max_length=100, blank=True, default="",
                         help_text="Second chauffeur / chauffeur de relève pour ce trajet (long trajet, sécurité) — distinct du conducteur du retour")
    conducteur_personnel = models.ForeignKey("residences.Personnel", on_delete=models.SET_NULL, null=True, blank=True,
                         related_name="voyages_comme_conducteur",
                         help_text="Référence réelle vers le personnel désigné conducteur — le champ 'conducteur' (texte) reste rempli en parallèle "
                                    "pour l'affichage (JMP, historique) et la compatibilité avec le code existant, mais cette FK est désormais "
                                    "la source de vérité pour les contrôles d'intégrité (une personne ne peut pas être conducteur ET passager).")
    conducteur_secondaire_personnel = models.ForeignKey("residences.Personnel", on_delete=models.SET_NULL, null=True, blank=True,
                         related_name="voyages_comme_conducteur_secondaire", help_text="Voir conducteur_personnel — même principe pour le second chauffeur.")
    trajet_aller_seul = models.BooleanField(default=False,
                         help_text="Rotation = un trajet aller a travers plusieurs villes intermediaires, PAS un aller-retour couple. "
                                    "Un eventuel retour doit etre cree comme une NOUVELLE rotation separee, independante. "
                                    "Quand actif, la fin du trajet ne tente jamais de restituer une chambre au camp "
                                    "(la destination n'est pas forcement le camp).")
    vehicule_personnel = models.BooleanField(default=False,
                         help_text="Le voyageur part avec SON propre véhicule (résident qui fait ses rotations "
                                    "en voiture personnelle) : voyage individuel, jamais à organiser dans un convoi. "
                                    "L'immatriculation éventuelle est dans vehicule_matricule.")
    demande_origine = models.ForeignKey("residences.Demande", on_delete=models.SET_NULL, null=True, blank=True,
                         related_name="voyages_generes",
                         help_text="Demande de voyage a l'origine de ce voyage, si cree depuis une demande validee "
                                    "(refonte Centre de Mobilite) - trace le lien demande -> rotation sans dupliquer "
                                    "le systeme de demandes existant.")
    NIVEAUX_ALERTE = [
        (1, "Aucune restriction de voyage"),
        (2, "Prudence — coordination entre CCTV"),
        (3, "Minimum de 2 convois de véhicules"),
        (4, "Escorte gendarme/policière requise"),
        (5, "Aucun voyage n'est autorisé"),
    ]
    niveau_alerte = models.PositiveSmallIntegerField(choices=NIVEAUX_ALERTE, default=1,
                         help_text="Niveau d'alerte sécurité sur l'itinéraire — pour le plan de gestion de voyage (JMP)")
    # ── Trajet RETOUR — potentiellement different de l'aller ──
    # Une rotation est un aller-retour, mais le vehicule et l'equipage du
    # retour peuvent differer de l'aller (ex: un agent revient plus tot que
    # prevu et est regroupe dans un AUTRE vehicule avec d'autres personnes
    # dans le meme cas). Champs vides par defaut -> on suppose le meme
    # vehicule qu'a l'aller tant que rien n'est precise.
    vehicule_retour           = models.CharField(max_length=50, blank=True, default="")
    vehicule_matricule_retour = models.CharField(max_length=30, blank=True, default="")
    conducteur_retour         = models.CharField(max_length=100, blank=True, default="")
    nb_places_total   = models.PositiveIntegerField(default=15, blank=True, null=True,
                         help_text="Capacité totale du véhicule pour ce convoi")
    heure_depart      = models.TimeField(null=True, blank=True,
                         help_text="Heure de départ prévue")
    point_rdv         = models.CharField(max_length=200, blank=True,
                         help_text="Point de rendez-vous / embarquement")
    type_voyage       = models.CharField(max_length=20, blank=True, default='individuel',
                         choices=[('individuel','Individuel'),('rotation','Rotation groupe'),
                                  ('urgence','Urgence'),('medical','Médical')])
    notes_admin       = models.TextField(blank=True,
                         help_text="Notes internes admin")

    # ── Workflow de validation (comme une vraie agence : demande -> validation) ──
    VALIDATION_CHOIX = [
        ("en_attente", "En attente de validation"),
        ("valide",     "Validé"),
        ("refuse",     "Refusé"),
    ]
    statut_validation = models.CharField(max_length=15, choices=VALIDATION_CHOIX, default="en_attente")
    valide_par        = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="voyages_valides")
    date_validation   = models.DateTimeField(null=True, blank=True)
    motif_refus       = models.TextField(blank=True, default="")

    # Restaurée : présente dans les migrations historiques (0001/0002) mais
    # avait disparu du modèle sans jamais avoir été retirée proprement —
    # Django voulait supprimer purement et simplement la table d'historique.
    history = HistoricalRecords()

    class Meta:
        ordering = ["-date_depart"]
        verbose_name = "Voyage"

    def __str__(self):
        return f"{self.personnel} - depart {self.date_depart}"

    def partir(self, date_depart=None):
        """Libere la chambre au depart.

        BUG REEL CORRIGE ICI : cette methode ne liberait QUE self.batiment -
        or ce champ n'est JAMAIS renseigne par le flux de creation de voyage
        du Centre de Mobilite (creation de rotation, "rejoindre un convoi",
        demandes validees - aucune de ces voies n'assigne voyage.batiment).
        Consequence concrete signalee : un aller enregistre et meme "parti"
        ne liberait donc RIEN, la chambre restait marquee occupee alors que
        la personne etait en voyage. revenir() (ci-dessous), lui, resout
        deja correctement la VRAIE chambre a restituer via ResidentPrincipal
        (residence principale declaree) avec repli sur self.batiment si
        absent - meme resolution reprise ici a l'identique, pour que depart
        et retour utilisent la meme source de verite.
        """
        from residences.models import OccupationHistory, ResidentPrincipal
        import datetime
        reel = date_depart or datetime.date.today()
        self.date_depart_effective = reel

        rp = None
        if self.personnel_id:
            rp = ResidentPrincipal.objects.filter(personnel_id=self.personnel_id, date_fin__isnull=True).select_related("batiment").first()
        b = rp.batiment if rp else self.batiment
        if b is None and self.personnel_id:
            # Ni residence principale ni chambre sur le voyage : on prend la chambre
            # que la personne occupe reellement (cas courant : logee via Residences).
            from residences.models import Batiment
            b = Batiment.objects.filter(personnel_id=self.personnel_id).first()

        if b is not None and self.personnel_id and b.groupe_chambre:
            # Chambre partagee (ex. B104-A / B104-B) : on libere la place que cette personne occupe REELLEMENT.
            from residences.chambres_partagees import place_occupee_par
            b = place_occupee_par(self.personnel_id, b) or b

        # Ne libere que si la chambre est bien occupee par CETTE personne -
        # jamais l'occupation (potentiellement temporaire) de quelqu'un
        # d'autre, meme si elle est rattachee comme residence principale.
        if b and b.personnel_id == self.personnel_id:
            OccupationHistory.objects.filter(batiment=b, personnel=self.personnel, date_depart__isnull=True).update(
                date_depart=reel, motif_depart="Voyage"
            )
            b.statut = "Libre"
            b.personnel = None
            b.occupant = None
            b.date_arrivee = None
            b.date_depart = None
            b.save()
            # Memorise la chambre liberee pour la restituer au retour
            if not self.batiment_id:
                self.batiment = b
        self.statut = "en_voyage"
        self.save()

    def revenir(self, date_retour=None):
        """
        Reassigne la chambre au retour. Source de verite pour QUELLE
        chambre : la residence principale declaree (ResidentPrincipal),
        si elle existe - sinon repli sur self.batiment (comportement
        historique, pour les voyages anterieurs a l'existence de ce
        systeme). Ne transfere JAMAIS automatiquement un occupant
        temporaire en place - une decision qui deplace quelqu'un d'autre
        doit rester une action explicite de l'admin (via l'ecran
        Hebergement) ; cette methode se contente de RESTITUER si la
        chambre est libre, et de signaler clairement le conflit sinon.

        Renvoie un dict decrivant ce qui s'est passe, pour que
        l'appelant (vue) puisse le remonter a l'utilisateur : jamais
        d'exception silencieuse sur ce point precis.
        """
        import datetime
        from residences.models import OccupationHistory, ResidentPrincipal
        from .trajets import est_camp
        today = date_retour or datetime.date.today()
        # NB : trajet_aller_seul n'est PAS fiable ici - tous les convois sont créés avec
        # cet indicateur à True. Seuls l'origine et la destination décident.
        arrive_au_camp = est_camp(self.destination) and not est_camp(self.origine)
        # « Terminé » = la personne est arrivée à SON LIEU DE DESCENTE. Ce n'est un
        # retour au camp (date de retour effective, chambre restituée) que si ce
        # lieu est le camp.
        self.date_retour_effective = today if arrive_au_camp else None
        self.statut = "retour"
        self.save()

        resultat = {"chambre_restituee": False, "chambre_occupee_par": None, "residence": None}

        if not arrive_au_camp:
            # Trajet aller uniquement (convoi multi-villes) - la
            # destination n'est pas forcement le camp, donc aucune
            # tentative de restitution de chambre. Un eventuel retour
            # au camp doit passer par une nouvelle rotation separee,
            # qui suivra alors le cycle normal.
            return resultat

        if self.personnel_id:      # arrivée au camp = partie de la Guest House (une personne dort à un seul endroit)
            from guesthouse.logement import quitter_guesthouse
            quitter_guesthouse(self.personnel, today, "retour de voyage")

        rp = None
        if self.personnel_id:
            rp = ResidentPrincipal.objects.filter(personnel_id=self.personnel_id, date_fin__isnull=True).select_related("batiment").first()
        b = rp.batiment if rp else self.batiment
        if b is None and self.personnel_id:
            # Voyage cree sans chambre (ex: trajet retour planifie) : derniere chambre
            # liberee par un voyage de cette personne.
            dernier = (OccupationHistory.objects.filter(personnel_id=self.personnel_id, motif_depart="Voyage",
                                                        batiment__isnull=False)
                       .order_by("-date_depart", "-id").first())
            b = dernier.batiment if dernier else None
            if b is None:
                autre = (Voyage.objects.filter(personnel_id=self.personnel_id, batiment__isnull=False)
                         .exclude(pk=self.pk).order_by("-date_depart", "-id").first())
                b = autre.batiment if autre else None

        if b and self.personnel_id and b.groupe_chambre:
            # Chambre partagee : la personne reprend sa place si elle l'occupe encore, sinon la premiere place libre
            # du groupe (2 sur le camp en meme temps, le 3e hors camp).
            from residences.chambres_partagees import place_occupee_par, place_libre
            b = place_occupee_par(self.personnel_id, b) or place_libre(b, preferee=b) or b

        if b:
            resultat["residence"] = b.residence
            # « Réservé » sans occupant = chambre gardée pour sa résidence principale :
            # elle lui est restituée comme une chambre libre.
            if (b.statut in ("Libre", "Réservé") and not b.personnel_id) or b.personnel_id == self.personnel_id:
                deja_logee = b.personnel_id == self.personnel_id
                b.statut = "Occupé"
                b.personnel = self.personnel
                b.occupant = f"{self.personnel.nom} {self.personnel.prenom}"
                b.societe = self.personnel.societe
                b.date_arrivee = today
                # Trajet X -> Camp : date_retour_prevue = « je repars du camp le » -> date
                # de départ de l'hébergement (relance J-1 « Vous partez demain ? »).
                if self.date_retour_prevue and self.date_retour_prevue > today:
                    b.date_depart = self.date_retour_prevue
                b.save()
                if deja_logee and OccupationHistory.objects.filter(batiment=b, personnel=self.personnel, date_depart__isnull=True).exists():
                    return resultat  # déjà logée : pas de doublon d'historique
                OccupationHistory.objects.create(
                    batiment=b, personnel=self.personnel,
                    occupant_nom=f"{self.personnel.nom} {self.personnel.prenom}",
                    societe=self.personnel.societe, date_arrivee=today,
                    enregistre_par_id=None
                )
                resultat["chambre_restituee"] = True
                if rp:
                    self._notifier_retour(self.personnel, f"🏠 Bon retour — votre chambre {b.residence} vous a été restituée.")
            elif b.personnel_id:
                # Chambre occupee par quelqu'un d'autre a l'instant du
                # retour - le droit prioritaire du resident (ResidentPrincipal)
                # reste enregistre tel quel, MAIS le transfert de
                # l'occupant temporaire n'est pas automatique ici.
                resultat["chambre_occupee_par"] = f"{b.personnel.nom} {b.personnel.prenom}"
                self._notifier_retour(self.personnel,
                    f"⚠️ Vous êtes de retour, mais votre résidence principale ({b.residence}) est actuellement occupée par {b.personnel.nom} {b.personnel.prenom}. La gestion signalera une restitution manuelle.")
                self._notifier_admins_conflit(self.personnel, b)

        return resultat

    def _notifier_retour(self, personnel, message):
        try:
            from evenements.models import SimpleNotification
            if personnel and personnel.user:
                SimpleNotification.objects.create(user=personnel.user, personnel=personnel, titre="Centre de mobilité — retour", message=message, type_notif="info")
        except Exception:
            logger.warning("_notifier_retour : échec ignoré (non bloquant)", exc_info=True)

    def _notifier_admins_conflit(self, personnel, batiment):
        try:
            from evenements.models import SimpleNotification
            from django.contrib.auth.models import User
            from accounts.models import Profile
            from accounts.destinataires import comptes_admin
            admins = set(comptes_admin())
            for admin in admins:
                SimpleNotification.objects.create(
                    user=admin, titre="⚠️ Conflit résidence principale au retour",
                    message=f"{personnel.nom} {personnel.prenom} est de retour mais sa chambre {batiment.residence} est occupée par {batiment.personnel.nom} {batiment.personnel.prenom} — restitution manuelle à organiser.",
                    type_notif="alerte",
                )
        except Exception:
            logger.warning("_notifier_admins_conflit : échec ignoré (non bloquant)", exc_info=True)


class EtapeVoyage(models.Model):
    """
    Un tronçon d'itinéraire (comme une vraie agence de voyage : plusieurs
    étapes possibles pour un même voyage — ex: Camp -> Aéroport en bus,
    puis Aéroport -> Abidjan en vol).
    """
    MODES = [
        ("bus",     "🚌 Bus"),
        ("4x4",     "🚙 4x4 / Véhicule tout-terrain"),
        ("avion",   "✈️ Avion"),
        ("bateau",  "⛴️ Bateau"),
        ("a_pied",  "🚶 À pied"),
        ("autre",   "🚐 Autre"),
    ]
    voyage        = models.ForeignKey(Voyage, on_delete=models.CASCADE, related_name="etapes")
    ordre         = models.PositiveIntegerField(default=1)
    SENS_CHOIX = [
        ("aller",  "➡️ Aller"),
        ("retour", "⬅️ Retour"),
        ("interne","🔁 Trajet interne"),
    ]
    sens          = models.CharField(max_length=10, choices=SENS_CHOIX, default="aller",
                     help_text="Aller ou retour — vehicule/conducteur/equipage peuvent differer entre les deux")
    vehicule_flotte = models.ForeignKey("VehiculeFlotte", on_delete=models.SET_NULL, null=True, blank=True,
                     related_name="etapes", help_text="Vehicule du catalogue partage - matricule/photo herites automatiquement")
    conducteur    = models.CharField(max_length=100, blank=True, default="",
                     help_text="Conducteur assigne pour cette etape specifique")
    origine       = models.CharField(max_length=200)
    destination   = models.CharField(max_length=200)
    mode_transport= models.CharField(max_length=15, choices=MODES, default="bus")
    date_etape    = models.DateField()
    heure_depart  = models.TimeField(null=True, blank=True)
    heure_arrivee_prevue = models.TimeField(null=True, blank=True)
    distance_km   = models.DecimalField(max_digits=6, decimal_places=1, null=True, blank=True,
                     help_text="Distance approximative de cette étape en km — pour le plan de gestion de voyage (JMP)")
    pause_fatigue = models.CharField(max_length=50, blank=True, default="",
                     help_text="Gestion de la fatigue du conducteur à cette étape (ex: '15 MIN DE PAUSE', 'N/A') — pour le JMP")
    point_rdv     = models.CharField(max_length=200, blank=True, default="")
    reference     = models.CharField(max_length=100, blank=True, default="",
                     help_text="Numéro de vol, plaque du véhicule, référence de réservation...")
    notes         = models.TextField(blank=True, default="")
    # Justificatif billet d'avion — pour le personnel expatrie (comptabilite/
    # remboursement). Pertinent surtout quand mode_transport="avion".
    billet_fichier = models.TextField(blank=True, default="",
                     help_text="Scan/PDF du billet d'avion en base64 — justificatif pour la comptabilité")
    billet_cout    = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True,
                     help_text="Coût du billet — pour le suivi budgétaire du personnel expatrié")

    class Meta:
        ordering = ["voyage", "ordre"]
        verbose_name = "Étape de voyage"

    def __str__(self):
        return f"Étape {self.ordre} — {self.origine} → {self.destination}"


class EvenementMonteeDescente(models.Model):
    """
    Historique REEL des montees/descentes d'un passager - point metier
    fondamental du document de refonte Centre de Mobilite : une personne
    AFFECTEE a une rotation (Voyage cree) n'est pas automatiquement
    consideree MONTEE. La montee et la descente sont deux evenements
    distincts et horodates, et un passager peut avoir PLUSIEURS segments
    (descend puis remonte plus tard - ex: escale). Ne remplace PAS
    Voyage.origine/destination (qui restent le lieu de montee/descente
    PREVU, editable a l'avance) - ceci est le journal des evenements
    REELLEMENT survenus, dans l'ordre chronologique.

    Rattache a un Voyage (= la participation d'UNE personne a UNE
    rotation, deja le modele existant) plutot qu'a un nouveau modele
    Rotation separe - il n'y a pas de modele Rotation independant dans
    ce projet, rotation_id regroupe deja plusieurs Voyage (confirme par
    l'audit prealable), donc chaque evenement appartient logiquement au
    Voyage (donc a la personne) auquel il se rapporte.
    """
    TYPE_CHOIX = [("montee", "🟢 Montée"), ("descente", "🔴 Descente")]

    voyage = models.ForeignKey(Voyage, on_delete=models.CASCADE, related_name="evenements_montee_descente")
    type_evenement = models.CharField(max_length=10, choices=TYPE_CHOIX)
    lieu = models.CharField(max_length=150)
    date_heure = models.DateTimeField()
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    enregistre_par = models.ForeignKey("auth.User", on_delete=models.SET_NULL, null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["voyage", "date_heure"]
        verbose_name = "Événement montée/descente"

    def __str__(self):
        return f"{self.get_type_evenement_display()} — {self.lieu} ({self.date_heure:%d/%m %H:%M})"

    @staticmethod
    def itineraire_reel(voyage):
        """
        Construit l'itineraire REEL du passager a partir de ses
        evenements montee/descente, en segments (section 23 du
        document) : [{depart, arrivee, lieu_depart, lieu_arrivee}, ...].
        Gere les allers-retours multiples (redescend puis remonte).
        """
        evenements = list(voyage.evenements_montee_descente.order_by("date_heure"))
        segments = []
        montee_en_cours = None
        for e in evenements:
            if e.type_evenement == "montee":
                montee_en_cours = e
            elif e.type_evenement == "descente" and montee_en_cours:
                segments.append({
                    "lieu_depart": montee_en_cours.lieu, "date_heure_depart": montee_en_cours.date_heure,
                    "lieu_arrivee": e.lieu, "date_heure_arrivee": e.date_heure,
                })
                montee_en_cours = None
        return segments


class ItineraireModele(models.Model):
    """
    Itinéraire type réutilisable (ex: "Camp → Abidjan", "Abidjan → Camp") —
    évite de ressaisir manuellement les villes intermédiaires et leurs
    distances/pauses à chaque création de rotation (elles ne changent pas
    d'un voyage à l'autre, seules les heures de départ/véhicule/conducteur
    varient). Purement des DONNÉES éditables (créées/modifiées depuis
    l'écran Centre de Mobilité ou Paramétrage) — jamais une valeur figée
    dans le code, conformément à la règle du projet.
    """
    nom         = models.CharField(max_length=100, help_text="Ex: Camp → Abidjan")
    origine     = models.CharField(max_length=200)
    destination = models.CharField(max_length=200)
    actif       = models.BooleanField(default=True)
    # Jours de la semaine où ce trajet circule (0 = lundi … 6 = dimanche). Vide = tous les jours.
    # Ex. Abidjan → Camp : mardi, jeudi, samedi ; Camp → Abidjan : lundi, mercredi, vendredi.
    jours_voyage = models.JSONField(default=list, blank=True)
    created_at  = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["nom"]
        verbose_name = "Itinéraire modèle"

    def __str__(self):
        return self.nom

    JOURS_NOMS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]

    @staticmethod
    def _est_camp(texte):
        t = (texte or "").lower()
        return "camp" in t or "sango" in t

    @classmethod
    def jours_pour(cls, origine, destination):
        """Jours (0=lundi…) où circule le trajet origine → destination, ou None si libre.
        On retrouve l'itinéraire par son sens (depuis le camp / vers le camp) : « Camp Roxgold Sango → Daloa »
        et « CAMP → ABIDJAN » circulent les mêmes jours."""
        o, d = cls._est_camp(origine), cls._est_camp(destination)
        if o == d:
            return None
        for it in cls.objects.filter(actif=True):
            if cls._est_camp(it.origine) == o and cls._est_camp(it.destination) == d and it.jours_voyage:
                return sorted(int(j) for j in it.jours_voyage)
        # Aucun itinéraire configuré avec des jours (ex. itinéraire créé après la migration 0035,
        # ou jours vidés) : la rotation Abidjan ⇄ Camp garde ses jours par défaut, pas de trajet « libre ».
        autre = destination if o else origine
        if "abidjan" in (autre or "").lower():
            return [0, 2, 4] if o else [1, 3, 5]
        return None

    @classmethod
    def libelle_jours(cls, jours):
        return ", ".join(cls.JOURS_NOMS[j] for j in jours)

    @classmethod
    def verifier_jour(cls, origine, destination, jour):
        """None si le trajet circule ce jour-là, sinon un message d'erreur clair."""
        if not jour:
            return None
        jours = cls.jours_pour(origine, destination)
        if jours is None or jour.weekday() in jours:
            return None
        return (f"Le trajet {origine or '?'} → {destination or '?'} circule le {cls.libelle_jours(jours)} uniquement "
                f"({jour:%d/%m/%Y} est un {cls.JOURS_NOMS[jour.weekday()]}).")

    def villes_descente(self):
        """Villes où un passager peut descendre, dans l'ordre du trajet :
        les étapes (hors ville d'origine), terminées par la destination.
        Même règle que villesDescente() côté frontend (Layout.jsx)."""
        villes, vus = [], {(self.origine or "").strip().lower()}
        for v in [e.ville for e in self.etapes.order_by("ordre")] + [self.destination]:
            v = (v or "").strip()
            if v and v.lower() not in vus:
                villes.append(v)
                vus.add(v.lower())
        return villes

    @classmethod
    def par_defaut_depart_camp(cls):
        """Itinéraire proposé par défaut à un résident qui quitte le camp :
        Camp → Abidjan (créé par la migration 0031), sinon le premier
        itinéraire actif partant du camp."""
        actifs = cls.objects.filter(actif=True)
        return (actifs.filter(origine__iexact="CAMP", destination__iexact="ABIDJAN").first()
                or actifs.filter(origine__icontains="camp").first())


class EtapeItineraireModele(models.Model):
    """Un tronçon (ville intermédiaire) d'un ItineraireModele — sert de
    modèle pour pré-remplir les "villes intermédiaires" d'une rotation
    (tableau "Côte de sécurité de route" du JMP)."""
    itineraire    = models.ForeignKey(ItineraireModele, on_delete=models.CASCADE, related_name="etapes")
    ordre         = models.PositiveIntegerField(default=1)
    ville         = models.CharField(max_length=150)
    distance_km   = models.DecimalField(max_digits=6, decimal_places=1, null=True, blank=True)
    heure_depart  = models.TimeField(null=True, blank=True)
    heure_arrivee = models.TimeField(null=True, blank=True)
    pause_fatigue = models.CharField(max_length=50, blank=True, default="")

    class Meta:
        ordering = ["itineraire", "ordre"]
        verbose_name = "Étape d'itinéraire modèle"

    def __str__(self):
        return f"{self.itineraire.nom} — étape {self.ordre} : {self.ville}"


class TypeVehicule(models.Model):
    """Type (catégorie) de véhicule créable depuis l'écran Réservations ou Paramétrage :
    4x4, bus, ambulance... Les 7 types historiques sont créés par la migration."""
    code   = models.SlugField(max_length=30, unique=True)
    label  = models.CharField(max_length=60)
    icone  = models.CharField(max_length=8, default="🚗")
    ordre  = models.PositiveIntegerField(default=0)
    actif  = models.BooleanField(default=True)

    class Meta:
        ordering = ["ordre", "id"]
        verbose_name = "Type de véhicule"

    def __str__(self):
        return f"{self.icone} {self.label}"


class VehiculeFlotte(models.Model):
    """
    Catalogue des véhicules du camp (partagé, cote serveur) - permet de
    SELECTIONNER un vehicule existant (matricule + photo deja renseignes)
    plutot que de tout ressaisir a chaque rotation. Seul le conducteur
    reste a assigner par voyage (change trop souvent pour etre fixe ici).
    """
    CATEGORIES = [
        ("4x4", "🚙 4x4"), ("pickup", "🛻 Pick-up"), ("minibus", "🚐 Minibus"),
        ("bus", "🚌 Bus"), ("avion", "✈️ Avion"), ("bateau", "⛴️ Bateau"), ("autre", "🚗 Autre"),
    ]
    nom         = models.CharField(max_length=100)
    # Libre : le code d'un TypeVehicule (CATEGORIES ne sert plus que de liste de départ)
    categorie   = models.CharField(max_length=30, default="4x4")
    matricule   = models.CharField(max_length=30, blank=True, default="")
    capacite    = models.PositiveIntegerField(default=7)
    photo       = models.TextField(blank=True, default="")
    actif       = models.BooleanField(default=True)

    class Meta:
        ordering = ["categorie", "nom"]
        verbose_name = "Véhicule de la flotte"

    def __str__(self):
        return f"{self.nom} ({self.matricule})" if self.matricule else self.nom


# ══════════════════════════════════════════════════════════════════
# Suivi en direct d'un convoi (façon Yango) — le conducteur clique
# "Partir" depuis son téléphone, sa position GPS remonte régulièrement,
# et chaque arrêt (pause, dépose, ramassage, incident) est notifié au
# Centre de Mobilité et affiché sur la carte.
#
# Modèles SÉPARÉS de Rotation volontairement : Rotation a un
# HistoricalRecords - y stocker la position créerait une ligne
# d'historique toutes les 15 secondes pendant tout le trajet.
# ══════════════════════════════════════════════════════════════════

class SuiviConvoi(models.Model):
    STATUT_CHOIX = [
        ("en_route", "🚐 En route"),
        ("arret",    "⏸️ À l'arrêt"),
        ("arrive",   "🏁 Arrivé"),
    ]
    rotation = models.OneToOneField(Rotation, on_delete=models.CASCADE, related_name="suivi")
    statut = models.CharField(max_length=10, choices=STATUT_CHOIX, default="en_route", db_index=True)
    depart_at = models.DateTimeField()
    arrivee_at = models.DateTimeField(null=True, blank=True)
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    vitesse_kmh = models.FloatField(null=True, blank=True)
    cap = models.FloatField(null=True, blank=True, help_text="Direction en degrés (0 = nord)")
    position_at = models.DateTimeField(null=True, blank=True)
    nb_passagers_depart = models.PositiveIntegerField(default=0)
    demarre_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    depart_latitude = models.FloatField(null=True, blank=True)
    depart_longitude = models.FloatField(null=True, blank=True)
    precision_m = models.FloatField(null=True, blank=True, help_text="Précision GPS de la dernière position (mètres)")
    # Calculés par le SERVEUR à la clôture (jamais fournis par le client)
    duree_s = models.PositiveIntegerField(null=True, blank=True)
    distance_km = models.FloatField(null=True, blank=True)
    cloture_par = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        verbose_name = "Suivi de convoi"

    def __str__(self):
        return f"Suivi {self.rotation.rotation_id} — {self.statut}"

    def ids_a_bord(self):
        """Voyages actuellement à bord : partis avec le convoi (ou ramassés), moins ceux déposés, dans l'ordre des arrêts."""
        ids = set(Voyage.objects.filter(rotation_id=self.rotation.rotation_id, statut="en_voyage").values_list("id", flat=True))
        for a in self.arrets.order_by("debut", "id"):
            ids -= set(a.deposes.values_list("voyage_id", flat=True))
            ids |= set(a.ramasses.values_list("voyage_id", flat=True))
        return ids

    def nb_a_bord(self):
        """Passagers à bord : partis avec le convoi + ramassés en route − déposés."""
        return len(self.ids_a_bord())


class PositionConvoi(models.Model):
    """Trace GPS (pour dessiner le trajet parcouru sur la carte)."""
    suivi = models.ForeignKey(SuiviConvoi, on_delete=models.CASCADE, related_name="positions")
    latitude = models.FloatField()
    longitude = models.FloatField()
    vitesse_kmh = models.FloatField(null=True, blank=True)
    precision_m = models.FloatField(null=True, blank=True)
    date_heure = models.DateTimeField(db_index=True)
    # Identifiant généré par le téléphone : un renvoi après perte de réseau ne crée pas de doublon.
    client_id = models.CharField(max_length=40, blank=True, default="")

    class Meta:
        ordering = ["suivi", "date_heure"]
        constraints = [
            models.UniqueConstraint(fields=["suivi", "client_id"], condition=~models.Q(client_id=""), name="position_convoi_client_unique"),
        ]


class ArretConvoi(models.Model):
    TYPE_CHOIX = [
        ("pause",     "☕ Pause"),
        ("depose",    "⬇️ Dépose passagers"),
        ("ramassage", "⬆️ Ramassage"),
        ("controle",  "🛂 Contrôle / barrage"),
        ("carburant", "⛽ Carburant"),
        ("incident",  "⚠️ Incident / panne"),
    ]
    suivi = models.ForeignKey(SuiviConvoi, on_delete=models.CASCADE, related_name="arrets")
    type_arret = models.CharField(max_length=12, choices=TYPE_CHOIX, default="pause")
    lieu = models.CharField(max_length=150, blank=True, default="")
    note = models.CharField(max_length=300, blank=True, default="")
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    debut = models.DateTimeField()
    fin = models.DateTimeField(null=True, blank=True)
    nb_a_bord = models.PositiveIntegerField(default=0, help_text="Passagers à bord APRÈS cet arrêt")

    class Meta:
        ordering = ["suivi", "debut"]

    def __str__(self):
        return f"{self.get_type_arret_display()} — {self.lieu or '?'}"


class DeposeArret(models.Model):
    """Passager déposé lors d'un arrêt (lié à son Voyage)."""
    arret = models.ForeignKey(ArretConvoi, on_delete=models.CASCADE, related_name="deposes")
    voyage = models.ForeignKey(Voyage, on_delete=models.CASCADE, related_name="deposes_convoi")

    class Meta:
        unique_together = [["arret", "voyage"]]


class RamasseArret(models.Model):
    """Passager qui monte (ramassage) lors d'un arrêt — pendant de DeposeArret."""
    arret = models.ForeignKey(ArretConvoi, on_delete=models.CASCADE, related_name="ramasses")
    voyage = models.ForeignKey(Voyage, on_delete=models.CASCADE, related_name="ramasses_convoi")

    class Meta:
        unique_together = [["arret", "voyage"]]
