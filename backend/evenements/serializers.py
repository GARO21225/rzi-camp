from rest_framework import serializers
from .models import Evenement, Notification, AlerteCampus, QREvenement, GroupeDiffusion

MAX_BOISSONS_PAR_QR = 50   # boissons (= scans) par QR / ticket

class GroupeDiffusionSerializer(serializers.ModelSerializer):
    nb_personnes = serializers.SerializerMethodField()
    class Meta:
        model = GroupeDiffusion
        fields = ["id","nom","description","uniquement_residents_actifs","filtre_societe","filtre_type_personnel","est_defaut","categories","date_creation","nb_personnes"]
    def get_nb_personnes(self, obj):
        # fiches Personnel ciblées (avec ou sans compte) + comptes ajoutés par catégorie (« admin »)
        fiches = obj.personnel_cible()
        comptes = set(fiches.exclude(user__isnull=True).values_list("user_id", flat=True))
        extra = set(obj.comptes_supplementaires().values_list("id", flat=True)) - comptes
        return fiches.count() + len(extra)

class EvenementSerializer(serializers.ModelSerializer):
    type_label = serializers.SerializerMethodField()
    statut_label = serializers.SerializerMethodField()
    nb_notifies = serializers.SerializerMethodField()
    cree_par_nom = serializers.SerializerMethodField()
    groupe_diffusion_nom = serializers.CharField(source="groupe_diffusion.nom", read_only=True, default=None)
    nb_qr_generes = serializers.SerializerMethodField()
    nb_qr_scannes = serializers.SerializerMethodField()
    nb_boissons_servies = serializers.SerializerMethodField()
    # L'image n'est plus renvoyée en base64 dans les listes (trop lourd sur mobile) : adresse à la place.
    image_url = serializers.SerializerMethodField()
    def get_image_url(self, obj):
        return obj.chemin_image()
    # « scanneurs » (noms) : admins seulement ; chacun sait seulement s'il peut scanner lui-même.
    peut_scanner = serializers.SerializerMethodField()
    nb_scanneurs = serializers.SerializerMethodField()
    def get_peut_scanner(self, obj):
        from .scanneurs import peut_scanner
        requete = self.context.get("request")
        return bool(requete and peut_scanner(requete.user, obj))
    def get_nb_scanneurs(self, obj):
        return len(obj.scanneurs.all())   # préchargés dans la liste (prefetch_related)
    class Meta:
        model = Evenement
        fields = ["id","titre","description","type_event","type_label","statut","statut_label","date_debut","date_fin","lieu","image_base64","image_url","obligatoire","qr_requis","boissons_par_qr","boissons_categories","delai_entre_scans","propose_boisson","envoyer_sms","groupe_diffusion","groupe_diffusion_nom","cree_par","cree_par_nom","date_creation","nb_notifies","nb_qr_generes","nb_qr_scannes","nb_boissons_servies","peut_scanner","nb_scanneurs"]
        read_only_fields = ["cree_par","date_creation"]
        extra_kwargs = {"image_base64": {"write_only": True, "required": False}}
    def validate_image_base64(self, v):
        v = (v or "").strip()
        if v.startswith("data:"):
            v = v.split(",", 1)[-1]
        if len(v) > 2_500_000:   # ~1,8 Mo : l'appli réduit l'image avant l'envoi
            raise serializers.ValidationError("Image trop lourde (max ~1,8 Mo).")
        return v
    def get_nb_qr_generes(self, obj):
        return obj.qr_codes.count() if obj.qr_requis else None
    def get_nb_qr_scannes(self, obj):
        return obj.qr_codes.filter(utilise=True).count() if obj.qr_requis else None
    def get_nb_boissons_servies(self, obj):
        annote = getattr(obj, "nb_boissons_annot", None)   # liste : sous-requête, 0 requête de plus
        if annote is not None:
            return annote
        from django.db.models import Sum
        return obj.qr_codes.aggregate(n=Sum("nb_scans"))["n"] or 0
    def validate_boissons_categories(self, v):
        if v in (None, ""):
            return {}
        if not isinstance(v, dict):
            raise serializers.ValidationError("Format attendu : {catégorie: nombre}.")
        propres = {}
        for c, n in v.items():
            if c not in dict(QREvenement.BOISSON_CHOICES):
                raise serializers.ValidationError(f"Catégorie inconnue : {c}.")
            if n in (None, "", 0, "0"):
                continue   # vide = réglage général
            try:
                n = int(n)
            except (TypeError, ValueError):
                raise serializers.ValidationError("Nombre de boissons invalide.")
            if not 1 <= n <= MAX_BOISSONS_PAR_QR:
                raise serializers.ValidationError(f"Entre 1 et {MAX_BOISSONS_PAR_QR} boissons par QR.")
            propres[c] = n
        return propres
    def validate_delai_entre_scans(self, v):
        if v is None or v < 0 or v > 3600:
            raise serializers.ValidationError("Délai entre 0 et 3600 secondes.")
        return v
    def validate_boissons_par_qr(self, v):
        if v is None or v < 1 or v > MAX_BOISSONS_PAR_QR:
            raise serializers.ValidationError(f"Entre 1 et {MAX_BOISSONS_PAR_QR} boissons par QR.")
        return v
    def get_type_label(self,obj): return dict(Evenement.TYPE_CHOICES).get(obj.type_event,obj.type_event)
    def get_statut_label(self,obj): return dict(Evenement.STATUT).get(obj.statut,obj.statut)
    def get_nb_notifies(self,obj):
        # Utilise l'annotation du queryset si présente (1 requête au lieu de N)
        annotated = getattr(obj, 'nb_notifies_annot', None)
        if annotated is not None: return annotated
        return obj.notifications.count()
    def get_cree_par_nom(self,obj):
        # select_related('cree_par') sur le queryset évite la requête supplémentaire ici
        if not obj.cree_par: return "—"
        return obj.cree_par.get_full_name() or obj.cree_par.username
    def create(self,validated_data):
        validated_data["cree_par"] = self.context["request"].user
        return super().create(validated_data)

class NotificationSerializer(serializers.ModelSerializer):
    evenement_titre = serializers.CharField(source="evenement.titre",read_only=True)
    evenement_type = serializers.CharField(source="evenement.type_event",read_only=True)
    evenement_date = serializers.DateTimeField(source="evenement.date_debut",read_only=True)
    evenement_lieu = serializers.CharField(source="evenement.lieu",read_only=True)
    class Meta:
        model = Notification
        fields = ["id","evenement","evenement_titre","evenement_type","evenement_date","evenement_lieu","lu","date_lecture","date_envoi"]

class AlerteSerializer(serializers.ModelSerializer):
    class Meta:
        model = AlerteCampus
        fields = "__all__"
        read_only_fields = ["cree_par","date_creation"]
    def create(self,validated_data):
        validated_data["cree_par"] = self.context["request"].user
        return super().create(validated_data)

class QREvenementSerializer(serializers.ModelSerializer):
    personnel_nom = serializers.SerializerMethodField()
    evenement_titre = serializers.CharField(source="evenement.titre", read_only=True)
    preference_boisson_label = serializers.CharField(source="get_preference_boisson_display", read_only=True)
    boissons_total = serializers.IntegerField(read_only=True)
    boissons_restantes = serializers.IntegerField(read_only=True)
    class Meta:
        model = QREvenement
        fields = ["id","evenement","evenement_titre","personnel","personnel_nom","token","preference_boisson","preference_boisson_label","cree_le","utilise","utilise_le",
                  "nb_scans","dernier_scan_le","boissons_total","boissons_restantes"]
        read_only_fields = ["token","utilise","utilise_le","nb_scans","dernier_scan_le"]
    def get_personnel_nom(self, obj):
        return f"{obj.personnel.nom} {obj.personnel.prenom}" if obj.personnel else "—"
