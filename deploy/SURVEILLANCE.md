# Surveillance de SiteLife

## Ce que l'appli surveille elle-même (planificateur d'`asgi.py`)
- **Rafale d'erreurs serveur** : 20 erreurs 500 en ~20 min → alerte aux admins (cloche + notification + copie WhatsApp « alertes »), au plus une par heure (`accounts/surveillance.py`).
- **Dossiers sans réponse** : chaque jour dès 8 h, un récapitulatif des demandes, pannes et plaintes en attente depuis plus de 24 h.
- **Sauvegardes** en retard, **disque / mémoire** du serveur (déjà en place, écran Diagnostic).

## Ce qu'elle ne peut PAS faire : prévenir si le serveur est complètement à l'arrêt
Il faut une sonde extérieure. Gratuit, 5 minutes :
1. Créer un compte sur https://uptimerobot.com (offre gratuite : 50 sondes, toutes les 5 min).
2. « Add New Monitor » → type **HTTP(s)**, URL : `https://app.roxgold-sitelife.com/api/ping/`, intervalle 5 min.
3. « Alert Contacts » : votre e-mail (et/ou l'appli UptimeRobot sur le téléphone pour les notifications).
4. Ajouter une 2e sonde sur `https://app.roxgold-sitelife.com/` (l'interface).

Vous êtes alors prévenu en quelques minutes si le site ne répond plus (panne du serveur, coupure réseau du VPS, certificat expiré).
