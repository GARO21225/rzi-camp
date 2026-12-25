from rest_framework import viewsets, filters, status
from rzi_camp.allegement import non_lus, sans_photos
from django.db.models import Prefetch
from rest_framework.decorators import action
from rest_framework.response import Response
from django.utils import timezone
from django.contrib.auth.models import User
from .models import Incident, CommentaireIncident, SLA_HEURES, get_sla_heures
from .serializers import IncidentSerializer, CommentaireSerializer
from django.db.models import Q, Count
import logging
from accounts.perimetres import lieu_guesthouse
logger = logging.getLogger(__name__)


def _notifier(incident, message, type_notif='info'):
    """Créer une notification simple pour les admins et le technicien"""
    try:
        from evenements.models import SimpleNotification
        from accounts.models import Profile
        dest = set()
        # Admins : rôle admin OU compte staff/superuser (certains admins n'ont pas de Profile « admin »)
        dest |= set(User.objects.filter(is_active=True).filter(Q(profile__role='admin') | Q(is_staff=True) | Q(is_superuser=True)))
        # Auteur
        if incident.auteur:
            dest.add(incident.auteur)
        # Technicien assigné
        if incident.assigne_a:
            dest.add(incident.assigne_a)
        for user in dest:
            SimpleNotification.objects.create(
                user=user,
                titre=f"🔧 Incident #{incident.id} — {incident.titre[:40]}",
                message=message,
                type_notif=type_notif,
            )
    except Exception:
        logger.warning("_notifier : échec ignoré (non bloquant)", exc_info=True)


from rest_framework.decorators import api_view, permission_classes as pc
from rest_framework.permissions import AllowAny, IsAuthenticated


def _prevenir_assignation(incident, nouveau, ancien):
    """Notifie le nouveau responsable (tâche reçue) et l'ancien (tâche retirée)."""
    try:
        from evenements.models import SimpleNotification
        if nouveau:
            SimpleNotification.objects.create(user=nouveau, titre=f"🔧 Tâche assignée — incident #{incident.id}",
                message=f"{incident.titre[:60]} · {incident.residence}{(' ' + incident.bloc) if incident.bloc else ''} · priorité {incident.priorite}", type_notif='alerte')
        if ancien and (not nouveau or ancien.id != nouveau.id):
            SimpleNotification.objects.create(user=ancien, titre=f"🔧 Tâche retirée — incident #{incident.id}",
                message=f"{incident.titre[:60]} ne vous est plus assigné.", type_notif='info')
    except Exception:
        logger.warning("_prevenir_assignation : échec ignoré (non bloquant)", exc_info=True)


def _prevenir_declarant(pk, acteur, titre, message):
    """Le déclarant de l'incident est prévenu de l'avancement (intervention démarrée, résolu, clôturé)."""
    try:
        from evenements.models import SimpleNotification
        inc = Incident.objects.filter(pk=pk).first()
        if inc and inc.auteur_id and inc.auteur_id != getattr(acteur, "id", None):
            SimpleNotification.objects.create(user_id=inc.auteur_id, type_notif='info',
                                              titre=f"🔧 {titre} — incident #{inc.id}"[:200],
                                              message=f"{inc.titre[:80]} · {message}"[:500])
    except Exception:
        logger.warning("_prevenir_declarant : échec ignoré (non bloquant)", exc_info=True)


def _est_admin(u):
    return bool(u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", None) == "admin")


def _filtrer_perimetre(qs, user):
    """Même périmètre que IncidentViewSet.get_queryset (accounts/perimetres.py)."""
    from accounts.perimetres import perimetre_maintenance, ses_incidents_aussi
    p = perimetre_maintenance(user)
    if p == "guesthouse" and not ses_incidents_aussi(user):
        return qs.filter(guesthouse=True)
    if p == "tout":
        return qs
    if p == "camp":
        return qs.filter(guesthouse=False)
    if p == "guesthouse":
        return qs.filter(Q(guesthouse=True) | Q(auteur=user) | Q(assigne_a=user))
    return qs.filter(Q(auteur=user) | Q(assigne_a=user))


def _portee_sql(request, alias="i"):
    """Fragment SQL + paramètres limitant un NON-admin à ses incidents (déclarés par lui ou à lui assignés).
    Les endpoints SQL directs contournaient get_queryset() de IncidentViewSet : tout utilisateur
    connecté voyait donc tous les incidents du camp."""
    from accounts.perimetres import perimetre_maintenance, ses_incidents_aussi
    p = perimetre_maintenance(request.user)
    if p == "tout":
        return "", []
    if p in ("camp", "guesthouse"):
        if p == "camp":   # Admin Camp : tout le camp, sauf la Guest House
            return f" AND {alias}.guesthouse = FALSE", []
        if not ses_incidents_aussi(request.user):
            return f" AND {alias}.guesthouse = TRUE", []
        # Admin Guest House : la Guest House + ce qu'il a déclaré / ce qui lui est assigné
        return f" AND ({alias}.guesthouse = TRUE OR {alias}.auteur_id = %s OR {alias}.assigne_a_id = %s)", [request.user.id, request.user.id]
    return f" AND ({alias}.auteur_id = %s OR {alias}.assigne_a_id = %s)", [request.user.id, request.user.id]

@api_view(['GET'])
@pc([IsAuthenticated])
def detail_incident(request, pk):
    """Detail complet avec commentaires et photos"""
    from django.db import connection
    from rest_framework.response import Response
    try:
        with connection.cursor() as c:
            c.execute(
                "SELECT i.id,i.titre,i.description,i.categorie,i.priorite,i.statut,i.residence,i.bloc,"
                "i.date_creation,i.date_resolution,i.date_cloture,i.sla_echeance,i.sla_depasse,i.commentaire_resolution,i.commentaire_cloture,"
                "COALESCE(i.photo_base64,'') as photo_base64, COALESCE(i.photo_mime,'image/jpeg') as photo_mime,"
                "COALESCE(i.photo_resolution_base64,'') as photo_resolution_base64,"
                "COALESCE(u.first_name||' '||u.last_name,u.username,'—') as auteur_nom,"
                "COALESCE(a.first_name||' '||a.last_name,a.username,NULL) as assigne_nom,"
                "i.auteur_id,i.assigne_a_id "
                "FROM maintenance_incident i "
                "LEFT JOIN auth_user u ON u.id=i.auteur_id "
                "LEFT JOIN auth_user a ON a.id=i.assigne_a_id "
                "WHERE i.id=%s" + _portee_sql(request)[0], [pk] + _portee_sql(request)[1]
            )
            cols = [d[0] for d in c.description]
            row = c.fetchone()
        if not row:
            return Response({'detail': 'Non trouvé'}, status=404)
        inc = dict(zip(cols, row))
        for k in ['date_creation', 'date_resolution', 'date_cloture', 'sla_echeance']:
            if inc.get(k) and hasattr(inc[k], 'isoformat'):
                inc[k] = inc[k].isoformat()
        # Mêmes clés que le serializer ORM (assigne_a / auteur = id) : l'écran
        # compare selected.assigne_a à l'utilisateur pour afficher les boutons
        # du technicien - avec seulement assigne_a_id, ils n'apparaissaient jamais.
        inc['assigne_a'] = inc['assigne_a_id']
        inc['auteur'] = inc['auteur_id']
        inc['statut_label'] = inc['statut']
        inc['priorite_label'] = inc['priorite']
        inc['sla_restant_h'] = 0
        inc['temps_ecoule_h'] = 0

        with connection.cursor() as c:
            c.execute(
                "SELECT ci.id,ci.type_comment,ci.contenu,ci.date_creation,"
                "COALESCE(ci.photo_base64,'') as photo_base64,"
                "COALESCE(u.first_name||' '||u.last_name,u.username,'—') as auteur_nom "
                "FROM maintenance_commentaireincident ci "
                "LEFT JOIN auth_user u ON u.id=ci.auteur_id "
                "WHERE ci.incident_id=%s ORDER BY ci.date_creation ASC", [pk]
            )
            cc = [d[0] for d in c.description]
            comments = []
            for r in c.fetchall():
                d = dict(zip(cc, r))
                if d.get('date_creation') and hasattr(d['date_creation'], 'isoformat'):
                    d['date_creation'] = d['date_creation'].isoformat()
                d['type_label'] = d['type_comment']
                comments.append(d)
        inc['commentaires'] = comments
        return Response(inc)
    except Exception as e:
        return Response({'detail': str(e)}, status=500)


def _sla_depasse_liste(request, limite=5):
    """Dossiers encore OUVERTS dont le délai (SLA) est dépassé, du plus en retard au moins en retard :
    ce que le tableau de bord affiche au lieu d'un simple « 1 SLA dépassé(s) »."""
    from django.utils import timezone
    qs = Incident.objects.filter(sla_depasse=True).exclude(statut__in=['resolu', 'cloture', 'annule'])
    qs = _filtrer_perimetre(qs, request.user)
    now = timezone.now()
    res = []
    for i in qs.select_related('assigne_a').order_by('sla_echeance')[:limite]:
        retard_h = int((now - i.sla_echeance).total_seconds() // 3600) if i.sla_echeance else None
        a = i.assigne_a
        res.append({
            'id': i.id, 'titre': i.titre, 'residence': i.residence, 'priorite': i.priorite,
            'statut': i.get_statut_display(), 'sla_echeance': i.sla_echeance, 'retard_h': retard_h,
            'assigne_a': ((a.get_full_name() or a.username) if a else ''),
        })
    return res


@api_view(['GET'])
@pc([IsAuthenticated])
def stats_incidents(request):
    """Stats incidents via SQL direct"""
    from .rapport import actualiser_sla_si_necessaire
    actualiser_sla_si_necessaire()
    from django.db import connection
    from rest_framework.response import Response
    try:
        with connection.cursor() as c:
            c.execute("""
                SELECT
                    COUNT(*) as total,
                    COUNT(*) FILTER (WHERE statut='declare') as declare,
                    COUNT(*) FILTER (WHERE statut='assigne') as assigne,
                    COUNT(*) FILTER (WHERE statut='en_cours') as en_cours,
                    COUNT(*) FILTER (WHERE statut='resolu') as resolu,
                    COUNT(*) FILTER (WHERE statut='cloture') as cloture,
                    COUNT(*) FILTER (WHERE sla_depasse=TRUE AND statut NOT IN ('resolu','cloture','annule')) as sla_depasse,
                    COUNT(*) FILTER (WHERE priorite='critique' AND statut NOT IN ('cloture','annule')) as critique
                FROM maintenance_incident i
                WHERE 1=1 """ + _portee_sql(request)[0], _portee_sql(request)[1])
            row = c.fetchone()
            cols = [d[0] for d in c.description]
            stats = dict(zip(cols, row))
            stats['ouverts'] = stats['total'] - stats['cloture']
        stats['sla_depasse_liste'] = _sla_depasse_liste(request)
        if request.query_params.get('details'):
            # Rapport global (07/12/2026) : répartitions et délai moyen calculés ICI — le rapport téléchargeait
            # toute la liste des pannes (≈ 0,8 Ko chacune, 600 Ko pour 800 pannes) pour ces seuls chiffres.
            from django.db.models import Count, Q
            from django.utils import timezone as _tz
            qs = _filtrer_perimetre(Incident.objects.all(), request.user)
            for col in ('categorie', 'priorite'):
                stats[f'par_{col}'] = {x[col]: x['n'] for x in qs.values(col).annotate(n=Count('id')).order_by() if x[col]}
            maintenant = _tz.now()
            durees = [((fin or maintenant) - debut).total_seconds() / 86400 for debut, fin in
                      qs.filter(statut__in=('resolu', 'cloture'), date_creation__isnull=False).values_list('date_creation', 'date_resolution')]
            stats['delai_moyen_jours'] = round(sum(durees) / len(durees), 1) if durees else None
        return Response(stats)
    except Exception as e:
        return Response({'total':0,'declare':0,'assigne':0,'en_cours':0,
                         'resolu':0,'cloture':0,'sla_depasse':0,'critique':0,'ouverts':0,'sla_depasse_liste':[]})


@api_view(['GET'])
@pc([IsAuthenticated])
def list_incidents(request):
    """Liste des incidents via SQL direct - bypass ORM/historique"""
    from django.db import connection
    from rest_framework.response import Response

    params = request.query_params
    statut    = params.get('statut', '')
    priorite  = params.get('priorite', '')
    categorie = params.get('categorie', '')
    try:
        limit = min(int(params.get('page_size', 200)), 5000)
    except (TypeError, ValueError):
        limit = 200

    where = ['1=1']
    args  = []
    if statut:    where.append('i.statut = %s');    args.append(statut)
    if priorite:  where.append('i.priorite = %s');  args.append(priorite)
    if categorie: where.append('i.categorie = %s'); args.append(categorie)

    from .rapport import actualiser_sla_si_necessaire
    actualiser_sla_si_necessaire()
    portee_sql, portee_args = _portee_sql(request)
    where_sql = ' AND '.join(where) + portee_sql
    args = args + portee_args

    try:
        with connection.cursor() as c:
            c.execute(f"""
                SELECT i.id, i.titre, i.description, i.categorie, i.priorite,
                       i.statut, i.residence, i.bloc,
                       i.date_creation, i.date_resolution, i.date_cloture,
                       i.sla_echeance, i.sla_depasse,
                       i.commentaire_resolution, i.commentaire_cloture,
                       COALESCE(NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), ''), u.username, '—') as auteur_nom,
                       COALESCE(NULLIF(TRIM(COALESCE(a.first_name,'') || ' ' || COALESCE(a.last_name,'')), ''), a.username, NULL) as assigne_nom,
                       i.auteur_id, i.assigne_a_id
                FROM maintenance_incident i
                LEFT JOIN auth_user u ON u.id = i.auteur_id
                LEFT JOIN auth_user a ON a.id = i.assigne_a_id
                WHERE {where_sql}
                ORDER BY i.date_creation DESC
                LIMIT %s
            """, args + [limit])
            cols = [d[0] for d in c.description]
            rows = c.fetchall()

        incidents = []
        for row in rows:
            d = dict(zip(cols, row))
            # Convertir datetimes en strings
            for k in ['date_creation', 'date_resolution', 'date_cloture', 'sla_echeance']:
                if d.get(k):
                    d[k] = d[k].isoformat() if hasattr(d[k], 'isoformat') else str(d[k])
            d['assigne_a']      = d['assigne_a_id']
            d['auteur']         = d['auteur_id']
            d['commentaires']   = []
            d['statut_label']   = d['statut']
            d['priorite_label'] = d['priorite']
            d['sla_restant_h']  = 0
            d['temps_ecoule_h'] = 0
            d['photo_base64']   = ''
            d['photo_mime']     = 'image/jpeg'
            d['photo_resolution_base64'] = ''
            incidents.append(d)

        return Response({'results': incidents, 'count': len(incidents)})
    except Exception as e:
        return Response({'results': [], 'count': 0, 'error': str(e)})


@api_view(['POST'])
@pc([IsAuthenticated])
def declarer_incident(request):
    """Endpoint simplifié pour déclarer un incident - bypass ORM complet"""
    from django.db import connection
    from django.utils import timezone as tz
    from rest_framework.response import Response
    from rest_framework import status as drf_status

    data = request.data
    titre = data.get('titre', '').strip()
    description = data.get('description', '').strip()

    if not titre or not description:
        return Response({'detail': 'Titre et description requis'}, status=400)

    residence = data.get('residence', '').strip()
    if not residence:
        return Response({'detail': 'Résidence requise'}, status=400)

    now = tz.now()
    sla_map = get_sla_heures()
    priorite = data.get('priorite', 'moyenne')
    categorie = data.get('categorie', 'Autre')
    bloc = data.get('bloc', '')
    sla_echeance = now + tz.timedelta(hours=sla_map.get(priorite, 24))
    auteur_id = request.user.id if request.user and request.user.is_authenticated else None

    photo_b64  = data.get('photo_base64', '')
    photo_mime = data.get('photo_mime', 'image/jpeg') or 'image/jpeg'

    try:
        with connection.cursor() as c:
            c.execute("""
                INSERT INTO maintenance_incident
                    (titre, description, categorie, priorite, statut,
                     residence, bloc, auteur_id,
                     photo_base64, photo_mime, photo_resolution_base64,
                     date_creation, sla_echeance, sla_depasse,
                     sla_notification_envoyee,
                     commentaire_resolution, commentaire_cloture, guesthouse)
                VALUES (%s,%s,%s,%s,'declare',%s,%s,%s,
                        %s,%s,'',
                        %s,%s,FALSE,FALSE,'','',%s)
                RETURNING id
            """, [titre, description, categorie, priorite,
                    residence, bloc, auteur_id,
                    photo_b64, photo_mime,
                    now, sla_echeance, lieu_guesthouse(residence, request.user)])
            incident_id = c.fetchone()[0]

            # Commentaire initial
            try:
                c.execute("""
                    INSERT INTO maintenance_commentaireincident
                        (incident_id, auteur_id, type_comment, contenu, date_creation, photo_base64)
                    VALUES (%s, %s, 'info', %s, %s, '')
                """, [incident_id, auteur_id,
                        f'Incident déclaré — priorité {priorite}', now])
            except Exception:
                logger.warning("declarer_incident : échec ignoré (non bloquant)", exc_info=True)

        # Notification des admins (cloche + son) : cet endpoint SQL n'en envoyait JAMAIS.
        try:
            inc = Incident.objects.filter(pk=incident_id).first()
            if inc:
                _notifier(inc, f"Nouvel incident ({priorite}) — {residence} : {titre[:60]}", 'alerte')
        except Exception:
            logger.warning("declarer_incident : échec ignoré (non bloquant)", exc_info=True)

        return Response({
            'id': incident_id,
            'titre': titre,
            'statut': 'declare',
            'priorite': priorite,
            'message': 'Incident déclaré avec succès'
        }, status=drf_status.HTTP_201_CREATED)

    except Exception as e:
        return Response({'detail': f'Erreur: {str(e)}'}, status=500)


class IncidentViewSet(viewsets.ModelViewSet):
    queryset = Incident.objects.select_related('auteur', 'assigne_a').prefetch_related('commentaires__auteur').all()
    serializer_class = IncidentSerializer
    filter_backends  = [filters.SearchFilter, filters.OrderingFilter]
    search_fields    = ['titre', 'description', 'residence', 'bloc', 'categorie']

    def _refuse_si_pas_titulaire(self, request, pk):
        """Verifie que l'utilisateur est admin OU le technicien assigne a
        CET incident precis - reutilise par toutes les actions de workflow
        (commencer/resoudre/cloturer/escalader/annuler) qui modifient un
        incident specifique. Retourne None si autorise, sinon une Response
        403 prete a renvoyer telle quelle."""
        u = request.user
        from accounts.perimetres import administre_incident
        if administre_incident(u, Incident.objects.filter(pk=pk).values_list("guesthouse", flat=True).first()):
            return None
        from django.db import connection
        with connection.cursor() as c:
            c.execute('SELECT assigne_a_id FROM maintenance_incident WHERE id=%s', [pk])
            row = c.fetchone()
        if not row or row[0] != u.id:
            return Response({'error': "Vous ne pouvez agir que sur les incidents qui vous sont assignés."}, status=403)
        return None
    ordering_fields  = ['date_creation', 'priorite', 'statut']
    ordering         = ['-date_creation']

    def get_permissions(self):
        from rest_framework.permissions import IsAuthenticated
        return [IsAuthenticated()]

    def get_queryset(self):
        qs  = sans_photos(super().get_queryset(), self, "photo_base64", "photo_resolution_base64")
        req = self.request
        if self.action == "list":      # photos des commentaires : pas lues non plus
            qs = qs.prefetch_related(None).prefetch_related(Prefetch(
                "commentaires", non_lus(CommentaireIncident.objects.select_related("auteur"), "photo_base64")))

        # Filtres query params
        statut   = req.query_params.get('statut')
        priorite = req.query_params.get('priorite')
        categorie= req.query_params.get('categorie')
        sla_only = req.query_params.get('sla_depasse')
        assigne  = req.query_params.get('assigne')

        if statut:    qs = qs.filter(statut=statut)
        if req.query_params.get('ouverts'): qs = qs.exclude(statut__in=('cloture', 'annule'))   # rapport global
        if priorite:  qs = qs.filter(priorite=priorite)
        if categorie: qs = qs.filter(categorie=categorie)
        if sla_only:  qs = qs.filter(sla_depasse=True)
        if assigne:   qs = qs.filter(assigne_a_id=assigne)

        # Un non-admin ne voit QUE ses propres incidents (assignes a lui, ou
        # qu'il a lui-meme declares) - jamais tout le camp. Avant ce
        # correctif, tout incident au statut "declare" (pas encore attribue)
        # etait aussi visible par n'importe quel non-admin, meme sans lien
        # avec lui - "il ne voit plus qu'il ne doit voir" (demande
        # explicite). S'applique a TOUT role non-admin (technicien, hse,
        # etc.), pas seulement 'technicien'.
        # Périmètres (16/12/2026) : Admin Camp sans la Guest House, Admin Guest House seulement la Guest House.
        from accounts.perimetres import perimetre_maintenance, ses_incidents_aussi
        p = perimetre_maintenance(req.user, fiche=self.action != "list")
        if p == "camp":
            qs = qs.filter(guesthouse=False)
        elif p == "guesthouse":
            a_lui = Q(assigne_a=req.user) | Q(auteur=req.user) if ses_incidents_aussi(req.user) else Q()
            qs = qs.filter(Q(guesthouse=True) | a_lui)
        elif p is None:
            qs = qs.filter(Q(assigne_a=req.user) | Q(auteur=req.user))

        return qs

    def destroy(self, request, *args, **kwargs):
        """Suppression complète via SQL - tous les DELETE en séquence"""
        u = request.user
        from accounts.perimetres import administre_incident
        is_admin = administre_incident(u, Incident.objects.filter(pk=kwargs.get("pk")).values_list("guesthouse", flat=True).first())
        if not is_admin:
            return Response({"error":"Admin requis"}, status=403)
        from django.db import connection
        from rest_framework import status as drf_status
        pk = kwargs.get('pk')
        errors = []
        try:
            with connection.cursor() as c:
                # 1. Table historique simple_history (peut ne pas exister)
                for hist_table in ['maintenance_historicalincident']:
                    try:
                        c.execute(f'DELETE FROM {hist_table} WHERE id=%s', [pk])
                    except Exception as e:
                        errors.append(f'hist: {e}')

                # 2. Commentaires (FK CASCADE mais on force)
                try:
                    c.execute('DELETE FROM maintenance_commentaireincident WHERE incident_id=%s', [pk])
                except Exception as e:
                    errors.append(f'comments: {e}')

                # 3. L'incident lui-même
                c.execute('DELETE FROM maintenance_incident WHERE id=%s', [pk])
                deleted = c.rowcount

            if deleted == 0:
                return Response({'detail': f'Non trouvé (errors: {errors})'}, status=404)
            return Response(status=drf_status.HTTP_204_NO_CONTENT)
        except Exception as e:
            return Response({'detail': f'{str(e)} | sub-errors: {errors}'}, status=500)

    def update(self, request, *args, **kwargs):
        # BUG REEL CORRIGE ICI : seul partial_update() (PATCH) controlait
        # que le non-admin ne modifie QUE son incident assigne - update()
        # (PUT) heritait du defaut ModelViewSet (IsAuthenticated tout
        # court) et laissait donc n'importe quel utilisateur connecte
        # modifier N'IMPORTE QUEL incident via une requete PUT. On route
        # PUT vers la meme logique que PATCH (implementation deja
        # entierement custom, pas d'appel a super().partial_update() donc
        # pas de risque de boucle).
        kwargs['partial'] = True
        return self.partial_update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        """Mise à jour SQL directe"""
        from django.db import connection
        from rest_framework.response import Response
        pk = kwargs.get('pk')
        u = request.user
        from accounts.perimetres import administre_incident
        is_admin = administre_incident(u, Incident.objects.filter(pk=kwargs.get("pk")).values_list("guesthouse", flat=True).first())
        if not is_admin:
            # Un non-admin ne peut modifier que l'incident qui lui est
            # assigne (workflow normal d'un technicien) - pas n'importe
            # quel incident du camp.
            with connection.cursor() as c:
                c.execute('SELECT assigne_a_id FROM maintenance_incident WHERE id=%s', [pk])
                row = c.fetchone()
            if not row or row[0] != u.id:
                return Response({'detail': "Vous ne pouvez modifier que les incidents qui vous sont assignés."}, status=403)
        data = request.data
        fields = []
        values = []
        allowed = ['titre','description','categorie','priorite','residence','bloc','statut']
        for f in allowed:
            if f in data:
                fields.append(f'{f}=%s')
                values.append(data[f])
        if not fields:
            return Response({'detail': 'Aucun champ à modifier'}, status=400)
        avant = Incident.objects.filter(pk=pk).values_list('residence', flat=True).first()
        if 'residence' in data and data['residence'] != avant:      # autre lieu : camp ou Guest House, à revoir
            fields.append('guesthouse=%s')
            values.append(lieu_guesthouse(data['residence'], u))
        values.append(pk)
        try:
            with connection.cursor() as c:
                c.execute(f'UPDATE maintenance_incident SET {", ".join(fields)} WHERE id=%s', values)
            return Response({'id': pk, 'message': 'Mis à jour'})
        except Exception as e:
            return Response({'detail': str(e)}, status=500)

    def perform_create(self, serializer):
        from django.db import connection
        from django.utils import timezone as tz
        from maintenance.models import Incident, CommentaireIncident

        auteur = self.request.user if self.request.user and self.request.user.is_authenticated else None
        auteur_id = auteur.id if auteur else None
        data = serializer.validated_data

        # Toujours utiliser INSERT SQL direct pour éviter les erreurs ORM/historique
        now = tz.now()
        sla_map = get_sla_heures()
        priorite = data.get('priorite', 'moyenne')
        sla_h = sla_map.get(priorite, 24)
        sla_echeance = now + tz.timedelta(hours=sla_h)

        incident = None
        try:
            with connection.cursor() as c:
                c.execute("""
                    INSERT INTO maintenance_incident
                        (titre, description, categorie, priorite, statut,
                         residence, bloc, auteur_id,
                         photo_base64, photo_mime, photo_resolution_base64,
                         latitude, longitude,
                         date_creation, sla_echeance, sla_depasse,
                         sla_notification_envoyee,
                         commentaire_resolution, commentaire_cloture, guesthouse)
                    VALUES (%s,%s,%s,%s,'declare',%s,%s,%s,'','image/jpeg','',
                            NULL,NULL,%s,%s,FALSE,FALSE,'','',%s)
                    RETURNING id
                """, [
                    data.get('titre', ''),
                    data.get('description', ''),
                    data.get('categorie', 'Autre'),
                    priorite,
                    data.get('residence', ''),
                    data.get('bloc', ''),
                    auteur_id,
                    now,
                    sla_echeance,
                    lieu_guesthouse(data.get('residence', ''), auteur),
                ])
                incident_id = c.fetchone()[0]
            incident = Incident.objects.get(id=incident_id)
        except Exception as e:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({'detail': f'Erreur création incident: {str(e)}'})
        # Sans ça, la réponse sérialisait le dict validé → AttributeError → 500 alors que l'incident
        # était bien créé (le client réessayait → doublons). 03/12/2026.
        serializer.instance = incident

        # Commentaire initial (optionnel)
        try:
            CommentaireIncident.objects.create(
                incident=incident, auteur=auteur,
                type_comment='info',
                contenu=f"Incident déclaré — priorité {incident.priorite}"
            )
        except Exception:
            logger.warning("perform_create : échec ignoré (non bloquant)", exc_info=True)

        # Notification (optionnel)
        try:
            _notifier(incident, f"Incident déclaré: {incident.titre}", 'info')
        except Exception:
            logger.warning("perform_create : échec ignoré (non bloquant)", exc_info=True)


    @action(detail=True, methods=['post'])
    def assigner(self, request, pk=None):
        """Assigner / RÉASSIGNER à un technicien (ou admin). Le nouveau responsable ET l'ancien sont prévenus."""
        from django.db import connection
        u = request.user
        from accounts.perimetres import administre_incident
        is_admin = administre_incident(u, Incident.objects.filter(pk=pk).values_list("guesthouse", flat=True).first())
        from accounts.perimetres import perimetre_maintenance
        if not is_admin and perimetre_maintenance(u) in ("camp", "guesthouse"):
            # Un admin de périmètre n'agit pas hors de son périmètre (16/12/2026)
            return Response({'error': "Cet incident n'est pas dans votre périmètre."}, status=403)
        tech_id = request.data.get('technicien_id')
        if not tech_id:
            return Response({'error': 'technicien_id requis'}, status=400)
        cible = User.objects.filter(pk=tech_id, is_active=True).first()
        if not cible:
            return Response({'error': 'Technicien introuvable'}, status=400)
        inc = Incident.objects.filter(pk=pk).first()
        if not inc:
            return Response({'error': 'Incident introuvable'}, status=404)
        if inc.statut in ('cloture', 'annule'):
            return Response({'error': 'Cet incident est clôturé/annulé.'}, status=400)
        if not is_admin and inc.assigne_a_id not in (None, u.id):
            return Response({'error': "Cet incident est déjà pris en charge par quelqu'un d'autre — seul un admin peut le réassigner."}, status=403)
        ancien = inc.assigne_a
        nom = cible.get_full_name() or cible.username
        txt = f'Réassigné à {nom}' if ancien and ancien.id != cible.id else f'Assigné à {nom}'
        try:
            Incident.objects.filter(pk=pk).update(statut='assigne', assigne_a=cible, date_assignation=timezone.now(), date_debut=None)
            CommentaireIncident.objects.create(incident_id=pk, auteur=u if u.is_authenticated else None, type_comment='assignation', contenu=txt)
        except Exception as e:
            return Response({'error': str(e)}, status=500)
        _prevenir_assignation(inc, cible, ancien)
        return Response({'id': pk, 'statut': 'assigne'})

    @action(detail=True, methods=['post'])
    def retirer(self, request, pk=None):
        """Retire l'assignation (admin) : l'incident redevient « déclaré » et le technicien est prévenu."""
        from django.db import connection
        u = request.user
        from accounts.perimetres import administre_incident
        inc = Incident.objects.filter(pk=pk).first()
        if not administre_incident(u, inc.guesthouse if inc else None):
            return Response({'error': 'Admin requis'}, status=403)
        if not inc:
            return Response({'error': 'Incident introuvable'}, status=404)
        if not inc.assigne_a_id:
            return Response({'error': "Cet incident n'est assigné à personne."}, status=400)
        if inc.statut in ('resolu', 'cloture', 'annule'):
            return Response({'error': 'Cet incident est déjà traité.'}, status=400)
        ancien = inc.assigne_a
        Incident.objects.filter(pk=pk).update(statut='declare', assigne_a=None, date_assignation=None, date_debut=None)
        CommentaireIncident.objects.create(incident_id=pk, auteur=u, type_comment='assignation',
                                           contenu=f"Assignation retirée à {ancien.get_full_name() or ancien.username}")
        _prevenir_assignation(inc, None, ancien)
        return Response({'id': pk, 'statut': 'declare'})

    @action(detail=True, methods=['post'])
    def commencer(self, request, pk=None):
        err = self._refuse_si_pas_titulaire(request, pk)
        if err: return err
        # ORM .update() (pas de save() ni de signaux, comme l'ancien SQL brut)
        # au lieu de NOW() : portable et testable.
        commentaire = request.data.get('commentaire') or 'Intervention démarrée'
        if not Incident.objects.filter(pk=pk).update(**dict(statut='en_cours', date_debut=timezone.now())):
            return Response({'error': 'Incident introuvable'}, status=404)
        CommentaireIncident.objects.create(incident_id=pk, auteur=request.user, type_comment='debut', contenu=commentaire)
        _prevenir_declarant(pk, request.user, "Intervention démarrée",
                            f"{request.user.get_full_name() or request.user.username} est sur place.")
        return Response({'id': pk, 'statut': 'en_cours'})
    @action(detail=True, methods=['post'])
    def resoudre(self, request, pk=None):
        err = self._refuse_si_pas_titulaire(request, pk)
        if err: return err
        # ORM .update() (pas de save() ni de signaux, comme l'ancien SQL brut)
        # au lieu de NOW() : portable et testable.
        commentaire = request.data.get('commentaire') or 'Incident résolu'
        if not Incident.objects.filter(pk=pk).update(**dict(statut='resolu', date_resolution=timezone.now(), commentaire_resolution=commentaire)):
            return Response({'error': 'Incident introuvable'}, status=404)
        CommentaireIncident.objects.create(incident_id=pk, auteur=request.user, type_comment='resolution', contenu=commentaire)
        _prevenir_declarant(pk, request.user, "Incident résolu", commentaire[:200])
        return Response({'id': pk, 'statut': 'resolu'})
    @action(detail=True, methods=['post'])
    def cloturer(self, request, pk=None):
        err = self._refuse_si_pas_titulaire(request, pk)
        if err: return err
        # ORM .update() (pas de save() ni de signaux, comme l'ancien SQL brut)
        # au lieu de NOW() : portable et testable.
        commentaire = request.data.get('commentaire') or 'Incident clôturé'
        if not Incident.objects.filter(pk=pk).update(**dict(statut='cloture', date_cloture=timezone.now(), commentaire_cloture=commentaire)):
            return Response({'error': 'Incident introuvable'}, status=404)
        CommentaireIncident.objects.create(incident_id=pk, auteur=request.user, type_comment='cloture', contenu=commentaire)
        _prevenir_declarant(pk, request.user, "Incident clôturé", commentaire[:200])
        return Response({'id': pk, 'statut': 'cloture'})
    @action(detail=True, methods=['post'])
    def escalader(self, request, pk=None):
        """Escalader la priorité"""
        err = self._refuse_si_pas_titulaire(request, pk)
        if err: return err
        incident = self.get_object()
        ancien   = incident.priorite
        mapping  = {'basse':'moyenne', 'moyenne':'haute', 'haute':'critique', 'critique':'critique'}
        nouvelle = mapping.get(ancien, 'haute')

        if nouvelle == ancien:
            return Response({'error': 'Déjà au niveau critique'}, status=400)

        incident.priorite     = nouvelle
        heures                = get_sla_heures()[nouvelle]
        incident.sla_echeance = timezone.now() + timezone.timedelta(hours=heures)
        incident.save()

        raison = request.data.get('raison', 'Escalade demandée')
        CommentaireIncident.objects.create(
            incident=incident, auteur=request.user,
            type_comment='escalade',
            contenu=f"Escalade {ancien} → {nouvelle}: {raison}"
        )
        _notifier(incident, f"⚠️ Escalade priorité: {ancien} → {nouvelle}", 'escalade')
        return Response(IncidentSerializer(incident).data)

    @action(detail=True, methods=['post'])
    def commenter(self, request, pk=None):
        """Message sur un dossier : déclarant <-> technicien assigné <-> admin.
        get_object() applique le même filtre que la liste (un non-admin ne
        peut commenter QUE ses propres dossiers ou ceux qui lui sont
        assignés - avant, l'INSERT SQL brut acceptait n'importe quel id).
        L'autre partie est notifiée (cloche), sinon le message passait
        inaperçu tant que personne ne rouvrait le dossier."""
        incident = self.get_object()
        contenu = (request.data.get('contenu') or '').strip()
        photo = request.data.get('photo_base64', '') or ''
        if not contenu and not photo:
            return Response({'error': 'Message vide'}, status=400)
        type_c = request.data.get('type_comment', 'info')
        if type_c not in dict(CommentaireIncident.TYPE_CHOICES):
            type_c = 'info'
        c = CommentaireIncident.objects.create(
            incident=incident, auteur=request.user, type_comment=type_c,
            contenu=contenu, photo_base64=photo,
        )
        if type_c == 'info' and contenu:
            self._notifier_message(incident, request.user, contenu)
        return Response({'id': incident.id, 'commentaire_id': c.id, 'message': 'Commentaire ajouté'})

    def _notifier_message(self, incident, auteur, contenu):
        try:
            from evenements.models import SimpleNotification
            from accounts.models import Profile
            nom = auteur.get_full_name() or auteur.username
            destinataires = {u for u in (incident.auteur, incident.assigne_a) if u and u.id != auteur.id}
            if not incident.assigne_a_id:
                # Pas encore de technicien : les responsables (admins) sont prévenus
                destinataires |= set(User.objects.filter(is_staff=True, is_active=True).exclude(id=auteur.id))
                destinataires |= {p.user for p in Profile.objects.filter(role='admin').select_related('user') if p.user_id != auteur.id}
            # create() un par un (pas bulk_create) : sinon aucun push téléphone ni copie WhatsApp
            for u in destinataires:
                SimpleNotification.objects.create(user=u, type_notif='info',
                                                  titre=f"💬 Maintenance — {incident.titre}"[:200],
                                                  message=f"{nom} : {contenu[:300]}")
        except Exception:
            pass  # une notification ratée ne doit jamais bloquer le message

    @action(detail=True, methods=['post'])
    def annuler(self, request, pk=None):
        incident = self.get_object()
        u = request.user
        from accounts.perimetres import administre_incident
        is_admin = administre_incident(u, incident.guesthouse)
        # Cas particulier: contrairement aux autres actions de workflow, on
        # laisse aussi l'auteur (declarant) annuler SON PROPRE signalement
        # tant que personne ne l'a encore pris en charge (ex: doublon,
        # erreur de saisie) - sinon meme corriger une erreur evidente
        # necessiterait de deranger un admin.
        est_auteur_non_assigne = incident.auteur_id == u.id and not incident.assigne_a_id
        if not is_admin and incident.assigne_a_id != u.id and not est_auteur_non_assigne:
            return Response({'error': "Vous ne pouvez agir que sur les incidents qui vous sont assignés."}, status=403)
        raison = request.data.get('raison','').strip()
        if not raison:
            return Response({'error': "La raison de l'annulation est obligatoire."}, status=400)
        incident.statut = 'annule'
        incident.save()
        CommentaireIncident.objects.create(
            incident=incident, auteur=request.user,
            type_comment='info',
            contenu=f"Incident annulé: {raison}"
        )
        return Response({'ok': True})

    # ── Actions de masse (admin) ──────────────────────────────────

    ACTIONS_MASSE = ('supprimer', 'modifier', 'assigner', 'retirer', 'commencer', 'resoudre',
                     'cloturer', 'escalader', 'annuler', 'commenter')

    @action(detail=False, methods=['post'])
    def actions_masse(self, request):
        """Applique UNE action à plusieurs incidents. Admin uniquement.
        Corps : {ids:[..], action:'...', ...paramètres}. Chaque incident est
        traité séparément (ORM, transaction propre) : un échec n'annule pas
        les autres. Réponse : {ok:n, echecs:[{id,titre,raison}]}."""
        from django.db import transaction
        u = request.user
        from accounts.perimetres import perimetre_maintenance
        if perimetre_maintenance(u) is None:
            return Response({'error': 'Admin requis'}, status=403)
        act = request.data.get('action')
        ids = request.data.get('ids') or []
        if act not in self.ACTIONS_MASSE:
            return Response({'error': 'Action inconnue'}, status=400)
        if not isinstance(ids, list) or not ids:
            return Response({'error': 'Aucun incident sélectionné'}, status=400)
        try:
            ids = [int(i) for i in ids][:500]
        except (TypeError, ValueError):
            return Response({'error': 'ids invalides'}, status=400)
        # Seulement les incidents de SON périmètre (Admin Camp sans Guest House, Admin GH = Guest House)
        ids = list(_filtrer_perimetre(Incident.objects.filter(id__in=ids), u).values_list('id', flat=True))
        if not ids:
            return Response({'error': 'Aucun incident de votre périmètre dans la sélection'}, status=403)
        p = request.data

        cible = None
        if act == 'assigner':
            cible = User.objects.filter(pk=p.get('technicien_id') or 0, is_active=True).first()
            if not cible:
                return Response({'error': 'Technicien introuvable'}, status=400)
        champs = {}
        if act == 'modifier':
            if p.get('priorite') in dict(Incident.PRIORITE):
                champs['priorite'] = p['priorite']
            if p.get('categorie') in dict(Incident.CATEGORIE):
                champs['categorie'] = p['categorie']
            for f in ('residence', 'bloc'):
                if isinstance(p.get(f), str) and p[f].strip():
                    champs[f] = p[f].strip()[:200]
            if not champs:
                return Response({'error': 'Rien à modifier'}, status=400)
        raison = (p.get('raison') or '').strip()
        if act == 'annuler' and not raison:
            return Response({'error': "La raison de l'annulation est obligatoire."}, status=400)
        contenu = (p.get('contenu') or p.get('commentaire') or '').strip()
        if act == 'commenter' and not contenu:
            return Response({'error': 'Message vide'}, status=400)

        trouves = {i.id: i for i in Incident.objects.filter(pk__in=ids)}
        ok, echecs = 0, []

        def refus(inc, raison_):
            echecs.append({'id': inc.id, 'titre': inc.titre, 'raison': raison_})

        for pk in ids:
            inc = trouves.get(pk)
            if not inc:
                echecs.append({'id': pk, 'titre': '', 'raison': 'Introuvable'})
                continue
            now = timezone.now()
            try:
                with transaction.atomic():
                    if act == 'supprimer':
                        inc.delete()
                    elif act == 'modifier':
                        for k, v in champs.items():
                            setattr(inc, k, v)
                        if 'priorite' in champs and inc.statut not in ('resolu', 'cloture', 'annule'):
                            inc.sla_echeance = now + timezone.timedelta(hours=get_sla_heures()[inc.priorite])
                        inc.save()
                        CommentaireIncident.objects.create(incident=inc, auteur=u, type_comment='info',
                                                           contenu='Modification en masse : ' + ', '.join(f'{k}={v}' for k, v in champs.items()))
                    elif act == 'assigner':
                        if inc.statut in ('cloture', 'annule', 'resolu'):
                            refus(inc, 'Incident déjà traité'); continue
                        ancien = inc.assigne_a
                        nom = cible.get_full_name() or cible.username
                        txt = f'Réassigné à {nom}' if ancien and ancien.id != cible.id else f'Assigné à {nom}'
                        Incident.objects.filter(pk=pk).update(statut='assigne', assigne_a=cible, date_assignation=now, date_debut=None)
                        CommentaireIncident.objects.create(incident_id=pk, auteur=u, type_comment='assignation', contenu=txt)
                        _prevenir_assignation(inc, cible, ancien)
                    elif act == 'retirer':
                        if not inc.assigne_a_id or inc.statut in ('resolu', 'cloture', 'annule'):
                            refus(inc, "Pas d'assignation à retirer"); continue
                        ancien = inc.assigne_a
                        Incident.objects.filter(pk=pk).update(statut='declare', assigne_a=None, date_assignation=None, date_debut=None)
                        CommentaireIncident.objects.create(incident_id=pk, auteur=u, type_comment='assignation',
                                                           contenu=f"Assignation retirée à {ancien.get_full_name() or ancien.username}")
                        _prevenir_assignation(inc, None, ancien)
                    elif act == 'commencer':
                        if inc.statut not in ('declare', 'assigne'):
                            refus(inc, f'Statut {inc.statut}'); continue
                        Incident.objects.filter(pk=pk).update(statut='en_cours', date_debut=now)
                        CommentaireIncident.objects.create(incident_id=pk, auteur=u, type_comment='debut', contenu=contenu or 'Intervention démarrée')
                        _prevenir_declarant(pk, u, "Intervention démarrée", f"{u.get_full_name() or u.username} est sur place.")
                    elif act == 'resoudre':
                        if inc.statut not in ('declare', 'assigne', 'en_cours'):
                            refus(inc, f'Statut {inc.statut}'); continue
                        txt = contenu or 'Incident résolu'
                        Incident.objects.filter(pk=pk).update(statut='resolu', date_resolution=now, commentaire_resolution=txt)
                        CommentaireIncident.objects.create(incident_id=pk, auteur=u, type_comment='resolution', contenu=txt)
                        _prevenir_declarant(pk, u, "Incident résolu", txt[:200])
                    elif act == 'cloturer':
                        if inc.statut in ('cloture', 'annule'):
                            refus(inc, f'Statut {inc.statut}'); continue
                        txt = contenu or 'Incident clôturé'
                        Incident.objects.filter(pk=pk).update(statut='cloture', date_cloture=now, commentaire_cloture=txt)
                        CommentaireIncident.objects.create(incident_id=pk, auteur=u, type_comment='cloture', contenu=txt)
                        _prevenir_declarant(pk, u, "Incident clôturé", txt[:200])
                    elif act == 'escalader':
                        mapping = {'basse': 'moyenne', 'moyenne': 'haute', 'haute': 'critique'}
                        if inc.priorite not in mapping or inc.statut in ('resolu', 'cloture', 'annule'):
                            refus(inc, 'Déjà critique ou traité'); continue
                        ancienne, inc.priorite = inc.priorite, mapping[inc.priorite]
                        inc.sla_echeance = now + timezone.timedelta(hours=get_sla_heures()[inc.priorite])
                        inc.save()
                        CommentaireIncident.objects.create(incident=inc, auteur=u, type_comment='escalade',
                                                           contenu=f"Escalade {ancienne} → {inc.priorite}: {raison or 'Escalade en masse'}")
                        _notifier(inc, f"⚠️ Escalade priorité: {ancienne} → {inc.priorite}", 'escalade')
                    elif act == 'annuler':
                        if inc.statut in ('cloture', 'annule'):
                            refus(inc, f'Statut {inc.statut}'); continue
                        Incident.objects.filter(pk=pk).update(statut='annule')
                        CommentaireIncident.objects.create(incident_id=pk, auteur=u, type_comment='info', contenu=f"Incident annulé: {raison}")
                    elif act == 'commenter':
                        CommentaireIncident.objects.create(incident=inc, auteur=u, type_comment='info', contenu=contenu)
                        self._notifier_message(inc, u, contenu)
                ok += 1
            except Exception as e:
                refus(inc, str(e)[:120])
        return Response({'ok': ok, 'echecs': echecs, 'action': act})

    # ── Stats ─────────────────────────────────────────────────────

    @action(detail=False, methods=['get'])
    def stats(self, request):
        qs  = self.get_queryset()
        now = timezone.now()
        return Response({
            'total':     qs.count(),
            'declare':   qs.filter(statut='declare').count(),
            'assigne':   qs.filter(statut='assigne').count(),
            'en_cours':  qs.filter(statut='en_cours').count(),
            'resolu':    qs.filter(statut='resolu').count(),
            'cloture':   qs.filter(statut='cloture').count(),
            'ouverts':   qs.exclude(statut__in=['cloture','annule']).count(),
            'sla_depasse': qs.filter(sla_depasse=True).exclude(statut__in=['resolu','cloture','annule']).count(),
            'critique':  qs.filter(priorite='critique').exclude(statut__in=['cloture','annule']).count(),
        })

    @action(detail=False, methods=['get'])
    def rapport(self, request):
        """Rapport de maintenance complet (même HTML que l'email planifié).
        Portée = get_queryset() : un non-admin n'y voit que SES dossiers."""
        from .rapport import rapport_html
        p = request.query_params
        def date_ou_rien(v):
            try:
                return timezone.datetime.strptime(v, '%Y-%m-%d').date() if v else None
            except ValueError:
                return None
        html = rapport_html(self.get_queryset(), date_ou_rien(p.get('debut')), date_ou_rien(p.get('fin')))
        return Response({'html': html})

    @action(detail=False, methods=['get'])
    def techniciens(self, request):
        """Liste des techniciens disponibles"""
        from accounts.models import Profile
        techs = Profile.objects.filter(
            role__in=['technicien','admin']
        ).select_related('user')
        return Response([{
            'id':       t.user.id,
            'nom':      t.user.get_full_name() or t.user.username,
            'first_name': t.user.first_name,
            'last_name':  t.user.last_name,
            'username': t.user.username,
            'role':     t.role,
            'incidents_actifs': Incident.objects.filter(
                assigne_a=t.user,
                statut__in=['assigne','en_cours']
            ).count()
        } for t in techs])

    @action(detail=False, methods=['post'])
    def verifier_sla(self, request):
        """Vérifie et notifie les incidents en dépassement SLA"""
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
        if not is_admin:
            return Response({'error':"Admin requis"}, status=403)
        from .rapport import actualiser_sla
        # Même calcul que le rapport (échéances manquantes complétées depuis
        # les délais paramétrés). Avant, update() vidait le queryset avant la
        # boucle : aucune notification ne partait jamais.
        expires = actualiser_sla()
        for inc in expires:
            _notifier(inc, f"⏰ SLA dépassé — Incident #{inc.id}: {inc.titre}", 'relance')
        return Response({'alertes_generees': len(expires)})
