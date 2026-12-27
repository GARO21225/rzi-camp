import hmac
from django.contrib import admin
from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from .pulse import pulse
from accounts import appli_views
import logging
logger = logging.getLogger(__name__)




def _profil_utilisateur(user):
    """Profil renvoyé par la connexion ET /api/auth/me/ : vrai rôle (Profile.role) et fiche personnel
    liée AU COMPTE uniquement (jamais par ressemblance de nom)."""
    from accounts.models import Profile
    p = Profile.objects.filter(user=user).first()
    profile = {
        'id': p.id if p else None,
        'role': p.role if p else ('admin' if (user.is_superuser or user.is_staff) else 'agent'),
        'nom': user.get_full_name() or user.username,
    }
    try:
        from residences.models import Personnel
        pers = Personnel.objects.filter(user=user).first()
        if pers:
            profile['personnel_id'] = pers.id
            profile['personnel_nom'] = f'{pers.nom} {pers.prenom}'
            profile['droit_mobilite'] = bool(pers.a_droit_mobilite)
            profile['est_expatrie'] = bool(pers.est_expatrie)
    except Exception:
        logger.warning("_profil_utilisateur : échec ignoré (non bloquant)", exc_info=True)
    from accounts.perimetres import est_super_admin, est_admin_guesthouse
    profile['super_admin'] = est_super_admin(user)
    profile['acces_guesthouse'] = est_admin_guesthouse(user)
    from guesthouse.droits_warehouse import droits_de
    from guesthouse.sorties import acces_sorties
    profile['droits_warehouse'] = sorted(droits_de(user))
    if profile['droits_warehouse']:
        from guesthouse.droits_warehouse import demarrage_termine
        profile['warehouse_demarrage_termine'] = bool(demarrage_termine())
    profile['acces_sorties'] = acces_sorties(user)
    return profile


@api_view(['POST', 'OPTIONS'])
@permission_classes([AllowAny])
def custom_login(request):
    """Login robuste — catch toutes les erreurs, CORS géré par ASGI"""
    from django.contrib.auth import authenticate
    from rest_framework_simplejwt.tokens import RefreshToken
    from rest_framework.response import Response

    if request.method == 'OPTIONS':
        return Response(status=200)

    try:
        username = (request.data.get('username') or '').strip()
        password = (request.data.get('password') or '')
    except Exception:
        return Response({'detail': 'Corps de requête invalide'}, status=400)

    if not username or not password:
        return Response({'detail': 'Identifiants requis'}, status=400)

    # Anti-bruteforce — même mécanisme (cache partagé, voir settings.py "Cache partagé entre
    # workers") que forgot_password/reset_password dans accounts/views.py, appliqué ici au login
    # lui-même (seul point d'entrée qui n'avait aucune limite : les échecs étaient journalisés
    # dans l'Audit mais rien ne bloquait les tentatives répétées). Clé IP+identifiant plutôt
    # qu'IP seule : ne bloque pas tout un bâtiment/NAT derrière la même IP pour un compte visé.
    from django.core.cache import cache
    ip = request.META.get('HTTP_X_FORWARDED_FOR', request.META.get('REMOTE_ADDR', 'unknown')).split(',')[0].strip()
    rl_key = f"login_rl:{ip}:{username.lower()}"
    tentatives = cache.get(rl_key, 0)
    if tentatives >= 10:
        return Response({'detail': 'Trop de tentatives. Réessayez dans 15 minutes.'}, status=429)

    from accounts.audit import journaliser_connexion

    user = authenticate(request, username=username, password=password)
    if not user:
        cache.set(rl_key, tentatives + 1, timeout=900)
        journaliser_connexion(request, None, False, 'mot_de_passe', detail=f"identifiant tenté : {username}")
        return Response({'detail': 'Identifiants incorrects'}, status=401)

    if not user.is_active:
        journaliser_connexion(request, None, False, 'mot_de_passe', detail=f"compte désactivé : {username}")
        return Response({'detail': 'Compte désactivé'}, status=401)

    try:
        refresh = RefreshToken.for_user(user)
        access  = str(refresh.access_token)
    except Exception as e:
        return Response({'detail': f'Erreur token: {e}'}, status=500)

    # Même profil que /api/auth/me/ (03/12/2026). L'ancien bloc lisait p.nom (champ inexistant) :
    # l'exception avalée renvoyait role « agent » pour tout non-superadmin, et le rattachement « nom
    # contient » + .first() aurait lié le compte à la fiche d'une AUTRE personne (tout « KONE »).
    profile = _profil_utilisateur(user)

    try:
        journaliser_connexion(request, user, True, 'mot_de_passe')
        return Response({
            'access':  access,
            'refresh': str(refresh),
            'user': {
                'id':           user.id,
                'username':     user.username,
                'email':        user.email or '',
                'is_superuser': bool(user.is_superuser),
                'is_staff':     bool(user.is_staff),
                'profile':      profile,
            }
        })
    except Exception as e:
        return Response({'detail': f'Erreur réponse: {str(e)}'}, status=500)


@api_view(['GET'])
@permission_classes([AllowAny])
def auth_me(request):
    """Endpoint /api/auth/me/ — profil utilisateur connecté"""
    from rest_framework.response import Response
    if not request.user or not request.user.is_authenticated:
        return Response({'detail': 'Non authentifié'}, status=401)
    user = request.user
    # BUG RÉEL CORRIGÉ ICI : le bloc lisait p.nom, un champ qui N'EXISTE PAS
    # sur Profile -> AttributeError avalée par un « except » qui renvoyait
    # role='agent' pour TOUT compte non superadmin. L'application croyait
    # donc que le gérant du bar, la restauration, les techniciens... (et un
    # admin défini seulement par son rôle) étaient de simples agents : aucune
    # vue ne pouvait être différenciée par rôle.
    profile = _profil_utilisateur(user)
    return Response({
        'id': user.id, 'username': user.username,
        'first_name': user.first_name, 'last_name': user.last_name,
        'email': user.email, 'is_superuser': user.is_superuser,
        'is_staff': user.is_staff, 'profile': profile,
    })


def favicon(request):
    from django.http import HttpResponse
    svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><rect width="32" height="32" fill="#1e3a8a" rx="4"/><text x="4" y="26" font-size="22" fill="#FFD400">RZ</text></svg>'
    return HttpResponse(svg, content_type='image/svg+xml')


def setup_db(request):
    """Crée les tables manquantes en DB — protégé par secret d'environnement"""
    import os
    from django.http import JsonResponse
    # SÉCURITÉ : cet endpoint exécute des ALTER TABLE / CREATE TABLE arbitraires.
    # Avant ce correctif il n'avait AUCUNE protection — accessible publiquement
    # sans authentification, ce qui permettait à n'importe qui de modifier le
    # schéma de la base de production. Protégé désormais par secret d'env,
    # transmis en query param ?secret=... ou header X-Setup-Secret.
    required_secret = os.environ.get('SETUP_DB_SECRET', '')
    if not required_secret:
        return JsonResponse({'error': 'Endpoint désactivé (SETUP_DB_SECRET non configuré sur Render)'}, status=403)
    provided = request.GET.get('secret', '') or request.headers.get('X-Setup-Secret', '')
    if not hmac.compare_digest(str(provided).encode(), required_secret.encode()):   # temps constant, octets (accents admis)
        return JsonResponse({'error': 'Secret invalide'}, status=403)

    from django.db import connection
    created = []
    errors = []
    try:
        with connection.cursor() as c:
            # maintenance_incident
            c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='maintenance_incident')")
            if not c.fetchone()[0]:
                c.execute("""CREATE TABLE maintenance_incident (
                    id BIGSERIAL PRIMARY KEY,
                    titre VARCHAR(200) NOT NULL DEFAULT '',
                    description TEXT NOT NULL DEFAULT '',
                    categorie VARCHAR(50) NOT NULL DEFAULT 'Autre',
                    priorite VARCHAR(20) NOT NULL DEFAULT 'moyenne',
                    statut VARCHAR(20) NOT NULL DEFAULT 'declare',
                    residence VARCHAR(20) NOT NULL DEFAULT '',
                    bloc VARCHAR(30) NOT NULL DEFAULT '',
                    auteur_id INTEGER REFERENCES auth_user(id) ON DELETE SET NULL,
                    assigne_a_id INTEGER REFERENCES auth_user(id) ON DELETE SET NULL,
                    photo_base64 TEXT NOT NULL DEFAULT '',
                    photo_mime VARCHAR(50) NOT NULL DEFAULT 'image/jpeg',
                    photo_resolution_base64 TEXT NOT NULL DEFAULT '',
                    date_creation TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                    date_assignation TIMESTAMP WITH TIME ZONE,
                    date_debut TIMESTAMP WITH TIME ZONE,
                    date_resolution TIMESTAMP WITH TIME ZONE,
                    date_cloture TIMESTAMP WITH TIME ZONE,
                    sla_echeance TIMESTAMP WITH TIME ZONE,
                    sla_depasse BOOLEAN NOT NULL DEFAULT FALSE,
                    sla_notification_envoyee BOOLEAN NOT NULL DEFAULT FALSE,
                    commentaire_resolution TEXT NOT NULL DEFAULT '',
                    commentaire_cloture TEXT NOT NULL DEFAULT ''
                )""")
                created.append('maintenance_incident')

            # maintenance_commentaireincident
            c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='maintenance_commentaireincident')")
            if not c.fetchone()[0]:
                c.execute("""CREATE TABLE maintenance_commentaireincident (
                    id BIGSERIAL PRIMARY KEY,
                    incident_id INTEGER NOT NULL REFERENCES maintenance_incident(id) ON DELETE CASCADE,
                    auteur_id INTEGER REFERENCES auth_user(id) ON DELETE SET NULL,
                    type_comment VARCHAR(20) NOT NULL DEFAULT 'info',
                    contenu TEXT NOT NULL DEFAULT '',
                    date_creation TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                    photo_base64 TEXT NOT NULL DEFAULT ''
                )""")
                created.append('maintenance_commentaireincident')
            else:
                # Ajouter colonne photo_base64 si absente
                c.execute("SELECT EXISTS(SELECT FROM information_schema.columns WHERE table_name='maintenance_commentaireincident' AND column_name='photo_base64')")
                if not c.fetchone()[0]:
                    c.execute("ALTER TABLE maintenance_commentaireincident ADD COLUMN photo_base64 TEXT NOT NULL DEFAULT ''")
                    created.append('maintenance_commentaireincident.photo_base64 column')

            # maintenance_historicalincident (simple_history)
            c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='maintenance_historicalincident')")
            if not c.fetchone()[0]:
                c.execute("""CREATE TABLE maintenance_historicalincident (
                    history_id BIGSERIAL PRIMARY KEY,
                    id INTEGER,
                    titre VARCHAR(200),
                    history_date TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                    history_type VARCHAR(1) NOT NULL DEFAULT '+',
                    history_user_id INTEGER REFERENCES auth_user(id) ON DELETE SET NULL
                )""")
                created.append('maintenance_historicalincident')

            # restauration_consommationboutique.mode_paiement
            c.execute("SELECT EXISTS(SELECT FROM information_schema.columns WHERE table_name='restauration_consommationboutique' AND column_name='mode_paiement')")
            if not c.fetchone()[0]:
                c.execute("ALTER TABLE restauration_consommationboutique ADD COLUMN mode_paiement VARCHAR(20) NOT NULL DEFAULT 'especes'")
                created.append('restauration_consommationboutique.mode_paiement')


            # ── Champs rotation dans voyages_voyage ──
            for col_sql in [
                "ALTER TABLE voyages_voyage ADD COLUMN IF NOT EXISTS rotation_id VARCHAR(50) DEFAULT NULL",
                "ALTER TABLE voyages_voyage ADD COLUMN IF NOT EXISTS vehicule VARCHAR(50) DEFAULT ''",
                "ALTER TABLE voyages_voyage ADD COLUMN IF NOT EXISTS nb_places_total INTEGER DEFAULT 15",
                "ALTER TABLE voyages_voyage ADD COLUMN IF NOT EXISTS heure_depart TIME DEFAULT NULL",
                "ALTER TABLE voyages_voyage ADD COLUMN IF NOT EXISTS point_rdv VARCHAR(200) DEFAULT ''",
                "ALTER TABLE voyages_voyage ADD COLUMN IF NOT EXISTS type_voyage VARCHAR(20) DEFAULT 'individuel'",
                "ALTER TABLE voyages_voyage ADD COLUMN IF NOT EXISTS notes_admin TEXT DEFAULT ''",
                "CREATE INDEX IF NOT EXISTS idx_voyage_rotation_id ON voyages_voyage(rotation_id)",
            ]:
                try: c.execute(col_sql)
                except Exception: pass
            created.append("voyage_rotation_fields")

            # ── Contenu éditable Induction Camp ──
            c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='residences_inductioncampconfig')")
            if not c.fetchone()[0]:
                c.execute("""CREATE TABLE residences_inductioncampconfig (
                    id BIGSERIAL PRIMARY KEY,
                    nom VARCHAR(200) NOT NULL DEFAULT 'Camp Résidentiel',
                    site VARCHAR(200) NOT NULL DEFAULT '',
                    capacite INTEGER NOT NULL DEFAULT 0,
                    superficie VARCHAR(50) NOT NULL DEFAULT '',
                    altitude VARCHAR(50) NOT NULL DEFAULT '',
                    duree_parcours_min INTEGER NOT NULL DEFAULT 15,
                    date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                )""")
                created.append('residences_inductioncampconfig')

            c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='residences_inductioninfra')")
            if not c.fetchone()[0]:
                c.execute("""CREATE TABLE residences_inductioninfra (
                    id BIGSERIAL PRIMARY KEY,
                    titre VARCHAR(100) NOT NULL DEFAULT '',
                    emoji VARCHAR(10) NOT NULL DEFAULT '🏠',
                    couleur VARCHAR(20) NOT NULL DEFAULT '#3b82f6',
                    description TEXT NOT NULL DEFAULT '',
                    details JSONB NOT NULL DEFAULT '[]',
                    photo_base64 TEXT NOT NULL DEFAULT '',
                    photo_mime VARCHAR(50) NOT NULL DEFAULT 'image/jpeg',
                    ordre INTEGER NOT NULL DEFAULT 0,
                    actif BOOLEAN NOT NULL DEFAULT TRUE,
                    date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                )""")
                created.append('residences_inductioninfra')

            c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='residences_inductionregle')")
            if not c.fetchone()[0]:
                c.execute("""CREATE TABLE residences_inductionregle (
                    id BIGSERIAL PRIMARY KEY,
                    titre VARCHAR(150) NOT NULL DEFAULT '',
                    emoji VARCHAR(10) NOT NULL DEFAULT '📋',
                    niveau VARCHAR(20) NOT NULL DEFAULT 'standard',
                    texte TEXT NOT NULL DEFAULT '',
                    ordre INTEGER NOT NULL DEFAULT 0,
                    actif BOOLEAN NOT NULL DEFAULT TRUE,
                    date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                )""")
                created.append('residences_inductionregle')

            c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='residences_inductionquizquestion')")
            if not c.fetchone()[0]:
                c.execute("""CREATE TABLE residences_inductionquizquestion (
                    id BIGSERIAL PRIMARY KEY,
                    question TEXT NOT NULL DEFAULT '',
                    options JSONB NOT NULL DEFAULT '[]',
                    bonne_reponse SMALLINT NOT NULL DEFAULT 0,
                    explication TEXT NOT NULL DEFAULT '',
                    ordre INTEGER NOT NULL DEFAULT 0,
                    actif BOOLEAN NOT NULL DEFAULT TRUE,
                    date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                )""")
                created.append('residences_inductionquizquestion')

    except Exception as e:
        errors.append(str(e))

    return Response({
        'status': 'ok' if not errors else 'partial',
        'created': created,
        'errors': errors
    })



@api_view(['GET'])
@permission_classes([AllowAny])
def backup_complet(request):
    """Export complet de la base au format JSON (équivalent dumpdata --all),
    téléchargeable directement — aucune dépendance à pg_dump (absent de cet
    environnement, psycopg2-binary n'inclut pas les outils CLI PostgreSQL).
    Restaurable sur n'importe quel backend Django via `loaddata`, donc portable
    Render → autre cloud → serveur local sans changer de moteur de base.

    SÉCURITÉ : réutilise SETUP_DB_SECRET (déjà utilisé par /api/setup-db/) —
    un export complet de la base est au moins aussi sensible qu'une modification
    de schéma, donc mérite la même protection fail-closed, sans introduire un
    secret supplémentaire à gérer.
    """
    import os, io
    from django.http import HttpResponse
    from django.core.management import call_command
    from django.core import serializers as dj_serializers

    required_secret = os.environ.get('SETUP_DB_SECRET', '')
    if not required_secret:
        return Response({'error': 'Endpoint désactivé (SETUP_DB_SECRET non configuré côté serveur)'}, status=403)
    provided = request.GET.get('secret', '') or request.META.get('HTTP_X_SETUP_SECRET', '')
    if not hmac.compare_digest(str(provided).encode(), required_secret.encode()):   # temps constant, octets (accents admis)
        return Response({'error': 'Secret invalide'}, status=403)

    buf = io.StringIO()
    try:
        call_command(
            'dumpdata',
            exclude=['contenttypes', 'auth.permission', 'sessions.session', 'admin.logentry'],
            natural_foreign=True, natural_primary=True,
            indent=2, stdout=buf,
        )
    except Exception as e:
        return Response({'error': f'Échec export: {e}'}, status=500)

    from django.utils import timezone
    filename = f"rzi_camp_backup_{timezone.now().strftime('%Y%m%d_%H%M%S')}.json"
    response = HttpResponse(buf.getvalue(), content_type='application/json')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def backup_status(request):
    """Renseigne si la sauvegarde est configurée et donne un résumé léger
    (nombre de lignes par table principale) sans exiger le secret — utile
    pour vérifier rapidement que le mécanisme est opérationnel avant de
    déclencher un vrai export, et pour un monitoring externe basique.
    SÉCURITÉ : réservé aux utilisateurs connectés — les comptes de lignes
    (personnel, incidents...) sont une information utile à un attaquant
    en reconnaissance, donc jamais exposés sans authentification."""
    import os
    from django.db import connection
    configured = bool(os.environ.get('SETUP_DB_SECRET', ''))
    counts = {}
    try:
        with connection.cursor() as c:
            for table in ['residences_personnel', 'residences_batiment', 'maintenance_incident',
                          'restauration_consommationboutique', 'voyages_voyage']:
                try:
                    c.execute(f"SELECT COUNT(*) FROM {table}")
                    counts[table] = c.fetchone()[0]
                except Exception:
                    counts[table] = None
    except Exception:
        logger.warning("backup_status : échec ignoré (non bloquant)", exc_info=True)
    return Response({'backup_endpoint_configured': configured, 'row_counts': counts})


@api_view(['GET'])
@permission_classes([AllowAny])
def diagnostic(request):
    """État RÉEL du système (lecture seule, aucune donnée inventée ni modifiée).
    Public : uniquement « la base répond-elle ». Détail : utilisateurs connectés."""
    from django.db import connection
    from django.conf import settings
    result = {'status': 'ok', 'database': 'disconnected'}
    try:
        with connection.cursor() as c:
            c.execute("SELECT 1")
        result['database'] = 'connected'
    except Exception:
        result['database'] = 'disconnected'
        result['status'] = 'degraded'
    if request.user and request.user.is_authenticated:
        import sys
        from django.core.cache import cache
        from django.contrib.auth.models import User
        result['python'] = sys.version.split()[0]
        result['django'] = __import__('django').get_version()
        result['db_engine'] = settings.DATABASES['default']['ENGINE'].split('.')[-1]
        result['debug'] = bool(settings.DEBUG)
        try:
            cache.set('diag_ping', '1', 10)
            result['cache'] = 'ok' if cache.get('diag_ping') == '1' else 'ko'
        except Exception:
            result['cache'] = 'ko'
        try:
            from django.db.migrations.executor import MigrationExecutor
            ex = MigrationExecutor(connection)
            result['migrations_appliquees'] = len(ex.loader.applied_migrations)
            result['migrations_en_attente'] = len(ex.migration_plan(ex.loader.graph.leaf_nodes()))
        except Exception as e:
            result['migrations_erreur'] = str(e)[:120]
        try:
            from residences.models import Personnel, Batiment
            from maintenance.models import Incident
            result['compteurs'] = {
                'utilisateurs': User.objects.count(), 'personnel': Personnel.objects.count(),
                'batiments': Batiment.objects.count(), 'incidents': Incident.objects.count(),
            }
        except Exception as e:
            result['database_error'] = str(e)[:120]
        if result.get('cache') != 'ok' or result.get('migrations_en_attente'):
            result['status'] = 'degraded'
    return Response(result)

@api_view(['GET'])
@permission_classes([AllowAny])
def version(request):
    from rest_framework.response import Response
    return Response({'version': 'v6.1', 'app': 'Roxgold SiteLife', 'env': 'production'})

urlpatterns = [
    path('api/induction/', include('induction.api.urls')),
    path('admin/', admin.site.urls),
    path('api/auth/login/', custom_login, name='token_obtain'),
    path('api/auth/refresh/', TokenRefreshView.as_view(), name='token_refresh'),
    path('api/auth/me/', auth_me, name='auth_me'),
    path('favicon.ico', favicon),
    path('api/setup-db/', setup_db, name='setup_db'),
    path('api/backup-complet/', backup_complet, name='backup_complet'),
    path('api/appli/android/', appli_views.telecharger_android, name='telecharger_android'),
    path('api/appli/android/info/', appli_views.info_android, name='info_android'),
    path('api/image-qr/', appli_views.image_qr, name='image_qr'),
    path('api/backup-status/', backup_status, name='backup_status'),
    path('api/diagnostic/', diagnostic, name='diagnostic'),
    path('api/version/', version, name='version'),
    path('api/pulse/', pulse, name='pulse'),
    # Endpoint de debug supprimé (test-boutique) : exposait le schéma de la
    # base sans authentification et pouvait insérer de fausses ventes.
    path('api/', include('residences.urls')),
    path('api/', include('maintenance.urls')),
    path('api/', include('restauration.urls')),
    path('api/', include('accounts.urls')),
    path('api/', include('voyages.urls')),
    path('api/', include('evenements.urls')),
    path('api/guesthouse/', include('guesthouse.urls')),
    path('api/notifications/envoyer/', __import__('evenements.views', fromlist=['envoyer_notification']).envoyer_notification, name='envoyer_notification'),
] + static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
