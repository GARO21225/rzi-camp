#!/bin/bash
# ─────────────────────────────────────────────────────────────────
# Sauvegarde AUTOMATIQUE, sans cron : tourne en continu dans le service
# « sauvegarde » de docker-compose.yml (image postgres:15 = même pg_dump que la base).
#  - chaque jour à HEURE_SAUVEGARDE (heure du serveur, UTC = heure d'Abidjan) ;
#  - au démarrage si la dernière sauvegarde a plus de 26 h (serveur éteint la nuit…) ;
#  - à la demande depuis l'appli (Diagnostic → « Sauvegarder maintenant ») : fichier
#    /backups/controle/demande déposé par le backend.
# Fichiers identiques à deploy/backup.sh (rzi_camp_*.dump, media_*.tgz, env_*.bak) :
# deploy/restore.sh les restaure tels quels. État lu par l'appli : /backups/controle/etat.json
# ─────────────────────────────────────────────────────────────────
set -u
umask 077   # sauvegardes = TOUTES les données du camp : lisibles par root seul (l'appli tourne en root)
DIR=${DOSSIER_SAUVEGARDES:-/backups}
MEDIA=${DOSSIER_MEDIA:-/media}
FICHIER_ENV=${FICHIER_ENV:-/config/.env}
CONF_SECOURS=${CONF_SECOURS:-/deploy/backup.conf}   # facultatif : copie vers un autre serveur
CTRL=$DIR/controle
HEURE=${HEURE_SAUVEGARDE:-02}
RETENTION=${RETENTION_JOURS:-30}   # jours où TOUTES les sauvegardes sont gardées ; au-delà, 1 par mois pour toujours (purger)
mkdir -p "$CTRL"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

ecrire_etat() {  # $1 = ok|erreur  $2 = message
  local liste
  liste=$(cd "$DIR" && ls -1t rzi_camp_*.dump 2>/dev/null | head -60 | while read -r f; do
    printf '{"fichier":"%s","taille":%s,"date":"%s"},' "$f" "$(stat -c %s "$f")" "$(date -u -d "@$(stat -c %Y "$f")" '+%Y-%m-%dT%H:%M:%SZ')"
  done)
  local libre total nb
  libre=$(df -Pk "$DIR" | awk 'NR==2{print $4*1024}'); total=$(df -Pk "$DIR" | awk 'NR==2{print $2*1024}')
  nb=$(cd "$DIR" && ls -1 rzi_camp_*.dump 2>/dev/null | wc -l)
  printf '{"statut":"%s","message":"%s","date":"%s","heure_quotidienne":"%s:00","retention_jours":%s,"mensuelles_conservees":true,"nombre_total":%s,"disque_libre":%s,"disque_total":%s,"sauvegardes":[%s]}\n' \
    "$1" "$2" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$HEURE" "$RETENTION" "$nb" "${libre:-0}" "${total:-0}" "${liste%,}" > "$CTRL/etat.json.tmp"
  mv "$CTRL/etat.json.tmp" "$CTRL/etat.json"
}

sauvegarder() {
  local ts f fm code sans_media=""
  ts=$(date +%Y%m%d_%H%M%S)
  f="$DIR/rzi_camp_${ts}.dump"
  log "Démarrage sauvegarde -> $f"
  # Écrite sous un nom provisoire : un arrêt en pleine sauvegarde laissait un fichier coupé, pris ensuite
  # pour la dernière bonne sauvegarde. « pg_restore -f /dev/null » relit TOUTES les données ; « -l » ne lit
  # que le sommaire et acceptait un fichier coupé à 90 %.
  rm -f "$DIR"/rzi_camp_*.dump.tmp "$DIR"/media_*.tgz.tmp
  if ! pg_dump -Fc -f "$f.tmp" || ! pg_restore -f /dev/null "$f.tmp" 2> /dev/null || ! mv "$f.tmp" "$f"; then
    rm -f "$f.tmp"; log "❌ SAUVEGARDE INVALIDE"; ecrire_etat erreur "Échec de la sauvegarde de la base (base injoignable ou disque plein ?)"; return 1
  fi
  fm="$DIR/media_${ts}.tgz"
  if [ -d "$MEDIA" ] && [ -n "$(ls -A "$MEDIA" 2>/dev/null)" ]; then
    # archive avec le préfixe « media/ », comme deploy/backup.sh (tar -C /app media) : restore.sh l'attend
    tar czf "$fm.tmp" -C "$(dirname "$MEDIA")" --transform "s,^$(basename "$MEDIA"),media," "$(basename "$MEDIA")" 2>/dev/null; code=$?
    # code 1 = un fichier a changé pendant la lecture : l'archive est bonne ; 2 = vraie erreur
    if [ "$code" -le 1 ] && mv "$fm.tmp" "$fm"; then :; else rm -f "$fm.tmp"; sans_media=1; log "❌ Photos et vidéos NON sauvegardées"; fi
  fi
  if [ -f "$FICHIER_ENV" ]; then cp "$FICHIER_ENV" "$DIR/env_${ts}.bak" && chmod 600 "$DIR/env_${ts}.bak"; fi
  purger
  log "Sauvegarde terminée ($(du -h "$f" | cut -f1))"
  if [ -n "$sans_media" ]; then ecrire_etat erreur "Base sauvegardée, mais PAS les photos et vidéos (disque plein ?)"
  else ecrire_etat ok "Sauvegarde terminée ($(du -h "$f" | cut -f1))"; fi
  copie_distante
}

# Copie vers le SERVEUR DE SECOURS (physique ou virtuel), si deploy/backup.conf existe.
# Même principe que deploy/backup-sync-local.sh : rsync SANS --delete (si backups/ est vidé ici par
# erreur, la copie distante reste) ; là-bas, même règle de conservation (1 par mois pour toujours).
ecrire_copie() {  # $1 = ok|erreur|non_configuree  $2 = message
  printf '{"statut":"%s","message":"%s","date":"%s","serveur":"%s"}\n' "$1" "$2" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "${SERVEUR_CIBLE:-}" > "$CTRL/copie_distante.json"
}
copie_distante() {
  if [ ! -f "$CONF_SECOURS" ]; then ecrire_copie non_configuree "Aucun serveur de secours configuré (deploy/backup.conf)"; return 0; fi
  (
    # shellcheck disable=SC1090
    . "$CONF_SECOURS"
    : "${SERVEUR_CIBLE:?}" "${DOSSIER_CIBLE:?}"
    cle_src=${CLE_SSH_CONTENEUR:-/deploy/cle-secours/id_ed25519}
    mkdir -p /root/.ssh && cp "$cle_src" /root/.ssh/secours && chmod 600 /root/.ssh/secours
    ssh_cmd="ssh -i /root/.ssh/secours -p ${PORT_SSH:-22} -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$CTRL/known_hosts -o ConnectTimeout=20 -o BatchMode=yes"
    $ssh_cmd "$SERVEUR_CIBLE" "mkdir -p '$DOSSIER_CIBLE'" \
      && rsync -az --chmod=F600 --exclude controle -e "$ssh_cmd" "$DIR/" "$SERVEUR_CIBLE:$DOSSIER_CIBLE" \
      && { declare -f purger; echo "DIR='$DOSSIER_CIBLE' RETENTION='${RETENTION_DISTANTE_JOURS:-90}' purger"; } | $ssh_cmd "$SERVEUR_CIBLE" bash -s
  ) > "$CTRL/copie_distante.log" 2>&1
  if [ $? -eq 0 ]; then
    . "$CONF_SECOURS"; log "Copie vers le serveur de secours terminée"; ecrire_copie ok "Copie terminée"
  else
    . "$CONF_SECOURS"; log "❌ Copie vers le serveur de secours échouée : $(tail -1 "$CTRL/copie_distante.log")"
    ecrire_copie erreur "$(tail -1 "$CTRL/copie_distante.log" | tr -d '"\\' | cut -c1-200)"
    return 1
  fi
}

# Conservation : TOUTES les sauvegardes des RETENTION derniers jours, puis la PREMIÈRE de chaque
# mois POUR TOUJOURS (base + médias + .env). Les données du camp restent restaurables aussi loin
# que l'appli existe, sans remplir le disque avec une copie par jour.
purger() {
  local limite mois_vus="" f ts mois
  limite=$(date -d "-${RETENTION} days" +%Y%m%d)
  for f in $(cd "$DIR" && ls -1 rzi_camp_*.dump 2>/dev/null | sort); do
    ts=${f#rzi_camp_}; ts=${ts%.dump}; mois=${ts:0:6}
    case " $mois_vus " in *" $mois "*) ;; *) mois_vus="$mois_vus $mois"; continue ;; esac   # 1re du mois : gardée
    if [ "${ts:0:8}" -lt "$limite" ]; then
      rm -f "$DIR/rzi_camp_${ts}.dump" "$DIR/media_${ts}.tgz" "$DIR/env_${ts}.bak"
    fi
  done
}

derniere_age_h() {  # âge en heures de la dernière sauvegarde (9999 si aucune)
  local f; f=$(ls -1t "$DIR"/rzi_camp_*.dump 2>/dev/null | head -1)
  [ -z "$f" ] && { echo 9999; return; }
  echo $(( ($(date +%s) - $(stat -c %Y "$f")) / 3600 ))
}

# attendre la base
for _ in $(seq 1 60); do pg_isready -q && break; sleep 5; done
if [ "$(derniere_age_h)" -ge 26 ]; then sauvegarder; else ecrire_etat ok "En attente de la prochaine sauvegarde"; copie_distante; fi
[ -n "${UNE_SEULE_FOIS:-}" ] && exit 0   # tests

while true; do
  if [ -f "$CTRL/demande" ]; then
    rm -f "$CTRL/demande"; log "Sauvegarde demandée depuis l'appli"; sauvegarder
  elif [ "$(date +%H)" = "$HEURE" ] && [ "$(derniere_age_h)" -ge 20 ]; then
    sauvegarder || sleep 600   # échec : nouvel essai dans 10 min (pas en boucle serrée)
  fi
  sleep 30
done
