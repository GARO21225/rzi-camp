# Démo publique de SiteLife

Une copie de l'application à montrer à un recruteur ou à un client, **sans aucune donnée réelle**.
Elle est totalement séparée de la production (VPS, `docker-compose.yml`) : autre serveur, autre base.

## Ce que contient la démo

- **Un seul conteneur** : l'interface (nginx) et l'API (daphne) ensemble, avec une base SQLite jetable.
  - Il tourne aussi sans les droits administrateur (Hugging Face le lance en utilisateur 1000) : tout ce qui s'écrit va dans `/data`, `/app/media` ou `/tmp`.
- **Uniquement des données fictives** :
  - `seed_db --demo` : chambres du plan SIG et comptes de test ;
  - `donnees_demo.py` : 40 personnes, voyages, pannes, événements et un SOS d'exercice.
  - Les noms des entreprises réelles sont remplacés par des noms fictifs.
- **Remise à zéro automatique** : au démarrage, puis toutes les 3 h (variable `DEMO_REMISE_H`, `0` = seulement au démarrage). Ce qu'un visiteur modifie disparaît ensuite.
  - La base neuve est gardée comme modèle : une remise à zéro n'est qu'une copie, faite DANS le fichier en service (API de sauvegarde SQLite), sans relancer Django.
  - Le modèle n'est refait que s'il a plus de 24 h (`DEMO_MODELE_H`), pour que les dates restent celles du jour.
- **Nom neutre** : « SiteLife (démo) », « Camp Démo », et un logo SiteLife DÉMO à la place du logo du camp.
  - Seule l'image de démo est modifiée (`neutraliser-marque.sh`), jamais le dépôt.
  - Il reste le type de personnel « Agent Roxgold » et le filtre « Roxgold » de la liste du personnel (libellés internes).
- **Mention « DÉMO · données fictives »** sur chaque page, et des boutons de connexion en un clic :
  - Administrateur (`admin` / `admin123`) ;
  - Agent (`agent` / `agent123`) ;
  - Technicien (`technicien` / `tech123`).
- **Pas d'indexation** par Google (`robots.txt` + en-tête `X-Robots-Tag`) : la démo se partage par lien.
- **Aucun envoi** de SMS, de WhatsApp, d'e-mail ni de notification push : aucun fournisseur n'est configuré.

## Mettre la démo en ligne sur Hugging Face (gratuit, sans carte bancaire, depuis un téléphone)

1. Créez un compte gratuit sur **huggingface.co** (avec une adresse e-mail).
2. Menu → **New Space**, puis remplissez ainsi :
   - nom : `sitelife-demo` ;
   - **Space SDK** : **Docker**, puis **Blank** ;
   - matériel : **CPU basic · Free** ;
   - visibilité : **Public**.

   Touchez **Create Space**.
3. Dans l'espace, onglet **Files** → **+ Add file** → **Create a new file** :
   - nom du fichier : `Dockerfile` ;
   - contenu : tout le texte de
     https://raw.githubusercontent.com/GARO21225/rzi-camp/main/deploy/demo/huggingface/Dockerfile
     (ouvrir le lien, tout sélectionner, copier, coller) ;
   - touchez **Commit new file**.
4. Toujours dans **Files**, ouvrez `README.md` → **Edit**. Remplacez tout son contenu par le texte de
   https://raw.githubusercontent.com/GARO21225/rzi-camp/main/deploy/demo/huggingface/README.md
   puis touchez **Commit**.
5. La construction démarre toute seule (10 à 15 minutes, suivie dans l'onglet **Logs**).
   - L'adresse à partager est `https://<votre-pseudo>-sitelife-demo.hf.space`. Elle ouvre la démo en plein écran, sans la page Hugging Face autour.

**Mettre à jour la démo** après des changements dans l'application : **Settings** de l'espace → **Factory rebuild**. Le Dockerfile récupère alors le code de `main` sur GitHub.

**Limite de l'offre gratuite** : après 48 h sans visite, l'espace se met en veille. La visite suivante le relance en 1 à 2 minutes, avec des données neuves. Ouvrez le lien vous-même juste avant de le montrer en entretien.

## Mettre la démo en ligne sur Back4app Containers (gratuit, sans carte bancaire)

Back4app sert la même image que Hugging Face. L'offre gratuite n'a que 256 Mo de mémoire, mais la démo en utilise environ 130 Mo, remise à zéro comprise : seule la toute première préparation de la base, et une fois par jour sa réfection, relancent Django.

1. Créez un compte sur **back4app.com** (« Sign up with GitHub »).
2. **Build new app** → **Containers as a Service** → autorisez l'accès au dépôt `rzi-camp`, puis choisissez-le.
3. Réglages de l'application :
   - branche : `main` ;
   - **Root directory** : `deploy/demo/huggingface` (ce dossier contient le Dockerfile) ;
   - port : `7860` ;
   - variable d'environnement facultative : `DEMO_REMISE_H` = `3`.
4. **Create App**. Après la construction, Back4app donne l'adresse publique de la démo.

**Mettre à jour la démo** : relancez un déploiement (**Redeploy**) depuis le tableau de bord Back4app.

## Mettre la démo en ligne sur Render (gratuit, une carte bancaire peut être demandée)

1. Créer un compte sur render.com (« Sign in with GitHub »).
2. **New +** → **Blueprint** → choisir le dépôt `rzi-camp`.
3. Dans **Blueprint Path**, écrire `deploy/demo/render.yaml`, puis **Apply**.
4. Attendre la fin de la construction (environ 10 minutes la première fois).
5. L'adresse de la démo s'affiche en haut du service `sitelife-demo`, sous la forme `https://sitelife-demo-xxxx.onrender.com`.

**Mettre à jour la démo** après des changements dans l'application : ouvrir le service → **Manual Deploy** → **Deploy latest commit**. La mise à jour n'est pas automatique (`autoDeploy: false`), pour ne pas reconstruire la démo à chaque correction.

**Limites de l'offre gratuite** :
- Après 15 minutes sans visite, le service s'endort. La visite suivante attend environ 1 minute que la démo redémarre ; elle redémarre avec des données neuves.
- Avant d'envoyer le lien à quelqu'un, ouvrez-le vous-même une fois pour réveiller la démo.

## Ailleurs que sur Render

L'image fonctionne sur tout hébergeur de conteneurs (Koyeb, Fly.io, Railway…) ou sur un serveur :

```bash
docker build -f deploy/demo/Dockerfile -t sitelife-demo .
docker run -d -p 10000:10000 --name sitelife-demo sitelife-demo
```

**Ne jamais** la lancer sur le serveur de production avec la base réelle : `demarrer.sh` remplace la base à chaque remise à zéro.

## Fichiers

| Fichier | Rôle |
|---|---|
| `Dockerfile` | Construit l'interface (nom neutre) puis l'image Python + nginx + redis |
| `demarrer.sh` | Prépare la base fictive, lance redis, l'API et nginx, puis gère la remise à zéro |
| `reglages_demo.py` | Réglages de production + base SQLite jetable (`DEMO_DB`) |
| `donnees_demo.py` | Données fictives en plus de `seed_db --demo`, noms d'entreprises fictifs |
| `neutraliser-marque.sh` | Remplace le nom du camp et le logo, dans l'image de démo seulement |
| `bandeau-demo.js` | Mention « DÉMO » et boutons de connexion, ajoutés par nginx |
| `nginx.conf.modele` | Interface + API sur le même port (`$PORT`), sans indexation |
| `render.yaml` | Blueprint Render (offre gratuite) |
| `huggingface/Dockerfile`, `huggingface/README.md` | Les deux fichiers de l'espace Hugging Face : le Dockerfile récupère le code sur GitHub |

La vérification `.github/workflows/demo-image.yml` construit les deux images (Render et Hugging Face) et les teste à chaque changement de ce dossier. L'image Hugging Face est lancée en utilisateur 1000 sur le port 7860, comme chez Hugging Face.
