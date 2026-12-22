#!/bin/bash
# Essai de deploy/mise-a-jour-auto.sh sans serveur : vrais dépôts git, docker / curl / crontab simulés.
#   bash deploy/tests/test-mise-a-jour-auto.sh
set -u
SCRIPT="$(cd "$(dirname "$0")/.." && pwd)/mise-a-jour-auto.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/home"
export HOME="$T/home" PATH="$T/bin:$PATH" T RZI_MAJ_ESSAIS=2 RZI_MAJ_PAUSE=0
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
cat > "$T/bin/docker" <<'E'
#!/bin/bash
echo "docker $*" >> "$T/appels"
case "$*" in
  "compose ps -q"*) echo "id-${*: -1}" ;;
  "inspect -f {{.Image}}"*) echo "sha256:ancienne" ;;
  "inspect -f {{.Config.Image}}"*) echo "rzi-camp-${*: -1}" | sed 's/id-//' ;;
  "compose build"*) [ ! -f "$T/build_ko" ] ;;
  "compose exec"*) [ ! -f "$T/dump_ko" ] ;;
  "compose up -d --no-build"*) rm -f "$T/appli_ko" ;;
esac
E
cat > "$T/bin/curl" <<'E'
#!/bin/bash
case "$*" in
  *api.github.com*) cat "$T/ci.json" ;;
  *) [ ! -f "$T/appli_ko" ] ;;
esac
E
cat > "$T/bin/crontab" <<'E'
#!/bin/bash
[ "${1:-}" = "-l" ] && { cat "$T/cron" 2>/dev/null; exit; }
cat > "$T/cron"
E
chmod +x "$T/bin/"*
ci() { echo "{\"check_runs\":[{\"id\":1,\"name\":\"backend\",\"status\":\"$1\",\"conclusion\":$2},{\"id\":2,\"name\":\"frontend\",\"status\":\"completed\",\"conclusion\":\"success\"},{\"id\":3,\"name\":\"android\",\"status\":\"completed\",\"conclusion\":\"failure\"}]}" > "$T/ci.json"; }
KO=0; ok() { if eval "$2"; then echo "  ok   $1"; else echo "  ÉCHEC $1"; KO=1; fi; }
E() { cat "$HOME/.rzi-camp-maj/$1" 2>/dev/null; }

git init -q --bare -b main "$T/origine"; git clone -q "$T/origine" "$T/dev" 2>/dev/null
mkdir -p "$T/dev/deploy"; cp "$SCRIPT" "$T/dev/deploy/"; (cd "$T/dev" && git checkout -q -B main && git add -A && git commit -qm v1 && git push -q origin main)
git clone -q "$T/origine" "$T/rzi-camp"; S="$T/rzi-camp/deploy/mise-a-jour-auto.sh"
publier() { (cd "$T/dev" && echo "# $1" >> deploy/mise-a-jour-auto.sh && git commit -qam "$1" && git push -q origin main && git rev-parse HEAD); }
auto() { : > "$T/appels"; bash "$S" "$@" > /dev/null 2>&1; }

echo "30 1 * * * autre-tache" > "$T/cron"
auto --installer; auto --installer
ok "installation : version en service notée" '[ "$(E deploye)" = "$(git -C "$T/dev" rev-parse HEAD)" ]'
ok "une seule ligne cron, les autres tâches gardées" '[ "$(grep -c mise-a-jour-auto "$T/cron")" = 1 ] && grep -q autre-tache "$T/cron"'
auto; ok "rien de nouveau : Docker pas appelé" '[ ! -s "$T/appels" ]'
V=$(publier v2); ci in_progress null; auto; ok "tests en cours : on attend" '[ "$(E deploye)" != "$V" ] && [ ! -s "$T/appels" ] && [ -z "$(E refuse)" ]'
ci completed '"success"'; auto
ok "tests verts : déployée (la construction Android en échec ne compte pas)" '[ "$(E deploye)" = "$V" ]'
ok "ordre : sauvegarde, construction, bascule" '[ "$(grep -oE "pg_dump|compose build|compose up" "$T/appels" | sed "s/compose //" | tr "\n" " ")" = "pg_dump build up " ]'
R=$(publier v3); ci completed '"failure"'; auto; ok "tests rouges : version écartée, code du serveur inchangé" '[ "$(E deploye)" = "$V" ] && [ "$(E refuse)" = "$R" ] && [ "$(git -C "$T/rzi-camp" rev-parse HEAD)" = "$V" ]'
B=$(publier v4); ci completed '"success"'; touch "$T/build_ko"; auto; ok "construction ratée : pas de bascule" '[ "$(E deploye)" = "$V" ] && ! grep -q "compose up" "$T/appels"'
auto; ok "version écartée : pas retentée en boucle" '[ ! -s "$T/appels" ]'
rm "$T/build_ko"; auto --maintenant; ok "--maintenant retente la version écartée" '[ "$(E deploye)" = "$B" ]'
P=$(publier v5); touch "$T/appli_ko"; auto; ok "appli en panne : retour aux images précédentes" '[ "$(E deploye)" = "$B" ] && [ "$(E refuse)" = "$P" ] && grep -q "tag rzi-camp-backend:precedente rzi-camp-backend" "$T/appels" && [ ! -f "$T/appli_ko" ]'
D=$(publier v6); touch "$T/dump_ko"; auto; ok "sauvegarde impossible : rien n'est touché" '[ "$(E deploye)" = "$B" ] && ! grep -qE "build|up -d" "$T/appels"'; rm "$T/dump_ko"
publier v7 > /dev/null; echo "à la main" >> "$S"; auto; ok "fichier modifié à la main : arrêt, modification gardée" '[ "$(E deploye)" = "$B" ] && grep -q "à la main" "$S" && [ ! -s "$T/appels" ]'
auto --arreter; ok "arrêt : ligne retirée, autres tâches gardées" '! grep -q mise-a-jour-auto "$T/cron" && grep -q autre-tache "$T/cron"'
[ $KO = 0 ] && echo "TOUT EST BON" || { cat "$HOME/.rzi-camp-maj/journal.log"; exit 1; }
