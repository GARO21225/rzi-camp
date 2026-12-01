# CLAUDE.md — Roxgold SiteLife ERP

Ce fichier est le point d'entrée pour toute instance de Claude qui reprend ce projet. Lis-le avant de toucher au code.

## C'est quoi

ERP de gestion d'un camp minier résidentiel (Roxgold Sango, Côte d'Ivoire). Django REST + React/Vite. Déployé sur Render (deux services séparés : backend et frontend).

## Stack exacte

| Couche | Techno | Détail |
|---|---|---|
| Backend | Django 4.2 + DRF | servi en **ASGI via Daphne**, pas WSGI/gunicorn |
| DB | PostgreSQL | sur Render |
| Auth | JWT (`rest_framework_simplejwt`) via une vue **custom** `custom_login`, pas `TokenObtainPairView` directement |
| Temps réel | Django Channels | WebSocket sur `/ws/notifications/` |
| Frontend | React 18 + Vite | pas Next.js malgré ce qui a pu être dit ailleurs — c'est du Vite SPA classique |
| Routing | react-router-dom | toutes les pages doivent être lazy-loaded (voir section Perf) |
| State | Zustand (`src/store.js`) | pas Redux |
| Cartes | Leaflet + react-leaflet | chargé en chunk séparé `map` |
| Styles | CSS-in-JS inline (`style={{...}}`) partout + `index.css` pour le global | **pas de Tailwind, pas de CSS modules** malgré des demandes passées mentionnant Tailwind/shadcn — le projet n'utilise ni l'un ni l'autre en pratique |

## Démarrage local

```bash
# Backend
cd backend
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver        # OU pour tester l'ASGI réel: daphne -b 0.0.0.0 -p 8000 rzi_camp.asgi:application

# Frontend
cd frontend
npm install
npm run dev
```

## Déploiement

- **Backend** : Render Web Service, `Procfile` → `daphne -b 0.0.0.0 -p $PORT rzi_camp.asgi:application`. Le `release:` phase lance `migrate` puis `seed_db` (tolérant aux erreurs, ne bloque jamais le déploiement).
- **Frontend** : Render Static Site, build = `vite build`, rootDir = `frontend`.
- **Après tout déploiement touchant le schéma DB** : aller sur `/api/setup-db/` (GET) pour exécuter les `ALTER TABLE` manuels — voir section "Pièges connus" ci-dessous.

## Règles non négociables avant de pousser du code

0. **Toujours fusionner dans `main` après chaque lot de corrections** (demande explicite d'Edgar) : la production est déployée depuis `main`. Pousser la branche de travail, ouvrir/mettre à jour la PR, puis la fusionner dans `main` une fois le build et les tests validés.

1. **Toujours valider le build avant de push.** `cd frontend && rm -rf dist/ && npm run build`. Zéro tolérance pour une erreur esbuild. Un warning n'est pas bloquant mais doit être lu.
2. **Toute nouvelle page = lazy-loaded.** Jamais `import X from './pages/X'` en haut de `App.jsx`. Toujours `const X = lazy(() => import('./pages/X'))` + wrapper `<Suspense>` autour de la route. Un import statique fait gonfler le bundle principal et ralentit le premier chargement pour tout le monde, même ceux qui ne visitent jamais cette page. (C'était la cause #1 de la lenteur signalée — voir Journal d'erreurs.)
3. **Jamais de composant `lazy()` rendu sans `<Suspense>` parent.** React lève une erreur non catchée → page blanche totale, pas juste sur le composant concerné. Si une page est rendue via une fonction intermédiaire (ex: `RoleHome()`), vérifier que le `<Suspense>` est bien à l'intérieur de cette fonction, pas seulement dans la route.
4. **Toujours déclarer un `useState` avant de l'utiliser dans le JSX.** Un état référencé sans déclaration ne plante pas à la compilation (JS le tolère comme variable globale undefined côté lecture du JSX généré), mais plante au runtime → page blanche silencieuse.
5. **Un seul attribut par nom sur un élément JSX.** `<div style={{...}} onClick={...} style={{...}}>` compile parfois mais le comportement runtime est imprévisible. Toujours fusionner.
6. **CORS ne fonctionne PAS automatiquement avec Daphne/ASGI.** `django-cors-headers` est fait pour WSGI. Le projet a un middleware CORS maison dans `backend/rzi_camp/asgi.py` (classe `CORSMiddleware`) qui injecte les headers sur **toutes** les réponses, y compris les 500. Si une erreur CORS apparaît dans la console malgré `CORS_ALLOW_ALL_ORIGINS = True` dans `settings.py`, le problème n'est presque jamais dans `settings.py` — il est dans `asgi.py` ou dans une exception non catchée qui empêche le middleware de s'exécuter.
7. **Toute vue avec `@api_view` doit avoir le décorateur collé directement à la fonction, sans ligne vide entre les deux.** Une ligne vide entre `@api_view(...)` et `def ma_vue(...)` fait que le décorateur ne s'applique à rien — `request.data` n'existe alors plus (c'est un `HttpRequest` Django brut, pas un `Request` DRF) → `AttributeError` → 500 silencieux. C'est arrivé une fois sur `custom_login`, cherché pendant plusieurs tours de conversation avant d'être trouvé.

## Pièges connus (lire avant de "corriger" quelque chose qui semble déjà correct)

- ~~Champs `Voyage` ajoutés en session mais pas confirmés dans `models.py`~~ — **résolu (22/10)** : `rotation_id`, `vehicule`, `nb_places_total`, `heure_depart`, `point_rdv`, `type_voyage`, `notes_admin` sont bien déclarés dans `models.py` avec migrations propres (`0002`, `0003`), pas de dépendance à `/api/setup-db/` pour ces colonnes. `makemigrations --check --dry-run` confirme : aucune dérive. Il suffit que le déploiement applique les migrations (automatique au démarrage du backend) pour qu'elles existent en base.
- **Le stock de `ArticleBoutique` se touche en SQL brut**, pas via `instance.save()` — `ConsommationBoutiqueViewSet.create()` (vente) et `ArticleBoutiqueViewSet.ajuster_stock` (correction manuelle admin/gérant) dans `backend/restauration/views.py`, tous les deux `UPDATE ... stock = ...` atomique côté base. **Résolu (22/10)** : un troisième chemin ORM (`ArticleBoutiqueViewSet.stock_update`, `article.stock -= x; article.save()`) coexistait déjà en silence — risque réel de perte de mise à jour sous concurrence (vente + correction manuelle simultanées). Il n'était appelé par aucune route frontend (mort) : supprimé. Ne pas réintroduire un chemin ORM sur `stock` sans passer par `F('stock')` pour rester atomique comme le SQL brut existant.
- **Deux notions de rôle coexistent** : `Profile.role` (5 valeurs : admin/agent/restauration/technicien/menage) et `Personnel.profil` (10 valeurs, plus fin). Le frontend lit l'un ou l'autre selon l'écran. Ne pas assumer qu'un seul champ fait foi.
- ~~Fichiers dead code supprimés en session~~ — **résolu, vérifié (22/10)** : `RotationCommandCenter.jsx`, `RotationsPage.jsx`, `RapportPage.jsx` ne sont plus présents ni référencés nulle part dans `frontend/src`.
- ~~`InductionRecord` vs "Induction Camp" : même modèle backend ?~~ — **résolu** : deux modèles bien distincts existent déjà. `InductionRecord` (QHSE, `/api/induction-records/`) pour le suivi formel (documents, formation, médical, badge) ; `InductionCampRecord` (`/api/induction-camp/`, `residences/models.py`) pour la fin du parcours immersif (bienvenue/règles/quiz/signature), avec son propre modèle d'exemption `InductionCampExemption` et de config `InductionCampConfig`. `InductionCamp.jsx` n'appelle plus `/api/induction-records/`. Rien à corriger ici.
- **Push natif (app compilée Android/iOS, app fermée) — code prêt, bloqué sur des comptes externes qu'Edgar seul peut créer.** Le Web Push existant (`evenements/push.py`, VAPID, sans dépendance externe) ne livre rien sur l'app native compilée : un WebView fermé n'a pas de processus navigateur en arrière-plan (`PushActivation.jsx` le savait déjà et désactivait le Web Push sur `Capacitor.isNativePlatform()`). Ajouté en miroir : modèle `AppareilPushNatif` (jeton FCM), `evenements/push_natif.py` (FCM HTTP v1, JWT de compte de service signé à la main avec `cryptography` — même philosophie que le VAPID existant, pas de `firebase-admin`), endpoints `/api/push/token-natif/` (+ `/retirer/`), plugin `@capacitor/push-notifications` câblé dans `PushActivation.jsx` + `utils/pushNatif.js`, permission `POST_NOTIFICATIONS` dans `AndroidManifest.xml`. `push.envoyer()` appelle désormais les deux canaux (Web Push + natif) — aucun des dizaines d'appels existants à `push.envoyer(...)` n'a besoin d'être modifié. Tant que rien n'est configuré côté serveur, le canal natif est un no-op silencieux (testé : `test_push_natif_sans_credentials_fcm_ne_plante_pas`).
  **Depuis le 01/12 : procédure sans PC dans `frontend/MOBILE_BUILD.md` § 1ter** — `google-services.json` est injecté à la construction par GitHub Actions depuis le secret `GOOGLE_SERVICES_JSON` (jamais commité), la clé serveur va dans `.env` (`FCM_SERVICE_ACCOUNT_JSON`). **Garde-fou** : sans Firebase dans l'APK, `PushNotifications.register()` fait PLANTER l'appli Android ; `utils/pushNatif.js` interroge donc d'abord le module local `Natif` (`NatifPlugin.java`, `infos().firebase`) et n'enregistre rien s'il est absent ou faux.
  **Ancienne procédure (PC avec Android Studio), pour mémoire :**
  1. Créer un projet Firebase (console.firebase.google.com), y ajouter une app Android (`com.roxgold.rzicamp`) et une app iOS (même bundle id) — gratuit, aucune carte bancaire requise pour Cloud Messaging seul.
  2. Télécharger `google-services.json` (Android) → le déposer dans `frontend/android/app/` ; télécharger `GoogleService-Info.plist` (iOS) → le déposer dans `frontend/ios/App/App/`. **Une fois ces fichiers présents**, il faudra aussi activer le plugin Gradle `com.google.gms.google-services` dans `android/build.gradle` + `android/app/build.gradle` (pas fait maintenant : ce plugin fait échouer le build Android si le fichier json n'existe pas encore).
  3. Dans Firebase Console > Paramètres du projet > Comptes de service : générer une clé privée (JSON) → la coller en variable d'environnement `FCM_SERVICE_ACCOUNT_JSON` sur le service `backend` du VPS (`docker-compose.yml` ou fichier `.env` qu'il charge). Dès qu'elle est présente, le canal natif s'active automatiquement, sans redéploiement de code.
  4. Pour iOS, en plus de Firebase : dans Xcode (`App.xcworkspace`), onglet Signing & Capabilities du target App, ajouter les capacités "Push Notifications" et "Background Modes > Remote notifications" (nécessite le compte développeur Apple déjà utilisé pour la signature release) — c'est ce qui crée le fichier d'entitlements, absent du dépôt actuellement. Non fait ici : aucun accès Xcode depuis cette session, et une modification à la main du `.pbxproj` sans pouvoir compiler serait trop risquée.

- **App installée (Capacitor) : `window.print()` et `window.open()` ne font rien dans la WebView.** Toute impression passe par `utils/impression.js` : `imprimerHtml()` (rapport seul) ou `ouvrirApercu()` (aperçu dans un onglet sur le web). En natif, elles appellent le plugin local `Impression` (`android/.../ImpressionPlugin.java`, `ios/App/App/SceneDelegate.swift`), qui ouvre la fenêtre d'impression du téléphone (imprimante ou PDF). Ne jamais réintroduire un `window.open` + `w.print()` direct.
- **Fenêtres / panneaux plein écran sur mobile** (`position:fixed; inset:0; zIndex:…` en style inline) : `index.css` leur ajoute automatiquement la marge de la barre d'état (`env(safe-area-inset-top)` / `--safe-area-inset-top` injecté par Capacitor) et masque la barre d'onglets tant qu'elles sont ouvertes. Sans ça, dans l'app installée (bord à bord), les boutons du haut (🖨️, ✕) passaient sous l'heure/la batterie, inaccessibles. Garder `inset: 0` + `zIndex` en style inline pour en bénéficier. Un panneau latéral pleine hauteur (enfant direct `height: '100%'`) défile lui-même, son en-tête collant reste en place ; les autres fenêtres défilent en entier (`overflow: clip` sur l'enfant, sinon l'en-tête collant 🖨️/✕ partait hors écran au défilement — bug PWA Historique → Maintenance).

- **Convois : montées/descentes prévues = `Voyage.origine` / `Voyage.destination`** de chaque passager, rattachées aux villes de l'itinéraire du convoi (`_feuille_de_route` dans `voyages/suivi_views.py`, comparaison sans casse ni accents : « BOUAKE » = « Bouaké », « CAMP » = « Camp Roxgold Sango »). Au départ (`partir`), un passager dont la montée est une ville plus loin reste « à ramasser » (pas compté à bord). Vers le camp, l'automatisme du jour (`automatisation.py`) ne déclare plus la personne arrivée tant que son convoi est suivi en direct : elle est relogée à `arriver`. Le passager suit son bus via `components/SuiviTrajetDirect.jsx` (carte, km restants, heure d'arrivée estimée — calculs dans `utils/trajetDirect.js`).
- **Validation d'une demande de voyage qui quitte le camp (`DemandeViewSet.valider`) : ne jamais faire partir la personne avant le jour J.** Un départ futur reste « planifie » et la chambre reste occupée ; c'est `voyages/automatisation.py` (boucle chaque minute dans `asgi.py`) qui appelle `partir()` à la date du voyage. Avant le 11/11/2026, `partir()` était appelé dès la validation : accueil « Trajet en cours · En route » et chambre « Libre » (réattribuable) plusieurs jours trop tôt. Tests : `TrajetsAllerSimpleTests.test_validation_d_un_depart_*`.
- **Départ résidence sans décision : une seule règle, `residences/departs.py`**, utilisée par la tâche quotidienne `verifier_departs_residence` (notifications « Départ résidence dépassé — décision requise ») ET par le tableau de bord admin (`/api/batiments/stats/`, alerte 🏠 → fenêtre « Il part / Il reste »). Les deux copies avaient divergé (une demande de voyage « validée » masquait encore le résident du tableau de bord) : l'admin recevait l'alerte sans rien trouver à traiter. Ne pas recopier la règle ailleurs. La notification ouvre `/?departs=1` (fenêtre de décision du tableau de bord).
- **iPhone (Safari / PWA) : jamais `-webkit-overflow-scrolling: touch` sur `.main-scroll` ni sur un conteneur de page** : WebKit en fait une couche à part et toute fenêtre `position:fixed` ouverte dedans passe SOUS l'en-tête de l'appli (bouton 🖨️ du dossier Historique → Maintenance caché). Chrome ignore la propriété, donc les tests Playwright (Chromium) ne le voient pas — simuler avec `.main-scroll{isolation:isolate}`. `index.css` neutralise la propriété dans `.main-scroll` et fait passer la zone de contenu au-dessus de l'en-tête quand une fenêtre est ouverte.
- **API voyages (`VoyageSerializer`) : le nom du passager est `personnel_nom` (et `personnel_societe`), pas d'objet `personnel_detail`** (celui-là existe sur les demandes et les chambres, `residences/serializers.py`). `Voyages.jsx` lisait `personnel_detail` : colonne « Personnel » sans nom, recherche par nom et filtre société inopérants jusqu'au 11/11/2026. Passer par `nomPersonnel(v)`.
- **Haut d'écran dans l'app installée** : utiliser `var(--zone-haut)` (défini dans `index.css`, = barre d'état) pour tout élément fixé en haut (`top`, `padding-top`), pas `env(safe-area-inset-top)` seul (vaut 0 sur les anciennes WebView Android, où Capacitor injecte `--safe-area-inset-top`).

- **Appli installée : téléchargements de fichiers** (exports CSV / PDF / JMP, `a.download`, `window.open(url_export)`) : la WebView n'en fait rien. `utils/fichiersNatifs.js` (appelé au début de `main.jsx`) intercepte ces mécanismes en natif et passe par `@capacitor/filesystem` + `@capacitor/share` (menu « Partager » du téléphone). Pas besoin de toucher les écrans ; garder `a.download` + `URL.createObjectURL` comme partout ailleurs.
- **WhatsApp : copie des notifications de la cloche** (maintenance, voyages, alertes ; « autres » coupé par défaut, coût Meta par message) : branchée UNE fois sur la création d'une `SimpleNotification` (`evenements/signals.py` → `accounts/notifications.relayer_notification_whatsapp`), interrupteurs `whatsapp_notif_*` dans Paramétrage, no-op tant que `whatsapp_provider` ≠ `meta`. Les plaintes gardent leur propre envoi (`whatsapp_notif_plaintes`) et créent leurs notifications dans `sans_relais_whatsapp()` pour éviter le doublon : faire de même pour tout code qui envoie déjà sa copie WhatsApp. `bulk_create` ne déclenche pas les signaux (ni push ni WhatsApp).
- **Fonctions natives de l'appli (01/12)** — tout passe par `src/utils/natif.js` (sans effet dans le navigateur ni sur une APK sans le module, via `Capacitor.isPluginAvailable`) :
  - **SOS** (`/sos`, `pages/Sos.jsx`, API `/api/sos/` dans `evenements/sos_views.py`, modèle `AlerteSOS`) : bouton à maintenir 2 s, alerte immédiate puis position GPS ; prévient admins + profils `securite`/`medical`/`hse` (notification « alerte » → push sirène + copie WhatsApp) ; appuis répétés < 2 min = même SOS ; prise en charge / clôture réservées à ces profils.
  - **Raccourcis de l'icône** (appui long : SOS, Signaler, Mon voyage, Mon compte) : `android/app/src/main/res/xml/shortcuts.xml` + schéma `sitelife://` (intent-filter de `MainActivity`, `CFBundleURLTypes` iOS), routés par `ecouterLiens()` dans `components/FonctionsNatives.jsx`.
  - **Verrou empreinte / visage** (option dans Mon compte → Sécurité, `@aparajita/capacitor-biometric-auth`) : à l'ouverture et après 2 min en arrière-plan ; secours « mot de passe » = déconnexion.
  - **Vibrations** (`@capacitor/haptics`) : `vibrer('leger'|'succes'|'alerte')`.
- **Distribution directe de l'APK (sans Play Store)** : le workflow `android.yml` publie, si les secrets de signature existent, `RoxgoldSiteLife.apk` signée (clé définitive) en Release GitHub ; lien fixe dans `utils/appliAndroid.js` (`URL_APK_ANDROID`), affiché sur la page de connexion dans un navigateur Android et proposé par `miseAJourAppli.js` quand l'appli est sous `natif_min`. Ne jamais changer de clé (`android-cle.yml` une seule fois) : sinon les mises à jour ne s'installent plus par-dessus. Procédure : `frontend/MOBILE_BUILD.md` § 1bis.
- **Appli installée : l'interface se met à jour toute seule depuis le serveur** (module `@capgo/capacitor-updater` en mode manuel, sans service Capgo). Le Dockerfile du frontend publie `/mobile/version.json` + `/mobile/bundle-<AAAAMMJJHHMMSS>.zip` à chaque déploiement ; `src/utils/miseAJourAppli.js` télécharge une version PLUS RÉCENTE et l'applique au prochain passage en arrière-plan / redémarrage ; `confirmerInterface()` (notifyAppReady) doit rester appelé au tout début de `main.jsx`, sinon retour automatique à l'interface précédente au bout de 15 s. Exigent toujours une version Play Store / App Store : icône, nom, permissions, nouveau plugin Capacitor — dans ce dernier cas, mettre dans `frontend/natif-min.json` le versionCode de la première version store qui le contient, pour que les anciennes applis ne reçoivent pas une interface qui l'appellerait.
- **Supprimer une fiche personnel = ORM, jamais SQL brut** (`PersonnelViewSet.destroy`) : libère d'abord ses chambres (statut « Libre », nom effacé, historique clôturé) puis `obj.delete()`, qui applique le `on_delete` de toutes les tables liées. L'ancienne version en SQL brut (liste de tables écrite à la main) échouait sur toute table oubliée (exemption d'induction camp…) et laissait des chambres « fantômes » (nom d'une personne supprimée encore affiché). Réparation des fantômes : `python manage.py liberer_chambres_orphelines` (essai à blanc) puis `--confirmer`.
- **Phase pilote (25/11) : retirer UNIQUEMENT les données inventées, jamais le réel.** `seed_db` ne charge plus que les chambres (plan SIG), toutes « Libre » ; comptes de test (`admin/admin123`, `agent/agent123`…), personnel fictif, occupants au hasard (« Toure S. », dates 2024), faux historique, statuts « Réservé »/« Maintenance » tirés au hasard et boutique de démo : uniquement avec `seed_db --demo` (jamais en production). Pour nettoyer une base : `python manage.py nettoyer_donnees_inventees` (essai à blanc) puis `--confirmer` — ne retire que ce qui est reconnu avec certitude comme inventé par seed_db (noms exacts sans fiche liée, chambres jamais modifiées par une personne selon l'historique, personnel de démo nom+prénom+numéro, comptes de test). **Ne jamais réintroduire de purge globale** : une première version (`purger_donnees_test`, retirée) avait supprimé tout le personnel réel et levé les réservations réelles.

## Conventions de code observées (à respecter pour la cohérence)

- Couleurs en dur dans le JSX (`#1e3a8a`, `#0f172a`...) plutôt que variables CSS partout — c'est l'état actuel, pas forcément l'idéal, mais rester cohérent avec l'existant plutôt que de mélanger deux systèmes dans le même fichier.
- Devise toujours en FCFA, jamais de décimales (`DecimalField(decimal_places=0)`).
- Les dates de l'API sont en `YYYY-MM-DD` (DateField) ou ISO 8601 complet (DateTimeField) — toujours utiliser `toLocaleDateString('fr-FR', ...)` côté frontend pour l'affichage.
- Les modals suivent un pattern constant : `position:fixed, inset:0, background:rgba(15,23,42,.6), backdropFilter:blur(4px)` pour l'overlay, contenu blanc `borderRadius:16`.
- Le Mission Control / Command Center utilise une palette distincte volontairement sombre (`#060d1f`, `#0b1628`, accent `#60a5fa`) — ne pas la faire fuiter vers les modules utilitaires (Maintenance, Personnel...) qui doivent rester clairs et fonctionnels.

## Avant de dire "c'est corrigé"

Toujours, sans exception :
1. Lire le fichier exact depuis GitHub (pas se fier à un résumé de conversation précédente, le code peut avoir changé).
2. Faire la modification.
3. Synchroniser en local et lancer `npm run build` avec `rm -rf dist/` avant.
4. Vérifier qu'`index.html` pointe sur le bon hash de bundle si le doute existe sur un cache.
5. Pour les routes : vérifier qu'un nouveau composant lazy a son `<Suspense>`.

Voir aussi `JOURNAL-ERREURS.md` pour l'historique détaillé de ce qui a cassé et pourquoi — beaucoup de bugs rencontrés sont des variations du même piège (Suspense manquant, décorateur mal placé, état non déclaré).
