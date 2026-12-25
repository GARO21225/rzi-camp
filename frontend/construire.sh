#!/bin/sh
# Fabrique l'interface dans dist/ : le site + celle de l'APPLICATION INSTALLÉE (Android / iOS), publiée pour sa mise à jour
# automatique (src/utils/miseAJourAppli.js) : /mobile/version.json + /mobile/bundle-<version>.zip.
# Lancé par GitHub à chaque version de main (.github/workflows/ci.yml) ; par frontend/Dockerfile si le serveur doit s'en charger.
set -eu
cd "$(dirname "$0")"
npm run build
BUNDLE_VERSION=$(date -u +%Y%m%d%H%M%S); export BUNDLE_VERSION
env -u VITE_API_URL npx vite build --mode mobile --outDir dist-mobile
mkdir -p dist/mobile
(cd dist-mobile && zip -qr "../dist/mobile/bundle-$BUNDLE_VERSION.zip" .)
rm -rf dist-mobile
SHA=$(sha256sum "dist/mobile/bundle-$BUNDLE_VERSION.zip" | cut -d' ' -f1)
NATIF_MIN=$(node -p "JSON.parse(require('fs').readFileSync('natif-min.json')).natif_min")
printf '{"version":"%s","url":"/mobile/bundle-%s.zip","sha256":"%s","natif_min":%s}\n' "$BUNDLE_VERSION" "$BUNDLE_VERSION" "$SHA" "$NATIF_MIN" > dist/mobile/version.json
cat dist/mobile/version.json
