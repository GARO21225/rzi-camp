from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import destinations, residents_permanents, achats_views, biens_views, demandes_views, exports, hotels, inventaires_views, lots_views, preparations_views, reglages, sorties_views, suivi, synthese, transferts, views, logement, personnes, planning, demandes_liste, mobilite, sites

router = DefaultRouter()
router.register("batiments", views.BatimentGHViewSet, basename="gh-batiment")
router.register("niveaux", views.NiveauGHViewSet, basename="gh-niveau")
router.register("appartements", views.AppartementGHViewSet, basename="gh-appartement")
router.register("pieces", views.PieceGHViewSet, basename="gh-piece")
router.register("types-pieces", views.TypePieceGHViewSet, basename="gh-type-piece")
router.register("occupations", views.OccupationGHViewSet, basename="gh-occupation")
router.register("liste-hotels", hotels.HotelViewSet, basename="gh-liste-hotels")
router.register("sites-origine", sites.SiteOrigineViewSet, basename="gh-site-origine")
router.register("sorties", sorties_views.LieuSortieViewSet, basename="gh-sortie")
router.register("warehouse/achats", achats_views.DemandeAchatViewSet, basename="gh-achat")
router.register("warehouse/commandes", achats_views.CommandeViewSet, basename="gh-commande")
router.register("warehouse/fournisseurs", achats_views.FournisseurViewSet, basename="gh-fournisseur")
router.register("warehouse/categories", achats_views.CategorieViewSet, basename="gh-categorie")
router.register("warehouse/familles", achats_views.FamilleViewSet, basename="gh-famille")
router.register("warehouse/modeles", preparations_views.ModeleViewSet, basename="gh-modele")
router.register("warehouse/preparations", preparations_views.PreparationViewSet, basename="gh-preparation")
router.register("warehouse/inventaires", inventaires_views.InventaireViewSet, basename="gh-inventaire")
router.register("warehouse/lots", lots_views.LotViewSet, basename="gh-lot")
router.register("warehouse/biens", biens_views.BienViewSet, basename="gh-bien")
router.register("warehouse/reformes", biens_views.ReformeViewSet, basename="gh-reforme")
router.register("warehouse/demandes", demandes_views.DemandeStockViewSet, basename="gh-stock-demande")
router.register("warehouse/articles", views.ArticleStockGHViewSet, basename="gh-stock-article")
router.register("warehouse/emplacements", views.EmplacementStockGHViewSet, basename="gh-stock-emplacement")
router.register("warehouse/mouvements", views.MouvementStockGHViewSet, basename="gh-stock-mouvement")

urlpatterns = [
    path("tableau/", views.tableau, name="gh-tableau"),
    path("mobilite/", mobilite.mobilite, name="gh-mobilite"),
    path("planning/", planning.planning, name="gh-planning"),
    path("fiches/", personnes.liste, name="gh-fiches"),
    path("fiches/<int:pk>/", personnes.fiche, name="gh-fiche"),
    path("personnes/", views.personnes, name="gh-personnes"),
    path("demandes/", demandes_liste.liste, name="gh-demandes"),
    path("demandes/<int:demande_id>/attribuer/", views.attribuer_demande, name="gh-attribuer"),
    path("demandes/<int:demande_id>/refuser/", views.refuser_demande, name="gh-refuser"),
    path("demandes/<int:demande_id>/hors-guest-house/", views.hebergement_externe, name="gh-externe"),
    path("sejours/<int:pk>/suivre-demande/", suivi.suivre_demande, name="gh-suivre-demande"),
    path("chambres-libres/", views.chambres_libres, name="gh-chambres-libres"),
    path("residences/", views.residences, name="gh-residences"),
    path("mon-depart/", logement.mon_depart, name="gh-mon-depart"),
    path("mon-logement/", logement.mon_logement, name="gh-mon-logement"),
    path("hotels/", hotels.hotels, name="gh-hotels"),
    path("hotels/sejours/", hotels.sejours_hotel, name="gh-hotels-sejours"),
    path("hotels/<int:pk>/", hotels.hotel, name="gh-hotel"),
    path("parcours/", transferts.liste_parcours, name="gh-parcours"),
    path("mon-billet/", transferts.mon_billet, name="gh-mon-billet"),
    path("transferts/", transferts.liste, name="gh-transferts"),
    path("transferts/organiser/", transferts.organiser, name="gh-transfert-organiser"),
    path("transferts/<int:pk>/etape/", transferts.etape, name="gh-transfert-etape"),
    path("residents/", views.residents, name="gh-residents"),
    path("residents-permanents/<int:pk>/", residents_permanents.decider, name="gh-resident-permanent"),
    path("reglages/", reglages.reglages, name="gh-reglages"),
    path("rapport/", views.rapport, name="gh-rapport"),
    path("historique/", views.historique, name="gh-historique"),
    path("warehouse/synthese/", synthese.synthese, name="gh-stock-synthese"),
    path("warehouse/exports/<str:nom>/", exports.exporter, name="gh-stock-export"),
    path("warehouse/destinations/", destinations.destinations, name="gh-stock-destinations"),
    path("warehouse/fonctions/", demandes_views.fonctions, name="gh-stock-fonctions"),
    path("", include(router.urls)),
]
