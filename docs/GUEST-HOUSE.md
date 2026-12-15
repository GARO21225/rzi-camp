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

## 7. BIM, IFC et technologies (audit)

| Option | Décision |
|---|---|
| Three.js | **Retenu** (MIT, ~160 Ko gzip, chargé seulement à l'ouverture de la vue 3D). Maquette « type BIM » générée depuis les données (`components/guesthouse/construireBim.js`) : dalles béton, façade vitrée, cloisons et portes, sols et mobilier symbolique selon le type de pièce, ombres portées, reflets (RoomEnvironment), coupe horizontale à 1,30 m en vue d'étage / éclatée, vue éclatée animée. |
| glTF / GLB | **Format d'affichage retenu** : un objet dont le nom = `ref_modele_3d` d'un appartement / d'une pièce devient cliquable et prend la couleur de son état réel. |
| IFC + That Open Engine (web-ifc) | Non embarqué : plusieurs Mo de WebAssembly pour un seul bâtiment. Un `.ifc` peut être déposé (conservé) ; il se convertit hors ligne en glTF avec **IfcConvert (IfcOpenShell)** ou **Blender + BlenderBIM/Bonsai**, en gardant les **GlobalId comme noms d'objets** → liaison directe avec `ref_modele_3d`. À réévaluer si le client fournit plusieurs maquettes IFC à mettre à jour souvent. |
| Blender | Préparation / reconstruction du modèle (export glTF). |
| Plans DWG / PDF | Sans modèle BIM : reconstruction par l'onglet Modélisation (cotes des plans), ou modélisation Blender à partir des plans puis export glTF. |
| PostGIS | Non nécessaire : un seul bâtiment, emprise en GeoJSON (même choix que la Carte SIG existante). Migration à envisager seulement pour des requêtes spatiales. |
| MapLibre / CesiumJS | Non retenus : Leaflet suffit pour positionner le bâtiment ; Cesium (globe 3D, ~3 Mo) n'apporte rien tant qu'il n'y a pas de terrain 3D à afficher. |

**Aucun modèle BIM réel n'est disponible à ce jour** : la vue 3D est générée à partir des données saisies (une
disposition automatique, signalée à l'écran, remplace la géométrie tant qu'elle n'est pas dessinée). Ce n'est pas un
modèle BIM géoréférencé tant que le client n'a pas transmis plans ou maquette.

Géoréférencement : le modèle garde son repère local (mètres) ; on stocke seulement la transformation (origine
lat/lon/altitude, rotation, `crs_modele`). Pas de reprojection des sommets → pas de décalage introduit par l'appli.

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
3. **Admin Camp** : a tous les droits d'administration du camp (via `is_staff`) ; une restriction plus fine de
   Paramétrage (ex. réglages globaux réservés au Super Admin) demandera de centraliser les ~250 contrôles « admin ».
4. Validation d'une demande d'hébergement « Guest House » par l'Admin GH lui-même (aujourd'hui : validation dans
   Demandes par l'admin du camp, attribution du logement dans Guest House).
5. Bâtiment Guest House sur la Carte SIG générale du camp (aujourd'hui : carte dédiée dans le module).
6. Altitude / terrain : affichage 3D sur fond de carte (Cesium) si un relief ou plusieurs bâtiments le justifient.
