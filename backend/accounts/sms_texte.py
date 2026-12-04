"""
Texte d'un SMS ramené à l'alphabet SMS standard (GSM 03.38), juste avant l'envoi.

Pourquoi (04/12/2026, demande d'Edgar : « il n'y a pas d'emoji dans les SMS ») : un seul emoji ou
caractère hors de cet alphabet (« — », « ’ », ê, ç…) fait passer TOUT le message en Unicode :
70 caractères par SMS au lieu de 160 (donc 2 à 3 fois plus de SMS facturés) et, sur certains
téléphones, des carrés ou des « ? » à la place. Les accents courants de l'alphabet SMS
(é è à ù ì ò É Ç) sont gardés.
"""
import re
import unicodedata

# Alphabet SMS de base + extension (GSM 03.38)
_GSM = set(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?"
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
    "^{}\\[~]|€"
)
_REMPLACEMENTS = {
    "—": "-", "–": "-", "‑": "-", "’": "'", "‘": "'", "‚": "'", "“": '"', "”": '"', "„": '"',
    "«": '"', "»": '"', "…": "...", " ": " ", " ": " ", "•": "-", "·": "-", "→": "->",
    "œ": "oe", "Œ": "OE", "ç": "c", "À": "A", "È": "E", "Ê": "E", "Ë": "E", "Î": "I", "Ï": "I",
    "Ô": "O", "Ù": "U", "Û": "U", "Â": "A",
}


def texte_sms(message: str) -> str:
    sortie = []
    for c in str(message or ""):
        if c in _GSM:
            sortie.append(c)
        elif c in _REMPLACEMENTS:
            sortie.append(_REMPLACEMENTS[c])
        else:
            # ê → e, â → a, ô → o… ; tout le reste (emojis, symboles) disparaît
            base = unicodedata.normalize("NFD", c)[0]
            sortie.append(base if base in _GSM else "")
    # espaces doublés / en fin de ligne laissés par un emoji retiré
    texte = re.sub(r"[ \t]{2,}", " ", "".join(sortie))
    return re.sub(r" +\n", "\n", texte).strip()
