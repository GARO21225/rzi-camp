# Images de la maquette Guest House (Blender)

Images illustratives de `components/guesthouse/MaquetteGuestHouse.jsx`, calculées avec Blender (module Python `bpy`, moteur Cycles).
Le code dessine la scène ; aucun relevé du bâtiment. Style inspiré de l'aperçu du modèle SketchUp d'Edgar.

1. `uv venv -p python3.13 env && uv pip install -p env/bin/python bpy==5.3.1 pillow`
2. Dans `m/` : `SheenChair.glb`, `GlassVaseFlowers.glb`, `CarConcept.glb` (nommé `Car.glb`) depuis
   https://github.com/KhronosGroup/glTF-Sample-Assets
3. `facade.py` : immeuble de N niveaux (1 à 7). `plan.py` : appartement de N chambres (1 à 4). `visite.py` : images du film.
   `tout.sh` donne les réglages définitifs (environ 2 minutes par image sur 4 cœurs).
4. `python assembler.py <dossier des rendus>` copie les images et les positions des étages et des chambres dans l'application.

Changer une couleur, un meuble ou la façade = modifier le script puis refaire les images. Changer un nom, un occupant, un état, un
nombre d'étages ou de chambres = rien à refaire, c'est posé en direct par l'application.

**Crédits.** Modèles « Car Concept » et « Sheen Chair » : Khronos glTF Sample Assets, CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/), couleurs modifiées. « Glass Vase with Flowers » : CC0.
