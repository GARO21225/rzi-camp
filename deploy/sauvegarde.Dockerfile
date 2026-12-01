# Service « sauvegarde » (docker-compose.yml) : pg_dump de la même version que la base (postgres:15)
# + rsync/ssh pour la copie vers le serveur de secours (deploy/backup.conf, facultatif).
FROM postgres:15
RUN apt-get update && apt-get install -y --no-install-recommends rsync openssh-client \
 && rm -rf /var/lib/apt/lists/*
