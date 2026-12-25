import re

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
import logging
from django.db.models import Q
logger = logging.getLogger(__name__)

@api_view(['POST'])
@permission_classes([IsAuthenticated])
def envoyer_notification(request):
    """Envoyer une notification à un ou plusieurs utilisateurs"""
    from rest_framework.response import Response
    u = request.user
    is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
    if not is_admin:
        # Peut cibler des utilisateurs precis ou un profil ENTIER
        # (tous les agents d'un role) avec un titre/message libres - une
        # capacite de diffusion qui doit rester admin-only, meme logique
        # que les alertes campus/evenements deja corriges.
        return Response({"error":"Admin requis pour envoyer une notification"}, status=403)
    from django.contrib.auth.models import User
    try:
        destinataires = request.data.get('destinataires', [])  # liste de user_id
        titre = request.data.get('titre', '')
        message = request.data.get('message', '')
        type_notif = request.data.get('type', 'info')
        target_profil = request.data.get('profil', None)  # envoyer à tous les agents d'un profil

        users_to_notify = []
        if destinataires:
            users_to_notify = User.objects.filter(id__in=destinataires)
        elif target_profil:
            from residences.models import Personnel
            persos = Personnel.objects.filter(profil=target_profil).select_related('user')
            users_to_notify = [p.user for p in persos if p.user]

        count = 0
        for user in users_to_notify:
            try:
                SimpleNotification.objects.create(
                    user=user, titre=titre, message=message, type_notif=type_notif, lu=False
                )
                count += 1
            except Exception:
                logger.warning("envoyer_notification : échec ignoré (non bloquant)", exc_info=True)

        return Response({'sent': count, 'titre': titre})
    except Exception as e:
        return Response({'detail': str(e)}, status=500)


from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from accounts.permissions import TokenInQueryOrHeader
from .models import Evenement, Notification, AlerteCampus, SimpleNotification, GroupeDiffusion
from .serializers import EvenementSerializer, NotificationSerializer, AlerteSerializer, GroupeDiffusionSerializer
import datetime



MAX_TICKETS_PAPIER = 2000


def _qr_svg_base64(token):
    """QR en SVG (vectoriel : net à l'impression, ~2 Ko par ticket)."""
    import base64
    import io
    import qrcode
    import qrcode.image.svg
    buf = io.BytesIO()
    qrcode.make(token, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=1).save(buf)
    return base64.b64encode(buf.getvalue()).decode()


def _compte_par_categorie(evenement_id):
    """{categorie: {personnels, tickets, scannes}} — QR personnels et tickets papier confondus pour « scannés »."""
    from django.db.models import Count, Q
    from .models import QREvenement
    from django.db.models import Sum, Value, Case, When, IntegerField
    from django.db.models.functions import Coalesce
    evt = Evenement.objects.filter(pk=evenement_id).first()
    # Boissons prévues d'un QR sans nombre imprimé = réglage de SA catégorie (sinon réglage général)
    defaut = Case(*[When(preference_boisson=c, then=Value(evt.boissons_pour(c) if evt else 1))
                    for c, _ in QREvenement.BOISSON_CHOICES],
                  default=Value(evt.boissons_pour("") if evt else 1), output_field=IntegerField())
    res = {c: {"label": l, "personnels": 0, "tickets": 0, "scannes": 0, "boissons_prevues": 0, "boissons_servies": 0}
           for c, l in QREvenement.BOISSON_CHOICES}
    lignes = (QREvenement.objects.filter(evenement_id=evenement_id).exclude(preference_boisson="")
              .values("preference_boisson")
              .annotate(perso=Count("id", filter=Q(personnel__isnull=False)), tick=Count("id", filter=Q(personnel__isnull=True)),
                        scan=Count("id", filter=Q(utilise=True)),
                        prevues=Sum(Coalesce("boissons_max", defaut)), servies=Sum("nb_scans")))
    for l in lignes:
        if l["preference_boisson"] in res:
            res[l["preference_boisson"]].update(personnels=l["perso"], tickets=l["tick"], scannes=l["scan"],
                                                boissons_prevues=l["prevues"] or 0, boissons_servies=l["servies"] or 0)
    return res

def _stats_boissons(evt):
    from django.db.models import Count
    from django.db.models.functions import TruncHour
    from django.utils import timezone
    from .models import QREvenement, ScanBoisson
    qrs = list(QREvenement.objects.filter(evenement=evt).select_related("evenement")
               .only("id", "personnel_id", "preference_boisson", "nb_scans", "boissons_max", "evenement__boissons_par_qr",
                     "evenement__boissons_categories"))
    def bloc():
        return {"codes": 0, "qr_personnels": 0, "tickets_papier": 0, "servis": 0, "epuises": 0, "jamais_scannes": 0,
                "boissons_prevues": 0, "boissons_servies": 0, "boissons_restantes": 0}
    total, cats = bloc(), {}
    labels = dict(QREvenement.BOISSON_CHOICES)
    for q in qrs:
        b = cats.setdefault(q.preference_boisson or "", bloc())
        # Servies = réellement servies (même si le réglage a été baissé ensuite) : mêmes chiffres que
        # « par heure », « par agent » et les compteurs des tickets papier (Sum nb_scans).
        prevues, servies = q.boissons_total, q.nb_scans
        for x in (total, b):
            x["codes"] += 1
            x["tickets_papier" if q.personnel_id is None else "qr_personnels"] += 1
            x["servis"] += 1 if q.nb_scans else 0
            x["epuises"] += 1 if q.nb_scans >= prevues else 0
            x["jamais_scannes"] += 0 if q.nb_scans else 1
            x["boissons_prevues"] += prevues
            x["boissons_servies"] += servies
            x["boissons_restantes"] += max(0, prevues - servies)
    def taux(x):
        x["taux"] = min(100, round(100 * x["boissons_servies"] / x["boissons_prevues"])) if x["boissons_prevues"] else 0
        return x
    scans = ScanBoisson.objects.filter(qr__evenement=evt)
    par_heure = [{"heure": timezone.localtime(l["h"]).strftime("%d/%m %Hh"), "boissons": l["n"]}
                 for l in scans.annotate(h=TruncHour("scanne_le")).values("h").annotate(n=Count("id")).order_by("h")]
    par_agent = [{"agent": (f"{l['valide_par__first_name']} {l['valide_par__last_name']}".strip() or l["valide_par__username"] or "—"),
                  "boissons": l["n"]}
                 for l in scans.values("valide_par__username", "valide_par__first_name", "valide_par__last_name")
                                .annotate(n=Count("id")).order_by("-n")]
    premier = scans.order_by("scanne_le").values_list("scanne_le", flat=True).first()
    dernier = scans.order_by("-scanne_le").values_list("scanne_le", flat=True).first()
    return {
        "evenement": evt.titre,
        "reglage": {"general": evt.boissons_par_qr,
                    "par_categorie": {c: evt.boissons_pour(c) for c, _ in QREvenement.BOISSON_CHOICES}},
        "total": taux(total),
        "par_categorie": [{"categorie": c, "label": labels.get(c, "Sans préférence"), **taux(v)} for c, v in cats.items()],
        "par_heure": par_heure, "par_agent": par_agent,
        "premier_scan": premier, "dernier_scan": dernier,
    }


def _nb_notifies_sq():
    """Sous-requête : personnes notifiées. Remplace Count('notifications'), qui joignait puis regroupait TOUTES
    les notifications (événements × résidents) à chaque ouverture de la page (23/12/2026)."""
    from django.db.models import Count, OuterRef, Subquery, IntegerField
    from django.db.models.functions import Coalesce
    sq = Notification.objects.filter(evenement=OuterRef("pk")).order_by().values("evenement").annotate(n=Count("id")).values("n")
    return Coalesce(Subquery(sq, output_field=IntegerField()), 0)


def _boissons_servies_sq():
    """Sous-requête : boissons servies d'un événement (somme des nb_scans de ses QR / tickets)."""
    from django.db.models import OuterRef, Subquery, Sum, IntegerField
    from django.db.models.functions import Coalesce
    from .models import QREvenement
    sq = (QREvenement.objects.filter(evenement=OuterRef("pk")).order_by().values("evenement")
          .annotate(n=Sum("nb_scans")).values("n")[:1])
    return Coalesce(Subquery(sq, output_field=IntegerField()), 0)


class EvenementViewSet(viewsets.ModelViewSet):
    serializer_class = EvenementSerializer
    queryset = Evenement.objects.all()  # requis par DRF pour déduire le basename du router
                                          # (get_queryset() ci-dessous prime à l'exécution réelle)

    # Duree PAR DEFAUT d'un evenement dont l'admin n'a pas renseigne de
    # "date_fin" (le formulaire le laisse optionnel) - utilisee pour savoir
    # quand un evenement jamais cloture manuellement doit etre considere
    # termine. Avant ce correctif, ce delai etait un "grace period" fixe de
    # 24h applique cote FRONTEND uniquement (Evenements.jsx), sur SEULEMENT
    # certains ecrans (le compteur KPI "En cours" l'appliquait, l'onglet
    # "En cours" lui-meme NE L'APPLIQUAIT PAS - un evenement de la veille
    # au soir restait donc affiche "En cours" le lendemain apres-midi,
    # exactement le bug signale). 24h etait de toute facon disproportionne
    # pour un evenement social de quelques heures. Corrige EN PROFONDEUR
    # ici cote backend : des qu'une requete liste/consulte les evenements,
    # tout evenement planifie/en_cours dont la fin (reelle ou par defaut)
    # est depassee bascule automatiquement en "termine" - une seule source
    # de verite (le champ statut lui-meme, toujours a jour), plus besoin
    # de dupliquer une logique de "peremption" a chaque endroit qui affiche
    # un evenement (JMP, notifications, autres ecrans...).
    DUREE_PAR_DEFAUT_H = 4

    def _cloturer_evenements_perimes(self):
        from django.utils import timezone
        from datetime import timedelta
        maintenant = timezone.now()
        seuil_sans_date_fin = maintenant - timedelta(hours=self.DUREE_PAR_DEFAUT_H)
        Evenement.objects.filter(statut__in=["planifie", "en_cours"]).filter(
            Q(date_fin__isnull=False, date_fin__lt=maintenant) |
            Q(date_fin__isnull=True, date_debut__lt=seuil_sans_date_fin)
        ).update(statut="termine")

    def get_queryset(self):
        # Auto-cloture d'abord (voir _cloturer_evenements_perimes) pour que
        # la liste renvoyee reflete toujours des statuts a jour, quel que
        # soit l'ecran/onglet qui consulte cette API - correctif "en
        # profondeur" plutot qu'un simple filtre d'affichage.
        self._cloturer_evenements_perimes()
        # select_related('cree_par') + annotation Count : élimine le N+1
        # (était 2 requêtes par événement avant ce fix, voir ERROR_LOG.md #7 pour le pattern jumeau)
        from accounts.perimetres import q_evenements
        return (Evenement.objects
            .filter(q_evenements(self.request.user) if self.action == "list" else Q())
            .select_related('cree_par', 'groupe_diffusion')
            .prefetch_related('scanneurs')
            .sans_image()
            .annotate(nb_notifies_annot=_nb_notifies_sq(), nb_boissons_annot=_boissons_servies_sq())
            .order_by("-date_debut"))

    def perform_create(self, serializer):
        from accounts.perimetres import espace_de
        serializer.save(cree_par=self.request.user, guesthouse=espace_de(self.request.user) == "guesthouse")

    def _is_admin(self, u):
        return u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")

    def create(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        reponse = super().create(request, *args, **kwargs)
        # La page envoie notifier_residents=true à la création : ce champ
        # était ignoré (personne n'était notifié tant que l'admin ne cliquait
        # pas « Notifier » ensuite). Désormais appliqué, sauf refus explicite.
        voulu = request.data.get("notifier_residents", True)
        if reponse.status_code == 201 and str(voulu).lower() not in ("false", "0", "no", ""):
            evt = Evenement.objects.filter(pk=reponse.data.get("id")).first()
            nouveaux = evt.notifier_residents() if evt else 0
            reponse.data["residents_notifies"] = getattr(evt, "total_cible", 0)
            reponse.data["copies_categories"] = getattr(evt, "copies_categories", 0)
            reponse.data["nouveaux"] = nouveaux
            reponse.data["sms_prevus"] = getattr(evt, "sms_prevus", 0)
        return reponse

    def update(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        # Notifications « 📅 / 🚨 titre » envoyées AVANT le rattachement à l'événement (03/12/2026) :
        # retrouvées par titre exact depuis la création de l'événement, et effacées avec lui.
        evt = self.get_object()
        SimpleNotification.objects.filter(evenement__isnull=True, titre__in=["📅 " + evt.titre, "🚨 " + evt.titre],
                                          date_envoi__gte=evt.date_creation).delete()
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"])
    def generer_qr(self, request, pk=None):
        """
        Genere (ou renvoie si deja genere) le QR individuel a usage unique
        pour cet evenement - en self-service pour l'utilisateur connecte
        (comme rejoindre_rotation), SAUF pour un admin qui peut, en plus,
        generer pour n'importe quel personnel via personnel_id (utile:
        le compte admin lui-meme n'a souvent aucune fiche Personnel liee,
        et l'admin peut avoir besoin de generer/imprimer un QR pour
        quelqu'un qui n'a pas acces a l'application). Refuse si
        l'evenement n'a pas qr_requis actif.
        """
        from .models import QREvenement
        from residences.models import Personnel
        import uuid

        evenement = self.get_object()
        if not evenement.qr_requis:
            return Response({"error":"Cet évènement ne nécessite pas de QR d'accès."}, status=400)

        is_admin = request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and getattr(request.user.profile,"role","")=="admin")
        personnel_id = request.data.get("personnel_id")
        if personnel_id and is_admin:
            pers = Personnel.objects.filter(pk=personnel_id).first()
            if not pers:
                return Response({"error":"Personnel introuvable."}, status=404)
        else:
            pers = Personnel.objects.filter(user=request.user).first()
            if not pers:
                if is_admin:
                    return Response({"error":"Votre compte admin n'a pas de fiche personnel associée. Utilisez « Générer pour… » pour choisir la personne."}, status=404)
                return Response({"error":"Aucune fiche personnel associée à votre compte."}, status=404)

        preference = request.data.get("preference_boisson", "")
        if evenement.propose_boisson and preference not in ("alcool", "sucrerie", "alcool_sucrerie"):
            return Response({"error":"Merci de choisir une préférence : alcool, sucrerie, ou les deux."}, status=400)

        qr, cree = QREvenement.objects.get_or_create(
            evenement=evenement, personnel=pers,
            defaults={"token": uuid.uuid4().hex, "preference_boisson": preference if evenement.propose_boisson else ""},
        )
        if not cree and evenement.propose_boisson and preference and qr.preference_boisson != preference:
            qr.preference_boisson = preference
            qr.save(update_fields=["preference_boisson"])
        from .serializers import QREvenementSerializer
        # Image QR generee a la volee (meme motif que les badges Personnel,
        # residences/views.py) - pas stockee, le token suffit a la
        # regenerer identique a chaque appel.
        import qrcode, io, base64
        qr_img = qrcode.make(qr.token, box_size=10, border=2)
        buf = io.BytesIO()
        qr_img.save(buf, format="PNG")
        data = QREvenementSerializer(qr).data
        data["qr_image_base64"] = base64.b64encode(buf.getvalue()).decode()
        return Response(data, status=201 if cree else 200)

    @action(detail=True, methods=["post"])
    def scanner_qr(self, request, pk=None):
        """
        Valide un QR d'evenement a l'entree - reserve au personnel
        autorise a controler l'acces (admin, ou personne designee pour cet
        evenement : evenements/scanneurs.py). Usage unique strict, verrouillage
        transactionnel identique au scan repas (empeche un double-scan
        simultane de compter deux fois la meme personne).
        """
        from django.db import transaction
        from django.utils import timezone
        from .models import QREvenement

        from .scanneurs import peut_scanner
        evt = Evenement.objects.defer("image_base64").prefetch_related("scanneurs").filter(pk=pk).first()
        if not evt:
            return Response({"valid": False, "erreur": "Événement introuvable."}, status=404)
        if not peut_scanner(request.user, evt):
            message = "Vous n'êtes pas désigné(e) pour scanner cet événement."
            return Response({"valid": False, "error": message, "erreur": message}, status=403)

        token = (request.data.get("token") or "").strip()
        if not token:
            return Response({"valid": False, "erreur": "Token requis"}, status=400)

        with transaction.atomic():
            qr = QREvenement.objects.select_for_update().filter(token=token, evenement_id=pk).first()
            # Ticket papier dont le QR est abîmé : saisie du numéro imprimé (« 12 », « n°12 », « #12 »)
            num = re.fullmatch(r"(?:n°|no|#)?\s*0*(\d{1,6})", token, flags=re.I)
            if not qr and num:
                qr = QREvenement.objects.select_for_update().filter(evenement_id=pk, personnel__isnull=True, numero=int(num.group(1))).first()
            if not qr:
                return Response({"valid": False, "erreur": "Code invalide pour cet évènement."}, status=404)
            # 10/12/2026 : autant de scans que de boissons prévues (réglage de l'événement, ou nombre
            # imprimé sur le ticket papier). Au-delà : refusé.
            total = qr.boissons_total
            if qr.nb_scans >= total:
                dernier = qr.dernier_scan_le or qr.utilise_le
                return Response({
                    "valid": False,
                    "erreur": (f"Toutes les boissons ont déjà été servies ({qr.nb_scans}/{total})"
                               + (f" — dernier passage le {timezone.localtime(dernier).strftime('%d/%m/%Y à %H:%M')}" if dernier else "") + "."),
                    "personnel_nom": qr.titulaire,
                    "preference_boisson": qr.get_preference_boisson_display() if qr.preference_boisson else None,
                    "boissons_total": total, "boissons_servies": qr.nb_scans, "boissons_restantes": 0,
                }, status=400)
            maintenant = timezone.now()
            delai = qr.evenement.delai_entre_scans or 0
            if delai and qr.dernier_scan_le:
                ecoule = (maintenant - qr.dernier_scan_le).total_seconds()
                if ecoule < delai:
                    attente = int(delai - ecoule) + 1
                    attente_txt = f"{attente // 60} min {attente % 60:02d} s" if attente >= 60 else f"{attente} s"
                    return Response({
                        "valid": False, "trop_tot": True, "attente_s": attente,
                        "erreur": f"Ce code vient d'être scanné (il y a {int(ecoule)} s). Prochaine boisson possible dans {attente_txt}.",
                        "personnel_nom": qr.titulaire,
                        "preference_boisson": qr.get_preference_boisson_display() if qr.preference_boisson else None,
                        "boissons_total": total, "boissons_servies": qr.nb_scans, "boissons_restantes": total - qr.nb_scans,
                    }, status=400)
            qr.nb_scans += 1
            if not qr.utilise:
                qr.utilise, qr.utilise_le = True, maintenant
            qr.dernier_scan_le = maintenant
            qr.valide_par = request.user
            qr.save(update_fields=["utilise","utilise_le","nb_scans","dernier_scan_le","valide_par"])
            from .models import ScanBoisson
            ScanBoisson.objects.create(qr=qr, scanne_le=maintenant, valide_par=request.user)

        return Response({
            "valid": True,
            "boissons_total": total, "boissons_servies": qr.nb_scans, "boissons_restantes": total - qr.nb_scans,
            "personnel_nom": qr.titulaire,
            "personnel_societe": qr.personnel.societe if qr.personnel_id else "",
            "ticket_papier": qr.est_ticket_papier,
            "preference_boisson": qr.get_preference_boisson_display() if qr.preference_boisson else None,
        })

    @action(detail=True, methods=["get", "post"])
    def scanneurs(self, request, pk=None):
        """GET : personnes désignées + comptes possibles. POST {user_ids: [...]} : remplace la liste."""
        if not self._is_admin(request.user):
            return Response({"error": "Réservé aux administrateurs."}, status=403)
        from . import scanneurs as sc
        evt = self.get_object()
        if request.method == "GET":
            return Response({"scanneurs": sc.liste(evt), "candidats": sc.candidats()})
        ids = request.data.get("user_ids")
        if not isinstance(ids, list):
            return Response({"error": "user_ids : liste attendue."}, status=400)
        try:
            ids = {int(i) for i in ids}
        except (TypeError, ValueError):
            return Response({"error": "user_ids invalide."}, status=400)
        nouveaux = sc.affecter(evt, ids, request.user)
        return Response({"scanneurs": sc.liste(evt), "prevenus": nouveaux})

    @action(detail=True, methods=["get"])
    def personnes_scannees(self, request, pk=None):
        """
        Section demandee : depuis l'onglet Passes, voir le nombre de
        scans PUIS la liste nominative des personnes scannees pour un
        evenement donne. Admin uniquement (memes noms complets que
        rotations() en mobilite - jamais renvoyes a un simple agent).
        """
        if not self._is_admin(request.user):
            return Response({"error":"Non habilité."}, status=403)
        from .models import QREvenement
        qs = QREvenement.objects.filter(evenement_id=pk, utilise=True).select_related("personnel","valide_par","evenement").order_by("utilise_le")
        result = [{
            "id": q.id,
            "personnel_nom": q.titulaire,
            "personnel_societe": q.personnel.societe if q.personnel_id else "Ticket papier",
            "preference_boisson": q.get_preference_boisson_display() if q.preference_boisson else None,
            "utilise_le": q.utilise_le,
            "dernier_scan_le": q.dernier_scan_le,
            "nb_scans": q.nb_scans, "boissons_total": q.boissons_total,
            "valide_par_nom": (q.valide_par.get_full_name() or q.valide_par.username) if q.valide_par else None,
        } for q in qs]
        total_generes = QREvenement.objects.filter(evenement_id=pk).count()
        return Response({"nb_scannes": len(result), "nb_generes": total_generes, "personnes": result,
                         "nb_boissons_servies": sum(p["nb_scans"] for p in result),
                         "par_categorie": _compte_par_categorie(pk)})

    @action(detail=True, methods=["get"], permission_classes=[TokenInQueryOrHeader])
    def export_scannes_csv(self, request, pk=None):
        """Meme personnes_scannees, au format Excel (.xlsx) - reutilise le
        meme motif d'export deja utilise par induction/api/views.py
        (ExportView : openpyxl, en-tete stylee bleu marine/blanc).

        BUG REEL CORRIGE ICI (toujours valable avec openpyxl) : cette
        action utilisait la permission par defaut (IsAuthenticated, via
        le header Authorization classique). Le bouton de telechargement
        cote frontend est un <a href=...> (navigation directe du
        navigateur, pas un appel Axios) - un <a> n'envoie JAMAIS de header
        Authorization, donc request.user etait toujours AnonymousUser et
        la requete echouait en 401 avant meme d'atteindre _is_admin().
        Meme motif que Personnel/Batiment/Plaintes export_csv
        (TokenInQueryOrHeader, accounts/permissions.py) : le token JWT
        voyage via ?token= dans l'URL pour ce cas precis. Nom de la
        methode/action/URL conserve (export_scannes_csv) malgre le format
        Excel pour ne pas casser le lien deja genere cote frontend."""
        if not self._is_admin(request.user):
            return Response({"error":"Non habilité."}, status=403)
        import io
        import openpyxl
        from openpyxl.styles import Font, PatternFill
        from django.http import HttpResponse
        from .models import QREvenement, Evenement
        evt = Evenement.objects.filter(pk=pk).first()
        if not evt:
            return Response({"error":"Événement introuvable."}, status=404)
        qs = QREvenement.objects.filter(evenement_id=pk, utilise=True).select_related("personnel","valide_par","evenement").order_by("utilise_le")

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Scannés"
        header_font = Font(bold=True, color="FFFFFF")
        header_fill = PatternFill(fgColor="1E3A8A", fill_type="solid")
        headers = ["Nom", "Société", "Préférence boisson", "1er scan", "Boissons servies", "Dernier scan", "Scanné par"]
        for col, h in enumerate(headers, 1):
            cell = ws.cell(row=1, column=col, value=h)
            cell.font, cell.fill = header_font, header_fill
        for q in qs:
            ws.append([
                q.titulaire, q.personnel.societe if q.personnel_id else "Ticket papier",
                q.get_preference_boisson_display() if q.preference_boisson else "",
                q.utilise_le.strftime("%d/%m/%Y %H:%M") if q.utilise_le else "",
                f"{q.nb_scans}/{q.boissons_total}",
                q.dernier_scan_le.strftime("%d/%m/%Y %H:%M") if q.dernier_scan_le else "",
                (q.valide_par.get_full_name() or q.valide_par.username) if q.valide_par else "",
            ])

        # 2e feuille : statistiques des boissons (10/12/2026)
        st = _stats_boissons(evt)
        ws2 = wb.create_sheet("Statistiques")
        def entete(ligne):
            ws2.append(ligne)
            for cell in ws2[ws2.max_row]:
                cell.font, cell.fill = header_font, header_fill
        entete(["Catégorie", "Codes", "QR perso", "Tickets papier", "Servis (≥1)", "Épuisés", "Jamais scannés",
                "Boissons prévues", "Boissons servies", "Boissons restantes", "Taux %"])
        for c in st["par_categorie"] + [{"label": "TOTAL", **st["total"]}]:
            ws2.append([c["label"], c["codes"], c["qr_personnels"], c["tickets_papier"], c["servis"], c["epuises"],
                        c["jamais_scannes"], c["boissons_prevues"], c["boissons_servies"], c["boissons_restantes"], c["taux"]])
        ws2.append([])
        entete(["Heure", "Boissons servies"])
        for h in st["par_heure"]:
            ws2.append([h["heure"], h["boissons"]])
        ws2.append([])
        entete(["Agent", "Boissons servies"])
        for a in st["par_agent"]:
            ws2.append([a["agent"], a["boissons"]])

        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        response = HttpResponse(
            buf.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = f'attachment; filename="scannes_{evt.titre}.xlsx"'
        return response

    @action(detail=True, methods=["get"], url_path="stats-boissons")
    def stats_boissons(self, request, pk=None):
        """Statistiques de distribution des boissons (10/12/2026) : prévues / servies / restantes par
        catégorie et par type de code, passages par heure, par agent, codes épuisés / jamais scannés."""
        if not self._is_admin(request.user):
            return Response({"error": "Non habilité."}, status=403)
        return Response(_stats_boissons(self.get_object()))

    @action(detail=True, methods=["get"])
    def rapport(self, request, pk=None):
        """Rapport complet (21/12/2026) : diffusion, présence, sociétés, arrivées, boissons, tombola,
        présents / absents — disponible QUEL QUE SOIT le statut (en cours, terminé, annulé)."""
        if not self._is_admin(request.user):
            return Response({"error": "Non habilité."}, status=403)
        from .rapport import rapport_evenement
        return Response(rapport_evenement(self.get_object()))

    @action(detail=False, methods=["get"])
    def analyse(self, request):
        """Analyse comparée de tous les événements (21/12/2026). Filtres : ?debut=&fin= (AAAA-MM-JJ),
        ?type=, ?statut=termine|annule|passes (passes = terminés + annulés)."""
        if not self._is_admin(request.user):
            return Response({"error": "Non habilité."}, status=403)
        from .rapport import analyse_evenements
        self._cloturer_evenements_perimes()
        from accounts.perimetres import q_evenements
        qs = Evenement.objects.filter(q_evenements(request.user))
        p = request.query_params
        if p.get("debut"):
            qs = qs.filter(date_debut__date__gte=p["debut"])
        if p.get("fin"):
            qs = qs.filter(date_debut__date__lte=p["fin"])
        if p.get("type"):
            qs = qs.filter(type_event=p["type"])
        statut = p.get("statut")
        if statut == "passes":
            qs = qs.filter(statut__in=("termine", "annule"))
        elif statut:
            qs = qs.filter(statut=statut)
        return Response(analyse_evenements(qs))

    # ── Tombola (10/12/2026, « un truc de ouf ») ─────────────────────────────────────────────
    @action(detail=True, methods=["get", "post"])
    def tombola(self, request, pk=None):
        """GET : participants possibles + historique. POST {lot, source, exclure_gagnants} : tire UN
        gagnant au hasard (module secrets) et renvoie aussi des noms pour l'animation à l'écran."""
        if not self._is_admin(request.user):
            return Response({"error": "Réservé aux administrateurs."}, status=403)
        import secrets
        from .models import QREvenement, TirageTombola
        evt = self.get_object()
        source = request.data.get("source") if request.method == "POST" else request.query_params.get("source")
        source = source if source in ("presents", "tous") else "presents"
        exclure = str(request.data.get("exclure_gagnants", request.query_params.get("exclure_gagnants", "1"))).lower() not in ("0", "false", "non")
        qs = QREvenement.objects.filter(evenement=evt).select_related("personnel")
        if source == "presents":
            qs = qs.filter(nb_scans__gt=0)
        if exclure:
            qs = qs.exclude(tirages__evenement=evt, tirages__annule=False)
        def resume(t):
            return {"id": t.id, "lot": t.lot, "gagnant": t.gagnant, "societe": t.societe, "source": t.source,
                    "nb_participants": t.nb_participants, "annule": t.annule, "tire_le": t.tire_le}
        if request.method == "GET":
            return Response({"participants": qs.count(), "source": source,
                             "tirages": [resume(t) for t in TirageTombola.objects.filter(evenement=evt)]})
        lot = str(request.data.get("lot") or "").strip()[:150]
        candidats = list(qs.only("id", "numero", "personnel__nom", "personnel__prenom", "personnel__societe"))
        if not candidats:
            return Response({"error": "Aucun participant : personne n'a encore été scanné." if source == "presents"
                             else "Aucun QR ni ticket pour cet évènement."}, status=400)
        gagnant = secrets.choice(candidats)
        tirage = TirageTombola.objects.create(
            evenement=evt, lot=lot, source=source, qr=gagnant, gagnant=gagnant.titulaire,
            societe=gagnant.personnel.societe if gagnant.personnel_id else "", nb_participants=len(candidats), tire_par=request.user)
        autres = [c.titulaire for c in candidats if c.id != gagnant.id]
        defilement = [secrets.choice(autres) for _ in range(40)] if autres else []
        return Response({**resume(tirage), "defilement": defilement}, status=201)

    @action(detail=True, methods=["post"], url_path=r"tombola/(?P<tirage_id>\d+)/annuler")
    def tombola_annuler(self, request, pk=None, tirage_id=None):
        """Gagnant absent : le tirage reste dans l'historique, barré, et ne compte plus."""
        if not self._is_admin(request.user):
            return Response({"error": "Réservé aux administrateurs."}, status=403)
        from .models import TirageTombola
        n = TirageTombola.objects.filter(evenement_id=pk, id=tirage_id).update(annule=True)
        return Response({"ok": bool(n)}, status=200 if n else 404)

    # ── Tickets papier (02/12/2026, demande d'Edgar) ─────────────────────────────────────────
    # En PLUS des QR personnels (inchangés) : l'admin choisit un nombre de tickets par catégorie
    # de boisson, l'appli crée autant de tickets anonymes numérotés (QR à usage unique) et les
    # imprime en planche sur une feuille A4 ordinaire. Le scan à l'entrée est le même (scanner_qr).
    @action(detail=True, methods=["get", "post"], url_path="tickets-papier")
    def tickets_papier(self, request, pk=None):
        if not self._is_admin(request.user):
            return Response({"error": "Réservé aux administrateurs."}, status=403)
        from django.db import transaction
        from django.db.models import Max
        from .models import QREvenement
        import uuid
        evt = self.get_object()
        cats = [c for c, _ in QREvenement.BOISSON_CHOICES]

        if request.method == "POST":
            nombres = {}
            for c in cats:
                try:
                    n = int(request.data.get(c) or 0)
                except (TypeError, ValueError):
                    return Response({"error": "Nombre de tickets invalide."}, status=400)
                if n < 0 or n > MAX_TICKETS_PAPIER:
                    return Response({"error": f"Entre 0 et {MAX_TICKETS_PAPIER} tickets par catégorie."}, status=400)
                nombres[c] = n
            if not sum(nombres.values()):
                return Response({"error": "Indiquez au moins un ticket."}, status=400)
            # Boissons par ticket : imprimé sur le ticket, donc figé à la création. Par catégorie
            # (« boissons_categories »: {"alcool": 2}), sinon « boissons » pour toutes, sinon réglage de l'événement.
            from .serializers import MAX_BOISSONS_PAR_QR
            par_cat = request.data.get("boissons_categories") or {}
            if not isinstance(par_cat, dict):
                return Response({"error": "Nombre de boissons invalide."}, status=400)
            boissons_cat = {}
            try:
                for c in cats:
                    boissons_cat[c] = int(par_cat.get(c) or request.data.get("boissons") or evt.boissons_pour(c))
            except (TypeError, ValueError):
                return Response({"error": "Nombre de boissons invalide."}, status=400)
            if any(not 1 <= b <= MAX_BOISSONS_PAR_QR for b in boissons_cat.values()):
                return Response({"error": f"Entre 1 et {MAX_BOISSONS_PAR_QR} boissons par ticket."}, status=400)
            with transaction.atomic():
                type(evt).objects.select_for_update().filter(pk=evt.pk).first()   # numérotation sans doublon
                suivant = (QREvenement.objects.filter(evenement=evt, personnel__isnull=True).aggregate(m=Max("numero"))["m"] or 0) + 1
                premier = suivant
                nouveaux = []
                for c in cats:
                    for _ in range(nombres[c]):
                        nouveaux.append(QREvenement(evenement=evt, personnel=None, numero=suivant,
                                                    token=uuid.uuid4().hex, preference_boisson=c, boissons_max=boissons_cat[c]))
                        suivant += 1
                QREvenement.objects.bulk_create(nouveaux)
            return Response({"crees": len(nouveaux), "de": premier, "a": suivant - 1,
                             "boissons": {c: boissons_cat[c] for c in cats if nombres[c]},
                             "par_categorie": _compte_par_categorie(evt.pk)}, status=201)

        qs = QREvenement.objects.filter(evenement=evt, personnel__isnull=True).select_related("evenement").order_by("numero")
        p = request.query_params
        if p.get("categorie") in cats:
            qs = qs.filter(preference_boisson=p["categorie"])
        if p.get("non_utilises") in ("1", "true"):
            qs = qs.filter(utilise=False)
        try:
            if p.get("de"):
                qs = qs.filter(numero__gte=int(p["de"]))
            if p.get("a"):
                qs = qs.filter(numero__lte=int(p["a"]))
        except ValueError:
            return Response({"error": "Numéros invalides."}, status=400)
        avec_qr = p.get("qr") in ("1", "true")
        tickets = []
        for q in qs[:MAX_TICKETS_PAPIER * 3]:
            t = {"numero": q.numero, "categorie": q.preference_boisson, "categorie_label": q.get_preference_boisson_display(),
                 "utilise": q.utilise, "utilise_le": q.utilise_le,
                 "boissons": q.boissons_total, "nb_scans": q.nb_scans}
            if avec_qr:
                t["qr"] = _qr_svg_base64(q.token)
            tickets.append(t)
        return Response({"par_categorie": _compte_par_categorie(evt.pk), "tickets": tickets})

    @action(detail=True, methods=["post"])
    def notifier(self, request, pk=None):
        # Diffuse une notification a TOUS les residents - une capacite de
        # "broadcast" qui doit rester admin-only, d'autant plus que les
        # evenements incluent des types 'Alerte'/'Securite' (un abus ici
        # equivaudrait a une fausse alerte generale envoyee a tout le camp).
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        evt = self.get_object()
        nouveaux = evt.notifier_residents()
        # total = public ciblé (déjà notifiés inclus) ; « nouveaux » = envois réellement créés
        return Response({"ok":True,"residents_notifies":evt.total_cible,"nouveaux":nouveaux,
                         "sms_prevus": getattr(evt, "sms_prevus", 0)})

    @action(detail=True, methods=["patch"])
    def changer_statut(self, request, pk=None):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        evt = self.get_object()
        statut = request.data.get("statut")
        if statut not in [s[0] for s in Evenement.STATUT]:
            return Response({"error":"Statut invalide"}, status=400)
        evt.statut = statut
        evt.save(update_fields=["statut"])
        return Response(EvenementSerializer(evt).data)

    @action(detail=False, methods=["get"])
    def agenda(self, request):
        import django.utils.timezone as tz
        from accounts.perimetres import q_evenements
        qs = (Evenement.objects.filter(q_evenements(request.user))
            .select_related('cree_par', 'groupe_diffusion')
            .prefetch_related('scanneurs')
            .sans_image()
            .annotate(nb_notifies_annot=_nb_notifies_sq(), nb_boissons_annot=_boissons_servies_sq())
            .filter(date_debut__gte=tz.now(), statut__in=["planifie","en_cours"])
            .order_by("date_debut")[:10])
        return Response(EvenementSerializer(qs, many=True).data)


class NotificationViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = NotificationSerializer
    queryset = Notification.objects.none()

    def get_queryset(self):
        user = self.request.user
        if hasattr(user, "personnel"):
            return (Notification.objects.filter(personnel=user.personnel).select_related("evenement")
                    .defer("evenement__image_base64").order_by("-date_envoi"))
        return Notification.objects.none()

    @action(detail=True, methods=["post"])
    def marquer_lu(self, request, pk=None):
        n = self.get_object()
        n.marquer_lue()
        return Response({"ok":True})

    @action(detail=False, methods=["post"])
    def tout_lire(self, request):
        from .centre import tout_lire
        filtres = {k: request.data.get(k) for k in ("categorie", "urgent", "q") if request.data.get(k)}
        tout_lire(request.user, filtres)
        if filtres:
            return Response({"ok": True})
        # L'alerte calculée « inductions qui expirent » n'est pas une ligne en base : sans cette
        # trace, elle revenait « non lue » à chaque actualisation et le badge de la cloche
        # repassait à 1 juste après « Tout lire ». Vue = masquée 7 jours.
        from django.core.cache import cache
        cache.set(f"notif_induction_vue:{request.user.id}", True, 7 * 24 * 3600)
        return Response({"ok":True})

    @action(detail=False, methods=["post"])
    def lire(self, request):
        """Marque UNE notification lue (ou non lue : lu=false), quelle que soit sa source (id « s12 » = système, « 34 » = événement)."""
        from django.core.cache import cache
        from .centre import marquer
        lu = str(request.data.get("lu", True)).lower() not in ("false", "0", "non")
        nid = str(request.data.get("id") or "")
        if nid == "induction_expiry":
            cache.set(f"notif_induction_vue:{request.user.id}", True, 7 * 24 * 3600)
        elif nid.startswith("s") and nid[1:].isdigit():
            marquer(request.user, simples=SimpleNotification.objects.filter(user=request.user, id=int(nid[1:])), lu=lu)
        elif nid.isdigit() and hasattr(request.user, "personnel"):
            marquer(request.user, evenements=Notification.objects.filter(personnel=request.user.personnel, id=int(nid)), lu=lu)
        return Response({"ok": True})

    @action(detail=False, methods=["get"])
    def centre(self, request):
        from .centre import centre
        return centre(request)

    @action(detail=False, methods=["get"])
    def compteur(self, request):
        try:
            count = 0
            alertes_data = []
            prochain = None
            all_notifs = []

            # Event-based notifications
            try:
                if hasattr(request.user, 'personnel'):
                    # 16/12/2026 : compter les non lues AVANT de couper à 10 (filtrer une liste déjà coupée lève une
                    # erreur, avalée ici : les notifications d'événement n'apparaissaient jamais dans la cloche)
                    from .centre import evenements_seuls      # sans celles déjà présentes dans la cloche (comptées double)
                    base_ev = evenements_seuls(request.user).select_related('evenement').defer('evenement__image_base64').order_by('-date_envoi')
                    count += base_ev.filter(lu=False).count()
                    ev_notifs = base_ev[:10]
                    for n in ev_notifs:
                        all_notifs.append({
                            'id': str(n.id),
                            'evenement_titre': n.evenement.titre if n.evenement else 'Événement',
                            'evenement_type': n.evenement.type_event if n.evenement else 'evenement',
                            'evenement_date': n.evenement.date_debut.isoformat() if n.evenement else None,
                            'evenement_lieu': n.evenement.lieu if n.evenement else '',
                            'lu': n.lu,
                            'date_envoi': n.date_envoi.isoformat(),
                            'source': 'event',
                        })
            except Exception:
                logger.warning("compteur : échec ignoré (non bloquant)", exc_info=True)

            # System notifications
            try:
                # BUG RÉEL CORRIGÉ ICI : .filter() sur une liste déjà tronquée
                # ([:10]) lève une exception Django, avalée par le except
                # ci-dessous -> AUCUNE notification système (demandes, départs,
                # convois, maintenance...) n'apparaissait jamais dans la cloche.
                mes_notifs = SimpleNotification.objects.filter(user=request.user)
                count += mes_notifs.filter(lu=False).count()
                sys_notifs = mes_notifs.order_by('-date_envoi')[:10]
                for n in sys_notifs:
                    all_notifs.append({
                        'id': f's{n.id}',
                        'evenement_titre': n.titre,
                        'evenement_type': n.type_notif,
                        'evenement_date': None,
                        'evenement_lieu': '',
                        'lu': n.lu,
                        'date_envoi': n.date_envoi.isoformat(),
                        'message': n.message,
                        'lien': n.page,
                        'source': 'system',
                    })
            except Exception:
                logger.warning("compteur : échec ignoré (non bloquant)", exc_info=True)

            # Alertes expiration induction (>11 mois = expire dans 30j) — admins / HSE seulement.
            # Avant le 02/12/2026 : SQL brut sur une colonne inexistante (ir.mis_a_jour) → erreur avalée,
            # l'alerte n'apparaissait JAMAIS (et, sur PostgreSQL, la transaction était perdue pour la suite).
            try:
                u = request.user
                profil = getattr(getattr(u, "personnel", None), "profil", "")
                if u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin" or profil == "hse":
                    from datetime import datetime, timedelta
                    from django.db.models import Q
                    from django.utils import timezone as _tz
                    from residences.models import InductionRecord
                    aujourdhui = _tz.localdate()
                    nb_expiring = InductionRecord.objects.filter(statut="valide").filter(
                        Q(badge_expire__isnull=False, badge_expire__lte=aujourdhui + timedelta(days=30))
                        | Q(badge_expire__isnull=True, date_fin__lt=_tz.now() - timedelta(days=335))).count()
                    from django.core.cache import cache
                    vue = bool(cache.get(f"notif_induction_vue:{u.id}"))
                    if nb_expiring > 0:
                        if not vue:
                            count += 1
                        all_notifs.insert(0, {
                            'id': 'induction_expiry',
                            'evenement_titre': f'{nb_expiring} induction(s) expirent dans 30 jours',
                            'evenement_type': 'alerte_induction',
                            'evenement_date': None,
                            'evenement_lieu': '',
                            'lu': vue,
                            'date_envoi': datetime.now().isoformat(),
                            'message': f'{nb_expiring} membre(s) du personnel ont une induction (badge) qui expire dans les 30 jours ou validée depuis plus de 11 mois. Renouvellement requis.',
                            'source': 'induction_expiry',
                        })
            except Exception:
                logger.warning("compteur : échec ignoré (non bloquant)", exc_info=True)

            all_notifs.sort(key=lambda x: x['date_envoi'], reverse=True)

            try:
                alertes = AlerteCampus.objects.filter(active=True).order_by('-date_creation')[:3]
                alertes_data = [{'id':a.id,'message':a.message,'type_alerte':a.type_alerte} for a in alertes]
            except Exception:
                logger.warning("compteur : échec ignoré (non bloquant)", exc_info=True)

            try:
                import django.utils.timezone as tz
                evt = Evenement.objects.defer("image_base64").filter(
                    date_debut__gte=tz.now(), statut__in=['planifie','en_cours']
                ).order_by('date_debut').first()
                if evt:
                    prochain = {'id':evt.id,'titre':evt.titre,'date_debut':evt.date_debut.isoformat(),'lieu':evt.lieu}
            except Exception:
                logger.warning("compteur : échec ignoré (non bloquant)", exc_info=True)

            return Response({'non_lues':count,'alertes':alertes_data,'prochain_evenement':prochain,'notifications':all_notifs[:20]})
        except Exception as e:
            return Response({'non_lues':0,'alertes':[],'prochain_evenement':None,'notifications':[],'error':str(e)})


from django.views.decorators.http import require_GET


@require_GET
def image_evenement(request, pk):
    """Image d'un événement, sans connexion mais avec signature (voir Evenement.signature_image)."""
    import base64
    from django.http import HttpResponse, HttpResponseNotFound
    from django.utils.crypto import constant_time_compare
    evt = Evenement.objects.filter(pk=pk).only("id", "image_base64").first()
    if not evt or not evt.image_base64 or not constant_time_compare(request.GET.get("s", ""), evt.signature_image()):
        return HttpResponseNotFound()
    try:
        donnees = base64.b64decode(evt.image_base64)
    except Exception:
        return HttpResponseNotFound()
    type_mime = "image/png" if donnees[:4] == b"\x89PNG" else "image/jpeg"
    r = HttpResponse(donnees, content_type=type_mime)
    r["Cache-Control"] = "public, max-age=86400"
    return r


class GroupeDiffusionViewSet(viewsets.ModelViewSet):
    """
    Groupes de diffusion configurables depuis Parametrage - remplace le
    ciblage code en dur ('residents actifs uniquement') des notifications
    d'evenement. Lecture ouverte (necessaire pour peupler le selecteur a
    la creation d'un evenement), ecriture admin-only.
    """
    serializer_class = GroupeDiffusionSerializer
    queryset = GroupeDiffusion.objects.all()

    @action(detail=False, methods=["get"])
    def categories(self, request):
        """Catégories proposées dans Paramétrage + celles qui reçoivent une copie de tous les événements."""
        from .categories import categories_disponibles, codes_copie, CLE_COPIE
        return Response({"categories": [{"code": c, "label": l} for c, l in categories_disponibles()],
                         "copie": codes_copie(), "cle_copie": CLE_COPIE})

    def _is_admin(self, u):
        from accounts.perimetres import peut_modifier_referentiels
        return peut_modifier_referentiels(u)

    def create(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().destroy(request, *args, **kwargs)


class AlerteViewSet(viewsets.ModelViewSet):
    serializer_class = AlerteSerializer
    queryset = AlerteCampus.objects.all()

    def get_queryset(self):
        return AlerteCampus.objects.filter(active=True).order_by("-date_creation")

    def _is_admin(self, u):
        return u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")

    def create(self, request, *args, **kwargs):
        # Une alerte campus est diffusee a tout le monde - meme logique
        # que les evenements de type Alerte/Securite, admin-only pour
        # eviter qu'une fausse alerte generale puisse etre declenchee par
        # n'importe quel utilisateur authentifie.
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"])
    def desactiver(self, request, pk=None):
        if not self._is_admin(request.user):
            return Response({"error":"Admin uniquement"}, status=403)
        a = self.get_object()
        a.active = False
        a.save(update_fields=["active"])
        return Response({"ok":True})
