"""API des inventaires (lot 5). Règles : guesthouse/inventaires.py."""
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from . import inventaires as I
from .biens_views import VOIENT, _faire
from .droits_warehouse import CODES, droits_de, exiger
from .models import InventaireGH

LIENS = ("inventaire", "article", "emplacement", "lot", "bien", "mouvement")


class InventaireViewSet(viewsets.ViewSet):
    """Celui qui n'a que « Demander » voit seulement les inventaires qu'il doit compter."""

    def get_permissions(self):
        return [exiger("gerer")()] if self.action in ("create", "candidats") else [exiger(*CODES)()]

    def _tous(self, request):
        qs = InventaireGH.objects.prefetch_related("agents")
        return qs if droits_de(request.user) & set(VOIENT) else qs.filter(agents=request.user).exclude(statut="annule")

    def _json(self, i, request, droits=None):
        return {"id": i.pk, "numero": i.numero, "perimetre": i.perimetre, "perimetre_label": i.get_perimetre_display(), "nom": i.perimetre_nom, "lieu": i.lieu, "statut": i.statut, "statut_label": i.get_statut_display(),
                "createur": i.createur_nom, "date": i.date_creation, "cloture_le": i.cloture_le, "agents": [{"id": u.pk, "nom": u.get_full_name() or u.username} for u in i.agents.all()],
                "bilan": I.bilan(i), "actions": I.actions_possibles(i, request.user, droits), "a_faire": i.statut == "en_cours" and I.est_agent(i, request.user)}

    def list(self, request):
        droits = droits_de(request.user)
        return Response([self._json(i, request, droits) for i in self._tous(request)[:60]])

    def _detail(self, i, request, status=200):
        lignes = i.lignes.select_related(*LIENS).order_by("emplacement__nom", "attendu", "article__nom", "bien__designation", "id")
        participe = i.statut == "a_valider" and "valider" in droits_de(request.user) and I.a_participe(i, request.user)
        return Response({**self._json(i, request), "etapes": i.etapes, "a_participe": participe, "lignes": [I.ligne_json(l) for l in lignes]}, status=status)

    def _trouver(self, request, pk):
        return self._tous(request).filter(pk=pk).first() if str(pk).isdigit() else None

    def retrieve(self, request, pk=None):
        i = self._trouver(request, pk)
        return self._detail(i, request) if i else Response({"error": "Inventaire introuvable."}, status=404)

    def create(self, request):
        r, erreur = _faire(lambda: I.creer(request.data, request.user))
        return erreur or self._detail(r[0], request, 201 if r[1] else 200)

    @action(detail=False, methods=["get"])
    def candidats(self, request):
        return Response([{"id": u.pk, "nom": u.get_full_name() or u.username} for u in I.candidats()])

    @action(detail=True, methods=["post"], url_path="(?P<nom>compter|ajouter)")
    def ligne(self, request, pk=None, nom=None):
        """Réponse courte : les lignes changées et le bilan, pas tout l'inventaire."""
        if not self._trouver(request, pk):
            return Response({"error": "Inventaire introuvable."}, status=404)
        r, erreur = _faire(lambda: {"compter": I.compter, "ajouter": I.ajouter}[nom](pk, request.data, request.user))
        return erreur or Response({"lignes": [I.ligne_json(l) for l in r[0].lignes.select_related(*LIENS).filter(pk__in=r[1])], "bilan": I.bilan(r[0])})

    @action(detail=True, methods=["post"], url_path="(?P<nom>soumettre|valider|renvoyer|annuler|agents)")
    def transition(self, request, pk=None, nom=None):
        if not self._trouver(request, pk):
            return Response({"error": "Inventaire introuvable."}, status=404)
        _, erreur = _faire(lambda: I.ACTIONS[nom](pk, request.data, request.user))
        return erreur or self._detail(self._trouver(request, pk), request)
