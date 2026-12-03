"""Listes allégées : les photos (base64, jusqu'à ~800 Ko chacune) ne sont PAS renvoyées dans les
LISTES — seulement « a_<champ> » (vrai / faux). La fiche détaillée (/api/x/<id>/) les renvoie.

Avant le 02/12/2026, la liste des plaintes embarquait les 2 photos de CHAQUE plainte (> 50 Mo pour
50 plaintes) et celle des voyages la photo du véhicule à chaque ligne : écrans lents et données
mobiles gaspillées, pour des photos affichées seulement dans la fiche ouverte.
"""


class SansPhotosEnListe:
    """Mixin de sérialiseur : CHAMPS_LOURDS retirés quand la vue est une LISTE (action « list »)."""
    CHAMPS_LOURDS = ()

    def to_representation(self, instance):
        data = super().to_representation(instance)
        vue = self.context.get("view")
        req = self.context.get("request")
        # « ?complet=1 » : liste AVEC les champs lourds, pour un écran qui en a vraiment besoin
        # (impression des badges en masse dans Paramétrage).
        complet = bool(req) and str(getattr(req, "query_params", {}).get("complet", "")) in ("1", "true")
        if getattr(vue, "action", None) == "list" and not complet:
            for champ in self.CHAMPS_LOURDS:
                if champ in data:
                    data[f"a_{champ}"] = bool(data[champ])
                    data[champ] = ""
        return data
