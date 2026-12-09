#!/bin/sh
# DÉMO PUBLIQUE : remplace le nom du camp réel par un nom neutre dans les sources de l'interface,
# UNIQUEMENT dans l'image Docker de démo (le dépôt et la production ne sont pas touchés).
# Usage : neutraliser-marque.sh <dossier frontend>
set -e
cd "$1"
grep -rlE "ROXGOLD|Roxgold|SANGO" src index.html | while read -r f; do
  sed -i \
    -e 's/ROXGOLD · SANGO SITE REGISTER/DEMO CAMP REGISTER/g' \
    -e 's/ROXGOLD · REGISTRE SITE SANGO/REGISTRE DU CAMP DÉMO/g' \
    -e 's/ROXGOLD SITELIFE/SITELIFE/g' \
    -e 's/Roxgold SiteLife/SiteLife/g' \
    -e 's/Roxgold Mining Sango/Camp Démo/g' \
    -e 's/Camp Roxgold Sango/Camp Démo/g' \
    -e 's/ROXGOLD SANGO/CAMP DÉMO/g' \
    -e 's/ROXGOLD Sango/Camp Démo/g' \
    -e 's/Roxgold Sango/Camp Démo/g' \
    -e 's/SITE SANGO/SITE DÉMO/g' \
    -e 's/SANGO SITE/DEMO SITE/g' \
    "$f"
done
# Logo par défaut remplacé par un logo neutre « SiteLife DÉMO »
cp /tmp/logo-demo.png public/roxgold-logo.png
echo "Marque neutralisée."
