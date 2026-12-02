#!/bin/bash
# ─────────────────────────────────────────────────────────────────
# Restauration de la base RZI Camp depuis une sauvegarde pg_dump (-Fc).
#
# ⚠️ DESTRUCTIF : remplace entièrement les données actuelles de la base
# par celles de la sauvegarde. À utiliser uniquement en cas de restauration
# réelle après incident (perte de données, corruption, mauvaise manip).
#
# Usage :
#   ./deploy/restore.sh backups/rzi_camp_20260906_020000.dump
# ─────────────────────────────────────────────────────────────────
set -e

cd "$(dirname "$0")/.."

FICHIER="$1"
MEDIA="$2"   # optionnel : backups/media_AAAAMMJJ_HHMMSS.tgz
if [ -z "$FICHIER" ]; then
  echo "Usage: $0 <chemin_vers_sauvegarde.dump> [chemin_vers_media.tgz]"
  echo
  echo "Sauvegardes disponibles :"
  ls -la ./backups/*.dump 2>/dev/null || echo "  (aucune trouvée dans ./backups)"
  exit 1
fi

if [ ! -f "$FICHIER" ]; then
  echo "❌ Fichier introuvable : $FICHIER"
  exit 1
fi

echo "⚠️  ATTENTION : ceci va REMPLACER toutes les données actuelles de la base"
echo "   par le contenu de : $FICHIER"
echo
read -p "Taper OUI en majuscules pour confirmer : " CONFIRMATION
if [ "$CONFIRMATION" != "OUI" ]; then
  echo "Annulé."
  exit 1
fi

# Quoi qu'il arrive (erreur, Ctrl+C), le backend est REDÉMARRÉ à la fin : sinon une restauration
# interrompue laissait l'appli arrêtée en pleine crise.
trap 'echo "[$(date "+%Y-%m-%d %H:%M:%S")] Redémarrage du backend..."; docker compose start backend' EXIT

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Arrêt du backend (évite les écritures pendant la restauration)..."
docker compose stop backend

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Restauration en cours..."
# pg_restore renvoie un code d'erreur pour de simples AVERTISSEMENTS (objet déjà absent, droits…) :
# ne pas tout arrêter pour ça (set -e) — les afficher, puis vérifier que les données sont là.
set +e
cat "$FICHIER" | docker compose exec -T db pg_restore -U rzi -d rzi_camp --clean --if-exists 2> /tmp/restauration_avertissements.log
CODE=$?
set -e
if [ "$CODE" -ne 0 ]; then
  echo "⚠️  pg_restore a signalé des avertissements (code $CODE) :"; tail -20 /tmp/restauration_avertissements.log
fi
NB=$(docker compose exec -T db psql -U rzi -d rzi_camp -tAc "select count(*) from residences_personnel" 2>/dev/null || echo "?")
echo "   Contrôle : $NB fiche(s) personnel dans la base restaurée."

if [ -n "$MEDIA" ] && [ -f "$MEDIA" ]; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] Restauration des fichiers médias..."
  MEDIA_ABS=$(cd "$(dirname "$MEDIA")" && pwd)/$(basename "$MEDIA")   # chemin relatif OU absolu
  docker compose run --rm -T --no-deps -v "$MEDIA_ABS:/tmp/media.tgz:ro" backend sh -c "tar xzf /tmp/media.tgz -C /app"
fi

echo "[$(date '+%Y-%m-%d %H:%M:%S')] ✅ Restauration terminée."
