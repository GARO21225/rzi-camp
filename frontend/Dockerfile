ARG SOURCE=fabrique
FROM node:22-alpine AS fabrique
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Vide par défaut : src/api/index.js détecte alors l'URL de l'API tout
# seul via window.location.origin (même hôte que la page, nginx proxie déjà
# /api/ vers le backend) - laisser ce build arg vide permet à la même image
# de fonctionner qu'on y accède par l'IP brute OU par un nom de domaine,
# sans reconstruire l'image ni coder une adresse en dur ici. Ne définir
# VITE_API_URL explicitement (docker-compose.yml ou --build-arg) que si
# l'API est un jour servie depuis un hôte VRAIMENT différent du frontend.
ARG VITE_API_URL=
ENV VITE_API_URL=$VITE_API_URL
RUN apk add --no-cache zip && sh construire.sh

# Interface déjà fabriquée par GitHub (25/12/2026) : la fabriquer ici demande 2 Go de mémoire, deux fois, sur un serveur qui en a
# 3,7 : toute l'appli ralentissait à chaque mise à jour. deploy/mise-a-jour-auto.sh la télécharge et choisit « pret » ; sans
# elle, « fabrique » (ci-dessus) prend le relais. BuildKit n'exécute que l'étape choisie.
FROM alpine AS pret
COPY interface-prete.tar.gz /
RUN mkdir -p /app/dist && tar -xzf /interface-prete.tar.gz -C /app/dist && test -f /app/dist/index.html && test -f /app/dist/mobile/version.json

FROM ${SOURCE} AS build

FROM nginx:alpine
RUN apk add --no-cache openssl
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY docker-entrypoint-ssl.sh /docker-entrypoint.d/40-ssl-cert.sh
RUN chmod +x /docker-entrypoint.d/40-ssl-cert.sh
EXPOSE 80 443
