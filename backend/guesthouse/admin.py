from django.contrib import admin
from simple_history.admin import SimpleHistoryAdmin

from .models import AppartementGH, BatimentGH, NiveauGH, OccupationGH, PieceGH, TypePieceGH

for m in (BatimentGH, NiveauGH, AppartementGH, PieceGH, OccupationGH):
    admin.site.register(m, SimpleHistoryAdmin)
admin.site.register(TypePieceGH)
