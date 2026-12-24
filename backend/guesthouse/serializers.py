from rest_framework import serializers
from rzi_camp.allegement import Libelle

from .models import AppartementGH, BatimentGH, NiveauGH, OccupationGH, PieceGH, TypePieceGH

CHAMPS_GEOMETRIE = ("geometrie", "ref_modele_3d")


def _liste_equipements(v):
    if v in (None, ""):
        return []
    if isinstance(v, str):
        v = [x.strip() for x in v.replace(";", ",").split(",")]
    if not isinstance(v, list):
        raise serializers.ValidationError("Liste d'équipements attendue.")
    return [str(x).strip()[:80] for x in v if str(x).strip()][:60]


def valider_geometrie(g):
    """Rectangle {x, y, largeur, profondeur} en mètres (repère du niveau / de l'appartement)."""
    if g in (None, "", {}):
        return None
    if not isinstance(g, dict):
        raise serializers.ValidationError("Géométrie : objet {x, y, largeur, profondeur} attendu.")
    out = {}
    for k in ("x", "y", "largeur", "profondeur"):
        try:
            out[k] = round(float(g.get(k)), 2)
        except (TypeError, ValueError):
            raise serializers.ValidationError(f"Géométrie : « {k} » doit être un nombre (mètres).")
    if out["largeur"] <= 0 or out["profondeur"] <= 0 or out["largeur"] > 500 or out["profondeur"] > 500:
        raise serializers.ValidationError("Géométrie : largeur et profondeur entre 0 et 500 m.")
    if abs(out["x"]) > 1000 or abs(out["y"]) > 1000:
        raise serializers.ValidationError("Géométrie : position hors limites (±1000 m).")
    return out


class TypePieceGHSerializer(serializers.ModelSerializer):
    class Meta:
        model = TypePieceGH
        fields = ["id", "code", "label", "icone", "couleur", "est_chambre", "ordre", "actif"]


class NiveauGHSerializer(serializers.ModelSerializer):
    nb_appartements = serializers.SerializerMethodField()

    class Meta:
        model = NiveauGH
        fields = ["id", "batiment", "numero", "nom", "altitude_m", "hauteur_m", "nb_appartements"]

    def get_nb_appartements(self, obj):
        return obj.appartements.filter(actif=True).count()

    def validate_hauteur_m(self, v):
        if v is None or v <= 0 or v > 20:
            raise serializers.ValidationError("Hauteur entre 0 et 20 m.")
        return v


class BatimentGHSerializer(serializers.ModelSerializer):
    a_modele_3d = serializers.SerializerMethodField()

    class Meta:
        model = BatimentGH
        fields = ["id", "code", "nom", "description", "nb_niveaux_prevus", "latitude", "longitude", "altitude_m",
                  "rotation_deg", "largeur_m", "profondeur_m", "emprise_geojson", "crs_modele",
                  "modele_3d_format", "a_modele_3d", "actif", "date_creation"]
        # Le géoréférencement et le modèle 3D relèvent de la MODÉLISATION (action « geometrie » / « modele »).
        read_only_fields = ["latitude", "longitude", "altitude_m", "rotation_deg", "largeur_m", "profondeur_m",
                            "emprise_geojson", "crs_modele", "modele_3d_format", "date_creation"]

    def get_a_modele_3d(self, obj):
        return bool(obj.modele_3d)


class _EspaceSerializer(serializers.ModelSerializer):
    def validate_equipements(self, v):
        return _liste_equipements(v)

    def validate_code(self, v):
        v = (v or "").strip().upper()
        if not v:
            raise serializers.ValidationError("Identifiant obligatoire.")
        # Le code sert aussi d'identifiant de maintenance : unique entre appartements ET pièces.
        autre = PieceGH if self.Meta.model is AppartementGH else AppartementGH
        if autre.objects.filter(code__iexact=v).exists():
            raise serializers.ValidationError("Cet identifiant est déjà utilisé par un autre espace.")
        return v


class AppartementGHSerializer(_EspaceSerializer):
    niveau_numero = serializers.IntegerField(source="niveau.numero", read_only=True)
    batiment = serializers.IntegerField(source="niveau.batiment_id", read_only=True)
    nb_pieces = serializers.SerializerMethodField()
    # Capacité = nombre de chambres (une personne par chambre) — calculée, jamais saisie.
    capacite = serializers.IntegerField(read_only=True)

    class Meta:
        model = AppartementGH
        fields = ["id", "niveau", "niveau_numero", "batiment", "code", "nom", "surface_m2", "capacite", "description",
                  "equipements", "etat", "geometrie", "ref_modele_3d", "actif", "nb_pieces", "date_creation"]
        read_only_fields = ["geometrie", "ref_modele_3d", "actif", "date_creation"]

    def get_nb_pieces(self, obj):
        return obj.pieces.filter(actif=True).count()


class PieceGHSerializer(_EspaceSerializer):
    type_label = serializers.CharField(source="type_piece.label", read_only=True)
    type_icone = serializers.CharField(source="type_piece.icone", read_only=True)
    est_chambre = serializers.BooleanField(source="type_piece.est_chambre", read_only=True)

    class Meta:
        model = PieceGH
        fields = ["id", "appartement", "type_piece", "type_label", "type_icone", "est_chambre", "code", "nom", "surface_m2",
                  "description", "equipements", "etat", "geometrie", "ref_modele_3d", "actif",
                  "date_creation"]
        read_only_fields = ["geometrie", "ref_modele_3d", "actif", "date_creation"]


class OccupationGHSerializer(serializers.ModelSerializer):
    appartement_code = serializers.CharField(source="appartement.code", read_only=True)
    piece_code = serializers.CharField(source="piece.code", read_only=True, default="")
    personnel_societe = serializers.CharField(source="personnel.societe", read_only=True, default="")
    type_resident_label = Libelle("type_resident")

    class Meta:
        model = OccupationGH
        fields = ["id", "appartement", "appartement_code", "piece", "piece_code", "personnel", "occupant_nom",
                  "personnel_societe", "demande", "type_resident", "type_resident_label",
                  "date_arrivee", "date_depart", "provenance", "heure_arrivee",
                  "vol_arrivee_numero", "vol_arrivee_date", "vol_depart_numero", "vol_depart_date", "vol_depart_heure", "vers", "heure_depart", "statut", "preparee", "preparee_le",
                  "notes", "date_creation"]
        read_only_fields = ["preparee", "preparee_le", "date_creation"]
        extra_kwargs = {"appartement": {"required": False}}

    def validate(self, attrs):
        inst = self.instance
        arr = attrs.get("date_arrivee", getattr(inst, "date_arrivee", None))
        dep = attrs.get("date_depart", getattr(inst, "date_depart", None))
        if arr and dep and dep < arr:
            raise serializers.ValidationError("La date de départ ne peut pas précéder la date d'arrivée.")
        val = lambda k: attrs.get(k, getattr(inst, k, None))
        if arr and val("vol_arrivee_date") and val("vol_arrivee_date") > arr and "vol_arrivee_date" in attrs:
            raise serializers.ValidationError("Le billet d'arrivée est daté après l'arrivée à la Guest House.")
        if dep and val("vers") == "aeroport" and val("vol_depart_date") and {"vol_depart_date", "vol_depart_heure", "date_depart", "heure_depart"} & set(attrs):
            h, hv = val("heure_depart"), val("vol_depart_heure")
            if dep > val("vol_depart_date") or (dep == val("vol_depart_date") and h and hv and h >= hv):
                raise serializers.ValidationError(f"Le départ de la Guest House doit précéder l'embarquement ({val('vol_depart_date'):%d/%m/%Y}{f' à {hv:%H:%M}' if hv else ''}).")
        type_r = attrs.get("type_resident", getattr(inst, "type_resident", ""))
        if type_r == "transitoire" and not dep and (not inst or "type_resident" in attrs or "date_depart" in attrs):
            raise serializers.ValidationError("Un résident transitoire est de passage : indiquez sa date de départ.")
        piece = attrs.get("piece", getattr(inst, "piece", None))
        # On ne loge que dans une CHAMBRE (une personne par chambre) : l'appartement découle de la chambre.
        if inst and inst.hotel:      # hôtel : pas de chambre ici (création et contrôles : guesthouse/hotels.py)
            return attrs
        if not piece:
            raise serializers.ValidationError("Choisissez la chambre : on loge uniquement dans les chambres.")
        if not piece.type_piece.est_chambre:
            raise serializers.ValidationError(f"{piece.code} n'est pas une chambre : on ne peut pas y loger quelqu'un.")
        if not piece.actif:
            raise serializers.ValidationError(f"La chambre {piece.code} est retirée du parc.")
        apt = piece.appartement
        attrs["appartement"] = apt
        if apt and not apt.actif:
            raise serializers.ValidationError("Cet appartement est retiré du parc.")
        pers = attrs.get("personnel", getattr(inst, "personnel", None))
        nom = attrs.get("occupant_nom", getattr(inst, "occupant_nom", ""))
        if not pers and not (nom or "").strip():
            raise serializers.ValidationError("Indiquez la personne (fiche du personnel ou nom).")
        if pers and not (nom or "").strip():
            attrs["occupant_nom"] = f"{pers.prenom} {pers.nom}".strip()
        statut = attrs.get("statut", getattr(inst, "statut", "prevue"))
        if inst and statut != inst.statut and statut in ("en_cours", "terminee"):
            raise serializers.ValidationError("Utilisez « Arrivé » ou « Parti » : la date réelle est enregistrée avec le changement.")
        if statut == "en_cours" and pers:
            from .sejours import deja_en_sejour
            autre = deja_en_sejour(pers.pk, inst.pk if inst else None)
            if autre:
                raise serializers.ValidationError(f"{pers.prenom} {pers.nom} loge déjà dans la chambre {autre.piece.code if autre.piece else '—'} : confirmez d'abord son départ.")
        if apt and arr and statut in ("prevue", "en_cours"):
            self._controle_capacite(apt, piece, arr, dep, inst)
            from .residents_permanents import controler, refus_declaration
            if type_r == "permanent" and pers and (not inst or {"type_resident", "piece", "personnel"} & set(attrs)):
                refus = refus_declaration(piece, pers.pk)
                if refus:
                    raise serializers.ValidationError(refus)
            if not inst or piece.pk != inst.piece_id:      # chambre d'un résident permanent absent : à confirmer, comme au camp
                controler(piece, pers.pk if pers else None, dep, self.initial_data.get("ignorer_conflit_residence", False))
        return attrs

    @staticmethod
    def _controle_capacite(apt, piece, arr, dep, inst):
        """Pas de surréservation : une chambre = une personne sur une période donnée."""
        from django.utils import timezone
        from .sejours import q_chevauche
        qs = OccupationGH.objects.filter(q_chevauche(arr, dep), piece=piece)
        if inst:
            qs = qs.exclude(pk=inst.pk)
        autre = qs.first()
        if autre and autre.date_depart and autre.date_depart < min(arr, timezone.localdate()):
            raise serializers.ValidationError(
                f"{autre.occupant_nom} devait quitter la chambre {piece.code} le {autre.date_depart:%d/%m/%Y} : confirmez d'abord son départ.")
        if autre:
            raise serializers.ValidationError(
                f"La chambre {piece.code} est déjà attribuée à {autre.occupant_nom} sur ces dates.")


class Nombre(serializers.DecimalField):
    """Decimal en base, NOMBRE dans la réponse (12, 2.5) : l'écran calcule avec."""

    def __init__(self, decimales=3, **kw):
        super().__init__(max_digits=14, decimal_places=decimales, **kw)

    def to_representation(self, value):
        from .warehouse import nombre
        return nombre(value)


def par_emplacement(article):
    from .warehouse import nombre
    return [{"id": x.emplacement_id, "nom": x.emplacement.nom, "quantite": nombre(x.quantite)} for x in article.par_emplacement.all() if x.quantite]


class EmplacementStockGHSerializer(serializers.ModelSerializer):
    nb_articles = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        from .models import EmplacementStockGH
        model = EmplacementStockGH
        fields = ["id", "nom", "description", "principal", "actif", "nb_articles"]
        read_only_fields = ["principal"]

    def validate_nom(self, v):
        from .import_tableau import normaliser
        for x in self.Meta.model.objects.exclude(pk=getattr(self.instance, "pk", None)):
            if normaliser(x.nom) == normaliser(v):
                raise serializers.ValidationError(f"« {x.nom} » existe déjà{'' if x.actif else ', retiré de la liste : remettez-le plutôt'}.")
        return v

    def validate_actif(self, v):
        if not v and self.instance:
            if self.instance.principal:
                raise serializers.ValidationError("L'emplacement principal ne se retire pas. Vous pouvez le renommer.")
            if self.instance.biens.exists():
                raise serializers.ValidationError("Des objets suivis à l'unité sont rangés ici : déplacez-les d'abord.")
            if self.instance.stocks.filter(quantite__gt=0).exists():
                raise serializers.ValidationError("Il reste du stock ici : transférez-le d'abord vers un autre emplacement.")
        return v


class ConditionnementGHSerializer(serializers.ModelSerializer):
    quantite = Nombre(min_value=0)

    class Meta:
        from .models import ConditionnementGH
        model = ConditionnementGH
        fields = ["id", "nom", "quantite", "achat"]


class ArticleStockGHSerializer(serializers.ModelSerializer):
    conditionnements = ConditionnementGHSerializer(many=True, required=False)
    emplacements = serializers.SerializerMethodField()
    seuil_alerte = Nombre(min_value=0, max_value=1_000_000, required=False)
    stock = Nombre(read_only=True)
    stock_bas = serializers.SerializerMethodField()
    inutilisable = serializers.SerializerMethodField()
    suivis = serializers.SerializerMethodField(help_text="Pièces suivies à l'unité : {total, disponibles}, en plus du stock compté")
    nb_mouvements = serializers.IntegerField(read_only=True, default=0)
    dernier_mouvement = serializers.DateTimeField(read_only=True, default=None)
    dernier_prix = Nombre(2, read_only=True, default=None)
    dernier_fournisseur = serializers.CharField(read_only=True, default=None)
    sorties_30j = Nombre(read_only=True, default=0)
    reserve = serializers.SerializerMethodField()
    stock_cible = Nombre(min_value=0, max_value=1_000_000, required=False)
    fournisseur_habituel_nom = serializers.CharField(source="fournisseur_habituel.nom", read_only=True, default="")
    famille = serializers.SerializerMethodField()
    en_commande = serializers.SerializerMethodField()
    cmp = Nombre(2, read_only=True, help_text="Coût moyen pondéré ; vide = aucun prix connu")
    valeur = serializers.SerializerMethodField()

    class Meta:
        from .models import ArticleStockGH
        model = ArticleStockGH
        fields = ["id", "code", "nom", "categorie", "unite", "fractionnable", "reference", "seuil_alerte", "stock", "stock_bas", "description",
                  "actif", "date_creation", "nb_mouvements", "dernier_mouvement", "dernier_prix", "dernier_fournisseur", "sorties_30j", "reserve",
                  "emplacement", "emplacements", "conditionnements", "stock_cible", "delai_appro", "fournisseur_habituel", "fournisseur_habituel_nom", "famille", "en_commande", "cmp", "valeur", "suivis", "par_lot", "alerte_peremption", "conservation", "inutilisable"]
        # le stock ne change QUE par un mouvement (guesthouse/warehouse.py) ; stock initial : voir la vue
        read_only_fields = ["code", "date_creation"]

    def get_reserve(self, a):
        """Validé pas encore remis (demandes_stock.reserves), calculé une fois par la vue."""
        from .warehouse import nombre
        return nombre(self.context.get("reserves", {}).get(a.pk, 0))

    def get_en_commande(self, a):
        """Commandé, pas encore clôturé (achats.en_commande), calculé une fois par la vue."""
        from .warehouse import nombre
        return nombre(self.context.get("en_commande", {}).get(a.pk, 0))

    def get_inutilisable(self, a):
        """Quantité périmée ou isolée : encore là, mais ne se consomme plus."""
        from .warehouse import nombre
        return nombre(self.context.get("inutilisables", {}).get(a.pk, 0))

    def validate_par_lot(self, v):
        if not v and self.instance and self.instance.par_lot:
            from .lots import quantites
            if any(q for q in quantites([self.instance.pk]).values()):
                raise serializers.ValidationError("Il reste des lots en stock : le suivi par lot ne s'arrête pas maintenant.")
        return v

    def get_suivis(self, a):
        return self.context.get("suivis", {}).get(a.pk)

    def get_stock_bas(self, a):
        """Le stock compté plus les pièces suivies disponibles en magasin."""
        return a.seuil_alerte > 0 and a.stock - self.context.get("inutilisables", {}).get(a.pk, 0) + (self.get_suivis(a) or {}).get("disponibles", 0) <= a.seuil_alerte

    def get_valeur(self, a):
        return None if a.cmp is None else round(a.stock * a.cmp)

    def get_famille(self, a):
        return self.context.get("familles", {}).get(a.categorie.lower(), "")

    def validate_fournisseur_habituel(self, f):
        if f and not f.actif and f.pk != getattr(self.instance, "fournisseur_habituel_id", None):
            raise serializers.ValidationError(f"« {f.nom} » est retiré de la liste des fournisseurs.")
        return f

    def get_emplacements(self, a):
        return par_emplacement(a)

    def validate_unite(self, v):
        """« Bouteilles » saisi alors que « bouteille » existe : on garde l'écriture existante (sinon les listes se dédoublent)."""
        from .warehouse import UNITES_PAR_DEFAUT, meme_unite
        v = (v or "").strip() or "unité"
        if self.instance and meme_unite(v, self.instance.unite):
            return self.instance.unite
        connues = [*self.Meta.model.objects.order_by().values_list("unite", flat=True).distinct(), *UNITES_PAR_DEFAUT]
        return next((u for u in connues if u and meme_unite(u, v, strict=True)), v)

    def _poser_conditionnements(self, art, lignes):
        from .models import ConditionnementGH
        ids = {x.get("id") for x in self.initial_data.get("conditionnements") or [] if isinstance(x, dict)}
        actuels = {c.pk: c for c in art.conditionnements.all()}
        for pk, c in actuels.items():
            if pk not in ids:
                c.delete()
        for brut, l in zip(self.initial_data["conditionnements"], lignes):
            c = actuels.get(brut.get("id")) or ConditionnementGH(article=art)
            if (c.nom, c.quantite, c.achat) != (l["nom"], l["quantite"], l.get("achat", c.achat)):
                c.nom, c.quantite, c.achat = l["nom"], l["quantite"], l.get("achat", c.achat)
                c.save()

    def create(self, d):
        lignes = d.pop("conditionnements", None)
        art = super().create(d)
        if lignes:
            self._poser_conditionnements(art, lignes)
        return art

    def update(self, art, d):
        lignes = d.pop("conditionnements", None)
        art = super().update(art, d)
        if lignes is not None:
            self._poser_conditionnements(art, lignes)
            art = type(art).objects.get(pk=art.pk)
        return art

    def validate_nom(self, v):
        v = (v or "").strip()
        if not v:
            raise serializers.ValidationError("Nom obligatoire.")
        return v

    def validate(self, d):
        """Doublons (nom, référence) refusés ; nom ressemblant signalé, à confirmer. L'unité ne change plus après le
        premier mouvement : l'historique deviendrait faux (10 pièces relues comme 10 cartons)."""
        from difflib import SequenceMatcher
        from .import_tableau import normaliser
        a, autres = self.instance, self.Meta.model.objects.all()
        from .warehouse import meme_unite
        unite, fractionnable, vus = d.get("unite", a.unite if a else "unité"), d.get("fractionnable", a.fractionnable if a else False), []
        for c in d.get("conditionnements") or []:
            c["nom"] = c["nom"].strip()
            if c["quantite"] <= 0 or c["quantite"] == 1:
                raise serializers.ValidationError({"conditionnements": f"Indiquez combien de « {unite} » contient 1 {c['nom']}."})
            if c["quantite"] != int(c["quantite"]) and not fractionnable:
                raise serializers.ValidationError({"conditionnements": f"1 {c['nom']} doit contenir un nombre entier de « {unite} »."})
            if meme_unite(c["nom"], unite, strict=True) or any(meme_unite(c["nom"], v, strict=True) for v in vus):
                raise serializers.ValidationError({"conditionnements": f"« {c['nom']} » est déjà utilisé pour cet article."})
            vus.append(c["nom"])
        if sum(bool(c.get("achat")) for c in d.get("conditionnements") or []) > 1:
            raise serializers.ValidationError({"conditionnements": "Une seule unité d'achat habituelle par article."})
        cible, seuil = d.get("stock_cible", a.stock_cible if a else 0), d.get("seuil_alerte", a.seuil_alerte if a else 0)
        if cible and cible < seuil:
            raise serializers.ValidationError({"stock_cible": "Le stock cible doit être au moins égal au seuil d'alerte."})
        e = d.get("emplacement")
        if e and not e.actif and (not a or a.emplacement_id != e.pk):
            raise serializers.ValidationError({"emplacement": f"« {e.nom} » n'est plus utilisé."})
        if a:
            autres = autres.exclude(pk=a.pk)
            if "unite" in d and d["unite"] != a.unite and a.mouvements.exists():
                raise serializers.ValidationError({"unite": f"L'unité reste « {a.unite} » : cet article a déjà des mouvements. Créez un nouvel article pour une autre unité."})
            if d.get("fractionnable") is False and a.stock != int(a.stock):
                raise serializers.ValidationError({"fractionnable": "Le stock actuel n'est pas un nombre entier."})
        ref = (d.get("reference") or "").strip()
        if ref and (not a or ref.lower() != a.reference.lower()):
            x = autres.filter(reference__iexact=ref).first()
            if x:
                raise serializers.ValidationError({"reference": f"Cette référence est déjà celle de « {x.nom} » ({x.code})."})
        if "nom" in d and (not a or normaliser(d["nom"]) != normaliser(a.nom)):
            n, proches = normaliser(d["nom"]), []
            for x in autres.only("nom", "code", "actif"):
                m = normaliser(x.nom)
                if m == n:
                    raise serializers.ValidationError({"nom": f"« {x.nom} » existe déjà ({x.code}{'' if x.actif else ', retiré du catalogue : remettez-le plutôt'})."})
                if SequenceMatcher(None, m, n).ratio() >= 0.86:
                    proches.append(f"{x.nom} ({x.code})")
            if proches and str(self.initial_data.get("confirmer_doublon")).lower() not in ("1", "true"):
                raise serializers.ValidationError({"doublons": proches[:5]})
        return d


class MouvementStockGHSerializer(serializers.ModelSerializer):
    article_nom = serializers.CharField(source="article.nom", read_only=True)
    article_unite = serializers.CharField(source="article.unite", read_only=True)
    type_label = Libelle("type_mouvement")
    motif_label = Libelle("motif")
    quantite = Nombre(read_only=True)
    stock_avant = Nombre(read_only=True)
    stock_apres = Nombre(read_only=True)
    prix_unitaire, cout_unitaire, cmp_apres = (Nombre(2, read_only=True) for _ in range(3))
    numero = serializers.CharField(read_only=True)
    annule = serializers.SerializerMethodField()
    annule_de = serializers.CharField(source="annule_de.numero", read_only=True, default=None)

    emplacement_nom = serializers.CharField(source="emplacement.nom", read_only=True, default="")
    emplacement_apres, conditionnement_nb, conditionnement_quantite, montant = (Nombre(n, read_only=True) for n in (3, 3, 3, 2))
    lot_code = serializers.CharField(source="lot.code", read_only=True, default="")
    peremption = serializers.DateField(source="lot.peremption", read_only=True, default=None)
    vers = serializers.SerializerMethodField(help_text="Transfert : l'autre emplacement")

    def get_vers(self, m):
        if m.type_mouvement != "transfert":
            return None
        autre = m.transfert_de if m.transfert_de_id else getattr(m, "transfert_vers", None)
        return autre.emplacement.nom if autre else None

    def get_annule(self, m):
        return hasattr(m, "annulation")

    class Meta:
        from .models import MouvementStockGH
        model = MouvementStockGH
        fields = ["id", "article", "article_nom", "article_unite", "type_mouvement", "type_label", "motif", "motif_label",
                  "quantite", "stock_avant", "stock_apres", "prix_unitaire", "cout_unitaire", "cmp_apres", "lot", "lot_code", "peremption", "fournisseur", "reference", "destination",
                  "emplacement", "emplacement_nom", "emplacement_apres", "vers", "conditionnement", "conditionnement_nb", "conditionnement_quantite", "montant",
                  "commentaire", "date", "date_reelle", "date_reprise", "numero", "annule", "annule_de", "par_nom"]
