from rest_framework.pagination import PageNumberPagination


class RziPageNumberPagination(PageNumberPagination):
    """
    PageNumberPagination standard, mais qui respecte réellement le
    paramètre ?page_size=N envoyé par le frontend (ex: ?page_size=500,
    ?page_size=2000). Par défaut, DRF ignore ce paramètre tant que
    page_size_query_param n'est pas défini explicitement — ce qui faisait
    que toutes les listes plafonnaient silencieusement à 50 résultats.
    """
    # 1000 (et non 50) : AUCUN écran n'affiche de « page suivante » — au-delà de 50, le personnel,
    # les voyages, plaintes, incidents, demandes, l'historique… étaient TRONQUÉS sans le dire
    # (constaté le 02/12/2026 : 50 fiches affichées sur 300). Listes allégées (photos / QR retirés,
    # rzi_camp/allegement.py) pour que 1000 lignes restent légères.
    page_size = 1000
    page_size_query_param = "page_size"
    max_page_size = 5000
