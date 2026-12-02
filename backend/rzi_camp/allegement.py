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
        if getattr(vue, "action", None) == "list":
            for champ in self.CHAMPS_LOURDS:
                if champ in data:
                    data[f"a_{champ}"] = bool(data[champ])
                    data[champ] = ""
        return data
