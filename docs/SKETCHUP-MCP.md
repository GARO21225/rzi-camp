# Modéliser la Guest House dans SketchUp avec Claude (sketchup-mcp)

**sketchup-mcp** (https://github.com/mhyrr/sketchup-mcp, licence MIT) relie Claude au logiciel **SketchUp
installé sur un PC**. Claude y crée et modifie le modèle : volumes, matières, composants, et code Ruby.
Le modèle n'est PAS fabriqué sur le serveur de Roxgold Site Life : on l'exporte depuis SketchUp, puis on l'importe
dans l'appli.

## Ce qu'il faut sur le PC
- **SketchUp version bureau** (Windows ou Mac) qui accepte les extensions : SketchUp Pro / Studio. La version Web
  gratuite n'accepte pas les extensions.
- **Claude Desktop** (ou Claude Code) sur ce même PC.
- **uv** (https://docs.astral.sh/uv/) pour lancer le serveur MCP (`uvx sketchup-mcp`, récupéré sur PyPI).

## Installation (une seule fois)
1. Récupérer l'extension `.rbz` du projet sketchup-mcp. Dans SketchUp : Fenêtre › Gestionnaire d'extensions ›
   Installer l'extension, choisir le `.rbz`, puis redémarrer SketchUp.
2. Dans la configuration MCP de Claude Desktop :
   ```json
   "mcpServers": { "sketchup": { "command": "uvx", "args": ["sketchup-mcp"] } }
   ```
3. Dans SketchUp : Extensions › SketchupMCP › Start Server (port 9876), puis redémarrer Claude Desktop.

## Modéliser : la règle qui relie le modèle à l'appli
Chaque **groupe ou composant** porte le **code de l'espace** de l'appli. Par exemple « A101 » pour l'appartement
A101, « A101-2 » pour sa chambre 2. Les codes sont ceux de Paramétrage › Guest House · Administration (ou de la
liste des chambres importée).

Exemple de demande à Claude : « Dans SketchUp, modélise la Guest House : 3 niveaux, 3 appartements par niveau,
4 chambres par appartement, façade en enduit blanc, menuiseries aluminium ; nomme chaque appartement A001, A002…
et chaque chambre A001-1, A001-2… ».

## Exporter puis importer
1. Exporter en **COLLADA (.dae)**, le format conseillé car il garde les unités, les noms et les matières. Avec
   Claude, l'outil `export_scene` et le format `dae` ; sinon Fichier › Exporter › Modèle 3D › COLLADA. Le fichier
   .obj fonctionne aussi : l'appli en déduit l'unité, pouces ou mètres, d'après la taille du bâtiment.
2. Dans l'appli : Paramétrage › Guest House · Administration › « Modèle 3D source (BIM) » ›
   **Importer SketchUp (.dae / .obj)**. Sélectionnez le .dae **avec ses textures** (.png / .jpg, à prendre ensemble
   dans le dossier d'export). Le modèle est converti en GLB dans le navigateur (`convertirSketchup.js`), puis
   enregistré.
3. Dans « Guest House · Modélisation », reliez chaque appartement / chambre à son objet (« Objet du modèle 3D » =
   le nom du groupe). La vue 3D colore alors les vrais volumes selon l'état réel des chambres.
