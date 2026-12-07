from rest_framework.routers import DefaultRouter
from .views import EvenementViewSet,NotificationViewSet,AlerteViewSet,GroupeDiffusionViewSet,image_evenement
from django.urls import path
from . import push_views, sos_views
router=DefaultRouter()
router.register("evenements",EvenementViewSet,basename="evenement")
router.register("notifications",NotificationViewSet)
router.register("alertes",AlerteViewSet)
router.register("groupes-diffusion",GroupeDiffusionViewSet,basename="groupe-diffusion")
urlpatterns=router.urls + [
    path("push/cle/", push_views.push_cle),
    path("push/abonner/", push_views.push_abonner),
    path("push/desabonner/", push_views.push_desabonner),
    path("push/test/", push_views.push_test),
    path("push/token-natif/", push_views.push_token_natif_enregistrer),
    path("push/token-natif/retirer/", push_views.push_token_natif_retirer),
    path("push/natif-etat/", push_views.push_natif_etat),
    path("evenements/<int:pk>/image/", image_evenement),
    path("sos/", sos_views.sos),
    path("sos/<int:pk>/prise-en-charge/", sos_views.sos_prendre_en_charge),
    path("sos/<int:pk>/position/", sos_views.sos_position),
    path("sos/<int:pk>/position-secours/", sos_views.sos_position_secours),
]
