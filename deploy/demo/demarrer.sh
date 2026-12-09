#!/bin/sh
# DÉMO PUBLIQUE de SiteLife : démarre redis, l'API (daphne) et nginx dans UN conteneur.
# Base SQLite jetable, remplie UNIQUEMENT de données fictives (seed_db --demo + donnees_demo.py),
# refaite à neuf au démarrage puis toutes les DEMO_REMISE_H heures (défaut 3).
set -e
cd /app
export PORT="${PORT:-10000}"
export DEBUG=False
export SECRET_KEY="${SECRET_KEY:-$(python -c 'import secrets; print(secrets.token_urlsafe(50))')}"
export REDIS_URL=redis://127.0.0.1:6379/0
export DJANGO_SETTINGS_MODULE=reglages_demo
export DEMO_DB=/data/db.sqlite3
unset DATABASE_URL
mkdir -p /data

redis-server --save '' --appendonly no --maxmemory 64mb >/dev/null &
for i in 1 2 3 4 5 6 7 8 9 10; do redis-cli ping >/dev/null 2>&1 && break; sleep 0.5; done

# Construit une base neuve dans un fichier à part, puis la met en place d'un seul coup (mv),
# sans arrêter l'API : les visiteurs ne voient jamais une base à moitié remplie.
preparer_base() {
  rm -f /data/neuve.sqlite3
  DEMO_DB=/data/neuve.sqlite3 python manage.py migrate --noinput >/dev/null
  DEMO_DB=/data/neuve.sqlite3 python manage.py seed_db --demo >/dev/null
  DEMO_DB=/data/neuve.sqlite3 python manage.py shell < /demo/donnees_demo.py
  mv -f /data/neuve.sqlite3 /data/db.sqlite3
  rm -rf /app/media/* 2>/dev/null || true
  redis-cli flushall >/dev/null || true
  echo "[demo] base de démonstration remise à neuf : $(date -u)"
}
preparer_base

( while sleep "$(( ${DEMO_REMISE_H:-3} * 3600 ))"; do preparer_base || echo "[demo] remise à zéro en échec"; done ) &

daphne -b 127.0.0.1 -p 8000 rzi_camp.asgi:application &

envsubst '${PORT}' < /demo/nginx.conf.modele > /etc/nginx/conf.d/default.conf
rm -f /etc/nginx/sites-enabled/default
echo "[demo] prête sur le port $PORT"
exec nginx -g 'daemon off;'
