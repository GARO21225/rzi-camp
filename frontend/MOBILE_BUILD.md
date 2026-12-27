# Roxgold SiteLife — Publication Play Store + App Store

Application Capacitor 8 (`com.roxgold.rzicamp`) qui charge l'API `https://app.roxgold-sitelife.com:5173`.
Textes et visuels des fiches : `store-assets/` (voir `FICHES-STORES.md`).

## 0. Prérequis communs
1. Vérifier le vrai certificat (Let's Encrypt) sur `https://app.roxgold-sitelife.com:5173` depuis un téléphone en 4G (pas de cleartext/auto-signé : l'exception réseau a été supprimée).
2. Compléter l'e-mail de contact dans `public/confidentialite.html` (repère jaune), redéployer le frontend, vérifier `https://app.roxgold-sitelife.com:5173/confidentialite.html`.
3. Créer un compte de démonstration pour les relecteurs Google/Apple : Personnel → nouvelle fiche « DEMO REVUE » (société ROXGOLD, profil Agent) avec un identifiant de connexion ; noter identifiant + mot de passe pour « Accès à l'application ». Ne lui affecter aucune donnée réelle sensible.
4. Notifications push natives (app fermée) : code prêt mais inactif tant que Firebase n'est pas configuré (voir CLAUDE.md, « Push natif »). Sans Firebase, l'app fonctionne : notifications dans l'app (cloche) uniquement. Pour la 1re version Play, on peut publier sans.
5. Le serveur doit être déployé depuis `main` AVANT de tester l'app : l'app embarque l'interface, mais parle à l'API du serveur.

## 1bis. Android SANS PC (construction sur GitHub) — méthode recommandée
Aucun outil à installer : tout se fait dans le navigateur, sur github.com/GARO21225/rzi-camp.
1. Settings → Secrets and variables → Actions → New repository secret : `ANDROID_KEY_PASSWORD` = un mot de passe long (20+ caractères) inventé et NOTÉ en lieu sûr.
2. Actions → « Android — créer la clé de signature » → Run workflow (UNE seule fois). Télécharger l'artefact `cle-android-chiffree`, copier le contenu de `ANDROID_KEYSTORE_ENC.txt` dans un nouveau secret `ANDROID_KEYSTORE_ENC`. Garder ce fichier + le mot de passe (sauvegarde de la clé).
3. Actions → « Android — construire l'application » → Run workflow (numéro de version, ex. 1.0.0). L'artefact contient `app-debug.apk` (test sur téléphone) et `app-release.aab` (Play Console). versionCode = numéro d'exécution, toujours croissant.
Le dépôt est public : la clé n'est jamais stockée en clair (chiffrée AES-256, mot de passe en secret GitHub).

## 1bis. Distribution directe de l'APK (sans Play Store)
Lien fixe, toujours la dernière version : **https://github.com/GARO21225/rzi-camp/releases/latest/download/RoxgoldSiteLife.apk**
(aussi proposé sur la page de connexion, ouverte depuis un navigateur Android).
Prérequis UNE fois (clé de signature définitive : sans elle, une nouvelle APK refuse de s'installer par-dessus l'ancienne) :
1. GitHub → Settings → Secrets and variables → Actions → New repository secret : `ANDROID_KEY_PASSWORD` = mot de passe inventé, 16 caractères minimum (le noter en lieu sûr).
2. Actions → « Android — créer la clé de signature » → Run workflow ; télécharger l'artefact `cle-android-chiffree`, copier le contenu de `ANDROID_KEYSTORE_ENC.txt` dans un nouveau secret `ANDROID_KEYSTORE_ENC`. Garder le fichier. Ne JAMAIS relancer ce workflow.
3. Actions → « Android — construire l'application » → Run workflow (numéro de version) : l'APK signée est publiée en Release, le lien ci-dessus pointe dessus.
Installation sur le téléphone : ouvrir le lien → Télécharger → autoriser « Installer des applis inconnues » pour le navigateur → Installer. Les versions suivantes s'installent par-dessus (données gardées).
Les APK de test « app-debug » d'avant n'ont pas la même signature : désinstaller l'ancienne une fois avant d'installer la version signée.
Quand `natif-min.json` est augmenté, l'appli trop ancienne propose (1 fois / jour) de télécharger la nouvelle APK.

## 1ter. Notifications push (Firebase) — à faire UNE fois, par Edgar
Sans Firebase, l'appli fonctionne mais ne reçoit rien quand elle est fermée (la cloche marche dans l'appli).
1. https://console.firebase.google.com → « Ajouter un projet » (nom : Roxgold SiteLife ; Google Analytics : non).
2. Dans le projet → icône Android → nom du package **`com.roxgold.rzicamp`** → Enregistrer → **télécharger `google-services.json`** (ignorer les étapes « SDK »).
3. GitHub → dépôt rzi-camp → Settings → Secrets and variables → Actions → New repository secret :
   nom **`GOOGLE_SERVICES_JSON`**, valeur = TOUT le contenu du fichier google-services.json.
4. Firebase → ⚙️ Paramètres du projet → Comptes de service → **Générer une nouvelle clé privée** (fichier .json).
5. Sur le serveur : `nano /opt/stacks/rzi-camp/.env` → ajouter UNE ligne
   `FCM_SERVICE_ACCOUNT_JSON=` suivie du contenu du fichier, **sur une seule ligne** (copier le fichier tel quel, sans retour à la ligne),
   puis `docker compose up -d backend`.
6. Relancer « Android — construire l'application » (nouvel APK / AAB) : les notifications sont actives dans cette version.
Sécurité : la clé privée du point 4 ne va QUE dans .env du serveur (jamais dans GitHub ni dans le dépôt).

## 1. Android — Google Play
**Méthode recommandée (25/12/2026), sans PC :**
1. Compte Play Console **organisation** (numéro D-U-N-S, site web, pièce d'identité d'une personne autorisée).
2. GitHub → Actions → « Android — construire l'application » → Run workflow (numéro de version). Télécharger l'artefact et en sortir `app-release.aab`.
   Ce `.aab` est la **version Play Store** (`-Pmagasin=play`) : elle renvoie vers le Play Store pour se mettre à jour, jamais vers une APK (règle de Google). L'APK du lien direct, faite en même temps, garde son fonctionnement.
3. Play Console → Créer l'application → remplir avec `store-assets/FICHES-STORES.md`.
4. Test interne d'abord (jusqu'à 100 adresses, disponible en quelques minutes), puis production.

**Passer du lien direct au Play Store.** Google signe l'application avec SA clé : Android refuse alors d'installer la version Play Store par-dessus celle du lien direct. Chaque personne désinstalle donc l'ancienne une fois, puis installe celle du Play Store et se reconnecte. Rien n'est perdu : les données sont sur le serveur (envoyer d'abord les saisies faites hors ligne). Pour l'éviter, on peut donner NOTRE clé à Google à la création de l'application (« Play App Signing → utiliser une autre clé ») : à décider AVANT le premier envoi, ensuite c'est définitif.

**Ancienne méthode, avec un PC :**
1. Compte Play Console (25 $ une fois). Compte organisation (D-U-N-S) = pas de test fermé 12 testeurs / 14 jours.
2. Générer la clé d'upload (une seule fois, à sauvegarder hors dépôt !) :
   `keytool -genkeypair -v -keystore rzi-upload.jks -alias rzi -keyalg RSA -keysize 2048 -validity 10000`
3. `cp android/keystore.properties.example android/keystore.properties` et renseigner storeFile / mots de passe / alias (fichier ignoré par git).
4. Incrémenter `versionCode` (et `versionName`) dans `android/app/build.gradle` à chaque envoi.
5. Build (sur un PC avec Android Studio, PAS sur le serveur) : `npm install`, puis
   `rm -rf dist && npm run build:mobile && cd android && ./gradlew bundleRelease -Pmagasin=play`
   → `android/app/build/outputs/bundle/release/app-release.aab` (JDK 21, Android SDK 36).
   Sous Windows : `gradlew.bat bundleRelease`. Avant l'envoi, tester un APK sur un vrai téléphone :
   `./gradlew assembleDebug` → `android/app/build/outputs/apk/debug/app-debug.apk` (connexion, QR, impression 🖨️, GPS « Ma conduite »).
6. Play Console → Créer l'application → remplir fiche (textes `FICHES-STORES.md`), visuels, politique de confidentialité, Sécurité des données, classification, accès à l'app (compte démo), pays.
7. Production/Test interne → Créer une version → téléverser le .aab (activer Play App Signing) → publier d'abord en **test interne**, valider, puis production.

## 2. iOS — App Store (Mac + Xcode obligatoires)
1. Compte Apple Developer (99 $/an). Créer l'identifiant `com.roxgold.rzicamp` et l'app dans App Store Connect.
2. `rm -rf dist && npm run build:mobile && npx cap open ios`
3. Xcode → cible App → Signing & Capabilities : choisir l'équipe, « Automatically manage signing ». Incrémenter Version (MARKETING_VERSION) / Build (CURRENT_PROJECT_VERSION) à chaque envoi.
4. Destination « Any iOS Device » → Product → Archive → Distribute App → App Store Connect (Upload).
5. App Store Connect : fiche (textes `FICHES-STORES.md`), captures iPhone 6,9" (`store-assets/ios`), App Privacy, URL confidentialité/assistance, compte démo + notes de revue.
6. TestFlight (test interne) puis « Soumettre pour examen ».
- Risque : guideline 4.2 (fonctionnalité minimale pour une app web encapsulée) → insister dans les notes sur caméra QR, GPS, usage métier réel.
- `PrivacyInfo.xcprivacy` et clés d'usage caméra/photos/localisation sont déjà en place.

## 3. Mises à jour
- **Interface (écrans, menus, textes, corrections)** : rien à faire côté store. Déployer le serveur comme d'habitude (`docker compose up -d --build backend frontend`) : l'appli installée télécharge la nouvelle interface et l'applique au prochain passage en arrière-plan / redémarrage (voir CLAUDE.md, « Appli installée »).
- **Natif (icône, nom, permissions, nouveau plugin Capacitor)** : nouvelle version store (GitHub Actions « Android — construire l'application », puis Play Console). Si un nouveau plugin est utilisé par l'interface, mettre son versionCode dans `frontend/natif-min.json`.

## 3bis. Après chaque mise à jour native du frontend
`npm run build:mobile` (sync Capacitor) puis rebuild/rearchive. Le contenu web étant embarqué, toute modification d'interface exige une nouvelle version publiée.
