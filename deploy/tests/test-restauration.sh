#!/bin/bash
# Essais de deploy/restore.sh sur un vrai PostgreSQL, avec un faux « docker » (aucun conteneur).
#   DATABASE_URL=postgresql://rzi:rzi@localhost:5432/postgres bash deploy/tests/test-restauration.sh
# CONTENEUR=<id> : utilise les outils (psql, pg_dump, pg_restore) de ce conteneur PostgreSQL, comme sur le
# serveur. Des outils plus récents que la base produisent une sauvegarde qu'elle refuse.
# Travaille UNIQUEMENT sur des bases nommées « essairest… », jamais sur rzi_camp.
set -u
SCRIPT="$(cd "$(dirname "$0")/.." && pwd)/restore.sh"
T=$(mktemp -d); mkdir -p "$T/bin" "$T/appli/deploy"; cp "$SCRIPT" "$T/appli/deploy/"
export URL="${DATABASE_URL:?}" T; export BASE="${URL%/*}"
export RZI_RESTAURE_ESSAIS=2 RZI_RESTAURE_PAUSE=0
export CONTENEUR="${CONTENEUR:-}"
pg() { ${CONTENEUR:+docker exec -i "$CONTENEUR"} "$@"; }
export -f pg
export DOCKER_REEL; DOCKER_REEL=$(command -v docker || true)
q() { pg psql "$BASE/$1" -v ON_ERROR_STOP=1 -tAqc "$2" < /dev/null; }
nettoyer() { for b in $(q postgres "select datname from pg_database where datname like 'essairest%'"); do q postgres "drop database $b with (force)"; done; rm -rf "$T"; }
trap nettoyer EXIT
RATES=0; ok() { if eval "$2"; then echo "ok    $1"; else echo "ÉCHEC $1"; RATES=$((RATES+1)); cat "$T/sortie"; fi; }

cat > "$T/bin/docker" <<'D'
#!/bin/bash
echo "$*" >> "$T/appels"
[ "$1 $2 $3 $4" = "compose exec -T backend" ] && { [ ! -f "$T/panne" ]; exit; }
[ "$1 $2 $3 $4" = "compose exec -T db" ] || exit 0
shift 4; prog=$1; shift; a=()
while [ $# -gt 0 ]; do
  case "$1" in -U) shift ;; -d) shift; a+=(-d "$BASE/${1//rzi_camp/essairest}") ;; *) a+=("${1//rzi_camp/essairest}") ;; esac; shift
done
if [ -n "$CONTENEUR" ]; then exec "$DOCKER_REEL" exec -i "$CONTENEUR" "$prog" "${a[@]}"; fi
exec "$prog" "${a[@]}"
D
chmod +x "$T/bin/docker"
restaurer() { (cd "$T/appli" && echo "${REPONSE:-OUI}" | PATH="$T/bin:$PATH" bash deploy/restore.sh "$@") > "$T/sortie" 2>&1; }
noms() { q essairest "select string_agg(nom, ',' order by id) from residences_personnel"; }

for b in $(q postgres "select datname from pg_database where datname like 'essairest%'"); do q postgres "drop database $b with (force)"; done
q postgres "create database essairest"
q essairest "create table residences_personnel(id int primary key, nom text); insert into residences_personnel values (1,'ancien')"
pg pg_dump -Fc "$BASE/essairest" > "$T/avant.dump"
# Mise à jour de l'appli depuis la sauvegarde : une table de plus, reliée à l'ancienne
q essairest "update residences_personnel set nom='recent'; insert into residences_personnel values (2,'nouveau');
  create table sejour(id int primary key, personnel_id int references residences_personnel); insert into sejour values (1,2)"

echo "pas une sauvegarde" > "$T/faux.dump"
ok "fichier illisible : refusé, base intacte" '! restaurer "$T/faux.dump" && [ "$(noms)" = recent,nouveau ] && ! grep -q "stop backend" "$T/appels"'
head -c 1500 "$T/avant.dump" > "$T/coupe.dump"
ok "sauvegarde coupée : refusée, base intacte" '! restaurer "$T/coupe.dump" && [ "$(noms)" = recent,nouveau ]'
ok "aucune base d essai laissée derrière" '[ "$(q postgres "select count(*) from pg_database where datname like '"'essairest%'"'")" = 1 ]'
REPONSE=non; ok "sans OUI : rien ne change" '! restaurer "$T/avant.dump" && [ "$(noms)" = recent,nouveau ]'; REPONSE=OUI
ok "sauvegarde d avant une mise à jour : restaurée" 'restaurer "$T/avant.dump" && [ "$(noms)" = ancien ]'
ok "plus aucune table de la version récente" '[ -z "$(q essairest "select to_regclass('"'sejour'"')")" ]'
ok "base d avant gardée entière" '[ "$(q "$(q postgres "select datname from pg_database where datname like '"'essairest_avant%'"'")" "select count(*) from sejour")" = 1 ]'
ok "--annuler : données récentes de retour" 'restaurer --annuler && [ "$(noms)" = recent,nouveau ]'
ok "--annuler sans base à reprendre : refusé" '! restaurer --annuler && [ "$(noms)" = recent,nouveau ]'
touch "$T/panne"
ok "appli qui ne répond pas : signalé, jamais « terminée »" '! restaurer "$T/avant.dump" && grep -q "ne répond pas" "$T/sortie" && ! grep -q "✅" "$T/sortie"'
[ "$RATES" -eq 0 ] && echo "Tous les essais sont passés." || { echo "$RATES essai(s) en échec"; exit 1; }
