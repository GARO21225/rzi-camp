"""API de la préparation des chambres et du contrôle au départ (lot 4)."""
import datetime

from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from . import biens, preparations as P
from .reglages import reglage
from .biens_views import _faire
from .droits_warehouse import droits_de, exiger
from .models import ModelePreparationGH, OccupationGH, PreparationChambreGH
from .warehouse import nombre

VOIENT = ("consulter", "valider", "delivrer", "approvisionner", "gerer")


def _modele(m):
    return {"id": m.id, "nom": m.nom, "jours_min": m.jours_min, "jours_max": m.jours_max, "consignes": m.consignes, "actif": m.actif,
            "lignes": [{"article": l.article_id, "designation": l.article.nom if l.article else l.designation, "unite": l.article.unite if l.article else "pièce", "quantite": nombre(l.quantite), "retire": bool(l.article and not l.article.actif)} for l in m.lignes.all()]}


class ModeleViewSet(viewsets.ViewSet):
    def get_permissions(self):
        return [exiger(*VOIENT)()] if self.action == "list" else [exiger("gerer")()]

    def list(self, request):
        return Response({"modeles": [_modele(m) for m in ModelePreparationGH.objects.prefetch_related("lignes__article")], "objets": P.designations()})

    def _ecrire(self, m, request, status):
        r, erreur = _faire(lambda: P.ecrire_modele(m, request.data, request.user))
        return erreur or Response(_modele(ModelePreparationGH.objects.prefetch_related("lignes__article").get(pk=r.pk)), status=status)

    def create(self, request):
        return self._ecrire(ModelePreparationGH(), request, 201)

    def partial_update(self, request, pk=None):
        m = ModelePreparationGH.objects.filter(pk=pk).first() if str(pk).isdigit() else None
        return self._ecrire(m, request, 200) if m else Response({"error": "Modèle introuvable."}, status=404)

    def destroy(self, request, pk=None):      # les préparations gardent le NOM du modèle, pas un lien
        n, _ = ModelePreparationGH.objects.filter(pk=pk if str(pk).isdigit() else None).delete()
        return Response(status=204) if n else Response({"error": "Modèle introuvable."}, status=404)


def _sejour(o):
    p = getattr(o, "preparation", None)
    p = p if p and p.statut != "annulee" else None
    return {"sejour": o.id, "chambre": o.piece.code, "chambre_nom": o.piece.nom, "occupant": o.occupant_nom or (f"{o.personnel.prenom} {o.personnel.nom}".strip() if o.personnel else ""), "date_arrivee": o.date_arrivee, "date_depart": o.date_depart, "jours": P.duree(o), "sejour_statut": o.statut, "preparee": o.preparee,
            "preparation": p.id if p else None, "statut": p.statut if p else "", "statut_label": p.get_statut_display() if p else "", "demande": p.demande_id if p else None, "demande_statut": p.demande.get_statut_display() if p and p.demande else ""}


class PreparationViewSet(viewsets.ViewSet):
    permission_classes = [exiger(*VOIENT)]
    ACTIONS = {"poser": P.poser, "prete": P.prete, "annuler": P.annuler, "controler": P.controler}

    def list(self, request):
        a_faire, en_cours, controle = P.travail()
        return Response({"a_preparer": [_sejour(o) for o in a_faire], "en_cours": [_sejour(o) for o in en_cours], "a_controler": [_sejour(o) for o in controle], "agit": bool(droits_de(request.user) & {"gerer", "delivrer"}), "jours": reglage("gh_jours_preparation")})

    def _detail(self, pk, request, status=200):
        p = PreparationChambreGH.objects.select_related("sejour__piece", "sejour__personnel", "demande").filter(pk=pk).first() if str(pk).isdigit() else None
        if not p:
            return Response({"error": "Préparation introuvable."}, status=404)
        agit, ouverte = bool(droits_de(request.user) & {"gerer", "delivrer"}), p.statut in ("en_cours", "prete")
        fini = p.sejour.statut in ("terminee", "annulee")
        etat = P.etat_lignes(p)
        lignes = [{"id": l.id, "designation": l.designation, "unite": l.article.unite if l.article else "pièce", "suivi": l.suivi, "quantite": nombre(l.quantite), "fait": nombre(fait), "poses": [{"id": b.id, "code": b.code} for b in poses],
                   "choix": [{"id": b.id, "code": b.code, "etat": b.get_etat_display(), "lieu": b.emplacement.nom if b.emplacement else ""} for b in P._objets(l.article, l.designation).select_related("emplacement").order_by("nb_cycles", "pk")[:60]] if l.suivi and ouverte and not fini and fait < l.quantite else []} for l, fait, poses in etat]
        out = {**_sejour(p.sejour), "id": p.id, "statut": p.statut, "statut_label": p.get_statut_display(), "modele": p.modele_nom, "remarque": p.remarque, "par": p.par_nom, "prete_par": p.prete_par, "prete_le": p.prete_le, "demande_numero": p.demande.numero if p.demande else "", "lignes": lignes,
               "complete": all(f >= l.quantite for l, f, _ in etat), "controle": {"par": p.controle_par, "le": p.controle_le, "note": p.controle_note, "resume": p.controle} if p.statut == "cloturee" else None,
               "actions": [] if not agit or not ouverte else ["controler"] + (["annuler"] if not any(f and not l.suivi for l, f, _ in etat) else []) if fini else (["prete"] if p.statut == "en_cours" else []) + ["poser", "annuler"]}
        if fini and ouverte:
            out["objets"] = [{"id": b.id, "code": b.code, "designation": b.designation, "genre": b.genre, "statut_label": b.get_statut_display(), "etat": b.get_etat_display()} for b in P.a_controler(p)]
            out["articles"] = [{"ligne": l.id, "nom": l.article.nom, "unite": l.article.unite, "fractionnable": l.article.fractionnable, "lot": l.lot.code if l.lot else "", "remis": nombre(n), "possible": nombre(n - r)} for l, n, r in P.remis(p)]
        return Response(out, status=status)

    def retrieve(self, request, pk=None):
        return self._detail(pk, request)

    def create(self, request):
        r, erreur = _faire(lambda: P.creer(request.data, request.user))
        return erreur or self._detail(r[0].pk, request, 201 if r[1] else 200)

    @action(detail=False, methods=["get"])
    def proposer(self, request):
        """?sejour=&modele= : lignes du modèle (celui qui correspond à la durée si aucun n'est donné) avec ce qui est disponible."""
        s, m = request.query_params.get("sejour"), request.query_params.get("modele")
        o = OccupationGH.objects.select_related("piece").filter(pk=s).first() if str(s or "").isdigit() else None
        if not o:
            return Response({"error": "Séjour introuvable."}, status=404)
        modele = ModelePreparationGH.objects.filter(pk=m).first() if str(m or "").isdigit() else P.modele_propose(o)
        suivis = biens.suivis_par_article()
        l = [(x.article, x.article.nom if x.article else x.designation, x.quantite, not x.article or x.article_id in suivis) for x in modele.lignes.select_related("article")] if modele else []
        restes = biens.BienGH.objects.filter(piece=o.piece, genre="linge").exclude(statut="affecte").count() if o.piece else 0
        return Response({"modele": modele.id if modele else None, "consignes": modele.consignes if modele else "", "lignes": P.disponibilites([x for x in l if not x[0] or x[0].actif]), "linge_a_recuperer": restes})

    @action(detail=False, methods=["get"])
    def consommations(self, request):
        j = timezone.localdate()
        try:
            debut = datetime.date.fromisoformat(request.query_params.get("debut") or (j - datetime.timedelta(days=30)).isoformat())
            fin = datetime.date.fromisoformat(request.query_params.get("fin") or j.isoformat())
        except ValueError:
            return Response({"error": "Date invalide."}, status=400)
        return Response(P.consommations(debut, fin))

    @action(detail=True, methods=["post"], url_path="(?P<nom>poser|prete|annuler|controler)")
    def agir(self, request, pk=None, nom=None):
        if not str(pk).isdigit() or not PreparationChambreGH.objects.filter(pk=pk).exists():
            return Response({"error": "Préparation introuvable."}, status=404)
        _, erreur = _faire(lambda: self.ACTIONS[nom](pk, request.data, request.user))
        return erreur or self._detail(pk, request)
