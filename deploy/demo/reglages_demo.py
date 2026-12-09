# DÉMO PUBLIQUE : réglages de production + base SQLite jetable (copié dans /app par deploy/demo/Dockerfile).
# Le chemin de la base vient de DEMO_DB, pour pouvoir préparer une base neuve à côté de celle en service.
import os
from rzi_camp.settings import *  # noqa: F401,F403

DATABASES = {"default": {
    "ENGINE": "django.db.backends.sqlite3",
    "NAME": os.environ.get("DEMO_DB", "/data/db.sqlite3"),
    "OPTIONS": {"timeout": 20},   # plusieurs requêtes à la fois : attendre plutôt que « database is locked »
}}
