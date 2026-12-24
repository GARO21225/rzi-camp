#!/bin/bash
# Essais de deploy/sauvegarde-auto.sh et de deploy/backup.sh sur un vrai PostgreSQL (base « essaisvg » seulement).
#   DATABASE_URL=postgresql://rzi:rzi@localhost:5432/postgres bash deploy/tests/test-sauvegarde.sh
set -u
ICI="$(cd "$(dirname "$0")/.." && pwd)"; T=$(mktemp -d); export T BASE="${DATABASE_URL%/*}"
q() { psql "$BASE/$1" -v ON_ERROR_STOP=1 -tAqc "$2" < /dev/null; }
trap 'q postgres "drop database if exists essaisvg with (force)" 2> /dev/null; rm -rf "$T"' EXIT
RATES=0; ok() { if eval "$2"; then echo "ok    $1"; else echo "ÉCHEC $1"; RATES=1; cat "$T/sortie"; fi; }
q postgres "drop database if exists essaisvg with (force)" 2> /dev/null; q postgres "create database essaisvg"
q essaisvg "create table t as select g, md5(g::text) as m from generate_series(1, 20000) g"

export DUMP; DUMP=$(command -v pg_dump); mkdir -p "$T/bin" "$T/media/photos" "$T/s" "$T/appli/deploy"; echo photo > "$T/media/photos/a.jpg"
cat > "$T/bin/pg_dump" <<'D'
#!/bin/bash
# $T/mode : ok | coupe (fichier incomplet sans erreur) | tue (arrêt en pleine écriture)
f="${@: -1}"; "$DUMP" -Fc -f "$T/bon.dump" "$BASE/essaisvg" || exit 1
n=$(stat -c %s "$T/bon.dump")
case "$(cat "$T/mode")" in ok) cp "$T/bon.dump" "$f" ;; coupe) head -c $((n * 9 / 10)) "$T/bon.dump" > "$f" ;; tue) head -c 5000 "$T/bon.dump" > "$f"; kill -9 "$PPID" ;; esac
D
printf '#!/bin/bash\nexit 0\n' > "$T/bin/pg_isready"
printf '#!/bin/bash\n[ -f "$T/tar_code" ] && { [ "$(cat "$T/tar_code")" = 2 ] || %s "$@"; exit "$(cat "$T/tar_code")"; }\nexec %s "$@"\n' "$(command -v tar)" "$(command -v tar)" > "$T/bin/tar"
cat > "$T/bin/docker" <<'D'
#!/bin/bash
case "$*" in *pg_dump*) exec "$DUMP" -Fc "$BASE/essaisvg" ;; *pg_restore*) shift 4; exec "$@" ;; *) exit 1 ;; esac
D
chmod +x "$T/bin/"*
svg() { echo "$1" > "$T/mode"; (PATH="$T/bin:$PATH" DOSSIER_SAUVEGARDES="$T/s" DOSSIER_MEDIA="$T/media" UNE_SEULE_FOIS=1 bash "$ICI/sauvegarde-auto.sh") > "$T/sortie" 2>&1; }
nb() { ls "$T/s" | grep -c "$1"; }
statut() { grep -o '"statut":"[a-z]*"' "$T/s/controle/etat.json"; }

svg coupe; ok "sauvegarde coupée à 90 % : refusée et signalée" '[ "$(nb dump)" = 0 ] && [ "$(statut)" = "\"statut\":\"erreur\"" ]'
svg tue; ok "arrêt en pleine sauvegarde : pas prise pour une bonne" '[ "$(nb "dump$")" = 0 ]'
svg ok; ok "ensuite : sauvegarde faite, restes effacés" '[ "$(nb "dump$")" = 1 ] && [ "$(nb tmp)" = 0 ] && [ "$(nb "tgz$")" = 1 ] && [ "$(statut)" = "\"statut\":\"ok\"" ]'
ok "toutes les données dedans" 'pg_restore -f - "$T"/s/rzi_camp_*.dump | grep -c "^[0-9]*	[0-9a-f]\{32\}$" | grep -qx 20000'
rm "$T"/s/*.*; echo 1 > "$T/tar_code"; svg ok; ok "photo modifiée pendant la lecture : archive gardée" '[ "$(nb "tgz$")" = 1 ] && [ "$(statut)" = "\"statut\":\"ok\"" ]'
rm "$T"/s/*.*; echo 2 > "$T/tar_code"; svg ok; ok "photos non archivées : signalé, base gardée" '[ "$(nb "tgz$")" = 0 ] && [ "$(nb "dump$")" = 1 ] && [ "$(statut)" = "\"statut\":\"erreur\"" ]'
rm "$T/tar_code"

cp "$ICI/backup.sh" "$T/appli/deploy/"; mkdir "$T/appli/backups"; V="$T/appli/backups/rzi_camp_20250101_020000.dump"; echo x > "$V"; touch -d "2025-01-01" "$V"
(PATH="$T/bin:$PATH" bash "$T/appli/deploy/backup.sh") > "$T/sortie" 2>&1
ok "backup.sh : nouvelle sauvegarde, la mensuelle ancienne reste" '[ -f "$V" ] && [ "$(ls "$T/appli/backups" | grep -c "dump$")" = 2 ]'
ok "script modifié : l image change, donc le service redémarre avec" 'grep -q "^COPY sauvegarde-auto.sh " "$ICI/sauvegarde.Dockerfile"'
[ "$RATES" = 0 ] && echo "Tous les essais sont passés." || exit 1
