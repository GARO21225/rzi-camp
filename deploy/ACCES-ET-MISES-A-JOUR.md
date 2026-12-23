# Accès au serveur de partout et mises à jour automatiques

## 1. Se connecter en SSH depuis un téléphone (ou un autre PC)

Une clé par appareil : un appareil perdu se retire sans toucher aux autres. Aucun mot de passe à changer.

1. Sur le téléphone, installer **Termius** (Android / iPhone). Créer une clé ED25519 et copier sa partie
   **publique** (elle commence par `ssh-ed25519`). La clé privée ne quitte jamais l'appareil.
2. Sur un PC déjà connecté au serveur, ajouter cette ligne :
   ```bash
   echo 'COLLER_ICI_LA_CLE_PUBLIQUE' >> ~/.ssh/authorized_keys
   ```
3. Dans Termius, créer l'hôte : adresse du serveur, port 22, utilisateur `deploy`, la clé créée.

Retirer un appareil : `nano ~/.ssh/authorized_keys` et supprimer sa ligne.
Une fois les clés vérifiées sur DEUX appareils, on peut couper les mots de passe : `SECURITE.md` § 5.

## 2. Mises à jour automatiques

### Sans SSH, depuis Portainer (téléphone ou PC)
1. Portainer → **Stacks** → **Add stack**, nom `rzi-camp-mises-a-jour`.
2. Dans « Web editor », coller le contenu de `deploy/portainer-mises-a-jour.yml` → **Deploy the stack**.
3. Suivi : **Containers** → `rzi-camp-maj` → **Logs**. Vérifier tout de suite / réessayer une version écartée :
   dans sa **Console** (`sh`), `sh deploy/mise-a-jour-auto.sh --maintenant`. Arrêt : **Stop** sur ce conteneur.

### Ou en SSH (l'un OU l'autre)
```bash
cd /opt/stacks/rzi-camp && git pull && sh deploy/mise-a-jour-auto.sh --installer
```
`--etat` : version et journal ; `--maintenant` : mettre à jour tout de suite ; `--arreter` : couper.

### Ce que ça fait
Toutes les 5 minutes, le serveur regarde si `main` a changé et installe la version **seulement si ses tests
sont verts** : sauvegarde de la base (`backups/avant_mise_a_jour.dump`), construction pendant que l'appli
tourne, bascule, contrôle. Si l'appli ne répond pas, il revient aux images précédentes.
Service `sauvegarde` arrêté : la copie est prise directement sur la base et le service est relancé. Sauvegarde ou
construction ratée : nouvel essai une heure après. La raison d'un échec s'affiche dans les journaux de `rzi-camp-maj`.
Le retour en arrière remet le CODE précédent, pas la base : une migration déjà passée reste en place.

## 3. Et Portainer ?

En dehors de la petite pile ci-dessus, Portainer reste l'écran de suivi (conteneurs, journaux, redémarrage) depuis le téléphone. **Ne pas recréer
rzi-camp comme « Stack Git » dans Portainer** : la pile démarrerait avec d'autres volumes (base vide) et sans
`./backups` ni `.env`. Ne pas non plus supprimer ses volumes (`pgdata`, `media_data`) depuis Portainer.
