from django.apps import AppConfig
class AccountsConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'accounts'
    def ready(self):
        import accounts.signals
        from django.db.backends.signals import connection_created
        from rzi_camp.pulse import surveiller_ecritures
        connection_created.connect(surveiller_ecritures, dispatch_uid="pouls")
