from django.urls import path, include
from rest_framework.routers import DefaultRouter
from . import views
from .views import ping, version,  me, liste_users, toggle_user_active, delete_user, assigner_role, RoleCustomViewSet, RapportPlanifieViewSet, demander_otp, verifier_otp

router = DefaultRouter()
router.register('roles', RoleCustomViewSet, basename='role-custom')
router.register('rapports-planifies', RapportPlanifieViewSet, basename='rapport-planifie')
from .tutos_views import TutoVideoViewSet, catalogue_tutos
router.register('tutos', TutoVideoViewSet, basename='tuto')

from .analytics import analytics as analytics_vue
from .sauvegardes_views import sauvegardes, telecharger_sauvegarde
from residences.vider_production import vider_avant_production
from .ressources_serveur import ressources as ressources_serveur
from .avis_views import avis, avis_traiter

urlpatterns = [
    path("", include(router.urls)),
    path("forgot-password/", views.forgot_password, name="forgot_password"),
    path("reset-password-confirm/", views.reset_password_confirm, name="reset_password_confirm"),
    path("diagnostic/", views.diagnostic_status, name="diagnostic"),
    path("analytics/", analytics_vue, name="analytics"),
    path("change-password/", views.change_password, name="change_password"),
    path("reset-password/<int:user_id>/", views.reset_user_password, name="reset_user_password"),
    path("auth/me/", me),
    path("auth/otp/demander/", demander_otp, name="demander_otp"),
    path("auth/otp/verifier/", verifier_otp, name="verifier_otp"),
    path("admin/users/", liste_users),
    path("admin/users/<int:user_id>/toggle-active/", toggle_user_active),
    path("admin/users/<int:user_id>/delete/", delete_user),
    path("admin/users/<int:user_id>/role/", assigner_role),
    path("parametres/", views.liste_parametres, name="liste_parametres"),
    path("parametres/sauver/", views.sauver_parametres, name="sauver_parametres"),
    path("tutos-officiels/", catalogue_tutos, name="tutos_officiels"),
    path("sauvegardes/", sauvegardes, name="sauvegardes"),
    path("admin/vider-avant-production/", vider_avant_production, name="vider_avant_production"),
    path("serveur/ressources/", ressources_serveur, name="ressources_serveur"),
    path("avis-pilote/", avis, name="avis_pilote"),
    path("avis-pilote/<int:pk>/traiter/", avis_traiter, name="avis_pilote_traiter"),
    path("sauvegardes/<str:fichier>/telecharger/", telecharger_sauvegarde, name="telecharger_sauvegarde"),
]

urlpatterns += [path('ping/', ping, name='ping')]
urlpatterns += [path('version/', version, name='version')]