"""Sessions révocables : après un changement ou une réinitialisation du mot de passe, les jetons
(JWT) émis AVANT sont refusés — sur tous les appareils, y compris pour « rafraîchir » la session.

Avant le 02/12/2026, un téléphone perdu ou un mot de passe volé restait connecté jusqu'à
l'expiration du jeton (24 h, et le jeton de rafraîchissement 7 jours) même après le changement.
"""
from django.core.cache import cache
from django.utils import timezone
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed, InvalidToken
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken

_CLE = "sessions_valides_depuis:{}"


def _limite(user_id):
    """Horodatage (secondes) avant lequel les jetons de ce compte sont refusés, ou 0."""
    v = cache.get(_CLE.format(user_id))
    if v is None:
        from .models import Profile
        d = Profile.objects.filter(user_id=user_id).values_list("sessions_valides_depuis", flat=True).first()
        v = int(d.timestamp()) if d else 0
        cache.set(_CLE.format(user_id), v, 300)
    return v


def jeton_revoque(user_id, iat):
    lim = _limite(user_id)
    return bool(lim and iat is not None and int(iat) < lim)


def revoquer_sessions(user):
    """Déconnecte TOUS les appareils de ce compte. Renvoie de nouveaux jetons pour l'appareil courant."""
    from .models import Profile
    maintenant = timezone.now()
    Profile.objects.update_or_create(user=user, defaults={"sessions_valides_depuis": maintenant})
    cache.delete(_CLE.format(user.pk))
    nouveau = RefreshToken.for_user(user)
    return {"access": str(nouveau.access_token), "refresh": str(nouveau)}


class JWTAuthenticationRevocable(JWTAuthentication):
    def authenticate(self, request):
        r = super().authenticate(request)
        if r:
            from .perimetres import poser_espace
            poser_espace(request, r[0])
        return r

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if jeton_revoque(user.pk, validated_token.get("iat")):
            raise AuthenticationFailed("Session expirée : le mot de passe a été changé. Reconnectez-vous.", code="session_revoquee")
        return user


class RafraichissementRevocableSerializer(TokenRefreshSerializer):
    def validate(self, attrs):
        jeton = RefreshToken(attrs["refresh"])
        if jeton_revoque(jeton.get("user_id"), jeton.get("iat")):
            raise InvalidToken("Session expirée : le mot de passe a été changé.")
        return super().validate(attrs)
