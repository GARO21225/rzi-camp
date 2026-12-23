"""Listes allégées : les photos (base64, jusqu'à ~800 Ko chacune) ne sont PAS renvoyées dans les
LISTES — seulement « a_<champ> » (vrai / faux). La fiche détaillée (/api/x/<id>/) les renvoie.

Avant le 02/12/2026, la liste des plaintes embarquait les 2 photos de CHAQUE plainte (> 50 Mo pour
50 plaintes) et celle des voyages la photo du véhicule à chaque ligne : écrans lents et données
mobiles gaspillées, pour des photos affichées seulement dans la fiche ouverte.
"""


from django.db.models import BooleanField, Case, Value, When
from rest_framework import serializers


class Libelle(serializers.Field):
    """Libellé d'un champ à choix : Libelle("statut") = get_statut_display(). Même résultat que
    CharField(source="get_statut_display"), sans l'analyse de fonction que DRF refait à chaque ligne
    (un quart du temps de la liste des voyages, mesuré le 23/12/2026)."""

    def __init__(self, champ, **kw):
        self.methode = f"get_{champ}_display"
        super().__init__(source="*", read_only=True, **kw)

    def get_attribute(self, instance):
        return instance

    def to_representation(self, instance):
        return str(getattr(instance, self.methode)())


def _complet(req):
    return str(getattr(req, "query_params", {}).get("complet", "")) in ("1", "true")


def sans_photos(qs, vue, *champs):
    """Dans get_queryset d'une LISTE : les champs lourds ne sont même pas LUS en base, seulement « rempli ou
    non » (23/12/2026 — avant, ils étaient lus en entier pour être jetés). À utiliser avec SansPhotosEnListe."""
    if getattr(vue, "action", None) != "list" or _complet(vue.request):
        return qs
    return non_lus(qs, *champs)


def non_lus(qs, *champs):
    return qs.defer(*champs).annotate(**{
        f"rempli_{c}": Case(When(**{c: ""}, then=Value(False)), default=Value(True), output_field=BooleanField()) for c in champs})


class SansPhotosEnListe:
    """Mixin de sérialiseur : CHAMPS_LOURDS retirés quand la vue est une LISTE (action « list »)."""
    CHAMPS_LOURDS = ()

    def to_representation(self, instance):
        for champ in self.CHAMPS_LOURDS:       # non lu (sans_photos) : marqueur, sinon une requête par ligne
            if hasattr(instance, f"rempli_{champ}") and champ not in instance.__dict__:
                instance.__dict__[champ] = "1" if getattr(instance, f"rempli_{champ}") else ""
        data = super().to_representation(instance)
        vue = self.context.get("view")
        req = self.context.get("request")
        # « ?complet=1 » : liste AVEC les champs lourds, pour un écran qui en a vraiment besoin
        # (impression des badges en masse dans Paramétrage).
        complet = bool(req) and _complet(req)
        if getattr(vue, "action", None) == "list" and not complet:
            for champ in self.CHAMPS_LOURDS:
                if champ in data:
                    data[f"a_{champ}"] = bool(data[champ])
                    data[champ] = ""
        return data
