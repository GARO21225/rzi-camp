# Service « sauvegarde » (docker-compose.yml) : pg_dump de la même version que la base (postgres:15)
# + rsync/ssh pour la copie vers le serveur de secours (deploy/backup.conf, facultatif).
FROM postgres:15
RUN apt-get update && apt-get install -y --no-install-recommends rsync openssh-client \
 && rm -rf /var/lib/apt/lists/*
# Le script lancé est celui du dossier monté (/deploy). Cette copie sert à changer l'image quand il change :
# sans elle, la mise à jour automatique ne relance pas ce service, qui garderait l'ancien script en mémoire.
COPY sauvegarde-auto.sh /version/
