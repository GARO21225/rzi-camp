"""API des objets suivis à l'unité (lot 3a) : linge, équipements, mobilier, réformes."""
import base64
import io

from django.db.models import Count, Max, Q, Sum
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from . import biens
from .demandes_stock import PasLeDroit
from .droits_warehouse import droits_de, exiger
from .models import AppartementGH, BatimentGH, BienGH, EmplacementStockGH, NiveauGH, PieceGH, ReformeBienGH
from .warehouse import MouvementRefuse, emplacement_principal, nombre

VOIENT = ("consulter", "valider", "delivrer", "approvisionner", "gerer")
LIEUX = ("emplacement", "batiment", "niveau__batiment", "appartement", "piece__appartement")


def _lieu(b):
    for k in ("piece", "appartement", "niveau", "batiment", "emplacement"):
        if getattr(b, f"{k}_id"):
            return f"{k}:{getattr(b, f'{k}_id')}"
    return ""


def _json(b, droits, reformes, depuis=None):
    return {"id": b.id, "code": b.code, "genre": b.genre, "genre_label": b.get_genre_display(), "designation": b.designation, "marque": b.marque, "modele": b.modele, "numero_serie": b.numero_serie,
            "statut": b.statut, "statut_label": b.get_statut_display(), "etat": b.etat, "etat_label": b.get_etat_display(), "manquant_depuis": b.manquant_depuis, "nb_cycles": b.nb_cycles,
            "lieu": _lieu(b), "lieu_nom": biens.nom_lieu(b), "appartement": b.appartement_id or (b.piece.appartement_id if b.piece_id else None), "cout": nombre(b.cout_acquisition), "garantie_fin": b.garantie_fin,
            "article": b.article_id, "depuis": depuis, "reforme": reformes.get(b.id), "actions": biens.actions_de(b, droits, b.id in reformes)}


def _faire(f):
    try:
        return f(), None
    except PasLeDroit as e:
        return None, Response({"error": str(e)}, status=403)
    except MouvementRefuse as e:
        return None, Response({"error": str(e)}, status=400)


def etiquette(code, designation):
    import qrcode
    f = io.BytesIO()
    qrcode.make(code, box_size=5, border=1).save(f, "PNG")
    return {"code": code, "designation": designation, "qr": base64.b64encode(f.getvalue()).decode()}


class BienViewSet(viewsets.ViewSet):
    """?hors_parc=1 : réformés et fiches annulées seulement. Le lieu et le statut ne changent que par `agir`."""
    permission_classes = [exiger(*VOIENT)]

    def _liste(self, request, qs):
        droits, reformes = droits_de(request.user), biens.en_reforme()
        return [_json(b, droits, reformes, b.dernier) for b in qs.select_related(*LIEUX).annotate(dernier=Max("journal__le"))]

    def list(self, request):
        qs = BienGH.objects.filter(statut__in=biens.HORS_PARC) if request.query_params.get("hors_parc") == "1" else BienGH.objects.exclude(statut__in=biens.HORS_PARC)
        genre, _, pk = request.query_params.get("espace", "").partition(":")
        if genre in ("piece", "appartement") and pk.isdigit():      # fiche d'une pièce ou d'un appartement
            return Response({"biens": self._liste(request, qs.filter(Q(piece=pk) if genre == "piece" else Q(appartement=pk) | Q(piece__appartement=pk)))})
        parc = BienGH.objects.exclude(statut__in=biens.HORS_PARC).order_by().values_list("genre")
        valeurs = {g: {"nb": n, "valeur": round(v or 0), "sans_cout": s} for g, n, v, s in parc.annotate(n=Count("id"), v=Sum("cout_acquisition"), s=Count("id", filter=Q(cout_acquisition=None)))}
        return Response({"biens": self._liste(request, qs[:5000]), "valeurs": valeurs, "reformes": ReformeBienGH.objects.filter(statut="en_attente").count()})

    def retrieve(self, request, pk=None):
        b = BienGH.objects.select_related(*LIEUX, "article", "fournisseur").prefetch_related("journal__incident__assigne_a", "reformes").filter(pk=pk).first() if str(pk).isdigit() else None
        if not b:
            return Response({"error": "Objet introuvable."}, status=404)
        st, ac = dict(BienGH.STATUTS), dict(BienGH.ETATS)
        lignes = list(b.journal.all())
        r = b.reformes.first()
        return Response({**_json(b, droits_de(request.user), biens.en_reforme([b.pk]), lignes[0].le if lignes else None), "date_acquisition": b.date_acquisition, "fournisseur": b.fournisseur_id, "fournisseur_nom": b.fournisseur.nom if b.fournisseur else "",
                         "article_nom": b.article.nom if b.article else "", "article_code": b.article.code if b.article else "", "notes": b.notes, "modifiable": "gerer" in droits_de(request.user) and b.statut not in biens.HORS_PARC,
                         "espace_code": b.piece.code if b.piece_id else b.appartement.code if b.appartement_id else "", "batiment_code": (b.piece.appartement if b.piece_id else b.appartement).niveau.batiment.code if b.piece_id or b.appartement_id else "",
                         "derniere_reforme": {"numero": r.numero, "statut": r.get_statut_display(), "motif": r.motif, "par": r.demandeur_nom, "decideur": r.decideur_nom} if r else None,
                         "journal": [{"id": x.id, "action": x.action, "de_statut": st.get(x.de_statut, ""), "statut": st.get(x.statut, x.statut), "de_lieu": x.de_lieu, "lieu": x.lieu, "etat": ac.get(x.etat, x.etat), "commentaire": x.commentaire, "par": x.par_nom, "le": x.le,
                                      "incident": {"id": x.incident.id, "titre": x.incident.titre, "statut": x.incident.get_statut_display(), "clos": x.incident.statut in ("resolu", "cloture", "annule"),
                                                   "responsable": (x.incident.assigne_a.get_full_name() or x.incident.assigne_a.username) if x.incident.assigne_a else "", "resolution": x.incident.commentaire_resolution} if x.incident else None} for x in lignes]})

    def _creer(self, request, faire):
        r, erreur = _faire(lambda: faire(request.data, request.user))
        if erreur:
            return erreur
        return Response({"biens": self._liste(request, BienGH.objects.filter(pk__in=[b.pk for b in r[0]]))}, status=201 if r[1] else 200)

    def create(self, request):
        return self._creer(request, biens.creer)

    @action(detail=False, methods=["post"])
    def identifier(self, request):
        return self._creer(request, biens.identifier)

    @action(detail=False, methods=["post"])
    def agir(self, request):
        r, erreur = _faire(lambda: biens.agir(request.data, request.user))
        return erreur or Response({"biens": self._liste(request, BienGH.objects.filter(pk__in=[b.pk for b in r]))})

    def partial_update(self, request, pk=None):
        if not str(pk).isdigit() or not BienGH.objects.filter(pk=pk).exists():
            return Response({"error": "Objet introuvable."}, status=404)
        _, erreur = _faire(lambda: biens.modifier(pk, request.data, request.user))
        return erreur or self.retrieve(request, pk)

    @action(detail=False, methods=["get"])
    def lieux(self, request):
        """Où un objet peut aller : [{groupe, lieux: [{valeur, nom}]}], du warehouse aux pièces."""
        emplacement_principal()
        out = [{"groupe": "Warehouse", "lieux": [{"valeur": f"emplacement:{e.id}", "nom": e.nom} for e in EmplacementStockGH.objects.filter(actif=True)]}]
        pieces = {}
        for p in PieceGH.objects.filter(actif=True).select_related("type_piece").order_by("code"):
            pieces.setdefault(p.appartement_id, []).append({"valeur": f"piece:{p.id}", "nom": f"{p.code} {p.nom or p.type_piece.label}"})
        for a in AppartementGH.objects.filter(actif=True, niveau__batiment__actif=True).order_by("niveau__batiment", "niveau__numero", "code"):
            out.append({"groupe": f"Appartement {a.code}", "lieux": [{"valeur": f"appartement:{a.id}", "nom": f"{a.code}, tout l'appartement"}, *pieces.get(a.id, [])]})
        out.append({"groupe": "Parties communes", "lieux": [*({"valeur": f"batiment:{b.id}", "nom": b.nom} for b in BatimentGH.objects.filter(actif=True)),
                                                           *({"valeur": f"niveau:{n.id}", "nom": f"{n}, {n.batiment.nom}"} for n in NiveauGH.objects.filter(batiment__actif=True).select_related("batiment"))]})
        return Response([g for g in out if g["lieux"]])

    @action(detail=False, methods=["post"])
    def etiquettes(self, request):
        """{biens: [id]} → codes QR (le code de l'objet, rien d'autre) à imprimer."""
        ids = request.data.get("biens")
        if not isinstance(ids, list) or not ids or len(ids) > biens.LOT_MAX or not all(str(i).isdigit() for i in ids):
            return Response({"error": f"Choisissez de 1 à {biens.LOT_MAX} objets."}, status=400)
        return Response([etiquette(b.code, b.designation) for b in BienGH.objects.filter(pk__in=ids).order_by("code")])


class ReformeViewSet(viewsets.ViewSet):
    permission_classes = [exiger(*VOIENT)]

    def _json(self, r, user, droits):
        return {"id": r.id, "numero": r.numero, "motif": r.motif, "statut": r.statut, "statut_label": r.get_statut_display(), "raison": r.raison, "demandeur": r.demandeur_nom, "decideur": r.decideur_nom, "date": r.date_creation, "a_moi": r.demandeur_id == user.pk,
                "actions": biens.actions_reforme(r, user, droits), "biens": [{"id": b.id, "code": b.code, "designation": b.designation, "cout": nombre(b.cout_acquisition), "manquant": bool(b.manquant_depuis), "etat": b.get_etat_display()} for b in r.biens.all()]}

    def list(self, request):
        droits, qs = droits_de(request.user), ReformeBienGH.objects.prefetch_related("biens")
        if request.query_params.get("ouvertes") == "1":
            qs = qs.filter(statut="en_attente")
        return Response([self._json(r, request.user, droits) for r in qs[:200]])

    def create(self, request):
        r, erreur = _faire(lambda: biens.demander_reforme(request.data, request.user))
        return erreur or Response(self._json(r, request.user, droits_de(request.user)), status=201)

    @action(detail=True, methods=["post"], url_path="(?P<nom>valider|rejeter|annuler)")
    def decider(self, request, pk=None, nom=None):
        if not str(pk).isdigit() or not ReformeBienGH.objects.filter(pk=pk).exists():
            return Response({"error": "Demande introuvable."}, status=404)
        r, erreur = _faire(lambda: biens.decider_reforme(pk, nom, request.data, request.user))
        return erreur or Response(self._json(ReformeBienGH.objects.prefetch_related("biens").get(pk=r.pk), request.user, droits_de(request.user)))
