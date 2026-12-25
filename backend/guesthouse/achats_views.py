"""API des achats du warehouse (lots 2a et 2b) : catégories et familles, fournisseurs, demandes, commandes, réceptions, factures."""
import os
import uuid

from django.db import transaction
from django.db.models import Count, Max, Q
from django.http import FileResponse
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from . import receptions
from .achats import (A_COMMANDER, ACTIONS_COMMANDE, ACTIONS_DEMANDE, ATTENDUES, PASSEES, PREPAREES, actions_commande, actions_demande, creer_commande, creer_demande, deja_commande,
                     historique_fournisseur, reste, suivi)
from .demandes_stock import PasLeDroit
from .droits_warehouse import CODES, droits_de, exiger, qui_peut
from .models import ArticleStockGH, CategorieGH, CommandeAchatGH, DemandeAchatGH, FamilleGH, FournisseurGH, MouvementStockGH, PieceAchatGH
from .warehouse import MouvementRefuse, _nom, nombre

VOIENT = ("consulter", "valider", "delivrer", "approvisionner", "gerer")
PIECES = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
          ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
TAILLE_MAX = 10 * 1024 * 1024


# ── Familles et catégories ──
def _unique(modele, nom, instance, quoi):
    from .import_tableau import normaliser
    nom = " ".join((nom or "").split())
    if not nom:
        raise serializers.ValidationError("Nom obligatoire.")
    x = next((x for x in modele.objects.exclude(pk=getattr(instance, "pk", None)) if normaliser(x.nom) == normaliser(nom)), None)
    if x:
        raise serializers.ValidationError(f"« {x.nom} » existe déjà{f' ({quoi})' if quoi and not getattr(x, 'actif', True) else ''}.")
    return nom


class FamilleSerializer(serializers.ModelSerializer):
    class Meta:
        model = FamilleGH
        fields = ["id", "nom"]

    def validate_nom(self, v):
        return _unique(FamilleGH, v, self.instance, "")


class CategorieSerializer(serializers.ModelSerializer):
    famille_nom = serializers.CharField(source="famille.nom", read_only=True, default="")
    nb_articles = serializers.SerializerMethodField()

    class Meta:
        model = CategorieGH
        fields = ["id", "nom", "famille", "famille_nom", "nb_articles", "alerte_peremption"]

    def validate_nom(self, v):
        return _unique(CategorieGH, v, self.instance, "")

    def get_nb_articles(self, c):
        comptes = self.context.get("comptes")
        return comptes.get(c.nom.lower(), 0) if comptes is not None else ArticleStockGH.objects.filter(categorie__iexact=c.nom).count()


class _Referentiel(viewsets.ModelViewSet):
    pagination_class = None

    def get_permissions(self):
        return [exiger(*CODES)()] if self.action in ("list", "retrieve") else [exiger("gerer")()]


class FamilleViewSet(_Referentiel):
    serializer_class = FamilleSerializer
    queryset = FamilleGH.objects.all()

    def destroy(self, request, *args, **kwargs):
        f = self.get_object()
        if f.categories.exists():
            return Response({"error": "Des catégories sont rangées dans cette famille : changez-les d'abord."}, status=400)
        f.delete()
        return Response(status=204)


class CategorieViewSet(_Referentiel):
    serializer_class = CategorieSerializer
    queryset = CategorieGH.objects.select_related("famille")

    def get_serializer_context(self):
        c = super().get_serializer_context()
        if self.action == "list":
            c["comptes"] = {}
            for nom, n in ArticleStockGH.objects.exclude(categorie="").order_by().values_list("categorie").annotate(n=Count("id")):
                c["comptes"][nom.lower()] = c["comptes"].get(nom.lower(), 0) + n
        return c

    def perform_update(self, serializer):
        avant = serializer.instance.nom
        with transaction.atomic():
            c = serializer.save()
            if c.nom != avant:      # l'article garde le nom : il suit la fiche
                ArticleStockGH.objects.filter(categorie__iexact=avant).update(categorie=c.nom)

    def destroy(self, request, *args, **kwargs):
        c = self.get_object()
        if ArticleStockGH.objects.filter(categorie__iexact=c.nom).exists():
            return Response({"error": "Des articles sont dans cette catégorie : changez-les d'abord."}, status=400)
        c.delete()
        return Response(status=204)


# ── Fournisseurs ──
class FournisseurSerializer(serializers.ModelSerializer):
    nb_commandes = serializers.IntegerField(read_only=True, default=0)
    categories_noms = serializers.SerializerMethodField()

    class Meta:
        model = FournisseurGH
        fields = ["id", "code", "nom", "contact", "telephone", "email", "adresse", "categories", "categories_noms", "conditions", "actif", "nb_commandes"]
        read_only_fields = ["code"]

    def validate_nom(self, v):
        return _unique(FournisseurGH, v, self.instance, "retiré de la liste, remettez-le plutôt")

    def get_categories_noms(self, f):
        return [c.nom for c in f.categories.all()]


class FournisseurViewSet(viewsets.ModelViewSet):
    """Un fournisseur qui a servi n'est pas effacé : il est retiré (actif = non), son historique reste."""
    serializer_class = FournisseurSerializer
    pagination_class = None

    def get_permissions(self):
        return [exiger(*VOIENT)()] if self.action in ("list", "retrieve", "historique") else [exiger("approvisionner")()]

    def get_queryset(self):
        return FournisseurGH.objects.prefetch_related("categories").annotate(nb_commandes=Count("commandes", filter=Q(commandes__statut__in=PASSEES), distinct=True))

    def destroy(self, request, *args, **kwargs):
        f = self.get_object()
        if f.commandes.exists() or f.mouvements.exists() or f.articles_habituels.exists() or f.biens.exists() or f.lots.exists():
            f.actif = False
            f.save(update_fields=["actif"])
            return Response({"archive": True, "message": "Fournisseur retiré de la liste (son historique est conservé)."})
        f.delete()
        return Response(status=204)

    @action(detail=True, methods=["get"])
    def historique(self, request, pk=None):
        """Ce qui est réellement entré en stock, et les commandes."""
        f = self.get_object()
        qs = historique_fournisseur(f)
        achats = [{"id": m.id, "date": m.date_reelle or m.date.date(), "article": m.article.nom, "unite": m.article.unite, "quantite": nombre(m.quantite), "prix_unitaire": nombre(m.prix_unitaire), "reference": m.reference}
                  for m in qs.select_related("article").order_by("-date_reelle", "-id")[:100]]
        # Montant exact s'il est connu, sinon prix × quantité ; les entrées sans prix sont comptées à part, jamais estimées
        total = sum((m or (p or 0) * q) for m, p, q in qs.values_list("montant", "prix_unitaire", "quantite"))
        rendus = sum(-q * (c or 0) for q, c in MouvementStockGH.objects.filter(fournisseur_fiche=f, motif="retour_fourn", type_mouvement="sortie", annulation__isnull=True).values_list("quantite", "cout_unitaire"))
        commandes = [_resume_commande(c) for c in f.commandes.exclude(statut__in=PREPAREES).select_related("fournisseur").prefetch_related("lignes")[:50]]
        return Response({"achats": achats, "nb_achats": qs.count(), "sans_prix": qs.filter(prix_unitaire=None).count(), "total": round(total), "rendus": round(rendus), "dernier": qs.aggregate(d=Max("date_reelle"))["d"], "commandes": commandes})


# ── Demandes d'achat ──
def _etapes(o):
    return [{"id": e.id, "action": e.action, "par": e.par_nom, "le": e.le, "detail": e.detail} for e in o.etapes.all()]


def _demande(d, user, droits, detail=False):
    lignes = list(d.lignes.all())
    out = {"id": d.id, "numero": d.numero, "statut": d.statut, "statut_label": d.get_statut_display(), "motif": d.motif, "priorite": d.priorite, "priorite_label": d.get_priorite_display(),
           "date_souhaitee": d.date_souhaitee, "demandeur": d.demandeur_nom, "a_moi": d.demandeur_id == user.pk, "date": d.date_creation, "actions": actions_demande(d, user, droits)}
    faites = prises = {}
    if detail:
        ids = [l.id for l in lignes]
        faites, prises = deja_commande(ids), deja_commande(ids, (*PREPAREES, *PASSEES))
        out["pieces"] = [{"id": p.id, "nom": p.nom, "par": p.par_nom} for p in d.pieces.all()]
        out["etapes"] = _etapes(d)
        out["attend"] = {"etape": "validation", **qui_peut("valider", {d.demandeur_id} - {None})} if d.statut == "en_attente" else None
        out["commandes"] = [_resume_commande(c) for c in CommandeAchatGH.objects.filter(lignes__ligne_demande__demande=d).distinct().select_related("fournisseur").prefetch_related("lignes")] if droits - {"demander"} else []
    out["lignes"] = [{"id": l.id, "article": l.article_id, "nom": l.article.nom, "unite": l.article.unite, "fractionnable": l.article.fractionnable, "stock": nombre(l.article.stock),
                      "quantite": nombre(l.quantite), "validee": nombre(l.validee),
                      **({"commandee": nombre(faites.get(l.id, 0)), "a_commander": nombre(max(0, (l.validee or 0) - prises.get(l.id, 0)))} if detail else {})} for l in lignes]
    return out


def _ajouter_piece(objet, request, **lien):
    f = request.FILES.get("fichier")
    ext = os.path.splitext(f.name or "")[1].lower() if f else ""
    if ext not in PIECES:
        return Response({"error": "Choisissez un PDF, une photo, un fichier Excel ou Word."}, status=400)
    if f.size > TAILLE_MAX:
        return Response({"error": "Fichier trop volumineux (10 Mo au plus)."}, status=400)
    if objet.pieces.count() >= 10:
        return Response({"error": "10 pièces au plus."}, status=400)
    p = PieceAchatGH(nom=os.path.basename(f.name)[:150], par_nom=_nom(request.user), **lien)
    p.fichier.save(f"{uuid.uuid4().hex}{ext}", f, save=True)


def _servir_piece(p):
    ext = os.path.splitext(p.fichier.name)[1].lower()
    r = FileResponse(p.fichier.open("rb"), content_type=PIECES.get(ext, "application/octet-stream"), as_attachment=True, filename=p.nom)
    r["X-Content-Type-Options"] = "nosniff"
    return r


class _Circuit(viewsets.ViewSet):
    actions_, objet = {}, ""

    def _agir(self, faire, request):
        try:
            return faire(), None
        except PasLeDroit as e:
            return None, Response({"error": str(e)}, status=403)
        except MouvementRefuse as e:
            return None, Response({"error": str(e)}, status=400)

    def retrieve(self, request, pk=None):
        return self._reponse(pk, request)

    def create(self, request):
        r, erreur = self._agir(lambda: self.creer(request.data, request.user), request)
        return erreur or self._reponse(r[0].pk, request, 201 if r[1] else 200)

    def _action(self, request, pk, nom):
        if nom not in self.actions_ or not str(pk).isdigit() or not self._qs(request.user).filter(pk=pk).exists():
            return Response({"error": f"{self.objet} ou action introuvable."}, status=404)
        _, erreur = self._agir(lambda: self.actions_[nom](pk, request.data, request.user), request)
        return erreur or (Response(status=204) if nom == "supprimer" else self._reponse(pk, request))


class DemandeAchatViewSet(_Circuit):
    """Qui ne fait que demander ne voit que SES demandes. Chaque action est contrôlée par achats.py."""
    permission_classes = [exiger(*CODES)]
    actions_, objet, creer = ACTIONS_DEMANDE, "Demande", staticmethod(creer_demande)

    def _qs(self, user):
        qs = DemandeAchatGH.objects.prefetch_related("lignes__article", "etapes", "pieces")
        # Un brouillon n'est visible que de son auteur
        return qs.exclude(Q(statut="brouillon") & ~Q(demandeur=user)) if droits_de(user) - {"demander"} else qs.filter(demandeur=user)

    def _reponse(self, pk, request, status=200):
        d = self._qs(request.user).filter(pk=pk).first() if str(pk).isdigit() else None
        return Response(_demande(d, request.user, droits_de(request.user), True), status=status) if d else Response({"error": "Demande introuvable."}, status=404)

    def list(self, request):
        droits, qs = droits_de(request.user), self._qs(request.user)
        if request.query_params.get("ouvertes") == "1":
            qs = qs.filter(statut__in=("brouillon", "en_attente", *A_COMMANDER, "commandee"))
        if request.query_params.get("a_commander") == "1":      # lignes à mettre dans une commande
            return Response([_demande(d, request.user, droits, True) for d in qs.filter(statut__in=A_COMMANDER).order_by("id")[:200]])
        return Response([_demande(d, request.user, droits) for d in qs[:300]])

    @action(detail=True, methods=["post"])
    def joindre(self, request, pk=None):
        d = self._qs(request.user).filter(pk=pk).first() if str(pk).isdigit() else None
        if not d or "joindre" not in actions_demande(d, request.user):
            return Response({"error": "Demande introuvable ou clôturée."}, status=404)
        erreur = _ajouter_piece(d, request, demande=d)
        return erreur or self._reponse(pk, request, 201)

    @action(detail=True, methods=["get", "delete"], url_path=r"pieces/(?P<piece>\d+)")
    def piece(self, request, pk=None, piece=None):
        d = self._qs(request.user).filter(pk=pk).first() if str(pk).isdigit() else None
        p = d.pieces.filter(pk=piece).first() if d else None
        if not p:
            return Response({"error": "Pièce introuvable."}, status=404)
        if request.method == "DELETE":
            if d.statut != "brouillon" or d.demandeur_id != request.user.pk:
                return Response({"error": "Une pièce ne se retire que d'un brouillon."}, status=400)
            p.fichier.delete(save=False)
            p.delete()
            return self._reponse(pk, request)
        return _servir_piece(p)

    @action(detail=True, methods=["post"], url_path="(?P<nom>[a-z]+)")
    def transition(self, request, pk=None, nom=None):      # après « joindre » et « pieces » dans l'ordre des adresses
        return self._action(request, pk, nom)


# ── Commandes ──
def _resume_commande(c):
    lignes = list(c.lignes.all())
    return {"id": c.id, "numero": c.numero, "statut": c.statut, "statut_label": c.get_statut_display(), "fournisseur": c.fournisseur_id, "fournisseur_nom": c.fournisseur.nom, "date_commande": c.date_commande,
            "date_livraison_prevue": c.date_livraison_prevue, "nb_lignes": len(lignes), "total": nombre(sum((l.montant or 0) for l in lignes)), "sans_prix": sum(1 for l in lignes if l.montant is None), "rapprochee": c.rapprochee, "par": c.par_nom, "date": c.date_creation}


def _suite(c, user):
    """Réceptions, retours, factures et rapprochement d'une commande."""
    droits, lignes = droits_de(user), list(c.lignes.all())
    s = suivi(lignes)
    recs = c.receptions.prefetch_related("lignes__ligne_commande__article", "lignes__mouvement__annulation", "lignes__mouvement__lot", "lignes__mouvement__emplacement", "lignes__retours")
    recus = [{"id": r.id, "numero": r.numero, "date": r.date_reception, "bon_livraison": r.bon_livraison, "notes": r.notes, "par": r.par_nom,
              "lignes": [{"id": x.id, "nom": x.ligne_commande.article.nom, "unite": x.ligne_commande.article.unite, "fractionnable": x.ligne_commande.article.fractionnable, "article": x.ligne_commande.article_id,
                          "acceptee": nombre(x.acceptee), "refusee": nombre(x.refusee), "motif_refus": x.motif_refus, "raison_ecart": x.raison_ecart, "annulee": bool(x.mouvement and hasattr(x.mouvement, "annulation")),
                          "emplacement": x.mouvement.emplacement_id if x.mouvement else None, "emplacement_nom": x.mouvement.emplacement.nom if x.mouvement and x.mouvement.emplacement else "",
                          "lot": x.mouvement.lot.code if x.mouvement and x.mouvement.lot else "", "peremption": x.mouvement.lot.peremption if x.mouvement and x.mouvement.lot else None, "rendable": nombre(x.acceptee - sum(y.quantite for y in x.retours.all() if y.statut in ("en_attente", "valide"))),
                          "retours": [{"id": y.id, "quantite": nombre(y.quantite), "motif": y.motif, "remplacement": y.remplacement, "statut": y.statut, "statut_label": y.get_statut_display(), "par": y.demandeur_nom,
                                       "a_moi": y.demandeur_id == user.pk, "a_decider": receptions.peut_decider(y, user, droits)} for y in x.retours.all()]} for x in r.lignes.all()]} for r in recs]
    f = [{"id": x["facture"].id, "numero": x["facture"].numero, "date": x["facture"].date_facture, "montant": nombre(x["facture"].montant), "par": x["facture"].par_nom, "ecarts": x["ecarts"], "a_justifier": x["a_justifier"],
          "justification": x["facture"].justification, "justifiee_par": x["facture"].justifiee_par} for x in receptions.factures(c, lignes, s)] if c.statut in PASSEES else []
    return {"receptions": recus, "factures": f, "pieces": [{"id": p.id, "nom": p.nom, "par": p.par_nom} for p in c.pieces.all()]}, {l.pk: {**{k: nombre(v) for k, v in s[l.pk].items()}, "reste": nombre(reste(l, s[l.pk]) if c.statut in ("passee", "partielle") else 0)} for l in lignes}


class CommandeViewSet(_Circuit):
    actions_, objet, creer = {**ACTIONS_COMMANDE, **receptions.ACTIONS}, "Commande", staticmethod(creer_commande)
    permission_classes = [exiger(*VOIENT)]

    def _qs(self, user):
        return CommandeAchatGH.objects.select_related("fournisseur").prefetch_related("lignes__article__conditionnements", "lignes__ligne_demande__demande", "etapes")

    def _reponse(self, pk, request, status=200):
        c = self._qs(request.user).filter(pk=pk).first() if str(pk).isdigit() else None
        if not c:
            return Response({"error": "Commande introuvable."}, status=404)
        f = c.fournisseur
        suite, faits = _suite(c, request.user)
        return Response({**_resume_commande(c), **suite, "conditions": c.conditions, "notes": c.notes, "actions": actions_commande(c, request.user), "etapes": _etapes(c),
                         "contact": {"nom": f.contact, "telephone": f.telephone, "email": f.email, "adresse": f.adresse, "code": f.code},
                         "lignes": [{**faits[l.id], "id": l.id, "demandee": nombre(l.ligne_demande.quantite), "validee": nombre(l.ligne_demande.validee), "fractionnable": l.article.fractionnable, "par_lot": l.article.par_lot, "emplacement": l.article.emplacement_id, "ligne_demande": l.ligne_demande_id, "demande": l.ligne_demande.demande_id, "demande_numero": l.ligne_demande.demande.numero, "article": l.article_id, "code": l.article.code,
                                     "nom": l.article.nom, "unite": l.article.unite, "quantite": nombre(l.quantite), "conditionnement": l.conditionnement, "conditionnement_nb": nombre(l.conditionnement_nb),
                                     "conditionnement_quantite": nombre(l.conditionnement_quantite), "prix": nombre(l.prix), "montant": nombre(l.montant)} for l in c.lignes.all()]}, status=status)

    def list(self, request):
        qs = self._qs(request.user)
        if request.query_params.get("ouvertes") == "1":
            qs = qs.filter(Q(statut__in=(*PREPAREES, *ATTENDUES)) | Q(statut__in=("recue", "cloturee"), rapprochee=False))
        droits = droits_de(request.user)      # seulement ce qui demande une décision dans la liste
        return Response([{**_resume_commande(c), "actions": [a for a in actions_commande(c, request.user, droits) if a in ("autoriser", "passer")]} for c in qs[:300]])

    @action(detail=True, methods=["post"])
    def joindre(self, request, pk=None):
        c = self._qs(request.user).filter(pk=pk).first() if str(pk).isdigit() else None
        if not c or "joindre" not in actions_commande(c, request.user):
            return Response({"error": "Commande introuvable, ou pièce non autorisée."}, status=404)
        return _ajouter_piece(c, request, commande=c) or self._reponse(pk, request, 201)

    @action(detail=True, methods=["get"], url_path=r"pieces/(?P<piece>\d+)")
    def piece(self, request, pk=None, piece=None):
        p = PieceAchatGH.objects.filter(pk=piece, commande=pk).first() if str(pk).isdigit() else None
        return _servir_piece(p) if p else Response({"error": "Pièce introuvable."}, status=404)

    @action(detail=True, methods=["post"], url_path="(?P<nom>[a-z]+)")
    def transition(self, request, pk=None, nom=None):      # après « joindre » et « pieces » dans l'ordre des adresses
        return self._action(request, pk, nom)
