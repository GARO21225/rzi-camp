import re
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import filters, viewsets
from rest_framework import viewsets, filters, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework import serializers as drf_serializers
from django.utils import timezone
from django.db import connection, transaction
from django.db.models import Q
from django.contrib.auth.models import User
from evenements.models import SimpleNotification
from .models import MenuJour, QRToken, RepasLog, AuditLog, ArticleBoutique, ConsommationBoutique, BonCaisse, AvisRestauration, QuestionAvis, ReponseAvis
from .restaurants import resoudre_restaurant_scan
from .serializers import QRTokenSerializer, RepasLogSerializer, AuditLogSerializer, AvisRestaurationSerializer, QuestionAvisSerializer
import logging
logger = logging.getLogger(__name__)

class QRTokenViewSet(viewsets.ViewSet):
    """ViewSet pour QR Token avec scan POST.
    Seules les actions de scan (utilisées par le scanner physique au réfectoire,
    qui n'a pas de session utilisateur) restent publiques — voir permission_classes
    sur chaque @action individuellement. Toute autre action hérite d'IsAuthenticated.
    """
    permission_classes = [IsAuthenticated]

    @action(detail=False, methods=["post"], permission_classes=[IsAuthenticated])
    def scan(self, request):
        """Scan QR personnel — version ultra-simplifiée sans risque 500"""
        try:
            resto, err_resto = resoudre_restaurant_scan(request)
            if err_resto:
                return err_resto
            # 1. Extraire les données
            qr_raw = request.data.get("qr_data", "") or ""
            type_repas = request.data.get("type_repas", "dejeuner") or "dejeuner"

            if not qr_raw or len(qr_raw.strip()) == 0:
                return Response({"valid": False, "erreur": "QR vide"}, status=400)

            qr_clean = str(qr_raw).strip()

            # 2. QR signé « 000123.ABCDEF1234 ». Un numéro seul (« 0042 ») est forgeable :
            #    refusé par défaut (réglage Restaurants > Réglages « QR signé obligatoire »).
            from accounts.models import Parametre
            signe_obligatoire = str(Parametre.get("resto_qr_signe_obligatoire", "1")).strip() not in ("0", "false", "")
            personnel_id = None
            if qr_clean.isdigit():
                if signe_obligatoire:
                    return Response({"valid": False, "erreur": "QR ancien format (numéro seul) refusé : faire régénérer le badge par l'administrateur."}, status=400)
                personnel_id = int(qr_clean)
            elif signe_obligatoire:
                from residences.models import Personnel as _P
                m = re.fullmatch(r"(\d{6})\.([0-9A-F]{10})", qr_clean)
                if not m or _P.qr_signe(int(m.group(1))) != qr_clean:
                    return Response({"valid": False, "erreur": "QR invalide (signature incorrecte)"}, status=400)
                personnel_id = int(m.group(1))

            # 3. Requête SQL directe pour éviter tout problème ORM
            with connection.cursor() as cursor:
                if personnel_id:
                    # Chercher par ID exact
                    cursor.execute(
                        "SELECT id, nom, prenom, societe, type_personnel FROM residences_personnel WHERE id = %s AND actif = true",
                        [personnel_id]
                    )
                else:
                    # Chercher par qr_code_string
                    cursor.execute(
                        "SELECT id, nom, prenom, societe, type_personnel FROM residences_personnel WHERE qr_code_string = %s AND actif = true",
                        [qr_clean]
                    )

                row = cursor.fetchone()

            if not row:
                return Response({
                    "valid": False,
                    "erreur": f"Personnel non trouvé: [{qr_clean}]"
                }, status=400)

            pers_id, nom, prenom, societe, type_pers = row

            # Vérification « déjà pris » + enregistrement SOUS VERROU (comme scanner_personnel) : un double
            # déclenchement du scanner ou deux postes en même temps comptaient le repas DEUX fois.
            from residences.models import Personnel as _P
            with transaction.atomic():
                list(_P.objects.select_for_update().filter(pk=pers_id))
                # 4. Vérifier si repas déjà pris aujourd'hui (SQL direct)
                from datetime import date
                today = date.today()

                with connection.cursor() as cursor:
                    cursor.execute("""
                        SELECT COUNT(*) FROM restauration_repaslog r
                        JOIN restauration_qrtoken q ON r.qr_token_id = q.id
                        WHERE q.personnel_id = %s AND q.type_repas = %s AND DATE(r.date_validation) = %s
                    """, [pers_id, type_repas, today])
                    count = cursor.fetchone()[0]

                if count > 0:
                    return Response({
                        "valid": False,
                        "erreur": f"{nom} {prenom} a déjà pris ce repas aujourd'hui"
                    }, status=400)

                # 5. Créer le token et le log via Django ORM (compatible SQLite + PostgreSQL)
                from .models import MenuJour, QRToken, RepasLog, AuditLog, ArticleBoutique, ConsommationBoutique, BonCaisse
                from residences.models import Personnel as P

                now = timezone.now()
                valide_par = request.user if request.user and request.user.is_authenticated else None
                pers_obj   = P.objects.filter(pk=pers_id).first()

                # Créer QRToken
                import uuid as _uuid
                qt = QRToken.objects.create(
                    token      = _uuid.uuid4().hex,
                    personnel  = pers_obj,
                    resident   = f"{nom} {prenom}",
                    residence  = "",
                    type_repas = type_repas,
                    genere_par = valide_par,
                    cree_le    = now,
                    expire_le  = now,
                    utilise    = True,
                    utilise_le = now,
                )

                # Créer RepasLog
                RepasLog.objects.create(
                    qr_token     = qt,
                    personnel    = pers_obj,
                    valide_par   = valide_par,
                    restaurant   = resto,
                    date_validation = now,
                )

            return Response({
                "valid": True,
                "restaurant": resto.nom if resto else "",
                "resident": f"{nom} {prenom}",
                "residence": "",
                "type_repas": type_repas,
                "societe": societe or "",
                "type_personnel": type_pers or "Agent",
            })

        except Exception as e:
            return Response({
                "valid": False,
                "erreur": f"Erreur serveur: {str(e)[:100]}"
            }, status=400)

    @action(detail=False, methods=["post"], permission_classes=[IsAuthenticated])
    def scanner_personnel(self, request):
        """Alias de scan pour compatibilité"""
        return self.scan(request)

    @action(detail=False, methods=["post"], permission_classes=[IsAuthenticated])
    def valider_par_personnel(self, request):
        """Valide un repas via ID personnel direct"""
        try:
            resto, err_resto = resoudre_restaurant_scan(request)
            if err_resto:
                return err_resto
            personnel_id = request.data.get("personnel_id")
            type_repas = request.data.get("type_repas", "dejeuner") or "dejeuner"

            if not personnel_id:
                return Response({"valid": False, "erreur": "ID requis"}, status=400)

            # Chercher le personnel
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT id, nom, prenom, societe, type_personnel FROM residences_personnel WHERE id = %s AND actif = true",
                    [int(personnel_id)]
                )
                row = cursor.fetchone()

            if not row:
                return Response({"valid": False, "erreur": "Personnel non trouvé"}, status=400)

            pers_id, nom, prenom, societe, type_pers = row

            # Vérifier repas déjà pris
            from datetime import date
            today = date.today()

            # Verrouillage transactionnel: sans ca, scanner deux fois de
            # suite le MEME QR (double-tap, ou deux agents au meme poste)
            # pouvait faire passer les deux tentatives sur le controle
            # "pas encore pris" avant que l'une des deux n'ait cree son
            # RepasLog - creant deux repas comptabilises pour la meme
            # personne le meme jour. select_for_update() verrouille la
            # ligne Personnel pour la duree de la transaction : la 2e
            # tentative concurrente attend que la 1ere commite, puis relit
            # un compte a jour.
            with transaction.atomic():
                from residences.models import Personnel as P
                # select_for_update() (ORM, portable) plutot que du SQL brut
                # avec FOR UPDATE - fonctionne pareil sur PostgreSQL et reste
                # testable en local sur SQLite.
                list(P.objects.select_for_update().filter(pk=pers_id))

                with connection.cursor() as cursor:
                    cursor.execute("""
                        SELECT COUNT(*) FROM restauration_repaslog r
                        JOIN restauration_qrtoken q ON r.qr_token_id = q.id
                        WHERE q.personnel_id = %s AND q.type_repas = %s AND DATE(r.date_validation) = %s
                    """, [pers_id, type_repas, today])
                    count = cursor.fetchone()[0]

                if count > 0:
                    return Response({
                        "valid": False,
                        "erreur": f"{nom} {prenom} a déjà pris ce repas aujourd'hui"
                    }, status=400)

                # Créer QRToken + RepasLog via ORM (compatible SQLite ET PostgreSQL)
                # - reste DANS le meme bloc atomique que la verification
                # ci-dessus, sinon le verrou serait deja relache avant la
                # creation reelle et la protection ne servirait a rien.
                import uuid
                from .models import MenuJour, QRToken, RepasLog, AuditLog, ArticleBoutique, ConsommationBoutique, BonCaisse

                now       = timezone.now()
                pers_obj  = P.objects.filter(pk=pers_id).first()
                valide_by = request.user if request.user and request.user.is_authenticated else None

                qt = QRToken.objects.create(
                    token      = str(uuid.uuid4()).replace("-",""),
                    personnel  = pers_obj,
                    resident   = f"{nom} {prenom}",
                    residence  = "",
                    type_repas = type_repas,
                    genere_par = valide_by,
                    cree_le    = now,
                    expire_le  = now,
                    utilise    = True,
                    utilise_le = now,
                )
                RepasLog.objects.create(
                    qr_token        = qt,
                    personnel       = pers_obj,
                    valide_par      = valide_by,
                    restaurant      = resto,
                    date_validation = now,
                )

            return Response({
                "valid":    True,
                "restaurant": resto.nom if resto else "",
                "resident": f"{nom} {prenom}",
                "societe":  societe or "",
                "type_repas": type_repas,
            })

        except Exception as e:
            return Response({
                "valid": False,
                "erreur": f"Erreur: {str(e)[:100]}"
            }, status=400)

    @action(detail=False, methods=["delete"])
    def vider_historique(self, request):
        """Vider l'historique (admin seulement)"""
        user = request.user
        if not user.is_superuser:
            return Response({"error": "Réservé au super utilisateur."}, status=403)

        type_repas = request.query_params.get("type_repas")

        with connection.cursor() as cursor:
            if type_repas:
                cursor.execute("""
                    DELETE FROM restauration_repaslog
                    WHERE qr_token_id IN (SELECT id FROM restauration_qrtoken WHERE type_repas = %s)
                """, [type_repas])
            else:
                cursor.execute("DELETE FROM restauration_repaslog")

        return Response({"ok": True})


class RepasLogViewSet(viewsets.ReadOnlyModelViewSet):
    def destroy(self, request, *args, **kwargs):
        """Suppression d'un repas scanné : SUPER UTILISATEUR uniquement (le repas redevient disponible pour la personne)."""
        if not request.user.is_superuser:
            return Response({"error": "Réservé au super utilisateur."}, status=403)
        r = RepasLog.objects.select_related("qr_token", "restaurant").filter(pk=kwargs.get("pk")).first()
        if not r:
            return Response({"error": "Introuvable"}, status=404)
        detail = f"{r.qr_token.resident} — {r.qr_token.type_repas} — {timezone.localtime(r.date_validation):%d/%m/%Y %H:%M}" + (f" — {r.restaurant.nom}" if r.restaurant_id else "")
        qt = r.qr_token
        with transaction.atomic():
            r.delete(); qt.delete()
            AuditLog.objects.create(utilisateur=request.user, action="Suppression repas", module="Restauration", detail=detail[:500])
        return Response(status=204)

    queryset = RepasLog.objects.select_related("qr_token", "qr_token__personnel", "valide_par", "personnel").all()
    serializer_class = RepasLogSerializer

    ROLES_VOIENT_TOUT = ("admin", "manager", "superviseur", "camp_boss", "restauration")

    def get_queryset(self):
        """Historique des repas : la restauration et la gestion voient tout ; tout autre agent ne voit QUE ses propres repas."""
        qs = super().get_queryset().select_related("restaurant")
        # Filtres de l'historique (02/12/2026) : sans eux, l'écran Restauration recevait les N derniers
        # scans TOUS repas confondus et filtrait ensuite → au-delà de quelques centaines de repas par jour,
        # l'historique « 7 jours » ne montrait qu'une partie de la journée.
        p = self.request.query_params
        if p.get("type_repas"):
            qs = qs.filter(qr_token__type_repas=p["type_repas"])
        if p.get("depuis"):
            try:
                from datetime import date
                qs = qs.filter(date_validation__date__gte=date.fromisoformat(p["depuis"][:10]))
            except ValueError:
                pass
        u = self.request.user
        if u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") in self.ROLES_VOIENT_TOUT:
            return qs
        return qs.filter(Q(personnel__user=u) | Q(qr_token__personnel__user=u))


    @action(detail=False, methods=['get'])
    def stats_jour(self, request):
        from django.db import connection
        from django.utils import timezone as tz
        from rest_framework.response import Response
        from datetime import timedelta
        today = tz.now().date()
        week_start = today - timedelta(days=6)
        try:
            with connection.cursor() as c:
                c.execute(
                    "SELECT q.type_repas, COUNT(*) FROM restauration_repaslog r"
                    " JOIN restauration_qrtoken q ON r.qr_token_id = q.id"
                    " WHERE DATE(r.date_validation)=%s GROUP BY q.type_repas", [today])
                rows = dict(c.fetchall())
                c.execute(
                    "SELECT COUNT(*) FROM restauration_repaslog"
                    " WHERE DATE(date_validation)>=%s", [week_start])
                semaine = c.fetchone()[0]
            return Response({
                'today': today.isoformat(),
                'total_jour': sum(rows.values()),
                'petit_dejeuner': rows.get('petit_dejeuner', 0),
                'dejeuner': rows.get('dejeuner', 0),
                'diner': rows.get('diner', 0),
                'semaine': semaine,
            })
        except Exception as e:
            return Response({'error': str(e), 'total_jour': 0, 'semaine': 0})


class QuestionAvisViewSet(viewsets.ModelViewSet):
    """
    Questions du sondage repas, entièrement personnalisables (étoiles, texte
    libre, oui/non, choix multiple). Lecture ouverte (le formulaire d'avis
    doit pouvoir charger les questions actives sans droits admin), écriture
    réservée admin/resto — c'est un contenu éditorial, pas juste un réglage.
    """
    queryset = QuestionAvis.objects.all()
    serializer_class = QuestionAvisSerializer

    def get_queryset(self):
        qs = QuestionAvis.objects.all()
        if self.request.query_params.get('actif_seulement') == '1':
            qs = qs.filter(actif=True)
        return qs

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsAuthenticated(), _IsRestoOuAdmin()]


class AvisRestaurationViewSet(viewsets.ModelViewSet):
    """
    Avis du personnel sur les repas — démarche d'amélioration continue.
    Tout utilisateur connecté peut donner un avis (création) ; la liste
    complète et les statistiques sont réservées à l'équipe Restauration/admin
    pour éviter d'exposer les commentaires individuels à tout le monde.
    """
    queryset = AvisRestauration.objects.select_related('personnel').prefetch_related('reponses__question').all()
    serializer_class = AvisRestaurationSerializer

    def get_permissions(self):
        if self.request.method == 'POST':
            return [IsAuthenticated()]
        return [IsAuthenticated(), _IsRestoOuAdmin()]

    def get_serializer_context(self):
        """
        Précharge TOUS les menus (date, repas) -> [plats] en UNE requête,
        plutôt qu'une requête MenuJour par avis dans la liste (N+1 —
        insignifiant sur 5 avis, mais 100 avis = 100 requêtes en plus).
        """
        context = super().get_serializer_context()
        menu_map = {}
        for m in MenuJour.objects.all().only('date_service', 'repas', 'nom'):
            menu_map.setdefault((m.date_service, m.repas), []).append(m.nom)
        context['menu_map'] = menu_map
        return context

    def create(self, request, *args, **kwargs):
        """
        Accepte soit l'ancien format simple ({repas, note, commentaire}),
        soit le nouveau format avec réponses multiples aux questions
        personnalisées ({repas, reponses: [{question, valeur_etoiles/...}]}).
        """
        from residences.models import Personnel
        personnel = Personnel.objects.filter(user=request.user).first()

        data = request.data
        reponses_data = data.get('reponses') or []

        avis = AvisRestauration.objects.create(
            personnel=personnel,
            repas=data.get('repas', 'midi'),
            note=data.get('note', 5),
            commentaire=data.get('commentaire', ''),
        )

        notes_etoiles = []
        for r in reponses_data:
            qid = r.get('question')
            if not qid:
                continue
            try:
                question = QuestionAvis.objects.get(pk=qid)
            except QuestionAvis.DoesNotExist:
                continue
            ReponseAvis.objects.create(
                avis=avis, question=question,
                valeur_etoiles=r.get('valeur_etoiles'),
                valeur_texte=r.get('valeur_texte', ''),
                valeur_choix=r.get('valeur_choix', ''),
                valeur_oui_non=r.get('valeur_oui_non'),
            )
            if r.get('valeur_etoiles'):
                notes_etoiles.append(r.get('valeur_etoiles'))

        # ── Alerte automatique sur mauvaise note (<=2/5) ──
        # Nouveau format (questions) : seules les reponses 'etoiles' comptent
        # (le champ 'note' reste a sa valeur par defaut 5, sans signification
        # dans ce cas). Ancien format simple : 'note' est la vraie valeur.
        if reponses_data:
            note_min = min(notes_etoiles) if notes_etoiles else None
        else:
            note_min = data.get('note')
        try:
            note_min = int(note_min) if note_min is not None else None
        except (TypeError, ValueError):
            note_min = None
        if note_min is not None and note_min <= 2:
            self._alerter_mauvaise_note(avis, note_min)

        return Response(AvisRestaurationSerializer(avis).data, status=201)

    def _alerter_mauvaise_note(self, avis, note):
        """Notifie l'équipe Restauration/admin en cas de note basse (<=2/5)."""
        try:
            from django.db.models import Q
            destinataires = User.objects.filter(
                Q(is_staff=True) | Q(is_superuser=True) | Q(profile__role='restauration')
            ).distinct()
            nom = f"{avis.personnel.nom} {avis.personnel.prenom}" if avis.personnel else "Anonyme"
            titre = f"⚠️ Avis négatif ({note}/5) — {avis.get_repas_display()}"
            message = f"{nom} a laissé une note de {note}/5."
            if avis.commentaire:
                message += f" Commentaire : « {avis.commentaire} »"
            for user in destinataires:
                SimpleNotification.objects.create(
                    user=user, titre=titre, message=message, type_notif='alerte',
                )
        except Exception:
            logger.warning("_alerter_mauvaise_note : échec ignoré (non bloquant)", exc_info=True)

    @action(detail=False, methods=['get'])
    def export_csv(self, request):
        """Export CSV complet des avis (avec reponses aux questions et menu du jour lie)."""
        import csv
        from django.http import HttpResponse
        from django.utils import timezone as tz
        from datetime import timedelta

        periode = request.query_params.get('periode', '30j')
        today = tz.now().date()
        if periode == '7j':   date_from = today - timedelta(days=6)
        elif periode == '90j':date_from = today - timedelta(days=89)
        elif periode == 'tout': date_from = None
        else: date_from = today - timedelta(days=29)

        qs = AvisRestauration.objects.select_related('personnel').prefetch_related('reponses__question').order_by('-date_creation')
        if date_from:
            qs = qs.filter(date_avis__gte=date_from)

        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="avis_restauration_{today}.csv"'
        response.write('\ufeff')  # BOM pour Excel
        writer = csv.writer(response, delimiter=';')
        writer.writerow(['Date', 'Repas', 'Personnel', 'Note (ancien format)', 'Commentaire', 'Menu du jour', 'Question', 'Réponse'])

        for avis in qs:
            menu = ', '.join(MenuJour.objects.filter(date_service=avis.date_avis, repas=avis.repas).values_list('nom', flat=True))
            nom = f"{avis.personnel.nom} {avis.personnel.prenom}" if avis.personnel else "Anonyme"
            reponses = list(avis.reponses.all())
            if not reponses:
                writer.writerow([avis.date_avis, avis.get_repas_display(), nom, avis.note, avis.commentaire, menu, '', ''])
            else:
                for i, r in enumerate(reponses):
                    if r.question.type_question == 'etoiles': val = r.valeur_etoiles
                    elif r.question.type_question == 'oui_non': val = 'Oui' if r.valeur_oui_non else ('Non' if r.valeur_oui_non is False else '')
                    elif r.question.type_question == 'choix': val = r.valeur_choix
                    else: val = r.valeur_texte
                    writer.writerow([
                        avis.date_avis if i == 0 else '', avis.get_repas_display() if i == 0 else '',
                        nom if i == 0 else '', '' , avis.commentaire if i == 0 else '',
                        menu if i == 0 else '', r.question.label, val,
                    ])
        return response

    @action(detail=False, methods=['get'])
    def evolution(self, request):
        """Évolution de la note moyenne jour par jour — pour un graphique de tendance."""
        from django.utils import timezone as tz
        from datetime import timedelta

        periode = request.query_params.get('periode', '90j')
        today = tz.now().date()
        nb_jours = {'30j': 29, '90j': 89, '180j': 179}.get(periode, 89)
        date_from = today - timedelta(days=nb_jours)

        with connection.cursor() as c:
            c.execute("""
                SELECT a.date_avis,
                       AVG(COALESCE(r.valeur_etoiles, a.note)) as moyenne,
                       COUNT(DISTINCT a.id) as nb
                FROM restauration_avisrestauration a
                LEFT JOIN restauration_reponseavis r ON r.avis_id = a.id AND r.valeur_etoiles IS NOT NULL
                WHERE a.date_avis >= %s
                GROUP BY a.date_avis
                ORDER BY a.date_avis
            """, [date_from])
            points = [{'date': str(r[0]), 'moyenne': round(float(r[1]), 2), 'nb': r[2]} for r in c.fetchall()]

        return Response({'periode': periode, 'points': points})

    @action(detail=False, methods=['get'])
    def stats(self, request):
        """Note moyenne globale + détail par question personnalisée."""
        from django.db import connection
        from django.utils import timezone as tz
        from datetime import timedelta

        periode = request.query_params.get('periode', '30j')
        today = tz.now().date()
        if periode == '7j':   date_from = today - timedelta(days=6)
        elif periode == '90j': date_from = today - timedelta(days=89)
        else: date_from = today - timedelta(days=29)

        try:
            with connection.cursor() as c:
                c.execute("""
                    SELECT COUNT(*), COALESCE(AVG(note),0)
                    FROM restauration_avisrestauration WHERE date_avis >= %s
                """, [date_from])
                count, moyenne = c.fetchone()
                c.execute("""
                    SELECT note, COUNT(*) FROM restauration_avisrestauration
                    WHERE date_avis >= %s GROUP BY note ORDER BY note
                """, [date_from])
                repartition = {str(r[0]): r[1] for r in c.fetchall()}
                c.execute("""
                    SELECT repas, COUNT(*), COALESCE(AVG(note),0) FROM restauration_avisrestauration
                    WHERE date_avis >= %s GROUP BY repas
                """, [date_from])
                par_repas = {r[0]: {'count': r[1], 'moyenne': round(float(r[2]), 1)} for r in c.fetchall()}

                # Détail par question personnalisée
                par_question = []
                for q in QuestionAvis.objects.filter(actif=True):
                    reps = ReponseAvis.objects.filter(
                        question=q, avis__date_avis__gte=date_from
                    )
                    entry = {'id': q.id, 'label': q.label, 'type': q.type_question, 'count': reps.count()}
                    if q.type_question == 'etoiles':
                        vals = list(reps.exclude(valeur_etoiles__isnull=True).values_list('valeur_etoiles', flat=True))
                        entry['moyenne'] = round(sum(vals)/len(vals), 1) if vals else None
                    elif q.type_question == 'oui_non':
                        oui = reps.filter(valeur_oui_non=True).count()
                        non = reps.filter(valeur_oui_non=False).count()
                        entry['oui'] = oui; entry['non'] = non
                    elif q.type_question == 'choix':
                        rep_par_choix = {}
                        for v in reps.exclude(valeur_choix='').values_list('valeur_choix', flat=True):
                            rep_par_choix[v] = rep_par_choix.get(v, 0) + 1
                        entry['repartition'] = rep_par_choix
                    elif q.type_question == 'texte':
                        entry['reponses'] = list(reps.exclude(valeur_texte='').values_list('valeur_texte', flat=True)[:20])
                    par_question.append(entry)

                # ── Note moyenne par plat servi (lien avec le menu du jour) ──
                # Un avis n'est pas rattache a un plat precis (note globale du
                # repas), donc on associe chaque plat servi a la moyenne de
                # TOUS les avis du meme jour+repas — une premiere indication,
                # pas une causalite certaine, mais utile pour reperer les
                # plats qui reviennent souvent sur des journees mal notees.
                par_menu = []
                c.execute("""
                    SELECT mj.nom, AVG(sub.note_moy), COUNT(DISTINCT sub.avis_id)
                    FROM restauration_menujour mj
                    JOIN (
                        SELECT a.id as avis_id, a.date_avis, a.repas,
                               COALESCE(AVG(r.valeur_etoiles), a.note) as note_moy
                        FROM restauration_avisrestauration a
                        LEFT JOIN restauration_reponseavis r ON r.avis_id = a.id AND r.valeur_etoiles IS NOT NULL
                        WHERE a.date_avis >= %s
                        GROUP BY a.id, a.date_avis, a.repas, a.note
                    ) sub ON sub.date_avis = mj.date_service AND sub.repas = mj.repas
                    WHERE mj.date_service >= %s
                    GROUP BY mj.nom
                    ORDER BY AVG(sub.note_moy) ASC
                """, [date_from, date_from])
                par_menu = [{'plat': r[0], 'moyenne': round(float(r[1]), 1) if r[1] is not None else None, 'nb_avis': r[2]} for r in c.fetchall()]

            return Response({
                'count': count, 'moyenne': round(float(moyenne), 1),
                'repartition': repartition, 'par_repas': par_repas, 'periode': periode,
                'par_question': par_question, 'par_menu': par_menu,
            })
        except Exception as e:
            return Response({'count':0,'moyenne':0,'repartition':{},'par_repas':{},'par_question':[],'par_menu':[],'error':str(e)})


from rest_framework.permissions import BasePermission
class _IsRestoOuAdmin(BasePermission):
    def has_permission(self, request, view):
        u = request.user
        if not u or not u.is_authenticated: return False
        if u.is_staff or u.is_superuser: return True
        role = getattr(getattr(u, 'profile', None), 'role', None)
        return role in ('restauration', 'admin', 'camp_boss')   # = isResto de Restauration.jsx


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Audit Trail unifié : la table AuditLog (connexions + ajustements de
    stock boutique — accounts/audit.py, restauration/views.py::
    ArticleBoutiqueViewSet.ajuster_stock) est fusionnée avec la vraie
    traçabilité django-simple-history (Personnel, Incidents, Repas,
    Événements) en un seul flux.

    Reservee aux administrateurs (donnees sensibles : qui s'est connecte,
    a quelle heure, depuis quelle IP) - IsAuthenticated seul (heritage
    DEFAULT_PERMISSION_CLASSES) laissait n'importe quel compte connecte
    (menage, technicien...) consulter tout l'audit trail du camp.

    Filtres (query params) :
    - date=YYYY-MM-DD : un seul jour (utilise par la page Audit "du jour").
    - date_debut=YYYY-MM-DD / date_fin=YYYY-MM-DD : plage (archive
      Historique). Sans aucun de ces 3 parametres : comportement
      d'origine, pas de filtre de date (compatibilite ascendante).
    - module, action, utilisateur (sous-chaine, insensible a la casse).
    """
    queryset = AuditLog.objects.all()
    serializer_class = AuditLogSerializer

    TYPE_LABEL = {'+': 'Création', '~': 'Modification', '-': 'Suppression'}

    def retrieve(self, request, *args, **kwargs):      # la liste était protégée, pas une entrée seule (adresse IP, identifiant tenté)
        if not self._est_admin(request.user):
            return Response({"detail": "Réservé aux administrateurs."}, status=403)
        return super().retrieve(request, *args, **kwargs)

    def _est_admin(self, user):
        return bool(user.is_staff or user.is_superuser or (hasattr(user, 'profile') and getattr(user.profile, 'role', '') == 'admin'))

    def _bornes_date(self, request):
        date_unique = request.query_params.get('date')
        if date_unique:
            return date_unique, date_unique
        return request.query_params.get('date_debut'), request.query_params.get('date_fin')

    def _rows_for(self, model, module, display_fn, date_debut=None, date_fin=None):
        rows = []
        try:
            qs = model.history.select_related('history_user').order_by('-history_date')
            if date_debut:
                qs = qs.filter(history_date__date__gte=date_debut)
            if date_fin:
                qs = qs.filter(history_date__date__lte=date_fin)
            for h in qs[:1000]:
                user = h.history_user
                rows.append({
                    'id': f'{module}-{h.history_id}',
                    'timestamp': h.history_date,
                    'utilisateur_nom': (user.get_full_name() or user.username) if user else 'Système',
                    'action': self.TYPE_LABEL.get(h.history_type, h.history_type),
                    'module': module,
                    'detail': display_fn(h),
                    'ip': None,
                })
        except Exception:
            logger.warning("_rows_for : échec ignoré (non bloquant)", exc_info=True)
        return rows

    def _rows_auditlog(self, date_debut=None, date_fin=None):
        """Entrees manuelles (connexions, ajustements de stock) - ignorees
        par l'ancienne version de cette methode, qui ne lisait QUE
        django-simple-history malgre self.queryset deja defini dessus."""
        rows = []
        try:
            qs = AuditLog.objects.select_related('utilisateur').order_by('-timestamp')
            if date_debut:
                qs = qs.filter(timestamp__date__gte=date_debut)
            if date_fin:
                qs = qs.filter(timestamp__date__lte=date_fin)
            for a in qs[:1000]:
                rows.append({
                    'id': f'log-{a.id}',
                    'timestamp': a.timestamp,
                    'utilisateur_nom': (a.utilisateur.get_full_name() or a.utilisateur.username) if a.utilisateur else 'Système',
                    'action': a.action,
                    'module': a.module,
                    'detail': a.detail,
                    'ip': a.ip,
                })
        except Exception:
            logger.warning("_rows_auditlog : échec ignoré (non bloquant)", exc_info=True)
        return rows

    def list(self, request, *args, **kwargs):
        from rest_framework.response import Response
        from residences.models import Personnel
        from maintenance.models import Incident
        from restauration.models import RepasLog
        from evenements.models import Evenement

        if not self._est_admin(request.user):
            return Response({'detail': "Admin uniquement."}, status=403)

        date_debut, date_fin = self._bornes_date(request)

        rows = []
        rows += self._rows_auditlog(date_debut, date_fin)
        rows += self._rows_for(Personnel, 'Personnel', lambda h: f'{h.nom} {h.prenom} ({h.societe})', date_debut, date_fin)
        rows += self._rows_for(Incident, 'Maintenance', lambda h: f'{h.titre} — {h.statut}', date_debut, date_fin)
        rows += self._rows_for(RepasLog, 'Restauration', lambda h: f'Repas #{h.id}', date_debut, date_fin)
        rows += self._rows_for(Evenement, 'Événements', lambda h: getattr(h, 'titre', f'Événement #{h.id}'), date_debut, date_fin)

        rows.sort(key=lambda r: r['timestamp'], reverse=True)

        try:
            page_size = min(int(request.query_params.get('page_size', 50)), 2000)
        except (TypeError, ValueError):
            page_size = 50

        module = request.query_params.get('module')
        if module:
            rows = [r for r in rows if r['module'] == module]

        action = request.query_params.get('action')
        if action:
            rows = [r for r in rows if action.lower() in (r['action'] or '').lower()]

        utilisateur = request.query_params.get('utilisateur')
        if utilisateur:
            rows = [r for r in rows if utilisateur.lower() in (r['utilisateur_nom'] or '').lower()]

        return Response({'count': len(rows), 'results': rows[:page_size]})

# ── Bar & Boutique ──────────────────────────────────────────────────
from .models import MenuJour, QRToken, RepasLog, AuditLog, ArticleBoutique, ConsommationBoutique, BonCaisse

QTE_MAX_PAR_VENTE = 200   # au-delà : faute de frappe (une caisse de bar ne vend pas 1 000 bouteilles d'un coup)


class ArticleSerializer(drf_serializers.ModelSerializer):
    """Sérialiseur robuste — image_url accepte URL ou base64 data URI"""

    def validate_prix(self, v):
        if v is not None and v < 0:
            raise drf_serializers.ValidationError("Le prix ne peut pas être négatif.")
        return v

    def validate_stock(self, v):
        if v is not None and v < 0:
            raise drf_serializers.ValidationError("Le stock ne peut pas être négatif.")
        return v
    total_vendu = drf_serializers.SerializerMethodField()

    def get_total_vendu(self, obj):
        """Total des quantités vendues — utilise l'annotation si dispo (1 requête au lieu de N)"""
        annotated = getattr(obj, 'total_vendu_annot', None)
        if annotated is not None:
            return annotated
        # Fallback si l'objet n'est pas passé par le queryset annoté (ex: create/update)
        try:
            from django.db.models import Sum
            result = obj.consommationboutique_set.aggregate(total=Sum('quantite'))
            return result['total'] or 0
        except Exception:
            return 0

    class Meta:
        model  = ArticleBoutique
        fields = ['id','nom','categorie','prix','stock','unite','actif','image_url','cree_le','total_vendu']
        extra_kwargs = {'image_url': {'required': False, 'default': '', 'allow_blank': True}}

    def to_representation(self, obj):
        data = super().to_representation(obj)
        # Protection si la colonne n'existe pas encore en DB
        try:
            data['image_url'] = obj.image_url or ''
        except Exception:
            data['image_url'] = ''
        return data

    def create(self, validated_data):
        img = validated_data.pop('image_url', '') or ''
        try:
            obj = ArticleBoutique.objects.create(**validated_data)
            if img:
                try:
                    obj.image_url = img
                    obj.save(update_fields=['image_url'])
                except Exception:
                    logger.warning("create : échec ignoré (non bloquant)", exc_info=True)
        except Exception as e:
            if 'image_url' in str(e):
                # Colonne absente → créer sans image
                obj = ArticleBoutique.objects.create(**validated_data)
            else:
                raise
        return obj

    def update(self, instance, validated_data):
        img = validated_data.pop('image_url', None)
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        instance.save()
        if img is not None:
            try:
                instance.image_url = img
                instance.save(update_fields=['image_url'])
            except Exception:
                logger.warning("update : échec ignoré (non bloquant)", exc_info=True)
        return instance

class ConsommationSerializer(drf_serializers.ModelSerializer):
    article_nom    = drf_serializers.CharField(source='article.nom', read_only=True)
    article_prix   = drf_serializers.CharField(source='article.prix', read_only=True)
    personnel_nom  = drf_serializers.SerializerMethodField()
    valide_par_nom = drf_serializers.CharField(source='valide_par.username', read_only=True, default='—')

    def get_personnel_nom(self, obj):
        if obj.personnel: return f"{obj.personnel.nom} {obj.personnel.prenom}"
        return "—"

    class Meta:
        model = ConsommationBoutique
        fields = '__all__'

def _profil_bar(u):
    """Trois vues du Bar & Boutique :
      - 'admin'  : tout (catalogue/prix, stock, analyses, bons de caisse) ;
      - 'gerant' : la personne qui tient le bar (Profile.role == 'boutique') :
                   caisse, historique des ventes, gestion du stock ;
      - 'client' : tout autre résident : la carte, SES consommations, SON bon.
    Avant, seul « admin / pas admin » existait côté interface, et l'API
    laissait N'IMPORTE QUEL compte enregistrer une vente (en débitant le bon
    d'un autre), modifier les prix ou voir le bon de caisse de tout le monde."""
    if not (u and u.is_authenticated):
        return "client"
    role = getattr(getattr(u, "profile", None), "role", None)
    # Admin Guest House : PAS administrateur du bar du camp (18/12/2026, Edgar : « le warehouse n'a pas la même
    # configuration que le camp ») — il a son propre warehouse (guesthouse/warehouse.py) ; ici, simple client.
    if u.is_staff or u.is_superuser or role == "admin":
        return "admin"
    if role == "boutique":
        return "gerant"
    return "client"


def _refus(message):
    return Response({"detail": message}, status=403)


class ArticleBoutiqueViewSet(viewsets.ModelViewSet):
    serializer_class = ArticleSerializer

    def _ecriture_admin(self, request):
        return None if _profil_bar(request.user) == "admin" else _refus("Seul l'administrateur modifie le catalogue et les prix.")

    def create(self, request, *args, **kwargs):
        return self._ecriture_admin(request) or super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        a = serializer.save()
        if a.stock:
            from .stock import enregistrer_mouvement
            enregistrer_mouvement(a.id, "entree", a.stock, 0, a.stock, "Stock initial (création de l'article)", self.request.user)

    def perform_update(self, serializer):
        avant = serializer.instance.stock
        a = serializer.save()
        if a.stock != avant:
            from .stock import enregistrer_mouvement
            enregistrer_mouvement(a.id, "correction", a.stock - avant, avant, a.stock, "Modification de la fiche article", self.request.user)

    def update(self, request, *args, **kwargs):
        return self._ecriture_admin(request) or super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        return self._ecriture_admin(request) or super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        refus = self._ecriture_admin(request)
        if refus:
            return refus
        # 03/12/2026 : supprimer un article effaçait EN CASCADE toutes ses ventes (historique de caisse).
        # Un article déjà vendu est retiré de la vente (actif=False), ses ventes restent.
        article = self.get_object()
        if ConsommationBoutique.objects.filter(article=article).exists():
            article.actif = False
            article.save(update_fields=["actif"])
            return Response({"ok": True, "archive": True,
                             "message": f"« {article.nom} » retiré de la vente — ses ventes passées sont conservées."})
        return super().destroy(request, *args, **kwargs)

    def get_queryset(self):
        from django.db.models import Sum
        # Annotation: total_vendu calculé en UNE seule requête SQL (LEFT JOIN + GROUP BY)
        # au lieu d'une requête par article (N+1)
        return (ArticleBoutique.objects
            .annotate(total_vendu_annot=Sum('consommationboutique__quantite'))
            .order_by('categorie','nom'))

    @action(detail=False, methods=['post'], url_path='import-achats')
    def import_achats(self, request):
        """Liste des achats (CSV / Excel : Article, Quantité [, Prix d'achat, Fournisseur, Date, Référence…]) →
        entrées de stock. confirmer=0 → aperçu ; confirmer=1 → import (tout ou rien). Voir import_achats.py."""
        if _profil_bar(request.user) not in ("admin", "gerant"):
            return Response({'detail': "Réservé à l'administrateur et au gérant du bar"}, status=403)
        from .import_achats import importer
        f = request.FILES.get('fichier')
        if not f:
            return Response({'detail': 'Choisissez un fichier (.xlsx ou .csv).'}, status=400)
        try:
            res = importer(f, request.user, confirmer=str(request.data.get('confirmer')) in ('1', 'true', 'oui'))
        except ValueError as e:
            return Response({'detail': str(e)}, status=400)
        return Response(res, status=201 if res['importe'] else 200)

    @action(detail=True, methods=['post'])
    def ajuster_stock(self, request, pk=None):
        # Contrairement a l'enregistrement d'une vente (ouvert au personnel
        # de service), MODIFIER directement les quantites en stock est une
        # responsabilite de gestion - sans verification, n'importe qui
        # pourrait masquer un vol ou fausser l'inventaire.
        u = request.user
        if _profil_bar(u) not in ("admin", "gerant"):
            return Response({'detail':"Réservé à l'administrateur et au gérant du bar"}, status=403)
        from django.db import connection
        op = request.data.get('operation', 'add')  # add | remove | set
        qte = int(request.data.get('quantite', 0))
        raison = request.data.get('raison', '')
        try:
            with connection.cursor() as c:
                c.execute('SELECT stock FROM restauration_articleboutique WHERE id=%s', [pk])
                row = c.fetchone()
                if not row: return Response({'detail': 'Article introuvable'}, status=404)
                stock_actuel = row[0]
                if op == 'set': nouveau = qte
                elif op == 'remove': nouveau = max(0, stock_actuel - qte)
                else: nouveau = stock_actuel + qte
                c.execute('UPDATE restauration_articleboutique SET stock=%s WHERE id=%s', [nouveau, pk])
            # La raison etait saisie mais jamais enregistree nulle part -
            # pour un controle d'inventaire (deja restreint aux admins),
            # savoir POURQUOI un stock a change est la moitie de l'interet
            # de la tracabilite.
            from .models import AuditLog, ArticleBoutique
            from accounts.audit import _ip_client
            art_nom = ArticleBoutique.objects.filter(pk=pk).values_list('nom', flat=True).first() or f"#{pk}"
            from .stock import enregistrer_mouvement
            enregistrer_mouvement(pk, {"add": "entree", "remove": "sortie"}.get(op, "correction"),
                                  nouveau - stock_actuel, stock_actuel, nouveau, raison, u)
            AuditLog.objects.create(
                utilisateur=u, module='boutique', action='ajustement_stock',
                detail=f"{art_nom}: {stock_actuel} → {nouveau} ({op}, qté {qte})" + (f" — {raison}" if raison else ""),
                ip=_ip_client(request),
            )
            return Response({'stock': nouveau, 'precedent': stock_actuel, 'operation': op})
        except Exception as e:
            return Response({'detail': str(e)}, status=500)

    @action(detail=False, methods=['get'])
    def stats(self, request):
        from django.utils import timezone
        from django.db.models import Sum
        today = timezone.now().date()
        qs = ConsommationBoutique.objects.filter(date_conso__date=today)
        return Response({
            'total': qs.count(),
            'montant_total': float(qs.aggregate(t=Sum('montant'))['t'] or 0),
        })

    @action(detail=False, methods=['get'])
    def mouvements(self, request):
        """Suivi du stock (Warehouse) : mouvements filtrés par période (?debut=AAAA-MM-JJ&fin=), article,
        type ; totaux par type sur la période. Admin, Admin Guest House et gérant du bar."""
        if _profil_bar(request.user) not in ("admin", "gerant"):
            return _refus("Réservé à l'administrateur et au gérant du bar.")
        from .models import MouvementStock
        from django.db.models import Sum, Count
        qs = MouvementStock.objects.select_related("article")
        p = request.query_params
        if p.get("debut"): qs = qs.filter(date__date__gte=p["debut"])
        if p.get("fin"): qs = qs.filter(date__date__lte=p["fin"])
        if p.get("article"): qs = qs.filter(article_id=p["article"])
        if p.get("type"): qs = qs.filter(type_mouvement=p["type"])
        totaux = {x["type_mouvement"]: {"lignes": x["n"], "quantite": x["q"] or 0}
                  for x in qs.values("type_mouvement").annotate(n=Count("id"), q=Sum("quantite")).order_by()}
        lignes = [{"id": m.id, "date": m.date, "article": m.article_id, "article_nom": m.article.nom,
                   "unite": m.article.unite, "type": m.type_mouvement, "type_label": m.get_type_mouvement_display(),
                   "quantite": m.quantite, "stock_avant": m.stock_avant, "stock_apres": m.stock_apres,
                   "motif": m.motif, "par": m.par_nom} for m in qs[:2000]]
        return Response({"totaux": totaux, "lignes": lignes, "tronque": qs.count() > 2000})

    @action(detail=False, methods=['get'])
    def alertes_stock(self, request):
        """Articles dont le stock est bas (< 20)."""
        seuil = int(request.query_params.get('seuil', 20))
        articles = ArticleBoutique.objects.filter(stock__lte=seuil, actif=True)
        return Response(ArticleSerializer(articles, many=True).data)

class ConsommationBoutiqueViewSet(viewsets.ModelViewSet):
    serializer_class = ConsommationSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [filters.SearchFilter]

    # Modifier ou supprimer une vente déjà encaissée : administrateur seul
    # (sinon un client pourrait effacer ses propres consommations).
    def update(self, request, *args, **kwargs):
        if _profil_bar(request.user) != "admin": return _refus("Réservé à l'administrateur.")
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if _profil_bar(request.user) != "admin": return _refus("Réservé à l'administrateur.")
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if _profil_bar(request.user) != "admin": return _refus("Réservé à l'administrateur.")
        return super().destroy(request, *args, **kwargs)
    search_fields = ['article__nom']

    def get_queryset(self):
        qs = ConsommationBoutique.objects.select_related(
            'personnel', 'article', 'valide_par'
        ).order_by('-date_conso')
        # Le personnel de vente (role 'boutique') a besoin de voir TOUTES
        # les transactions pour gerer la caisse - mais un role qui n'a rien
        # a voir avec la vente (agent, etc.) ne doit voir que ses PROPRES
        # achats, jamais ceux des autres.
        u = self.request.user
        role = getattr(getattr(u, "profile", None), "role", None)
        if _profil_bar(u) == "client":
            qs = qs.filter(personnel__user=u)
        return qs

    @action(detail=False, methods=["get"])
    def total(self, request):
        """Chiffre d'affaires des ventes, calculé par la base (04/12/2026) : la page Rapports additionnait
        les 500 DERNIÈRES ventes téléchargées (total faux au-delà, période ignorée). ?debut=&fin= (AAAA-MM-JJ)."""
        from django.db.models import Sum, Count
        qs = self.get_queryset()
        debut, fin = request.query_params.get("debut"), request.query_params.get("fin")
        if debut:
            qs = qs.filter(date_conso__date__gte=debut)
        if fin:
            qs = qs.filter(date_conso__date__lte=fin)
        r = qs.aggregate(ca=Sum("montant"), nb=Count("id"))
        return Response({"ca_total": int(r["ca"] or 0), "nb_ventes": r["nb"]})

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        from django.db import connection
        from django.utils import timezone as tz
        from rest_framework.response import Response
        from rest_framework import status as st

        if _profil_bar(request.user) not in ("admin", "gerant"):
            return Response({"detail": "Seul le gérant du bar ou l'administrateur enregistre une vente."}, status=403)
        art_id  = request.data.get('article')
        pers_id = request.data.get('personnel') or None
        # 03/12/2026 : quantité stricte. Avant : -5 → vente NÉGATIVE (caisse -2 500 FCFA, stock +5),
        # 0 → facturé comme 1, « abc » → erreur 500, 100 000 → 50 000 000 FCFA encaissés.
        try:
            brut = request.data.get('quantite', 1)
            qte = int(brut)
            if str(brut).strip() not in (str(qte), f"{qte}.0"):
                raise ValueError
        except (TypeError, ValueError):
            return Response({"detail": "Quantité invalide : un nombre entier est attendu."}, status=400)
        if not 1 <= qte <= QTE_MAX_PAR_VENTE:
            return Response({"detail": f"Quantité invalide : entre 1 et {QTE_MAX_PAR_VENTE} par ligne."}, status=400)
        mode    = str(request.data.get('mode_paiement') or 'especes')
        uid     = request.user.id if request.user and request.user.is_authenticated else None

        try:
            with connection.cursor() as cur:
                # Prix
                cur.execute("SELECT prix FROM restauration_articleboutique WHERE id=%s", [art_id])
                row = cur.fetchone()
                if not row:
                    return Response({"detail": f"Article {art_id} introuvable"}, status=404)
                montant = int(float(row[0]) * qte)

                # Paiement par BON : le serveur fait foi (avant le 02/12/2026, rien n'était vérifié ici :
                # sans bon → vente enregistrée mais RIEN débité ; crédit insuffisant → bon négatif).
                # Bon verrouillé pendant la vente : deux ventes simultanées ne peuvent pas le vider deux fois.
                if mode == 'bon':
                    if not pers_id:
                        return Response({"detail": "Paiement par bon : choisissez la personne."}, status=400)
                    verrou = " FOR UPDATE" if connection.features.has_select_for_update else ""
                    cur.execute("SELECT credit_restant FROM restauration_boncaisse WHERE personnel_id=%s AND annee=%s" + verrou,
                                [pers_id, tz.now().year])
                    bon = cur.fetchone()
                    if not bon:
                        return Response({"detail": "Cette personne n'a pas de bon pour cette année."}, status=400)
                    if int(bon[0] or 0) < montant:
                        return Response({"detail": f"Solde insuffisant — {int(bon[0] or 0):,} FCFA restants".replace(",", " ")}, status=400)

                # INSERT
                # Archiver le nom de l'agent (tolérant si colonne absente)
                agent_nom = ''
                if pers_id:
                    try:
                        cur.execute("SELECT nom||' '||prenom FROM residences_personnel WHERE id=%s", [pers_id])
                        row2 = cur.fetchone()
                        if row2: agent_nom = row2[0]
                    except Exception: pass
                try:
                    # Point de sauvegarde : sans lui, sur PostgreSQL, un échec ici rendait le repli
                    # ci-dessous impossible (« current transaction is aborted ») → vente en erreur 500.
                    with transaction.atomic():
                      cur.execute(
                        "INSERT INTO restauration_consommationboutique"
                        " (article_id, personnel_id, quantite, montant, mode_paiement, notes, valide_par_id, date_conso, agent_nom_cache)"
                        " VALUES (%s, %s, %s, %s, %s, '', %s, %s, %s)"
                        " RETURNING id",
                        [art_id, pers_id, qte, montant, mode, uid, timezone.now(), agent_nom]
                      )
                      cid = cur.fetchone()[0]   # lu DANS le point de sauvegarde (SQLite l'exige)
                except Exception:
                    # Fallback sans agent_nom_cache si colonne absente
                    cur.execute(
                        "INSERT INTO restauration_consommationboutique"
                        " (article_id, personnel_id, quantite, montant, mode_paiement, notes, valide_par_id, date_conso)"
                        " VALUES (%s, %s, %s, %s, %s, '', %s, %s)"
                        " RETURNING id",
                        [art_id, pers_id, qte, montant, mode, uid, timezone.now()]
                    )
                    cid = cur.fetchone()[0]

                # ── Décrémenter le stock (AVANT débit bon pour éviter rollback) ──
                cur.execute("SELECT stock FROM restauration_articleboutique WHERE id=%s", [art_id])
                stock_avant = (cur.fetchone() or [None])[0]
                cur.execute(
                    "UPDATE restauration_articleboutique"
                    " SET stock = CASE WHEN stock > %s THEN stock - %s ELSE 0 END"   # = GREATEST(0, …), portable
                    " WHERE id = %s",
                    [qte, qte, art_id]
                )
                # Vérifier que le stock a bien été mis à jour
                cur.execute("SELECT stock FROM restauration_articleboutique WHERE id=%s", [art_id])
                new_stock = cur.fetchone()
                # (stock décrémenté confirmé)
                # Suivi du Warehouse : la vente sort du stock (16/12/2026)
                from .stock import enregistrer_mouvement
                apres = new_stock[0] if new_stock else None
                enregistrer_mouvement(art_id, "vente", (apres - stock_avant) if (apres is not None and stock_avant is not None) else -qte,
                                      stock_avant, apres, agent_nom or "", request.user, cid)

                # Débit bon
                if mode == 'bon' and pers_id:
                    cur.execute(
                        "UPDATE restauration_boncaisse"
                        " SET credit_restant = credit_restant - %s"
                        " WHERE personnel_id = %s AND annee = %s",
                        [montant, pers_id, tz.now().year]
                    )

            return Response({"id": cid, "montant": montant, "mode": mode}, status=201)

        except Exception as exc:
            # Annule explicitement la transaction : sans ca, l'exception est
            # interceptee ICI (pas laissee remonter), donc @transaction.atomic
            # ne la voit jamais et ne fait PAS de rollback tout seul - la
            # vente (INSERT deja execute) restait commitee meme si une etape
            # suivante (decrement stock, debit bon) echouait, laissant
            # l'utilisateur voir une erreur alors que la vente etait creee.
            transaction.set_rollback(True)
            return Response({"detail": str(exc)}, status=500)


    @action(detail=False, methods=['get'])
    def analyses(self, request):
        from django.db import connection
        from django.utils import timezone as tz
        from rest_framework.response import Response
        from datetime import date, timedelta
        if _profil_bar(request.user) != "admin":
            return _refus("Analyses réservées à l'administrateur.")

        periode = request.query_params.get('periode', 'semaine')
        today = tz.now().date()
        if periode == 'jour':    date_from = today
        elif periode == 'mois':  date_from = today.replace(day=1)
        elif periode == 'annee': date_from = today.replace(month=1, day=1)
        else:                    date_from = today - timedelta(days=6)

        try:
            with connection.cursor() as c:
                # Total CA + transactions
                c.execute("""
                    SELECT COALESCE(SUM(cb.montant),0), COUNT(*), COALESCE(SUM(cb.quantite),0)
                    FROM restauration_consommationboutique cb
                    WHERE DATE(cb.date_conso) >= %s
                """, [date_from])
                total_ca, nb_tx, total_qte = c.fetchone()

                # Top articles
                c.execute("""
                    SELECT a.nom, SUM(cb.quantite) as qte, SUM(cb.montant) as ca
                    FROM restauration_consommationboutique cb
                    JOIN restauration_articleboutique a ON a.id=cb.article_id
                    WHERE DATE(cb.date_conso) >= %s
                    GROUP BY a.nom ORDER BY ca DESC LIMIT 10
                """, [date_from])
                top_articles = [{'article__nom':r[0],'article__categorie':'','qte':int(r[1]),'ca':float(r[2])} for r in c.fetchall()]

                # Par catégorie
                c.execute("""
                    SELECT a.categorie, SUM(cb.quantite), SUM(cb.montant)
                    FROM restauration_consommationboutique cb
                    JOIN restauration_articleboutique a ON a.id=cb.article_id
                    WHERE DATE(cb.date_conso) >= %s
                    GROUP BY a.categorie ORDER BY SUM(cb.montant) DESC
                """, [date_from])
                par_cat = [{'article__categorie':r[0],'total_qte':int(r[1]),'ca':float(r[2])} for r in c.fetchall()]

                # Top agents
                c.execute("""
                    SELECT COALESCE(p.nom||' '||p.prenom, 'Anonyme') as nom,
                           COUNT(*), SUM(cb.montant)
                    FROM restauration_consommationboutique cb
                    LEFT JOIN residences_personnel p ON p.id=cb.personnel_id
                    WHERE DATE(cb.date_conso) >= %s
                    GROUP BY COALESCE(p.nom||' '||p.prenom, 'Anonyme') ORDER BY SUM(cb.montant) DESC LIMIT 10
                """, [date_from])
                top_agents = [{'nom':r[0],'nb':int(r[1]),'ca':float(r[2])} for r in c.fetchall()]

                # Évolution par mode
                c.execute("""
                    SELECT DATE(date_conso) as jour,
                           SUM(CASE WHEN mode_paiement='bon' THEN montant ELSE 0 END) as bon,
                           SUM(CASE WHEN mode_paiement='especes' OR mode_paiement IS NULL THEN montant ELSE 0 END) as especes
                    FROM restauration_consommationboutique
                    WHERE DATE(date_conso) >= %s
                    GROUP BY DATE(date_conso) ORDER BY DATE(date_conso)
                """, [date_from])
                evolution = [{'jour':str(r[0]),'bon':float(r[1] or 0),'especes':float(r[2] or 0),'ca':float((r[1] or 0)+(r[2] or 0))} for r in c.fetchall()]

                # Récapitulatif de caisse par mode de paiement (espèces, bons, et
                # les 4 opérateurs mobile money) — pour la réconciliation de caisse.
                c.execute("""
                    SELECT COALESCE(mode_paiement,'especes'), COUNT(*), COALESCE(SUM(montant),0)
                    FROM restauration_consommationboutique
                    WHERE DATE(date_conso) >= %s
                    GROUP BY mode_paiement
                """, [date_from])
                par_mode_paiement = {r[0]: {'count': r[1], 'total': float(r[2])} for r in c.fetchall()}

            return Response({
                'periode': periode, 'total_ca': float(total_ca), 'nb_transactions': nb_tx,
                'total_qte': int(total_qte), 'top_articles': top_articles,
                'par_categorie': par_cat, 'top_agents': top_agents, 'evolution': evolution,
                'par_mode_paiement': par_mode_paiement,
            })
        except Exception as e:
            return Response({'detail': str(e), 'total_ca':0,'nb_transactions':0,'total_qte':0,
                'top_articles':[],'par_categorie':[],'top_agents':[],'evolution':[],'par_mode_paiement':{}}, status=500)

    @action(detail=False, methods=['get'])
    def stats_jour(self, request):
        from django.db import connection
        from django.utils import timezone as tz
        from rest_framework.response import Response
        if _profil_bar(request.user) not in ("admin", "gerant"):
            return _refus("Réservé au gérant du bar et à l'administrateur.")
        today = tz.now().date()
        # Période optionnelle : sinon, journée du jour uniquement (comportement inchangé)
        date_debut = request.query_params.get('date_debut', today)
        date_fin   = request.query_params.get('date_fin', today)
        try:
            with connection.cursor() as c:
                c.execute("SELECT COUNT(*), COALESCE(SUM(montant),0) FROM restauration_consommationboutique WHERE DATE(date_conso) BETWEEN %s AND %s", [date_debut, date_fin])
                count, total = c.fetchone()
                c.execute("SELECT a.categorie, COUNT(*), COALESCE(SUM(cb.montant),0) FROM restauration_consommationboutique cb JOIN restauration_articleboutique a ON a.id=cb.article_id WHERE DATE(cb.date_conso) BETWEEN %s AND %s GROUP BY a.categorie", [date_debut, date_fin])
                par_cat = [{'categorie':r[0],'count':r[1],'total':float(r[2])} for r in c.fetchall()]
                # Récapitulatif de caisse par mode de paiement — pour la réconciliation
                # de fin de service (espèces, bons, et les 4 opérateurs mobile money).
                c.execute("SELECT COALESCE(mode_paiement,'especes'), COUNT(*), COALESCE(SUM(montant),0) FROM restauration_consommationboutique WHERE DATE(date_conso) BETWEEN %s AND %s GROUP BY mode_paiement", [date_debut, date_fin])
                par_mode = {r[0]: {'count':r[1],'total':float(r[2])} for r in c.fetchall()}
            return Response({'count':count,'total':float(total),'par_categorie':par_cat,'par_mode_paiement':par_mode,'date':str(today)})
        except Exception as e:
            return Response({'count':0,'total':0,'par_categorie':[],'par_mode_paiement':{},'date':str(today),'error':str(e)})




class BonCaisseSerializer(drf_serializers.ModelSerializer):
    def validate(self, data):
        for champ in ("credit_initial", "credit_restant"):
            v = data.get(champ)
            if v is not None and v < 0:
                raise drf_serializers.ValidationError({champ: "Le montant ne peut pas être négatif."})
        return data

    personnel_nom  = drf_serializers.SerializerMethodField()
    personnel_info = drf_serializers.SerializerMethodField()
    credit_utilise = drf_serializers.ReadOnlyField()
    pourcentage    = drf_serializers.ReadOnlyField(source='pourcentage_utilise')

    def get_personnel_nom(self, obj):
        return f"{obj.personnel.nom} {obj.personnel.prenom}"

    def get_personnel_info(self, obj):
        return {
            'id':      obj.personnel.id,
            'nom':     obj.personnel.nom,
            'prenom':  obj.personnel.prenom,
            'societe': obj.personnel.societe,
            'numero':  obj.personnel.numero,
        }

    class Meta:
        model  = BonCaisse
        fields = ['id','personnel','personnel_nom','personnel_info',
                  'annee','credit_initial','credit_restant','credit_utilise',
                  'pourcentage','cree_le','mis_a_jour']
        read_only_fields = ['credit_restant','cree_le','mis_a_jour']


from rest_framework.decorators import api_view as drf_api_view, permission_classes as drf_pc
from rest_framework.permissions import AllowAny as AllowAnyPerm

class BonCaisseViewSet(viewsets.ModelViewSet):
    serializer_class   = BonCaisseSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        from django.utils import timezone
        annee = self.request.query_params.get('annee', timezone.now().year)
        qs = BonCaisse.objects.filter(annee=annee).select_related('personnel')
        # Client : uniquement SON bon (avant : le solde de tout le monde)
        if _profil_bar(self.request.user) == "client":
            qs = qs.filter(personnel__user=self.request.user)
        # Filtrer par personnel si demandé
        personnel_id = self.request.query_params.get('personnel')
        if personnel_id:
            qs = qs.filter(personnel_id=personnel_id)
        return qs

    def create(self, request, *args, **kwargs):
        if _profil_bar(request.user) != "admin": return _refus("Réservé à l'administrateur.")
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        if _profil_bar(request.user) != "admin": return _refus("Réservé à l'administrateur.")
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if _profil_bar(request.user) != "admin": return _refus("Réservé à l'administrateur.")
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if _profil_bar(request.user) != "admin": return _refus("Réservé à l'administrateur.")
        return super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=['post'], url_path='crediter')
    def crediter(self, request):
        """Créditer/créer le bon d'un personnel pour l'année courante"""
        u = request.user
        if _profil_bar(u) != "admin":
            return Response({'error':"Admin requis pour créditer un bon de caisse"}, status=403)
        from django.utils import timezone
        personnel_id = request.data.get('personnel_id')
        montant      = int(request.data.get('montant', 100000))
        annee        = int(request.data.get('annee', timezone.now().year))

        if not personnel_id:
            return Response({'error': 'personnel_id requis'}, status=400)
        if montant <= 0 or montant > 500000:
            return Response({'error': 'Montant invalide (1 – 500 000 FCFA)'}, status=400)

        from residences.models import Personnel
        try:
            p = Personnel.objects.get(id=personnel_id)
        except Personnel.DoesNotExist:
            return Response({'error': 'Personnel introuvable'}, status=404)

        bon, created = BonCaisse.objects.get_or_create(
            personnel=p, annee=annee,
            defaults={'credit_initial': montant, 'credit_restant': montant}
        )
        if not created:
            # Mise à jour du crédit initial uniquement
            bon.credit_initial = montant
            bon.credit_restant = min(bon.credit_restant, montant)
            bon.save(update_fields=['credit_initial','credit_restant','mis_a_jour'])

        return Response({
            'ok': True,
            'message': f"Bon {'créé' if created else 'mis à jour'} — {montant:,} FCFA pour {p.nom} {p.prenom}",
            'bon': BonCaisseSerializer(bon).data
        })

    @action(detail=False, methods=['post'], url_path='crediter_tous')
    def crediter_tous(self, request):
        """Créditer TOUS les personnels actifs — début d'année"""
        u = request.user
        if _profil_bar(u) != "admin":
            return Response({'error':"Admin requis pour créditer en masse"}, status=403)
        from django.utils import timezone
        from residences.models import Personnel
        montant = int(request.data.get('montant', 100000))
        annee   = int(request.data.get('annee', timezone.now().year))

        actifs  = Personnel.objects.filter(actif=True)
        created_count = 0
        updated_count = 0
        for p in actifs:
            bon, created = BonCaisse.objects.get_or_create(
                personnel=p, annee=annee,
                defaults={'credit_initial': montant, 'credit_restant': montant}
            )
            if not created:
                bon.credit_initial = montant
                bon.credit_restant = montant  # reset complet
                bon.save(update_fields=['credit_initial','credit_restant','mis_a_jour'])
                updated_count += 1
            else:
                created_count += 1

        return Response({
            'ok':     True,
            'message': f"{created_count} bons créés, {updated_count} réinitialisés — {montant:,} FCFA",
            'annee':  annee, 'total': actifs.count()
        })

    @action(detail=True, methods=['post'], url_path='rembourser')
    def rembourser(self, request, pk=None):
        """
        Restitue le solde restant (ou un montant partiel) d'un bon à l'agent,
        via mobile money — typiquement en fin d'année ou à son départ définitif.
        """
        u = request.user
        if _profil_bar(u) != "admin":
            return Response({'error':"Admin requis pour effectuer une restitution financière"}, status=403)
        from .models import RemboursementBon
        bon = self.get_object()

        try:
            montant = int(request.data.get('montant', bon.credit_restant))
        except (TypeError, ValueError):
            return Response({'error': 'Montant invalide'}, status=400)

        mode = request.data.get('mode_paiement')
        if mode not in dict(RemboursementBon.MODE_PAIEMENT):
            return Response({'error': "mode_paiement requis (om, wave, mtn, moov)"}, status=400)
        if montant <= 0:
            return Response({'error': 'Le montant doit être positif'}, status=400)
        if montant > bon.credit_restant:
            return Response({'error': f'Montant supérieur au solde restant ({int(bon.credit_restant):,} FCFA)'}, status=400)

        remb = RemboursementBon.objects.create(
            bon=bon, montant=montant, mode_paiement=mode,
            numero_telephone=request.data.get('numero_telephone', '') or bon.personnel.numero_whatsapp or bon.personnel.telephone,
            effectue_par=request.user, notes=request.data.get('notes', ''),
        )
        bon.credit_restant = bon.credit_restant - montant
        bon.save(update_fields=['credit_restant', 'mis_a_jour'])

        return Response({
            'ok': True,
            'message': f"{montant:,} FCFA restitué(s) à {bon.personnel.nom} {bon.personnel.prenom} via {remb.get_mode_paiement_display()}",
            'bon': BonCaisseSerializer(bon).data,
        })

    @action(detail=True, methods=['get'], url_path='remboursements')
    def remboursements(self, request, pk=None):
        """Historique des restitutions effectuées sur ce bon."""
        from .models import RemboursementBon
        bon = self.get_object()
        rembs = bon.remboursements.all()
        return Response([{
            'id': r.id, 'montant': int(r.montant), 'mode_paiement': r.mode_paiement,
            'mode_paiement_label': r.get_mode_paiement_display(),
            'numero_telephone': r.numero_telephone,
            'effectue_par_nom': r.effectue_par.get_full_name() or r.effectue_par.username if r.effectue_par else '—',
            'date_creation': r.date_creation, 'notes': r.notes,
        } for r in rembs])

    @action(detail=False, methods=['get'], url_path='remboursements_stats')
    def remboursements_stats(self, request):
        """Récupéré du code mort (classe BonCaisseViewSet dupliquée, jamais
        exécutée) avant suppression — stats globales utiles à conserver."""
        from django.utils import timezone
        from django.db.models import Sum
        annee = int(request.query_params.get('annee', timezone.now().year))
        bons  = BonCaisse.objects.filter(annee=annee)
        total_credits  = bons.aggregate(s=Sum('credit_initial'))['s'] or 0
        total_restants = bons.aggregate(s=Sum('credit_restant'))['s'] or 0
        total_utilise  = total_credits - total_restants
        return Response({
            'annee':         annee,
            'nb_bons':       bons.count(),
            'total_credits': int(total_credits),
            'total_utilise': int(total_utilise),
            'total_restant': int(total_restants),
            'taux_utilisation': round(total_utilise/total_credits*100,1) if total_credits else 0,
        })

    @action(detail=False, methods=['get'], url_path='solde_personnel')
    def solde_personnel(self, request):
        """Obtenir le solde du bon d'un personnel pour l'année courante"""
        from django.utils import timezone
        personnel_id = request.query_params.get('personnel_id')
        annee        = int(request.query_params.get('annee', timezone.now().year))

        if not personnel_id:
            return Response({'error': 'personnel_id requis'}, status=400)
        if _profil_bar(request.user) == "client":
            from residences.models import Personnel as _P
            if not _P.objects.filter(id=personnel_id, user=request.user).exists():
                return _refus("Vous ne pouvez consulter que votre propre bon de caisse.")

        bon, _ = BonCaisse.get_or_create_for_year(
            personnel_id=personnel_id,
            annee=annee
        ) if False else (None, False)

        try:
            from residences.models import Personnel
            p   = Personnel.objects.get(id=personnel_id)
            bon, created = BonCaisse.objects.get_or_create(
                personnel=p, annee=annee,
                defaults={'credit_initial': 100000, 'credit_restant': 100000}
            )
            return Response(BonCaisseSerializer(bon).data)
        except Exception as e:
            return Response({'error': str(e)}, status=400)


class MenuJourSerializer(drf_serializers.ModelSerializer):
    type_label  = drf_serializers.CharField(source='get_type_plat_display', read_only=True)
    repas_label = drf_serializers.CharField(source='get_repas_display', read_only=True)
    class Meta:
        model  = MenuJour
        fields = '__all__'

class MenuJourViewSet(viewsets.ModelViewSet):
    queryset           = MenuJour.objects.all()
    serializer_class   = MenuJourSerializer
    permission_classes = [IsAuthenticated]

    def get_permissions(self):
        # Lecture pour tous ; plats créés / modifiés / supprimés par admin ou restauration seulement
        # (seule l'action « bulk » le vérifiait : un résident pouvait supprimer le menu).
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsAuthenticated(), _IsRestoOuAdmin()]
    filter_backends    = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields   = ['date_service', 'repas', 'disponible']
    ordering           = ['date_service', 'repas']

    @action(detail=False, methods=['get'])
    def today(self, request):
        from django.utils import timezone
        menus = self.get_queryset().filter(
            date_service=timezone.now().date(), disponible=True
        )
        return Response(self.get_serializer(menus, many=True).data)

    @action(detail=False, methods=['post'])
    def bulk(self, request):
        """Actions en masse sur des plats : {ids:[..], action:'supprimer'|'modifier',
        type_plat?, repas?, disponible?}. Admin ou restauration."""
        u = request.user
        role = getattr(getattr(u, "profile", None), "role", "")
        if not (u.is_staff or u.is_superuser or role in ("admin", "restauration")):
            return Response({"error": "Admin ou restauration requis."}, status=403)
        ids = request.data.get('ids') or []
        if not ids:
            return Response({"error": "Aucun plat sélectionné."}, status=400)
        qs = MenuJour.objects.filter(id__in=ids)
        act = request.data.get('action')
        if act == 'supprimer':
            n = qs.count()
            qs.delete()
            return Response({"modifies": n})
        if act == 'modifier':
            changes = {}
            if request.data.get('type_plat') in dict(MenuJour.TYPES):
                changes['type_plat'] = request.data['type_plat']
            if request.data.get('repas') in ('matin', 'midi', 'soir'):
                changes['repas'] = request.data['repas']
            if isinstance(request.data.get('disponible'), bool):
                changes['disponible'] = request.data['disponible']
            if request.data.get('date_service'):
                try:
                    changes['date_service'] = __import__('datetime').date.fromisoformat(str(request.data['date_service'])[:10])
                except ValueError:
                    return Response({"error": "Date invalide."}, status=400)
            if not changes:
                return Response({"error": "Rien à modifier."}, status=400)
            n = qs.update(**changes)
            return Response({"modifies": n})
        return Response({"error": "Action inconnue."}, status=400)

    @action(detail=False, methods=['post'])
    def importer_semaine(self, request):
        """
        Importe le menu de la semaine depuis le fichier .docx fourni chaque
        semaine par le prestataire (demande explicite : "c'est ce fichier
        que j'importerais chaque semaine pour écrire les plats"). Voir
        restauration/menu_import.py pour le détail de ce qui est/n'est pas
        extrait et pourquoi.

        Ré-import idempotent : pour éviter les doublons quand le même
        fichier (ou une semaine déjà importée) est réimporté, TOUT menu
        existant sur les dates couvertes par le fichier est remplacé, pas
        cumulé.
        """
        u = request.user
        role = getattr(getattr(u, "profile", None), "role", "")
        # Meme population que le bouton affiche dans l'ecran Restauration (isResto)
        # et que bulk() : admin, Camp Boss, equipe Restauration.
        if not (u.is_staff or u.is_superuser or role in ("admin", "restauration", "camp_boss")):
            return Response({"error": "Réservé à l'administrateur, au Camp Boss ou à l'équipe Restauration."}, status=403)

        fichier = request.FILES.get('fichier')
        if not fichier:
            return Response({"error": "Fichier .docx requis (champ 'fichier')."}, status=400)

        from .menu_import import extraire_menu_semaine, MenuImportError, libelle_semaine
        date_debut = None
        if request.data.get('date_debut'):
            try:
                date_debut = __import__('datetime').date.fromisoformat(str(request.data['date_debut'])[:10])
            except ValueError:
                return Response({"error": "date_debut invalide (AAAA-MM-JJ)."}, status=400)
        try:
            entries, dates, avertissement = extraire_menu_semaine(fichier, date_debut)
        except MenuImportError as e:
            return Response({"error": str(e)}, status=400)
        except Exception as e:
            return Response({"error": f"Erreur d'import inattendue : {e}"}, status=400)

        existants = MenuJour.objects.filter(date_service__in=dates).count()
        infos = {
            "crees": len(entries), "remplaces": existants,
            "periode": f"{min(dates)} → {max(dates)}", "libelle": libelle_semaine(dates),
            "avertissement": avertissement,
        }
        if str(request.data.get('apercu', '')).lower() in ('1', 'true'):
            return Response({**infos, "apercu": True})   # rien n'est écrit

        # Atomique : un echec de creation ne doit pas laisser la semaine videe
        with transaction.atomic():
            MenuJour.objects.filter(date_service__in=dates).delete()
            MenuJour.objects.bulk_create([MenuJour(**e) for e in entries])
        return Response(infos)
