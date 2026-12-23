"""API des lots et péremptions du warehouse (lot 3b)."""
from django.db import transaction
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from . import lots
from .droits_warehouse import droits_de, exiger
from .models import ArticleStockGH, EmplacementStockGH, LotStockGH
from .warehouse import MouvementRefuse, nombre

VOIENT = ("consulter", "valider", "delivrer", "approvisionner", "gerer")


class LotViewSet(viewsets.ViewSet):
    def get_permissions(self):
        return [exiger("gerer")()] if self.action in ("suivre", "dater") else [exiger("gerer", "delivrer")()] if self.action == "partial_update" else [exiger(*VOIENT)()]

    def _json(self, l, q, d, noms, jour):
        ou = [{"id": e, "nom": noms.get(e, ""), "quantite": nombre(n)} for (i, e), n in q.items() if i == l.pk and n > 0]
        delai, reste = d.get(l.article_id), (l.peremption - jour).days
        return {"id": l.id, "code": l.code, "reference": l.reference, "article": l.article_id, "article_nom": l.article.nom, "unite": l.article.unite, "categorie": l.article.categorie, "conservation": l.article.conservation, "peremption": l.peremption, "jours": reste,
                "etat": "perime" if reste < 0 else "isole" if l.isole else "bientot" if delai is not None and reste <= delai else "bon", "isole": l.isole, "raison": l.raison, "fournisseur": l.fournisseur.nom if l.fournisseur else "", "date_reception": l.date_reception,
                "quantite": nombre(sum(x["quantite"] for x in ou)) if ou else 0, "emplacements": ou}

    def _tous(self, qs, q=None):
        q = lots.quantites() if q is None else q
        return [self._json(l, q, self.delais, self.noms, timezone.localdate()) for l in qs.select_related("article", "fournisseur")]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.delais, self.noms = lots.delais(), dict(EmplacementStockGH.objects.values_list("pk", "nom"))

    def list(self, request):
        """Lots en stock, du plus proche de sa péremption au plus éloigné, et le stock encore sans date."""
        q = lots.quantites()
        arts = {a.pk: a for a in ArticleStockGH.objects.filter(par_lot=True)}
        return Response({"lots": self._tous(LotStockGH.objects.filter(pk__in={k[0] for k in q}), q), "suivis": len(arts), "sans_delai": len([a for a in arts if a not in self.delais]),
                         "a_dater": [{"article": a, "article_nom": arts[a].nom, "unite": arts[a].unite, "fractionnable": arts[a].fractionnable, "emplacement": e, "emplacement_nom": self.noms.get(e, ""), "quantite": nombre(n)} for (a, e), n in lots.sans_date().items()]})

    def retrieve(self, request, pk=None):
        """Traçabilité : chaque entrée et chaque sortie du lot."""
        l = LotStockGH.objects.filter(pk=pk) if str(pk).isdigit() else LotStockGH.objects.none()
        if not l.exists():
            return Response({"error": "Lot introuvable."}, status=404)
        lot = l.get()
        mv = lot.mouvements.select_related("emplacement").order_by("-id")
        entre = sum(m.quantite for m in mv if m.type_mouvement == "entree" or (m.motif == "mise_en_lot" and m.quantite > 0))
        droits = droits_de(request.user)
        return Response({**self._tous(l)[0], "recu": nombre(entre), "modifiable": bool(droits & {"gerer", "delivrer"}),
                         "mouvements": [{"id": m.id, "numero": m.numero, "type": m.get_type_mouvement_display(), "motif": m.get_motif_display(), "quantite": nombre(m.quantite), "destination": m.destination, "reference": m.reference, "emplacement": m.emplacement.nom if m.emplacement else "",
                                         "commentaire": m.commentaire, "par": m.par_nom, "le": m.date} for m in mv[:300]],
                         "historique": [{"le": h.history_date, "par": (h.history_user.get_full_name() or h.history_user.username) if h.history_user else "", "peremption": h.peremption, "isole": h.isole, "raison": h.raison} for h in lot.history.select_related("history_user").order_by("-history_date")[:20]]})

    def partial_update(self, request, pk=None):
        """{isole, raison} : préparer et délivrer, ou gérer. {peremption, reference} : gérer seulement."""
        if not str(pk).isdigit() or not LotStockGH.objects.filter(pk=pk).exists():
            return Response({"error": "Lot introuvable."}, status=404)
        if {"peremption", "reference"} & set(request.data) and "gerer" not in droits_de(request.user):
            return Response({"error": "Votre compte n'a pas la fonction « Gérer » dans le warehouse."}, status=403)
        try:
            lots.modifier(pk, request.data, request.user)
        except MouvementRefuse as e:
            return Response({"error": str(e)}, status=400)
        return self.retrieve(request, pk)

    @action(detail=False, methods=["post"])
    def dater(self, request):
        """{article, emplacement, quantite, peremption, reference_lot?, cle?}"""
        a = request.data.get("article")
        if not str(a or "").isdigit() or not ArticleStockGH.objects.filter(pk=a).exists():
            return Response({"error": "Article introuvable."}, status=404)
        try:
            lots.dater(a, request.data, request.user)
        except MouvementRefuse as e:
            return Response({"error": str(e)}, status=400)
        return self.list(request)

    @action(detail=False, methods=["post"])
    def suivre(self, request):
        """{articles: [id]} : ces articles sont désormais suivis par lot. Leur stock actuel devient « à dater »."""
        ids = request.data.get("articles")
        if not isinstance(ids, list) or not ids or len(ids) > 2000 or not all(str(i).isdigit() for i in ids):
            return Response({"error": "Choisissez au moins un article."}, status=400)
        with transaction.atomic():
            for a in ArticleStockGH.objects.select_for_update().filter(pk__in=ids, par_lot=False).order_by("pk"):
                a.par_lot = True
                a.save(update_fields=["par_lot"])
        return self.list(request)
