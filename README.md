# SiteLife : gestion d'un camp minier, développée avec l'IA

**Auteur : KOUAME Yao Edgar Ghislain**, ingénieur géomètre-topographe devenu développeur d'applications assisté par IA.

SiteLife est une application web et mobile qui gère la vie d'un camp minier résidentiel : hébergement, convois, maintenance, restauration et bar, événements, alerte SOS géolocalisée et induction HSE. Elle est en **phase pilote au camp de Roxgold Sango** (Côte d'Ivoire). J'ai rédigé le besoin avec ChatGPT, fait écrire le code par **Claude Code**, puis relu, testé et mis en production chaque changement.

> **English summary** — SiteLife is a full-stack camp-management app (Django REST, PostgreSQL, React, Android/iOS via Capacitor), built with Claude Code and piloted at a gold-mine camp in Côte d'Ivoire. Every change goes through a pull request and CI on PostgreSQL before production. Screenshots and a 2-minute demo video are below.

## En chiffres

| | |
|---|---|
| Historique | **1 677 commits**, **114 demandes de fusion**, chacune vérifiée par l'intégration continue avant la mise en production |
| Tests | **457 tests backend** (Django, exécutés sur PostgreSQL) et **109 tests frontend** (Vitest) |
| Charge | test à **400 utilisateurs simultanés** sans erreur |
| Plateformes | web, appli Android (APK signée, construite par GitHub Actions) et iPhone |

## Captures (données fictives)

| Tableau de bord | Carte SIG du camp |
|---|---|
| ![Tableau de bord](portfolio/02-tableau-de-bord.jpg) | ![Carte SIG](portfolio/03-carte-sig.jpg) |
| **Maintenance** | **Alerte SOS** |
| ![Maintenance](portfolio/05-maintenance.jpg) | ![SOS](portfolio/07-sos.jpg) |
| **Mobilité et convois** | **Événements** |
| ![Mobilité](portfolio/06-mobilite.jpg) | ![Événements](portfolio/08-evenements.jpg) |

| Accueil mobile | SOS mobile | Maintenance mobile |
|---|---|---|
| ![](portfolio/09-mobile-accueil.jpg) | ![](portfolio/10-mobile-sos.jpg) | ![](portfolio/11-mobile-maintenance.jpg) |

🎬 **Vidéo de démonstration (2 min)** : [portfolio/SiteLife_demo.mp4](portfolio/SiteLife_demo.mp4)

## Stack

- **Serveur** : Python, Django REST Framework, PostgreSQL, Django Channels (WebSocket), servi en ASGI (Daphne), Redis.
- **Interface** : React 18 + Vite, Zustand, Leaflet ; applis Android et iPhone avec Capacitor, mode hors ligne, mise à jour automatique de l'interface.
- **Communication** : notifications push (Web Push et Firebase), SMS, WhatsApp.
- **Exploitation** : Docker Compose, nginx, sauvegardes automatiques, surveillance des erreurs et des ressources du serveur, GitHub Actions.

## Problèmes de production résolus (exemples)

- **Fuite de connexions PostgreSQL sous ASGI** : à 200 utilisateurs, environ 50 % des requêtes échouaient. J'ai trouvé la cause, un réglage de connexions persistantes qui ne convient pas à ASGI, et je suis revenu à 0 erreur. J'ai ensuite ajouté une limite de requêtes simultanées, validée par un test de charge à 400 utilisateurs.
- **Bugs que SQLite cachait** : j'ai fait tourner les tests sur PostgreSQL, comme la production. Ils ont révélé une vente au bar en erreur 500, causée par une colonne jamais créée, et une migration qui bloquait une installation neuve.
- **Sécurité des données** :
  - des clés secrètes (SMS, WhatsApp, e-mail) étaient lisibles par tout utilisateur connecté ;
  - des routes laissaient un agent valider son propre dossier ;
  - les traces d'erreur s'affichaient en production.

  Tout est corrigé et protégé par des tests dédiés. De plus, un changement de mot de passe déconnecte désormais les autres appareils.
- **Performance** : une page de rapports téléchargeait 2,1 Mo pour afficher quelques compteurs ; elle n'en charge plus que 50 Ko.

## Ma méthode avec l'IA

1. Je décris le besoin du terrain précisément : ce qui doit se passer et pour qui.
2. Claude Code écrit le code ; je relis le diff d'un œil critique.
3. Avant chaque envoi, la même vérification tourne automatiquement : lint, tests, build, migrations, tests backend. Un hook bloque le push en cas d'échec.
4. Chaque erreur trouvée devient un **test automatique** et une **règle écrite** dans [`CLAUDE.md`](CLAUDE.md), pour qu'elle ne revienne pas. Ce fichier est la mémoire du projet ; [`docs/06-JOURNAL-ERREURS.md`](docs/06-JOURNAL-ERREURS.md) raconte ce qui a cassé et pourquoi.

## Contact

KOUAME Yao Edgar Ghislain · edgar.kouame225@gmail.com · +225 07 08 93 76 08

---

# Documentation technique

# 🏔 ROXGOLD SITELIFE — ERP GIS Industriel
## Roxgold Côte d'Ivoire · Charte graphique officielle

Système de gestion intégré pour la résidence **Roxgold Sango** (Côte d'Ivoire).
Architecture full-stack : Django REST API + React/Vite.

---

## 🎨 Charte graphique Roxgold CI

Couleurs extraites du logo officiel (`roxgold-logo.png`) :

| Token | Valeur | Usage |
|---|---|---|
| `--roxgold-blue` | `#303080` | Bleu marine signature |
| `--roxgold-blue-dark` | `#1e1e5e` | Sidebar, header gradient |
| `--roxgold-gold` | `#f0b010` | Or du logo (badges, bordures) |
| `--roxgold-orange` | `#e87722` | Pastille "RZ", item actif |

Toutes les variables CSS de l'app pointent vers ces tokens.

---

## 📁 Structure

```
rzi-camp/
├── backend/           ← Django REST API (Python)
│   ├── accounts/      ← Profils utilisateurs + RBAC
│   ├── evenements/    ← Événements + notifications temps réel
│   ├── induction/     ← Workflow d'onboarding employés
│   ├── maintenance/   ← Incidents terrain
│   ├── restauration/  ← QR anti-fraude + audit repas
│   ├── residences/    ← Bâtiments (204 polygones)
│   ├── manage.py
│   └── requirements.txt
│
├── frontend/          ← React 18 + Vite + Leaflet
│   ├── src/
│   │   ├── pages/     ← Login, Dashboard, Map, Résidences, etc.
│   │   ├── components/← Layout, Sidebar, EventNotifBanner…
│   │   ├── api/       ← Client Axios + intercepteurs JWT
│   │   ├── index.css  ← 🎨 Charte Roxgold (variables CSS)
│   │   ├── theme.css  ← 🌙 Mode sombre aligné Roxgold
│   │   └── store.js   ← Zustand state management
│   ├── public/        ← Assets (logo, manifest, favicon)
│   └── package.json
│
├── roxgold-logo.png   ← Logo officiel
├── render.yaml        ← Config Render (Blueprint)
├── docker-compose.yml ← Orchestration locale
└── README.md
```

---

## 🚀 Démarrage local

### Backend
```bash
cd backend
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_db          # chambres seulement ; --demo pour des données de démonstration (jamais en prod)
python manage.py runserver
```
→ http://localhost:8000

### Frontend
```bash
cd frontend
npm install
# Créer .env :  VITE_API_URL=http://localhost:8000
npm run dev
```
→ http://localhost:5173

---

## 🔐 Comptes démo

| Login | Mot de passe | Rôle |
|-------|-------------|------|
| admin | admin123 | Admin |
| manager | manager123 | Manager Camp |
| agent | agent123 | Agent Terrain |
| resto | resto123 | Restauration |

---

## 🔑 Comment un employé accède à l'application

Quand un admin crée une fiche Personnel (`Personnel.jsx → ➕ Nouveau membre`),
un compte de connexion est **automatiquement généré** en arrière-plan
(`Personnel.creer_utilisateur()`) :

- **Identifiant** : préfixe société + initiale du nom + prénom (ex. `a_kadama` pour un agent Roxgold Adama Kouyaté)
- **Mot de passe** : initiales en majuscules + les 4 derniers chiffres du matricule (ex. `AK1234`)

Ce mot de passe **n'est affiché qu'une seule fois**, dans une fenêtre qui
s'ouvre juste après la création — il n'apparaît ensuite plus nulle part
dans l'application (ni dans la liste du personnel, ni dans son détail),
pour éviter qu'il reste exposé en clair à quiconque peut consulter la
liste du personnel. L'admin doit le noter ou le transmettre à l'employé
à ce moment précis.

Si un employé a perdu ses identifiants, un admin peut les régénérer
depuis la fiche du personnel concerné (bouton 🔑 dans la liste
Personnel) — cela invalide l'ancien mot de passe et en affiche un
nouveau, avec le même avertissement à usage unique.

---

## 📱 Connexion par code SMS (OTP) — configuration

En plus de l'identifiant/mot de passe, chaque personne peut se connecter
avec son numéro de téléphone + un code à 6 chiffres reçu par SMS
(onglet "📱 Code SMS" sur l'écran de connexion). Le numéro doit être
celui renseigné sur sa fiche Personnel.

**Aucun SMS n'est envoyé tant qu'aucun fournisseur n'est configuré** —
le mode par défaut ("test") affiche le code directement à l'écran, ce
qui permet de valider tout le flux avant de payer quoi que ce soit.

Pour activer les vrais envois SMS, depuis **Paramétrage → Général →
📱 Connexion par SMS (OTP)** :

1. Choisir un fournisseur adapté à la Côte d'Ivoire :
   - **Twilio** — le plus simple à démarrer, couverture mondiale, [twilio.com](https://www.twilio.com)
   - **Orange SMS API** — si les employés sont majoritairement chez Orange CI, [developer.orange.com](https://developer.orange.com)
   - **Africa's Talking** — spécialisé Afrique, souvent moins cher localement, [africastalking.com](https://africastalking.com)
2. Créer un compte chez le fournisseur choisi et récupérer ses identifiants (SID/token pour Twilio, client ID/secret pour Orange, username/API key pour Africa's Talking)
3. Renseigner le champ **"Fournisseur SMS"** avec `twilio`, `orange` ou `africastalking`, puis les identifiants correspondants dans les champs juste en dessous
4. Tester immédiatement avec un vrai numéro depuis l'écran de connexion

Tant que "Fournisseur SMS" reste sur `test`, rien n'est facturé et aucun
SMS ne part réellement.

---

## ☁️ Déploiement Render

Le `render.yaml` est configuré en **Blueprint** (2 services + 1 base PostgreSQL) :

| Service | Type | rootDir | Runtime |
|---|---|---|---|
| `rzi-camp-backend` | web | `backend` | Python |
| `rzi-camp-frontend` | web (static) | `frontend` | Node |
| `rzi-camp-db` | database | — | PostgreSQL |

### Procédure
1. Pousser le code sur GitHub (voir ci-dessous)
2. Sur https://dashboard.render.com → **New → Blueprint**
3. Sélectionner le repo GitHub
4. Render lit `render.yaml` et crée les 3 ressources

---

## 📤 Pousser sur GitHub

```bash
git init
git add .
git commit -m "feat: initial commit — ROXGOLD SITELIFE avec charte Roxgold CI"
git branch -M main
git remote add origin https://github.com/GARO21225/Roxgold.git
git push -f origin main
```

---

## 🌐 API Endpoints

```
POST /api/auth/login/             ← JWT login
GET  /api/auth/me/                ← Profil utilisateur
GET  /api/batiments/              ← Liste bâtiments (filtrables)
GET  /api/batiments/geojson/      ← GeoJSON pour Leaflet
GET  /api/batiments/stats/        ← KPIs statistiques
PATCH /api/batiments/{id}/        ← Modifier statut/occupant
GET  /api/incidents/              ← Liste incidents
POST /api/incidents/              ← Créer incident
POST /api/incidents/{id}/resoudre/← Résoudre incident
POST /api/qr/generer/             ← Générer QR token
POST /api/qr/scanner/             ← Valider QR (anti-fraude)
GET  /api/repas/                  ← Journal repas
GET  /api/audit/                  ← Audit trail complet
```

---

## 🗺️ Shapefile

- Source : `Rox_RZEI.shp` (Camp RZI)
- 204 polygones bâtiments
- CRS : EPSG:32629 → converti en WGS84 (EPSG:4326)
- Stocké en JSON dans PostgreSQL (champ `geojson_geometry`)
- Servi via `/api/batiments/geojson/` → Leaflet GeoJSON

---

## 🎨 Charte graphique — détail

Les couleurs Roxgold sont définies dans `frontend/src/index.css` au début du `:root` :

```css
:root {
  --roxgold-blue:       #303080;
  --roxgold-blue-dark:  #1e1e5e;
  --roxgold-blue-light: #e8eaf5;
  --roxgold-navy:       #0a1628;

  --roxgold-gold:       #f0b010;
  --roxgold-gold-soft:  #fcd34d;
  --roxgold-gold-light: #fef3c7;
  --roxgold-orange:     #e87722;
  --roxgold-orange-dark:#c25a18;
}
```

Toutes les autres variables (`--blue`, `--gold`, `--orange`, etc.) pointent vers ces tokens Roxgold. Pour modifier la charte, il suffit de changer ces valeurs.
