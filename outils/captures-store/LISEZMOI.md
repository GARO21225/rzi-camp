# Captures du Play Store et de l'App Store

Vrais écrans de l'application, avec une personne et des données fictives. Jamais la base de production.

1. Base neuve, à part : `DEMO_DB=<chemin>/captures.sqlite3`, `DJANGO_SETTINGS_MODULE=reglages_demo` (fichier `deploy/demo/reglages_demo.py`, son dossier dans `PYTHONPATH`), puis `migrate` et `seed_db --demo`.
2. `python manage.py shell < deploy/demo/donnees_demo.py`, puis `JETON=<chemin>/jeton.json python manage.py shell < outils/captures-store/donnees.py`.
3. Lancer daphne (port 8000) et `npx vite --port 5173`.
4. `node outils/captures-store/captures.mjs <chemin>/jeton.json frontend/store-assets`

Titres, écrans et tailles : en tête de `captures.mjs`.
