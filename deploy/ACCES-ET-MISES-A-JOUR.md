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

Une seule fois, sur le serveur :
```bash
cd /opt/stacks/rzi-camp && git pull && bash deploy/mise-a-jour-auto.sh --installer
```
Ensuite, toutes les 5 minutes, le serveur regarde si `main` a changé et installe la version **seulement si
ses tests sont verts** : sauvegarde de la base (`backups/avant_mise_a_jour.dump`), construction pendant que
l'appli tourne, bascule, contrôle. Si l'appli ne répond pas, il revient aux images précédentes.

| Besoin | Commande |
|---|---|
| Voir la version et le journal | `bash deploy/mise-a-jour-auto.sh --etat` |
| Mettre à jour tout de suite / réessayer | `bash deploy/mise-a-jour-auto.sh --maintenant` |
| Couper l'automatisme | `bash deploy/mise-a-jour-auto.sh --arreter` |

Le retour en arrière remet le CODE précédent, pas la base : une migration déjà passée reste en place.

## 3. Et Portainer ?

Portainer reste l'écran de suivi (conteneurs, journaux, redémarrage) depuis le téléphone. **Ne pas recréer
rzi-camp comme « Stack Git » dans Portainer** : la pile démarrerait avec d'autres volumes (base vide) et sans
`./backups` ni `.env`. Ne pas non plus supprimer ses volumes (`pgdata`, `media_data`) depuis Portainer.
