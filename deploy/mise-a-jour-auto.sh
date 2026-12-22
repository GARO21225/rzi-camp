#!/bin/bash
# Mise à jour AUTOMATIQUE du serveur (22/12/2026, demande d'Edgar : ne plus avoir de commande à taper).
#
#   bash deploy/mise-a-jour-auto.sh --installer    déploie la version présente, puis vérifie GitHub toutes les 5 min
#   bash deploy/mise-a-jour-auto.sh --etat         version en service, dernières lignes du journal
#   bash deploy/mise-a-jour-auto.sh --maintenant   vérifie tout de suite (et retente une version refusée)
#   bash deploy/mise-a-jour-auto.sh --arreter      coupe l'automatisme (rien d'autre ne change)
#
# C'est le SERVEUR qui interroge GitHub (dépôt public) : aucun mot de passe, aucune clé à confier à
# GitHub, aucun port à ouvrir. Une version n'est installée que si ses tests (CI backend + frontend)
# sont verts. Déroulé : sauvegarde de la base → construction (l'appli continue de tourner) → bascule
# → contrôle ; si l'appli ne répond pas, retour aux images précédentes et la version est écartée.
# Pourquoi pas une « Stack Git » Portainer : elle recréerait la pile ailleurs, avec d'AUTRES volumes
# (base vide) et sans ./backups ni .env. Portainer reste l'écran de suivi. Voir deploy/ACCES-ET-MISES-A-JOUR.md
set -u
export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

DOSSIER="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ETAT="${RZI_MAJ_ETAT:-$HOME/.rzi-camp-maj}"
DEPOT="GARO21225/rzi-camp"
CONTROLE="${RZI_MAJ_CONTROLE:-https://localhost:5173/api/version/}"
ESSAIS="${RZI_MAJ_ESSAIS:-60}"      # × 5 s = 5 min (migrations comprises)
MARQUE="# rzi-camp-mise-a-jour-auto"

log() { echo "[$(date '+%d/%m/%Y %H:%M:%S')] $*" | tee -a "$ETAT/journal.log"; }
lire() { cat "$ETAT/$1" 2>/dev/null || true; }

# vert | attente | rouge — uniquement les deux contrôles qui comptent (pas la construction Android).
etat_ci() {
  curl -fsS -m 20 -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$DEPOT/commits/$1/check-runs?per_page=100" 2>/dev/null | python3 -c '
import json, sys
try: runs = json.load(sys.stdin)["check_runs"]
except Exception: print("attente"); sys.exit()
dernier = {}
for r in sorted(runs, key=lambda r: r["id"]): dernier[r["name"]] = r
vus = [dernier.get(n) for n in ("backend", "frontend")]
if any(r and r["status"] == "completed" and r["conclusion"] != "success" for r in vus): print("rouge")
elif all(r and r["conclusion"] == "success" for r in vus): print("vert")
else: print("attente")'
}

repond() {
  local i
  for i in $(seq 1 "$ESSAIS"); do
    curl -kfsS -m 5 -o /dev/null "$CONTROLE" 2>/dev/null && return 0
    sleep "${RZI_MAJ_PAUSE:-5}"
  done
  return 1
}

deployer() {   # $1 = version
  local sha="$1" s c images=""
  log "Déploiement de la version ${sha:0:7}"

  # Sauvegarde de la base juste avant (un seul fichier, remplacé à chaque mise à jour).
  if [ -n "$(docker compose ps -q db)" ]; then
    if ! docker compose exec -T sauvegarde bash -c 'umask 077; pg_dump -Fc > /backups/avant_mise_a_jour.tmp && pg_restore -l /backups/avant_mise_a_jour.tmp > /dev/null && mv /backups/avant_mise_a_jour.tmp /backups/avant_mise_a_jour.dump'; then
      log "ARRÊT : sauvegarde de la base impossible, rien n'a été changé"; return 1
    fi
  fi

  # Images en service, gardées sous l'étiquette « precedente » pour pouvoir revenir en arrière.
  for s in backend frontend; do
    c="$(docker compose ps -q "$s")"
    if [ -n "$c" ]; then
      docker tag "$(docker inspect -f '{{.Image}}' "$c")" "$(docker inspect -f '{{.Config.Image}}' "$c"):precedente" && images="$images $(docker inspect -f '{{.Config.Image}}' "$c")"
    fi
  done

  if ! docker compose build >> "$ETAT/journal.log" 2>&1; then
    log "ÉCHEC de la construction : l'ancienne version continue de tourner"; return 1
  fi
  if docker compose up -d >> "$ETAT/journal.log" 2>&1 && repond; then
    echo "$sha" > "$ETAT/deploye"; rm -f "$ETAT/refuse"
    # Anciennes images de CETTE pile seulement (Portainer / 2IG ne sont pas touchés).
    docker image prune -f --filter "label=com.docker.compose.project=$(basename "$DOSSIER")" > /dev/null 2>&1 || true
    log "OK : version ${sha:0:7} en service"
    return 0
  fi

  log "ÉCHEC : l'appli ne répond pas avec ${sha:0:7}, retour à la version précédente"
  docker compose logs --tail 60 backend >> "$ETAT/journal.log" 2>&1 || true
  for s in $images; do docker tag "$s:precedente" "$s"; done
  docker compose up -d --no-build --force-recreate backend frontend >> "$ETAT/journal.log" 2>&1
  if repond; then log "Version précédente rétablie"; else log "ATTENTION : l'appli ne répond toujours pas — intervention nécessaire"; fi
  return 1
}

verifier() {
  local cible ci
  git fetch -q origin main 2>/dev/null || { log "GitHub injoignable"; return 1; }
  cible="$(git rev-parse origin/main)"
  [ "$cible" = "$(lire deploye)" ] && return 0
  [ "$cible" = "$(lire refuse)" ] && return 0
  ci="$(etat_ci "$cible")"
  case "$ci" in
    vert) ;;
    rouge) log "Version ${cible:0:7} écartée : ses tests ont échoué"; echo "$cible" > "$ETAT/refuse"; return 1 ;;
    *) return 0 ;;   # tests en cours : on reverra dans 5 min
  esac
  if ! git merge -q --ff-only origin/main >> "$ETAT/journal.log" 2>&1; then
    log "ARRÊT : des fichiers ont été modifiés à la main dans $DOSSIER (voir « git status »)"; echo "$cible" > "$ETAT/refuse"; return 1
  fi
  deployer "$cible" || { echo "$cible" > "$ETAT/refuse"; return 1; }
}

principal() {
  local autres
  mkdir -p "$ETAT"; chmod 700 "$ETAT"
  cd "$DOSSIER" || exit 1

  case "${1:-}" in
    --etat)
      echo "En service : $(lire deploye | cut -c1-7) — $(git log -1 --format='%s (%cd)' --date=format:'%d/%m/%Y %H:%M' "$(lire deploye)" 2>/dev/null)"
      [ -n "$(lire refuse)" ] && echo "Écartée    : $(lire refuse | cut -c1-7) (« --maintenant » pour réessayer)"
      crontab -l 2>/dev/null | grep -q "$MARQUE" && echo "Automatisme : ACTIF (toutes les 5 min)" || echo "Automatisme : ARRÊTÉ"
      echo; grep '^\[' "$ETAT/journal.log" 2>/dev/null | tail -12
      return 0 ;;
    --arreter)
      autres="$(crontab -l 2>/dev/null | grep -v "$MARQUE")"
      printf '%s\n' "$autres" | crontab -
      log "Automatisme arrêté"; return 0 ;;
  esac

  # Jamais deux mises à jour en même temps.
  exec 9> "$ETAT/verrou"
  flock -n 9 || { [ -n "${1:-}" ] && echo "Une mise à jour est déjà en cours."; return 0; }
  if [ "$(stat -c %s "$ETAT/journal.log" 2>/dev/null || echo 0)" -gt 5000000 ]; then
    tail -n 2000 "$ETAT/journal.log" > "$ETAT/journal.tmp" && mv "$ETAT/journal.tmp" "$ETAT/journal.log"
  fi

  case "${1:-}" in
    --installer)
      command -v crontab > /dev/null && command -v python3 > /dev/null || { echo "Il manque cron ou python3 : sudo apt install -y cron python3"; return 1; }
      docker ps > /dev/null || { echo "Ce compte n'a pas le droit d'utiliser Docker."; return 1; }
      deployer "$(git rev-parse HEAD)" || return 1
      autres="$(crontab -l 2>/dev/null | grep -v "$MARQUE")"   # lu AVANT d'écrire : les autres tâches sont gardées
      { [ -n "$autres" ] && printf '%s\n' "$autres"; echo "*/5 * * * * bash $DOSSIER/deploy/mise-a-jour-auto.sh > /dev/null 2>&1 $MARQUE"; } | crontab - || return 1
      log "Automatisme installé : GitHub vérifié toutes les 5 minutes" ;;
    --maintenant) rm -f "$ETAT/refuse"; verifier; echo "Terminé. En service : $(lire deploye | cut -c1-7)" ;;
    "") verifier ;;
    *) sed -n '4,7p' "${BASH_SOURCE[0]}"; return 1 ;;
  esac
}

# Tout est dans une fonction : bash l'a lue en entier avant que « git merge » ne remplace ce fichier.
principal "$@"; exit
