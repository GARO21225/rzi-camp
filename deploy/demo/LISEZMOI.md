# Démo publique de SiteLife

Une copie de l'application à montrer à un recruteur ou à un client, **sans aucune donnée réelle**.
Elle est totalement séparée de la production (VPS, `docker-compose.yml`) : autre serveur, autre base.

## Ce que contient la démo

- **Un seul conteneur** : l'interface (nginx) et l'API (daphne) ensemble, avec une base SQLite jetable.
- **Uniquement des données fictives** :
  - `seed_db --demo` : chambres du plan SIG et comptes de test ;
  - `donnees_demo.py` : 40 personnes, voyages, pannes, événements et un SOS d'exercice.
  - Les noms des entreprises réelles sont remplacés par des noms fictifs.
- **Remise à zéro automatique** : au démarrage, puis toutes les 3 h (variable `DEMO_REMISE_H`). Ce qu'un visiteur modifie disparaît ensuite.
- **Nom neutre** : « SiteLife (démo) », « Camp Démo », et un logo SiteLife DÉMO à la place du logo du camp.
  - Seule l'image de démo est modifiée (`neutraliser-marque.sh`), jamais le dépôt.
  - Il reste le type de personnel « Agent Roxgold » et le filtre « Roxgold » de la liste du personnel (libellés internes).
- **Mention « DÉMO · données fictives »** sur chaque page, et des boutons de connexion en un clic :
  - Administrateur (`admin` / `admin123`) ;
  - Agent (`agent` / `agent123`) ;
  - Technicien (`technicien` / `tech123`).
- **Pas d'indexation** par Google (`robots.txt` + en-tête `X-Robots-Tag`) : la démo se partage par lien.
- **Aucun envoi** de SMS, de WhatsApp, d'e-mail ni de notification push : aucun fournisseur n'est configuré.

## Mettre la démo en ligne sur Render (gratuit, depuis un téléphone)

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

La vérification `.github/workflows/demo-image.yml` construit l'image et la teste à chaque changement de ce dossier.
