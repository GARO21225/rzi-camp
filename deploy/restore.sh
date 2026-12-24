#!/bin/bash
# ─────────────────────────────────────────────────────────────────
# Restauration de la base RZI Camp depuis une sauvegarde pg_dump (-Fc).
#
# La sauvegarde est d'abord chargée dans une base À PART, puis contrôlée. Seulement ensuite les deux
# bases échangent leur nom : la base actuelle n'est JAMAIS effacée, elle devient
# « rzi_camp_avant_AAAAMMJJ_HHMMSS » (retour possible : --annuler).
# Avant le 24/12/2026, la sauvegarde était chargée PAR-DESSUS la base actuelle : dès qu'une mise à jour
# avait ajouté des tables, les deux versions se mélangeaient et l'appli ne redémarrait plus.
#
# Usage :
#   ./deploy/restore.sh backups/rzi_camp_20260906_020000.dump [backups/media_20260906_020000.tgz]
#   ./deploy/restore.sh --annuler        # revient à la base d'avant la dernière restauration
# ─────────────────────────────────────────────────────────────────
set -eu
cd "$(dirname "$0")/.."

FICHIER="${1:-}"
MEDIA="${2:-}"   # facultatif : backups/media_AAAAMMJJ_HHMMSS.tgz
TS=$(date +%Y%m%d_%H%M%S)
JOURNAL=$(mktemp)
ESSAIS="${RZI_RESTAURE_ESSAIS:-60}"   # × 5 s = 5 min (migrations comprises)

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }
sql() { docker compose exec -T db psql -U rzi -d "$1" -v ON_ERROR_STOP=1 -tAqc "$2" < /dev/null; }
confirmer() {
  read -r -p "Taper OUI en majuscules pour confirmer : " CONFIRMATION
  [ "$CONFIRMATION" = "OUI" ] || { echo "Annulé, rien n'a été changé."; exit 1; }
}

# $1 devient la base de l'appli ; la base actuelle est gardée sous le nom $2. Tout ou rien.
echanger() {
  local i
  for i in 1 2 3 4 5; do
    sql postgres "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('rzi_camp', '$1')" > /dev/null 2>> "$JOURNAL" || true
    if docker compose exec -T db psql -U rzi -d postgres -v ON_ERROR_STOP=1 -q -1 \
        -c "alter database rzi_camp rename to $2" -c "alter database $1 rename to rzi_camp" < /dev/null 2>> "$JOURNAL"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

demarrer() {   # relance l'appli (migrations comprises) et attend qu'elle réponde vraiment
  local i
  log "Redémarrage du backend..."
  docker compose start backend
  for i in $(seq 1 "$ESSAIS"); do
    docker compose exec -T backend python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/api/version/', timeout=5)" < /dev/null > /dev/null 2>&1 && return 0
    sleep "${RZI_RESTAURE_PAUSE:-5}"
  done
  return 1
}

if [ "$FICHIER" = "--annuler" ]; then
  AVANT=$(sql postgres "select datname from pg_database where datname ~ '^rzi_camp_avant_[0-9_]+\$' order by datname desc limit 1")
  [ -n "$AVANT" ] || { echo "❌ Aucune base d'avant restauration à reprendre."; exit 1; }
  echo "⚠️  L'appli va reprendre la base « $AVANT ». Les données actuelles sont gardées à part."
  confirmer
  docker compose stop backend
  # « annulee » : la base écartée ici ne sera pas reprise par un prochain --annuler
  if ! echanger "$AVANT" "rzi_camp_annulee_$TS"; then
    docker compose start backend; echo "❌ Échange impossible, rien n'a été changé :"; tail -5 "$JOURNAL"; exit 1
  fi
  demarrer || { echo "❌ L'appli ne répond pas : docker compose logs --tail 40 backend"; exit 1; }
  log "✅ Retour à la base d'avant terminé. Remarque : les fichiers médias ne sont pas concernés."
  exit 0
fi

if [ -z "$FICHIER" ]; then
  echo "Usage: $0 <chemin_vers_sauvegarde.dump> [chemin_vers_media.tgz]"
  echo "       $0 --annuler   (revenir à la base d'avant la dernière restauration)"
  echo
  echo "Sauvegardes disponibles :"
  ls -la ./backups/*.dump 2>/dev/null || echo "  (aucune trouvée dans ./backups)"
  exit 1
fi
[ -f "$FICHIER" ] || { echo "❌ Fichier introuvable : $FICHIER"; exit 1; }
[ -z "$MEDIA" ] || [ -f "$MEDIA" ] || { echo "❌ Fichier introuvable : $MEDIA"; exit 1; }

echo "⚠️  ATTENTION : l'appli va utiliser les données de : $FICHIER"
echo "   Ce qui a été saisi depuis cette sauvegarde n'y sera plus (la base actuelle est gardée à part)."
echo
confirmer

NOUVELLE="rzi_camp_restauration_$TS"
AVANT="rzi_camp_avant_$TS"
abandonner() {
  echo "❌ $1"; tail -8 "$JOURNAL"
  sql postgres "drop database if exists $NOUVELLE" > /dev/null 2>&1 || true
  echo "   Rien n'a été changé : l'appli garde sa base actuelle."
  exit 1
}

log "Chargement de la sauvegarde dans une base à part (l'appli continue de fonctionner)..."
sql postgres "create database $NOUVELLE template template0" 2>> "$JOURNAL" || abandonner "Création de la base impossible (disque plein ?)."
docker compose exec -T db pg_restore -U rzi -d "$NOUVELLE" --exit-on-error < "$FICHIER" 2>> "$JOURNAL" \
  || abandonner "Sauvegarde illisible ou incomplète."
NB=$(sql "$NOUVELLE" "select count(*) from residences_personnel" 2>> "$JOURNAL") || abandonner "Ce fichier n'est pas une sauvegarde de l'appli."
ACTUEL=$(sql rzi_camp "select count(*) from residences_personnel" 2> /dev/null || echo "?")
echo "   Contrôle : $NB fiche(s) personnel dans la sauvegarde, $ACTUEL dans la base actuelle."

log "Arrêt du backend et échange des deux bases..."
# Quoi qu'il arrive ensuite (erreur, Ctrl+C), le backend est relancé.
trap 'docker compose start backend' EXIT
docker compose stop backend
echanger "$NOUVELLE" "$AVANT" || abandonner "Échange des bases impossible."

ERREUR_MEDIA=""
if [ -n "$MEDIA" ]; then
  log "Restauration des fichiers médias..."
  MEDIA_ABS=$(cd "$(dirname "$MEDIA")" && pwd)/$(basename "$MEDIA")   # chemin relatif OU absolu
  docker compose run --rm -T --no-deps -v "$MEDIA_ABS:/tmp/media.tgz:ro" backend sh -c "tar xzf /tmp/media.tgz -C /app" < /dev/null || ERREUR_MEDIA=1
fi

if ! demarrer; then
  trap - EXIT
  echo "❌ La base est restaurée, mais l'appli ne répond pas. Voir : docker compose logs --tail 40 backend"
  echo "   Pour reprendre la base d'avant : ./deploy/restore.sh --annuler"
  exit 1
fi
trap - EXIT
[ -z "$ERREUR_MEDIA" ] || { echo "⚠️  Base restaurée, mais PAS les fichiers médias (photos, vidéos)."; }
log "✅ Restauration terminée : l'appli répond."
echo "   Base d'avant gardée : $AVANT"
echo "   Revenir en arrière  : ./deploy/restore.sh --annuler"
echo "   Une fois tout vérifié, pour libérer la place : docker compose exec db dropdb -U rzi $AVANT"
[ -z "$ERREUR_MEDIA" ]
