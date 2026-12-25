"""API du circuit des sorties et des fonctions du warehouse (lot 1b)."""
from django.contrib.auth.models import User
from django.db.models import Q
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response

from accounts.perimetres import comptes_admin_guesthouse, est_super_admin

from .demandes_stock import ACTIONS, RESERVENT, PasLeDroit, actions_possibles, attend, creer, empechement, peut_depasser, peuvent_remettre, reserves
from .droits_warehouse import CLE_DEMARRAGE, CLE_PERSONNES, CODES, FONCTIONS, SENSIBLES, demarrage_termine, droits_de, equipe_suffisante, exiger, personnes_sortie
from .lots import candidats, inutilisables
from .models import DemandeStockGH, FonctionWarehouseGH, MouvementStockGH
from .serializers import par_emplacement
from .views import AccesGuestHouse
from .warehouse import MouvementRefuse, nombre


def _json(d, user, droits, detail=False, pris=None, personnes=None):
    lignes = list(d.lignes.all())
    out = {"id": d.id, "numero": d.numero, "genre": d.genre, "statut": d.statut, "statut_label": d.get_statut_display(), "motif": d.motif,
           "motif_label": d.get_motif_display(), "destination": d.destination, "justification": d.justification, "emplacement": d.emplacement_id, "emplacement_nom": d.emplacement.nom if d.emplacement else "", "demandeur": d.demandeur_nom,
           "a_moi": d.demandeur_id == user.pk, "date": d.date_creation, "recue_le": d.recue_le, "actions": actions_possibles(d, user, droits, personnes),
           "lignes": [{"id": l.id, "article": l.article_id, "nom": l.article.nom, "unite": l.article.unite, "fractionnable": l.article.fractionnable,
                       "par_lot": l.article.par_lot, "lot": l.lot_id, "lot_code": l.lot.code if l.lot else "", "peremption": l.lot.peremption if l.lot else None, "stock": nombre(l.article.stock), "quantite": nombre(l.quantite), "theorique": nombre(l.theorique), "validee": nombre(l.validee), "delivree": nombre(l.delivree),
                       **({"disponible": nombre(l.article.stock - pris.get(l.article_id, 0)), "emplacements": par_emplacement(l.article), "lots": candidats(l.article, d.motif, l.lot, (l.validee or 0) - l.delivree) if l.article.par_lot and d.genre == "sortie" else []} if pris is not None else {})} for l in lignes]}
    if detail:
        out["etapes"] = [{"id": e.id, "action": e.action, "par": e.par_nom, "le": e.le,
                          "detail": e.detail.split("] ", 1)[1] if e.detail.startswith("[") and "] " in e.detail else e.detail} for e in d.etapes.all()]
        out["attend"] = attend(d)
        out["depasser"] = peut_depasser(d, user, droits)
        # Remise bloquée pour ce compte : pourquoi, et qui peut la faire
        bloque = empechement(d, user, personnes) if d.genre == "sortie" and d.statut in RESERVENT and "delivrer" in droits else ""
        out["remise_bloquee"] = {"raison": bloque, "par": [u.get_full_name() or u.username for u in peuvent_remettre(d)][:6]} if bloque else None
        # Bon de sortie : ce qui a vraiment quitté le magasin, lot par lot (les remises annulées n'y sont pas)
        remises = {}
        for m in MouvementStockGH.objects.filter(ligne_demande__demande=d, type_mouvement="sortie", annulation=None).select_related("lot", "emplacement").order_by("id"):
            remises.setdefault(m.ligne_demande_id, []).append({"quantite": nombre(-m.quantite), "lot": m.lot.code if m.lot else "", "peremption": m.lot.peremption if m.lot else None, "emplacement": m.emplacement.nom if m.emplacement else ""})
        for l in out["lignes"]:
            l["remises"] = remises.get(l["id"], [])
    return out


class DemandeStockViewSet(viewsets.ViewSet):
    """Qui ne fait que demander ne voit que SES demandes. Chaque action est contrôlée par demandes_stock.py."""
    permission_classes = [exiger(*CODES)]

    def _qs(self, user, droits):
        qs = DemandeStockGH.objects.select_related("emplacement").prefetch_related("lignes__lot", "lignes__article__par_emplacement__emplacement", "etapes")
        return qs if droits - {"demander"} else qs.filter(demandeur=user)

    def _reponse(self, pk, request, status=200):
        droits = droits_de(request.user)
        d = self._qs(request.user, droits).filter(pk=pk).first()
        if not d:
            return Response({"error": "Demande introuvable."}, status=404)
        ids = [l.article_id for l in d.lignes.all()]
        pris, perdus = reserves(ids, sauf=d), inutilisables(ids) if d.motif != "perte" else {}
        return Response(_json(d, request.user, droits, True, {a: pris.get(a, 0) + perdus.get(a, 0) for a in ids}), status=status)

    def list(self, request):
        droits = droits_de(request.user)
        qs = self._qs(request.user, droits)
        ouvertes = qs.filter(Q(statut__in=("brouillon", "en_attente", "validee", "en_preparation", "partielle")) | Q(statut="delivree", genre="sortie", recue_le=None))
        # Un brouillon n'est visible que de son auteur
        l = [d for d in (ouvertes if request.query_params.get("ouvertes") == "1" else qs[:300]) if d.statut != "brouillon" or d.demandeur_id == request.user.pk]
        n = personnes_sortie()
        return Response([_json(d, request.user, droits, personnes=n) for d in l])

    def retrieve(self, request, pk=None):
        return self._reponse(pk, request)

    def create(self, request):
        try:
            d, neuve = creer(request.data, request.user)
        except PasLeDroit as e:
            return Response({"error": str(e)}, status=403)
        except MouvementRefuse as e:
            return Response({"error": str(e)}, status=400)
        return self._reponse(d.pk, request, 201 if neuve else 200)

    @action(detail=True, methods=["post"], url_path="(?P<nom>[a-z]+)")
    def agir(self, request, pk=None, nom=None):
        if nom not in ACTIONS or not self._qs(request.user, droits_de(request.user)).filter(pk=pk).exists():
            return Response({"error": "Demande ou action introuvable."}, status=404)
        try:
            ACTIONS[nom](pk, request.data, request.user)
        except PasLeDroit as e:
            return Response({"error": str(e)}, status=403)
        except MouvementRefuse as e:
            return Response({"error": str(e)}, status=400)
        return self._reponse(pk, request)


@api_view(["GET", "POST"])
@permission_classes([AccesGuestHouse])
def fonctions(request):
    """Paramétrage : qui fait quoi. L'Admin Guest House nomme ses assistants et désigne qui valide à sa place
    (25/12/2026) ; « Autoriser un achat » et les fonctions d'un Admin Guest House ne sont changés que par le Super Admin."""
    sa = est_super_admin(request.user)
    if request.method == "POST" and "personnes_sortie" in request.data:
        if not sa:
            return Response({"error": "Seul le Super Admin change le nombre de personnes d'une sortie."}, status=403)
        if str(request.data["personnes_sortie"]) not in ("2", "3"):
            return Response({"error": "Choisissez 2 ou 3 personnes."}, status=400)
        from accounts.models import Parametre
        Parametre.objects.update_or_create(cle=CLE_PERSONNES, defaults={"valeur": str(request.data["personnes_sortie"]), "description": "Guest House : personnes différentes pour une sortie de stock"})
    elif request.method == "POST" and "demarrage_termine" in request.data:
        if not sa:
            return Response({"error": "Seul le Super Admin termine ou rouvre le démarrage du warehouse."}, status=403)
        from accounts.models import Parametre
        from restauration.models import AuditLog
        fin = request.data["demarrage_termine"] in (True, "true", 1, "1")
        if fin != bool(demarrage_termine()):
            Parametre.objects.update_or_create(cle=CLE_DEMARRAGE, defaults={"valeur": timezone.localdate().isoformat() if fin else "", "description": "Guest House : date de fin du démarrage du warehouse"})
            AuditLog.objects.create(utilisateur=request.user, module="warehouse", action="demarrage_termine" if fin else "demarrage_rouvert",
                                    detail="Import des achats et stock initial " + ("fermés" if fin else "rouverts"))
    elif request.method == "POST":
        u = User.objects.filter(pk=request.data.get("user") or 0, is_active=True).first()
        choix = request.data.get("fonctions")
        if not u or not isinstance(choix, list) or not set(map(str, choix)) <= CODES:
            return Response({"error": "Compte ou fonctions invalides."}, status=400)
        if est_super_admin(u):
            return Response({"error": "Un Super Admin a toujours toutes les fonctions."}, status=400)
        choix, avant = set(choix), droits_de(u)
        if not sa:
            if u.pk == request.user.pk or comptes_admin_guesthouse().filter(pk=u.pk).exists():
                return Response({"error": "Seul le Super Admin change les fonctions d'un Admin Guest House."}, status=403)
            if choix & SENSIBLES != avant & SENSIBLES:
                return Response({"error": "Seul le Super Admin donne ou retire la fonction « Autoriser un achat »."}, status=403)
        if choix:
            choix.add("consulter") if choix - {"demander"} else None
        if choix or comptes_admin_guesthouse().filter(pk=u.pk).exists():
            FonctionWarehouseGH.objects.update_or_create(user=u, defaults={"fonctions": sorted(choix), "modifie_par": request.user})
        else:
            FonctionWarehouseGH.objects.filter(user=u).delete()
        if "valider" in choix - avant:
            from evenements.models import SimpleNotification
            n = DemandeStockGH.objects.filter(statut="en_attente").exclude(demandeur=u).count()
            SimpleNotification.objects.create(user=u, titre="🏨 Guest House · Warehouse · Vous validez les demandes", type_notif="info", lien="/warehouse?vue=demandes",
                                              message="Vous êtes désigné pour valider les demandes du warehouse." + (f" En attente : {n}." if n else ""))
    admins = set(comptes_admin_guesthouse().values_list("pk", flat=True))
    q = (request.query_params.get("q") or "").strip()
    ligne = lambda u: {"id": u.pk, "nom": u.get_full_name() or u.username, "identifiant": u.username, "admin_gh": u.pk in admins, "fonctions": sorted(droits_de(u))}
    if q:
        trouves = User.objects.filter(Q(first_name__icontains=q) | Q(last_name__icontains=q) | Q(username__icontains=q), is_active=True).order_by("last_name", "first_name")[:15]
        return Response({"candidats": [ligne(u) for u in trouves if not est_super_admin(u)]})
    if request.query_params.get("tous") == "1":      # liste déroulante complète : écrire ne fait que la réduire
        f = dict(FonctionWarehouseGH.objects.values_list("user_id", "fonctions"))
        l = User.objects.filter(is_active=True).select_related("profile").order_by("last_name", "first_name", "username")[:1000]
        return Response({"candidats": [{"id": u.pk, "nom": u.get_full_name() or u.username, "identifiant": u.username, "admin_gh": u.pk in admins,
                                        "fonctions": sorted(CODES & set(f.get(u.pk, CODES if u.pk in admins else ())))} for u in l if not est_super_admin(u)]})
    comptes = User.objects.filter(Q(pk__in=admins) | Q(fonctions_warehouse__isnull=False), is_active=True).distinct()
    return Response({"fonctions": [{"code": c, "libelle": l, "aide": a} for c, l, a in FONCTIONS], "super_admin": sa, "sensibles": sorted(SENSIBLES), "personnes_sortie": personnes_sortie(), "demarrage_termine": demarrage_termine(), "blocages": equipe_suffisante(),
                     "comptes": sorted((ligne(u) for u in comptes if not est_super_admin(u)), key=lambda x: (not x["admin_gh"], x["nom"].lower()))})
