#!/bin/sh
# DÉMO PUBLIQUE de SiteLife : démarre redis, l'API (daphne) et nginx dans UN conteneur.
# Base SQLite jetable, remplie UNIQUEMENT de données fictives (seed_db --demo + donnees_demo.py),
# refaite à neuf au démarrage puis toutes les DEMO_REMISE_H heures (défaut 3).
# Fonctionne en root (Render, docker run) ET en utilisateur simple (Hugging Face : uid 1000) :
# tout ce qui s'écrit va dans /data (base), /app/media (fichiers déposés) ou /tmp (nginx, redis).
set -e
cd /app
export PORT="${PORT:-10000}"
export DEBUG=False
export SECRET_KEY="${SECRET_KEY:-$(python -c 'import secrets; print(secrets.token_urlsafe(50))')}"
export REDIS_URL='unix:///tmp/redis.sock?db=0'
export DJANGO_SETTINGS_MODULE=reglages_demo
export DEMO_DB=/data/db.sqlite3
unset DATABASE_URL
mkdir -p /data

# nginx d'abord : la page répond pendant la préparation de la base (jusqu'à ~3 min sur une petite
# machine). Back4app prend le premier port ouvert pour celui de l'appli et abandonne si rien ne
# répond à temps ; d'où aussi redis et l'API sur des sockets Unix : aucun autre port ouvert que celui de nginx
# (sinon Back4app retenait le 6379 de redis).
envsubst '${PORT}' < /demo/nginx.conf.modele > /tmp/nginx-demo.conf
nginx -e stderr -c /tmp/nginx-demo.conf -g 'daemon off;' &
NGINX_PID=$!

redis-server --port 0 --unixsocket /tmp/redis.sock --unixsocketperm 700 --save '' --appendonly no --maxmemory 64mb --dir /tmp >/dev/null &
for i in 1 2 3 4 5 6 7 8 9 10; do redis-cli -s /tmp/redis.sock ping >/dev/null 2>&1 && break; sleep 0.5; done

# Remise à zéro sans arrêter l'API : les visiteurs ne voient jamais une base à moitié remplie.
#
# Hébergeurs gratuits à 256 Mo de mémoire (Back4app) : relancer Django (migrate + données) à côté de
# l'API en service frôle la limite. La base neuve est donc gardée comme MODÈLE (/data/modele.sqlite3) :
# une remise à zéro ordinaire n'est qu'une copie de fichier ; le modèle n'est refait (Django) que
# s'il a plus de DEMO_MODELE_H heures (défaut 24), pour que les dates restent celles du jour.
fabriquer_modele() {
  rm -f /data/fabrication.sqlite3
  DEMO_DB=/data/fabrication.sqlite3 python manage.py migrate --noinput >/dev/null
  DEMO_DB=/data/fabrication.sqlite3 python manage.py seed_db --demo >/dev/null
  DEMO_DB=/data/fabrication.sqlite3 python manage.py shell < /demo/donnees_demo.py
  mv -f /data/fabrication.sqlite3 /data/modele.sqlite3
}
preparer_base() {
  if [ ! -f /data/modele.sqlite3 ] || \
     [ -n "$(find /data/modele.sqlite3 -mmin +$(( ${DEMO_MODELE_H:-24} * 60 )))" ]; then
    fabriquer_modele
  fi
  # Copie du modèle DANS le fichier en service (API de sauvegarde SQLite, verrouillée) plutôt qu'un
  # nouveau fichier (mv) : le planificateur d'asgi.py garde sa connexion ouverte, et sur un fichier
  # remplacé il tombait en « attempt to write a readonly database ».
  python -c "
import sqlite3
src = sqlite3.connect('/data/modele.sqlite3')
dst = sqlite3.connect('/data/db.sqlite3', timeout=60)
src.backup(dst)
dst.close(); src.close()"
  find /app/media -mindepth 1 -delete 2>/dev/null || true
  redis-cli -s /tmp/redis.sock flushall >/dev/null || true
  echo "[demo] base de démonstration remise à neuf : $(date -u)"
}
preparer_base

# DEMO_REMISE_H=0 : pas de remise à zéro périodique (seulement au démarrage)
if [ "${DEMO_REMISE_H:-3}" -gt 0 ] 2>/dev/null; then
  ( while sleep "$(( ${DEMO_REMISE_H:-3} * 3600 ))"; do preparer_base || echo "[demo] remise à zéro en échec"; done ) &
fi

rm -f /tmp/daphne.sock
daphne -u /tmp/daphne.sock rzi_camp.asgi:application &

echo "[demo] prête sur le port $PORT"
wait "$NGINX_PID"
