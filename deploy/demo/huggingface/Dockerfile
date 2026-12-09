# DÉMO PUBLIQUE de SiteLife pour HUGGING FACE SPACES (gratuit, sans carte bancaire).
# Ce fichier et README.md sont les DEUX SEULS fichiers à mettre dans l'espace Hugging Face :
# il récupère lui-même le code public sur GitHub, puis construit la même image que deploy/demo/Dockerfile.
# Pour mettre la démo à jour : Settings de l'espace → « Factory rebuild ».
# Voir deploy/demo/LISEZMOI.md. Fichier généré depuis deploy/demo/Dockerfile : garder les deux identiques.

FROM alpine/git AS source
ARG BRANCHE=main
RUN git clone --depth 1 --branch "$BRANCHE" https://github.com/GARO21225/rzi-camp.git /src

FROM node:20-alpine AS interface
WORKDIR /app
COPY --from=source /src/frontend/package.json /src/frontend/package-lock.json ./
RUN npm install
COPY --from=source /src/frontend/ .
COPY --from=source /src/deploy/demo/logo-demo.png /tmp/logo-demo.png
COPY --from=source /src/deploy/demo/neutraliser-marque.sh /tmp/neutraliser-marque.sh
# VITE_API_URL vide : l'interface appelle l'API à la même adresse que la page (nginx du conteneur)
RUN sh /tmp/neutraliser-marque.sh /app && VITE_API_URL= npm run build

FROM python:3.14-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc nginx redis-server gettext-base \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=source /src/backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=source /src/backend/ .
COPY --from=source /src/deploy/demo/reglages_demo.py ./reglages_demo.py
# Dossiers où l'appli écrit : ouverts à tous, pour tourner aussi sans être root (Hugging Face)
RUN rm -f db.sqlite3 && mkdir -p /data /demo /app/media && chmod 777 /data /app/media
COPY --from=interface /app/dist /usr/share/nginx/html-demo
COPY --from=source /src/deploy/demo/bandeau-demo.js /src/deploy/demo/robots.txt /usr/share/nginx/html-demo/
COPY --from=source /src/deploy/demo/demarrer.sh /src/deploy/demo/donnees_demo.py /src/deploy/demo/nginx.conf.modele /demo/
# Hugging Face attend l'appli sur le port 7860 (app_port de README.md)
ENV PORT=7860 PYTHONUNBUFFERED=1
EXPOSE 7860
CMD ["sh", "/demo/demarrer.sh"]
