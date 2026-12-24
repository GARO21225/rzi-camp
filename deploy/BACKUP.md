# Sauvegarde & restauration — RZI Camp

## Ce qui est couvert

- **Base de données complète** (Personnel, Maintenance, Restauration, Voyages,
  Historique, Paramétrage, tout) via `pg_dump`, format compressé restaurable.
- **`.env`** (clé secrète Django) — sans lui, restaurer la base sur un nouveau
  serveur déconnecte quand même tout le monde (tokens invalidés).

## Ce qui n'est PAS couvert (à faire une fois, séparément)

- **Le code de l'application** — déjà en sécurité sur GitHub, rien à faire.
- **Les copies hors-serveur** — voir section dédiée plus bas. Sans ça, une
  panne physique du serveur Hetzner (disque mort, incendie du datacenter,
  etc.) emporte à la fois la base ET ses sauvegardes locales.
- **Le certificat SSL auto-signé** — pas critique : s'il est perdu, un nouveau
  est régénéré automatiquement au prochain démarrage (voir
  `docker-entrypoint-ssl.sh`), il faudra juste ré-accepter l'avertissement
  navigateur une fois.

## Sauvegarde automatique — depuis le 01/12, sans cron

Le service **`sauvegarde`** de `docker-compose.yml` (script `deploy/sauvegarde-auto.sh`) démarre
avec le reste (`docker compose up -d`) et :
- sauvegarde **chaque jour à 2 h** (heure du serveur) la base, les photos/vidéos (`media_*.tgz`) et `.env` ;
- sauvegarde **au démarrage** si la dernière a plus de 26 h ;
- sauvegarde **à la demande** : appli → Diagnostic → « Sauvegarder maintenant » ;
- garde **toutes les sauvegardes des 30 derniers jours, puis la première de chaque mois POUR TOUJOURS** (base + médias + .env) : les données restent restaurables aussi loin que l'appli existe ; fichiers dans `./backups`, identiques à ceux de `backup.sh` (restaurés par `restore.sh`).

Dans l'appli (admin) : **Diagnostic → Sauvegardes automatiques** (date de la dernière, téléchargement
d'une copie `.dump` à garder hors du serveur). Si la sauvegarde est en retard ou échoue, les admins
reçoivent une alerte (cloche + push + WhatsApp) une fois par jour — de même si le disque du serveur passe sous 2 Go ou 10 % libres.

Si une ligne cron `backup.sh` avait été ajoutée (ancienne méthode ci-dessous), elle peut rester (deux
sauvegardes par nuit) ou être retirée (`crontab -e`).

## Ancienne méthode (cron), pour mémoire

```bash
cd /opt/stacks/rzi-camp
chmod +x deploy/backup.sh deploy/restore.sh

# Tester manuellement une première fois
./deploy/backup.sh

# Automatiser : tous les jours à 2h du matin
crontab -e
# Ajouter cette ligne :
0 2 * * * cd /opt/stacks/rzi-camp && ./deploy/backup.sh >> /var/log/rzi-camp-backup.log 2>&1
```

`backup.sh` n'efface rien (24/12/2026 : il supprimait tout après 30 jours, y compris la sauvegarde mensuelle
gardée pour toujours). Le ménage est fait par le service `sauvegarde` seul.

## Vérifier que ça tourne

```bash
ls -la /opt/stacks/rzi-camp/backups/
tail -20 /var/log/rzi-camp-backup.log
```

## Restaurer après un incident

```bash
cd /opt/stacks/rzi-camp
ls -lh backups/                                   # choisir un fichier
./deploy/restore.sh backups/rzi_camp_AAAAMMJJ_HHMMSS.dump backups/media_AAAAMMJJ_HHMMSS.tgz
```
Le 2e argument (médias : vidéos d'induction, photos) est facultatif. Confirmation « OUI » demandée.
La sauvegarde est d'abord chargée et contrôlée dans une base à part (l'appli continue de fonctionner),
puis les deux bases échangent leur nom : quelques secondes d'arrêt, et les migrations manquantes passent au
redémarrage. **La base d'avant n'est jamais effacée** : `./deploy/restore.sh --annuler` y revient. Une
sauvegarde illisible ou coupée ne change rien. Une fois tout vérifié, la commande affichée à la fin
supprime la base d'avant pour libérer la place (elle n'est pas comprise dans les sauvegardes de la nuit).

Essais : `DATABASE_URL=… bash deploy/tests/test-restauration.sh` (lancés aussi par la CI).

### Restaurer sur un NOUVEAU serveur (VPS perdu)
```bash
git clone https://github.com/GARO21225/rzi-camp /opt/stacks/rzi-camp && cd /opt/stacks/rzi-camp
# récupérer depuis le serveur de secours le .env et les dernières sauvegardes
rsync -av USER@IP_AUTRE_VPS:/home/backup/rzi-camp-backups/ ./backups/
cp backups/env_AAAAMMJJ_HHMMSS.bak .env            # (le plus récent)
docker compose up -d db redis && sleep 15
docker compose up -d --build
./deploy/restore.sh backups/rzi_camp_AAAAMMJJ_HHMMSS.dump backups/media_AAAAMMJJ_HHMMSS.tgz
```

## Vérifier que la sauvegarde automatique tourne
```bash
crontab -l | grep backup                  # la ligne cron existe ?
ls -lh /opt/stacks/rzi-camp/backups/ | tail -5   # un .dump récent (< 24 h) et sa taille ?
tail -20 /var/log/rzi-camp-backup.log     # "Sauvegarde base terminée" sans erreur ?
```

## Copies hors-serveur (recommandé)

Les sauvegardes ci-dessus restent **sur le même serveur** que l'application.
En cas de panne physique du serveur lui-même, elles disparaissent avec le
reste. Pour s'en protéger, copier périodiquement le dossier `backups/` vers
un autre emplacement — au choix, selon ce qui est disponible :

### Option A — Un autre serveur, physique ou virtuel : copie AUTOMATIQUE (depuis le 01/12)

Le service `sauvegarde` envoie lui-même chaque sauvegarde vers le serveur de secours, juste après
l'avoir faite (et au démarrage). Il suffit de le configurer une fois, sur le serveur principal :

```bash
cd /opt/stacks/rzi-camp
# 1. Clé SSH dédiée, rangée dans le projet (dossier ignoré par git)
mkdir -p deploy/cle-secours && ssh-keygen -t ed25519 -f deploy/cle-secours/id_ed25519 -N ""
# 2. L'autoriser sur le serveur de secours (mot de passe demandé une seule fois)
ssh-copy-id -i deploy/cle-secours/id_ed25519.pub UTILISATEUR@IP_DU_SERVEUR_DE_SECOURS
# 3. Indiquer le serveur de secours
cp deploy/backup.conf.example deploy/backup.conf && nano deploy/backup.conf   # SERVEUR_CIBLE, DOSSIER_CIBLE
# 4. Relancer le service : il copie tout de suite
docker compose up -d --build sauvegarde && sleep 20 && docker compose logs --tail 5 sauvegarde
```
Résultat visible dans l'appli : Diagnostic → Sauvegardes → « ✅ Copie sur le serveur de secours… ».
En cas d'échec (serveur éteint, clé refusée…), les admins reçoivent une alerte une fois par jour.
Là-bas : tout est gardé 90 jours, puis la première sauvegarde de chaque mois **pour toujours**.
Pas de `--delete` : si `backups/` est vidé ici par erreur, la copie de secours reste intacte.

### Option A bis — Même chose à la main ou par cron (ancien script : `deploy/backup-sync-local.sh`)

```bash
# 1. Sur CE serveur : clé SSH dédiée (une fois)
ssh-keygen -t ed25519 -f ~/.ssh/rzi_backup_key -N ""
ssh-copy-id -i ~/.ssh/rzi_backup_key.pub USER@IP_AUTRE_VPS

# 2. Configuration (fichier ignoré par git)
cp deploy/backup.conf.example deploy/backup.conf && nano deploy/backup.conf

# 3. Test manuel
./deploy/backup-sync-local.sh

# 4. Automatiser (30 min après la sauvegarde de 2h)
crontab -e
30 2 * * * cd /opt/stacks/rzi-camp && ./deploy/backup-sync-local.sh >> /var/log/rzi-camp-backup.log 2>&1
```
La copie distante n'utilise PAS `--delete` : si les sauvegardes locales disparaissent par erreur, celles du
serveur de secours sont conservées (purge distante après `RETENTION_DISTANTE_JOURS`, 90 j par défaut).

### Option B — Un service cloud (Hetzner Storage Box, S3, Backblaze...)

Via `rclone`, non fourni ici (dépend du service choisi et de ses identifiants).

Cette étape n'a pas été automatisée par défaut pour l'option B car elle
dépend d'un compte/service externe que seul l'exploitant du serveur peut
choisir et configurer — dites lequel est disponible et le script d'envoi
peut être ajouté ensuite.

## Export manuel ponctuel (secondaire)

Un export JSON manuel existe aussi, déclenchable depuis un navigateur, utile
pour une copie ponctuelle rapide (moins complet qu'un `pg_dump`, mais portable
entre moteurs de base de données) :
```
https://204.168.229.74:5173/api/backup-complet/?secret=<SETUP_DB_SECRET>
```
Nécessite que `SETUP_DB_SECRET` soit défini dans `.env` (voir `.env.example`)
— sinon l'endpoint reste désactivé par sécurité.
