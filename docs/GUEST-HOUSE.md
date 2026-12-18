# Extension Guest House — ROXGOLD SITELIFE (15/12/2026)

Extension de l'application existante : pas de deuxième application, pas de module refait.
Code : `backend/guesthouse/`, `frontend/src/pages/GuestHouse.jsx`, `frontend/src/components/guesthouse/`.

## 1. Audit initial (code lu, pas la documentation)

| Sujet | Ce qui existait déjà | Fichiers |
|---|---|---|
| Personnes / expatriés | `Personnel.est_expatrie` + `pays_origine` (déjà là, peu utilisés). Un compte = un `User` + `Profile` ; une fiche = `Personnel` (lien `user`). | `residences/models.py` |
| Demandes de voyage et de chambre | Modèle unique `Demande` (`type_demande` = voyage / reservation_residence / maintenance), données libres dans `donnees`, **historique `django-simple-history`**. Circuit : création → `valider` / `rejeter` / `proposer` (admin) → `accepter_proposition` / `refuser_proposition` / `annuler` (demandeur). La validation d'un voyage crée le `Voyage` (+ convoi). | `residences/views.py` (`DemandeViewSet`) |
| Modification d'une demande | **Aucun écran**, mais `PUT` / `PATCH` restaient ouverts (comportement par défaut de `ModelViewSet`) : le demandeur pouvait modifier une demande **déjà validée**, sans contrôle ni notification. C'est l'origine du « problème opérationnel » décrit. | idem |
| Voyages | `Voyage` (+ `EtapeVoyage` : vols, heure d'arrivée prévue, n° de vol), `statut_validation`, historique. Un non-admin ne modifie pas un voyage (403) : il passe par une demande. | `voyages/` |
| Rôles | `Profile.role` (codes de `RoleCustom`, configurables) ; le droit admin repose en pratique sur `User.is_staff` (≈ 250 contrôles). Menus par rôle : `RoleCustom.menu_pages`. | `accounts/`, `frontend/src/constants/roleNav.js` |
| Notifications | `SimpleNotification` (cloche, lu / non-lu) → push téléphone (web + natif) + copie WhatsApp **automatiquement** (signal). Lien ouvert = déduit du titre (`page_notification`). | `evenements/signals.py`, `accounts/notifications.py` |
| Traçabilité | `django-simple-history` sur Demande, Voyage, Batiment, Incident… | — |
| Maintenance | `maintenance.Incident`, rattaché à un lieu par le texte `residence` / `bloc` (pas de clé étrangère). | `maintenance/` |
| SIG / 3D | Leaflet (Carte SIG, GeoJSON en JSON dans PostgreSQL, pas de PostGIS). Aucune 3D. | `pages/MapPage.jsx` |

## 2. Architecture après extension

```
Super Admin (admins actuels)  ──► tout, dont Guest House
Admin Camp   (rôle admin_camp, is_staff)  ──► camp RZI-CAMP, pas Guest House, n'attribue pas les rôles d'administration
Admin Guest House (rôle admin_guesthouse, PAS is_staff) ──► module Guest House + voyages / hébergements de TOUS les expatriés

Expatrié ─► Demande (voyage : heure / lieu d'embarquement, vol, fuseau, durée ; hébergement : Camp ou Guest House)
            │ création / modification / annulation
            ├─► notification habituelle des admins du camp (inchangée ; + « ✏️ modifiée », « ❌ annulée »)
            └─► « 🏨 Guest House · … » aux Admin Guest House (sans doublon ; repli Super Admin si aucun)
Admin camp modifie / annule le Voyage d'un expatrié ─► « 🏨 Guest House · ⚠️ voyage modifié » (champs changés)

Bâtiment GH ─ Niveaux ─ Appartements ─ Pièces (types configurables)
     │            (métier : nom, capacité, équipements, état)   (géométrie : plan + lien objet 3D, API séparée)
     ├─ Occupations (séjours ; créées depuis une Demande ou à la main ; « préparé »)
     ├─ Maintenance : Incident.residence = code appartement / pièce (module existant)
     └─ Géoréférencement : origine lat/lon/altitude + rotation + emprise GeoJSON ; modèle glTF/GLB/IFC importé
```

### Ce qui a été réutilisé
Demande (et son historique) pour voyages et hébergements ; SimpleNotification (cloche + push + WhatsApp) ;
`comptes_admin()` ; contrôles existants (date passée, 48 h, droit mobilité, jours de circulation) appliqués aussi à la
modification ; Incident pour la maintenance ; simple-history pour l'historique des espaces ; Leaflet pour le SIG.

### Ce qui est nouveau (strictement nécessaire)
- `accounts/perimetres.py` : règles Super Admin / Admin Camp / Admin Guest House.
- App `guesthouse` : modèles du jumeau numérique, occupations, API, tableau de bord, notifications ciblées, calcul
  d'heure d'arrivée (`horaires.py`, fuseaux IANA).
- `DemandeViewSet.update` : modification encadrée (seulement « en attente » / « proposition », mêmes règles qu'à la
  création, notification). Une demande déjà traitée n'est plus modifiable par l'API.

## 3. Modèle de données (`backend/guesthouse/models.py`)

| Modèle | Champs principaux |
|---|---|
| `BatimentGH` | code (unique), nom, nb_niveaux_prevus (6), latitude, longitude, altitude_m, rotation_deg, largeur_m, profondeur_m, emprise_geojson, crs_modele, modele_3d (+ format), actif |
| `NiveauGH` | batiment, numero (unique par bâtiment), nom, altitude_m, hauteur_m |
| `TypePieceGH` | code, label, icône, couleur, est_chambre, actif — configurable (Salon, Chambre, Cuisine, Salle de bains, Toilettes, Bureau fournis) |
| `AppartementGH` | niveau, code (unique, = identifiant maintenance), nom, surface_m2, description, equipements, etat (disponible / maintenance / hors_service), **geometrie**, **ref_modele_3d**, actif |
| `PieceGH` | appartement, type_piece, code (unique, distinct des codes d'appartement), nom, surface_m2, description, equipements, etat, **geometrie**, **ref_modele_3d**, actif |
| `OccupationGH` | piece (**chambre obligatoire**), appartement (déduit de la chambre), personnel, occupant_nom, demande, date_arrivee, date_depart, statut (prévue / en cours / terminée / annulée), preparee (+ date, par), notes |

Tous historisés (`django-simple-history`). Suppression : un espace ayant des séjours ou des interventions de
maintenance est **retiré du parc** (`actif = False`), jamais effacé ; un niveau qui contient des appartements ne se
supprime pas (409) ; un séjour « supprimé » est annulé.

**On ne loge que dans les chambres, une personne par chambre** : capacité d'un appartement = nombre de chambres
actives (calculée, jamais saisie) ; un séjour porte toujours sur une chambre ; deux séjours ne se chevauchent pas
dans la même chambre.

État affiché (`guesthouse/etats.py`, calculé, jamais stocké ni simulé) — chambre : hors service > maintenance
(état saisi ou incident ouvert) > occupée > réservée > disponible ; appartement : d'après ses chambres (toutes
occupées = occupé, une partie = partiellement occupé, sinon réservé / disponible), sauf maintenance / hors service.

## 4. Migrations

| Migration | Contenu |
|---|---|
| `accounts 0022_roles_perimetres` | Rôles `admin_camp`, `admin_guesthouse` ; libellé « Administrateur » → « Super Admin » (données seulement) |
| `guesthouse 0001_initial` | Tables Guest House + tables d'historique |
| `guesthouse 0002_types_pieces` | Types de pièces cités par le cahier des charges (modifiables) |

Aucune modification de table existante. `tzdata` ajouté à `requirements.txt` (fuseaux horaires dans l'image slim).

## 5. API (`/api/guesthouse/`, Super Admin + Admin Guest House)

`tableau/` · `personnes/?q=` · `demandes/<id>/attribuer/` · `batiments/` (+ `maquette/`, `geometrie/`, `modele/`) ·
`niveaux/` · `appartements/` (+ `fiche/`, `geometrie/`, `reactiver/`) · `pieces/` (idem) · `types-pieces/` ·
`occupations/` (+ `preparee/`). Côté demandes : `PATCH /api/demandes/<id>/`.

## 6. Interface

Menu « 🏨 Guest House » (Super Admin, Admin Guest House ; jamais l'Admin Camp) — page en 5 onglets :
**Supervision** (nouvelles demandes, modifications tracées, voyages des expatriés avec heure d'arrivée estimée,
hébergements à attribuer, préparatifs « ✅ Prêt », arrivées / départs), **Bâtiment 3D** (vue globale, vue éclatée,
niveaux masquables, étage, intérieur ; clic → fiche réelle), **Administration** (niveaux, appartements, pièces, types,
séjours, import du modèle), **Modélisation** (plan 2D : glisser / redimensionner, cotes exactes, lien objet 3D),
**Carte SIG** (position, emprise, ouverture du BIM). Demandes : bouton « ✏️ Modifier » tant que la demande n'est
pas traitée ; bloc « ✈️ Embarquement » et choix Camp / Guest House pour un expatrié.

## 7. BIM, IFC, rendu et technologies (audit)

| Option | Décision |
|---|---|
| Three.js 0.187 | **Retenu** (MIT), chargé seulement à l'ouverture de la vue 3D. Maquette « type BIM » générée depuis les données (`construireBim.js`) : dalles, façade vitrée, cloisons et portes, sols et mobilier symbolique selon le type de pièce, textures procédurales (parquet, carrelage, enduit, béton, dallage, herbe — `texturesBim.js`, UV en mètres), ombres, reflets, ciel, coupe à 1,30 m, vue éclatée animée. |
| **Rendu photoréaliste** | **Retenu** : bouton « 📸 Rendu photoréaliste » = lancer de rayons progressif (`three-gpu-pathtracer`, MIT) — lumière réelle, ombres douces, reflets ; l'image s'affine à chaque passe, « 💾 Image » l'enregistre en PNG. Chargé seulement au clic. |
| **IFC** | **Converti dans l'appli, au moment de l'import** (`convertirIfc.js`, web-ifc / That Open, MPL-2.0, chargé seulement à l'import d'un .ifc) → GLB enregistré sur le serveur ; chaque élément porte son **GlobalId** comme nom → reliable à un appartement / une pièce (« Objet du modèle 3D », onglet Modélisation). Testé sur un IFC4 (dalle + mur) : 2 éléments, GlobalId conservés. Aucun logiciel à installer. |
| glTF / GLB | Importés tels quels (export Blender, SketchUp, Revit via plug-in…). |
| Blender | Pour retoucher ou reconstruire un modèle à partir de plans, puis export GLB. |
| Plans DWG / PDF | Sans modèle BIM : reconstruction par l'onglet Modélisation (cotes des plans), ou Blender. |
| PostGIS | Non nécessaire : un seul bâtiment, emprise GeoJSON (comme la Carte SIG existante). |
| MapLibre / CesiumJS | Non retenus : Leaflet suffit (bâtiment visible aussi sur la Carte SIG générale pour le Super Admin / l'Admin GH). |

### Présentation « maquette BIM en coupe » (par défaut)
Rendu blanc d'architecte sur fond bleu nuit : façade avant **ouverte** (les deux côtés vus par la caméra), garde-corps
vitrés, bandeaux lumineux sous les dalles (halo), cloisons tournées vers la caméra coupées à 1,10 m et murs du fond
pleine hauteur → chaque étage montre ses pièces meublées ; **panneau de données** par niveau (chambres libres /
occupées / réservées / en maintenance — chiffres RÉELS de la maquette) ; occlusion ambiante + halo sur ordinateur
(post-traitement coupé sur téléphone). Bascule « 🏛️ Maquette / 🎨 Matières », « ✂️ Façade ouverte »,
« 📊 Données par niveau ». La vue éclatée garde tout cela.

### Pourquoi ce n'est pas « Lumion / 3ds Max »
Lumion, 3ds Max + V-Ray / Corona calculent une image **hors ligne** (secondes à minutes par image, carte
graphique de station de travail), avec des **modèles détaillés et des matériaux photo** (textures scannées,
végétation, mobilier de bibliothèque) préparés à la main par un infographiste. Ici : rendu **temps réel**
dans un navigateur, sur téléphone comme sur PC, à partir des **seules données saisies** (pas de modèle
d'architecte, pas de textures réelles). Le bouton « Rendu photoréaliste » utilise le même principe que ces
logiciels (lancer de rayons) ; le niveau visuel final dépendra surtout du **modèle fourni** : un IFC / GLB
détaillé du client, ou un modèle retravaillé dans Blender, s'affiche et se rend avec ses propres matériaux.

## 7 bis. Transit et Guest House complète (15/12/2026)

- **Transit** : dans une demande de VOYAGE, l'expatrié coche « 🏨 Je passe par la Guest House » (vers l'aéroport
  ou le camp) + dates d'arrivée / de départ à la Guest House (sans départ : une nuit). Stocké dans
  `Demande.donnees` (`transit_guesthouse`, `gh_arrivee`, `gh_depart`) — pas de nouveau circuit. L'Admin GH
  est prévenu (« transit Guest House — chambre à prévoir ») ; la demande apparaît dans « Hébergements à
  prévoir ». Attribuer une chambre à un transit NE valide PAS le voyage (il garde sa validation par le
  Centre de mobilité) ; le voyageur est prévenu de sa chambre. Dates contrôlées (pas dans le passé,
  départ ≥ arrivée) ; changement de ces dates = notification « modifiée ».
- **Guest House complète** : « Loger » cherche les chambres RÉELLEMENT libres sur les dates
  (`/api/guesthouse/chambres-libres/`). Aucune → solution « 🏨 Hébergé à l'hôtel » (nom, adresse) ou
  « 🏠 Se loge par ses propres moyens » (`/api/guesthouse/demandes/<id>/hors-guest-house/`, modèle
  `HebergementExterneGH`, migration `guesthouse 0003`). La personne est prévenue ; une demande
  d'hébergement en attente est traitée avec cette solution ; annuler la demande annule aussi la solution.

## 8. Tests

`backend/guesthouse/tests.py` (24 tests) : notification à l'Admin GH à la création d'une demande de voyage /
d'hébergement d'un expatrié, à la modification des dates et de l'heure d'embarquement, à l'annulation ;
pas de notification pour un non-expatrié ; Admin Camp jamais destinataire ; Super Admin sans doublon ; repli si aucun
Admin GH ; demande traitée non modifiable ; règle des 48 h appliquée à la modification ; voyage modifié / annulé par
l'admin → notification ; voyage rapproché signalé ; accès au module par profil ; seul le Super Admin attribue les
rôles d'administration ; `is_staff` pour Admin Camp, pas pour Admin GH ; CRUD appartement / pièces ; géométrie
séparée du métier ; états réels (occupé, maintenance par incident) ; pas de surréservation ; suppression logique ;
attribution depuis une demande puis annulation ; géoréférencement ; heure d'arrivée avec fuseaux.
Frontend : `utils/guestHouse3d.test.js`, `utils/horairesVoyage.test.js`. Suite complète : backend + vitest + build.

## 9. Reste à développer

1. **Données réelles** : bâtiment, niveaux, appartements et pièces à saisir d'après les plans du client (rien n'est inventé).
2. **Modèle BIM** : convertir l'IFC du client en glTF (GlobalId conservés) ou reconstruire depuis les plans.
3. ~~Admin Camp~~ — fait : rôles et accès (Paramétrage → Rôles) réservés au Super Admin, attribution des rôles
   d'administration aussi. Le reste de l'administration du camp lui reste ouvert (c'est son périmètre).
4. ~~Validation par l'Admin GH~~ — fait : « Attribuer » une chambre VALIDE la demande (statut, traité par,
   notification) ; « Refuser » avec motif obligatoire.
5. ~~Carte SIG générale~~ — fait : emprise + 🏨, clic → module Guest House.
6. Altitude / terrain : affichage 3D sur fond de carte (Cesium) si un relief ou plusieurs bâtiments le justifient.

## Design de la page (16/12/2026, skill ui-ux-pro-max)

- En-tête sombre : nom du bâtiment + **taux d'occupation des chambres** calculé sur la maquette réelle (`syntheseChambres` : occupées / réservées / libres / indisponibles), barre empilée avec description pour lecteur d'écran.
- Onglets = contrôle segmenté conforme WAI-ARIA (`tablist` / `tab` / `tabpanel`, flèches ← →, Début / Fin).
- Tuiles de supervision = boutons qui font défiler jusqu'à la liste détaillée (bordure de couleur, chiffre grisé à 0) ; listes = `section` titrées avec un compteur en pastille.
- Fenêtres « Loger » / « Refuser » = composant `Fenetre` (`role="dialog"`, Échap ferme, focus placé dans la fenêtre, bouton ✕).
- Styles de page (`STYLES_PAGE`) : anneau de focus au clavier, survol seulement à la souris, cibles ≥ 44 px et champs en 16 px au doigt (pas de zoom iPhone), animations coupées par `prefers-reduced-motion`. Texte secondaire en `#64748b` minimum (`#94a3b8` = contraste insuffisant).
- Volontairement NON repris des recommandations du skill : police Fira et palette indigo (le projet garde IBM Plex / Inter et son bleu `#1e3a8a`), remplacement des emojis par des icônes SVG (convention de toute l'appli).
- **Bâtiment 3D (16/12/2026)** : visionneuse dans une carte — fil d'Ariane « Bâtiment › Niveau › Appartement » (remplace les 3 boutons de mode), réglages en puces à bascule (`aria-pressed`) au lieu de cases à cocher, vue éclatée avec sa valeur en %, consigne de manipulation sous la vue (`aria-live`) ; panneau latéral (à droite à partir de 1100 px, dessous sinon) : niveaux du haut vers le bas avec 👁️ masquer (niveau masqué barré, « Tout afficher ») + légende des appartements avec compteurs. Sur téléphone, les réglages tiennent sur une ligne qui défile au doigt et le bouton photo n'affiche que 📸, pour garder la 3D à l'écran.

## Admin Guest House = administrateur (16/12/2026, retours d'Edgar)

- **Accueil** : tableau de bord d'administrateur (la supervision Guest House sur « / »), plus jamais l'accueil résident / agent (`RoleHome`, `AccueilSelonRole` dans `App.jsx`) ; menu d'admin sans pages de résident (`buildNav`), barre du bas Accueil · Guest House · Demandes · Bar · Maintenance.
- **Bar (warehouse)** : administré comme par un admin (`restauration/views._profil_bar` → « admin » : catalogue, prix, stock, analyses, bons de caisse).
- **Paramétrage** : modifiable (`accounts/perimetres.est_admin_parametrage` / `EstAdminParametrage` : paramètres, groupes de diffusion, rapports par email, départements & sous-traitants, JMP, catégories de plaintes, questions d'avis) ; « Rôles & Accès » reste au Super Admin.
- **Maintenance par périmètre** (`perimetre_maintenance`, `administre_incident`) : Admin GH = incidents dont la résidence est un code d'appartement / de pièce Guest House (+ ceux qu'il a déclarés / qui lui sont assignés), il les assigne et les gère ; Admin Camp = tout SAUF la Guest House ; Super Admin = tout. Appliqué à la liste, aux statistiques SQL (`_portee_sql`), à la liste SLA, aux actions (assigner, retirer, modifier, annuler, actions en masse).
- **Menu en base** : migration `accounts 0023` met à jour le menu du rôle (`RoleCustom.menu_pages`) s'il n'a pas été personnalisé.
- **Rendu photoréaliste** : faisait planter la page (compilation du shader bloquante + carte graphique saturée → perte du contexte WebGL). Désormais : `renderer.debug.checkShaderErrors = false` (compilation en parallèle), structure d'accélération dans un worker (`setSceneAsync` + `GenerateMeshBVHWorker`), charge réduite (tuiles 3×3, résolution 75 %, 4 rebonds), toute erreur ou perte de contexte arrête le rendu proprement ; bouton désactivé sur téléphone / tablette tactile < 1024 px et appareils < 4 Go de mémoire.
- **Tailles vérifiées** (skill ui-ux-pro-max : 375 / 768 / 1024 / 1440 px) : accueil, Guest House, Bâtiment 3D, Bar, Maintenance, Paramétrage, sans débordement ; en-tête compact sur tablette (« Déconnexion » sortait de l'écran).

- **Carte SIG et Paramétrage DANS la Guest House (16/12/2026, 2e retour d'Edgar)** : les entrées du menu « Carte SIG » et « Paramétrage » de l'Admin GH ouvrent `/guesthouse?onglet=carte` (carte du bâtiment Guest House, pas celle du camp) et `/guesthouse?onglet=parametres` (Paramétrage complet, sans « Induction du Camp ») ; l'onglet est dans l'adresse (`useSearchParams`). Un menu en base qui liste `/carte` / `/parametrage` est converti (`buildNav`) ; `/carte` tapé à la main renvoie à l'accueil. Entrée de menu active : `entreeActive` (Layout) tient compte de `?onglet=`.
- **Pas d'induction Camp pour l'Admin GH** : `/api/induction-camp/statut/` renvoie `requise: false` (avant, il pouvait être renvoyé de force sur l'induction), ni dans son menu ni dans son Paramétrage.

- **Menu = même arborescence que le menu admin du camp (16/12/2026, 3e retour d'Edgar : « tout est éparpillé or c'est la même chose »)** : `menuAdminGuestHouse` (`constants/roleNav.js`) part de `ROLE_NAV.admin` — mêmes groupes, libellés et ordre — et ne garde que ses pages : Dashboard, Carte GIS (→ carte de la Guest House), Hébergement & Mobilité › Guest House, Services aux Résidents › Bar & Boutique, Exploitation › Maintenance / SOS / Événements / Demandes, Système › Paramétrage (`/parametrage`, comme le camp, sans « Induction du Camp ») / Guides. L'onglet « Paramètres » ajouté dans la page Guest House est retiré (doublon).
- **Personnel (16/12/2026, Edgar : « il doit pouvoir voir le personnel et créer »)** : « Personnel & Conformité › Personnel » dans son menu (migration `accounts 0024` pour le menu en base). Il voit, crée et modifie les fiches, exporte / importe en CSV, crée des badges QR en masse (`PersonnelViewSet._gere_fiches`) ; la suppression d'une fiche et l'attribution des rôles d'administration restent aux admins / Super Admin.
- **Bar = son entrepôt (warehouse)** : il administre « Bar & Boutique » comme un admin — catalogue et prix, Gestion Stock (entrées / sorties), Analyses, Bons de caisse (`restauration/views._profil_bar`).
- **Tableau de bord ≠ Guest House (16/12/2026, Edgar : « tout est mélangé »)** : « Dashboard » (`/`) = `TableauBordGuestHouse` (`pages/GuestHouse.jsx`, export nommé, lazy) : occupation des chambres, cartes Maintenance Guest House (ouvertes / SLA dépassé / critiques, `/api/incidents/stats-sql/` déjà filtré par périmètre) et Bar & Boutique (entrepôt : articles, rupture, stock faible ≤ seuil 5) qui ouvrent leur module, puis la supervision (demandes, préparatifs, voyages, « Loger », « Prêt »). La page Guest House de l'Admin GH ne garde que le bâtiment : 3D, Administration, Modélisation, Carte SIG (le Super Admin garde aussi l'onglet Supervision).
- **Paramétrage resserré pour l'Admin GH** : seulement Départements & sous-traitants, Motif / Objet (mobilité), Groupes de diffusion, Badges QR — Personnel, Catalogue Boutique (`ONGLETS_ADMIN_GH`, `pages/Parametrage.jsx`) ; le reste (Général & SLA, Rôles, Apparence, JMP, Plaintes, Induction, Rapports, Avis restauration) concerne le camp.

## Admin Guest House — 4e série de retours (16/12/2026)

- **Warehouse = le bar** : libellé « 🏬 Warehouse (Bar & Boutique) » pour lui (menu, barre du bas, titre, tableau de bord). **Suivi des mouvements** : modèle `restauration.MouvementStock` (migration `restauration 0017`) — une ligne par vente, entrée, sortie, correction d'inventaire (stock avant / après, qui, motif), écrite par `restauration/stock.enregistrer_mouvement` (vente, `ajuster_stock`, création / modification d'article ; jamais bloquant) ; `/api/boutique/articles/mouvements/` (période, type, article, totaux) ; onglet « 🔁 Suivi des mouvements » (`components/MouvementsStock.jsx`, export CSV) pour admin et gérant.
- **Résidences** (Hébergement & Mobilité, comme le camp) : `/residences` → `ResidencesGuestHouse` pour l'Admin GH — les chambres créées dans le BIM, état réel du jour (`guesthouse/etats.chambres_avec_etat`, même règle que la 3D), occupant, prochaine arrivée, pannes ; `/api/guesthouse/residences/`.
- **Rapports** (Pilotage & Analyse) : `/rapports` → `RapportsGuestHouse` : rapport Guest House seulement (`guesthouse/rapport.section_guesthouse` : occupation, séjours / nuitées, demandes et voyages des expatriés, maintenance GH, warehouse), période 7 / 30 / 90 j ou dates, impression ; **rapports automatiques** : type `guesthouse` dans `accounts/rapports_email` (option `gh_jours`), l'Admin GH ne voit / crée que ce type (`RapportPlanifieViewSet._admin_gh`). Menu en base : `accounts 0025`.
- **SOS** : même console que le camp (alertes + carte), limitée aux SOS des expatriés et des personnes logées à la Guest House (`evenements/sos_views._q_guesthouse`) ; il en est prévenu, peut les prendre en charge / clore, pas ceux du camp.
- **Demandes** : vue de gestion limitée aux voyages des expatriés et aux demandes d'hébergement à la Guest House (`DemandeViewSet.get_queryset`) ; il loge / refuse depuis son tableau de bord (« 🏨 Loger / refuser »), les voyages restent validés par l'admin du camp. Le tableau de bord ne compte plus les demandes d'hébergement au CAMP.
- **Maintenance** : lieux proposés = codes des appartements / pièces Guest House (plus les résidences ni les infrastructures du camp) ; onglet Assignations (charge du camp) masqué.
- **Paramétrage** : modifications réservées au **Super Admin** (`est_admin_parametrage` = `est_super_admin`) ; l'Admin GH voit ses 5 onglets en lecture seule, sauf le catalogue de son entrepôt.
- Bug corrigé au passage : cloche — les notifications d'ÉVÉNEMENT n'étaient jamais comptées (`compteur` filtrait une liste déjà coupée → erreur avalée).
- **Menu complet (16/12/2026, 5e retour)** : même arborescence que le camp — Dashboard, Carte GIS · Personnel & Conformité (Personnel, Annuaire) · Hébergement & Mobilité (Résidences, Guest House) · Services (Warehouse) · Exploitation (Maintenance, SOS, Événements, Demandes) · Pilotage & Analyse (Rapports, **Historique**) · Système (Paramétrage, Guides). Non repris (camp seulement) : Présences, Induction QHSE / Camp, EPI, Centre de mobilité, Ma conduite, Restauration, Réservations, Plaintes, Analytics, Audit, Assistant, Diagnostic. Menu en base : `accounts 0026`.
- **Historique Guest House** : `/historique` → `HistoriqueGuestHouse` (`/api/guesthouse/historique/` : séjours terminés, hors Guest House, demandes traitées, voyages des expatriés, pannes clôturées ; période, filtre, export CSV).
- **Voyages** : l'Admin GH voit ceux de tous les expatriés (`VoyageViewSet.get_queryset`).
- **Paramétrage** : modifiable par le Super Admin ET l'Admin Camp (`est_admin_parametrage` = `est_admin`) ; l'Admin GH le lit.
- **Vue « 📷 Photo » par défaut (16/12/2026, Edgar : « rendu comme une photo » + « état des chambres par appartement et étage »)** : ciel réel HDRI (Poly Haven, CC0, paquet `@pmndrs/assets` 1.7.0, seul `hdri/sky.exr` est embarqué ≈ 140 Ko, chargé à l'ouverture de la 3D) comme fond ET éclairage (EXRLoader en flottants + PMREM), rendu AgX. Boutons « 📷 Photo / 🏛️ Maquette / 🎨 Matières ». En vue d'étage : sol de chaque CHAMBRE entièrement teinté de son état + pastille « code · état » ; pastille par appartement « A201 · 1/4 libre(s) » au bord avant. Étiquettes (texte blanc sur la couleur de l'état) et panneaux de niveau (verre sombre) sont sur le **calque 1**, dessinés APRÈS le post-traitement (`rendre()` : sinon l'occlusion ambiante et le bloom les rendaient illisibles) — la caméra doit garder `layers.enableAll()` pour le rendu sans post-traitement (téléphone / tablette).
- **Réorganisation (16/12/2026, Edgar)** : la page Guest House n'a plus d'onglets — « 🏢 Bâtiment 3D » puis « 📍 Plan de situation » (carte) l'un sous l'autre (+ Supervision dessous pour le Super Admin ; l'Admin GH l'a sur son tableau de bord). **Administration** et **Modélisation** sont dans Paramétrage (`?onglet=gh-admin` / `gh-modelisation`, composant `ParametrageGuestHouse` de `pages/GuestHouse.jsx`, chargement partagé `useDonneesGuestHouse`), visibles par tout compte qui a `accesGuestHouse`. Menu de l'Admin GH : « Carte GIS » renommé **« 🏙️ Jumeau numérique »** (→ `/guesthouse`), l'entrée « Guest House » (doublon) retirée. **L'Admin GH MODIFIE les onglets de Paramétrage qu'il voit** (« je t'ai dit que les admin guest house peuvent modifier ») : `accounts/perimetres.peut_modifier_referentiels` (départements & sociétés, groupes de diffusion) + `CLES_PARAMETRES_ADMIN_GH` (`mobilite_motifs`) pour `/api/parametres/sauver/` ; réglages généraux, secrets et Rôles & Accès restent au Super Admin (Admin Camp hors rôles).
- **Centre de Mobilité + Plaintes pour l'Admin GH (16/12/2026, Edgar : « Mobilité et Plaintes »)** — menu `accounts 0027`. **Mobilité** (`voyages/views.py`, helpers `_est_admin_gh`, `_gere_personnel`, `_gere_voyage`, `_filtre_voyages_perimetre`) : voyages des expatriés (lecture + valider, refuser, modifier, partir, revenir, annuler, supprimer, changer de véhicule / convoi, créer un voyage individuel pour un expatrié) ; convois (`rotations`) = seulement ceux qui transportent un expatrié, passagers listés = les expatriés (places calculées sur tout le convoi) ; créer / modifier / faire partir / clôturer / supprimer un CONVOI, JMP = administration du camp. Corrigé au passage : `rappels_rotation` et `demandes_a_organiser` renvoyaient les noms de tout le camp à n'importe quel compte. Écran `MissionControl.jsx` : `gere` (voyage) vs `isAdmin` (convoi), personnes proposées = expatriés. **Plaintes** (`PlainteViewSet._perimetre`, `perimetres.q_personnel_guesthouse`) : plaintes des expatriés / logés Guest House (liste, tableau de bord, dépôt pour un occupant) ; l'Admin GH est prévenu des plaintes de son périmètre. Tests `guesthouse.tests.MobilitePlaintesAdminGHTests`.
- **Suite de la réunion Roxgold Site Life (17/12/2026)** :
  - **3 types de résidents** : `OccupationGH.type_resident` = `transitoire` / `semi_resident` / `permanent` (vide = non précisé), migration `guesthouse 0004`. Simple classement saisi par l'Admin GH (formulaire « ＋ Séjour », fenêtre « Loger », liste des résidents) : AUCUNE durée ni règle n'y est attachée (rien n'a été défini — ne pas en inventer).
  - **Dates de départ de tous les résidents** : `/api/guesthouse/residents/?type=` (séjours en cours + prévus, départ le plus proche d'abord, sans date à la fin, comptes par type) → carte « 🛏️ Résidents et dates de départ » (`ResidentsDeparts`, tableau de bord de l'Admin GH + page Guest House du Super Admin) : filtre par type, type et date de départ modifiables sur place, échéance (dépassé / aujourd'hui / dans N j / à renseigner), export CSV ; cartes sur téléphone.
  - **Import de la liste des chambres** (Paramétrage → Guest House · Administration) : `POST /api/guesthouse/batiments/<id>/import-chambres/` (`guesthouse/import_chambres.py`) — colonnes Résidence, Étage, Chambre (+ Nom), CSV ou Excel (`guesthouse/import_tableau.py`, en-têtes reconnus sans accents / casse, synonymes). Aperçu puis import TOUT OU RIEN ; crée niveaux / appartements / chambres manquants, ne modifie ni ne supprime rien ; code chambre = Résidence-Chambre (sauf si la chambre commence déjà par la résidence).
  - **Import de la liste des achats** (Warehouse → Suivi des mouvements) : `POST /api/boutique/articles/import-achats/` (`restauration/import_achats.py`, admin / gérant du bar) — colonnes Article, Quantité (+ Prix d'achat, Fournisseur, Date, Référence, Catégorie, Unité). Chaque ligne = entrée de stock (`F('stock')` + `MouvementStock`) ; le prix d'achat va dans le motif, JAMAIS dans le prix de vente ; article inconnu créé HORS VENTE (actif = non, prix 0). Tout ou rien. Composant d'import commun `components/ImportTableau.jsx` (aperçu, erreurs par ligne, modèle CSV). Tests `guesthouse.tests.ReunionGuestHouseTests`.
- **Modèle SketchUp (18/12/2026, Edgar : « utilise sketchup-mcp »)** : sketchup-mcp pilote SketchUp sur un PC (pas sur le serveur) — procédure dans `docs/SKETCHUP-MCP.md`. L'appli importe désormais les exports SketchUp **.dae** (conseillé) et **.obj** (+ .mtl, textures choisies en même temps) : `components/guesthouse/convertirSketchup.js` les convertit en GLB dans le navigateur (unités et axe Z de SketchUp gérés ; OBJ sans unité : > 150 unités = pouces), noms des groupes / composants conservés → à nommer avec le code de l'espace (A101, A101-2) pour la liaison « Objet du modèle 3D ». Test `convertirSketchup.test.js`.
- **Warehouse de la Guest House SÉPARÉ du bar du camp (18/12/2026, Edgar : « le warehouse n'a pas la même configuration que le camp » → choix « entrepôt de stock »)** : modèles `ArticleStockGH` (catégorie libre + suggestions, unité, référence, seuil d'alerte, stock) et `MouvementStockGH` (entrée / sortie / correction d'inventaire, motif, prix d'achat, fournisseur, référence, destination, avant / après, par), migration `guesthouse 0005`. Le stock ne change QUE par `guesthouse/warehouse.enregistrer` (ligne verrouillée `select_for_update`) ; sortie au-delà du stock REFUSÉE (corriger l'inventaire d'abord) ; article avec historique = retiré, jamais effacé. API `/api/guesthouse/warehouse/articles/` (+ `mouvement`, `categories`, `import-achats`) et `/api/guesthouse/warehouse/mouvements/` (accès Guest House). Page `/warehouse` (`pages/WarehouseGuestHouse.jsx`, lazy : Stock / Mouvements / Importer des achats). Ni caisse ni bons de caisse. L'Admin GH n'administre PLUS le bar du camp (`_profil_bar` → client ; onglet Paramétrage « Catalogue Boutique » retiré) ; son menu « 🏬 Warehouse » (clé `/boutique` des menus en base) ouvre `/warehouse` ; tableau de bord et rapport Guest House lisent ce warehouse. Tests `WarehouseGuestHouseTests`.
- **Visite 3D à hauteur d'homme (18/12/2026, Edgar : « commence la visite »)** : bouton « 🚶 Visite 3D » / « Visiter A101 » de Bâtiment 3D → `Vue3DGuestHouse` prop `visite` : l'étage visité meublé, murs pleine hauteur, les autres niveaux en volume, toiture ; départ juste après la porte de l'appartement choisi (sinon le 1er de l'étage). Caméra première personne (champ 72°, yeux à 1,65 m), clavier Z Q S D / W A S D / flèches (Maj = plus vite), glisser = regarder, joystick tactile sur téléphone, ⬆️ / ⬇️ Étage, plein écran, « ✕ Quitter la visite ». Murs / meubles / garde-corps arrêtent la marche (rayon horizontal à 1,1 m), sol suivi par un rayon vertical (marche ≤ 45 cm, pas de chute > 1,6 m : on ne tombe pas d'un balcon) ; lumière d'ambiance + lampe qui suit le visiteur, seulement en visite. Fonctionne aussi dans un modèle importé (départ au centre, premier plancher). Calculs purs `components/guesthouse/visite.js` (+ `visite.test.js`).
- **Modèle SketchUp .skp** : format binaire fermé (`model.dat`), illisible hors de SketchUp → exporter en **.dae** (couleurs, textures, noms) ou en **.stl** (SketchUp pour le Web gratuit : forme seule, enduit clair uniforme), tous deux convertis par `convertirSketchup.js`.
