from django.apps import AppConfig


class GuesthouseConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "guesthouse"
    verbose_name = "Guest House"

    def ready(self):
        from . import transferts  # noqa: F401  (le transfert aéroport suit les changements du séjour)
        from . import residents_permanents  # noqa: F401  (un séjour « permanent » ouvre un droit sur la chambre)
