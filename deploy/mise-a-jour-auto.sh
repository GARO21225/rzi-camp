#!/bin/sh
# Mise à jour AUTOMATIQUE du serveur (22/12/2026, demande d'Edgar : ne plus avoir de commande à taper).
#
#   sh deploy/mise-a-jour-auto.sh --installer    déploie la version présente, puis vérifie GitHub toutes les 5 min
#   sh deploy/mise-a-jour-auto.sh --etat         version en service, dernières lignes du journal
#   sh deploy/mise-a-jour-auto.sh --maintenant   vérifie tout de suite (et retente une version refusée)
#   sh deploy/mise-a-jour-auto.sh --arreter      coupe l'automatisme (rien d'autre ne change)
#
# SANS SSH : deploy/portainer-mises-a-jour.yml, à coller dans Portainer (Stacks → Add stack). Un petit
# conteneur lance ce script toutes les 5 min ; suivi dans ses journaux. L'un OU l'autre, pas les deux.
#
# C'est le SERVEUR qui interroge GitHub (dépôt public) : aucun mot de passe, aucune clé à confier à
# GitHub, aucun port à ouvrir. Une version n'est installée que si ses tests (CI backend + frontend)
# sont verts. Déroulé : sauvegarde de la base → construction (l'appli continue de tourner) → bascule
# → contrôle ; si l'appli ne répond pas, retour aux images précédentes et la version est écartée.
# Pourquoi pas une « Stack Git » Portainer : elle recréerait la pile ailleurs, avec d'AUTRES volumes
# (base vide) et sans ./backups ni .env. Portainer reste l'écran de suivi. Voir deploy/ACCES-ET-MISES-A-JOUR.md
# Écrit en « sh » simple, sans python ni curl obligatoires : l'image docker:cli n'a que busybox et git.
set -u
export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

DOSSIER="$(cd "$(dirname "$0")/.." && pwd)"
ETAT="${RZI_MAJ_ETAT:-$HOME/.rzi-camp-maj}"
DEPOT="GARO21225/rzi-camp"
DEPOT_URL="${RZI_MAJ_DEPOT_URL:-https://github.com/$DEPOT.git}"   # public : marche même si « origin » est en SSH
API="${RZI_MAJ_API:-https://api.github.com}"
CONTROLE="${RZI_MAJ_CONTROLE:-https://localhost:5173/api/version/}"
ESSAIS="${RZI_MAJ_ESSAIS:-60}"      # × 5 s = 5 min (migrations comprises)
MARQUE="# rzi-camp-mise-a-jour-auto"

log() { echo "[$(date '+%d/%m/%Y %H:%M:%S')] $*" | tee -a "$ETAT/journal.log"; }
court() { printf %.7s "$1"; }
# Raison d'un échec : dans les journaux du conteneur aussi (Portainer), pas seulement dans journal.log.
raison() { grep -v '^\[' "$ETAT/journal.log" | grep -iE 'error|failed|unhealthy|denied|conflict|no such|cannot|invalid|address|mount' | tail -n 6; }
lire() { cat "$ETAT/$1" 2>/dev/null || true; }

obtenir() { if command -v curl > /dev/null; then curl -kfsS -m 20 "$1"; else wget --no-check-certificate -T 20 -qO- "$1"; fi 2> /dev/null; }

# Dans le conteneur on est root : les fichiers touchés par git sont rendus au propriétaire du dossier,
# sinon un « git pull » fait plus tard en SSH serait refusé.
rendre_fichiers() {
  local p; p="$(stat -c %u:%g "$DOSSIER")"
  [ "$(id -u)" = 0 ] && [ "$p" != 0:0 ] || return 0
  { chown -R "$p" .git; { git ls-files -z; git ls-tree -rdz --name-only HEAD; } | xargs -0 chown -h "$p"; } 2> /dev/null || true
}

# vert | attente | rouge — uniquement les deux contrôles qui comptent (pas la construction Android).
etat_ci() {
  local n r total finis verts
  for n in backend frontend; do
    r="$(obtenir "$API/repos/$DEPOT/commits/$1/check-runs?check_name=$n&filter=latest" | tr -d ' \n')"
    total="$(printf %s "$r" | grep -o '"conclusion":' | wc -l)"
    verts="$(printf %s "$r" | grep -o '"conclusion":"success"' | wc -l)"
    finis="$(printf %s "$r" | grep -o '"status":"completed"' | wc -l)"
    if [ "$total" -eq 0 ] || [ "$finis" -lt "$total" ]; then echo attente; return; fi
    if [ "$verts" -lt "$total" ]; then echo rouge; return; fi
  done
  echo vert
}

repond() {
  local i
  for i in $(seq 1 "$ESSAIS"); do
    obtenir "$CONTROLE" > /dev/null && return 0
    sleep "${RZI_MAJ_PAUSE:-5}"
  done
  return 1
}

# Un seul fichier, remplacé à chaque mise à jour. Le service « sauvegarde » peut être arrêté (23/12/2026 :
# laissé à l'arrêt par une bascule ratée, il bloquait toutes les suivantes) → relancé, sinon copie par « db ».
sauvegarder_base() {
  docker compose exec -T sauvegarde bash -c 'umask 077; pg_dump -Fc > /backups/avant_mise_a_jour.tmp && pg_restore -f /dev/null /backups/avant_mise_a_jour.tmp && mv /backups/avant_mise_a_jour.tmp /backups/avant_mise_a_jour.dump' 2>> "$ETAT/journal.log" && return 0
  log "Service de sauvegarde arrêté : copie de la base prise directement"
  ( umask 077; docker compose exec -T db pg_dump -U rzi -Fc rzi_camp > backups/avant_mise_a_jour.tmp ) 2>> "$ETAT/journal.log" \
    && docker compose exec -T db pg_restore -f /dev/null < backups/avant_mise_a_jour.tmp 2>> "$ETAT/journal.log" \
    && mv backups/avant_mise_a_jour.tmp backups/avant_mise_a_jour.dump
}

# L'appli d'abord ; un autre service en panne (sauvegarde…) est signalé sans annuler la mise à jour.
basculer() {
  docker compose up -d backend frontend >> "$ETAT/journal.log" 2>&1 \
    || { sleep "${RZI_MAJ_PAUSE:-5}"; docker compose up -d backend frontend >> "$ETAT/journal.log" 2>&1; }
}
completer() {   # $1 = option de docker compose
  docker compose up -d --no-build ${1:-} >> "$ETAT/journal.log" 2>&1 || { log "ATTENTION : un service annexe ne démarre pas (sauvegarde ?)"; raison; }
}

# Interface fabriquée par GitHub pour CETTE version : la fabriquer ici occupe toute la machine plusieurs minutes. Certificat
# vérifié (c'est du code). Absente ou incomplète : RZI_INTERFACE=fabrique, le serveur la fabrique comme avant.
interface_prete() {
  local f=frontend/interface-prete.tar.gz u="${RZI_MAJ_INTERFACE:-https://github.com/$DEPOT/releases/download/interface}/interface-$1.tar.gz"
  rm -f "$f"; RZI_INTERFACE=fabrique; export RZI_INTERFACE
  if command -v curl > /dev/null; then curl -fsSL -m 600 -o "$f" "$u"; else wget -q -T 60 -O "$f" "$u"; fi 2>> "$ETAT/journal.log"
  if [ "$(tar -tzf "$f" 2> /dev/null | grep -cxE '(\./)?(index\.html|mobile/version\.json)')" = 2 ]; then RZI_INTERFACE=pret; log "Interface téléchargée"
  else rm -f "$f"; log "Interface pas disponible sur GitHub : fabriquée ici (plus long, l'appli peut ralentir)"; fi
}

construire() {
  docker compose build >> "$ETAT/journal.log" 2>&1 && return 0
  [ "$RZI_INTERFACE" = pret ] || return 1
  RZI_INTERFACE=fabrique      # l'interface téléchargée n'a pas convenu : dernier essai, tout sur place
  docker compose build >> "$ETAT/journal.log" 2>&1
}

deployer() {   # $1 = version ; retour 2 = rien n'a été changé, on pourra réessayer
  local sha="$1" s c n images=""
  log "Déploiement de la version $(court "$sha")"

  if [ -n "$(docker compose ps -q db)" ]; then
    if ! sauvegarder_base; then
      log "ARRÊT : sauvegarde de la base impossible, rien n'a été changé"; raison; return 2
    fi
  fi

  # Images en service, gardées sous l'étiquette « precedente » pour pouvoir revenir en arrière.
  for s in backend frontend; do
    c="$(docker compose ps -q "$s")"
    if [ -n "$c" ]; then
      n="$(docker inspect -f '{{.Config.Image}}' "$c")"
      # Introuvable si l'image a déjà été remplacée par une construction à la main.
      if docker tag "$(docker inspect -f '{{.Image}}' "$c")" "$n:precedente" 2> /dev/null; then images="$images $n"
      else log "Pas de copie de l'ancienne version de $s : pas de retour en arrière possible pour lui"; fi
    fi
  done

  interface_prete "$sha"
  if ! construire; then
    log "ÉCHEC de la construction : l'ancienne version continue de tourner"; raison; return 2
  fi
  if basculer && { completer; repond; }; then
    echo "$sha" > "$ETAT/deploye"; rm -f "$ETAT/ecarte" "$ETAT/reessai"
    # Anciennes images de CETTE pile seulement (Portainer / 2IG ne sont pas touchés).
    docker image prune -f --filter "label=com.docker.compose.project=$(basename "$DOSSIER")" > /dev/null 2>&1 || true
    log "OK : version $(court "$sha") en service"
    return 0
  fi

  log "ÉCHEC : l'appli ne répond pas avec $(court "$sha"), retour à la version précédente"
  raison
  docker compose logs --tail 60 backend >> "$ETAT/journal.log" 2>&1 || true
  for s in $images; do docker tag "$s:precedente" "$s"; done
  docker compose up -d --no-build --force-recreate backend frontend >> "$ETAT/journal.log" 2>&1
  completer --no-recreate
  if repond; then log "Version précédente rétablie"; else log "ATTENTION : l'appli ne répond toujours pas — intervention nécessaire"; fi
  return 1
}

verifier() {
  local cible ci code
  # « detach » coupé : le ménage de git en arrière-plan croisait rendre_fichiers (« maintenance.lock »).
  git -c gc.autoDetach=false -c maintenance.autoDetach=false fetch -q "$DEPOT_URL" +main:refs/remotes/origin/main 2>> "$ETAT/journal.log" || { log "GitHub injoignable (ou dossier .git inaccessible)"; return 1; }
  rendre_fichiers
  cible="$(git rev-parse origin/main)"
  [ "$cible" = "$(lire deploye)" ] && return 0
  # Version écartée : pas retentée, sauf si rien n'avait été changé (sauvegarde, construction) → 1 fois par heure.
  [ "$cible" = "$(lire ecarte)" ] && [ -z "$(find "$ETAT/reessai" -mmin +60 2> /dev/null)" ] && return 0
  ci="$(etat_ci "$cible")"
  case "$ci" in
    vert) ;;
    rouge) log "Version $(court "$cible") écartée : ses tests ont échoué"; echo "$cible" > "$ETAT/ecarte"; return 1 ;;
    *) return 0 ;;   # tests en cours : on reverra dans 5 min
  esac
  if ! git -c gc.autoDetach=false -c maintenance.autoDetach=false merge -q --ff-only origin/main >> "$ETAT/journal.log" 2>&1; then
    log "ARRÊT : des fichiers ont été modifiés à la main dans $DOSSIER (voir « git status »)"; echo "$cible" > "$ETAT/ecarte"; return 1
  fi
  rendre_fichiers
  deployer "$cible" && return 0
  code=$?; echo "$cible" > "$ETAT/ecarte"; rm -f "$ETAT/reessai"
  [ "$code" = 2 ] && : > "$ETAT/reessai"
  return 1
}

principal() {
  local autres
  mkdir -p "$ETAT"; chmod 700 "$ETAT"
  cd "$DOSSIER" || exit 1
  # Avant le 23/12/2026 l'écart s'appelait « refuse » : oublié, pour que ce script corrigé retente la version.
  if [ -f "$ETAT/refuse" ]; then
    rm -f "$ETAT/refuse"; echo "Raison de l'échec précédent :"; raison
  fi

  case "${1:-}" in
    --etat)
      echo "En service : $(lire deploye | cut -c1-7) — $(git log -1 --format='%s (%cd)' --date=format:'%d/%m/%Y %H:%M' "$(lire deploye)" 2>/dev/null)"
      [ -n "$(lire ecarte)" ] && echo "Écartée    : $(lire ecarte | cut -c1-7) (« --maintenant » pour réessayer)"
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
      command -v crontab > /dev/null || { echo "Il manque cron : sudo apt install -y cron"; return 1; }
      docker ps > /dev/null || { echo "Ce compte n'a pas le droit d'utiliser Docker."; return 1; }
      deployer "$(git rev-parse HEAD)" || return 1
      autres="$(crontab -l 2>/dev/null | grep -v "$MARQUE")"   # lu AVANT d'écrire : les autres tâches sont gardées
      { [ -n "$autres" ] && printf '%s\n' "$autres"; echo "*/5 * * * * sh $DOSSIER/deploy/mise-a-jour-auto.sh > /dev/null 2>&1 $MARQUE"; } | crontab - || return 1
      log "Automatisme installé : GitHub vérifié toutes les 5 minutes" ;;
    --maintenant) rm -f "$ETAT/ecarte"; verifier; echo "Terminé. En service : $(lire deploye | cut -c1-7)" ;;
    "") verifier ;;
    *) sed -n '4,7p' "$0"; return 1 ;;
  esac
}

# Tout est dans une fonction : le shell l'a lue en entier avant que « git merge » ne remplace ce fichier.
principal "$@"; exit
