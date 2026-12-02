"""Ressources du serveur : disque (« ROM »), mémoire (RAM), processeur — et PRÉVISION.

But (demande d'Edgar) : anticiper le moment où il faudra plus de disque ou de RAM, au lieu de le
découvrir le jour où l'appli tombe. Le backend tourne dans Docker, mais :
- /proc/meminfo et /proc/loadavg montrent la machine entière (Docker ne les isole pas) ;
- os.statvfs() sur le volume des médias montre le disque de la machine (volumes Docker) ;
- /sys/fs/cgroup montre la mémoire du conteneur backend lui-même (limite mem_limit de docker-compose).
Mesure toutes les 10 min (planificateur d'asgi.py), une ligne MesureServeur par jour (pic + moyenne).
Prévision : droite de tendance de la place disque sur les 60 derniers jours.
"""
import os
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth.models import User
from django.db import connection
from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import MesureServeur

GO = 1024 ** 3
INTERVALLE_S = 600
SEUIL_DISQUE = 0.90      # au-delà : agrandir le disque
SEUIL_RAM = 0.90         # pic de mémoire « tendu »


def _est_admin(u):
    return u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"


# ── Lectures (chacune renvoie None si l'information n'existe pas sur ce système) ──
def lire_memoire(chemin="/proc/meminfo"):
    try:
        v = {}
        for ligne in Path(chemin).read_text().splitlines():
            k, _, reste = ligne.partition(":")
            v[k.strip()] = int(reste.split()[0]) * 1024
        total = v["MemTotal"]
        dispo = v.get("MemAvailable", v.get("MemFree", 0) + v.get("Cached", 0))
        return {"total": total, "utilisee": total - dispo,
                "swap_total": v.get("SwapTotal", 0), "swap_utilise": v.get("SwapTotal", 0) - v.get("SwapFree", 0)}
    except Exception:
        return None


def lire_disque(chemin=None):
    """Disque des volumes Docker (médias), sinon celui du système."""
    for c in ([chemin] if chemin else [settings.MEDIA_ROOT, "/"]):
        try:
            s = os.statvfs(str(c))
        except Exception:
            continue
        total = s.f_blocks * s.f_frsize
        return {"total": total, "utilise": total - s.f_bfree * s.f_frsize, "libre": s.f_bavail * s.f_frsize}
    return None


def lire_charge():
    try:
        return round(os.getloadavg()[1] / (os.cpu_count() or 1), 2), os.cpu_count() or 1
    except Exception:
        return None, os.cpu_count() or 1


def lire_conteneur(base="/sys/fs/cgroup"):
    """Mémoire du conteneur backend (cgroup v2, sinon v1) : {"utilisee", "limite"|None}."""
    def lire(*noms):
        for n in noms:
            try:
                return Path(base, n).read_text().strip()
            except Exception:
                continue
        return None
    u = lire("memory.current", "memory/memory.usage_in_bytes")
    if u is None:
        return None
    lim = lire("memory.max", "memory/memory.limit_in_bytes")
    lim = int(lim) if lim and lim.isdigit() and int(lim) < 1 << 60 else None
    return {"utilisee": int(u), "limite": lim}


def _taille_dossier(d):
    total = 0
    try:
        for racine, _, fichiers in os.walk(d):
            for f in fichiers:
                try:
                    total += os.lstat(os.path.join(racine, f)).st_size
                except OSError:
                    pass
    except Exception:
        return None
    return total


def taille_base():
    try:
        if connection.vendor == "postgresql":
            with connection.cursor() as c:
                c.execute("SELECT pg_database_size(current_database())")
                return int(c.fetchone()[0])
        nom = connection.settings_dict.get("NAME")
        return os.path.getsize(nom) if nom and os.path.exists(str(nom)) else None
    except Exception:
        return None


def _dossier_sauvegardes():
    return Path(os.environ.get("SAUVEGARDES_DIR", "/sauvegardes"))


# ── Mesure (planificateur) ──
def mesurer(forcer=False):
    """Appelé chaque minute par le planificateur : mesure au plus toutes les 10 min.
    Met à jour la ligne du jour (pic / moyenne) ; tailles base/médias/sauvegardes une fois par jour."""
    from django.core.cache import cache
    if forcer:
        cache.set("mesure_serveur", 1, INTERVALLE_S - 30)
    elif not cache.add("mesure_serveur", 1, INTERVALLE_S - 30):
        return None
    m, d = lire_memoire(), lire_disque()
    charge, _ = lire_charge()
    jour, _ = MesureServeur.objects.get_or_create(date=timezone.localdate())
    if d:
        jour.disque_total, jour.disque_utilise = d["total"], d["utilise"]
    if m:
        jour.ram_total = m["total"]
        jour.ram_pic = max(jour.ram_pic, m["utilisee"])
        jour.ram_somme += m["utilisee"]
        jour.nb_mesures += 1
        jour.swap_pic = max(jour.swap_pic, m["swap_utilise"])
    if charge is not None:
        jour.charge_pic = max(jour.charge_pic, charge)
    if jour.base_octets is None:
        jour.base_octets = taille_base()
        jour.medias_octets = _taille_dossier(settings.MEDIA_ROOT)
        sv = _dossier_sauvegardes()
        jour.sauvegardes_octets = _taille_dossier(sv) if sv.is_dir() else None
    jour.save()
    return jour


# ── Analyse ──
def _tendance(points):
    """Pente (octets / jour) d'une droite des moindres carrés sur [(jour_index, valeur)]."""
    n = len(points)
    if n < 2:
        return None
    mx = sum(x for x, _ in points) / n
    my = sum(y for _, y in points) / n
    den = sum((x - mx) ** 2 for x, _ in points)
    return sum((x - mx) * (y - my) for x, y in points) / den if den else None


def analyser(mesures=None, aujourd_hui=None):
    aujourd_hui = aujourd_hui or timezone.localdate()
    if mesures is None:
        mesures = list(MesureServeur.objects.filter(date__gte=aujourd_hui - timedelta(days=90)).order_by("date"))
    conseils = []
    disque = ram = None
    avec_disque = [x for x in mesures if x.disque_total]
    if avec_disque:
        der = avec_disque[-1]
        pct = der.disque_utilise / der.disque_total
        recents = [x for x in avec_disque if x.date >= aujourd_hui - timedelta(days=60)]
        etendue = (recents[-1].date - recents[0].date).days if recents else 0
        pente = _tendance([((x.date - recents[0].date).days, x.disque_utilise) for x in recents]) if len(recents) >= 5 and etendue >= 7 else None
        avant_seuil = avant_plein = None
        if pente and pente > 0:
            avant_seuil = max(0, int((SEUIL_DISQUE * der.disque_total - der.disque_utilise) / pente))
            avant_plein = max(0, int((der.disque_total - der.disque_utilise) / pente))
        disque = {"total": der.disque_total, "utilise": der.disque_utilise, "pourcentage": round(pct * 100, 1),
                  "croissance_par_mois": int(pente * 30) if pente is not None else None,
                  "jours_avant_90": avant_seuil, "jours_avant_plein": avant_plein,
                  "date_90": (aujourd_hui + timedelta(days=avant_seuil)).isoformat() if avant_seuil is not None else None}
        libre_go = (der.disque_total - der.disque_utilise) / GO
        if pct >= SEUIL_DISQUE:
            conseils.append({"niveau": "critique", "type": "disque",
                             "texte": f"Disque presque plein ({disque['pourcentage']} %, {libre_go:.1f} Go libres) : agrandir le disque du serveur MAINTENANT."})
        elif avant_seuil is not None and avant_seuil <= 30:
            conseils.append({"niveau": "alerte", "type": "disque",
                             "texte": f"Au rythme actuel, le disque atteindra 90 % dans environ {avant_seuil} jours : commander un disque plus grand."})
        elif avant_seuil is not None and avant_seuil <= 120:
            conseils.append({"niveau": "attention", "type": "disque",
                             "texte": f"Disque à 90 % prévu dans environ {avant_seuil} jours : prévoir l'agrandissement au budget."})
        elif pente is None:
            conseils.append({"niveau": "info", "type": "disque",
                             "texte": "Prévision du disque disponible après une semaine de mesures."})
    avec_ram = [x for x in mesures if x.ram_total and x.nb_mesures]
    if avec_ram:
        der = avec_ram[-1]
        semaine = [x for x in avec_ram if x.date > aujourd_hui - timedelta(days=7)]
        tendus = [x for x in semaine if x.ram_pic / x.ram_total >= SEUIL_RAM]
        moy = sum(x.ram_moyenne for x in semaine) / len(semaine) / der.ram_total if semaine else 0
        pic = max((x.ram_pic for x in semaine), default=0) / der.ram_total
        ram = {"total": der.ram_total, "pic_7j_pourcentage": round(pic * 100, 1), "moyenne_7j_pourcentage": round(moy * 100, 1),
               "jours_tendus_7j": len(tendus), "swap_pic": max((x.swap_pic for x in semaine), default=0)}
        if len(tendus) >= 3:
            conseils.append({"niveau": "alerte", "type": "ram",
                             "texte": f"Mémoire saturée {len(tendus)} jours sur 7 (pics à {ram['pic_7j_pourcentage']} %) : prévoir plus de RAM (passer à {_ram_suivante(der.ram_total)})."})
        elif moy >= 0.80 or tendus:
            conseils.append({"niveau": "attention", "type": "ram",
                             "texte": f"Mémoire souvent chargée (moyenne {ram['moyenne_7j_pourcentage']} %, pic {ram['pic_7j_pourcentage']} %) : à surveiller."})
        charges = [x for x in semaine if x.charge_pic >= 1.5]
        if len(charges) >= 3:
            conseils.append({"niveau": "attention", "type": "cpu",
                             "texte": f"Processeur très sollicité {len(charges)} jours sur 7 : envisager plus de cœurs (vCPU)."})
    if not conseils:
        conseils.append({"niveau": "ok", "type": "general", "texte": "Ressources suffisantes : aucune augmentation à prévoir pour l'instant."})
    return {"disque": disque, "ram": ram, "conseils": conseils}


def _ram_suivante(octets):
    go = max(1, round(octets / GO))
    for palier in (2, 4, 8, 16, 32, 64, 128):
        if palier > go:
            return f"{palier} Go"
    return f"{go * 2} Go"


def alerter_si_ressources_tendues():
    """Planificateur : prévient les admins (cloche + push + WhatsApp « alertes ») au plus UNE fois par
    semaine et par sujet (disque / RAM) quand une augmentation devient nécessaire."""
    from django.core.cache import cache
    from evenements.models import SimpleNotification
    if not MesureServeur.objects.exists():
        return 0
    envoyees = 0
    semaine = timezone.localdate().isocalendar()
    for c in analyser()["conseils"]:
        if c["niveau"] not in ("alerte", "critique"):
            continue
        if not cache.add(f"alerte_ressources_{c['type']}_{semaine[0]}_{semaine[1]}", 1, 8 * 24 * 3600):
            continue
        titre = "🖥️ Serveur : disque à agrandir" if c["type"] == "disque" else "🖥️ Serveur : mémoire (RAM) à augmenter"
        for u in User.objects.filter(is_active=True).filter(Q(is_staff=True) | Q(is_superuser=True) | Q(profile__role="admin")).distinct():
            SimpleNotification.objects.create(user=u, titre=titre, type_notif="alerte",
                                              message=f"{c['texte']} Détails : Diagnostic → Ressources du serveur.")
        envoyees += 1
    return envoyees


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def ressources(request):
    if not _est_admin(request.user):
        return Response({"detail": "Réservé aux administrateurs."}, status=403)
    if not MesureServeur.objects.filter(date=timezone.localdate()).exists():
        mesurer(forcer=True)
    m, d, cont = lire_memoire(), lire_disque(), lire_conteneur()
    charge, coeurs = lire_charge()
    du_jour = MesureServeur.objects.filter(date=timezone.localdate()).first()
    historique = list(MesureServeur.objects.filter(date__gte=timezone.localdate() - timedelta(days=90)).order_by("date"))
    return Response({
        "actuel": {"memoire": m, "disque": d, "charge": charge, "coeurs": coeurs, "backend": cont,
                   "base_octets": du_jour.base_octets if du_jour else None,
                   "medias_octets": du_jour.medias_octets if du_jour else None,
                   "sauvegardes_octets": du_jour.sauvegardes_octets if du_jour else None},
        **analyser(historique),
        "historique": [{"date": x.date.isoformat(), "disque_utilise": x.disque_utilise, "disque_total": x.disque_total,
                        "ram_pic": x.ram_pic, "ram_moyenne": x.ram_moyenne, "ram_total": x.ram_total,
                        "base_octets": x.base_octets} for x in historique],
    })
