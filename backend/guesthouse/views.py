"""API Guest House (15/12/2026) — réservée au Super Admin et à l'Admin Guest House."""
import datetime
import logging
import math
import os

from django.db import transaction
from django.db.models import ProtectedError, Q
from django.http import FileResponse
from django.utils import timezone
from rest_framework import permissions, serializers, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response

from accounts.perimetres import est_admin_guesthouse

from . import structure
from .etats import INCIDENT_OUVERT, etat_affiche, etat_appartement, incidents_par_code, occupations_actives
from .models import AppartementGH, BatimentGH, BienGH, HebergementExterneGH, NiveauGH, OccupationGH, PieceGH, TypePieceGH
from .serializers import (AppartementGHSerializer, BatimentGHSerializer, NiveauGHSerializer,
                          OccupationGHSerializer, PieceGHSerializer, TypePieceGHSerializer, valider_geometrie)

logger = logging.getLogger(__name__)

FORMATS_MODELE = {".glb": "glb", ".gltf": "gltf", ".ifc": "ifc"}
TAILLE_MAX_MODELE = 50 * 1024 * 1024   # nginx : client_max_body_size 55M


class AccesGuestHouse(permissions.BasePermission):
    message = "Réservé au Super Admin et à l'Admin Guest House."

    def has_permission(self, request, view):
        return est_admin_guesthouse(request.user)


def _incident_json(i):
    return {"id": i.id, "titre": i.titre, "statut": i.statut, "priorite": i.priorite, "categorie": i.categorie,
            "residence": i.residence}


def _occupation_json(o):
    return {"id": o.id, "occupant_nom": o.occupant_nom, "personnel": o.personnel_id, "piece": o.piece_id,
            "date_arrivee": o.date_arrivee, "date_depart": o.date_depart, "statut": o.statut, "type_resident": o.type_resident,
            "preparee": o.preparee, "demande": o.demande_id}


def _historique(obj, n=25):
    out = []
    for h in obj.history.select_related("history_user").order_by("-history_date")[:n]:
        champs = []
        prev = h.prev_record
        if prev is not None and h.history_type == "~":
            try:
                champs = [c.field for c in h.diff_against(prev).changes]
            except Exception:
                logger.warning("_historique : échec ignoré (non bloquant)", exc_info=True)
        u = h.history_user
        out.append({"date": h.history_date, "type": {"+": "création", "~": "modification", "-": "suppression"}.get(h.history_type, h.history_type),
                    "par": (u.get_full_name() or u.username) if u else "système", "champs": champs})
    return out


# ── Configuration : types de pièces ────────────────────────────────────────────────────────────

class TypePieceGHViewSet(viewsets.ModelViewSet):
    serializer_class = TypePieceGHSerializer
    permission_classes = [AccesGuestHouse]
    queryset = TypePieceGH.objects.all()
    pagination_class = None

    def destroy(self, request, *args, **kwargs):
        t = self.get_object()
        if t.pieces.exists():
            t.actif = False
            t.save(update_fields=["actif"])
            return Response({"archive": True, "message": "Type utilisé par des pièces : masqué au lieu d'être supprimé."})
        return super().destroy(request, *args, **kwargs)


# ── Bâtiment ───────────────────────────────────────────────────────────────────────────────────

def _titulaires(**filtre):
    """La chambre d'un résident permanent ne se retire pas sans avoir décidé de son droit."""
    from .residents_permanents import actifs
    r = actifs().filter(**filtre).first()
    return Response({"error": f"{r.piece.code} est la chambre de {r.personnel.prenom} {r.personnel.nom}, résident permanent : changez sa chambre ou mettez fin à son droit d'abord."}, status=400) if r else None


def _biens_presents(biens):
    """Un lieu où se trouvent encore du linge, des équipements ou des meubles ne se retire pas : on les perdrait de vue."""
    n = biens.count()
    return Response({"error": f"{n} objet(s) suivi(s) se trouvent ici (linge, équipements ou mobilier) : déplacez-les d'abord dans Warehouse, Objets suivis."}, status=400) if n else None


def emprise_rectangle(lat, lon, largeur, profondeur, rotation_deg=0.0):
    """Polygone GeoJSON (WGS84) d'un rectangle largeur × profondeur (m) dont le coin (0,0) du repère
    du modèle est à lat/lon, tourné de rotation_deg (sens horaire depuis le nord pour l'axe Y)."""
    r = math.radians(rotation_deg or 0)
    m_lat = 111320.0
    m_lon = 111320.0 * math.cos(math.radians(lat)) or 1e-9
    pts = []
    for x, y in ((0, 0), (largeur, 0), (largeur, profondeur), (0, profondeur), (0, 0)):
        est = x * math.cos(r) + y * math.sin(r)
        nord = -x * math.sin(r) + y * math.cos(r)
        pts.append([round(lon + est / m_lon, 7), round(lat + nord / m_lat, 7)])
    return {"type": "Polygon", "coordinates": [pts]}


class BatimentGHViewSet(viewsets.ModelViewSet):
    serializer_class = BatimentGHSerializer
    permission_classes = [AccesGuestHouse]
    pagination_class = None

    def get_queryset(self):
        qs = BatimentGH.objects.all()
        if self.action == "list" and self.request.query_params.get("tous") != "1":
            qs = qs.filter(actif=True)
        return qs

    def destroy(self, request, *args, **kwargs):
        b = self.get_object()
        loges = OccupationGH.objects.filter(appartement__niveau__batiment=b, statut__in=("prevue", "en_cours")).count()
        if loges:
            return Response({"error": f"{loges} séjour(s) en cours ou prévu(s) dans « {b.nom} » : terminez-les ou annulez-les d'abord."}, status=400)
        from .biens import dans_batiment
        refus = _biens_presents(dans_batiment(b))
        if refus:
            return refus
        if b.niveaux.exists():
            b.actif = False
            b.save(update_fields=["actif"])
            return Response({"archive": True, "message": "Bâtiment avec niveaux : désactivé, rien n'est effacé."})
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"], url_path="ajouter-etages")
    def ajouter_etages(self, request, pk=None):
        faits = structure.ajouter_etages(self.get_object(), request.data.get("nombre", 1), bool(request.data.get("sous_sol")))
        return Response(NiveauGHSerializer(faits, many=True).data, status=201)

    @action(detail=True, methods=["patch"])
    def geometrie(self, request, pk=None):
        """MODÉLISATION : géoréférencement (position, altitude, orientation, emprise)."""
        b = self.get_object()
        d = request.data
        for champ, mini, maxi in (("latitude", -90, 90), ("longitude", -180, 180), ("altitude_m", -500, 9000),
                                  ("rotation_deg", -360, 360), ("largeur_m", 0.5, 1000), ("profondeur_m", 0.5, 1000)):
            if champ in d:
                v = d.get(champ)
                if v in (None, ""):
                    setattr(b, champ, 0 if champ == "rotation_deg" else None)
                    continue
                try:
                    v = float(v)
                except (TypeError, ValueError):
                    return Response({"error": f"« {champ} » doit être un nombre."}, status=400)
                if not (mini <= v <= maxi):
                    return Response({"error": f"« {champ} » hors limites ({mini} à {maxi})."}, status=400)
                setattr(b, champ, v)
        if "crs_modele" in d:
            b.crs_modele = str(d.get("crs_modele") or "local-m")[:60]
        if "emprise_geojson" in d and d.get("emprise_geojson"):
            g = d.get("emprise_geojson")
            if not (isinstance(g, dict) and g.get("type") == "Polygon" and isinstance(g.get("coordinates"), list)):
                return Response({"error": "Emprise : Polygon GeoJSON attendu."}, status=400)
            b.emprise_geojson = g
        elif b.latitude is not None and b.longitude is not None and b.largeur_m and b.profondeur_m:
            b.emprise_geojson = emprise_rectangle(b.latitude, b.longitude, b.largeur_m, b.profondeur_m, b.rotation_deg)
        b.save()
        return Response(BatimentGHSerializer(b).data)

    @action(detail=True, methods=["get", "post", "delete"])
    def modele(self, request, pk=None):
        """Modèle 3D source (glTF/GLB affiché ; IFC conservé pour conversion). GET = téléchargement."""
        b = self.get_object()
        if request.method == "GET":
            if not b.modele_3d:
                return Response({"error": "Aucun modèle 3D transmis pour ce bâtiment."}, status=404)
            types = {"glb": "model/gltf-binary", "gltf": "model/gltf+json", "ifc": "application/x-step"}
            return FileResponse(b.modele_3d.open("rb"), content_type=types.get(b.modele_3d_format, "application/octet-stream"))
        if request.method == "DELETE":
            if b.modele_3d:
                b.modele_3d.delete(save=False)
            b.modele_3d = None
            b.modele_3d_format = ""
            b.save(update_fields=["modele_3d", "modele_3d_format"])
            return Response({"ok": True})
        f = request.FILES.get("fichier")
        if not f:
            return Response({"error": "Fichier manquant (champ « fichier »)."}, status=400)
        ext = os.path.splitext(f.name or "")[1].lower()
        if ext not in FORMATS_MODELE:
            return Response({"error": "Formats acceptés : .glb, .gltf, .ifc"}, status=400)
        if f.size > TAILLE_MAX_MODELE:
            return Response({"error": "Fichier trop volumineux (50 Mo maximum)."}, status=400)
        if b.modele_3d:
            b.modele_3d.delete(save=False)
        b.modele_3d.save(f"{b.code.lower()}{ext}", f, save=False)
        b.modele_3d_format = FORMATS_MODELE[ext]
        b.save(update_fields=["modele_3d", "modele_3d_format"])
        return Response(BatimentGHSerializer(b).data)

    @action(detail=True, methods=["post"], url_path="import-chambres")
    def import_chambres(self, request, pk=None):
        """Liste des chambres de la Guest House (CSV / Excel : Résidence, Étage, Chambre [, Nom]).
        confirmer=0 → aperçu ; confirmer=1 → import (tout ou rien). Voir import_chambres.py."""
        from .import_chambres import importer
        f = request.FILES.get("fichier")
        if not f:
            return Response({"error": "Choisissez un fichier (.xlsx ou .csv)."}, status=400)
        try:
            res = importer(self.get_object(), f, confirmer=str(request.data.get("confirmer")) in ("1", "true", "oui"))
        except ValueError as e:
            return Response({"error": str(e)}, status=400)
        return Response(res, status=201 if res["importe"] else 200)

    @action(detail=True, methods=["get"])
    def maquette(self, request, pk=None):
        """Toute la structure du bâtiment + états RÉELS (occupation, maintenance) pour la vue 3D."""
        b = self.get_object()
        j = timezone.localdate()
        niveaux = list(b.niveaux.all())
        apts = list(AppartementGH.objects.filter(niveau__batiment=b, actif=True).select_related("niveau"))
        pieces = list(PieceGH.objects.filter(appartement__in=apts, actif=True).select_related("type_piece"))
        occs = list(occupations_actives(OccupationGH.objects.filter(appartement__in=apts)))
        codes = [a.code for a in apts] + [p.code for p in pieces]
        incs = incidents_par_code(codes)

        def ouverts(code):
            return [i for i in incs.get(code, []) if i.statut in INCIDENT_OUVERT]

        pieces_par_apt = {}
        for p in pieces:
            occ_p = [o for o in occs if o.piece_id == p.id]
            pieces_par_apt.setdefault(p.appartement_id, []).append({
                "id": p.id, "code": p.code, "nom": p.nom, "type": p.type_piece.label, "type_code": p.type_piece.code,
                "icone": p.type_piece.icone, "couleur": p.type_piece.couleur, "est_chambre": p.type_piece.est_chambre,
                "surface_m2": p.surface_m2, "geometrie": p.geometrie,
                "ref_modele_3d": p.ref_modele_3d, "etat": p.etat,
                "etat_affiche": etat_affiche(p, occ_p, ouverts(p.code), j),
                "occupants": [_occupation_json(o) for o in occ_p], "incidents_ouverts": len(ouverts(p.code)),
            })
        par_niveau = {}
        for a in apts:
            occ_a = [o for o in occs if o.appartement_id == a.id]
            inc_a = ouverts(a.code)
            chambres = [p for p in pieces_par_apt.get(a.id, []) if p["est_chambre"]]
            libres = sum(1 for p in chambres if p["etat_affiche"] == "disponible")
            par_niveau.setdefault(a.niveau_id, []).append({
                "id": a.id, "code": a.code, "nom": a.nom, "capacite": len(chambres), "chambres_libres": libres,
                "surface_m2": a.surface_m2,
                "equipements": a.equipements, "geometrie": a.geometrie, "ref_modele_3d": a.ref_modele_3d,
                "etat": a.etat, "etat_affiche": etat_appartement(a, [p["etat_affiche"] for p in chambres], inc_a),
                "occupants": [_occupation_json(o) for o in occ_a],
                "incidents_ouverts": len(inc_a) + sum(len(ouverts(p["code"])) for p in pieces_par_apt.get(a.id, [])),
                "pieces": pieces_par_apt.get(a.id, []),
            })
        return Response({
            "batiment": BatimentGHSerializer(b).data,
            "niveaux": [{"id": n.id, "numero": n.numero, "nom": str(n), "altitude_m": n.altitude_effective,
                         "hauteur_m": n.hauteur_m, "appartements": par_niveau.get(n.id, [])} for n in niveaux],
            "date": j,
        })


class NiveauGHViewSet(viewsets.ModelViewSet):
    serializer_class = NiveauGHSerializer
    permission_classes = [AccesGuestHouse]
    pagination_class = None

    def get_queryset(self):
        qs = NiveauGH.objects.select_related("batiment")
        b = self.request.query_params.get("batiment")
        return qs.filter(batiment_id=b) if b else qs

    def destroy(self, request, *args, **kwargs):
        n = self.get_object()
        refus = _biens_presents(n.biens)
        if refus:
            return refus
        if n.appartements.exists():
            return Response({"error": "Ce niveau contient des appartements : déplacez-les ou retirez-les d'abord."}, status=409)
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"], url_path="ajouter-appartements")
    def ajouter_appartements(self, request, pk=None):
        """{codes: ["A1", "A2"], pieces: {type: nombre}} : autant d'appartements identiques que de codes, avec leurs pièces."""
        faits = structure.ajouter_appartements(self.get_object(), request.data.get("codes"), request.data.get("pieces"))
        return Response(AppartementGHSerializer(faits, many=True).data, status=201)


# ── Espaces : appartements et pièces ───────────────────────────────────────────────────────────

def suivre_code(ancien, nouveau):
    """Reporte un nouveau code sur ce qui y fait référence par son texte (maintenance, chambre attribuée)."""
    from maintenance.models import Incident
    from residences.models import Demande, Plainte
    Plainte.objects.filter(chambre_gh=ancien).update(chambre_gh=nouveau)
    Incident.objects.filter(residence=ancien, guesthouse=True).update(residence=nouveau)
    Demande.objects.filter(residence_attribuee=ancien, donnees__hebergement="guesthouse").update(residence_attribuee=nouveau)


class _EspaceViewSet(viewsets.ModelViewSet):
    permission_classes = [AccesGuestHouse]
    pagination_class = None

    def _a_historique(self, obj):
        from maintenance.models import Incident
        return obj.occupations.exists() or Incident.objects.filter(residence=obj.code, guesthouse=True).exists()

    @action(detail=True, methods=["patch"])
    def geometrie(self, request, pk=None):
        """MODÉLISATION : position / emprise dans le plan + lien vers l'objet du modèle 3D. Ne touche
        à aucune donnée métier (nom, capacité, occupation)."""
        obj = self.get_object()
        champs = []
        if "geometrie" in request.data:
            try:
                obj.geometrie = valider_geometrie(request.data.get("geometrie"))
            except serializers.ValidationError as e:
                return Response({"error": e.detail[0] if isinstance(e.detail, list) else str(e.detail)}, status=400)
            champs.append("geometrie")
        if "ref_modele_3d" in request.data:
            obj.ref_modele_3d = str(request.data.get("ref_modele_3d") or "").strip()[:120]
            champs.append("ref_modele_3d")
        if champs:
            obj.save(update_fields=champs)
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=["post"])
    def reactiver(self, request, pk=None):
        obj = self.get_object()
        obj.actif = True
        obj.save(update_fields=["actif"])
        return Response(self.get_serializer(obj).data)

    def perform_update(self, serializer):
        """Renommer (« F4 » devient « F3 ») garde tout l'historique : la maintenance et les demandes sont reliées
        par le CODE. Les chambres d'un appartement suivent (« F4-1 » → « F3-1 »). Tout ou rien."""
        ancien = serializer.instance.code
        with transaction.atomic():
            obj = serializer.save()
            if obj.code == ancien:
                return
            suivre_code(ancien, obj.code)
            for p in (obj.pieces.filter(code__startswith=f"{ancien}-") if isinstance(obj, AppartementGH) else []):
                avant, p.code = p.code, obj.code + p.code[len(ancien):]
                if len(p.code) > 20 or PieceGH.objects.filter(code=p.code).exclude(pk=p.pk).exists() or AppartementGH.objects.filter(code=p.code).exists():
                    raise serializers.ValidationError({"code": f"Impossible de renommer la pièce {avant} en {p.code} : ce code est déjà pris ou trop long."})
                p.save(update_fields=["code"])
                suivre_code(avant, p.code)

    def _fiche(self, obj, codes, occupations):
        from maintenance.models import Incident
        incs = Incident.objects.filter(residence__in=codes, guesthouse=True).order_by("-date_creation")[:50]
        return {
            "occupations": [_occupation_json(o) for o in occupations.order_by("-date_arrivee")[:50]],
            "incidents": [dict(_incident_json(i), date_creation=i.date_creation) for i in incs],
            "historique": _historique(obj),
        }


class AppartementGHViewSet(_EspaceViewSet):
    serializer_class = AppartementGHSerializer

    def get_queryset(self):
        qs = AppartementGH.objects.select_related("niveau")
        p = self.request.query_params
        if p.get("niveau"):
            qs = qs.filter(niveau_id=p["niveau"])
        if p.get("batiment"):
            qs = qs.filter(niveau__batiment_id=p["batiment"])
        if p.get("inactifs") != "1" and self.action == "list":
            qs = qs.filter(actif=True)
        return qs

    def _a_historique(self, obj):
        from maintenance.models import Incident
        codes = [obj.code] + list(obj.pieces.values_list("code", flat=True))
        return obj.occupations.exists() or Incident.objects.filter(residence__in=codes, guesthouse=True).exists()

    def destroy(self, request, *args, **kwargs):
        a = self.get_object()
        refus = _biens_presents(a.biens) or _biens_presents(BienGH.objects.filter(piece__appartement=a)) or _titulaires(piece__appartement=a)
        if refus:
            return refus
        if self._a_historique(a):
            with transaction.atomic():
                a.actif = False
                a.save(update_fields=["actif"])
                a.pieces.update(actif=False)
            return Response({"archive": True, "message": "Appartement avec historique (séjours ou maintenance) : retiré du parc, rien n'est effacé."})
        with transaction.atomic():
            for p in a.pieces.all():
                p.delete()
            a.delete()
        return Response(status=204)

    @action(detail=True, methods=["post"], url_path="ajouter-pieces")
    def ajouter_pieces(self, request, pk=None):
        faites = structure.ajouter_pieces(self.get_object(), request.data.get("pieces"))
        return Response(PieceGHSerializer(faites, many=True).data, status=201)

    @action(detail=True, methods=["get"])
    def fiche(self, request, pk=None):
        a = self.get_object()
        j = timezone.localdate()
        pieces = list(a.pieces.select_related("type_piece"))
        codes = [a.code] + [p.code for p in pieces]
        incs = incidents_par_code(codes)
        occ = list(occupations_actives(a.occupations.all()))
        ouverts = [i for i in incs.get(a.code, []) if i.statut in INCIDENT_OUVERT]
        data = AppartementGHSerializer(a).data
        data["batiment_code"] = a.niveau.batiment.code
        data["pieces"] = []
        for p in pieces:
            occ_p = [o for o in occ if o.piece_id == p.id]
            ouv_p = [i for i in incs.get(p.code, []) if i.statut in INCIDENT_OUVERT]
            d = PieceGHSerializer(p).data
            d["etat_affiche"] = etat_affiche(p, occ_p, ouv_p, j)
            d["occupants"] = [_occupation_json(o) for o in occ_p]
            data["pieces"].append(d)
        chambres = [d for d, p in zip(data["pieces"], pieces) if p.actif and p.type_piece.est_chambre]
        data["etat_affiche"] = etat_appartement(a, [d["etat_affiche"] for d in chambres], ouverts)
        data["chambres_libres"] = sum(1 for d in chambres if d["etat_affiche"] == "disponible")
        data.update(self._fiche(a, codes, a.occupations.all()))
        return Response(data)


class PieceGHViewSet(_EspaceViewSet):
    serializer_class = PieceGHSerializer

    def get_queryset(self):
        qs = PieceGH.objects.select_related("type_piece", "appartement")
        p = self.request.query_params
        if p.get("appartement"):
            qs = qs.filter(appartement_id=p["appartement"])
        if p.get("batiment"):
            qs = qs.filter(appartement__niveau__batiment_id=p["batiment"])
        if p.get("inactifs") != "1" and self.action == "list":
            qs = qs.filter(actif=True)
        return qs

    def perform_create(self, serializer):
        if not serializer.validated_data["appartement"].actif:
            raise serializers.ValidationError({"appartement": "Appartement retiré du parc."})
        serializer.save()

    def destroy(self, request, *args, **kwargs):
        p = self.get_object()
        refus = _biens_presents(p.biens) or _titulaires(piece=p)
        if refus:
            return refus
        if self._a_historique(p):
            p.actif = False
            p.save(update_fields=["actif"])
            return Response({"archive": True, "message": "Pièce avec historique : retirée, rien n'est effacé."})
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["get"])
    def fiche(self, request, pk=None):
        p = self.get_object()
        j = timezone.localdate()
        occ = list(occupations_actives(p.occupations.all()))
        ouverts = [i for i in incidents_par_code([p.code]).get(p.code, []) if i.statut in INCIDENT_OUVERT]
        data = PieceGHSerializer(p).data
        data["appartement_code"] = p.appartement.code
        data["batiment_code"] = p.appartement.niveau.batiment.code
        data["etat_affiche"] = etat_affiche(p, occ, ouverts, j)
        from .residents_permanents import actifs, resume
        droit = actifs().filter(piece=p).first()
        data["titulaire"] = resume(droit) if droit else None
        data.update(self._fiche(p, [p.code], p.occupations.all()))
        return Response(data)


# ── Occupations ────────────────────────────────────────────────────────────────────────────────

class OccupationGHViewSet(viewsets.ModelViewSet):
    serializer_class = OccupationGHSerializer
    permission_classes = [AccesGuestHouse]

    def get_queryset(self):
        qs = OccupationGH.objects.select_related("appartement", "piece", "personnel")
        p = self.request.query_params
        if p.get("appartement"):
            qs = qs.filter(appartement_id=p["appartement"])
        if p.get("actives") == "1":
            qs = occupations_actives(qs)
        return qs

    def _reaffectation(self, request, personnel_id, date, sauf=None):
        """Comme au camp : la personne loge déjà ailleurs dans la Guest House → on demande (409), puis on libère l'ancienne chambre."""
        from .sejours import _date, deja_en_sejour, partir
        ancien = deja_en_sejour(personnel_id, sauf)
        if not ancien:
            return None
        code = ancien.piece.code if ancien.piece else "—"
        if str(request.data.get("reaffectation", "")).lower() not in ("1", "true", "yes", "oui"):
            return Response({"error": f"{ancien.occupant_nom or 'Cette personne'} occupe déjà la chambre {code}.", "reaffectation_requise": True, "ancienne_chambre": code}, status=409)
        partir(ancien.pk, max(ancien.date_arrivee, _date(date, timezone.localdate())))
        return None

    def create(self, request, *args, **kwargs):
        from .sejours import SejourRefuse
        try:
            with transaction.atomic():      # nouvelle chambre refusée : l'ancienne reste à la personne
                pers = str(request.data.get("personnel") or "")
                if request.data.get("statut") == "en_cours" and pers.isdigit():
                    refus = self._reaffectation(request, int(pers), request.data.get("date_arrivee"))
                    if refus:
                        return refus
                return super().create(request, *args, **kwargs)
        except SejourRefuse as e:
            return Response({"error": str(e)}, status=400)

    def perform_create(self, serializer):
        from .sorties import annoncer_acces
        from .logement import quitter_camp
        from .suivi import annoncer
        with transaction.atomic():
            o = serializer.save(enregistre_par=self.request.user)
            quitter_camp(o)
        annoncer_acces(o)
        annoncer(o, None, self.request.user)

    def perform_update(self, serializer):
        from .sorties import annoncer_acces
        from .residents_permanents import type_modifie
        avant, type_avant = serializer.instance.personnel_id, serializer.instance.type_resident
        from .logement import quitter_camp
        from .suivi import annoncer, instantane, noter_vue
        photo = instantane(serializer.instance)
        with transaction.atomic():
            o = serializer.save()
            type_modifie(o, type_avant)
            if o.personnel_id != avant:
                quitter_camp(o)
            if instantane(o) != photo:      # l'Admin a décidé lui-même des dates : plus d'écart à signaler
                noter_vue(o)
        if o.personnel_id != avant:
            annoncer_acces(o)
        annoncer(o, photo, self.request.user)

    def destroy(self, request, *args, **kwargs):
        from .suivi import annoncer, instantane
        o = self.get_object()
        photo = instantane(o)
        o.statut = "annulee"
        o.save(update_fields=["statut"])
        annoncer(o, photo, request.user)
        return Response({"archive": True, "message": "Séjour annulé (conservé dans l'historique)."})

    def _mouvement(self, request, pk, agir):
        from .sejours import SejourRefuse
        self.get_object()
        try:
            o = agir(pk, request.data.get("date"))
            return Response({**OccupationGHSerializer(o).data, "camp_libere": getattr(o, "camp_libere", [])})
        except SejourRefuse as e:
            return Response({"error": str(e)}, status=400)

    @action(detail=True, methods=["post"])
    def arriver(self, request, pk=None):
        """« Arrivé » : {date?} = date réelle."""
        from .sejours import SejourRefuse, arriver
        o = self.get_object()
        with transaction.atomic():
            if o.statut == "prevue":
                try:
                    refus = self._reaffectation(request, o.personnel_id, request.data.get("date") or min(o.date_arrivee, timezone.localdate()), o.pk)
                except SejourRefuse as e:
                    return Response({"error": str(e)}, status=400)
                if refus:
                    return refus
            r = self._mouvement(request, pk, arriver)
            if r.status_code != 200:      # refusé : l'ancienne chambre n'est pas libérée
                transaction.set_rollback(True)
            return r

    @action(detail=True, methods=["post"])
    def partir(self, request, pk=None):
        """« Parti » : {date?, vers, destination?, vol?} ; libère la chambre et ouvre le voyage, comme « Il part » au camp."""
        from .departs import partir_vers
        return self._depart(request, pk, partir_vers)

    def _depart(self, request, pk, agir):
        from .sejours import SejourRefuse
        self.get_object()
        try:
            o, v, cree = agir(pk, request.data, request.user)
        except SejourRefuse as e:
            return Response({"error": str(e)}, status=400)
        return Response({**OccupationGHSerializer(o).data, "voyage": {"id": v.id, "destination": v.destination, "date": v.date_depart, "cree": cree} if v else None})

    @action(detail=True, methods=["get", "post"])
    def destination(self, request, pk=None):
        """GET : ce que l'on sait déjà de la suite. POST {vers, destination?, vol?} : précise un départ déjà confirmé."""
        from .departs import preciser, prevu
        return self._depart(request, pk, preciser) if request.method == "POST" else Response(prevu(self.get_object()))

    @action(detail=True, methods=["post"])
    def preparee(self, request, pk=None):
        o = self.get_object()
        fait = str(request.data.get("preparee", "true")).lower() not in ("0", "false", "non")
        p = getattr(o, "preparation", None)
        if fait and p and p.statut == "en_cours":
            return Response({"error": "Une préparation est en cours pour cette chambre : terminez-la dans Warehouse, Chambres."}, status=400)
        o.preparee = fait
        o.preparee_le = timezone.now() if fait else None
        o.preparee_par = request.user if fait else None
        o.save(update_fields=["preparee", "preparee_le", "preparee_par"])
        return Response(OccupationGHSerializer(o).data)


# ── Recherche de personnes (création d'un séjour) ──────────────────────────────────────────────

@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def personnes(request):
    from .hotels import gere_hotels
    if not gere_hotels(request.user):      # Admin Guest House, et Admin Camp pour loger quelqu'un à l'hôtel
        return Response({"detail": AccesGuestHouse.message}, status=403)
    from residences.models import Personnel
    q = (request.query_params.get("q") or "").strip()
    qs = Personnel.objects.filter(actif=True)
    if request.query_params.get("expatries") == "1":
        qs = qs.filter(est_expatrie=True)
    if q:
        qs = qs.filter(Q(nom__icontains=q) | Q(prenom__icontains=q) | Q(societe__icontains=q))
    liste = qs.only("id", "nom", "prenom", "societe", "est_expatrie", "pays_origine").order_by("nom", "prenom")
    return Response([{"id": p.id, "nom": p.nom, "prenom": p.prenom, "societe": p.societe,
                      "est_expatrie": p.est_expatrie, "pays_origine": p.pays_origine}
                     for p in (liste if request.query_params.get("tout") == "1" else liste[:30])])      # tout=1 : liste déroulante complète


# ── Tableau de bord ────────────────────────────────────────────────────────────────────────────

def _voyage_json(v, donnees=None):
    from voyages.trajets import est_camp
    from .horaires import arrivee_depuis_donnees
    d = donnees or {}
    arr = arrivee_depuis_donnees(d, v.date_depart) if d else None
    return {
        "id": v.id, "personnel": v.personnel_id, "nom": f"{v.personnel.prenom} {v.personnel.nom}".strip(),
        "societe": v.personnel.societe, "pays_origine": v.personnel.pays_origine,
        "origine": v.origine, "destination": v.destination, "sens": "arrivee" if est_camp(v.destination) else "depart",
        "date_depart": v.date_depart, "date_retour_prevue": v.date_retour_prevue,
        "heure_embarquement": d.get("heure_embarquement") or (v.heure_depart.strftime("%H:%M") if v.heure_depart else ""),
        "lieu_embarquement": d.get("lieu_embarquement") or v.point_rdv or "",
        "numero_vol": d.get("numero_vol", ""), "arrivee_estimee": arr["locale_camp"] if arr else None,
        "statut": v.statut, "statut_validation": v.statut_validation,
    }


def _demande_json(d):
    from .horaires import arrivee_depuis_donnees
    don = d.donnees if isinstance(d.donnees, dict) else {}
    arr = arrivee_depuis_donnees(don, d.date_debut_souhaitee) if d.type_demande == "voyage" else None
    pers = getattr(d.demandeur, "personnel", None)
    return {
        "id": d.id, "type_demande": d.type_demande, "statut": d.statut, "statut_label": d.get_statut_display(),
        "nom": d.demandeur.get_full_name() or d.demandeur.username, "personnel": getattr(pers, "id", None),
        "societe": getattr(pers, "societe", ""), "date_debut": d.date_debut_souhaitee, "date_fin": d.date_fin_souhaitee,
        "origine": don.get("origine", ""), "destination": don.get("destination", ""),
        "heure_embarquement": don.get("heure_embarquement", ""), "lieu_embarquement": don.get("lieu_embarquement", ""),
        "numero_vol": don.get("numero_vol", ""), "hebergement": don.get("hebergement", ""),
        "arrivee_estimee": arr["locale_camp"] if arr else None, "message": d.message_demandeur,
        "date_creation": d.date_creation, "transit": bool(transit_guesthouse(d)),
    }


def _date(v):
    if not v:
        return None
    if isinstance(v, datetime.date):
        return v
    try:
        return datetime.date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def transit_guesthouse(d):
    """Demande de VOYAGE d'un expatrié qui passe par la Guest House (vers l'aéroport ou vers le camp) :
    (arrivée, départ) à la Guest House, sinon None. Par défaut : une nuit à la date du voyage."""
    don = d.donnees if isinstance(d.donnees, dict) else {}
    if d.type_demande != "voyage" or str(don.get("transit_guesthouse", "")).lower() not in ("1", "true", "oui"):
        return None
    arr = _date(don.get("gh_arrivee")) or d.date_debut_souhaitee
    dep = _date(don.get("gh_depart")) or (arr + datetime.timedelta(days=1) if arr else None)
    return arr, dep


def vers_apres_transit(d):
    """Passage en transit : il repart vers le camp ou vers l'aéroport, selon la destination de son voyage."""
    from voyages.trajets import est_camp
    don = d.donnees if isinstance(d.donnees, dict) else {}
    if est_camp(don.get("destination")):
        return "camp"
    vol = don.get("numero_vol") or don.get("heure_embarquement")
    return "aeroport" if est_camp(don.get("origine")) or (vol and _abidjan(don.get("origine"))) else ""


def _abidjan(lieu):
    """Le vol part d'Abidjan (il repart) ; sinon il y arrive. Origine non précisée = départ d'ici, comme pour un voyage."""
    return not lieu or "abidjan" in str(lieu).lower()


def provenance_transit(d):
    """D'où il arrive : du camp, ou de l'aéroport s'il a déclaré un vol. Sinon non précisé, jamais deviné."""
    from voyages.trajets import est_camp
    don = d.donnees if isinstance(d.donnees, dict) else {}
    if est_camp(don.get("origine")):
        return "camp"
    return "aeroport" if (don.get("numero_vol") or don.get("heure_embarquement")) and not _abidjan(don.get("origine")) else ""


def _heure_arrivee_vol(d, jour):
    """Heure d'arrivée estimée du vol si elle tombe le jour de l'arrivée à la Guest House, sinon None."""
    from .horaires import arrivee_depuis_donnees
    a = arrivee_depuis_donnees(d.donnees, d.date_debut_souhaitee)
    quand = datetime.datetime.fromisoformat(a["locale_camp"]) if a else None
    return quand.time().replace(second=0, microsecond=0) if quand and str(quand.date()) == str(jour) else None


def besoin_hebergement(d):
    """(arrivée, départ, transit) du logement à prévoir pour une demande, sinon None."""
    t = transit_guesthouse(d)
    if t:
        return t[0], t[1], True
    if d.type_demande == "reservation_residence":
        return d.date_debut_souhaitee, d.date_fin_souhaitee, False
    return None


def _modifications_recentes(depuis, limite=40):
    """Modifications tracées (django-simple-history, déjà en place) des demandes et voyages d'expatriés."""
    from residences.models import Demande
    from voyages.models import Voyage
    from .notifications import CHAMPS_LOGISTIQUES, LIBELLES_CHAMPS
    out = []
    hist_d = (Demande.history.filter(history_type="~", history_date__gte=depuis,
                                     demandeur__personnel__est_expatrie=True,
                                     type_demande__in=("voyage", "reservation_residence"))
              .select_related("history_user").order_by("-history_date")[:limite])
    hist_v = (Voyage.history.filter(history_type="~", history_date__gte=depuis, personnel__est_expatrie=True)
              .select_related("history_user").order_by("-history_date")[:limite])
    for h, genre in [(h, "demande") for h in hist_d] + [(h, "voyage") for h in hist_v]:
        prev = h.prev_record
        if prev is None:
            continue
        try:
            delta = h.diff_against(prev)
        except Exception:
            continue
        lignes = []
        for c in delta.changes:
            if c.field == "donnees" and isinstance(c.old, dict) and isinstance(c.new, dict):
                for k in sorted(set(c.old) | set(c.new)):
                    if k in CHAMPS_LOGISTIQUES and c.old.get(k) != c.new.get(k):
                        lignes.append({"champ": LIBELLES_CHAMPS.get(k, k), "avant": c.old.get(k), "apres": c.new.get(k)})
            elif c.field in CHAMPS_LOGISTIQUES or c.field in ("date_debut_souhaitee", "date_fin_souhaitee"):
                lignes.append({"champ": LIBELLES_CHAMPS.get(c.field, c.field), "avant": c.old, "apres": c.new})
        if not lignes:
            continue
        u = h.history_user
        if genre == "demande":
            nom = h.instance.demandeur.get_full_name() if h.demandeur_id else ""
        else:
            nom = f"{h.instance.personnel.prenom} {h.instance.personnel.nom}" if h.personnel_id else ""
        out.append({"genre": genre, "objet_id": h.id, "date": h.history_date, "nom": nom.strip(),
                    "par": (u.get_full_name() or u.username) if u else "système", "changements": lignes})
    out.sort(key=lambda x: x["date"], reverse=True)
    return out[:limite]


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def tableau(request):
    from residences.models import Demande
    from voyages.models import Voyage
    j = timezone.localdate()
    horizon = j + datetime.timedelta(days=int(request.query_params.get("jours") or 30))
    # Demandes de la Guest House : voyages des expatriés (dont transits) + hébergement demandé à la Guest House
    # (une demande d'hébergement au CAMP relève de l'admin du camp, 16/12/2026)
    demandes = (Demande.objects.filter(demandeur__personnel__est_expatrie=True)
                .filter(Q(type_demande="voyage") | Q(type_demande="reservation_residence", donnees__hebergement="guesthouse"))
                .select_related("demandeur", "demandeur__personnel"))
    voyages = list(Voyage.objects.filter(personnel__est_expatrie=True, date_depart__gte=j - datetime.timedelta(days=1),
                                         date_depart__lte=horizon).exclude(statut="annule")
                   .select_related("personnel", "demande_origine").order_by("date_depart", "heure_depart"))
    vj = [_voyage_json(v, v.demande_origine.donnees if v.demande_origine_id and isinstance(v.demande_origine.donnees, dict) else None)
          for v in voyages]
    occs = (OccupationGH.objects.filter(statut__in=("prevue", "en_cours"))
            .select_related("appartement", "piece", "personnel"))
    from .reglages import reglage
    a_preparer = occs.filter(statut="prevue", preparee=False, date_arrivee__lte=j + datetime.timedelta(days=reglage("gh_jours_preparation"))) \
        .order_by("date_arrivee")
    arrivees_gh = occs.filter(date_arrivee__gte=j, date_arrivee__lte=horizon).order_by("date_arrivee")
    departs_gh = occs.filter(date_depart__gte=j, date_depart__lte=horizon).order_by("date_depart")
    nouvelles = demandes.filter(statut__in=Demande.A_DECIDER).order_by("-date_creation")
    solutions = {}
    for o in OccupationGH.objects.exclude(statut="annulee").exclude(demande__isnull=True).select_related("piece"):
        solutions[o.demande_id] = {"type": "chambre", "libelle": f"Chambre {o.piece.code if o.piece else o.appartement_id}"}
    for e in HebergementExterneGH.objects.filter(annule=False):
        solutions.setdefault(e.demande_id, {"type": e.solution, "libelle": (
            f"Hôtel{(' ' + e.nom_hotel) if e.nom_hotel else ''}" if e.solution == "hotel" else "Se loge par ses propres moyens")})
    hebergement = []
    for d in (demandes.exclude(statut__in=("annulee", "rejetee"))
              .filter(Q(date_fin_souhaitee__isnull=True) | Q(date_fin_souhaitee__gte=j) | Q(date_debut_souhaitee__gte=j))
              .order_by("date_debut_souhaitee")[:200]):
        b = besoin_hebergement(d)
        if not b or (b[1] and b[1] < j):
            continue
        hebergement.append(dict(_demande_json(d), date_debut=b[0], date_fin=b[1], transit=b[2],
                                solution=solutions.get(d.id), attribuee=d.id in solutions))
        if len(hebergement) >= 60:
            break
    occ_ser = OccupationGHSerializer
    modifs = _modifications_recentes(timezone.now() - datetime.timedelta(days=30))
    from .departs import a_preciser
    from .suivi import ecarts
    return Response({
        "date": j,
        "compteurs": {
            "nouvelles_demandes": nouvelles.count(),
            "modifications_30j": len(modifs),
            "arrivees": sum(1 for v in vj if v["sens"] == "arrivee") + arrivees_gh.count(),
            "departs": sum(1 for v in vj if v["sens"] == "depart") + departs_gh.count(),
            "a_preparer": a_preparer.count(),
            "demandes_hebergement": len([h for h in hebergement if not h["attribuee"]]),
        },
        "nouvelles_demandes": [_demande_json(d) for d in nouvelles[:60]],
        "modifications": modifs,
        "ecarts": ecarts(),
        "departs_a_preciser": [{"id": o.id, "occupant": o.occupant_nom or str(o.personnel or ""), "chambre": o.piece.code if o.piece else "", "date_arrivee": o.date_arrivee, "date_depart": o.date_depart, "statut": o.statut} for o in a_preciser(j)],
        "voyages": vj,
        "arrivees_guesthouse": occ_ser(arrivees_gh[:60], many=True).data,
        "departs_guesthouse": occ_ser(departs_gh[:60], many=True).data,
        "demandes_hebergement": hebergement,
        "a_preparer": occ_ser(a_preparer[:60], many=True).data,
    })


def annuler_hotels(demande):
    """Une autre solution est choisie : le séjour à l'hôtel de cette demande est annulé (le chauffeur est prévenu par suivre_sejour)."""
    for o in OccupationGH.tous.filter(demande=demande, hotel=True, statut__in=("prevue", "en_cours")):
        o.statut = "annulee"
        o.save(update_fields=["statut"])


def _demande_hebergement_expatrie(demande_id, transit_accepte=True):
    """Demande d'hébergement d'un expatrié, ou demande de voyage avec passage par la Guest House."""
    from residences.models import Demande
    d = (Demande.objects.filter(pk=demande_id, type_demande__in=("reservation_residence", "voyage"),
                                demandeur__personnel__est_expatrie=True)
         .select_related("demandeur").first())
    if d and d.type_demande == "voyage" and not (transit_accepte and transit_guesthouse(d)):
        return None
    return d


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def chambres_libres(request):
    """Chambres réellement libres sur une période (?du=AAAA-MM-JJ&au=AAAA-MM-JJ) : actives, en état, sans
    incident ouvert, sans séjour qui chevauche. Liste vide = Guest House complète sur ces dates."""
    du = _date(request.query_params.get("du")) or timezone.localdate()
    au = _date(request.query_params.get("au")) or du
    if au < du:
        du, au = au, du
    from .sejours import q_chevauche
    pris = OccupationGH.objects.filter(q_chevauche(du, au), piece__isnull=False).values_list("piece_id", flat=True)
    chambres = list(PieceGH.objects.filter(actif=True, type_piece__est_chambre=True, etat="disponible",
                                           appartement__actif=True, appartement__etat="disponible")
                    .exclude(pk__in=pris).select_related("appartement", "appartement__niveau")
                    .order_by("appartement__niveau__numero", "appartement__code", "code"))
    incs = incidents_par_code([c.code for c in chambres] + list({c.appartement.code for c in chambres}))
    ouverts = {code for code, l in incs.items() if any(i.statut in INCIDENT_OUVERT for i in l)}
    from .residents_permanents import retour_prevu, titulaires
    droits = {k: r for k, r in titulaires().items() if k in {c.id for c in chambres}}      # absents : leur chambre peut être prêtée, après confirmation
    dit = lambda c: {"titulaire": f"{droits[c.id].personnel.prenom} {droits[c.id].personnel.nom}".strip(), "titulaire_retour": retour_prevu(droits[c.id])} if c.id in droits else {}
    chambres.sort(key=lambda c: c.id in droits)
    return Response({"du": du, "au": au, "chambres": [
        {**dit(c), "id": c.id, "code": c.code, "nom": c.nom, "appartement": c.appartement_id, "appartement_code": c.appartement.code,
         "niveau": str(c.appartement.niveau)}
        for c in chambres if c.code not in ouverts and c.appartement.code not in ouverts]})


@api_view(["POST"])
@permission_classes([AccesGuestHouse])
def attribuer_demande(request, demande_id):
    """Attribue une CHAMBRE Guest House à la demande d'hébergement d'un expatrié (residences.Demande) et la
    VALIDE si elle était en attente (même effet que « Valider » dans Demandes : statut, traité par,
    notification au demandeur). Le séjour prévu est créé aux dates de la demande."""
    d = _demande_hebergement_expatrie(demande_id)
    if not d:
        return Response({"error": "Demande d'hébergement d'expatrié introuvable."}, status=404)
    if d.statut in ("annulee", "rejetee"):
        return Response({"error": "Cette demande est annulée ou rejetée."}, status=400)
    from .suivi import annoncer, noter_vue
    pers = getattr(d.demandeur, "personnel", None)
    arr, dep, transit = besoin_hebergement(d)
    data = {
        "piece": request.data.get("piece") or None,
        "personnel": getattr(pers, "id", None),
        "occupant_nom": d.demandeur.get_full_name() or d.demandeur.username,
        "demande": d.id, "date_arrivee": request.data.get("date_arrivee") or arr,
        "date_depart": request.data.get("date_depart") or dep, "notes": request.data.get("notes", ""),
        "type_resident": request.data.get("type_resident") or ("transitoire" if transit else ""), "ignorer_conflit_residence": request.data.get("ignorer_conflit_residence"),
        "vers": vers_apres_transit(d) if transit else "", "heure_depart": request.data.get("heure_depart") or None,
        "provenance": provenance_transit(d) if transit else "",
    }
    if data["provenance"] == "aeroport":
        data["heure_arrivee"] = _heure_arrivee_vol(d, data["date_arrivee"])
    ser = OccupationGHSerializer(data=data)
    ser.is_valid(raise_exception=True)
    with transaction.atomic():
        o = ser.save(enregistre_par=request.user)
        noter_vue(o)
        HebergementExterneGH.objects.filter(demande=d, annule=False).update(annule=True)
        annuler_hotels(d)
        if transit:
            # Passage par la Guest House pendant un voyage : la demande de voyage garde son propre circuit
            # de validation (Centre de mobilité) ; on prévient seulement le voyageur de sa chambre.
            d.notifier_demandeur(f"🏨 Passage par la Guest House : chambre {o.piece.code} (appartement "
                                 f"{o.appartement.code}) du {_fr(o.date_arrivee)} au {_fr(o.date_depart)}.")
        elif d.statut in d.A_DECIDER:
            d.statut = "validee"
            d.traite_par = request.user
            d.residence_attribuee = o.piece.code[:20]
            d.commentaire_admin = f"Guest House — chambre {o.piece.code} (appartement {o.appartement.code})"
            d.date_traitement = timezone.now()
            d.save()
            d.notifier_demandeur(f"✅ Votre demande d'hébergement est validée.\n🏨 Guest House : chambre {o.piece.code}, "
                                 f"appartement {o.appartement.code}.")
    annoncer(o, None, request.user, sauf={d.demandeur_id})      # le demandeur vient d'être prévenu
    return Response(OccupationGHSerializer(o).data, status=201)


@api_view(["POST"])
@permission_classes([AccesGuestHouse])
def refuser_demande(request, demande_id):
    """Refus motivé d'une demande d'hébergement d'expatrié (même règle que « Rejeter » dans Demandes)."""
    d = _demande_hebergement_expatrie(demande_id, transit_accepte=False)
    if not d:
        return Response({"error": "Demande d'hébergement d'expatrié introuvable."}, status=404)
    if d.statut not in d.A_DECIDER:
        return Response({"error": "Cette demande a déjà été traitée."}, status=400)
    motif = (request.data.get("commentaire") or "").strip()
    if not motif:
        return Response({"error": "Vous devez justifier le refus."}, status=400)
    d.statut = "rejetee"
    d.traite_par = request.user
    d.commentaire_admin = motif
    d.date_traitement = timezone.now()
    d.save()
    d.notifier_demandeur(f"❌ Votre demande d'hébergement a été refusée.\nMotif : {motif}")
    return Response({"ok": True})


def _fr(dte):
    return dte.strftime("%d/%m/%Y") if dte else "—"


@api_view(["POST"])
@permission_classes([AccesGuestHouse])
def hebergement_externe(request, demande_id):
    """Pas de chambre libre à la Guest House : la personne est logée à l'HÔTEL (« hotel », nom facultatif mais
    conseillé) ou se loge PAR SES PROPRES MOYENS (« autonome »). Une demande d'hébergement en attente est
    alors traitée (validée avec cette solution) ; un passage en transit n'affecte pas la demande de voyage.
    La personne est prévenue."""
    d = _demande_hebergement_expatrie(demande_id)
    if not d:
        return Response({"error": "Demande d'expatrié introuvable."}, status=404)
    if d.statut in ("annulee", "rejetee"):
        return Response({"error": "Cette demande est annulée ou rejetée."}, status=400)
    solution = request.data.get("solution")
    if solution not in ("hotel", "autonome"):
        return Response({"error": "Solution attendue : « hotel » ou « autonome »."}, status=400)
    if OccupationGH.objects.filter(demande=d, statut__in=("prevue", "en_cours")).exists():
        return Response({"error": "Une chambre de la Guest House est déjà attribuée : annulez d'abord ce séjour."}, status=400)
    arr, dep, transit = besoin_hebergement(d)
    nom_hotel = str(request.data.get("nom_hotel") or "").strip()[:150]
    pers = getattr(d.demandeur, "personnel", None)
    with transaction.atomic():
        HebergementExterneGH.objects.filter(demande=d, annule=False).update(annule=True)
        annuler_hotels(d)
        e = HebergementExterneGH.objects.create(
            demande=d, personnel=pers, occupant_nom=d.demandeur.get_full_name() or d.demandeur.username,
            solution=solution, nom_hotel=nom_hotel, adresse=str(request.data.get("adresse") or "").strip()[:250],
            date_arrivee=arr, date_depart=dep, notes=str(request.data.get("notes") or "")[:2000], cree_par=request.user)
        if solution == "hotel":
            if arr:      # un vrai séjour : visible dans son parcours et son accueil, avec ses transferts aéroport
                o = OccupationGH(hotel=True, hotel_nom=nom_hotel, hotel_adresse=e.adresse, hotel_chambre=str(request.data.get("chambre_hotel") or "").strip()[:30], hotel_tel=str(request.data.get("telephone") or "").strip()[:40], personnel=pers, occupant_nom=e.occupant_nom,
                                 demande=d, date_arrivee=arr, date_depart=dep, type_resident="transitoire" if transit else "", provenance=provenance_transit(d) if transit else "",
                                 vers=vers_apres_transit(d) if transit else "", heure_arrivee=_heure_arrivee_vol(d, arr) if transit and provenance_transit(d) == "aeroport" else None, enregistre_par=request.user)
                from .hotels import completer
                completer(o)
                o.save()
            texte = (f"La Guest House n'a pas de chambre libre du {_fr(arr)} au {_fr(dep)} : vous serez hébergé à "
                     f"l'hôtel{(' ' + nom_hotel) if nom_hotel else ''}{(' (' + e.adresse + ')') if e.adresse else ''}.")
        else:
            texte = (f"La Guest House n'a pas de chambre libre du {_fr(arr)} au {_fr(dep)} : merci de prévoir "
                     f"votre hébergement par vos propres moyens.")
        if e.notes:
            texte += f"\n{e.notes}"
        if not transit and d.statut in d.A_DECIDER:
            d.statut = "validee"
            d.traite_par = request.user
            d.residence_attribuee = ""
            d.commentaire_admin = texte[:1000]
            d.date_traitement = timezone.now()
            d.save()
        d.notifier_demandeur(f"🏨 {texte}")
    return Response({"id": e.id, "solution": e.solution, "nom_hotel": e.nom_hotel,
                     "date_arrivee": e.date_arrivee, "date_depart": e.date_depart}, status=201)


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def residences(request):
    """Page « Résidences » de l'Admin Guest House (16/12/2026, Edgar : « hébergement comme au camp, les
    chambres viennent du BIM ») : chaque chambre créée dans le jumeau numérique, avec son état réel du jour,
    son occupant actuel / prochain et ses pannes ouvertes. Même règle d'état que la maquette 3D (etats.py)."""
    from .etats import chambres_avec_etat
    from .residents_permanents import resume, titulaires
    j = timezone.localdate()
    lignes, droits = [], titulaires()
    for c in chambres_avec_etat(j):
        p = c["piece"]
        actuel = c["occupant"]
        prochain = next((o for o in c["occupations"] if o.date_arrivee > j), None)
        nom = lambda o: (o.occupant_nom or (f"{o.personnel.nom} {o.personnel.prenom}".strip() if o.personnel else "")) if o else ""
        lignes.append({
            "id": p.id, "code": p.code, "nom": p.nom, "appartement": p.appartement_id, "appartement_code": p.appartement.code,
            "niveau": p.appartement.niveau.nom or f"Niveau {p.appartement.niveau.numero}", "niveau_numero": p.appartement.niveau.numero,
            "etat": c["etat"], "occupant": nom(actuel), "arrivee": actuel.date_arrivee if actuel else None,
            "depart": actuel.date_depart if actuel else None, "type_resident": actuel.type_resident if actuel else "",
            "depart_depasse": bool(actuel and actuel.date_depart and actuel.date_depart < j), "prochain": nom(prochain),
            "prochaine_arrivee": prochain.date_arrivee if prochain else None,
            "incidents": [{"id": i.id, "titre": i.titre, "statut": i.statut} for i in c["incidents"]],
            "titulaire": resume(droits[p.id]) if p.id in droits else None,
        })
    return Response({"date": j, "chambres": lignes})


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def residents(request):
    """Tous les résidents logés ou attendus à la Guest House avec leur DATE DE DÉPART (réunion du 17/12/2026 :
    « connaître les dates de départ de tous les résidents »). Séjours en cours puis prévus ; date de départ
    croissante, séjours sans date de départ à la fin (à renseigner). ?type=transitoire|semi_resident|permanent|aucun."""
    j = timezone.localdate()
    qs = (OccupationGH.objects.filter(statut__in=("prevue", "en_cours"))
          .select_related("appartement", "appartement__niveau", "piece", "personnel__user", "demande"))
    from .sejours import vol_de
    from .transferts import manquants
    qs = qs.prefetch_related("transferts")
    t = request.query_params.get("type")
    if t == "aucun":
        qs = qs.filter(type_resident="")
    elif t:
        qs = qs.filter(type_resident=t)
    lignes = []
    for o in qs:
        niv = o.appartement.niveau
        lignes.append({
            "id": o.id, "personnel": o.personnel_id, "occupant": o.occupant_nom or (f"{o.personnel.nom} {o.personnel.prenom}".strip() if o.personnel else ""),
            "societe": getattr(o.personnel, "societe", "") or "", "type_resident": o.type_resident,
            "type_resident_label": o.get_type_resident_display() if o.type_resident else "",
            "chambre": o.piece.code if o.piece else "", "appartement": o.appartement.code,
            "niveau": niv.nom or f"Niveau {niv.numero}", "niveau_numero": niv.numero,
            "statut": o.statut, "date_arrivee": o.date_arrivee, "date_depart": o.date_depart,
            "jours_restants": (o.date_depart - j).days if o.date_depart else None,
            "vers": o.vers, "heure_depart": o.heure_depart.strftime("%H:%M") if o.heure_depart else "", "vol": vol_de(o),
            "provenance": o.provenance, "heure_arrivee": o.heure_arrivee.strftime("%H:%M") if o.heure_arrivee else "", "transferts_a_organiser": manquants(o),
            # Peut-elle ouvrir l'application ? L'accès de passage est automatique dès que le séjour est relié à une fiche qui a un compte
            "acces": "non_relie" if not o.personnel_id else "ok" if o.personnel.actif and o.personnel.user_id and o.personnel.user.is_active else "sans_compte",
        })
    lignes.sort(key=lambda x: (x["date_depart"] is None, x["date_depart"] or j, x["occupant"]))
    compte = {k: sum(1 for x in lignes if x["type_resident"] == k) for k, _ in OccupationGH.TYPES_RESIDENT}
    compte["aucun"] = sum(1 for x in lignes if not x["type_resident"])
    return Response({"date": j, "residents": lignes, "par_type": compte,
                     "sans_date_depart": sum(1 for x in lignes if not x["date_depart"]),
                     "types": [{"code": k, "label": v} for k, v in OccupationGH.TYPES_RESIDENT]})


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def rapport(request):
    """Rapport Guest House à la demande (même contenu que le rapport automatique « guesthouse »)."""
    from accounts.rapports_email import generer_contenu_rapport
    opts = {k: request.query_params.get(k) for k in ("gh_jours", "gh_debut", "gh_fin", "details") if request.query_params.get(k)}
    if "details" in opts:
        opts["details"] = str(opts["details"]).lower() in ("1", "true", "oui")
    sujet, html = generer_contenu_rapport("Rapport Guest House", "guesthouse", opts, largeur=960)
    return Response({"sujet": sujet, "html": html})


@api_view(["GET"])
@permission_classes([AccesGuestHouse])
def historique(request):
    """Historique de la Guest House (« Pilotage & Analyse › Historique », 16/12/2026, Edgar) : séjours terminés,
    hébergements hors Guest House, demandes traitées des expatriés (voyages + hébergement GH), voyages des
    expatriés effectués, pannes de la Guest House clôturées / résolues. Période ?debut=&fin= (défaut : 90 jours),
    ?type= pour ne garder qu'une famille. Données réelles uniquement."""
    from maintenance.models import Incident
    from residences.models import Demande
    from voyages.models import Voyage
    j = timezone.localdate()
    fin = _date(request.query_params.get("fin")) or j
    debut = _date(request.query_params.get("debut")) or (fin - datetime.timedelta(days=89))
    t = request.query_params.get("type") or ""
    lignes = []

    if t in ("", "sejour"):
        for o in (OccupationGH.objects.filter(statut__in=("terminee", "annulee"))
                  .filter(Q(date_depart__gte=debut, date_depart__lte=fin) | Q(date_depart__isnull=True, date_arrivee__gte=debut, date_arrivee__lte=fin))
                  .select_related("appartement", "piece", "personnel")):
            nom = o.occupant_nom or (f"{o.personnel.nom} {o.personnel.prenom}".strip() if o.personnel else "")
            lignes.append({"date": o.date_depart or o.date_arrivee, "type": "sejour", "titre": f"{nom or '—'} · {o.piece.code if o.piece else o.appartement.code}",
                           "detail": f"{o.date_arrivee:%d/%m/%Y} → {o.date_depart:%d/%m/%Y}" if o.date_depart else f"arrivée {o.date_arrivee:%d/%m/%Y}",
                           "statut": o.get_statut_display()})
    if t in ("", "externe"):
        for e in (HebergementExterneGH.objects.filter(date_arrivee__isnull=False, date_arrivee__lte=fin)
                  .filter(Q(date_depart__isnull=True) | Q(date_depart__gte=debut))):
            lignes.append({"date": e.date_depart or e.date_arrivee, "type": "externe",
                           "titre": f"{e.occupant_nom or '—'} · {'Hôtel ' + e.nom_hotel if e.solution == 'hotel' else 'se loge seul'}",
                           "detail": e.adresse or "", "statut": "Annulé" if e.annule else e.get_solution_display()})
    if t in ("", "demande"):
        dem = (Demande.objects.filter(demandeur__personnel__est_expatrie=True)
               .filter(Q(type_demande="voyage") | Q(type_demande="reservation_residence", donnees__hebergement="guesthouse"))
               .exclude(statut__in=Demande.A_DECIDER)
               .filter(Q(date_traitement__date__gte=debut, date_traitement__date__lte=fin)
                       | Q(date_traitement__isnull=True, date_creation__date__gte=debut, date_creation__date__lte=fin))
               .select_related("demandeur"))
        for d in dem:
            u = d.demandeur
            lignes.append({"date": (d.date_traitement or d.date_creation).date(), "type": "demande",
                           "titre": f"{(u.get_full_name() or u.username) if u else '—'} · {'voyage' if d.type_demande == 'voyage' else 'hébergement'}",
                           "detail": (d.commentaire_admin or "")[:160], "statut": d.get_statut_display()})
    if t in ("", "voyage"):
        for v in (Voyage.objects.filter(personnel__est_expatrie=True, date_depart__gte=debut, date_depart__lte=min(fin, j))
                  .select_related("personnel")):
            p = v.personnel
            lignes.append({"date": v.date_depart, "type": "voyage", "titre": f"{(p.nom + ' ' + p.prenom).strip() if p else '—'} · {v.origine or '—'} → {v.destination or '—'}",
                           "detail": "", "statut": v.get_statut_display() if hasattr(v, "get_statut_display") else v.statut})
    from .droits_warehouse import droits_de
    from .models import MouvementStockGH
    if t in ("", "stock") and droits_de(request.user) - {"demander"}:      # ce qui est entré ou sorti du warehouse, corrections comprises
        for m in (MouvementStockGH.objects.filter(date_reelle__range=(debut, fin), transfert_de__isnull=True).select_related("article").order_by("-date_reelle", "-id")[:1500]):
            q = f"{m.quantite.normalize():f}".replace(".", ",")
            lignes.append({"date": m.date_reelle, "type": "stock", "titre": f"{m.article.nom} · {'+' if m.quantite > 0 else ''}{q} {m.article.unite}",
                           "detail": " · ".join(x for x in (m.get_motif_display() if m.motif else "", m.destination, m.reference, m.par_nom) if x), "statut": m.get_type_mouvement_display()})
    if t in ("", "evenement"):
        from evenements.models import Evenement
        for e in Evenement.objects.filter(guesthouse=True, statut__in=("termine", "annule"), date_debut__date__range=(debut, fin)).only("id", "titre", "lieu", "statut", "type_event", "date_debut"):
            lignes.append({"date": e.date_debut.date(), "type": "evenement", "titre": e.titre, "detail": " · ".join(x for x in (e.get_type_event_display(), e.lieu) if x), "statut": e.get_statut_display()})
    if t in ("", "plainte"):
        from accounts.perimetres import q_plaintes_guesthouse
        from residences.models import Plainte
        for p in (Plainte.objects.filter(q_plaintes_guesthouse(), statut__in=("resolue", "confirmee", "cloturee", "rejetee"))
                  .filter(Q(date_resolution__date__gte=debut, date_resolution__date__lte=fin) | Q(date_resolution__isnull=True, date_creation__date__gte=debut, date_creation__date__lte=fin))
                  .select_related("occupant").defer("photo_base64", "photo_resolution_base64", "occupant__qr_code_data")):
            lignes.append({"date": (p.date_resolution or p.date_creation).date(), "type": "plainte", "titre": f"{p.chambre_gh} · {p.occupant.nom} {p.occupant.prenom}".strip() if p.occupant else p.chambre_gh,
                           "detail": f"{p.categorie} : {p.description[:120]}", "statut": p.get_statut_display()})
    if t in ("", "maintenance"):
        for i in (Incident.objects.filter(guesthouse=True, statut__in=("resolu", "cloture", "annule"))
                  .filter(Q(date_resolution__date__gte=debut, date_resolution__date__lte=fin)
                          | Q(date_resolution__isnull=True, date_creation__date__gte=debut, date_creation__date__lte=fin))):
            lignes.append({"date": (i.date_resolution or i.date_creation).date(), "type": "maintenance",
                           "titre": f"{i.residence} · {i.titre}", "detail": i.get_categorie_display() if hasattr(i, "get_categorie_display") else i.categorie,
                           "statut": i.get_statut_display()})
    lignes.sort(key=lambda x: x["date"], reverse=True)
    return Response({"debut": debut, "fin": fin, "lignes": lignes[:3000], "tronque": len(lignes) > 3000})


# ── Warehouse de la Guest House (18/12/2026) : entrepôt séparé du bar du camp ────────────────────────────────
class ArticleStockGHViewSet(viewsets.ModelViewSet):
    """Catalogue du warehouse. ?q= (nom / référence), ?categorie=, ?bas=1 (stock ≤ seuil), ?actifs=1.
    Le stock n'est jamais écrit directement : « stock_initial » à la création = une entrée « inventaire »,
    puis action `mouvement`. Un article qui a des mouvements n'est pas effacé : il est retiré (actif = non)."""
    from .serializers import ArticleStockGHSerializer as serializer_class
    pagination_class = None

    def get_permissions(self):
        from .droits_warehouse import CODES, exiger
        return [exiger(*CODES)()] if self.action in ("list", "retrieve", "categories", "unites", "etiquettes") else [exiger("gerer", "delivrer")()] if self.action == "transfert" else [exiger("gerer")()]

    def get_serializer_context(self):
        from .demandes_stock import reserves
        from .achats import en_commande
        from .models import CategorieGH
        from .biens import suivis_par_article
        from .lots import inutilisables
        return {**super().get_serializer_context(), "suivis": suivis_par_article(), "inutilisables": inutilisables(), "reserves": reserves(), "en_commande": en_commande(),
                "familles": {n.lower(): f for n, f in CategorieGH.objects.exclude(famille=None).values_list("nom", "famille__nom")}}

    def get_queryset(self):
        from decimal import Decimal
        from django.db.models import Count, DecimalField, F, Max, OuterRef, Subquery, Sum, Value
        from django.db.models.functions import Coalesce
        from .models import ArticleStockGH, MouvementStockGH
        entrees = MouvementStockGH.objects.filter(article=OuterRef("pk"), type_mouvement="entree", annulation__isnull=True)
        achats = entrees.filter(prix_unitaire__isnull=False)
        il_y_a_30j = timezone.localdate() - datetime.timedelta(days=30)
        zero = Value(Decimal(0), output_field=DecimalField(max_digits=14, decimal_places=3))
        # Prix = dernier prix d'achat SAISI (jamais estimé) ; sorties_30j = quantités sorties, en positif
        qs = ArticleStockGH.objects.annotate(
            nb_mouvements=Count("mouvements"), dernier_mouvement=Max("mouvements__date"),
            dernier_prix=Subquery(achats.order_by("-date_reelle", "-id").values(
                p=Coalesce(F("montant") / F("quantite"), F("prix_unitaire"), output_field=DecimalField(max_digits=20, decimal_places=6)))[:1]),
            dernier_fournisseur=Subquery(entrees.exclude(fournisseur="").order_by("-date_reelle", "-id").values("fournisseur")[:1]),
            sorties_30j=-Coalesce(Sum("mouvements__quantite", filter=~Q(mouvements__motif__in=("suivi_unite", "retour_fourn")) & Q(mouvements__type_mouvement="sortie", mouvements__annulation__isnull=True,
                                                                       mouvements__date_reelle__gte=il_y_a_30j)), zero)).order_by("nom").select_related("fournisseur_habituel").prefetch_related("par_emplacement__emplacement", "conditionnements")
        p = self.request.query_params
        if p.get("q"):
            qs = qs.filter(Q(nom__icontains=p["q"]) | Q(reference__icontains=p["q"]))
        if p.get("categorie"):
            qs = qs.filter(categorie=p["categorie"])
        if p.get("actifs") == "1":
            qs = qs.filter(actif=True)
        if p.get("bas") == "1":
            qs = qs.filter(seuil_alerte__gt=0, stock__lte=F("seuil_alerte"), actif=True)
        return qs

    def perform_create(self, serializer):
        from .warehouse import MouvementRefuse, enregistrer
        initial = self.request.data.get("stock_initial")
        from .droits_warehouse import MESSAGE_DEMARRAGE, demarrage_termine
        if initial not in (None, "", 0, "0") and demarrage_termine():
            raise serializers.ValidationError({"stock_initial": MESSAGE_DEMARRAGE})
        with transaction.atomic():
            art = serializer.save()
            if initial not in (None, "", 0, "0"):
                try:
                    enregistrer(art.pk, "correction", initial, self.request.user, "inventaire", commentaire="Stock initial", emplacement=self.request.data.get("emplacement"))
                except MouvementRefuse as e:
                    raise serializers.ValidationError({"stock_initial": str(e)})

    def destroy(self, request, *args, **kwargs):
        art = self.get_object()
        try:
            with transaction.atomic():      # jamais utilisé : effacé
                art.delete()
        except ProtectedError:      # mouvement, objet, demande, commande, inventaire… : retiré, rien n'est perdu
            art.actif = False
            art.save(update_fields=["actif"])
            return Response({"archive": True, "message": "Article retiré du catalogue (son historique est conservé)."})
        return Response(status=204)

    @action(detail=True, methods=["post"])
    def mouvement(self, request, pk=None):
        """Entrée directe, dons et retours seulement : {type: entree, motif: don|retour|autre, quantite, commentaire, cle?, date_reelle?, emplacement?, …}"""
        from .serializers import MouvementStockGHSerializer
        from .warehouse import MouvementRefuse, enregistrer
        art = self.get_object()
        d = request.data
        # Lot 1b : une sortie ou une correction passe par une demande validée par une autre personne
        if d.get("type") in ("sortie", "correction"):
            return Response({"error": "Une sortie ou une correction passe par une demande, validée par une autre personne."}, status=400)
        # Bons et entrées directes (Edgar, 23/12/2026) : un achat ne peut pas contourner la commande et son contrôle
        if d.get("type") == "entree":
            sans_prix = all(d.get(k) in (None, "", 0, "0") for k in ("prix_unitaire", "prix_conditionnement"))
            if d.get("motif") not in ("don", "retour", "autre") or not sans_prix:
                return Response({"error": "Un achat n'entre plus directement en stock : faites une demande d'achat, puis réceptionnez la commande. L'entrée directe sert aux dons et aux retours."}, status=400)
            if not str(d.get("commentaire") or "").strip():
                return Response({"error": "Indiquez d'où viennent ces articles."}, status=400)
        try:
            m = enregistrer(art.pk, d.get("type"), d.get("quantite"), request.user, d.get("motif") or None,
                            prix_unitaire=d.get("prix_unitaire"), fournisseur=d.get("fournisseur"), reference=d.get("reference"),
                            destination=d.get("destination"), commentaire=d.get("commentaire"),
                            date_reelle=d.get("date_reelle"), cle=d.get("cle"), emplacement=d.get("emplacement"),
                            peremption=d.get("peremption"), reference_lot=d.get("reference_lot"), conditionnement=d.get("conditionnement"), coefficient=d.get("coefficient"), prix_conditionnement=d.get("prix_conditionnement"))
        except MouvementRefuse as e:
            return Response({"error": str(e)}, status=400)
        # Même saisie envoyée deux fois : on renvoie la ligne déjà enregistrée, sans rien recompter
        return Response(MouvementStockGHSerializer(m).data, status=200 if getattr(m, "deja", False) else 201)

    @action(detail=True, methods=["post"])
    def transfert(self, request, pk=None):
        """{de, vers, quantite, commentaire?, date_reelle?, cle?} : deux lignes liées, stock total inchangé."""
        from .serializers import MouvementStockGHSerializer
        from .warehouse import MouvementRefuse, transferer
        d = request.data
        try:
            m = transferer(self.get_object().pk, d.get("de"), d.get("vers"), d.get("quantite"), request.user, d.get("commentaire"), d.get("date_reelle"), d.get("cle"), d.get("lot"))
        except MouvementRefuse as e:
            return Response({"error": str(e)}, status=400)
        return Response(MouvementStockGHSerializer(m).data, status=200 if getattr(m, "deja", False) else 201)

    @action(detail=False, methods=["post"])
    def etiquettes(self, request):
        """{articles: [id]} → codes QR des articles (le code permanent, rien d'autre) à coller sur les étagères."""
        from .biens import LOT_MAX
        from .biens_views import etiquette
        from .models import ArticleStockGH
        ids = request.data.get("articles")
        if not isinstance(ids, list) or not ids or len(ids) > LOT_MAX or not all(str(i).isdigit() for i in ids):
            return Response({"error": f"Choisissez de 1 à {LOT_MAX} articles."}, status=400)
        return Response([etiquette(a.code, a.nom) for a in ArticleStockGH.objects.filter(pk__in=ids).order_by("nom")])

    @action(detail=False, methods=["get"])
    def unites(self, request):
        from .models import ArticleStockGH, ConditionnementGH
        from .warehouse import UNITES_PAR_DEFAUT
        return Response({"unites": sorted({*UNITES_PAR_DEFAUT, *ArticleStockGH.objects.exclude(unite="").values_list("unite", flat=True).distinct()}, key=str.lower),
                         "conditionnements": sorted({"carton", "pack", "caisse", "palette", *ConditionnementGH.objects.values_list("nom", flat=True).distinct()}, key=str.lower)})

    @action(detail=False, methods=["get"])
    def categories(self, request):
        from .models import ArticleStockGH, CategorieGH
        from .warehouse import CATEGORIES_PAR_DEFAUT
        noms = {}
        for c in [*CategorieGH.objects.values_list("nom", flat=True), *ArticleStockGH.objects.exclude(categorie="").values_list("categorie", flat=True).distinct(), *CATEGORIES_PAR_DEFAUT]:
            noms.setdefault(c.lower(), c)
        return Response(sorted(noms.values(), key=str.lower))

    @action(detail=False, methods=["post"], url_path="import-achats")
    def import_achats(self, request):
        from .droits_warehouse import MESSAGE_DEMARRAGE, demarrage_termine
        from .import_achats import importer
        if demarrage_termine():
            return Response({"error": MESSAGE_DEMARRAGE}, status=403)
        f = request.FILES.get("fichier")
        if not f:
            return Response({"error": "Choisissez un fichier (.xlsx ou .csv)."}, status=400)
        try:
            res = importer(f, request.user, confirmer=str(request.data.get("confirmer")) in ("1", "true", "oui"))
        except ValueError as e:
            return Response({"error": str(e)}, status=400)
        return Response(res, status=201 if res["importe"] else 200)


class EmplacementStockGHViewSet(viewsets.ModelViewSet):
    """Emplacements du warehouse. Un emplacement qui a servi n'est pas effacé : il est retiré de la liste, une fois vide."""
    from .serializers import EmplacementStockGHSerializer as serializer_class
    pagination_class = None

    def get_permissions(self):
        from .droits_warehouse import CODES, exiger
        return [exiger(*CODES)()] if self.action in ("list", "retrieve") else [exiger("gerer")()]

    def get_queryset(self):
        from django.db.models import Count
        from .models import EmplacementStockGH
        from .warehouse import emplacement_principal
        emplacement_principal()
        return EmplacementStockGH.objects.annotate(nb_articles=Count("stocks", filter=Q(stocks__quantite__gt=0))).order_by("-principal", "nom")

    def destroy(self, request, *args, **kwargs):
        from .models import DemandeStockGH
        e = self.get_object()
        garder = e.principal or e.mouvements.exists() or e.biens.exists() or e.stocks.exists() or DemandeStockGH.objects.filter(emplacement=e).exists()
        if not garder:
            try:
                with transaction.atomic():
                    e.delete()
            except ProtectedError:      # réception, inventaire…
                garder = True
        if garder:
            s = self.get_serializer(e, data={"actif": False}, partial=True)
            s.is_valid(raise_exception=True)
            s.save()
            return Response({"archive": True, "message": f"« {e.nom} » est retiré de la liste (son historique est conservé)."})
        return Response(status=204)


class MouvementStockGHViewSet(viewsets.ReadOnlyModelViewSet):
    """Journal du warehouse : ?debut=&fin= (AAAA-MM-JJ, défaut 30 jours, date réelle), ?type=, ?motif=, ?article=.
    POST <id>/annuler/ {justification} = contre-mouvement. Totaux : les mouvements annulés ne comptent pas.
    Réponse : {lignes, totaux: {entree|sortie|correction: {quantite, lignes}}, valeur_achats}."""
    from .serializers import MouvementStockGHSerializer as serializer_class
    pagination_class = None

    def get_permissions(self):
        from .droits_warehouse import exiger
        return [exiger("valider")()] if self.action == "annuler" else [exiger("consulter", "gerer", "valider", "delivrer")()]

    def get_queryset(self):
        from .models import MouvementStockGH
        p = self.request.query_params
        j = timezone.localdate()
        debut = _date(p.get("debut")) or (j - datetime.timedelta(days=30))
        fin = _date(p.get("fin")) or j
        qs = MouvementStockGH.objects.select_related("article", "lot", "annulation", "annule_de", "emplacement", "transfert_de__emplacement", "transfert_vers__emplacement").filter(date_reelle__gte=debut, date_reelle__lte=fin).order_by("-date_reelle", "-id")
        if (p.get("emplacement") or "").isdigit():
            from .warehouse import emplacement_principal
            ancien = Q(emplacement__isnull=True) if int(p["emplacement"]) == emplacement_principal().pk else Q(pk__in=[])
            qs = qs.filter(Q(emplacement=p["emplacement"]) | ancien)
        for cle, champ in (("type", "type_mouvement"), ("motif", "motif"), ("article", "article_id")):
            if p.get(cle):
                qs = qs.filter(**{champ: p[cle]})
        return qs

    def list(self, request, *args, **kwargs):
        qs = self.get_queryset()
        from django.db.models import Count, DecimalField, F, Sum
        from django.db.models.functions import Coalesce
        from .warehouse import nombre
        bons = qs.filter(annulation__isnull=True).exclude(type_mouvement="annulation").order_by()
        # « quantite » d'une correction : somme des écarts en valeur absolue
        totaux = {}
        for t, n, plus, moins in bons.values_list("type_mouvement").annotate(
                n=Count("id"), plus=Sum("quantite", filter=Q(quantite__gt=0)), moins=Sum("quantite", filter=Q(quantite__lt=0))):
            totaux[t] = {"quantite": nombre((plus or 0) - (moins or 0)), "lignes": n}
        valeur = bons.filter(type_mouvement="entree", prix_unitaire__isnull=False).aggregate(v=Sum(Coalesce(F("montant"), F("prix_unitaire") * F("quantite"), output_field=DecimalField(max_digits=20, decimal_places=5))))["v"]
        sorties = bons.filter(type_mouvement="sortie").exclude(motif__in=("retour_fourn", "suivi_unite")).aggregate(
            v=Sum(-F("quantite") * F("cout_unitaire"), output_field=DecimalField(max_digits=24, decimal_places=9)), sans=Count("id", filter=Q(cout_unitaire__isnull=True)))
        return Response({"lignes": self.get_serializer(qs[:2000], many=True).data, "totaux": totaux, "valeur_sorties": round(sorties["v"] or 0), "sorties_sans_cout": sorties["sans"],
                         "valeur_achats": round(valeur or 0), "nb": qs.count()})

    @action(detail=True, methods=["post"])
    def annuler(self, request, pk=None):
        from .models import MouvementStockGH
        from .warehouse import MouvementRefuse, annuler
        try:
            m = annuler(pk, request.data.get("justification"), request.user)
        except MouvementStockGH.DoesNotExist:
            return Response({"error": "Mouvement introuvable."}, status=404)
        except MouvementRefuse as e:
            return Response({"error": str(e)}, status=400)
        return Response(self.get_serializer(m).data, status=201)
