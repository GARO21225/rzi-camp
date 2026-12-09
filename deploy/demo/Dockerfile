# DÉMO PUBLIQUE de SiteLife — un seul conteneur (interface + API), données 100 % fictives.
# Construction depuis la RACINE du dépôt :  docker build -f deploy/demo/Dockerfile -t sitelife-demo .
# Lancement :                               docker run -p 10000:10000 sitelife-demo
# N'a aucun lien avec la production (docker-compose.yml) : autre image, autre base, jetable.

FROM node:20-alpine AS interface
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm install
COPY frontend/ .
COPY deploy/demo/logo-demo.png /tmp/logo-demo.png
COPY deploy/demo/neutraliser-marque.sh /tmp/neutraliser-marque.sh
# VITE_API_URL vide : l'interface appelle l'API à la même adresse que la page (nginx du conteneur)
RUN sh /tmp/neutraliser-marque.sh /app && VITE_API_URL= npm run build

FROM python:3.14-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc nginx redis-server gettext-base \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ .
COPY deploy/demo/reglages_demo.py ./reglages_demo.py
# Dossiers où l'appli écrit : ouverts à tous, pour tourner aussi sans être root (Hugging Face)
RUN rm -f db.sqlite3 && mkdir -p /data /demo /app/media && chmod 777 /data /app/media
COPY --from=interface /app/dist /usr/share/nginx/html-demo
COPY deploy/demo/bandeau-demo.js deploy/demo/robots.txt /usr/share/nginx/html-demo/
COPY deploy/demo/demarrer.sh deploy/demo/donnees_demo.py deploy/demo/nginx.conf.modele /demo/
ENV PORT=10000 PYTHONUNBUFFERED=1
EXPOSE 10000
CMD ["sh", "/demo/demarrer.sh"]
