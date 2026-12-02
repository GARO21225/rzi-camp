#!/usr/bin/env bash
# Vérifications lancées AUTOMATIQUEMENT avant chaque `git push` fait par Claude Code
# (hook PreToolUse de .claude/settings.json). Les mêmes que la CI GitHub, en plus court :
#   frontend : eslint (erreurs), tests vitest (dont tests/reglesProjet.test.js), build
#   backend  : migrations à jour, tous les tests (dont rzi_camp/tests_qualite.py)
# Code de sortie 2 = push BLOQUÉ (Claude reçoit le message et doit corriger).
# Utilisable aussi à la main : bash scripts/verifier-avant-push.sh --force
set -u

ENTREE="$(cat 2>/dev/null || true)"
if [ "${1:-}" != "--force" ]; then
  # Seulement pour une commande contenant « git push » (le hook voit toutes les commandes Bash).
  printf '%s' "$ENTREE" | grep -q 'git[^|;&]*push' || exit 0
fi

RACINE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RACINE" || exit 0

# Déjà vérifié pour ce même état du code (nouvelle tentative de push) → pas de 2e passage.
EMPREINTE="$( (git rev-parse HEAD; git diff HEAD) 2>/dev/null | sha1sum | cut -c1-16)"
TEMOIN="$(cd "$(git rev-parse --git-dir 2>/dev/null || echo /tmp)" && pwd)/verif-avant-push-$EMPREINTE"
[ "${1:-}" != "--force" ] && [ -f "$TEMOIN" ] && exit 0

JOURNAL="$(cd "$(git rev-parse --git-dir 2>/dev/null || echo /tmp)" && pwd)/verif-avant-push-dernier.log"
: >"$JOURNAL"
ECHECS=()
etape() {  # etape "nom" commande...
  local nom="$1"; shift
  if ! "$@" >>"$JOURNAL" 2>&1; then ECHECS+=("$nom"); fi
}

# ── Frontend ──
if [ -d frontend ]; then
  pushd frontend >/dev/null
  [ -d node_modules ] || npm ci --no-audit --no-fund >>"$JOURNAL" 2>&1
  etape "eslint (frontend)" npx eslint src --quiet
  etape "tests vitest (frontend, dont règles du projet)" npx vitest run src/features src/utils src/components tests
  etape "build (frontend)" bash -c 'rm -rf dist && npm run build'
  popd >/dev/null
fi

# ── Backend ──
if [ -d backend ]; then
  pushd backend >/dev/null
  export DEBUG=True
  etape "migrations à jour (backend)" python manage.py makemigrations --check --dry-run
  etape "tests (backend, dont règles du projet)" python manage.py test --noinput --parallel 4
  popd >/dev/null
fi

if [ ${#ECHECS[@]} -eq 0 ]; then
  touch "$TEMOIN" 2>/dev/null
  exit 0
fi

{
  echo "PUSH BLOQUÉ par scripts/verifier-avant-push.sh — échec de : ${ECHECS[*]}"
  echo "Corriger puis relancer le push. Journal complet : $JOURNAL — extrait :"
  grep -E "^(FAIL|ERROR):|FAIL |×|✗|AssertionError|✘|error  " "$JOURNAL" | tail -30
} >&2
exit 2
