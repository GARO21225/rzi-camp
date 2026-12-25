#!/bin/bash
# Essai de deploy/mise-a-jour-auto.sh sans serveur : vrais dépôts git, docker / curl / crontab simulés.
#   bash deploy/tests/test-mise-a-jour-auto.sh
set -u
SCRIPT="$(cd "$(dirname "$0")/.." && pwd)/mise-a-jour-auto.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/home"
export HOME="$T/home" PATH="$T/bin:$PATH" T RZI_MAJ_ESSAIS=2 RZI_MAJ_PAUSE=0 RZI_MAJ_DEPOT_URL="$T/origine"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
cat > "$T/bin/docker" <<'E'
#!/bin/bash
echo "docker $* ${RZI_INTERFACE:-}" >> "$T/appels"
case "$*" in
  "compose ps -q"*) echo "id-${*: -1}" ;;
  "inspect -f {{.Image}}"*) echo "sha256:ancienne" ;;
  "inspect -f {{.Config.Image}}"*) echo "rzi-camp-${*: -1}" | sed 's/id-//' ;;
  "compose build"*) [ ! -f "$T/build_ko" ] ;;
  "compose exec -T sauvegarde"*) [ ! -f "$T/dump_ko" ] && [ ! -f "$T/svg_ko" ] ;;
  "compose exec"*) [ ! -f "$T/dump_ko" ] ;;
  "compose up -d backend"*) [ ! -f "$T/up_ko" ] || { rm "$T/up_ko"; exit 1; } ;;
  "tag sha256:"*) [ ! -f "$T/image_ko" ] ;;
  "compose up -d --no-build --force-recreate"*) rm -f "$T/appli_ko" ;;
esac
E
cat > "$T/bin/curl" <<'E'
#!/bin/bash
case "$*" in
  *check_name=backend*) sed -n 1p "$T/ci.json" ;;
  *check_name=frontend*) sed -n 2p "$T/ci.json" ;;
  */interface-*) [ -f "$T/interface.tgz" ] && while [ $# -gt 1 ]; do [ "$1" = -o ] && cp "$T/interface.tgz" "$2"; shift; done ;;
  *) [ ! -f "$T/appli_ko" ] ;;
esac
E
cat > "$T/bin/crontab" <<'E'
#!/bin/bash
[ "${1:-}" = "-l" ] && { cat "$T/cron" 2>/dev/null; exit; }
cat > "$T/cron"
E
chmod +x "$T/bin/"*
ci() { printf '{"total_count": 1, "check_runs": [{"status": "%s", "conclusion": %s}]}\n{"check_runs": [{"status": "completed", "conclusion": "success"}]}\n' "$1" "$2" > "$T/ci.json"; }
KO=0; ok() { if eval "$2"; then echo "  ok   $1"; else echo "  ÉCHEC $1"; KO=1; fi; }
E() { cat "$HOME/.rzi-camp-maj/$1" 2>/dev/null; }

git init -q --bare -b main "$T/origine"; git clone -q "$T/origine" "$T/dev" 2>/dev/null
mkdir -p "$T/dev/deploy" "$T/dev/backups" "$T/dev/frontend"; touch "$T/dev/backups/.g" "$T/dev/frontend/.g"; echo frontend/interface-prete.tar.gz > "$T/dev/.gitignore"; cp "$SCRIPT" "$T/dev/deploy/"; (cd "$T/dev" && git checkout -q -B main && git add -A && git commit -qm v1 && git push -q origin main)
git clone -q "$T/origine" "$T/rzi-camp"; S="$T/rzi-camp/deploy/mise-a-jour-auto.sh"
publier() { (cd "$T/dev" && echo "# $1" >> deploy/mise-a-jour-auto.sh && git commit -qam "$1" && git push -q origin main && git rev-parse HEAD); }
auto() { : > "$T/appels"; ${SH_ESSAI:-sh} "$S" "$@" > /dev/null 2>&1; }

echo "30 1 * * * autre-tache" > "$T/cron"
auto --installer; auto --installer
ok "installation : version en service notée" '[ "$(E deploye)" = "$(git -C "$T/dev" rev-parse HEAD)" ]'
ok "une seule ligne cron, les autres tâches gardées" '[ "$(grep -c mise-a-jour-auto "$T/cron")" = 1 ] && grep -q autre-tache "$T/cron"'
auto; ok "rien de nouveau : Docker pas appelé" '[ ! -s "$T/appels" ]'
V=$(publier v2); ci in_progress null; auto; ok "tests en cours : on attend" '[ "$(E deploye)" != "$V" ] && [ ! -s "$T/appels" ] && [ -z "$(E ecarte)" ]'
ci completed '"success"'; auto
ok "tests verts : déployée" '[ "$(E deploye)" = "$V" ]'
ok "ordre : sauvegarde, construction, bascule" '[ "$(grep -oE "pg_dump|compose build|compose up" "$T/appels" | sed "s/compose //" | tr "\n" " ")" = "pg_dump build up up " ]'
R=$(publier v3); ci completed '"failure"'; auto; ok "tests rouges : version écartée, code du serveur inchangé" '[ "$(E deploye)" = "$V" ] && [ "$(E ecarte)" = "$R" ] && [ "$(git -C "$T/rzi-camp" rev-parse HEAD)" = "$V" ]'
B=$(publier v4); ci completed '"success"'; touch "$T/build_ko"; auto; ok "construction ratée : pas de bascule" '[ "$(E deploye)" = "$V" ] && ! grep -q "compose up" "$T/appels"'
auto; ok "version écartée : pas retentée en boucle" '[ ! -s "$T/appels" ]'
rm "$T/build_ko"; auto --maintenant; ok "--maintenant retente la version écartée" '[ "$(E deploye)" = "$B" ]'
P=$(publier v5); touch "$T/appli_ko"; auto; ok "appli en panne : retour aux images précédentes" '[ "$(E deploye)" = "$B" ] && [ "$(E ecarte)" = "$P" ] && grep -q "tag rzi-camp-backend:precedente rzi-camp-backend" "$T/appels" && [ ! -f "$T/appli_ko" ]'
D=$(publier v6); touch "$T/dump_ko"; auto; ok "sauvegarde impossible : rien n'est touché" '[ "$(E deploye)" = "$B" ] && ! grep -qE "build|up -d" "$T/appels"'; rm "$T/dump_ko"
auto; ok "rien changé : pas retentée tout de suite" '[ ! -s "$T/appels" ]'
touch -d '-2 hours' "$T/home/.rzi-camp-maj/reessai"; touch "$T/svg_ko" "$T/up_ko" "$T/image_ko"; auto
ok "1 h après, sauvegarde arrêtée + image disparue + 1re bascule ratée : installée" '[ "$(E deploye)" = "$D" ] && [ -f "$T/rzi-camp/backups/avant_mise_a_jour.dump" ]'
rm "$T/svg_ko" "$T/image_ko"; B=$D
V=$(publier v6b); echo "$V" > "$T/home/.rzi-camp-maj/refuse"; auto; ok "écart de l'ancien script oublié : version installée" '[ "$(E deploye)" = "$V" ]'; B=$V
mkdir -p "$T/i/mobile"; : > "$T/i/index.html"; : > "$T/i/mobile/version.json"; tar -C "$T/i" -czf "$T/interface.tgz" .
V=$(publier v6c); auto; ok "interface fabriquée par GitHub : téléchargée et utilisée" '[ "$(E deploye)" = "$V" ] && grep -q "compose build pret" "$T/appels" && ! grep -q "compose build fabrique" "$T/appels"'
echo abime > "$T/interface.tgz"; V=$(publier v6d); auto; ok "téléchargement abîmé : fabriquée sur place" '[ "$(E deploye)" = "$V" ] && grep -q "compose build fabrique" "$T/appels" && [ ! -f "$T/rzi-camp/frontend/interface-prete.tar.gz" ]'; B=$V
publier v7 > /dev/null; echo "à la main" >> "$S"; auto; ok "fichier modifié à la main : arrêt, modification gardée" '[ "$(E deploye)" = "$B" ] && grep -q "à la main" "$S" && [ ! -s "$T/appels" ]'
auto --arreter; ok "arrêt : ligne retirée, autres tâches gardées" '! grep -q mise-a-jour-auto "$T/cron" && grep -q autre-tache "$T/cron"'
[ $KO = 0 ] && echo "TOUT EST BON" || { cat "$HOME/.rzi-camp-maj/journal.log"; exit 1; }
