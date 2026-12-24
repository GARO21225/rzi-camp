
from rest_framework import viewsets, filters, status
from rzi_camp.allegement import sans_photos
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response
from rest_framework.permissions import AllowAny, IsAuthenticated
from accounts.permissions import TokenInQueryOrHeader
from django.db import transaction
from django.db.models import Q

from .models import (
    Departement, Entreprise,
    InductionRecord, Batiment, Personnel, OccupationHistory, Demande, Plainte, PlainteCategorie, ControleChambre,
    InductionCampConfig, InductionInfra, InductionRegle, ResidentPrincipal,
    InductionQuizQuestion, PointInteret, CheminCirculation, EquipementEPI
)

from .serializers import (
    DepartementSerializer, EntrepriseSerializer,
    BatimentSerializer, PersonnelSerializer, OccupationHistorySerializer,
    DemandeSerializer, InductionRecordSerializer, ResidentPrincipalSerializer, PlainteSerializer, PlainteCategorieSerializer, ControleChambreSerializer,
    InductionCampConfigSerializer, InductionInfraSerializer,
    InductionRegleSerializer, InductionQuizQuestionSerializer,
    InductionQuizQuestionPublicSerializer, PointInteretSerializer, CheminCirculationSerializer,
    EquipementEPISerializer
)

import csv, datetime, re
from django.http import HttpResponse
from natsort import natsorted
import logging
logger = logging.getLogger(__name__)

class PersonnelViewSet(viewsets.ModelViewSet):
    queryset = Personnel.objects.all()
    serializer_class = PersonnelSerializer
    filter_backends = [filters.SearchFilter]
    search_fields = ["nom","prenom","societe","numero"]

    def get_queryset(self):
        # select_related sur user + user__profile : le serializer accede a
        # obj.user.profile.role, obj.user.is_active et obj.user.username
        # pour CHAQUE personnel de la liste - sans ca, une liste de 200
        # personnes generait ~200-400 requetes supplementaires (N+1).
        qs = sans_photos(Personnel.objects.select_related("user", "user__profile", "induction"), self, "qr_code_data")
        t = self.request.query_params.get("type_personnel")
        if t: qs = qs.filter(type_personnel=t)
        actif = self.request.query_params.get("actif")
        if actif is not None: qs = qs.filter(actif=(actif.lower() == "true"))
        masse = self.request.query_params.get("cree_en_masse")
        if masse in ("1", "true"): qs = qs.filter(cree_en_masse=True)
        elif masse in ("0", "false"): qs = qs.filter(cree_en_masse=False)
        droit_mobilite = self.request.query_params.get("droit_mobilite")
        if droit_mobilite and droit_mobilite.lower() == "true":
            from django.db.models import Q
            qs = qs.filter(Q(type_personnel__in=["roxgold","sous_traitant"], mobilite_exclue=False) | Q(eligible_mobilite=True))
        return qs

    @action(detail=False, methods=['get'], permission_classes=[TokenInQueryOrHeader])
    def export_csv(self, request):
        """Export CSV du personnel - libre-service, pas besoin de passer par un dev. ADMIN seulement
        (noms, téléphones, matricules de tout le camp : était ouvert à tout compte connecté)."""
        u = request.user
        if not self._gere_fiches(u):
            return Response({"error": "Réservé aux administrateurs."}, status=403)
        qs = self.get_queryset()
        actif = request.query_params.get("actif")
        if actif in ("true", "1"): qs = qs.filter(actif=True)
        elif actif in ("false", "0"): qs = qs.filter(actif=False)
        type_personnel = request.query_params.get("type_personnel")
        if type_personnel: qs = qs.filter(type_personnel=type_personnel)
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = "attachment; filename=personnel_rzi.csv"
        response.write("\ufeff")
        writer = csv.writer(response, delimiter=";")
        writer.writerow(["Nom","Prenom","Societe","Matricule","Type","Profil","Expatrie","Pays origine",
                          "Telephone","WhatsApp","Email","Actif","Date creation"])
        for p in qs.select_related("user").order_by("nom","prenom"):
            writer.writerow([p.nom, p.prenom, p.societe, p.numero,
                p.get_type_personnel_display(), p.profil,
                "Oui" if p.est_expatrie else "Non", p.pays_origine or "",
                p.telephone, p.numero_whatsapp, p.email,
                "Oui" if p.actif else "Non", p.date_creation.strftime("%Y-%m-%d") if p.date_creation else ""])
        return response

    @action(detail=False, methods=['post'])
    def import_csv_data(self, request):
        """Import massif du personnel depuis les données CSV préparées par le frontend."""
        u = request.user
        if not self._gere_fiches(u):
            return Response({"error":"Seul l'admin peut importer du personnel."}, status=403)
        from django.db import connection
        from accounts.models import Parametre
        from accounts.contact_validation import valider_contact_selon_canal
        from accounts.notifications import envoyer_identifiants

        rows = request.data.get('rows', [])
        ok = 0
        errors = []
        canal_otp = Parametre.get('canal_otp', 'sms')
        identifiants_envoyes = 0
        identifiants_echecs = []

        def clean(value):
            return str(value or '').strip()

        def normalize_phone(value):
            # Reutilise desormais PhoneNumberService (accounts/phone.py) -
            # meme logique exactement, plus dupliquee ici.
            from accounts.phone import normaliser
            return normaliser(value)

        for i, row in enumerate(rows):
            nom = clean(row.get('nom')).upper()
            prenom = clean(row.get('prenom')).upper()

            if not nom or not prenom:
                errors.append(f"Ligne {i + 2}: nom et prénom requis")
                continue

            # -------------------------
            # SOCIETE
            # -------------------------
            societe = clean(row.get('societe'))

            # -------------------------
            # TYPE
            # -------------------------
            type_p = clean(row.get('type_personnel')).lower()

            # Compatibilité avec les anciennes valeurs CSV
            if type_p in (
                'roxgold',
                'agent roxgold',
                'agent',
                'employe',
                'employé',
                'employee'
            ):
                type_p = 'roxgold'

                if not societe:
                    societe = 'ROXGOLD'

            elif type_p in (
                'sous-traitant',
                'sous_traitant',
                'sous traitant'
            ):
                type_p = 'sous_traitant'

            elif type_p in (
                'visiteur',
                'visiteur temporaire'
            ):
                type_p = 'visiteur'

            else:
                type_p = 'roxgold'

                if not societe:
                    societe = 'ROXGOLD'

            societe = societe.upper() or 'ROXGOLD'

            # -------------------------
            # TELEPHONE
            # -------------------------
            telephone = normalize_phone(row.get('telephone'))

            # WhatsApp : plus de repli silencieux sur le téléphone depuis le
            # durcissement "rend obligatoire les numéros et le numéro
            # whatsapp" - la colonne whatsapp doit être réellement remplie
            # (même règle que la création individuelle, où il n'y a jamais
            # eu un tel repli). Sans ça, une ligne CSV sans colonne whatsapp
            # passait silencieusement avec whatsapp = téléphone, ce qui
            # contredit l'obligation explicite des deux champs.
            whatsapp = normalize_phone(
                row.get('numero_whatsapp')
                or row.get('whatsapp')
            )

            # -------------------------
            # MATRICULE
            # -------------------------
            # numero = matricule.
            # Le téléphone reste dans telephone.
            matricule = clean(
                row.get('matricule')
                or row.get('numero')
            )

            email = clean(row.get('email'))

            # Contact obligatoire + format valide, selon le canal de
            # connexion configure (Parametrage -> canal_otp) - sans ca,
            # cette personne ne pourra jamais recevoir son code OTP ni
            # ses identifiants (demande explicite : "je pense qu'on doit
            # rendre des champ obligatoire et contraindre certains
            # format"). Meme regle que la creation individuelle
            # (PersonnelSerializer.validate()) - une ligne invalide est
            # IGNOREE (pas d'exception qui stopperait tout l'import), et
            # signalee dans "errors" comme les autres lignes invalides.
            erreurs_contact = valider_contact_selon_canal(canal_otp, telephone=telephone, numero_whatsapp=whatsapp, email=email)
            if erreurs_contact:
                errors.append(f"Ligne {i + 2}: " + " ".join(erreurs_contact))
                continue

            try:
                from django.utils import timezone
                with connection.cursor() as c:
                    c.execute(
                        """
                        INSERT INTO residences_personnel
                        (
                            nom,
                            prenom,
                            societe,
                            departement,
                            email,
                            numero,
                            telephone,
                            numero_whatsapp,
                            type_personnel,
                            telephone_2,
                            actif,
                            profil,
                            est_expatrie,
                            pays_origine,
                            eligible_mobilite,
                            mobilite_exclue,
                            qr_code_data,
                            qr_code_string,
                            login_genere,
                            password_genere,
                            date_creation,
                            cree_en_masse
                        )
                        VALUES (
                            %s, %s, %s, '', %s, %s, %s, %s, %s,
                            '', TRUE, 'agent', FALSE, '', FALSE, FALSE, '', '', '', '', %s, FALSE
                        )
                        RETURNING id
                        """,
                        [
                            nom,
                            prenom,
                            societe,
                            email,
                            matricule,
                            telephone,
                            whatsapp,
                            type_p,
                            # NOW() etait specifique a Postgres (echoue sous
                            # SQLite, la base utilisee par la suite de tests -
                            # jamais detecte faute de test sur ce chemin
                            # avant l'ajout de PersonnelImportCsvIdentifiantsTests) -
                            # une valeur Python parametree fonctionne sous
                            # les deux moteurs, sans rien changer en prod.
                            timezone.now(),
                        ]
                    )

                    pid = c.fetchone()[0]

                # Générer le QR
                p = Personnel.objects.get(pk=pid)

                try:
                    p.generer_qr()
                    Personnel.objects.filter(pk=pid).update(
                        qr_code_data=p.qr_code_data,
                        qr_code_string=p.qr_code_string
                    )
                except Exception:
                    logger.warning("normalize_phone : échec ignoré (non bloquant)", exc_info=True)

                # Générer le compte utilisateur + envoyer les identifiants
                # PAR LE CANAL CONFIGURE (meme fonction que la creation
                # individuelle - accounts.notifications.envoyer_identifiants -
                # demande explicite : "prend en compte creation individuel
                # et par importation"). N'echoue jamais la ligne si l'envoi
                # rate (comptabilise seulement pour le resume renvoye).
                try:
                    username, password = p.creer_utilisateur()
                    if username and password:
                        envoi = envoyer_identifiants(p, username, password)
                        if envoi.get("ok"):
                            identifiants_envoyes += 1
                        else:
                            identifiants_echecs.append(f"Ligne {i + 2} ({nom} {prenom}): {envoi.get('info')}")
                except Exception as e:
                    # Avant : avalé → la ligne comptait comme importée sans compte ni identifiants, sans le dire.
                    logger.exception("import CSV : compte / identifiants non créés (ligne %s)", i + 2)
                    identifiants_echecs.append(f"Ligne {i + 2} ({nom} {prenom}): compte non créé ({str(e)[:120]})")

                ok += 1

            except Exception as e:
                errors.append(
                    f"Ligne {i + 2}: {str(e)[:200]}"
                )

        return Response({
            'imported': ok,
            'errors': errors,
            'canal_otp': canal_otp,
            'identifiants_envoyes': identifiants_envoyes,
            'identifiants_echecs': identifiants_echecs,
        })

    def create(self, request, *args, **kwargs):
        if not self._gere_fiches(request.user):
            return Response({"error":"Seul l'admin peut créer du personnel."}, status=403)
        response = super().create(request, *args, **kwargs)
        p = Personnel.objects.get(id=response.data["id"])
        username, password = '', ''
        try:
            username, password = p.creer_utilisateur()
        except Exception as e:
            pass  # Ne pas bloquer si création user échoue
        data = dict(response.data)
        data["login_genere"] = username
        data["password_genere"] = password
        # Envoi automatique des identifiants, PAR LE CANAL CONFIGURE
        # (Parametrage -> canal_otp : sms/whatsapp/email) - en plus de
        # l'affichage a l'ecran (qui reste la SEULE facon de voir a
        # nouveau le mot de passe si cet envoi echoue ou si la coordonnee
        # est absente). N'echoue jamais la creation du compte si l'envoi
        # rate (accounts.notifications.envoyer_identifiants ne leve
        # jamais d'exception). Meme fonction utilisee par l'import CSV en
        # masse (import_csv_data ci-dessous) - un seul endroit a maintenir.
        if username and password:
            from accounts.notifications import envoyer_identifiants
            data["identifiants_envoyes"] = envoyer_identifiants(p, username, password)
        # Notifier uniquement sécurité, médical, agent d'accueil
        try:
            from evenements.models import SimpleNotification
            PROFILS_NOTIF = ['securite', 'medical', 'admin']
            destinataires = Personnel.objects.filter(
                profil__in=PROFILS_NOTIF, user__isnull=False
            ).select_related('user').exclude(user=request.user)[:20]
            for pers in destinataires:
                SimpleNotification.objects.create(
                    user=pers.user,
                    titre='👋 Nouveau personnel enregistré',
                    message=f"{p.prenom} {p.nom} ({p.societe or 'N/A'}) vient d'arriver. Préparez l'accueil et l'induction QHSE.",
                    type_notif='induction', lu=False
                )
        except Exception:
            logger.warning("create : échec ignoré (non bloquant)", exc_info=True)
        return Response(data, status=201)


    @action(detail=False, methods=["post"])
    def regenerer_tous_qr(self, request):
        """Régénère les QR codes de tous les personnels (admin)"""
        user = request.user
        is_admin = user.is_staff or user.is_superuser or (hasattr(user,'profile') and user.profile.role=='admin')
        if not is_admin:
            return Response({"error":"Admin uniquement"}, status=403)
        count = 0
        for p in Personnel.objects.all():
            p.generer_qr()
            count += 1
        return Response({"ok":True,"regenerated":count,"message":f"{count} QR régénérés"})
    @action(detail=True, methods=["post"])
    def regenerer_qr(self, request, pk=None):
        if not self._gere_fiches(request.user):
            return Response({"error": "Réservé aux administrateurs."}, status=403)
        p = self.get_object()
        p.qr_code_data = ""; p.qr_code_string = ""
        p.save(update_fields=["qr_code_data","qr_code_string"])
        p.generer_qr(); p.refresh_from_db()
        return Response(PersonnelSerializer(p).data)

    @action(detail=True, methods=["post"])
    def regenerer_compte(self, request, pk=None):
        user = request.user
        if not (user.is_staff or user.is_superuser or (hasattr(user, 'profile') and user.profile.role == 'admin')):
            return Response({"error":"Admin uniquement"}, status=403)
        p = self.get_object()
        username, password = p.creer_utilisateur()
        # Comme à la création : les nouveaux identifiants partent aussi par
        # le canal configuré (SMS/WhatsApp/email), en plus de l'affichage.
        from accounts.notifications import envoyer_identifiants
        envoi = envoyer_identifiants(p, username, password, regeneration=True)
        return Response({"login":username,"password":password,"identifiants_envoyes":envoi})

    @action(detail=True, methods=["patch"])
    def assigner_role(self, request, pk=None):
        user = request.user
        is_admin = user.is_staff or user.is_superuser or (hasattr(user,'profile') and user.profile.role=='admin')
        if not is_admin:
            return Response({"error":"Admin uniquement"}, status=403)
        p = self.get_object()
        role = request.data.get("role")
        from accounts.models import RoleCustom
        valid_roles = list(RoleCustom.objects.values_list("code", flat=True))
        if not role or role not in valid_roles:
            return Response({"error":f"Role invalide. Valeurs acceptées: {valid_roles}"}, status=400)
        from accounts.models import Profile
        from accounts.perimetres import ROLES_ADMINISTRATION, ROLES_STAFF, est_super_admin
        ancien = getattr(getattr(p.user, "profile", None), "role", "") if p.user else ""
        if (role in ROLES_ADMINISTRATION or ancien in ROLES_ADMINISTRATION) and not est_super_admin(user):
            return Response({"error": "Seul un Super Admin peut attribuer ou retirer un rôle d'administration."}, status=403)
        if p.user:
            prof, _ = Profile.objects.get_or_create(user=p.user)
            prof.role = role
            prof.save(update_fields=["role"])
            # BUG REEL CORRIGE ICI : is_staff n'etait mis a jour QUE lors
            # d'une promotion vers 'admin' - jamais remis a False lors
            # d'une retrogradation (admin -> agent, par ex). Or le
            # frontend (store.js isAdmin()) regarde is_staff EN PREMIER,
            # avant meme profile.role - une personne retrogradee gardait
            # donc tous ses acces/bannière admin jusqu'a ce que quelqu'un
            # pense a decocher is_staff a la main. On ne touche jamais
            # is_superuser (compte technique, jamais gere par ce role
            # metier).
            if role in ROLES_STAFF:   # « admin » (Super Admin) et « admin_camp » administrent le camp
                if not p.user.is_staff:
                    p.user.is_staff = True
                    p.user.save(update_fields=["is_staff"])
            elif p.user.is_staff and not p.user.is_superuser:
                p.user.is_staff = False
                p.user.save(update_fields=["is_staff"])
        return Response({"ok":True,"role":role,"message":f"Role '{role}' attribué à {p.nom} {p.prenom}"})

    @staticmethod
    def _historique_autorise(user, personnel):
        """Chaque agent ne voit que SON historique ; la gestion (admin, manager, superviseur, camp boss) voit tout."""
        return OccupationHistoryViewSet._voit_tout(user) or personnel.user_id == user.id

    @action(detail=True, methods=["get"])
    def historique_voyages(self, request, pk=None):
        p = self.get_object()
        if not self._historique_autorise(request.user, p):
            return Response({"error": "Vous ne pouvez consulter que votre propre historique."}, status=403)
        from voyages.models import Voyage
        voys = Voyage.objects.filter(personnel=p).order_by("-date_depart")
        return Response({
            "personnel": f"{p.nom} {p.prenom}",
            "societe": p.societe,
            "total_voyages": voys.count(),
            "en_voyage": voys.filter(statut="en_voyage").count(),
            "destinations_uniques": list(set(v.destination for v in voys if v.destination)),
            "voyages": [{
                "id":v.id, "destination":v.destination or "Non spécifiée",
                "motif":v.motif, "date_depart":str(v.date_depart),
                "date_depart_effective":str(v.date_depart_effective) if v.date_depart_effective else None,
                "date_retour_prevue":str(v.date_retour_prevue),
                "date_retour_effective":str(v.date_retour_effective) if v.date_retour_effective else None,
                "statut":v.get_statut_display() if hasattr(v,"get_statut_display") else v.statut,
                "chambre":v.batiment.residence if v.batiment else None,
            } for v in voys]
        })

    @action(detail=True, methods=["get"])
    def historique_chambres(self, request, pk=None):
        p = self.get_object()
        if not self._historique_autorise(request.user, p):
            return Response({"error": "Vous ne pouvez consulter que votre propre historique."}, status=403)
        date_debut = request.query_params.get("date_debut")
        date_fin = request.query_params.get("date_fin")
        qs = OccupationHistory.objects.filter(personnel=p).select_related("batiment")
        if date_debut: qs = qs.filter(date_arrivee__gte=date_debut)
        if date_fin: qs = qs.filter(date_arrivee__lte=date_fin)
        return Response(OccupationHistorySerializer(qs, many=True).data)


    @classmethod
    def _gere_fiches(cls, user):
        """Voir / créer / modifier les fiches du personnel : admins du camp + Admin Guest House (16/12/2026,
        Edgar : « il doit pouvoir voir le personnel et créer »). Suppression, import en masse et rôles
        d'administration restent aux admins (assigner_role : Super Admin pour les rôles d'administration)."""
        from accounts.perimetres import role_de, ROLE_ADMIN_GUESTHOUSE
        return cls._is_admin(user) or (user.is_authenticated and role_de(user) == ROLE_ADMIN_GUESTHOUSE)

    # ── Accès admin uniquement ──────────────────────────────────────────
    @staticmethod
    def _is_admin(user):
        """Vérifie si l'utilisateur est admin (is_staff OU profile.role='admin')"""
        if user.is_staff or user.is_superuser:
            return True
        try:
            return user.profile.role == 'admin'
        except Exception:
            return False



    def destroy(self, request, *args, **kwargs):
        """Supprimer un personnel — admin uniquement.

        Passe par l'ORM (obj.delete()) : Django applique le on_delete de CHAQUE modèle lié
        (CASCADE / SET_NULL), y compris ceux ajoutés plus tard. L'ancienne version supprimait en
        SQL brut d'après une liste de tables écrite à la main, toujours incomplète : la suppression
        échouait dès qu'une table oubliée référençait la fiche (ex. exemption d'induction camp :
        « violates foreign key constraint … residences_inductioncampexemption »), et la chambre
        gardait le nom de la personne supprimée (statut « Occupé », occupant affiché) — chambre
        fantôme. On libère donc d'abord ses chambres, proprement."""
        if not self._is_admin(request.user):
            return Response({"error": "Admin requis"}, status=403)
        try:
            obj = self.get_object()
            personnel_info = f"{obj.nom} {obj.prenom}"
            today = datetime.date.today()
            # 03/12/2026 : la suppression effaçait EN CASCADE tout l'historique de la personne (voyages
            # et JMP, bons de caisse, plaintes, inductions, EPI). Une fiche qui a un historique est
            # donc DÉSACTIVÉE (archivée : hors des listes actives, chambres libérées, historique gardé) ;
            # seule une fiche sans historique (créée par erreur…) est réellement supprimée.
            historique = self._historique_personnel(obj)
            # Convois À VENIR où la personne est désignée conducteur : on ne les modifie pas (le nom reste
            # sur la fiche du convoi), mais l'admin est prévenu qu'il faut désigner un autre chauffeur.
            from django.db.models import Q as _Q
            from voyages.models import Rotation as _Rot
            convois = list(_Rot.objects.filter(date_depart__gte=today).filter(
                _Q(conducteur_personnel=obj) | _Q(conducteur_secondaire_personnel=obj))
                .order_by("date_depart").values_list("rotation_id", "date_depart"))
            alerte = ("" if not convois else " ⚠️ Conducteur des convois à venir : " + ", ".join(
                f"{rid} ({d:%d/%m})" for rid, d in convois) + " — désignez un autre conducteur.")
            with transaction.atomic():
                OccupationHistory.objects.filter(personnel=obj, date_depart__isnull=True).update(
                    date_depart=today, motif_depart="Fiche personnel archivée" if historique else "Fiche personnel supprimée")
                Batiment.objects.filter(personnel=obj).update(
                    statut="Libre", personnel=None, occupant=None, societe=None,
                    date_arrivee=None, date_depart=None)
                self._fermer_compte(obj)
                if historique:
                    obj.actif = False
                    obj.save(update_fields=["actif"])
                    detail = ", ".join(f"{n} {lib}" for lib, n in historique.items())
                    return Response({"ok": True, "archive": True, "convois_a_reaffecter": [c[0] for c in convois],
                                     "message": f"{personnel_info} désactivé(e) et archivé(e) — historique conservé ({detail}).{alerte}"})
                obj.delete()
            return Response({"ok": True, "archive": False, "convois_a_reaffecter": [c[0] for c in convois],
                             "message": f"Personnel supprimé: {personnel_info}.{alerte}"})
        except Exception as e:
            return Response({"error": f"Erreur: {str(e)}"}, status=400)

    @staticmethod
    def _fermer_compte(obj):
        """Fiche supprimée ou archivée (04/12/2026) : son compte de connexion restait ACTIF — la personne
        pouvait encore se connecter et restait « superviseur » d'un restaurant (nom affiché, scans possibles).
        Désormais : affectations de superviseur retirées, compte désactivé et sessions coupées (sauf compte
        admin, jamais bloqué par la suppression d'une fiche)."""
        u = obj.user
        if not u:
            return
        from restauration.models import SuperviseurRestaurant
        SuperviseurRestaurant.objects.filter(user=u).delete()
        if not (u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"):
            if u.is_active:
                u.is_active = False
                u.save(update_fields=["is_active"])
            from accounts.jetons import revoquer_sessions
            revoquer_sessions(u)

    @staticmethod
    def _historique_personnel(obj):
        """{libellé: nombre} de ce que la suppression effacerait en cascade (vide = rien à perdre)."""
        from voyages.models import Voyage
        from restauration.models import BonCaisse
        comptes = {
            "voyage(s)": Voyage.objects.filter(personnel=obj).count(),
            "bon(s) de caisse": BonCaisse.objects.filter(personnel=obj).count(),
            "plainte(s)": Plainte.objects.filter(occupant=obj).count(),
            "induction(s)": InductionRecord.objects.filter(personnel=obj).count(),
            "EPI": EquipementEPI.objects.filter(personnel=obj).count(),
        }
        return {k: n for k, n in comptes.items() if n}

    def partial_update(self, request, *args, **kwargs):
        """Modifier un personnel — admin (ou Admin Guest House)"""
        if not self._gere_fiches(request.user):
            return Response({"error": "Admin requis"}, status=403)
        return super().partial_update(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        # BUG REEL CORRIGE ICI : seul partial_update() (PATCH) verifiait
        # l'admin. ModelViewSet.update() (PUT) n'etait JAMAIS surcharge et
        # heritait donc du comportement par defaut - IsAuthenticated tout
        # court - ce qui permettait a N'IMPORTE QUEL utilisateur connecte
        # (agent, restauration...) de modifier la fiche de N'IMPORTE QUEL
        # personnel via une simple requete PUT, sans droit d'ecriture
        # active. IMPORTANT: on n'appelle PAS self.partial_update() ici -
        # son implementation DRF standard (UpdateModelMixin.partial_update)
        # appelle elle-meme self.update(), ce qui bouclerait a l'infini.
        # On refait donc le controle admin ici et on delegue directement a
        # l'implementation reelle de update() (partial=True pour accepter
        # une requete PUT partielle sans planter sur des champs absents).
        if not self._gere_fiches(request.user):
            return Response({"error": "Admin requis"}, status=403)
        kwargs["partial"] = True
        return super().update(request, *args, **kwargs)

    def perform_update(self, serializer):
        """Le compte de connexion SUIT l'état de la fiche (04/12/2026) : « Désactiver » laissait le compte
        actif (connexion possible) ; « Réactiver » une fiche archivée laissait le compte fermé (plus de
        connexion). Réactivation manuelle = l'admin le veut : l'échéance d'accès temporaire est levée."""
        avant = serializer.instance.actif
        obj = serializer.save()
        if avant == obj.actif or not obj.user_id:
            return
        if obj.actif:
            u = obj.user
            if not u.is_active:
                u.is_active = True
                u.save(update_fields=["is_active"])
            if getattr(obj, "acces_expire_le", None):
                obj.acces_expire_le = None
                obj.save(update_fields=["acces_expire_le"])
        else:
            self._fermer_compte(obj)

    @action(detail=False, methods=["get"])
    def stats_induction(self, request):
        """Compteurs du tableau de bord (04/12/2026). Le tableau de bord téléchargeait toute la liste du
        personnel (188 Ko, tronquée à 500) pour lire « p.inductionrecord », champ inexistant (relation
        « induction ») → taux d'induction toujours 0 %. Ici : 3 requêtes de comptage."""
        if not self._is_admin(request.user):
            return Response({"error": "Admin requis"}, status=403)
        from django.db.models import Count, Q
        actifs = Personnel.objects.filter(actif=True)
        par_soc = (actifs.values("societe").annotate(
            total=Count("id"), induits=Count("id", filter=Q(induction__statut="valide"))).order_by())
        return Response({
            "total": actifs.count(),
            "induits": actifs.filter(induction__statut="valide").count(),
            "en_cours": actifs.filter(induction__statut="en_cours").count(),
            "par_societe": [{"societe": x["societe"] or "Autre", "total": x["total"], "induits": x["induits"]} for x in par_soc],
            # Rapport global (07/12/2026) : les 30 premières fiches avec leur induction, sans télécharger toute la liste
            **({"apercu": [{"id": x["id"], "nom": x["nom"], "prenom": x["prenom"], "societe": x["societe"],
                            "type_personnel": x["type_personnel"], "induction": x["induction__statut"] or ""}
                           for x in actifs.order_by("nom", "prenom").values("id", "nom", "prenom", "societe", "type_personnel", "induction__statut")[:30]]}
               if request.query_params.get("apercu") else {}),
        })

    @action(detail=True, methods=["post"])
    def toggle_active(self, request, pk=None):
        """Activer/désactiver le compte User d'un Personnel"""
        if not self._is_admin(request.user):
            return Response({"error": "Admin requis"}, status=403)
        p = self.get_object()
        if not p.user:
            return Response({"error": "Ce personnel n'a pas de compte utilisateur"}, status=400)
        p.user.is_active = not p.user.is_active
        p.user.save(update_fields=["is_active"])
        return Response({
            "ok": True,
            "is_active": p.user.is_active,
            "message": f"Compte {'activé' if p.user.is_active else 'désactivé'}"
        })

    @action(detail=False, methods=["get"])
    def scans_historique(self, request):
        """Historique des scans de repas pour le restaurant (qui a mangé quoi et quand : pas pour tout le monde, 24/12/2026)"""
        if not (OccupationHistoryViewSet._voit_tout(request.user) or getattr(getattr(request.user, "profile", None), "role", "") == "restauration"):
            return Response({"error": "Réservé au restaurant et à l'administration."}, status=403)
        from restauration.models import RepasLog
        from restauration.serializers import RepasLogSerializer
        type_repas = request.query_params.get("type_repas")
        date = request.query_params.get("date")
        qs = RepasLog.objects.select_related(
            "qr_token", "qr_token__personnel", "valide_par"
        ).all().order_by("-date_validation")
        if type_repas:
            qs = qs.filter(qr_token__type_repas=type_repas)
        if date:
            qs = qs.filter(date_validation__date=date)
        serializer = RepasLogSerializer(qs[:500], many=True)
        return Response({"count": len(serializer.data), "results": serializer.data})

    @action(detail=False, methods=["get"])
    def mon_profil(self, request):
        """Personnel lié à l'utilisateur connecté"""
        user = request.user
        p = None
        try:
            p = Personnel.objects.get(user=user)
        except Personnel.DoesNotExist:
            p = Personnel.objects.filter(login_genere=user.username).first()
        # PAS de recherche par nom de famille : avec des homonymes (KONE, TRAORE…), un compte sans fiche
        # reliée recevait la fiche — et le QR repas — d'une AUTRE personne (corrigé le 02/12/2026).
        if not p:
            return Response({"detail": "Profil non trouvé"}, status=404)
        return Response(PersonnelSerializer(p).data)


    @action(detail=False, methods=["post"])
    def import_csv(self, request):
        """Importer une liste de personnel depuis CSV/Excel"""
        if not self._is_admin(request.user):
            return Response({"error": "Admin requis"}, status=403)

        file = request.FILES.get("file")
        if not file:
            return Response({"error": "Fichier requis (CSV ou Excel)"}, status=400)

        filename = file.name.lower()
        rows = []

        try:
            if filename.endswith(".csv"):
                import csv, codecs
                reader = csv.DictReader(codecs.iterdecode(file, "utf-8-sig"))
                rows = list(reader)
            elif filename.endswith((".xlsx", ".xls")):
                import openpyxl
                wb = openpyxl.load_workbook(file, read_only=True)
                ws = wb.active
                headers = [str(c.value or "").strip() for c in next(ws.iter_rows())]
                for row in ws.iter_rows(min_row=2, values_only=True):
                    rows.append(dict(zip(headers, row)))
            else:
                return Response({"error": "Format non supporté. Utilisez .csv ou .xlsx"}, status=400)
        except Exception as e:
            return Response({"error": f"Erreur lecture fichier: {str(e)[:100]}"}, status=400)

        # Mapping colonnes flexibles
        COL_MAP = {
            "nom": ["nom","name","last_name","Nom","NOM"],
            "prenom": ["prenom","prénom","first_name","Prénom","PRENOM"],
            "societe": ["societe","société","company","Société","SOCIETE","entreprise"],
            "type_personnel": ["type","type_personnel","poste","Poste","TYPE"],
            "numero": ["numero","numéro","phone","tel","Téléphone","NUMERO"],
            "email": ["email","mail","Email","EMAIL"],
        }

        def get_val(row, keys):
            for k in keys:
                if k in row and row[k]:
                    return str(row[k]).strip()
            return ""

        created, skipped = 0, 0
        errors = []

        for i, row in enumerate(rows, 1):
            nom    = get_val(row, COL_MAP["nom"]).upper()
            prenom = get_val(row, COL_MAP["prenom"]).upper()
            if not nom or not prenom:
                skipped += 1
                errors.append(f"Ligne {i}: nom/prénom manquant")
                continue

            try:
                p, created_flag = Personnel.objects.get_or_create(
                    nom=nom, prenom=prenom,
                    defaults={
                        "societe":         get_val(row, COL_MAP["societe"]) or "ROXGOLD",
                        "type_personnel":  get_val(row, COL_MAP["type_personnel"]) or "Agent",
                        "numero":          get_val(row, COL_MAP["numero"]),
                        "email":           get_val(row, COL_MAP["email"]),
                    }
                )
                if created_flag:
                    # Générer QR
                    p.generer_qr()   # QR signé (comme partout ailleurs)
                    created += 1
                else:
                    skipped += 1
            except Exception as e:
                errors.append(f"Ligne {i}: {str(e)[:60]}")
                skipped += 1

        return Response({
            "created": created,
            "skipped": skipped,
            "total":   len(rows),
            "errors":  errors[:10],
            "message": f"{created} personnel(s) importé(s), {skipped} ignoré(s)"
        })

    @action(detail=True, methods=['patch'])
    def toggle_induction(self, request, pk=None):
        """« Sans induction » / « Induction requise » : crée ou retire l'exemption d'induction Camp (admin)."""
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u, "profile") and getattr(u.profile, "role", "") == "admin")
        if not is_admin:
            return Response({'error': "Admin requis"}, status=403)
        from .models import InductionCampExemption
        pers = self.get_object()
        requise = request.data.get('induction_requise', True)
        if requise in (False, 'false', 'False', '0', 0):
            InductionCampExemption.objects.update_or_create(
                personnel=pers, defaults={"motif": "Marqué sans induction (fiche Personnel)", "accorde_par": u})
            requise = False
        else:
            InductionCampExemption.objects.filter(personnel=pers).delete()
            requise = True
        return Response({'id': pers.pk, 'induction_requise': requise})


class PointInteretViewSet(viewsets.ModelViewSet):
    """
    Points d'intérêt sur la carte (restaurant, sport, rampe, etc.).
    Lecture ouverte à tout utilisateur connecté (utile pour la navigation),
    écriture réservée aux administrateurs (création/déplacement des points).

    pagination_class = None : la carte (MapPage.jsx) affiche TOUT le réseau
    d'un coup et lit `r.data.results || r.data` en un seul appel — avec la
    pagination DRF par defaut (PAGE_SIZE=50, voir settings.py), tout point
    au-dela de la page 1 (selon l'ordre des id, qui grossit au fil des
    imports/creations) disparaissait silencieusement de la carte sans
    aucune erreur visible. C'est ce qui a fait "disparaitre" des elements
    importes via SIG_V2.kml une fois le total > 50 (talus/escalier/cloture
    ajoutes apres des tracés deja existants). Corrige ici plutot que cote
    frontend car cette vue doit toujours renvoyer l'integralite du reseau.
    """
    queryset = PointInteret.objects.filter(actif=True)
    serializer_class = PointInteretSerializer
    pagination_class = None

    def get_permissions(self):
        if self.request.method not in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated(), _IsSuperuser()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        serializer.save(cree_par=self.request.user)

    @action(detail=False, methods=['post'])
    def import_masse(self, request):
        """
        Import en masse depuis un GeoJSON (FeatureCollection de Points) ou
        une liste d'objets {nom, categorie, latitude, longitude, description}.
        Chaque feature/objet doit fournir un nom et des coordonnées ; la
        catégorie est déduite du texte (nom/description) si absente, avec
        repli sur 'autre'.
        """
        if not request.user.is_superuser:
            return Response({'error': "Réservé au superuser."}, status=403)

        data = request.data
        raw_items = []

        if isinstance(data, dict) and data.get('type') == 'FeatureCollection':
            for f in data.get('features', []):
                geom = f.get('geometry') or {}
                coords = geom.get('coordinates') or []
                if geom.get('type') != 'Point' or len(coords) < 2:
                    continue
                props = f.get('properties') or {}
                raw_items.append({
                    'nom': props.get('nom') or props.get('name') or props.get('nom_point') or 'Sans nom',
                    'categorie': (props.get('categorie') or props.get('category') or '').lower(),
                    'description': props.get('description') or '',
                    'latitude': coords[1], 'longitude': coords[0],
                })
        elif isinstance(data, list):
            for it in data:
                raw_items.append({
                    'nom': it.get('nom') or it.get('name') or 'Sans nom',
                    'categorie': (it.get('categorie') or '').lower(),
                    'description': it.get('description') or '',
                    'latitude': it.get('latitude') or it.get('lat'),
                    'longitude': it.get('longitude') or it.get('lng') or it.get('lon'),
                })
        else:
            return Response({'error': 'Format non reconnu (GeoJSON FeatureCollection ou liste attendue).'}, status=400)

        valid_cats = {c[0] for c in PointInteret.CATEGORIES}
        MOTS_CLES = {
            'restaurant': 'restaurant', 'cantine': 'restaurant', 'refectoire': 'restaurant',
            'bar': 'bar', 'boutique': 'bar',
            'sport': 'sport', 'gym': 'sport', 'salle de sport': 'sport',
            'rampe': 'rampe', 'helipor': 'rampe', 'heliport': 'rampe',
            'securite': 'securite', 'sécurité': 'securite', 'garde': 'securite',
            'infirmerie': 'infirmerie', 'clinique': 'infirmerie', 'medical': 'infirmerie',
            'parking': 'parking',
            'bureau': 'bureau', 'administration': 'bureau',
            'loisir': 'loisirs',
        }

        crees, erreurs = 0, []
        objs = []
        for i, it in enumerate(raw_items):
            try:
                lat, lng = float(it['latitude']), float(it['longitude'])
            except (TypeError, ValueError, KeyError):
                erreurs.append(f"Ligne {i+1}: coordonnées invalides")
                continue
            cat = it['categorie'] if it['categorie'] in valid_cats else None
            if not cat:
                texte = f"{it['nom']} {it['description']}".lower()
                for mot, c in MOTS_CLES.items():
                    if mot in texte:
                        cat = c
                        break
                cat = cat or 'autre'
            objs.append(PointInteret(
                nom=it['nom'][:100], categorie=cat, description=it['description'],
                latitude=lat, longitude=lng, cree_par=request.user,
            ))

        if objs:
            PointInteret.objects.bulk_create(objs)
            crees = len(objs)

        return Response({'crees': crees, 'erreurs': erreurs, 'total_recu': len(raw_items)})


from rest_framework.permissions import BasePermission
class _IsAdmin(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and (request.user.is_staff or request.user.is_superuser))


class _IsSuperuser(BasePermission):
    """Reservee aux objets de la Carte SIG (points d'interet, chemins de
    circulation) : contrairement a _IsAdmin ci-dessus (is_staff OU
    is_superuser, utilise par le reste de l'app), ici SEUL le superuser
    peut creer/modifier/supprimer - demande explicite : un admin "normal"
    (is_staff) ne doit plus voir/utiliser ces boutons, seul le compte
    superuser du camp."""
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_superuser)


class CheminCirculationViewSet(viewsets.ModelViewSet):
    """
    Réseau de circulation piéton (rampes, galeries, dallettes...). Lecture
    ouverte à tout connecté, tracé réservé aux administrateurs.

    pagination_class = None : voir la même remarque sur PointInteretViewSet
    ci-dessus — c'était la cause racine confirmée du talus et de la
    clôture (délimitation) invisibles sur la carte malgré un import SIG_V2
    correct (113 éléments bien en base, cf. import_sig) : avec 99 chemins
    au total et des tracés déjà existants avant l'import, les entrées
    talus/clôture tombaient au-delà de la page 1 (PAGE_SIZE=50) et
    n'étaient jamais renvoyées par GET /api/chemins-circulation/, que
    MapPage.jsx lit en un seul appel (`r.data.results || r.data`) sans
    jamais paginer plus loin. Un problème de données/API, pas de style.
    """
    queryset = CheminCirculation.objects.filter(actif=True)
    serializer_class = CheminCirculationSerializer
    pagination_class = None

    def get_permissions(self):
        # Calculer un itinéraire est une LECTURE (POST seulement pour passer départ/arrivée) : ouvert à tout connecté
        if getattr(self, "action", None) == "itineraire":
            return [IsAuthenticated()]
        if self.request.method not in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated(), _IsSuperuser()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        serializer.save(cree_par=self.request.user)

    @action(detail=False, methods=['get'])
    def couverture(self, request):
        """Qualité du guidage à pied (SOS, Carte SIG) : bâtiments à plus de `seuil` m (défaut 30)
        de tout chemin praticable tracé — le guidage y passe à vol d'oiseau. Admins (07/12/2026)."""
        u = request.user
        if not (u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"):
            return Response({"detail": "Réservé aux administrateurs."}, status=403)
        from .couverture_chemins import couverture
        try:
            seuil = max(5, min(500, float(request.query_params.get("seuil", 30))))
        except ValueError:
            seuil = 30
        return Response(couverture(seuil))

    @action(detail=False, methods=['post'])
    def itineraire(self, request):
        """
        Calcule un itinéraire à pied en suivant le réseau tracé (rampes,
        galeries, dallettes) plutôt qu'une ligne droite qui traverserait le
        terrain n'importe comment. Renvoie trouve=False si aucun réseau
        n'est disponible à proximité — le frontend doit alors retomber sur
        une ligne droite / OSRM.
        """
        import heapq, math

        depart  = request.data.get('depart')
        arrivee = request.data.get('arrivee')
        if not depart or not arrivee:
            return Response({'error': 'depart et arrivee requis (chacun [lat,lng])'}, status=400)

        def haversine(a, b):
            R = 6371000
            lat1, lon1, lat2, lon2 = map(math.radians, [a[0], a[1], b[0], b[1]])
            dlat, dlon = lat2 - lat1, lon2 - lon1
            h = math.sin(dlat/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin(dlon/2)**2
            return 2 * R * math.asin(math.sqrt(h))

        # clôtures et talus ne sont pas praticables : hors du graphe de navigation
        chemins = list(CheminCirculation.objects.filter(actif=True).exclude(type_chemin__in=['cloture', 'talus']).values_list('points', flat=True))
        if not chemins:
            return Response({'trouve': False, 'raison': 'Aucun chemin de circulation tracé pour le moment.'})

        # 1. Construire les noeuds (fusion des points proches, tolérance 2m)
        nodes = []
        def get_or_add_node(pt, tol_m=2.0):
            for i, n in enumerate(nodes):
                if haversine(n, pt) <= tol_m:
                    return i
            nodes.append(pt)
            return len(nodes) - 1

        edges = {}
        def add_edge(i, j, d):
            edges.setdefault(i, []).append((j, d))
            edges.setdefault(j, []).append((i, d))

        for pts in chemins:
            if not pts or len(pts) < 2:
                continue
            idxs = [get_or_add_node(p) for p in pts]
            for a, b in zip(idxs, idxs[1:]):
                if a != b:
                    add_edge(a, b, haversine(nodes[a], nodes[b]))

        if not nodes:
            return Response({'trouve': False, 'raison': 'Réseau de circulation vide.'})

        # 2. Rattacher départ/arrivée au noeud du réseau le plus proche
        MAX_SNAP_M = 250  # au-delà, on considère qu'il n'y a pas de reseau pertinent ici
        def plus_proche(pt):
            best_i, best_d = None, None
            for i, n in enumerate(nodes):
                d = haversine(pt, n)
                if best_d is None or d < best_d:
                    best_i, best_d = i, d
            return best_i, best_d

        i_dep, d_dep = plus_proche(depart)
        i_arr, d_arr = plus_proche(arrivee)
        if d_dep > MAX_SNAP_M or d_arr > MAX_SNAP_M:
            return Response({'trouve': False, 'raison': 'Pas de chemin tracé à proximité.'})

        # 3. Dijkstra
        dist = {i_dep: 0.0}
        prev = {}
        visited = set()
        heap = [(0.0, i_dep)]
        while heap:
            d, u = heapq.heappop(heap)
            if u in visited: continue
            visited.add(u)
            if u == i_arr: break
            for v, w in edges.get(u, []):
                nd = d + w
                if v not in dist or nd < dist[v]:
                    dist[v] = nd
                    prev[v] = u
                    heapq.heappush(heap, (nd, v))

        if i_arr not in dist:
            return Response({'trouve': False, 'raison': 'Aucun chemin continu entre ces deux points.'})

        chemin_noeuds = [i_arr]
        while chemin_noeuds[-1] != i_dep:
            chemin_noeuds.append(prev[chemin_noeuds[-1]])
        chemin_noeuds.reverse()

        points_route = [depart] + [nodes[i] for i in chemin_noeuds] + [arrivee]
        distance_totale = d_dep + dist[i_arr] + d_arr

        return Response({
            'trouve': True,
            'points': points_route,
            'distance_m': round(distance_totale, 1),
        })


class EquipementEPIViewSet(viewsets.ModelViewSet):
    """
    Suivi des EPI (casques, chaussures, gilets...) par employé. Lecture
    ouverte à tout connecté, gestion réservée aux administrateurs.
    """
    queryset = EquipementEPI.objects.select_related("personnel").all()
    serializer_class = EquipementEPISerializer
    filter_backends = []

    def get_queryset(self):
        qs = EquipementEPI.objects.select_related("personnel").all()
        pid = self.request.query_params.get("personnel")
        if pid:
            qs = qs.filter(personnel_id=pid)
        statut = self.request.query_params.get("statut_peremption")
        if statut:
            from django.utils import timezone
            from datetime import timedelta
            today = timezone.now().date()
            if statut == "expire":
                qs = qs.filter(date_expiration__lt=today)
            elif statut == "bientot":
                qs = qs.filter(date_expiration__gte=today, date_expiration__lte=today+timedelta(days=30))
            elif statut == "ok":
                qs = qs.filter(date_expiration__gt=today+timedelta(days=30))
        return qs

    def get_permissions(self):
        if self.request.method not in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated(), _IsAdmin()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        serializer.save(cree_par=self.request.user)

    @action(detail=False, methods=['get'])
    def alertes(self, request):
        """Nombre d'EPI expirés / bientôt expirés — pour le tableau de bord."""
        tous = EquipementEPI.objects.exclude(date_expiration__isnull=True)
        expires  = sum(1 for e in tous if e.statut_peremption == "expire")
        bientot  = sum(1 for e in tous if e.statut_peremption == "bientot")
        return Response({'expires': expires, 'bientot': bientot, 'total_suivis': tous.count()})


def _cloturer_sejour_personnel(personnel, date_dep):
    """
    Libère toute chambre PHYSIQUEMENT occupée par ce personnel (Batiment),
    pour qu'elle redevienne assignable temporairement le temps du voyage.

    Ne touche volontairement PAS à ResidentPrincipal : ce mandat est un
    droit persistant sur la chambre (cf. docstring du modèle), qui doit
    justement survivre à un voyage — "un résident principal absent du
    camp... garde son droit sur sa chambre même si quelqu'un d'autre
    l'occupe temporairement entre-temps". Clôturer ResidentPrincipal ici
    serait mélanger deux notions distinctes : occupation physique courante
    (ce que cette fonction corrige) et droit de résidence principale (qui
    ne change que sur décision explicite de changement/fin de résidence,
    jamais sur un simple départ en voyage) — erreur commise puis corrigée
    suite au retour d'Edgar.

    Factorisé ici car DEUX chemins indépendants peuvent faire passer un
    personnel en voyage et doivent aboutir au même état cohérent :
      1. BatimentViewSet.confirmer_depart (relance J-1 / Dashboard,
         "1 clic") ;
      2. DemandeViewSet.valider pour une Demande type_demande="voyage"
         (page "📝 Demandes" — plus ancien, créé indépendamment par le
         résident, sans lien avec confirmer_depart). Ce 2e chemin créait
         un Voyage sans jamais toucher au Batiment - cause réelle du cas
         Edgar : sa demande a été validée via CE chemin, pas via
         confirmer_depart, donc la chambre ne s'est jamais libérée.
    """
    chambres = list(Batiment.objects.filter(personnel=personnel, statut="Occupé"))
    for b in chambres:
        OccupationHistory.objects.filter(
            batiment=b, personnel=personnel, date_depart__isnull=True
        ).update(date_depart=date_dep, motif_depart="Voyage")
        Batiment.objects.filter(pk=b.pk).update(
            personnel=None, occupant=None, societe=None,
            date_arrivee=None, date_depart=None, statut="Libre"
        )


def conflit_residence_principale(batiment, personnel_obj, date_arrivee=None, date_fin=None):
    """Retourne None si la chambre peut être attribuée à `personnel_obj`, sinon le dict
    d'avertissement (409) : la chambre est la résidence principale de quelqu'un d'autre
    - présent dans la chambre, ou absent avec un retour qui chevauche le séjour demandé
    (ou dont le retour n'est pas renseigné : on ne peut alors pas exclure le chevauchement).

    Chambres partagées (doubles) : un invité n'est en conflit que si, une fois sa place prise, il ne reste plus
    assez de places pour les résidents principaux présents ou de retour pendant son séjour."""
    from voyages.models import Voyage
    from .chambres_partagees import places_du_groupe, rp_actifs
    pid = getattr(personnel_obj, "id", None)
    places = places_du_groupe(batiment)
    today = datetime.date.today()
    besoins = []
    for rp in rp_actifs(batiment):
        if rp.personnel_id == pid:
            continue
        present = any(p.statut == "Occupé" and p.personnel_id == rp.personnel_id for p in places)
        retour = None
        if not present:
            voyages = Voyage.objects.filter(personnel=rp.personnel).exclude(statut="annule") \
                .filter(date_retour_prevue__gte=today).order_by("-date_retour_prevue")
            actif = voyages.filter(statut__in=["planifie", "en_voyage"]).first() or voyages.first()
            retour = actif.date_retour_prevue if actif else None
        chevauche = True  # pas de date de fin / de retour connue -> on ne peut pas exclure le chevauchement
        if retour and date_fin:
            try:
                chevauche = datetime.date.fromisoformat(str(date_fin)) >= retour
            except ValueError:
                pass
        if present or chevauche:
            besoins.append((rp, present, retour))
    if len(besoins) <= len(places) - 1:
        return None
    rp, present, retour = besoins[0]
    nom = f"{rp.personnel.nom} {rp.personnel.prenom}"
    if present:
        detail = "y est actuellement logé(e)"
    elif retour:
        detail = f"est absent(e), de retour prévu le {retour.strftime('%d/%m/%Y')}"
    else:
        detail = "est absent(e), sans date de retour renseignée"
    return {
        "error": f"La chambre {batiment.residence} est la résidence principale de {nom}, qui {detail}. "
                 "Cette occupation chevauche son séjour — veuillez sélectionner une autre chambre, ou confirmer explicitement.",
        "conflit_residence_principale": True,
        "resident_principal": nom,
        "retour_prevu": str(retour) if retour else None,
        "present": present,
    }


class BatimentViewSet(viewsets.ModelViewSet):
    # IMPORTANT: keep queryset as QuerySet for get_object() to work
    queryset = Batiment.objects.select_related("personnel__user__profile").defer("personnel__qr_code_data").all()
    serializer_class = BatimentSerializer
    filter_backends = []  # disable DRF filters, we do it manually

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        from voyages.automatisation import appliquer_si_necessaire
        appliquer_si_necessaire()

    @action(detail=False, methods=["get"])
    def noms(self, request):
        """Noms des résidences/blocs (sans occupant) pour les listes de choix : déclarer un incident,
        une plainte… Ouvert à tout connecté — le détail des occupants reste réservé par _build_qs."""
        lignes = Batiment.objects.exclude(residence="").values_list("residence", "bloc").order_by("residence")
        return Response({"residences": [{"residence": r, "bloc": b or ""} for r, b in lignes]})

    def _build_qs(self, request=None):
        """Build filtered QuerySet — always returns a real QuerySet"""
        qs = Batiment.objects.select_related("personnel__user__profile").defer("personnel__qr_code_data").all()
        req = request or self.request
        params = req.query_params
        u = req.user
        role = getattr(getattr(u, "profile", None), "role", None)
        is_admin = u.is_staff or u.is_superuser or role == "admin"
        # « mon_residence=1 » = MA chambre, admin compris (04/12/2026) : pour un admin le paramètre était
        # ignoré → les ~300 chambres du camp (158 Ko) renvoyées à chaque ouverture de Maintenance.
        if str(params.get("mon_residence", "")).lower() in ("1", "true"):
            return Batiment.objects.select_related("personnel__user__profile").defer("personnel__qr_code_data").filter(personnel__user=u)
        # Un non-admin ne doit voir QUE sa propre chambre/bâtiment - pas la
        # liste complète du camp (avant ce correctif, "mon_residence=1" était
        # un simple filtre optionnel que seul le frontend appliquait ; un
        # appel direct à l'API sans ce paramètre renvoyait tout le camp à
        # n'importe quel utilisateur connecté). Ici c'est imposé côté
        # backend, indépendamment de ce que demande le frontend.
        if not is_admin:
            from residences.models import Personnel
            pers = Personnel.objects.filter(user=u).first()
            if pers:
                return Batiment.objects.select_related("personnel__user__profile").defer("personnel__qr_code_data").filter(personnel=pers)
            return Batiment.objects.none()
        statut = params.get("statut")
        bloc = params.get("bloc")
        residence = params.get("residence")
        futur_depart = params.get("futur_depart")
        search = params.get("search","")
        if statut: qs = qs.filter(statut=statut)
        if bloc: qs = qs.filter(bloc=bloc)
        if residence: qs = qs.filter(residence__icontains=residence)
        if futur_depart == "s1":
            today = datetime.date.today()
            qs = qs.filter(date_depart__gte=today, date_depart__lte=today+datetime.timedelta(days=7))
        if search:
            from django.db.models import Q
            qs = qs.filter(Q(residence__icontains=search)|Q(occupant__icontains=search)|Q(societe__icontains=search))
        return qs

    def get_queryset(self):
        # For single-object operations (retrieve, update, destroy). Un
        # non-admin reste limité à sa propre chambre même en accès direct
        # par ID (même règle que _build_qs pour la liste).
        u = self.request.user
        role = getattr(getattr(u, "profile", None), "role", None)
        is_admin = u.is_staff or u.is_superuser or role == "admin"
        if not is_admin:
            from residences.models import Personnel
            pers = Personnel.objects.filter(user=u).first()
            if pers:
                return Batiment.objects.select_related("personnel__user__profile").defer("personnel__qr_code_data").filter(personnel=pers)
            return Batiment.objects.none()
        return Batiment.objects.select_related("personnel__user__profile").defer("personnel__qr_code_data").all()

    def list(self, request, *args, **kwargs):
        qs = self._build_qs(request)
        items = natsorted(list(qs), key=lambda x: x.residence)
        serializer = self.get_serializer(items, many=True)
        return Response({"count":len(items),"results":serializer.data})

    @action(detail=False, methods=["get"])
    def chambres_disponibles(self, request):
        """
        Section 12 du document : recherche automatique de chambres
        compatibles avec TOUTE la periode demandee (pas seulement la
        date d'arrivee). Une chambre est compatible si elle est libre,
        OU occupee mais sans resident principal dont le retour chevauche
        la periode demandee.
        """
        date_debut_str = request.query_params.get("date_debut")
        date_fin_str = request.query_params.get("date_fin")
        if not date_debut_str:
            return Response({"error":"date_debut requis"}, status=400)
        date_fin = datetime.date.fromisoformat(date_fin_str) if date_fin_str else None

        from .models import ResidentPrincipal
        from voyages.models import Voyage
        compatibles, incompatibles = [], []
        for b in Batiment.objects.exclude(statut="Maintenance"):
            # Le statut "Libre" du batiment ne suffit PAS a exclure un
            # conflit : une chambre peut etre physiquement vide (Libre)
            # tout en restant la residence principale reservee de
            # quelqu'un d'absent - meme logique que le controle applique
            # a l'affectation elle-meme (partial_update), qui ne se fie
            # jamais non plus au seul statut.
            if b.groupe_chambre or (b.residents_principaux_max or 1) > 1:
                conf = conflit_residence_principale(b, None, None, date_fin)
                if conf:
                    incompatibles.append({"residence": b.residence, "motif": conf["error"].split(" — ")[0]})
                elif b.statut == "Libre":
                    compatibles.append(b)
                else:
                    incompatibles.append({"residence": b.residence, "motif": "Occupée"})
                continue
            rp = ResidentPrincipal.objects.filter(batiment=b, date_fin__isnull=True).select_related("personnel").first()
            if not rp:
                if b.statut == "Libre":
                    compatibles.append(b)
                else:
                    incompatibles.append({"residence": b.residence, "motif": "Occupée"})
                continue
            voyage_actif = Voyage.objects.filter(personnel=rp.personnel, statut__in=["planifie","en_voyage"]).order_by("-date_retour_prevue").first()
            if not voyage_actif or not voyage_actif.date_retour_prevue:
                incompatibles.append({"residence": b.residence, "motif": f"Résidence principale de {rp.personnel.nom} {rp.personnel.prenom} (non absent)"}); continue
            retour = voyage_actif.date_retour_prevue
            if date_fin and date_fin < retour:
                compatibles.append(b)
            else:
                incompatibles.append({"residence": b.residence, "motif": f"Retour de {rp.personnel.nom} {rp.personnel.prenom} le {retour.strftime('%d/%m/%Y')}, chevauche la période"})
        return Response({
            "compatibles": BatimentSerializer(compatibles, many=True).data,
            "incompatibles": incompatibles,
        })

    def create(self, request, *args, **kwargs):
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
        if not is_admin:
            return Response({"error":"Admin requis pour créer une résidence"}, status=403)
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        # BUG REEL CORRIGE ICI : seul partial_update() (PATCH) verifiait
        # l'admin - update() (PUT) n'etait jamais surcharge et heritait du
        # comportement par defaut de ModelViewSet (IsAuthenticated tout
        # court), permettant a n'importe quel utilisateur connecte de
        # modifier n'importe quelle chambre/residence via une requete PUT,
        # sans droit d'ecriture active. On route PUT vers la meme logique
        # que PATCH, qui porte deja tout le controle admin + metier.
        kwargs["partial"] = True
        return self.partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
        if not is_admin:
            return Response({"error":"Admin requis pour supprimer une résidence"}, status=403)
        # 03/12/2026 : la suppression effaçait EN CASCADE l'historique d'occupation et les contrôles
        # de la chambre (« qui a dormi où » perdu). Refusée tant qu'il y a un historique.
        b = self.get_object()
        nb_hist = OccupationHistory.objects.filter(batiment=b).count()
        nb_ctrl = ControleChambre.objects.filter(batiment=b).count()
        if b.personnel_id or nb_hist or nb_ctrl:
            raisons = ([f"occupée par {b.personnel}"] if b.personnel_id else []) + \
                      ([f"{nb_hist} séjour(s) dans l'historique"] if nb_hist else []) + \
                      ([f"{nb_ctrl} contrôle(s)"] if nb_ctrl else [])
            return Response({"error": f"Suppression impossible : {b.residence} a un historique ({', '.join(raisons)}). "
                                      "Passez-la plutôt en « Maintenance » pour ne plus l'attribuer."}, status=409)
        return super().destroy(request, *args, **kwargs)

    @staticmethod
    def _admin_only(user):
        return user.is_staff or user.is_superuser or (
            hasattr(user, "profile") and getattr(user.profile, "role", "") == "admin")

    @action(detail=False, methods=["post"], url_path="renommer-bloc")
    def renommer_bloc(self, request):
        """Renomme un bloc (= change `bloc` de toutes ses chambres). La carte GIS
        lit `bloc` depuis la base (action `geojson`), donc elle suit automatiquement.
        Si le nouveau nom existe déjà, les deux blocs sont fusionnés."""
        if not self._admin_only(request.user):
            return Response({"error": "Admin requis."}, status=403)
        ancien = (request.data.get("ancien") or "").strip()
        nouveau = (request.data.get("nouveau") or "").strip()
        if not ancien or not nouveau:
            return Response({"error": "Ancien et nouveau nom requis."}, status=400)
        if len(nouveau) > 30:
            return Response({"error": "Le nom du bloc ne peut pas dépasser 30 caractères."}, status=400)
        if ancien == nouveau:
            return Response({"error": "Le nouveau nom est identique à l'ancien."}, status=400)
        from simple_history.utils import bulk_update_with_history
        objs = list(Batiment.objects.filter(bloc=ancien))
        if not objs:
            return Response({"error": f"Aucune chambre dans le bloc « {ancien} »."}, status=404)
        fusion = Batiment.objects.filter(bloc=nouveau).exists()
        for b in objs:
            b.bloc = nouveau
        bulk_update_with_history(objs, Batiment, ["bloc"], batch_size=500)
        return Response({"modifies": len(objs), "ancien": ancien, "nouveau": nouveau, "fusion": fusion})

    @action(detail=True, methods=["post"], url_path="renommer")
    def renommer(self, request, pk=None):
        """Renomme une chambre (`residence`) et/ou change son bloc. Les incidents
        de maintenance qui référencent l'ancien nom (texte libre) sont suivis."""
        if not self._admin_only(request.user):
            return Response({"error": "Admin requis."}, status=403)
        b = Batiment.objects.get(pk=pk)
        ancien = b.residence
        nouveau = (request.data.get("residence") or ancien).strip()
        bloc = (request.data.get("bloc") or b.bloc).strip()
        try:
            etage = int(request.data.get("etage", b.etage))
        except (TypeError, ValueError):
            return Response({"error": "Étage invalide (nombre entier, 0 = rez-de-chaussée)."}, status=400)
        if not nouveau or len(nouveau) > 20:
            return Response({"error": "Nom de chambre requis (20 caractères max)."}, status=400)
        if not bloc or len(bloc) > 30:
            return Response({"error": "Nom de bloc requis (30 caractères max)."}, status=400)
        if nouveau != ancien and Batiment.objects.filter(residence=nouveau).exists():
            return Response({"error": f"Une chambre « {nouveau} » existe déjà."}, status=400)
        # Chambre partagée (double) : groupe + nombre max de résidents principaux
        groupe = (request.data.get("groupe_chambre", b.groupe_chambre) or "").strip()
        try:
            rp_max = int(request.data.get("residents_principaux_max", b.residents_principaux_max) or 1)
        except (TypeError, ValueError):
            return Response({"error": "Nombre de résidents principaux invalide."}, status=400)
        if len(groupe) > 20:
            return Response({"error": "Nom de groupe : 20 caractères max."}, status=400)
        if not 1 <= rp_max <= 6:
            return Response({"error": "Le nombre de résidents principaux doit être compris entre 1 et 6."}, status=400)
        from .chambres_partagees import rp_actifs
        b.groupe_chambre, b.residents_principaux_max = groupe, rp_max
        actifs = len(rp_actifs(b))
        if rp_max < actifs:
            return Response({"error": f"Impossible : {actifs} résident(s) principal(aux) actif(s) déjà déclaré(s) sur cette chambre."}, status=400)
        with transaction.atomic():
            b.residence, b.bloc, b.etage = nouveau, bloc, etage
            b.save()
            if groupe:
                Batiment.objects.filter(groupe_chambre=groupe).update(residents_principaux_max=rp_max)
            if nouveau != ancien:
                try:
                    from maintenance.models import Incident
                    Incident.objects.filter(residence=ancien).update(residence=nouveau)
                except Exception:
                    logger.warning("renommer : échec ignoré (non bloquant)", exc_info=True)
        return Response(self.get_serializer(b).data)

    @action(detail=False, methods=["post"], url_path="importer-kml")
    def importer_kml(self, request):
        """Importe une ou plusieurs chambres depuis un fichier KML (Placemark
        Polygon/LineString fermée). Nom = nom du Folder/Document (ex: B106) sinon
        du Placemark. Crée la chambre si elle n'existe pas (bloc = celui de la
        chambre la plus proche, ou paramètre `bloc`), sinon met à jour sa
        géométrie. Ré-importable sans doublon."""
        if not self._admin_only(request.user):
            return Response({"error": "Admin requis."}, status=403)
        f = request.FILES.get("fichier")
        if not f:
            return Response({"error": "Fichier .kml requis (champ 'fichier')."}, status=400)
        import xml.etree.ElementTree as ET
        try:
            root = ET.fromstring(f.read())
        except ET.ParseError as e:
            return Response({"error": f"KML illisible : {e}"}, status=400)

        def local(t):
            return t.rsplit("}", 1)[-1]

        def txt(el, name):
            for c in el:
                if local(c.tag) == name:
                    return (c.text or "").strip()
            return ""

        def ring(el):
            pts = []
            for tok in (el.text or "").split():
                v = tok.split(",")
                if len(v) >= 2:
                    pts.append([float(v[0]), float(v[1])])
            return pts

        NOM_CHAMBRE = re.compile(r"^[A-Za-z]{1,4}[ _-]?\d{1,4}[A-Za-z]?$")
        # noms génériques posés par les logiciels de cartographie (kml_1, doc, ...)
        NOM_GENERIQUE = re.compile(r"^(kml|doc|document|placemark|untitled|sans[ _-]?titre|folder|dossier)([ _-]?\d*)$", re.I)
        nom_force = (request.data.get("nom") or "").strip()

        def extra_values(pm):
            vals = []
            for co in pm.iter():
                if local(co.tag) in ("SimpleData", "Data", "value") and (co.text or "").strip():
                    vals.append(co.text.strip())
            return vals

        # nom de repli : nom du fichier (ex: "f95a0259-B106.kml" -> "B106")
        stem = re.sub(r"\.[A-Za-z0-9]+$", "", f.name or "")
        fichier_noms = [t for t in re.split(r"[-_ ]", stem) if t]

        items = []  # (nom, anneau)
        def walk(node, pile):
            pile = pile + ([txt(node, "name")] if local(node.tag) in ("Folder", "Document") else [])
            for c in node:
                t = local(c.tag)
                if t in ("Folder", "Document"):
                    walk(c, pile)
                elif t == "Placemark":
                    candidats = [txt(c, "name")] + extra_values(c) + list(reversed(pile)) + fichier_noms
                    nm = nom_force or next((x for x in candidats if x and NOM_CHAMBRE.match(x) and not NOM_GENERIQUE.match(x)), "")
                    for co in c.iter():
                        if local(co.tag) == "coordinates":
                            r = ring(co)
                            if len(r) >= 3:
                                if r[0] != r[-1]:
                                    r.append(r[0])
                                items.append((nm, r))
        walk(root, [])
        if not items:
            return Response({"error": "Aucune géométrie exploitable dans ce KML."}, status=400)
        if any(not nm for nm, _ in items):
            return Response({"error": "Nom de chambre introuvable dans ce KML.", "nom_requis": True}, status=400)

        bloc_force = (request.data.get("bloc") or "").strip()
        try:
            etage_force = int(request.data.get("etage")) if str(request.data.get("etage", "")).strip() != "" else None
        except (TypeError, ValueError):
            etage_force = None
        resultats = []
        for nom, r in items:
            nom = (nom or "").strip()
            if not nom or len(nom) > 20:
                resultats.append({"nom": nom, "erreur": "nom de chambre manquant ou trop long"})
                continue
            cx = sum(p[0] for p in r[:-1]) / (len(r) - 1)
            cy = sum(p[1] for p in r[:-1]) / (len(r) - 1)
            geom = {"type": "Polygon", "coordinates": [r]}
            b = Batiment.objects.filter(residence=nom).first()
            cree = b is None
            if cree:
                bloc = bloc_force
                if not bloc:
                    best, bd = None, None
                    for o in Batiment.objects.exclude(latitude__isnull=True).exclude(longitude__isnull=True):
                        d = (o.longitude - cx) ** 2 + (o.latitude - cy) ** 2
                        if bd is None or d < bd:
                            best, bd = o, d
                    bloc = best.bloc if best else "Bloc_?"
                b = Batiment(residence=nom, bloc=bloc, statut="Libre")
            b.latitude, b.longitude, b.geojson_geometry = cy, cx, geom
            if etage_force is not None:
                b.etage = etage_force
            b.save()
            resultats.append({"nom": nom, "id": b.id, "bloc": b.bloc, "cree": cree})
        return Response({"importes": [x for x in resultats if "erreur" not in x], "erreurs": [x for x in resultats if "erreur" in x]})

    @action(detail=False, methods=["post"], url_path="action-masse")
    def action_masse(self, request):
        """Action groupée sur des chambres. Corps : {ids:[...]} ou {bloc:"X"} +
        action = "deplacer_bloc" (bloc_cible) | "statut" (statut) | "supprimer"
        (superuser). Les chambres occupées sont ignorées pour un changement de
        statut afin de ne pas casser une occupation en cours."""
        if not self._admin_only(request.user):
            return Response({"error": "Admin requis."}, status=403)
        action_name = request.data.get("action")
        ids = request.data.get("ids") or []
        bloc = (request.data.get("bloc") or "").strip()
        qs = Batiment.objects.all()
        if ids:
            qs = qs.filter(id__in=ids)
        elif bloc:
            qs = qs.filter(bloc=bloc)
        else:
            return Response({"error": "Aucune chambre sélectionnée."}, status=400)
        objs = list(qs)
        if not objs:
            return Response({"error": "Aucune chambre trouvée."}, status=404)

        from simple_history.utils import bulk_update_with_history
        if action_name == "deplacer_bloc":
            cible = (request.data.get("bloc_cible") or "").strip()
            if not cible or len(cible) > 30:
                return Response({"error": "Nom de bloc cible requis (30 caractères max)."}, status=400)
            for b in objs:
                b.bloc = cible
            bulk_update_with_history(objs, Batiment, ["bloc"], batch_size=500)
            return Response({"modifies": len(objs), "ignores": 0})

        if action_name == "statut":
            statut = request.data.get("statut")
            if statut not in ("Libre", "Réservé", "Maintenance"):
                return Response({"error": "Statut autorisé : Libre, Réservé ou Maintenance."}, status=400)
            forcer = request.data.get("liberer_occupants") in (True, "true", 1, "1")
            ok = [b for b in objs if forcer or (b.statut != "Occupé" and not b.personnel_id)]
            liberes = 0
            if forcer:
                import datetime as _dt
                from .models import OccupationHistory
                occupes = [b for b in ok if b.personnel_id or b.statut == "Occupé"]
                for b in occupes:
                    # Clôt l'occupation en cours dans l'historique avant de vider la chambre
                    OccupationHistory.objects.filter(batiment=b, date_depart__isnull=True).update(
                        date_depart=_dt.date.today(), motif_depart=f"Statut changé en {statut} (action en masse)")
                    b.personnel = None; b.occupant = None; b.societe = None
                    b.date_arrivee = None; b.date_depart = None
                    liberes += 1
            for b in ok:
                b.statut = statut
            if ok:
                bulk_update_with_history(ok, Batiment, ["statut", "personnel", "occupant", "societe", "date_arrivee", "date_depart"], batch_size=500)
            return Response({"modifies": len(ok), "ignores": len(objs) - len(ok), "liberes": liberes})

        if action_name == "supprimer":
            if not request.user.is_superuser:
                return Response({"error": "Réservé au superutilisateur."}, status=403)
            libres = [b for b in objs if b.statut != "Occupé" and not b.personnel_id]
            Batiment.objects.filter(id__in=[b.id for b in libres]).delete()
            return Response({"modifies": len(libres), "ignores": len(objs) - len(libres)})

        return Response({"error": "Action inconnue."}, status=400)

    def partial_update(self, request, *args, **kwargs):
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
        if not is_admin:
            return Response({"error":"Admin requis pour modifier une résidence"}, status=403)
        # Use standard queryset for object lookup
        instance = Batiment.objects.get(pk=kwargs["pk"])
        old_personnel, ancien_statut = instance.personnel, instance.statut
        data = request.data.copy()

        # Resolve personnel
        personnel_id = data.get("personnel")
        personnel_obj = None
        if personnel_id and str(personnel_id).strip() not in ("","null","None"):
            try:
                personnel_obj = Personnel.objects.get(pk=int(str(personnel_id)))
                if not data.get("occupant"):
                    data["occupant"] = f"{personnel_obj.nom} {personnel_obj.prenom}"
                if not data.get("societe"):
                    data["societe"] = personnel_obj.societe
            except (Personnel.DoesNotExist, ValueError, TypeError):
                data["personnel"] = None
        else:
            data["personnel"] = None

        # Verrouillage transactionnel: sans ca, deux requetes simultanees
        # assignant la MEME personne a deux chambres differentes en meme
        # temps pouvaient toutes les deux passer le controle "deja occupee
        # ailleurs" (lu AVANT que l'une ou l'autre n'ait sauvegarde),
        # aboutissant reellement a deux chambres occupees par la meme
        # personne - exactement ce que cette regle est censee empecher.
        with transaction.atomic():
            if personnel_obj:
                # Verrouille toutes les lignes Batiment de cette personne
                # pour la duree de la transaction - une 2e requete
                # concurrente sur la MEME personne attend que celle-ci
                # commite avant de relire l'etat a jour.
                list(Batiment.objects.select_for_update().filter(personnel=personnel_obj))
            if personnel_obj and str(data.get("statut", instance.statut)) == "Occupé":
                autre_chambre = Batiment.objects.filter(
                    personnel=personnel_obj, statut="Occupé"
                ).exclude(pk=instance.pk).first()
                if autre_chambre:
                    reaffectation = str(request.data.get("reaffectation", "false")).lower() in ("true","1","yes")
                    if not reaffectation:
                        return Response({
                            "error": f"{personnel_obj.nom} {personnel_obj.prenom} occupe déjà la chambre {autre_chambre.residence}.",
                            "reaffectation_requise": True,
                            "ancienne_chambre": autre_chambre.residence,
                        }, status=409)
                    # Reaffectation confirmee : liberer l'ancienne chambre
                    OccupationHistory.objects.filter(
                        batiment=autre_chambre, personnel=personnel_obj, date_depart__isnull=True
                    ).update(date_depart=datetime.date.today(), motif_depart="Réaffectation")
                    Batiment.objects.filter(pk=autre_chambre.pk).update(
                        personnel=None, occupant=None, societe=None,
                        date_arrivee=None, date_depart=None, statut="Libre"
                    )

            # Detection de conflit avec le RESIDENT PRINCIPAL de la chambre
            # (sections 9-12 du document hebergement/mobilite) : la chambre
            # visee est la residence principale de quelqu'un d'autre, qu'il
            # y soit encore (present) ou qu'il soit absent (voyage/rotation)
            # avec un retour qui chevauche le sejour du nouvel occupant.
            if personnel_obj and str(data.get("statut", instance.statut)) == "Occupé":
                conflit = conflit_residence_principale(instance, personnel_obj, data.get("date_arrivee"), data.get("date_depart"))
                ignorer = str(request.data.get("ignorer_conflit_residence", "false")).lower() in ("true","1","yes")
                if conflit and not ignorer:
                    return Response(conflit, status=409)

            serializer = self.get_serializer(instance, data=data, partial=True)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
            etait_la = old_personnel is not None and old_personnel.pk == obj.personnel_id and ancien_statut == "Occupé"
            # Nouvelle installation au camp : son séjour à la Guest House se termine (une personne dort à un seul endroit)
            guesthouse_liberee = []
            if obj.statut == "Occupé" and obj.personnel_id and not etait_la:
                from guesthouse.logement import quitter_guesthouse
                guesthouse_liberee = quitter_guesthouse(obj.personnel, obj.date_arrivee, f"chambre {obj.residence}")

        today = datetime.date.today()
        if obj.statut == "Libre":
            Batiment.objects.filter(pk=obj.pk).update(
                personnel=None, occupant=None, societe=None,
                date_arrivee=None, date_depart=None
            )
            obj.refresh_from_db()
            if old_personnel:
                OccupationHistory.objects.filter(
                    batiment=obj, personnel=old_personnel, date_depart__isnull=True
                ).update(date_depart=today, motif_depart="Libération manuelle")

        elif obj.statut == "Occupé":
            p = obj.personnel or old_personnel
            # Only create history if explicitly confirmed (confirm=true param)
            confirm = request.data.get("confirm", "false")
            if p and obj.date_arrivee and str(confirm).lower() in ("true","1","yes"):
                OccupationHistory.objects.get_or_create(
                    batiment=obj, personnel=p, date_depart__isnull=True,
                    defaults={
                        "occupant_nom":obj.occupant or f"{p.nom} {p.prenom}",
                        "societe":obj.societe or p.societe,
                        "date_arrivee":obj.date_arrivee,
                        "enregistre_par":request.user,
                    }
                )

        return Response({**self.get_serializer(obj).data, "guesthouse_liberee": guesthouse_liberee})

    @action(detail=False, methods=["get"])
    def geojson(self, request):
        u = request.user
        voit_occupants = u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", None) == "admin"
        if voit_occupants:
            qs = self._build_qs(request)
        else:
            # Tout agent voit TOUTES les résidences sur la carte, mais jamais qui les occupe
            qs = Batiment.objects.select_related("personnel").all()
            prm = request.query_params
            if prm.get("statut"): qs = qs.filter(statut=prm["statut"])
            if prm.get("bloc"): qs = qs.filter(bloc=prm["bloc"])
            if prm.get("residence"): qs = qs.filter(residence__icontains=prm["residence"])
        from residences.models import Personnel
        mon_id = getattr(Personnel.objects.filter(user=u).first(), "id", None)
        features = []
        for b in qs:
            # Utiliser geojson_geometry OU créer un Point depuis lat/lng
            geom = b.geojson_geometry
            if not geom and b.latitude and b.longitude:
                geom = {"type": "Point", "coordinates": [b.longitude, b.latitude]}
            if geom:
                p = b.personnel
                features.append({
                    "type":"Feature",
                    "properties":{
                        "id":b.id,"residence":b.residence,"bloc":b.bloc,"etage":b.etage,"statut":b.statut,
                        "occupant":(f"{p.nom} {p.prenom}" if p else b.occupant) if (voit_occupants or (p and p.id == mon_id)) else "",
                        "societe":(p.societe if p else b.societe) if (voit_occupants or (p and p.id == mon_id)) else "",
                        "latitude":b.latitude,"longitude":b.longitude,
                    },
                    "geometry":geom
                })
        return Response({"type":"FeatureCollection","features":features})

    @action(detail=False, methods=["get"])
    def stats(self, request):
        from django.db.models import Count
        qs = Batiment.objects.all()
        total = qs.count()
        par_statut = dict(qs.values_list("statut").annotate(n=Count("id")).values_list("statut","n"))
        par_bloc = list(qs.values("bloc").annotate(total=Count("id")).order_by("bloc"))
        today = datetime.date.today()
        departs_s1 = qs.filter(date_depart__gte=today, date_depart__lte=today+datetime.timedelta(days=7)).count()
        departs_s1_list = list(qs.filter(date_depart__gte=today, date_depart__lte=today+datetime.timedelta(days=7))
                               .select_related("personnel")
                               .values("residence","occupant","date_depart","personnel__nom","personnel__prenom"))

        # Depart annonce (date_depart) du jour meme OU deja depasse, sans
        # decision : ni voyage/demande cree au Centre de Mobilite, ni nouvelle
        # date redefinie sur la chambre. BUG REEL CORRIGE ICI : le filtre
        # etait strictement "< today" (en retard uniquement), donc un depart
        # fixe a AUJOURD'HUI (cas d'Edgar) n'apparaissait dans aucune liste
        # actionnable cote admin avant le lendemain - admin ne pouvait confirmer
        # "il part"/"il reste" pour un résident que lorsque c'etait deja trop
        # tard. Desormais "lte" (<=) : inclut le jour J, pas seulement apres.
        # cf. residences/management/commands/verifier_departs_residence.py pour
        # la notification admin equivalente, meme regle d'exclusion ici.
        # Même règle que la tâche quotidienne (residences/departs.py) : une seule source de vérité.
        from .departs import departs_sans_decision
        departs_en_retard_list = [
            {"batiment_id":b.id,"residence":b.residence,"occupant":b.occupant,"date_depart":b.date_depart,
             "personnel__nom":b.personnel.nom,"personnel__prenom":b.personnel.prenom}
            for b in departs_sans_decision(today, jusqu_a=today)
        ]
        departs_en_retard = len(departs_en_retard_list)

        # Règle métier camp minier : une personne peut être hébergée (chambre affectée)
        # ou non hébergée (pas de chambre, prise en compte uniquement en restauration).
        # On expose les deux comptes séparément pour ne jamais les confondre côté frontend.
        from residences.models import Personnel
        personnel_loge_ids = set(Batiment.objects.filter(personnel__isnull=False).values_list("personnel_id", flat=True))
        personnel_total = Personnel.objects.filter(actif=True).count()
        personnel_loge = len(personnel_loge_ids)
        personnel_non_loge = max(0, personnel_total - personnel_loge)

        u = request.user
        if not (u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", None) == "admin"):
            # les compteurs restent visibles ; les noms des occupants non
            departs_s1_list = []
            departs_en_retard_list = []
            departs_en_retard = 0
        return Response({
            "total":total,"par_statut":par_statut,"par_bloc":par_bloc,
            "taux_occupation":round(par_statut.get("Occupé",0)/total*100,1) if total else 0,
            "departs_s1":departs_s1,
            "departs_s1_list":departs_s1_list,
            "departs_en_retard":departs_en_retard,
            "departs_en_retard_list":departs_en_retard_list,
            "personnel_total": personnel_total,
            "personnel_loge": personnel_loge,
            "personnel_non_loge": personnel_non_loge,
        })

    @action(detail=False, methods=["get"])
    def mon_depart(self, request):
        """
        Pour le resident connecte : sa chambre si une decision est requise
        sur sa date de depart annoncee (J-1 ou deja depassee), pour lui
        permettre de confirmer son depart ou proposer une nouvelle date
        directement depuis l'app. cf. verifier_departs_residence qui le
        notifie au prealable (relance J-1, puis alerte admin si depasse).
        """
        p = Personnel.objects.filter(user=request.user).first()
        if not p:
            return Response({"depart": None})
        b = Batiment.objects.filter(personnel=p, statut="Occupé", date_depart__isnull=False).first()
        if not b:
            return Response({"depart": None})
        today = datetime.date.today()
        if b.date_depart > today + datetime.timedelta(days=1):
            return Response({"depart": None})
        # BUG REEL CORRIGE ICI : seul "en_retard" (date_depart < today) etait
        # expose - un depart fixe a AUJOURD'HUI meme (cas d'Edgar, ni en
        # retard ni "demain") ne matchait aucun des deux cas cote frontend,
        # qui affichait alors a tort "Vous partez demain" le jour meme du
        # depart. Meme trou deja corrige cote commande verifier_departs_
        # residence (relance J-1 ET jour J) - ajoute ici "aujourdhui" pour
        # que la carte "Mon depart" affiche le bon message desormais.
        return Response({"depart": {
            "batiment_id": b.id, "residence": b.residence,
            "date_depart": b.date_depart, "en_retard": b.date_depart < today,
            "aujourdhui": b.date_depart == today,
        }})

    @action(detail=True, methods=["post"])
    def confirmer_depart(self, request, pk=None):
        """
        Reponse a la relance de depart (resident lui-meme, ou admin pour
        son compte - cf. demande d'Edgar). Deux issues :
          - "confirme" : cree DIRECTEMENT le Voyage (deja valide) et appelle
            Voyage.partir() - qui existe deja et fait exactement ce qu'il
            faut ici : liberer la chambre (statut Libre, occupant efface)
            ET passer le voyage en statut "en_voyage", visible aussitot
            dans Centre de Mobilite. Version initiale passait par une
            Demande a valider manuellement dans "Demandes" avant qu'un
            Voyage n'existe meme - etape jugee inutile (retour explicite
            d'Edgar) puisque confirmer EST deja la decision/validation,
            qu'elle vienne du resident ou de l'admin pour son compte.
          - "reporte" : le resident reste, nouvelle date de depart sur la
            chambre.
        """
        b = Batiment.objects.filter(pk=pk).select_related("personnel").first()
        if not b or not b.personnel:
            return Response({"error":"Chambre ou occupant introuvable."}, status=404)
        is_admin = request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and getattr(request.user.profile,"role","")=="admin")
        is_self = b.personnel.user_id == request.user.id
        if not (is_admin or is_self):
            return Response({"error":"Non habilité."}, status=403)
        if not b.personnel.user_id:
            return Response({"error":"Ce résident n'a pas de compte utilisateur — à traiter manuellement."}, status=400)

        decision = request.data.get("action")
        if decision == "confirme":
            from django.utils import timezone as djtz
            from voyages.models import Voyage
            today = datetime.date.today()
            date_dep = b.date_depart or today
            personnel_obj = b.personnel
            personnel_nom = f"{personnel_obj.nom} {personnel_obj.prenom}"
            residence_nom = b.residence
            # « Vous revenez quand ? » - trajet en ALLER SIMPLE (cf.
            # voyages/trajets.py) : la date de retour bloque les
            # chevauchements et sert à planifier automatiquement le trajet
            # retour X -> Camp. Avant, elle n'était jamais demandée
            # (date_retour_prevue = date de départ). Absente (bouton admin du
            # Dashboard, app en cache) : ancien fonctionnement aller-retour.
            from voyages.views import _check_voyage_conflit
            from voyages.trajets import creer_trajet_retour
            date_retour = None
            if request.data.get("date_retour"):
                try:
                    date_retour = datetime.date.fromisoformat(str(request.data.get("date_retour")))
                except ValueError:
                    return Response({"error":"Date de retour invalide."}, status=400)
                if date_retour <= max(date_dep, today):
                    return Response({"error":"La date de retour doit être postérieure au départ."}, status=400)
                from voyages.models import ItineraireModele as _It
                erreur_jour = _It.verifier_jour(request.data.get("destination") or "Abidjan", "Camp Roxgold Sango", date_retour)
                if erreur_jour and str(request.data.get("forcer_jour", "")).lower() not in ("1", "true", "oui"):
                    return Response({"error": "Retour : " + erreur_jour, "code": "jour_non_autorise", "forcable": bool(is_admin)}, status=400)
                conflit = _check_voyage_conflit(personnel_obj.id, date_dep, date_retour)
                if conflit:
                    return Response({"error": f"Un autre voyage est déjà prévu du {conflit.date_depart:%d/%m/%Y} au {conflit.date_retour_prevue:%d/%m/%Y} sur cette période."}, status=400)
            # Point de descente choisi par le résident (liste déroulante côté
            # app, cf. Layout.jsx MonDepartBanner) - avant ce correctif
            # "Abidjan" était fige en dur, sans jamais demander où la
            # personne descend reellement une fois arrivee (utile au Centre
            # de Mobilite pour organiser la suite du trajet).
            #
            # Itineraire choisi par le resident (defaut : Camp -> Abidjan) et
            # lieu de descente pris parmi les villes de CET itineraire. Sans
            # itineraire_id (bouton admin du Dashboard, ou ancienne version
            # de l'app encore en cache), on applique l'itineraire par defaut
            # sans contraindre la destination, pour rester compatible.
            from voyages.models import ItineraireModele
            from voyages.views import _appliquer_itineraire_a_voyage
            itineraire = None
            itineraire_id = request.data.get("itineraire_id")
            if itineraire_id:
                itineraire = ItineraireModele.objects.filter(pk=itineraire_id, actif=True).first()
                if not itineraire:
                    return Response({"error":"Itinéraire introuvable ou désactivé."}, status=400)
            else:
                itineraire = ItineraireModele.par_defaut_depart_camp()
            villes = itineraire.villes_descente() if itineraire else []
            destination = (request.data.get("destination") or "").strip() or (villes[-1] if villes else "Abidjan")
            if itineraire_id and villes:
                correspondance = next((v for v in villes if v.lower() == destination.lower()), None)
                if not correspondance:
                    return Response({"error":f"Le lieu de descente doit être une ville de l'itinéraire {itineraire.nom} : {', '.join(villes)}."}, status=400)
                destination = correspondance
            # Véhicule personnel : le résident fait sa rotation avec sa propre
            # voiture (pas le car du camp) - même voyage individuel, marqué
            # comme tel pour que le Centre de Mobilité ne cherche pas à
            # l'organiser dans un convoi.
            perso = str(request.data.get("vehicule_personnel", "")).lower() in ("1", "true", "oui")
            voyage = Voyage.objects.create(
                personnel=personnel_obj, batiment=b,
                destination=destination,
                vehicule_personnel=perso,
                vehicule="Véhicule personnel" if perso else "",
                vehicule_matricule=(request.data.get("immatriculation") or "").strip()[:30] if perso else "",
                origine=(itineraire.origine if itineraire else None) or residence_nom or "Camp Roxgold Sango",
                motif=f"Départ résidence confirmé depuis {residence_nom}" + (f" — itinéraire {itineraire.nom}, descente à {destination}" if itineraire else ""),
                date_depart=date_dep, date_retour_prevue=date_retour or date_dep,
                trajet_aller_seul=bool(date_retour),
                type_voyage="individuel",
                statut_validation="valide", valide_par=request.user, date_validation=djtz.now(),
                enregistre_par=request.user,
            )
            if itineraire:
                # Étapes du trajet (tableau JMP + carte d'itinéraire du voyage)
                _appliquer_itineraire_a_voyage(voyage, itineraire)
            voyage.partir(date_dep)  # libère la chambre (via ResidentPrincipal si Edgar en a un) + passe le voyage en "en_voyage"

            # Filet de sécurité : voyage.partir() libère la chambre du
            # ResidentPrincipal actif s'il existe, qui peut être une AUTRE
            # ligne Batiment que celle sur laquelle l'admin/le résident a
            # cliqué ici. _cloturer_sejour_personnel() reprend TOUTES les
            # chambres occupées par ce personnel (pas seulement celle
            # cliquée), pour que l'onglet "Chambres" reflète toujours la
            # décision prise ici (le mandat de résident principal, lui,
            # n'est volontairement pas touché — voir sa docstring).
            _cloturer_sejour_personnel(personnel_obj, date_dep)

            try:
                from evenements.models import SimpleNotification
                from django.contrib.auth.models import User
                from accounts.destinataires import comptes_admin
                admins = set(comptes_admin())
                for admin in admins:
                    SimpleNotification.objects.create(
                        user=admin, titre="Centre de mobilité — départ confirmé",
                        message=f"{personnel_nom} — départ confirmé" + (" en véhicule personnel" if perso else "") + f", descente à {destination}"
                                + (f" (itinéraire {itineraire.nom})" if itineraire else "")
                                + f", chambre {residence_nom} libérée."
                                + (f" Retour au camp prévu le {date_retour:%d/%m/%Y} (trajet planifié)." if date_retour else ""),
                        type_notif="info",
                    )
            except Exception:
                logger.warning("confirmer_depart : échec ignoré (non bloquant)", exc_info=True)
            retour = creer_trajet_retour(voyage, itineraire, request.user) if date_retour else None
            return Response({"ok": True, "voyage_id": voyage.id, "destination": destination,
                             "itineraire": itineraire.nom if itineraire else None,
                             "retour_voyage_id": retour.id if retour else None,
                             "retour_rotation_id": retour.rotation_id if retour else None})
        elif decision == "reporte":
            nouvelle_date = request.data.get("nouvelle_date")
            if not nouvelle_date:
                return Response({"error":"nouvelle_date requise."}, status=400)
            try:
                b.date_depart = datetime.date.fromisoformat(str(nouvelle_date))
            except ValueError:
                return Response({"error":"Date invalide."}, status=400)
            b.save(update_fields=["date_depart"])
            return Response({"ok": True, "date_depart": b.date_depart})
        return Response({"error":"action invalide (confirme|reporte)"}, status=400)

    @action(detail=False, methods=["get"], permission_classes=[TokenInQueryOrHeader])
    def export_csv(self, request):
        # Même règle que la liste (_build_qs) : un non-admin ne voit que sa chambre. L'export, lui,
        # donnait TOUT le camp (occupants, téléphones) à n'importe quel compte connecté.
        u = request.user
        if not (u.is_staff or u.is_superuser or getattr(getattr(u, "profile", None), "role", "") == "admin"):
            return Response({"error": "Réservé aux administrateurs."}, status=403)
        qs = natsorted(list(Batiment.objects.select_related("personnel").all()), key=lambda x: x.residence)
        statut = request.query_params.get("statut")
        if statut: qs = [b for b in qs if b.statut==statut]
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = "attachment; filename=residences_rzi.csv"
        response.write("\ufeff")
        writer = csv.writer(response, delimiter=";")
        writer.writerow(["Residence","Bloc","Statut","Occupant","Societe","Type","Telephone","Date arrivee","Date depart"])
        for b in qs:
            p = b.personnel
            writer.writerow([b.residence,b.bloc,b.statut,
                f"{p.nom} {p.prenom}" if p else (b.occupant or ""),
                p.societe if p else (b.societe or ""),
                p.get_type_personnel_display() if p else "",
                p.numero if p else "",
                b.date_arrivee or "", b.date_depart or ""])
        return response

    @action(detail=False, methods=["get"], permission_classes=[TokenInQueryOrHeader])
    def export_par_bloc(self, request):
        from django.db.models import Count, Q
        qs = Batiment.objects.values("bloc").annotate(
            total=Count("id"), libres=Count("id",filter=Q(statut="Libre")),
            occupes=Count("id",filter=Q(statut="Occupé")),
            reserves=Count("id",filter=Q(statut="Réservé")),
            maintenance=Count("id",filter=Q(statut="Maintenance")),
        ).order_by("bloc")
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = "attachment; filename=rapport_blocs_rzi.csv"
        response.write("\ufeff")
        writer = csv.writer(response, delimiter=";")
        writer.writerow(["Bloc","Total","Libres","Occupes","Reserves","Maintenance","Taux %"])
        for r in qs:
            taux = round(r["occupes"]/r["total"]*100,1) if r["total"] else 0
            writer.writerow([r["bloc"],r["total"],r["libres"],r["occupes"],r["reserves"],r["maintenance"],taux])
        return response


    def perform_create(self, serializer):
        # Ancien code casse : appelait serializer.save(demandeur=...) alors
        # que Batiment n'a PAS de champ "demandeur" (copie-colle errone
        # depuis DemandeViewSet), ce qui faisait planter TOUTE creation de
        # residence via l'API avec un TypeError. Le bloc "email/SMS de
        # bienvenue" qui suivait etait lui-meme casse (variable 'p' jamais
        # definie) et n'a jamais eu de sens ici (creer une chambre n'est
        # pas un evenement "bienvenue").
        serializer.save()

    @action(detail=False, methods=["get"])
    def mon_profil(self, request):
        """Retourne le Personnel lié à l'utilisateur connecté"""
        user = request.user
        # Chercher par user FK
        p = None
        try:
            p = Personnel.objects.get(user=user)
        except Personnel.DoesNotExist:
            pass
        
        # Fallback: chercher par login_genere
        if not p:
            p = Personnel.objects.filter(login_genere=user.username).first()
        
        # Pas de recherche par nom/prénom : un homonyme recevait la fiche d'un autre (02/12/2026).
        if not p:
            return Response({"detail": "Aucun profil personnel lié"}, status=404)
        
        return Response(PersonnelSerializer(p).data)


class ResidentPrincipalViewSet(viewsets.ModelViewSet):
    """
    Declaration/gestion du resident principal - fonctionnalite metier
    distincte de l'occupation courante (Batiment.personnel), reutilisee et
    etendue plutot que dupliquee. Ecriture reservee aux roles habilites
    (admin ou gestionnaire hebergement), lecture ouverte a tous (consultee
    depuis la fiche Personnel).
    """
    queryset = ResidentPrincipal.objects.select_related("personnel","batiment","affecte_par").all()
    serializer_class = ResidentPrincipalSerializer

    def _habilite(self, u):
        if u.is_staff or u.is_superuser: return True
        role = getattr(getattr(u, "profile", None), "role", "")
        return role in ("admin", "manager")

    def get_permissions(self):
        # Les actions standard ModelViewSet (update/partial_update/destroy)
        # n'avaient AUCUNE restriction au-dela d'etre connecte - seules les
        # actions personnalisees (declarer/changer_chambre/mettre_fin)
        # verifiaient _habilite(). Faille corrigee : ecriture reservee aux
        # roles habilites partout, lecture ouverte a tous comme prevu.
        if self.request.method not in ("GET", "HEAD", "OPTIONS") and not self._habilite(self.request.user):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Non habilité à modifier les résidents principaux.")
        return super().get_permissions()

    def _notifier(self, personnel, titre, message):
        """Notifie la personne concernee - jamais bloquant si ca echoue."""
        try:
            from evenements.models import SimpleNotification
            if personnel and personnel.user:
                SimpleNotification.objects.create(
                    user=personnel.user, personnel=personnel,
                    titre=titre, message=message, type_notif="info",
                )
        except Exception:
            logger.warning("_notifier : échec ignoré (non bloquant)", exc_info=True)

    def get_queryset(self):
        qs = self.queryset
        actif = self.request.query_params.get("actif")
        if actif == "1": qs = qs.filter(date_fin__isnull=True)
        elif actif == "0": qs = qs.filter(date_fin__isnull=False)
        personnel_id = self.request.query_params.get("personnel")
        if personnel_id: qs = qs.filter(personnel_id=personnel_id)
        return qs

    def _declarer_un(self, personnel, batiment, user):
        """
        Logique de declaration partagee entre l'action unitaire declarer()
        et l'import en masse importer_masse() - memes controles partout,
        jamais dupliques. Renvoie (rp_ou_None, error_dict_ou_None, status).
        """
        if batiment.statut == "Maintenance":
            return None, {"error": f"La chambre {batiment.residence} est en maintenance — indisponible pour une résidence principale."}, 400
        with transaction.atomic():
            list(ResidentPrincipal.objects.select_for_update().filter(batiment=batiment, date_fin__isnull=True))
            from .chambres_partagees import refus_declaration
            refus = refus_declaration(batiment, personnel)
            if refus:
                return None, refus, 409
            deja = ResidentPrincipal.objects.filter(personnel=personnel, date_fin__isnull=True).first()
            if deja:
                if deja.batiment_id == batiment.id:
                    return deja, None, 200
                return None, {
                    "error": f"{personnel.nom} {personnel.prenom} est déjà résident principal de {deja.batiment.residence}. Utilisez « changer de chambre » pour la modifier.",
                    "residence_actuelle": deja.batiment.residence,
                }, 409
            rp = ResidentPrincipal.objects.create(
                personnel=personnel, batiment=batiment,
                date_debut=timezone.localdate(), affecte_par=user,
            )
        return rp, None, 201

    @action(detail=False, methods=["post"])
    def declarer(self, request):
        """
        Declare un personnel resident principal ET lui affecte sa chambre
        principale en une seule action (sections 1+2 du document).
        Controles obligatoires (section 4) : chambre existe, active
        (statut != Maintenance), pas deja residence principale active de
        quelqu'un d'autre.
        """
        personnel_id = request.data.get("personnel")
        batiment_id  = request.data.get("batiment")
        if not personnel_id or not batiment_id:
            return Response({"error":"Personnel et chambre requis."}, status=400)

        if not self._habilite(request.user):
            return Response({"error":"Non habilité à déclarer un résident principal."}, status=403)

        try:
            personnel = Personnel.objects.get(pk=personnel_id)
            batiment = Batiment.objects.get(pk=batiment_id)
        except (Personnel.DoesNotExist, Batiment.DoesNotExist):
            return Response({"error":"Personnel ou chambre introuvable."}, status=404)

        rp, error, status_code = self._declarer_un(personnel, batiment, request.user)
        if error:
            return Response(error, status=status_code)
        if status_code == 201:
            self._notifier(personnel, "🏠 Résidence principale attribuée",
                f"Vous êtes désormais résident principal de la chambre {batiment.residence}.")
        return Response(ResidentPrincipalSerializer(rp).data, status=status_code)

    @action(detail=False, methods=["post"])
    def importer_masse(self, request):
        """
        Import en masse de declarations de residents principaux (bouton
        signale manquant) - CHAQUE ligne doit obligatoirement correspondre
        a une personne DEJA presente dans le personnel declare (jamais de
        creation de personnel a la volee ici, uniquement le rattachement
        residence <-> personnel existant) et a une chambre existante.
        Reutilise integralement _declarer_un (memes controles que la
        declaration unitaire), rien de duplique.
        """
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        lignes = request.data.get("lignes") or []
        if not lignes:
            return Response({"error":"Aucune ligne à importer."}, status=400)

        reussis, echecs = [], []
        for i, ligne in enumerate(lignes):
            matricule = str(ligne.get("matricule") or "").strip()
            residence = str(ligne.get("residence") or "").strip()
            if not matricule or not residence:
                echecs.append({"ligne": i+1, "erreur": "Matricule et résidence requis."}); continue
            personnel = Personnel.objects.filter(numero=matricule).first()
            if not personnel:
                echecs.append({"ligne": i+1, "erreur": f"Aucun personnel avec le matricule « {matricule} » (doit déjà exister dans la liste du personnel)."}); continue
            batiment = Batiment.objects.filter(residence__iexact=residence).first()
            if not batiment:
                echecs.append({"ligne": i+1, "erreur": f"Chambre « {residence} » introuvable."}); continue
            rp, error, status_code = self._declarer_un(personnel, batiment, request.user)
            if error:
                echecs.append({"ligne": i+1, "erreur": error["error"]}); continue
            if status_code == 201:
                self._notifier(personnel, "🏠 Résidence principale attribuée",
                    f"Vous êtes désormais résident principal de la chambre {batiment.residence}.")
            reussis.append({"ligne": i+1, "personnel": f"{personnel.nom} {personnel.prenom}", "residence": batiment.residence})
        return Response({"reussis": reussis, "echecs": echecs})

    @action(detail=True, methods=["post"])
    def changer_chambre(self, request, pk=None):
        """
        Section 5 : modifie la residence principale - cloture l'ancienne
        (date_fin, jamais supprimee) et cree la nouvelle, meme controles
        que la declaration initiale.
        """
        rp = self.get_object()
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        if rp.date_fin is not None:
            return Response({"error":"Cette résidence principale est déjà terminée."}, status=400)

        nouveau_batiment_id = request.data.get("batiment")
        try:
            nouveau_batiment = Batiment.objects.get(pk=nouveau_batiment_id)
        except Batiment.DoesNotExist:
            return Response({"error":"Chambre introuvable."}, status=404)
        if nouveau_batiment.statut == "Maintenance":
            return Response({"error": f"La chambre {nouveau_batiment.residence} est en maintenance."}, status=400)

        with transaction.atomic():
            list(ResidentPrincipal.objects.select_for_update().filter(batiment=nouveau_batiment, date_fin__isnull=True))
            from .chambres_partagees import refus_declaration
            refus = refus_declaration(nouveau_batiment, rp.personnel)
            if refus:
                return Response(refus, status=409)

            rp.date_fin = timezone.localdate()
            rp.motif_fin = "Changement de chambre"
            rp.save(update_fields=["date_fin","motif_fin"])
            nouveau = ResidentPrincipal.objects.create(
                personnel=rp.personnel, batiment=nouveau_batiment,
                date_debut=timezone.localdate(), affecte_par=request.user,
            )
        self._notifier(rp.personnel, "🏠 Résidence principale modifiée",
            f"Votre résidence principale change de {rp.batiment.residence} vers {nouveau_batiment.residence}.")
        return Response(ResidentPrincipalSerializer(nouveau).data, status=201)

    @action(detail=True, methods=["post"])
    def mettre_fin(self, request, pk=None):
        """Section 6 : retire le statut sans jamais supprimer l'historique."""
        rp = self.get_object()
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        if rp.date_fin is not None:
            return Response({"error":"Déjà terminée."}, status=400)
        rp.date_fin = timezone.localdate()
        rp.motif_fin = request.data.get("motif", "Fin de résidence principale")
        rp.save(update_fields=["date_fin","motif_fin"])
        self._notifier(rp.personnel, "🏠 Résidence principale terminée",
            f"Votre statut de résident principal de la chambre {rp.batiment.residence} a pris fin.")
        return Response(ResidentPrincipalSerializer(rp).data)


class PlainteCategorieViewSet(viewsets.ModelViewSet):
    """Catégories/sous-catégories de Plainte, gérées depuis Paramétrage —
    même principe que ItineraireModeleViewSet (voyages/views.py) : lecture
    ouverte à tout connecté (le formulaire de plainte en a besoin pour
    n'importe quel occupant), écriture réservée à l'admin. Pas de filtre
    actif=True par défaut : l'écran de gestion doit pouvoir lister et
    réactiver une catégorie désactivée."""
    queryset = PlainteCategorie.objects.all()
    serializer_class = PlainteCategorieSerializer

    def get_permissions(self):
        if self.request.method == 'GET':
            return [IsAuthenticated()]
        u = self.request.user
        from accounts.perimetres import est_admin_parametrage
        if not est_admin_parametrage(u):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Admin requis")
        return [IsAuthenticated()]


class PlainteViewSet(viewsets.ModelViewSet):
    """
    Gestion des plaintes (fonctionnalite DISTINCTE de Maintenance,
    document dedie section 21-55). Workflow trace :
    nouvelle -> a_qualifier -> affectee -> prise_en_charge -> en_cours
    -> [en_attente <-> en_cours] -> resolue -> confirmee -> cloturee
    (ou reouverte -> en_cours, ou rejetee a tout moment avant resolution).

    Securite (section 48, 54) : le backend est la SEULE source de verite.
    Un occupant ne peut jamais choisir sa chambre, ne voit que ses propres
    plaintes, ne peut jamais qualifier/affecter/resoudre - meme en
    appelant l'API directement.
    """
    queryset = Plainte.objects.select_related("occupant","batiment","affecte_a","prise_en_charge_par","resolu_par","incident_lie").all()
    serializer_class = PlainteSerializer

    def _habilite(self, u):
        """Superviseur/admin - meme motif que partout ailleurs dans le projet (regle 55 : ne pas recreer un systeme de permissions).
        Admin Guest House (16/12/2026) : habilité, mais sur les plaintes des expatriés / logés GH seulement
        (get_queryset et dashboard filtrent)."""
        if u.is_staff or u.is_superuser: return True
        role = getattr(getattr(u, "profile", None), "role", "")
        from accounts.perimetres import est_admin_guesthouse_seul
        return role in ("admin", "manager", "superviseur") or est_admin_guesthouse_seul(u)

    @staticmethod
    def _perimetre(u, qs):
        from accounts.perimetres import liste_guesthouse, q_personnel_guesthouse
        return qs.filter(q_personnel_guesthouse("occupant")) if liste_guesthouse(u) else qs

    def _peut_traiter(self, u, p):
        """Superviseur/admin, ou la personne (ex. technicien) à qui CETTE plainte est affectée."""
        return self._habilite(u) or (p.affecte_a_id is not None and p.affecte_a_id == u.id)

    def get_queryset(self):
        qs = sans_photos(super().get_queryset(), self, "photo_base64", "photo_resolution_base64").defer("occupant__qr_code_data")
        u = self.request.user
        if self._habilite(u):
            from accounts.perimetres import est_admin_guesthouse_seul
            if self.action == "list" or est_admin_guesthouse_seul(u):
                qs = self._perimetre(u, qs)
            statut = self.request.query_params.get("statut")
            categorie = self.request.query_params.get("categorie")
            priorite = self.request.query_params.get("priorite")
            residence = self.request.query_params.get("residence")
            service = self.request.query_params.get("service")
            responsable = self.request.query_params.get("responsable")
            if statut: qs = qs.filter(statut=statut)
            if categorie: qs = qs.filter(categorie=categorie)
            if priorite: qs = qs.filter(priorite=priorite)
            if residence: qs = qs.filter(Q(batiment__residence__icontains=residence) | Q(chambre_gh__icontains=residence))
            if service: qs = qs.filter(service__icontains=service)
            if responsable: qs = qs.filter(affecte_a_id=responsable)
            return qs
        # Regle 42/54 : un occupant ne voit QUE ses propres plaintes,
        # jamais celles d'un autre - filtre applique cote backend, jamais
        # laisse au frontend.
        # (+ celles qui lui sont AFFECTÉES : profil technicien)
        pers = Personnel.objects.filter(user=u).first()
        cond = Q(affecte_a=u) | (Q(occupant=pers) if pers else Q(pk__in=[]))
        return qs.filter(cond)

    def _notifier(self, user_cible, titre, message):
        try:
            from evenements.models import SimpleNotification
            from accounts.notifications import sans_relais_whatsapp
            if user_cible:
                with sans_relais_whatsapp():   # copie WhatsApp envoyée juste dessous (réglage plaintes)
                    SimpleNotification.objects.create(user=user_cible, titre=titre, message=message, type_notif="info")
        except Exception:
            logger.warning("_notifier : échec ignoré (non bloquant)", exc_info=True)
        # Copie WhatsApp (occupant, personne affectée…) — no-op si WhatsApp non configuré.
        from accounts.notifications import notifier_whatsapp
        notifier_whatsapp([user_cible], titre, message)

    def _notifier_habilites(self, titre, message, occupant=None):
        # BUG REEL CORRIGE ICI : ne couvrait que is_staff/is_superuser,
        # pas un compte dont le SEUL marqueur admin est profile.role=="admin"
        # (c'est le cas ailleurs dans le projet, ex: confirmer_depart) - un
        # tel compte ne recevait donc JAMAIS la notification "Nouvelle
        # plainte", silencieusement, exactement le symptôme signalé pour
        # la plainte déposée par Edgar.
        try:
            from evenements.models import SimpleNotification
            from accounts.destinataires import comptes_admin
            admins = set(comptes_admin())
            # Plainte d'un expatrié / logé Guest House : l'Admin Guest House est prévenu aussi (16/12/2026)
            if occupant is not None:
                from accounts.perimetres import comptes_admin_guesthouse, q_personnel_guesthouse
                if Personnel.objects.filter(pk=occupant.pk).filter(q_personnel_guesthouse()).exists():
                    admins |= set(comptes_admin_guesthouse())
            from accounts.notifications import sans_relais_whatsapp
            with sans_relais_whatsapp():   # copie WhatsApp envoyée juste dessous (réglage plaintes)
                for a in admins:
                    SimpleNotification.objects.create(user=a, titre=titre, message=message, type_notif="alerte")
        except Exception:
            admins = set()
        from accounts.notifications import notifier_whatsapp
        notifier_whatsapp(admins, titre, message)

    def create(self, request, *args, **kwargs):
        """
        Section 22-25 : n'importe quel occupant HEBERGE ACTIVEMENT peut
        deposer une plainte - le statut de resident principal n'est PAS
        une condition (regle 32). La chambre est TOUJOURS determinee cote
        backend (regle 36/37), jamais transmise par le frontend meme si
        presente dans la requete.
        """
        u = request.user
        # Admin / superuser : peut déposer une plainte pour n'importe quel occupant (champ « personnel »)
        if self._habilite(u) and request.data.get("personnel"):
            return self.creer_pour_occupant(request)
        pers = Personnel.objects.filter(user=u).first()
        if not pers:
            return Response({"error":"Aucune fiche personnel associée à votre compte."}, status=403)

        batiment, chambre_gh = Plainte.lieu_actuel_de(pers)
        if not batiment and not chambre_gh:
            return Response({"error":"Vous n'avez pas d'hébergement actif — impossible de déposer une plainte liée à une chambre."}, status=403)

        # Type d'occupant (section 22) : resident principal si declare et
        # actif POUR CETTE CHAMBRE, sinon deduit du type de personnel -
        # jamais choisi par l'utilisateur, toujours calcule.
        type_occupant = self._type_occupant_de(pers, batiment)

        categorie = request.data.get("categorie")
        sous_categorie = request.data.get("sous_categorie", "")
        description = request.data.get("description", "").strip()
        if not categorie or not description:
            return Response({"error":"Catégorie et description requises."}, status=400)
        if not PlainteCategorie.objects.filter(nom=categorie, actif=True).exists() and categorie not in Plainte.CATEGORIES:
            return Response({"error":"Catégorie inconnue."}, status=400)

        photo = (request.data.get("photo_base64") or "").strip()
        if len(photo) < 100:
            return Response({"error":"Une photo du problème est obligatoire."}, status=400)

        doublon = self._doublon_recent(pers, categorie, description)
        if doublon:
            return Response(PlainteSerializer(doublon).data, status=200)

        plainte = Plainte.objects.create(
            occupant=pers, utilisateur=u, batiment=batiment, chambre_gh=chambre_gh, type_occupant=type_occupant,
            categorie=categorie, sous_categorie=sous_categorie, description=description,
            commentaire=request.data.get("commentaire",""), photo_base64=request.data.get("photo_base64",""),
            statut="a_qualifier",
        )
        self._notifier_habilites("🧹 Nouvelle plainte", f"{pers.nom} {pers.prenom} ({plainte.lieu}) — {categorie} : {description[:80]}", occupant=pers)
        return Response(PlainteSerializer(plainte).data, status=201)

    def _doublon_recent(self, pers, categorie, description):
        """Anti double-clic : même occupant, même catégorie, même texte, déposée il y a moins de 2 minutes."""
        return Plainte.objects.filter(
            occupant=pers, categorie=categorie, description=description,
            date_creation__gte=timezone.now() - timezone.timedelta(minutes=2),
        ).exclude(statut__in=["rejetee", "cloturee"]).order_by("-id").first()

    def _type_occupant_de(self, pers, batiment):
        """Partage entre create() (self-service) et creer_pour_occupant() (admin, depuis Residents principaux) - jamais duplique."""
        est_rp = ResidentPrincipal.objects.filter(personnel=pers, batiment=batiment, date_fin__isnull=True).exists()
        if est_rp:
            return "resident_principal"
        if pers.type_personnel == "visiteur":
            return "visiteur"
        return "resident_temporaire"

    @action(detail=False, methods=["post"])
    def creer_pour_occupant(self, request):
        """
        Meme create(), mais initiee par un admin/superviseur DEPUIS la
        fiche d'un occupant (ex: bouton 'Signaler' sur Residents
        principaux) plutot que par l'occupant lui-meme en self-service.
        La chambre reste TOUJOURS determinee automatiquement (regle
        36/37) - jamais depuis un champ libre du formulaire - mais a
        partir de l'hebergement actif DE LA PERSONNE CIBLE, pas de
        l'admin qui remplit le formulaire.

        Remplace l'ancien bouton 'Signaler' qui creait directement un
        Incident Maintenance (deux systemes paralleles, contraire aux
        regles non negociables du document Plaintes) - desormais une
        vraie Plainte, qui suit le meme workflow complet (qualification,
        affectation, etc.) et peut ensuite se relier a Maintenance si
        besoin technique, exactement comme le reste du systeme.
        """
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        personnel_id = request.data.get("personnel")
        pers = Personnel.objects.filter(pk=personnel_id).first()
        if not pers:
            return Response({"error":"Personnel introuvable."}, status=404)
        from accounts.perimetres import est_admin_guesthouse_seul, q_personnel_guesthouse
        if est_admin_guesthouse_seul(request.user) and not Personnel.objects.filter(pk=pers.pk).filter(q_personnel_guesthouse()).exists():
            return Response({"error": "Admin Guest House : seulement pour un expatrié ou une personne logée à la Guest House."}, status=403)
        batiment, chambre_gh = Plainte.lieu_actuel_de(pers)
        if not batiment and not chambre_gh:
            return Response({"error": f"{pers.nom} {pers.prenom} n'a pas d'hébergement actif — impossible de créer une plainte liée à une chambre."}, status=400)

        categorie = request.data.get("categorie")
        sous_categorie = request.data.get("sous_categorie", "")
        description = request.data.get("description", "").strip()
        if not categorie or not description:
            return Response({"error":"Catégorie et description requises."}, status=400)
        if not PlainteCategorie.objects.filter(nom=categorie, actif=True).exists() and categorie not in Plainte.CATEGORIES:
            return Response({"error":"Catégorie inconnue."}, status=400)

        photo = (request.data.get("photo_base64") or "").strip()
        if len(photo) < 100:
            return Response({"error":"Une photo du problème est obligatoire."}, status=400)

        doublon = self._doublon_recent(pers, categorie, description)
        if doublon:
            return Response(PlainteSerializer(doublon).data, status=200)

        plainte = Plainte.objects.create(
            occupant=pers, utilisateur=request.user, batiment=batiment, chambre_gh=chambre_gh,
            type_occupant=self._type_occupant_de(pers, batiment),
            categorie=categorie, sous_categorie=sous_categorie, description=description,
            commentaire=request.data.get("commentaire",""), photo_base64=photo, statut="a_qualifier",
        )
        self._notifier_habilites("🧹 Nouvelle plainte (signalée par un admin)", f"{pers.nom} {pers.prenom} ({plainte.lieu}) — {categorie} : {description[:80]}", occupant=pers)
        return Response(PlainteSerializer(plainte).data, status=201)

    @action(detail=True, methods=["post"])
    def qualifier(self, request, pk=None):
        """Section 27 : le responsable verifie, ajuste categorie/priorite/service, decide si Maintenance est necessaire."""
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        p = self.get_object()
        if p.statut not in ("nouvelle","a_qualifier"):
            return Response({"error":"Cette plainte n'est plus à qualifier."}, status=400)
        if request.data.get("categorie"): p.categorie = request.data["categorie"]
        if request.data.get("sous_categorie") is not None: p.sous_categorie = request.data["sous_categorie"]
        if request.data.get("priorite"):
            p.priorite = request.data["priorite"]
            p.recalculer_sla()
        if request.data.get("service") is not None: p.service = request.data["service"]
        p.maintenance_necessaire = bool(request.data.get("maintenance_necessaire", False))
        p.statut = "affectee" if request.data.get("affecte_a") else "a_qualifier"
        p.date_qualification = timezone.now()
        if request.data.get("affecte_a"):
            p.affecte_a_id = request.data["affecte_a"]
            p.date_affectation = timezone.now()
        p.save()
        self._notifier(p.utilisateur, "🧹 Votre plainte a été qualifiée", f"Catégorie : {p.categorie} — priorité {p.get_priorite_display()}.")
        if p.affecte_a:
            self._notifier(p.affecte_a, "🧹 Plainte affectée", f"{p.occupant.nom} {p.occupant.prenom} ({p.lieu}) — {p.description[:80]}")
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def affecter(self, request, pk=None):
        """Section 28 : affectation/reaffectation - toujours historisee (HistoricalRecords deja actif sur ce modele)."""
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        p = self.get_object()
        if p.statut in ("cloturee","rejetee"):
            return Response({"error":"Cette plainte est clôturée/rejetée."}, status=400)
        affecte_a_id = request.data.get("affecte_a")
        if not affecte_a_id:
            return Response({"error":"affecte_a requis."}, status=400)
        if not User.objects.filter(pk=affecte_a_id, is_active=True).exists():
            return Response({"error":"Responsable introuvable."}, status=400)
        ancien = p.affecte_a
        p.affecte_a_id = affecte_a_id
        if request.data.get("service") is not None: p.service = request.data["service"]
        p.statut = "affectee"
        p.date_affectation = timezone.now()
        p.prise_en_charge_par = None
        p.date_prise_en_charge = None
        p.save()
        if ancien and ancien.id != p.affecte_a_id:
            self._notifier(ancien, "🧹 Plainte réaffectée", f"La plainte #{p.id} ({p.lieu}) ne vous est plus affectée.")
        self._notifier(p.affecte_a, "🧹 Plainte (ré)affectée", f"{p.occupant.nom} {p.occupant.prenom} ({p.lieu}) — {p.description[:80]}")
        self._notifier(p.utilisateur, "🧹 Votre plainte a été affectée", "Un responsable a été désigné pour traiter votre plainte.")
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def retirer(self, request, pk=None):
        """Retire l'affectation (admin) : la plainte repasse « à qualifier », l'ancien responsable est prévenu."""
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        p = self.get_object()
        if p.statut in ("cloturee","rejetee","resolue","confirmee"):
            return Response({"error":"Cette plainte est déjà traitée."}, status=400)
        ancien = p.affecte_a
        if not ancien:
            return Response({"error":"Aucun responsable affecté."}, status=400)
        p.affecte_a = None
        p.prise_en_charge_par = None
        p.date_prise_en_charge = None
        p.statut = "a_qualifier"
        p.save()
        self._notifier(ancien, "🧹 Plainte retirée", f"La plainte #{p.id} ({p.lieu}) ne vous est plus affectée.")
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def prendre_en_charge(self, request, pk=None):
        """Section 31 : l'agent affecte prend la plainte en charge - enregistre qui, quand."""
        p = self.get_object()
        if not self._peut_traiter(request.user, p):
            return Response({"error":"Non habilité."}, status=403)
        if p.statut != "affectee":
            return Response({"error":"Cette plainte doit d'abord être affectée."}, status=400)
        p.statut = "prise_en_charge"
        p.prise_en_charge_par = request.user
        p.date_prise_en_charge = timezone.now()
        p.save()
        self._notifier(p.utilisateur, "🧹 Votre plainte est prise en charge", f"{request.user.get_full_name() or request.user.username} s'en occupe.")
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def demarrer(self, request, pk=None):
        """Passage explicite a EN_COURS (apres prise en charge, ou reprise apres attente)."""
        p = self.get_object()
        if not self._peut_traiter(request.user, p):
            return Response({"error":"Non habilité."}, status=403)
        if p.statut not in ("prise_en_charge","en_attente"):
            return Response({"error":"Statut incompatible."}, status=400)
        p.statut = "en_cours"
        p.save()
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def mettre_en_attente(self, request, pk=None):
        """Section 33 : motif obligatoire, historise (HistoricalRecords)."""
        p = self.get_object()
        if not self._peut_traiter(request.user, p):
            return Response({"error":"Non habilité."}, status=403)
        motif = request.data.get("motif_attente")
        if not motif:
            return Response({"error":"Le motif de mise en attente est obligatoire."}, status=400)
        if motif not in dict(Plainte.MOTIF_ATTENTE_CHOICES):
            return Response({"error":"Choisissez un motif de la liste."}, status=400)
        p.statut = "en_attente"
        p.motif_attente = motif
        p.save()
        self._notifier(p.utilisateur, "🧹 Votre plainte est en attente", f"Motif : {p.get_motif_attente_display()}")
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def relier_incident(self, request, pk=None):
        """
        Section 29-30 : relie la plainte a un Incident Maintenance
        EXISTANT (deja cree via le module Maintenance existant) ou en
        cree un via l'API Maintenance deja en place, plutot que de
        dupliquer sa logique ici. Le champ incident_lie est le SEUL
        pont entre les deux systemes.
        """
        p = self.get_object()
        if not self._peut_traiter(request.user, p):
            return Response({"error":"Non habilité."}, status=403)
        incident_id = request.data.get("incident_id")
        if not incident_id:
            return Response({"error":"incident_id requis."}, status=400)
        from maintenance.models import Incident
        incident = Incident.objects.filter(pk=incident_id).first()
        if not incident:
            return Response({"error":"Incident introuvable."}, status=404)
        p.incident_lie = incident
        p.maintenance_necessaire = True
        p.save()
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def resoudre(self, request, pk=None):
        """Section 34 - si un Incident Maintenance est lie, recupere ses infos plutot que de les redemander (section 32)."""
        p = self.get_object()
        if not self._peut_traiter(request.user, p):
            return Response({"error":"Non habilité."}, status=403)
        if p.statut not in ("prise_en_charge","en_cours","en_attente","reouverte"):
            return Response({"error":"Cette plainte ne peut pas être résolue dans son état actuel."}, status=400)
        photo = (request.data.get("photo_resolution_base64") or "").strip()
        if len(photo) < 100:
            return Response({"error":"Une photo après intervention est obligatoire pour clôturer le traitement."}, status=400)
        p.action_resolution = request.data.get("action_resolution", "")
        p.resultat_resolution = request.data.get("resultat_resolution", "")
        p.commentaire_resolution = request.data.get("commentaire_resolution", "")
        p.photo_resolution_base64 = photo
        if not p.action_resolution and p.incident_lie:
            p.action_resolution = p.incident_lie.commentaire_resolution or ""
        p.statut = "resolue"
        p.resolu_par = request.user
        p.date_resolution = timezone.now()
        p.save()
        self._notifier(p.utilisateur, "🧹 Votre plainte a été traitée",
            "Le problème signalé a été traité. Merci de confirmer si le problème est résolu.")
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def confirmer(self, request, pk=None):
        """
        Section 35 : SEUL l'occupant qui a depose la plainte peut
        confirmer/rouvrir - securite verifiee cote backend (regle 54),
        jamais un simple controle d'affichage frontend.
        """
        p = self.get_object()
        u = request.user
        pers = Personnel.objects.filter(user=u).first()
        if not pers or p.occupant_id != pers.id:
            return Response({"error":"Seul l'auteur de la plainte peut la confirmer."}, status=403)
        if p.statut != "resolue":
            return Response({"error":"Cette plainte n'est pas en attente de confirmation."}, status=400)
        resolu = bool(request.data.get("resolu", True))
        if resolu:
            p.statut = "confirmee"
            p.date_confirmation = timezone.now()
            p.save()
            # Cloture automatique juste apres confirmation (section 35) -
            # laisse une trace HistoricalRecords distincte de la
            # confirmation elle-meme (deux transitions, pas une seule).
            p.statut = "cloturee"
            p.date_cloture = timezone.now()
            p.save()
            self._notifier_habilites("🧹 Plainte confirmée et clôturée", f"#{p.id} — {p.occupant.nom} {p.occupant.prenom} ({p.lieu})")
        else:
            p.statut = "reouverte"
            p.motif_reouverture = request.data.get("motif", "")
            p.save()
            p.statut = "en_cours"
            p.save()
            self._notifier_habilites("🧹 Plainte réouverte", f"#{p.id} — {p.occupant.nom} {p.occupant.prenom} : le problème persiste.", occupant=p.occupant)
            # La personne affectée doit aussi savoir que le travail est à reprendre.
            if p.affecte_a_id and not (p.affecte_a.is_staff or p.affecte_a.is_superuser):
                self._notifier(p.affecte_a, "🧹 Plainte réouverte — à reprendre", f"#{p.id} ({p.lieu}) — le problème persiste. {p.motif_reouverture}".strip())
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def rejeter(self, request, pk=None):
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        p = self.get_object()
        motif = request.data.get("motif", "").strip()
        if not motif:
            return Response({"error":"Le motif du rejet est obligatoire."}, status=400)
        p.statut = "rejetee"
        p.motif_rejet = motif
        p.save()
        self._notifier(p.utilisateur, "🧹 Votre plainte a été rejetée", motif)
        return Response(PlainteSerializer(p).data)

    @action(detail=True, methods=["post"])
    def cloturer(self, request, pk=None):
        """Plainte résolue que l'occupant ne confirme pas (parti, sans compte, sans réponse) : l'administration la ferme, avec une raison.
        Ce n'est PAS une confirmation : la frise et la fiche disent qui a fermé et pourquoi (24/12/2026)."""
        p = self.get_object()
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        if p.statut != "resolue":
            return Response({"error":"Seule une plainte résolue peut être clôturée."}, status=400)
        motif = str(request.data.get("motif") or "").strip()
        if not motif:
            return Response({"error":"Indiquez pourquoi vous la clôturez sans la réponse de l'occupant."}, status=400)
        p.statut, p.date_cloture, p.motif_cloture = "cloturee", timezone.now(), motif
        p.save()
        self._notifier(p.utilisateur, "🧹 Votre plainte est clôturée", f"Clôturée par l'administration : {motif}\nSi le problème continue, déposez une nouvelle plainte.")
        return Response(PlainteSerializer(p).data)

    # Modification et suppression directes (PATCH / DELETE). Avant le 24/12/2026, aucune limite : un occupant pouvait changer la priorité ou
    # le responsable de sa plainte, ou la supprimer après traitement, en appelant l'API.
    CHAMPS_MODIFIABLES = ("categorie", "sous_categorie", "description", "commentaire")

    def _refus_modification(self, u, p):
        if self._habilite(u):
            return None
        if u.id not in (p.utilisateur_id, p.occupant.user_id):
            return Response({"error":"Seul l'auteur de la plainte peut la modifier."}, status=403)
        if p.statut not in ("nouvelle", "a_qualifier") or p.affecte_a_id:
            return Response({"error":"Le traitement a commencé : cette plainte ne se modifie plus."}, status=400)
        return None

    def update(self, request, *args, **kwargs):
        p = self.get_object()
        refus = self._refus_modification(request.user, p)
        if refus:
            return refus
        ser = self.get_serializer(p, data={k: request.data[k] for k in self.CHAMPS_MODIFIABLES if k in request.data}, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(ser.data)

    def destroy(self, request, *args, **kwargs):
        return self._refus_modification(request.user, self.get_object()) or super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=["get"])
    def agents(self, request):
        """Responsables assignables : UNIQUEMENT le ménage et les techniciens (+ charge en cours).
        ?categorie= affine : Propreté/Fournitures → ménage ; Électricité/Plomberie/Équipements/Sécurité/État → techniciens."""
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        from django.db.models import Count
        from unicodedata import normalize
        cat = normalize("NFKD", (request.query_params.get("categorie") or "")).encode("ascii", "ignore").decode().lower()
        if cat.startswith(("proprete", "fourniture")):
            roles = ("menage",)
        elif cat in ("", "autre"):
            roles = ("technicien", "menage")
        else:
            roles = ("technicien",)
        # Un compte « fantôme » (fiche Personnel supprimée) est désactivé à la suppression (signal pre_delete) → is_active=False.
        users = User.objects.filter(is_active=True, profile__role__in=roles).select_related("profile").distinct()
        charge = dict(Plainte.objects.exclude(statut__in=["resolue","confirmee","cloturee","rejetee"])
                      .exclude(affecte_a=None).values_list("affecte_a").annotate(n=Count("id")))
        # Numéro pour le bouton « Prévenir sur WhatsApp » (lien wa.me, comme REZI) : WhatsApp de la fiche, sinon téléphone.
        from accounts.phone import vers_international
        def _wa(n):
            try: return vers_international(n).lstrip("+") if n else ""
            except Exception: return ""
        tels = {uid: _wa((wa or tel or "").strip()) for uid, wa, tel in
                Personnel.objects.filter(user__in=users).values_list("user_id", "numero_whatsapp", "telephone")}
        out = [{
            "id": u.id, "nom": u.get_full_name() or u.username,
            "role": getattr(getattr(u, "profile", None), "role", ""),
            "en_cours": charge.get(u.id, 0),
            "whatsapp": tels.get(u.id, ""),
        } for u in users]
        out.sort(key=lambda a: (a["en_cours"], a["nom"].lower()))
        return Response(out)

    @action(detail=True, methods=["get"])
    def chronologie(self, request, pk=None):
        """Frise des étapes réelles de la plainte, reconstituée depuis l'historique (qui, quand, quoi)."""
        p = self.get_object()
        if not (self._habilite(request.user) or p.utilisateur_id == request.user.id
                or p.affecte_a_id == request.user.id or p.occupant.user_id == request.user.id):
            return Response({"error":"Non habilité."}, status=403)
        noms = {}
        def nom(uid):
            if not uid: return None
            if uid not in noms:
                u = User.objects.filter(pk=uid).first()
                noms[uid] = (u.get_full_name() or u.username) if u else None
            return noms[uid]
        etapes = []
        prec = None
        for h in p.history.all().order_by("history_date", "history_id"):
            par = nom(h.history_user_id)
            if prec is None:
                etapes.append({"cle": "depose", "titre": "Plainte déposée", "detail": (h.categorie or "").replace("_", " "),
                               "date": h.history_date, "par": nom(h.utilisateur_id) or par})
            else:
                if h.affecte_a_id != prec.affecte_a_id:
                    if not h.affecte_a_id:
                        etapes.append({"cle": "retiree", "titre": "Affectation retirée", "detail": f"Ancien responsable : {nom(prec.affecte_a_id)}", "date": h.history_date, "par": par})
                    elif prec.affecte_a_id:
                        etapes.append({"cle": "reaffectee", "titre": "Réaffectée", "detail": f"{nom(prec.affecte_a_id)} → {nom(h.affecte_a_id)}", "date": h.history_date, "par": par})
                    else:
                        etapes.append({"cle": "affectee", "titre": "Affectée", "detail": f"Responsable : {nom(h.affecte_a_id)}", "date": h.history_date, "par": par})
                if h.statut != prec.statut:
                    libelle = dict(Plainte.STATUT_CHOICES).get(h.statut, h.statut)
                    if h.statut == "affectee":
                        pass  # déjà décrit par l'étape d'affectation
                    elif h.statut == "a_qualifier" and not h.affecte_a_id and prec.affecte_a_id:
                        pass  # idem (retrait)
                    else:
                        detail = ""
                        if h.statut == "en_attente":
                            detail = h.get_motif_attente_display() if h.motif_attente else ""
                        elif h.statut == "rejetee":
                            detail = h.motif_rejet or ""
                        elif h.statut == "reouverte":
                            detail = h.motif_reouverture or ""
                        elif h.statut == "resolue":
                            detail = h.action_resolution or ""
                        elif h.statut == "cloturee" and h.motif_cloture:
                            libelle, detail = "Clôturée sans réponse de l'occupant", h.motif_cloture
                        etapes.append({"cle": h.statut, "titre": libelle, "detail": detail, "date": h.history_date,
                                       "par": nom(h.resolu_par_id) if h.statut == "resolue" and h.resolu_par_id else
                                              (nom(h.prise_en_charge_par_id) if h.statut == "prise_en_charge" and h.prise_en_charge_par_id else par)})
            prec = h
        for e in etapes:
            e["date"] = e["date"].isoformat() if e["date"] else None
        return Response({"etapes": etapes, "statut": p.statut, "affecte_a": p.affecte_a_id, "affecte_a_nom": nom(p.affecte_a_id)})

    @action(detail=False, methods=["get"])
    def dashboard(self, request):
        """Tableau de bord filtrable : ?du= &au= (dates de dépôt) &categorie= &residence= &responsable= &priorite=.
        Renvoie compteurs, SLA (respect / dépassé), délais moyens, répartitions et tendance journalière."""
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        from django.db.models import Count
        from collections import Counter
        q = request.query_params
        qs = self._perimetre(request.user, Plainte.objects.all())
        if q.get("du"): qs = qs.filter(date_creation__date__gte=q["du"])
        if q.get("au"): qs = qs.filter(date_creation__date__lte=q["au"])
        if q.get("categorie"): qs = qs.filter(categorie=q["categorie"])
        if q.get("residence"): qs = qs.filter(Q(batiment__residence__icontains=q["residence"]) | Q(chambre_gh__icontains=q["residence"]))
        if q.get("responsable"): qs = qs.filter(affecte_a_id=q["responsable"])
        if q.get("priorite"): qs = qs.filter(priorite=q["priorite"])
        now = timezone.now()
        liste = list(qs.select_related("batiment", "affecte_a"))
        ouvertes = [p for p in liste if p.statut not in Plainte.STATUTS_FIN]
        traitees = [p for p in liste if p.statut in ("resolue", "confirmee", "cloturee") and p.date_resolution]
        sla_dep = [p for p in liste if p.sla_depasse]
        sla_ok_traitees = [p for p in traitees if not p.sla_depasse]
        durees = [(p.date_resolution - p.date_creation).total_seconds() / 3600 for p in traitees]
        compteurs = Counter(p.statut for p in liste)
        par_cat = Counter(p.categorie for p in liste)
        # Les catégories désactivées dans Paramétrage n'apparaissent plus dans le tableau de bord
        actives = set(PlainteCategorie.objects.filter(actif=True).values_list("nom", flat=True))
        par_res = Counter(p.lieu for p in liste)
        par_prio = Counter(p.priorite for p in liste)
        par_resp = Counter((p.affecte_a.get_full_name() or p.affecte_a.username) for p in ouvertes if p.affecte_a)
        jours = Counter(timezone.localtime(p.date_creation).date() for p in liste)
        today = timezone.localdate()
        total = len(liste)
        reouvertes = sum(1 for p in liste if p.statut == "reouverte" or p.motif_reouverture)
        return Response({
            "total": total,
            "ouvertes": len(ouvertes),
            "par_statut": {s: compteurs.get(s, 0) for s, _ in Plainte.STATUT_CHOICES},
            "en_retard": len([p for p in ouvertes if p.sla_depasse]),     # ouvertes hors SLA
            "sla_depasse_total": len(sla_dep),
            "taux_sla": round(100 * len(sla_ok_traitees) / len(traitees), 1) if traitees else None,
            "delai_moyen_h": round(sum(durees) / len(durees), 1) if durees else None,
            "non_affectees": len([p for p in ouvertes if not p.affecte_a_id]),
            "par_categorie": [{"categorie": k, "n": v} for k, v in par_cat.most_common() if k in actives or not actives],
            "residences_les_plus_touchees": [{"batiment__residence": k, "n": v} for k, v in par_res.most_common(10)],
            "par_priorite": {k: par_prio.get(k, 0) for k, _ in Plainte.PRIORITE_CHOICES},
            "charge_responsables": [{"nom": k, "n": v} for k, v in par_resp.most_common()],
            "par_jour": [{"date": (today - timezone.timedelta(days=n)).isoformat(), "n": jours.get(today - timezone.timedelta(days=n), 0)} for n in range(29, -1, -1)],
            "taux_reouverture": round(100 * reouvertes / total, 1) if total else 0,
            "sla_heures": Plainte.sla_heures(),
        })

    @action(detail=False, methods=["get"])
    def export_csv(self, request):
        """Section 45-46 : reutilise le motif d'export CSV deja utilise ailleurs (Personnel, Residents principaux)."""
        if not self._habilite(request.user):
            return Response({"error":"Non habilité."}, status=403)
        from django.http import HttpResponse
        import csv as _csv
        qs = self.get_queryset()
        response = HttpResponse(content_type="text/csv")
        response["Content-Disposition"] = 'attachment; filename="plaintes.csv"'
        response.write("\ufeff")
        writer = _csv.writer(response)
        writer.writerow(["Référence","Date création","Occupant","Type occupant","Chambre","Catégorie","Sous-catégorie",
                          "Description","Priorité","Statut","Service","Responsable","Prise en charge par",
                          "Date résolution","Date clôture"])
        for p in qs:
            writer.writerow([
                p.id, p.date_creation.strftime("%d/%m/%Y %H:%M"), f"{p.occupant.nom} {p.occupant.prenom}",
                p.get_type_occupant_display(), p.lieu, (p.categorie or "").replace("_"," "), p.sous_categorie,
                p.description, p.get_priorite_display(), p.get_statut_display(), p.service,
                (p.affecte_a.get_full_name() or p.affecte_a.username) if p.affecte_a else "",
                (p.prise_en_charge_par.get_full_name() or p.prise_en_charge_par.username) if p.prise_en_charge_par else "",
                p.date_resolution.strftime("%d/%m/%Y %H:%M") if p.date_resolution else "",
                p.date_cloture.strftime("%d/%m/%Y %H:%M") if p.date_cloture else "",
            ])
        return response


class ControleChambreViewSet(viewsets.ModelViewSet):
    """
    Section 19/42 : contrôle de chambre par étoiles (1-5) sur chaque
    critère de propreté + cases Oui/Non fournitures/équipements/état
    général. Réutilise EXACTEMENT le même mécanisme de détermination de
    chambre que Plainte (Plainte.hebergement_actif_de) - jamais choisie
    par l'occupant, jamais dupliqué.

    Règle métier ajoutée (demande explicite de l'utilisateur) : toute
    note de propreté strictement inférieure à 2 déclenche automatiquement
    un "signal de mécontentement" - une Plainte (catégorie=proprete) est
    créée toute seule, sans action supplémentaire de l'occupant.
    """
    queryset = ControleChambre.objects.select_related("batiment","occupant","plainte_generee").all()
    serializer_class = ControleChambreSerializer
    http_method_names = ["get", "post", "head", "options"]      # un contrôle rendu ne se réécrit pas et ne s'efface pas (aucun écran ne le fait)

    def _habilite(self, u):
        if u.is_staff or u.is_superuser: return True
        role = getattr(getattr(u, "profile", None), "role", "")
        return role in ("admin", "manager", "superviseur")

    def get_queryset(self):
        qs = super().get_queryset()
        u = self.request.user
        if self._habilite(u):
            return qs
        pers = Personnel.objects.filter(user=u).first()
        return qs.filter(occupant=pers) if pers else qs.none()

    def create(self, request, *args, **kwargs):
        u = request.user
        pers = Personnel.objects.filter(user=u).first()
        if not pers:
            return Response({"error":"Aucune fiche personnel associée à votre compte."}, status=403)
        batiment, chambre_gh = Plainte.lieu_actuel_de(pers)
        if not batiment and not chambre_gh:
            return Response({"error":"Vous n'avez pas d'hébergement actif — impossible d'effectuer un contrôle de chambre."}, status=403)

        notes_proprete = request.data.get("notes_proprete") or {}
        fournitures = request.data.get("fournitures") or {}
        equipements = request.data.get("equipements") or {}
        etat_general = request.data.get("etat_general") or {}
        # Validation stricte des notes (1 a 5) - jamais de valeur invalide
        # silencieusement acceptee.
        for critere, note in notes_proprete.items():
            if critere not in ControleChambre.PROPRETE_CRITERES:
                return Response({"error": f"Critère de propreté inconnu : {critere}"}, status=400)
            try:
                note_int = int(note)
            except (TypeError, ValueError):
                return Response({"error": f"Note invalide pour {critere} (doit être un entier 1-5)."}, status=400)
            if not (1 <= note_int <= 5):
                return Response({"error": f"Note pour {critere} doit être entre 1 et 5."}, status=400)
            notes_proprete[critere] = note_int

        controle = ControleChambre.objects.create(
            batiment=batiment, occupant=pers, utilisateur=u,
            notes_proprete=notes_proprete, fournitures=fournitures, equipements=equipements,
            etat_general=etat_general, commentaire=request.data.get("commentaire",""),
            photo_base64=request.data.get("photo_base64",""),
        )

        # Signal de mecontentement : toute note < 2 genere une Plainte
        # automatique, sans action supplementaire de l'occupant.
        criteres_bas = [c for c, n in notes_proprete.items() if n < 2]
        if criteres_bas:
            est_rp = ResidentPrincipal.objects.filter(personnel=pers, batiment=batiment, date_fin__isnull=True).exists()
            type_occupant = "resident_principal" if est_rp else ("visiteur" if pers.type_personnel == "visiteur" else "resident_temporaire")
            noms_criteres = ", ".join(criteres_bas)
            plainte = Plainte.objects.create(
                occupant=pers, utilisateur=u, batiment=batiment, chambre_gh=chambre_gh, type_occupant=type_occupant,
                categorie="Proprete", sous_categorie=criteres_bas[0],
                description=f"Signal de mécontentement automatique (contrôle de chambre) — note(s) très basse(s) : {noms_criteres}.",
                commentaire=controle.commentaire, photo_base64=controle.photo_base64,
                statut="a_qualifier",
            )
            controle.plainte_generee = plainte
            controle.save(update_fields=["plainte_generee"])
            try:
                from evenements.models import SimpleNotification
                from accounts.destinataires import comptes_admin
                admins = set(comptes_admin())
                for a in admins:
                    SimpleNotification.objects.create(
                        user=a, titre="⚠️ Signal de mécontentement (propreté)",
                        message=f"{pers.nom} {pers.prenom} ({batiment.residence}) — note très basse sur : {noms_criteres}",
                        type_notif="alerte",
                    )
            except Exception:
                logger.warning("create : échec ignoré (non bloquant)", exc_info=True)

        return Response(ControleChambreSerializer(controle).data, status=201)


class OccupationHistoryViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = OccupationHistory.objects.select_related("batiment","personnel","personnel__user","personnel__user__profile").all()
    serializer_class = OccupationHistorySerializer

    # Confidentialité : qui a dormi dans une chambre n'est visible que par la gestion.
    # Un résident ne voit QUE ses propres séjours (jamais les autres occupants d'une chambre).
    ROLES_VOIENT_TOUT = ("admin", "manager", "superviseur", "camp_boss")

    @classmethod
    def _voit_tout(cls, u):
        if u.is_staff or u.is_superuser:
            return True
        return getattr(getattr(u, "profile", None), "role", "") in cls.ROLES_VOIENT_TOUT

    def get_queryset(self):
        qs = OccupationHistory.objects.select_related("batiment","personnel","personnel__user","personnel__user__profile").all()
        if not self._voit_tout(self.request.user):
            qs = qs.filter(personnel__user=self.request.user)
        batiment = self.request.query_params.get("batiment")
        personnel = self.request.query_params.get("personnel")
        date_debut = self.request.query_params.get("date_debut")
        date_fin = self.request.query_params.get("date_fin")
        if batiment: qs = qs.filter(batiment__residence__iexact=batiment)
        if personnel: qs = qs.filter(personnel_id=personnel)
        if date_debut: qs = qs.filter(date_arrivee__gte=date_debut)
        if date_fin: qs = qs.filter(date_arrivee__lte=date_fin)
        return qs


    @action(detail=False, methods=["get"], permission_classes=[TokenInQueryOrHeader])
    def export_csv(self, request):
        import csv
        from django.http import HttpResponse
        qs = OccupationHistory.objects.select_related("batiment","personnel","personnel__user","personnel__user__profile").order_by("-date_arrivee")
        if not self._voit_tout(request.user):
            qs = qs.filter(personnel__user=request.user)
        batiment = request.query_params.get("batiment")
        personnel = request.query_params.get("personnel")
        if batiment: qs = qs.filter(batiment__residence__icontains=batiment)
        if personnel: qs = qs.filter(personnel_id=personnel)
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = "attachment; filename=historique_occupation.csv"
        response.write("\ufeff")
        writer = csv.writer(response, delimiter=";")
        writer.writerow(["Residence","Bloc","Occupant","Societe","Arrivee","Depart","Duree jours","Motif depart"])
        import datetime
        today = datetime.date.today()
        for h in qs:
            d1 = h.date_arrivee
            d2 = h.date_depart or today
            days = (d2-d1).days
            writer.writerow([h.batiment.residence,h.batiment.bloc,h.occupant_nom,h.societe or "",
                str(h.date_arrivee),str(h.date_depart) if h.date_depart else "En cours",days,h.motif_depart or ""])
        return response

    @action(detail=False, methods=["get"])
    def recherche(self, request):
        """
        Recherche croisée historisation :
        - Toutes chambres si pas de filtre batiment
        - Filtre par résidence (dropdown ou saisie libre)
        - Filtre par nom occupant (saisie libre)
        - Filtre par personnel (dropdown)
        - Filtre par période
        """
        batiment_q = request.query_params.get("batiment","").strip()
        personnel_id = request.query_params.get("personnel","").strip()
        restreint = not self._voit_tout(request.user)
        if restreint:
            # un résident ne peut consulter que son propre parcours
            moi = Personnel.objects.filter(user=request.user).first()
            if not moi:
                return Response({"count": 0, "results": [], "resume": {"nb_personnes": 0, "nuits_total": 0}})
            personnel_id = str(moi.id)
        date_debut = request.query_params.get("date_debut","").strip()
        date_fin = request.query_params.get("date_fin","").strip()
        nom_search = request.query_params.get("nom","").strip()

        from django.db.models import Q

        # Build history queryset — no mandatory filter, show all if no criteria
        qs = OccupationHistory.objects.select_related("batiment","personnel","personnel__user","personnel__user__profile").all()
        # « exact=1 » (choix d'une chambre précise) : A2 ne ramène plus A20…A29,
        # mais inclut les places d'une chambre partagée (A2-A, A2-B → groupe « A2 »).
        exact = request.query_params.get("exact", "") in ("1", "true")
        if batiment_q and exact:
            qs = qs.filter(Q(batiment__residence__iexact=batiment_q) | Q(batiment__groupe_chambre__iexact=batiment_q))
        elif batiment_q:
            qs = qs.filter(batiment__residence__icontains=batiment_q)
        if personnel_id:
            qs = qs.filter(personnel_id=personnel_id)
        if nom_search:
            qs = qs.filter(
                Q(occupant_nom__icontains=nom_search) |
                Q(personnel__nom__icontains=nom_search) |
                Q(personnel__prenom__icontains=nom_search) |
                Q(batiment__residence__icontains=nom_search)
            )
        if date_debut:
            qs = qs.filter(Q(date_depart__gte=date_debut)|Q(date_depart__isnull=True))
        if date_fin:
            qs = qs.filter(date_arrivee__lte=date_fin)

        today = datetime.date.today()
        results = []

        # Also include current batiment occupants not yet in history
        bats_qs = Batiment.objects.select_related("personnel").filter(statut="Occupé")
        if batiment_q and exact:
            bats_qs = bats_qs.filter(Q(residence__iexact=batiment_q) | Q(groupe_chambre__iexact=batiment_q))
        elif batiment_q:
            bats_qs = bats_qs.filter(residence__icontains=batiment_q)
        if personnel_id:
            bats_qs = bats_qs.filter(personnel_id=personnel_id)
        if nom_search:
            bats_qs = bats_qs.filter(
                Q(occupant__icontains=nom_search) |
                Q(personnel__nom__icontains=nom_search) |
                Q(personnel__prenom__icontains=nom_search) |
                Q(residence__icontains=nom_search)
            )

        # Occupant actuel déjà couvert par une ligne d'historique OUVERTE de la même personne ?
        # (avant : toute ligne d'historique de la chambre masquait l'occupant actuel)
        ouverts = set(OccupationHistory.objects.filter(date_depart__isnull=True).values_list("batiment_id", "personnel_id"))
        for b in bats_qs:
            if (b.id, b.personnel_id) not in ouverts and b.date_arrivee:
                d1 = b.date_arrivee
                days = (today - d1).days
                results.append({
                    "id": f"bat-{b.id}",
                    "residence": b.residence,
                    "bloc": b.bloc,
                    "occupant": b.occupant or (f"{b.personnel.nom} {b.personnel.prenom}" if b.personnel else "—"),
                    "societe": b.societe or (b.personnel.societe if b.personnel else ""),
                    "personnel_id": b.personnel_id,
                    "date_arrivee": str(b.date_arrivee),
                    "date_depart": str(b.date_depart) if b.date_depart else None,
                    "duree_jours": max(days, 1),
                    "en_cours": True,
                    "motif_depart": "",
                    "source": "current",
                })

        for h in qs.order_by("-date_arrivee")[:500]:
            d1 = h.date_arrivee
            d2 = h.date_depart or today
            days = (d2 - d1).days
            results.append({
                "id": h.id,
                "residence": h.batiment.residence,
                "bloc": h.batiment.bloc,
                "occupant": h.occupant_nom,
                "societe": h.societe,
                "personnel_id": h.personnel_id,
                "date_arrivee": str(h.date_arrivee),
                "date_depart": str(h.date_depart) if h.date_depart else None,
                "duree_jours": max(days, 1),
                "en_cours": h.date_depart is None,
                "motif_depart": h.motif_depart,
                "source": "history",
            })

        # Occupants dont la trace n'existe QUE dans l'historique d'audit de la chambre
        # (modification « sans historique », import, ancienne version) : on les ajoute
        # pour que « qui a dormi dans A02 » soit complet. Dédoublonné par personne.
        if batiment_q and (not personnel_id or restreint) and not date_debut and not date_fin:
            connus = {(r["personnel_id"] or ("n", (r["occupant"] or "").strip().lower())) for r in results}
            hb_qs = Batiment.history.filter(statut="Occupé")
            if exact:
                hb_qs = hb_qs.filter(Q(residence__iexact=batiment_q) | Q(groupe_chambre__iexact=batiment_q))
            else:
                hb_qs = hb_qs.filter(residence__icontains=batiment_q)
            if restreint:
                hb_qs = hb_qs.filter(personnel_id=personnel_id)
            vus = {}
            for h in hb_qs.order_by("history_date"):
                cle = h.personnel_id or ("n", (h.occupant or "").strip().lower())
                if cle == ("n", "") or cle in connus:
                    continue
                e = vus.setdefault(cle, {"h": h, "debut": h.date_arrivee or h.history_date.date(), "fin": None})
                e["fin"] = h.date_depart
                e["dernier"] = h.history_date.date()
            for cle, e in vus.items():
                h = e["h"]
                d1 = e["debut"]
                d2 = e["fin"] or e["dernier"]
                nom = h.occupant or ""
                if not nom and h.personnel_id:
                    pp = Personnel.objects.filter(pk=h.personnel_id).first()
                    nom = f"{pp.nom} {pp.prenom}" if pp else "—"
                results.append({
                    "id": f"trace-{h.id}", "residence": h.residence, "bloc": h.bloc, "occupant": nom,
                    "societe": h.societe or "", "personnel_id": h.personnel_id,
                    "date_arrivee": str(d1), "date_depart": str(e["fin"]) if e["fin"] else None,
                    "duree_jours": max((d2 - d1).days, 1), "en_cours": False,
                    "motif_depart": "Trace d'audit (sans fiche d'historique)", "source": "trace",
                })

        results.sort(key=lambda x: x["date_arrivee"], reverse=True)
        personnes = {(r["personnel_id"] or r["occupant"]) for r in results}
        return Response({"count":len(results),"results":results,
                         "resume": {"nb_personnes": len(personnes), "nuits_total": sum(r["duree_jours"] for r in results)}})



class OccupationHistoryAdminViewSet(viewsets.ModelViewSet):
    """Admin-only: correct or delete wrong history entries"""
    queryset = OccupationHistory.objects.select_related("batiment","personnel","personnel__user","personnel__user__profile").all()
    serializer_class = OccupationHistorySerializer

    def get_permissions(self):
        # « Admin-only » n'était vérifié que dans destroy() : un simple compte pouvait LIRE tout
        # l'historique d'occupation (qui a logé où, quand) et CRÉER de fausses entrées (02/12/2026).
        from rest_framework.permissions import BasePermission

        class _Admin(BasePermission):
            def has_permission(self, request, view):
                u = request.user
                return bool(u and u.is_authenticated and (u.is_staff or u.is_superuser
                            or getattr(getattr(u, "profile", None), "role", "") == "admin"))
        return [_Admin()]

    def perform_create(self, serializer):
        # Meme bug que BatimentViewSet corrige juste au-dessus : "demandeur"
        # n'existe pas sur OccupationHistory, ca cassait toute creation.
        serializer.save()


    def destroy(self, request, *args, **kwargs):
        if not (request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and request.user.profile.role=="admin")):
            return Response({"error":"Admin uniquement"}, status=403)
        pk = str(kwargs.get("pk", ""))
        if pk.startswith("bat-"):
            # Ligne « en cours » synthétique de l'historique : l'occupation actuelle
            # d'une chambre qui n'a pas (encore) d'entrée d'historique enregistrée.
            b = Batiment.objects.filter(pk=pk[4:] if pk[4:].isdigit() else 0).first()
            if not b:
                return Response({"error": "Chambre introuvable"}, status=404)
            b.statut, b.personnel, b.occupant, b.societe = "Libre", None, "", ""
            b.date_arrivee = b.date_depart = None
            b.save()
            return Response({"ok": True, "chambre_liberee": True, "message": "Occupation en cours supprimée et chambre libérée"})
        instance = self.get_object()
        batiment = instance.batiment
        # Entrée = occupation EN COURS (pas de date de départ) de la chambre
        # actuellement occupée par cette personne : supprimer cette ligne
        # (saisie erronée) doit aussi libérer la chambre, sinon le résident
        # y reste affiché alors que son historique n'existe plus.
        meme_occupant = (
            (instance.personnel_id and batiment.personnel_id == instance.personnel_id)
            or (not instance.personnel_id and (batiment.occupant or "").strip() == (instance.occupant_nom or "").strip())
        )
        libere = bool(batiment.statut == "Occupé" and instance.date_depart is None and meme_occupant)
        instance.delete()
        if libere:
            batiment.statut = "Libre"
            batiment.personnel = None
            batiment.occupant = ""
            batiment.societe = ""
            batiment.date_arrivee = None
            batiment.date_depart = None
            batiment.save()
        return Response({"ok": True, "chambre_liberee": libere,
                         "message": "Entrée supprimée et chambre libérée" if libere else "Entrée historique supprimée (chambre non modifiée)"})

    def update(self, request, *args, **kwargs):
        if not (request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and request.user.profile.role=="admin")):
            return Response({"error":"Admin uniquement"}, status=403)
        # Toujours partiel. NE PAS appeler super().partial_update() : il rappelle self.update()
        # → récursion infinie (RecursionError → 500 sur toute modification, trouvé le 03/12/2026).
        kwargs["partial"] = True
        return super().update(request, *args, **kwargs)



from rest_framework import viewsets, filters
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from django.utils import timezone
from django.contrib.auth.models import User
from .models import InductionRecord, Demande, Batiment, Personnel
from .serializers import DemandeSerializer

def _reporter_embarquement(voyage, donnees):
    if not isinstance(donnees, dict):
        return
    champs = []
    h = str(donnees.get("heure_embarquement") or "")[:5]
    if h and not voyage.heure_depart:
        try:
            voyage.heure_depart = datetime.time.fromisoformat(h)
            champs.append("heure_depart")
        except ValueError:
            pass
    lieu = str(donnees.get("lieu_embarquement") or "").strip()[:200]
    if lieu and not voyage.point_rdv:
        voyage.point_rdv = lieu
        champs.append("point_rdv")
    vol = str(donnees.get("numero_vol") or "").strip()[:40]
    if vol:
        voyage.notes_admin = ((voyage.notes_admin or "") + f"\nVol {vol}").strip()
        champs.append("notes_admin")
    if champs:
        voyage.save(update_fields=champs)


class DemandeViewSet(viewsets.ModelViewSet):
    serializer_class = DemandeSerializer
    filter_backends = [filters.SearchFilter]
    search_fields = ["demandeur__first_name","demandeur__last_name","residence_souhaitee"]

    def get_queryset(self):
        user = self.request.user
        is_admin = user.is_staff or user.is_superuser
        from accounts.perimetres import espace_de, q_demandes_guesthouse, role_de, ROLE_ADMIN_GUESTHOUSE
        if is_admin:
            qs = Demande.objects.select_related("demandeur","traite_par").all()
            if self.action == "list" and espace_de(user) == "guesthouse":
                qs = qs.filter(q_demandes_guesthouse())
        elif role_de(user) == ROLE_ADMIN_GUESTHOUSE:
            # Admin Guest House (16/12/2026, Edgar : « ne voir que les voyages des expatriés et les demandes
            # de la Guest House ») : voyages des expatriés + leurs demandes d'hébergement à la Guest House
            # (+ les siennes). Les demandes d'hébergement au CAMP restent à l'admin du camp.
            from django.db.models import Q
            qs = Demande.objects.select_related("demandeur","traite_par").filter(q_demandes_guesthouse() | Q(demandeur=user))
        else:
            qs = Demande.objects.select_related("demandeur","traite_par").filter(demandeur=user)

        statut = self.request.query_params.get("statut")
        type_d = self.request.query_params.get("type_demande")
        if statut: qs = qs.filter(statut__in=statut.split(","))
        if type_d: qs = qs.filter(type_demande=type_d)
        return qs

    def _controles(self, request, data, is_admin, champs_dates=("date_debut_souhaitee", "date_fin_souhaitee"), jours=True):
        """Règles d'une demande (création ET modification, 15/12/2026) : pas de date passée, 48 h avant un
        voyage, droit au Centre de mobilité, jours de circulation. Renvoie une Response de refus ou None."""
        u = request.user
        # Aucune demande (voyage, résidence, maintenance) ne peut être antidatée.
        from voyages.views import _refus_date_passee
        for champ, lib in (("date_debut_souhaitee", "La date souhaitée"), ("date_fin_souhaitee", "La date de fin")):
            if champ not in champs_dates:
                continue
            refus = _refus_date_passee(data.get(champ), lib)
            if refus:
                return refus
        if not is_admin and data.get("type_demande") == "voyage":
            pers = Personnel.objects.filter(user=u).first()
            if not (pers and pers.a_droit_mobilite):
                return Response({"error": "Vous n'avez pas le droit d'utiliser le Centre de mobilité : demande de voyage refusée. Contactez l'administrateur.",
                                 "code": "droit_mobilite_requis"}, status=403)
            date_debut = data.get("date_debut_souhaitee") if "date_debut_souhaitee" in champs_dates else None
            if date_debut:
                try:
                    dd = datetime.date.fromisoformat(str(date_debut))
                except ValueError:
                    dd = None
                if dd and dd < datetime.date.today() + datetime.timedelta(days=2):
                    return Response({
                        "error": "Les demandes de voyage doivent être envoyées au moins 48h avant la date de départ. Pour un départ plus proche, contactez l'administrateur directement."
                    }, status=400)
        # Passage par la Guest House (expatrié, 15/12/2026) : dates cohérentes et pas dans le passé.
        don_t = data.get("donnees") if isinstance(data.get("donnees"), dict) else {}
        if data.get("type_demande") == "voyage" and str(don_t.get("transit_guesthouse", "")).lower() in ("1", "true", "oui"):
            for champ, lib in (("gh_arrivee", "L'arrivée à la Guest House"), ("gh_depart", "Le départ de la Guest House")):
                if don_t.get(champ):
                    try:
                        datetime.date.fromisoformat(str(don_t[champ])[:10])
                    except ValueError:
                        return Response({"error": f"{lib} : date invalide."}, status=400)
                    refus = _refus_date_passee(don_t.get(champ), lib)
                    if refus:
                        return refus
            if don_t.get("gh_arrivee") and don_t.get("gh_depart") and str(don_t["gh_depart"])[:10] < str(don_t["gh_arrivee"])[:10]:
                return Response({"error": "Le départ de la Guest House ne peut pas précéder l'arrivée."}, status=400)
        if jours and data.get("type_demande") == "voyage":
            # Jours de circulation (Abidjan → Camp : mar/jeu/sam · Camp → Abidjan : lun/mer/ven)
            from voyages.views import _refus_jour
            don = data.get("donnees") or {}
            if isinstance(don, dict):
                # Sens du trajet : celui choisi (monte/descend), sinon celui de l'itinéraire — jamais « Camp → Camp » par défaut.
                from voyages.models import ItineraireModele
                it = ItineraireModele.objects.filter(pk=don.get("itineraire_modele") or None).first()
                refus = _refus_jour(request, don.get("origine") or (it.origine if it else "") or "Camp Roxgold Sango",
                                    don.get("destination") or (it.destination if it else ""),
                                    data.get("date_debut_souhaitee"), data.get("date_fin_souhaitee"))
                if refus:
                    return refus
        return None

    def create(self, request, *args, **kwargs):
        # BUG REEL CORRIGE ICI : la regle "demande de voyage envoyee au
        # moins 48h avant le depart" existe deja pour la creation DIRECTE
        # d'un Voyage (VoyageViewSet.create) mais n'a jamais existe ici -
        # or depuis que "Declarer mon voyage" a ete retire de la vue agent
        # (un seul circuit : Demandes), c'est maintenant le SEUL chemin par
        # lequel un agent demande un voyage, donc la regle doit s'y
        # appliquer aussi, sous peine d'avoir ete silencieusement supprimee
        # par la simplification plutot que deplacee.
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
        refus = self._controles(request, request.data, is_admin)
        if refus:
            return refus
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        # "demandeur" existe reellement sur Demande (contrairement aux 2
        # autres endroits corriges precedemment - Batiment/OccupationHistory),
        # cette ligne reste correcte. Le bloc email/SMS "bienvenue" retire ici
        # etait casse (variable 'p' jamais definie) et n'avait de toute facon
        # pas de sens pour une demande de residence/voyage/maintenance.
        #
        # IMPORTANT : cette methode etait definie DEUX FOIS dans cette classe -
        # Python ne garde que la DERNIERE definition, donc la premiere (avec
        # l'appel a notifier_admin()) etait devenue completement inerte suite a
        # mon edit precedent qui n'avait ajoute qu'une SECONDE definition sans
        # remarquer la premiere. Fusionne maintenant les deux correctement :
        # garde le demandeur=self.request.user ET restaure la notification
        # admin perdue, au lieu d'une seule des deux.
        # Le demandeur ne choisit PAS sa chambre (décision du 05/12/2026) :
        # c'est l'admin qui l'attribue à la validation. Champ ignoré pour un
        # non-admin, même envoyé directement à l'API.
        u = self.request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u, "profile") and getattr(u.profile, "role", "") == "admin")
        extra = {} if is_admin else {"residence_souhaitee": ""}
        demande = serializer.save(demandeur=u, **extra)
        try:
            demande.notifier_admin()
        except Exception:
            logger.warning("perform_create : échec ignoré (non bloquant)", exc_info=True)
        # Expatrié : l'Admin Guest House est prévenu (voyage / hébergement), sans doublon (15/12/2026).
        from guesthouse.notifications import notifier_demande_creee
        notifier_demande_creee(demande)

    # ── Modification par le demandeur (15/12/2026) ──
    # Avant : aucun écran de modification, mais PUT / PATCH restaient ouverts (comportement par défaut
    # de ModelViewSet) — même sur une demande déjà VALIDÉE, sans contrôle ni notification : une
    # modification passait inaperçue. Désormais : seulement tant que la demande n'est pas traitée,
    # mêmes contrôles qu'à la création, historique (django-simple-history) et notification.
    CHAMPS_MODIFIABLES = ("donnees", "message_demandeur", "date_debut_souhaitee", "date_fin_souhaitee")

    @staticmethod
    def _instantane(d):
        don = d.donnees if isinstance(d.donnees, dict) else {}
        out = {k: v for k, v in don.items() if isinstance(v, (str, int, float, bool)) or v is None}
        out.update(date_debut_souhaitee=d.date_debut_souhaitee, date_fin_souhaitee=d.date_fin_souhaitee,
                   message_demandeur=d.message_demandeur)
        return out

    def update(self, request, *args, **kwargs):
        demande = self.get_object()
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u, "profile") and getattr(u.profile, "role", "") == "admin")
        if demande.demandeur_id != u.id and not is_admin:
            return Response({"error": "Non autorisé"}, status=403)
        if request.data.get("type_demande") not in (None, "", demande.type_demande):
            return Response({"error": "Le type d'une demande ne peut pas être changé : faites une nouvelle demande."}, status=400)
        if not is_admin and demande.statut not in ("en_attente", "proposition"):
            return Response({"error": "Cette demande a déjà été traitée : elle ne peut plus être modifiée. "
                                      "Faites une nouvelle demande ou contactez l'administration."}, status=400)
        data = {k: request.data[k] for k in self.CHAMPS_MODIFIABLES if k in request.data}
        if "donnees" in data and not isinstance(data["donnees"], dict):
            return Response({"error": "« donnees » doit être un objet."}, status=400)
        fusion = {"type_demande": demande.type_demande,
                  "date_debut_souhaitee": data.get("date_debut_souhaitee", demande.date_debut_souhaitee),
                  "date_fin_souhaitee": data.get("date_fin_souhaitee", demande.date_fin_souhaitee),
                  "donnees": data.get("donnees", demande.donnees)}
        dates_changees = tuple(c for c in ("date_debut_souhaitee", "date_fin_souhaitee")
                               if c in data and str(data[c] or "") != str(getattr(demande, c) or ""))
        trajet_change = bool(dates_changees) or ("donnees" in data and any(
            (data["donnees"] or {}).get(k) != (demande.donnees or {}).get(k)
            for k in ("origine", "destination", "itineraire_modele")))
        refus = self._controles(request, {k: str(v) if v is not None and k.startswith("date") else v
                                          for k, v in fusion.items()},
                                is_admin, champs_dates=dates_changees, jours=trajet_change)
        if refus:
            return refus
        avant = self._instantane(demande)
        ser = self.get_serializer(demande, data=data, partial=True)
        ser.is_valid(raise_exception=True)
        extra = {}
        if not is_admin and demande.statut == "proposition":
            extra["statut"] = "en_attente"   # la contre-proposition ne vaut plus pour une demande changée
        demande = ser.save(**extra)
        from guesthouse.notifications import changements, notifier_demande_modifiee, texte_changements
        liste = changements(avant, self._instantane(demande))
        from guesthouse.suivi import demande_modifiee
        suite = demande_modifiee(demande, u) if liste else ""
        if liste and demande.demandeur_id == u.id:
            from accounts.destinataires import comptes_admin
            from evenements.models import SimpleNotification
            admins = [a for a in comptes_admin() if a.pk != u.pk]
            nom = u.get_full_name() or u.username
            for a in admins:
                try:
                    SimpleNotification.objects.create(
                        user=a, titre=f"✏️ Demande modifiée : {demande.get_type_demande_display()}",
                        message=f"De : {nom}\n{texte_changements(liste)}{suite}", type_notif="demande",
                        lien=f"/demandes?demande={demande.pk}")
                except Exception:
                    logger.warning("update demande : échec ignoré (non bloquant)", exc_info=True)
            notifier_demande_modifiee(demande, liste, deja_prevenus=admins, suite=suite)
        return Response(self.get_serializer(demande).data)

    def destroy(self, request, *args, **kwargs):
        """Only admin can hard-delete; agents can only cancel"""
        instance = self.get_object()
        if request.user.is_staff or request.user.is_superuser:
            return super().destroy(request, *args, **kwargs)
        return Response({"error":"Admin uniquement pour suppression"}, status=403)

    @action(detail=True, methods=["get"])
    def historique(self, request, pk=None):
        """Version d'origine, chaque changement (qui, quand, quoi), voyage et chambre liés. Mêmes droits que la demande elle-même ;
        les personnes prévenues sont réservées aux administrateurs. `ecart` : chambre réservée qui ne suit plus la demande."""
        from accounts.perimetres import ROLE_ADMIN_GUESTHOUSE, role_de
        from guesthouse.models import OccupationGH
        from guesthouse.suivi import ecart, historique_demande
        d, u = self.get_object(), request.user
        gere = u.is_staff or u.is_superuser or role_de(u) == ROLE_ADMIN_GUESTHOUSE
        o = OccupationGH.tous.filter(demande=d, statut__in=("prevue", "en_cours")).select_related("piece", "demande").order_by("-id").first()
        return Response({"lignes": historique_demande(d, gere), "ecart": ecart(o) if o and gere else None})

    # ── Admin actions ──
    @action(detail=True, methods=["post"])
    def valider(self, request, pk=None):
        """Admin valide la demande. Verrou partagé (cache Redis, commun aux workers) : un double clic
        ou deux admins en même temps passaient tous deux le contrôle « en attente » → demande traitée
        deux fois (voyages en double). Le second reçoit 409 ; la demande est relue sous verrou."""
        from django.core.cache import cache
        cle = f"valider_demande_{pk}"
        if not cache.add(cle, 1, 120):
            return Response({"error": "Cette demande est déjà en cours de validation."}, status=409)
        try:
            return self._valider(request, pk)
        finally:
            cache.delete(cle)

    def _valider(self, request, pk=None):
        if not (request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and request.user.profile.role=="admin")):
            return Response({"error":"Admin uniquement"}, status=403)
        demande = self.get_object()
        if demande.statut not in Demande.A_DECIDER:
            return Response({"error":"Demande non en attente"}, status=400)

        # Voyage : les jours de circulation s'appliquent aussi à la validation (dates modifiées depuis
        # la saisie, demandes anciennes). Un admin peut forcer après confirmation (forcer_jour).
        if demande.type_demande == "voyage" and isinstance(demande.donnees, dict):
            from voyages.views import _refus_jour
            from voyages.models import ItineraireModele
            don = demande.donnees
            it = ItineraireModele.objects.filter(pk=don.get("itineraire_modele") or None).first()
            refus = _refus_jour(request, don.get("origine") or (it.origine if it else "") or "Camp Roxgold Sango",
                                don.get("destination") or (it.destination if it else ""),
                                demande.date_debut_souhaitee, demande.date_fin_souhaitee)
            if refus:
                return refus

        demande.statut = "validee"
        demande.traite_par = request.user
        demande.commentaire_admin = request.data.get("commentaire","Demande validée")
        demande.date_traitement = timezone.now()
        
        # Execute the action
        if demande.type_demande == "reservation_residence":
            residence = request.data.get("residence_attribuee") or demande.residence_souhaitee or demande.proposition_admin.get("residence")
            if residence:
                demande.residence_attribuee = residence
                try:
                    bat = Batiment.objects.get(residence=residence)
                    # Assign if libre
                    if bat.statut == "Libre":
                        bat.statut = "Réservé"
                        bat.occupant = demande.demandeur.get_full_name()
                        bat.date_arrivee = demande.date_debut_souhaitee
                        bat.date_depart = demande.date_fin_souhaitee
                        bat.save()
                except Batiment.DoesNotExist:
                    pass
        
        elif demande.type_demande == "voyage":
            from voyages.models import Voyage, Rotation, ItineraireModele
            from voyages.views import _check_voyage_conflit, _appliquer_itineraire_a_voyage
            import uuid as _uuid
            data = demande.donnees
            if demande.demandeur:
                p = getattr(demande.demandeur,"personnel",None)
                if p:
                    import datetime
                    dd = demande.date_debut_souhaitee or datetime.date.today()
                    df = demande.date_fin_souhaitee or dd + datetime.timedelta(days=7)
                    conflict = _check_voyage_conflit(p.id, dd, df)
                    if conflict:
                        demande.commentaire_admin = (demande.commentaire_admin or "") + f" ⚠️ Voyage non créé : {p.nom} {p.prenom} a déjà un voyage actif du {conflict.date_depart} au {conflict.date_retour_prevue}."
                    else:
                        try:
                            # Regroupe les voyageurs ayant choisi le MEME
                            # itineraire (champ ajoute au formulaire de
                            # Demande) pour la MEME date de depart dans un
                            # seul convoi (Rotation) - demande explicite
                            # d'Edgar, au lieu d'un rotation_id isole genere
                            # au hasard pour chaque demande. Reutilise
                            # Rotation, deja le mecanisme standard de convoi
                            # (cf. creer_rotation/rejoindre_rotation), plutot
                            # que d'inventer un autre systeme de groupage.
                            itineraire_obj = ItineraireModele.objects.filter(
                                pk=data.get("itineraire_modele") or None
                            ).first()
                            rotation_obj = None
                            # Résident qui part avec SON véhicule : voyage
                            # individuel, jamais regroupé dans un convoi.
                            perso = str(data.get("vehicule_personnel", "")).lower() in ("1", "true", "oui")
                            if itineraire_obj and not perso:
                                rotation_obj = Rotation.objects.filter(
                                    itineraire_modele=itineraire_obj, date_depart=dd, statut="planifie",
                                ).first()
                                if rotation_obj and Voyage.objects.filter(rotation_id=rotation_obj.rotation_id).exclude(statut="annule").count() >= rotation_obj.nb_places_total:
                                    rotation_obj = None  # convoi complet : on en ouvre un nouveau plutôt que de bloquer la validation
                                if not rotation_obj:
                                    rotation_obj = Rotation.objects.create(
                                        rotation_id=str(_uuid.uuid4())[:8].upper(),
                                        destination=itineraire_obj.destination, origine=itineraire_obj.origine,
                                        date_depart=dd, date_retour_prevue=df,
                                        itineraire_modele=itineraire_obj, enregistre_par=request.user,
                                    )
                            # Meme traitement qu'un voyage individuel cree
                            # depuis Centre de Mobilite (rotation_id genere,
                            # statut_validation en_attente meme si valide ici -
                            # coherence avec la regle 'voyage individuel
                            # necessite toujours une vraie validation') plutot
                            # que Voyage.objects.create() brut qui contournait
                            # tout le workflow (pas de rotation_id, pas de
                            # verification de chevauchement).
                            # Trajets en ALLER SIMPLE (voyages/trajets.py) :
                            #  - Camp -> X : date de fin = « je reviens le »,
                            #    trajet retour X -> Camp créé automatiquement ;
                            #  - X -> Camp : date de fin = « je repars du camp
                            #    le » (date de départ de l'hébergement à
                            #    l'arrivée), et la chambre n'est PAS libérée.
                            from voyages.trajets import est_camp, creer_trajet_retour
                            destination_v = data.get("destination","") or (itineraire_obj.destination if itineraire_obj else "")
                            vers_camp = est_camp(destination_v)
                            voyage_cree = Voyage.objects.create(
                                personnel=p,
                                trajet_aller_seul=not vers_camp,
                                destination=destination_v,
                                origine=data.get("origine","") or (itineraire_obj.origine if itineraire_obj else "Camp Roxgold Sango"),
                                motif=data.get("motif",""),
                                date_depart=dd,
                                date_retour_prevue=df,
                                # Sans convoi : PAS de rotation_id aléatoire. Avant, chaque
                                # demande sans itinéraire devenait un « convoi » fantôme d'une
                                # seule place (nb_places_total=1) auquel personne ne pouvait
                                # être ajouté - le voyage reste désormais un départ individuel,
                                # à rattacher à une rotation depuis « À organiser ».
                                rotation_id=rotation_obj.rotation_id if rotation_obj else None,
                                nb_places_total=rotation_obj.nb_places_total if rotation_obj else 1,
                                type_voyage="rotation" if rotation_obj else "individuel",
                                vehicule_personnel=perso,
                                vehicule="Véhicule personnel" if perso else "",
                                vehicule_matricule=(data.get("immatriculation") or "").strip()[:30] if perso else "",
                                statut_validation="valide",
                                valide_par=request.user,
                                date_validation=timezone.now(),
                                enregistre_par=request.user,
                                demande_origine=demande,
                            )
                            if itineraire_obj:
                                _appliquer_itineraire_a_voyage(voyage_cree, itineraire_obj)
                            # Expatrié : heure / lieu d'embarquement et n° de vol saisis dans la demande
                            # (15/12/2026) reportés sur le voyage, sans écraser ceux de l'itinéraire.
                            _reporter_embarquement(voyage_cree, data)
                            # BUG REEL CORRIGE ICI : ce chemin (validation
                            # d'une Demande "voyage" depuis la page
                            # Demandes) creait le Voyage mais ne liberait
                            # JAMAIS la chambre ni ne cloturait le mandat
                            # de resident principal - a la difference du
                            # Voyage cree depuis confirmer_depart (relance
                            # Dashboard), qui appelle deja partir(). Les
                            # deux chemins doivent produire le meme etat
                            # coherent : c'est exactement ce qui laissait
                            # Edgar affiche "toujours dans sa chambre"
                            # malgre sa demande validee et son voyage cree.
                            if not vers_camp:
                                # Départ FUTUR depuis le camp : le voyage reste « planifie » et la
                                # personne garde sa chambre jusqu'au jour J. C'est la tâche
                                # automatique (voyages/automatisation.py, chaque minute via asgi.py)
                                # qui la fait partir et libère la chambre à la date du voyage.
                                # Avant, partir() était appelé dès la validation : « Trajet en
                                # cours · En route » et chambre « Libre » (réattribuable) plusieurs
                                # jours avant le départ réel.
                                if dd <= datetime.date.today():
                                    voyage_cree.partir(dd)
                                    _cloturer_sejour_personnel(p, dd)
                                if demande.date_fin_souhaitee:
                                    creer_trajet_retour(voyage_cree, itineraire_obj, request.user)
                        except Exception as ve:
                            # Ne plus avaler l'erreur : la demande reste validée mais l'admin voit pourquoi le voyage manque.
                            import logging
                            logging.getLogger(__name__).exception("Création du voyage depuis la demande %s", demande.pk)
                            demande.commentaire_admin = (demande.commentaire_admin or "") + f" ⚠️ Voyage non créé automatiquement ({ve})."
        
        demande.save()
        try:
            demande.notifier_demandeur(f"✅ Votre demande a été validée.\n{demande.commentaire_admin}")
        except Exception:
            logger.warning("_valider : échec ignoré (non bloquant)", exc_info=True)
        return Response(DemandeSerializer(demande).data)

    @action(detail=True, methods=["post"])
    def rejeter(self, request, pk=None):
        """Admin rejette la demande"""
        if not (request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and request.user.profile.role=="admin")):
            return Response({"error":"Admin uniquement"}, status=403)
        demande = self.get_object()
        commentaire = request.data.get("commentaire","").strip()
        if not commentaire:
            return Response({"error":"Vous devez justifier le refus."}, status=400)
        demande.statut = "rejetee"
        demande.traite_par = request.user
        demande.commentaire_admin = commentaire
        demande.date_traitement = timezone.now()
        demande.save()
        try:
            demande.notifier_demandeur(f"❌ Votre demande a été rejetée.\nMotif: {demande.commentaire_admin}")
        except Exception:
            logger.warning("rejeter : échec ignoré (non bloquant)", exc_info=True)
        return Response(DemandeSerializer(demande).data)

    @action(detail=True, methods=["post"])
    def proposer(self, request, pk=None):
        """Admin fait une contre-proposition"""
        if not (request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and request.user.profile.role=="admin")):
            return Response({"error":"Admin uniquement"}, status=403)
        demande = self.get_object()
        demande.statut = "proposition"
        demande.traite_par = request.user
        demande.commentaire_admin = request.data.get("commentaire","Voir la proposition ci-dessous")
        demande.proposition_admin = request.data.get("proposition",{})
        demande.date_traitement = timezone.now()
        demande.save()
        
        prop_str = "\n".join([f"• {k}: {v}" for k,v in demande.proposition_admin.items()])
        try:
            demande.notifier_demandeur(f"💬 Proposition de l'admin:\n{prop_str}\n\n{demande.commentaire_admin}")
        except Exception:
            logger.warning("proposer : échec ignoré (non bloquant)", exc_info=True)
        return Response(DemandeSerializer(demande).data)

    # ── Demandeur actions ──
    def _annoncer_reponse(self, demande, oui):
        """La personne a répondu à la proposition : l'admin est prévenu (avant : personne ne l'était)."""
        try:
            from accounts.destinataires import comptes_admin
            from evenements.models import SimpleNotification
            from guesthouse.notifications import notifier_reponse_proposition
            admins = [a for a in comptes_admin() if a.pk != demande.demandeur_id]
            nom = demande.demandeur.get_full_name() or demande.demandeur.username
            for a in admins:
                SimpleNotification.objects.create(
                    user=a, titre=f"{'✅ Proposition acceptée' if oui else '❌ Proposition refusée'} : {demande.get_type_demande_display()}",
                    message=f"De : {nom}" + ("\nLa demande reste à valider." if oui else ""), type_notif="demande", lien=f"/demandes?demande={demande.pk}")
            notifier_reponse_proposition(demande, oui, deja_prevenus=admins)
        except Exception:
            logger.warning("_annoncer_reponse : échec ignoré (non bloquant)", exc_info=True)

    @action(detail=True, methods=["post"])
    def accepter_proposition(self, request, pk=None):
        """Demandeur accepte la proposition de l'admin"""
        demande = self.get_object()
        if demande.demandeur != request.user:
            return Response({"error":"Non autorisé"}, status=403)
        if demande.statut != "proposition":
            return Response({"error":"Pas de proposition en attente"}, status=400)
        # Validate with proposition
        demande.statut = "acceptee"
        demande.date_reponse = timezone.now()
        demande.save()
        self._annoncer_reponse(demande, True)
        return Response(DemandeSerializer(demande).data)

    @action(detail=True, methods=["post"])
    def refuser_proposition(self, request, pk=None):
        """Demandeur refuse la proposition"""
        demande = self.get_object()
        if demande.demandeur != request.user:
            return Response({"error":"Non autorisé"}, status=403)
        if demande.statut != "proposition":
            return Response({"error":"Pas de proposition"}, status=400)
        demande.statut = "rejetee"
        demande.date_reponse = timezone.now()
        demande.save()
        self._annoncer_reponse(demande, False)
        return Response(DemandeSerializer(demande).data)

    @action(detail=True, methods=["post"])
    def annuler(self, request, pk=None):
        """Demandeur annule sa propre demande"""
        demande = self.get_object()
        if demande.demandeur != request.user and not request.user.is_staff:
            return Response({"error":"Non autorisé"}, status=403)
        if demande.statut in ("validee","rejetee"):
            return Response({"error":"Demande déjà traitée"}, status=400)
        demande.statut = "annulee"
        demande.date_reponse = timezone.now()
        demande.save()
        # 15/12/2026 : l'annulation n'était annoncée à personne (logement / transport préparés pour rien).
        try:
            from guesthouse.models import OccupationGH
            for o in OccupationGH.tous.filter(demande=demande, statut="prevue"):      # un par un : le chauffeur d'un transfert est prévenu
                o.statut = "annulee"
                o.save(update_fields=["statut"])
            from guesthouse.models import HebergementExterneGH
            HebergementExterneGH.objects.filter(demande=demande).update(annule=True)
            from accounts.destinataires import comptes_admin
            from evenements.models import SimpleNotification
            admins = [a for a in comptes_admin() if a.pk != request.user.pk]
            if demande.demandeur_id == request.user.id:
                nom = request.user.get_full_name() or request.user.username
                for a in admins:
                    SimpleNotification.objects.create(
                        user=a, titre=f"❌ Demande annulée : {demande.get_type_demande_display()}",
                        message=f"De : {nom}", type_notif="demande",
                        lien=f"/demandes?demande={demande.pk}")
            from guesthouse.notifications import notifier_demande_annulee
            notifier_demande_annulee(demande, deja_prevenus=admins)
        except Exception:
            logger.warning("annuler : échec ignoré (non bloquant)", exc_info=True)
        return Response(DemandeSerializer(demande).data)

    @action(detail=False, methods=["get"])
    def stats(self, request):
        """Stats pour l'admin"""
        if not (request.user.is_staff or request.user.is_superuser or (hasattr(request.user,"profile") and request.user.profile.role=="admin")):
            return Response({"error":"Admin uniquement"}, status=403)
        from django.db.models import Count
        qs = Demande.objects.all()
        return Response({
            "total": qs.count(),
            "en_attente": qs.filter(statut__in=Demande.A_VALIDER).count(),
            "validees": qs.filter(statut="validee").count(),
            "rejetees": qs.filter(statut="rejetee").count(),
            "propositions": qs.filter(statut="proposition").count(),
            "par_type": dict(qs.values_list("type_demande").annotate(n=Count("id")).values_list("type_demande","n")),
        })
    @action(detail=False, methods=['post'])
    def desactiver_expires(self, request):
        """Désactiver automatiquement le personnel temporaire expiré"""
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
        if not is_admin:
            return Response({"error":"Admin requis"}, status=403)
        # Utilisait des champs inexistants (est_temporaire, date_expiration) : erreur 500 à chaque appel.
        from .acces_temporaires import desactiver_acces_expires
        count = desactiver_acces_expires()
        return Response({'desactives': count, 'message': f'{count} compte(s) temporaire(s) désactivé(s)'})



@api_view(['POST'])
@permission_classes([IsAuthenticated])
def declarer_soustraitants_masse(request):
    """« 🎫 Badges QR en masse » (07/12/2026, avant : sous-traitants seulement) : N accès temporaires avec
    leur QR, rangés comme une fiche créée à la main, selon l'arborescence de Paramétrage →
    Départements & sous-traitants :
      - roxgold       : société ROXGOLD + département Roxgold (obligatoire) ;
      - sous_traitant : entreprise (département déduit de l'entreprise, via l'entreprise mère au besoin) ;
      - visiteur      : organisation du visiteur + département Roxgold qui l'accueille (obligatoire).
    duree_h = 0 → sans date d'expiration (sinon désactivés à l'échéance, acces_temporaires)."""
    u = request.user
    if not PersonnelViewSet._gere_fiches(u):   # admins + Admin Guest House (16/12/2026)
        return Response({"error":"Admin requis pour créer des comptes en masse"}, status=403)
    type_p = request.data.get('type_personnel') or 'sous_traitant'
    if type_p not in ('roxgold', 'sous_traitant', 'visiteur'):
        return Response({'error': 'Type invalide'}, status=400)
    societe = 'ROXGOLD' if type_p == 'roxgold' else str(request.data.get('societe') or '').strip()
    departement = str(request.data.get('departement') or '').strip()
    try:
        nombre  = int(request.data.get('nombre', 0))
        duree_h = int(request.data.get('duree_h', 72))
    except (TypeError, ValueError):
        return Response({'error': 'Nombre ou durée invalide'}, status=400)
    if not societe:
        return Response({'error': "Entreprise requise" if type_p == 'sous_traitant' else "Organisation du visiteur requise"}, status=400)
    if type_p == 'sous_traitant':
        from .models import Entreprise
        ent = Entreprise.objects.filter(nom__iexact=societe).first()
        if ent:
            societe = ent.nom
            dep = ent.departement_effectif
            departement = dep.nom if dep else departement
    elif not departement:
        return Response({'error': "Département Roxgold requis" if type_p == 'roxgold' else "Département qui accueille le visiteur requis"}, status=400)
    if not (1 <= nombre <= 100): return Response({'error':'Nombre invalide (1-100)'}, status=400)
    if not (0 <= duree_h <= 24 * 366): return Response({'error':'Durée invalide'}, status=400)

    import random, string, datetime
    from django.utils import timezone
    from django.contrib.auth.models import User

    code = {'roxgold': 'RX', 'sous_traitant': 'ST', 'visiteur': 'VIS'}[type_p]
    base = (departement if type_p == 'roxgold' else societe)
    prefix  = ''.join(c for c in base.upper() if c.isalpha())[:3] or code
    expire  = timezone.now() + datetime.timedelta(hours=duree_h) if duree_h else None
    created = []

    for i in range(1, nombre+1):
        login = f"{prefix}{i:02d}"
        cnt   = 1
        while User.objects.filter(username=login).exists():
            login = f"{prefix}{i:02d}_{cnt}"; cnt += 1
        pwd  = ''.join(random.choices(string.ascii_letters+string.digits, k=8))
        user = User.objects.create_user(username=login, password=pwd,
            first_name=societe, last_name=f'{code}-{i:02d}', is_active=True)
        try:
            from accounts.models import Profile
            Profile.objects.get_or_create(user=user, defaults={'role':'agent'})
        except Exception:
            logger.warning("declarer_soustraitants_masse : échec ignoré (non bloquant)", exc_info=True)
        p = Personnel.objects.create(
            nom=societe, prenom=f'{code}-{i:02d}', societe=societe, departement=departement,
            numero='', type_personnel=type_p, user=user, actif=True, acces_expire_le=expire,
            cree_en_masse=True)
        try: p.generer_qr()
        except Exception: pass
        created.append({'id':p.id,'login':login,'pwd':pwd,'nom':p.nom,'prenom':p.prenom,'societe':societe,
            'departement':departement,'type_personnel':type_p,'qr_code_data':p.qr_code_data or '',
            'expire':expire.strftime('%d/%m/%Y %H:%M') if expire else ''})

    libelle = {'roxgold': 'agents Roxgold', 'sous_traitant': 'sous-traitants', 'visiteur': 'visiteurs'}[type_p]
    return Response({'ok':True,'created':len(created),'societe':societe,'departement':departement,'type_personnel':type_p,
        'expire':expire.strftime('%d/%m/%Y %H:%M') if expire else 'sans limite','duree_h':duree_h,
        'agents':created,'message':f"{len(created)} {libelle} {societe}{' · ' + departement if departement else ''} créés — "
                                   f"{'accès ' + str(duree_h) + ' h' if duree_h else 'accès sans limite de durée'}"})


# ── Induction QHSE ───────────────────────────────────────
from rest_framework import serializers as drf_ser
class InductionRecordSerializer(drf_ser.ModelSerializer):
    personnel_nom = drf_ser.SerializerMethodField()
    progression   = drf_ser.SerializerMethodField()

    def get_personnel_nom(self, obj):
        return f"{obj.personnel.nom} {obj.personnel.prenom}"

    def get_progression(self, obj):
        return obj.progression_pct()

    class Meta:
        model  = InductionRecord
        fields = '__all__'




class InductionRecordViewSet(viewsets.ModelViewSet):
    queryset           = InductionRecord.objects.select_related('personnel').all()
    serializer_class   = InductionRecordSerializer
    permission_classes = [IsAuthenticated]

    def destroy(self, request, *args, **kwargs):
        """Suppression via SQL direct pour éviter les erreurs de migration."""
        u = request.user
        is_admin = u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")
        if not is_admin:
            return Response({"error":"Admin requis"}, status=403)
        from django.db import connection
        pk = kwargs.get('pk')
        try:
            with connection.cursor() as c:
                c.execute("SELECT EXISTS(SELECT FROM information_schema.tables WHERE table_name='residences_inductionrecord')")
                if c.fetchone()[0]:
                    c.execute("DELETE FROM residences_inductionrecord WHERE id=%s", [pk])
            return Response(status=204)
        except Exception as e:
            # Fallback: suppression ORM
            try:
                return super().destroy(request, *args, **kwargs)
            except Exception:
                return Response({'detail': str(e)}, status=200)  # 200 pour éviter crash frontend

    def get_permissions(self):
        """Toutes les actions nécessitent une authentification — un dossier d'induction
        contient des données personnelles (nom, société, scores) qui ne doivent pas être
        lisibles ni modifiables sans session valide."""
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        pid = self.request.query_params.get('personnel')
        if pid: qs = qs.filter(personnel_id=pid)
        # Contient form_data/docs_data/medical_data - un non-admin ne voit
        # QUE son propre dossier, jamais celui d'un autre.
        u = self.request.user
        role = getattr(getattr(u, "profile", None), "role", None)
        is_admin = u.is_staff or u.is_superuser or role == "admin"
        if not is_admin and role not in ("hse", "medical"):
            qs = qs.filter(personnel__user=u)
        return qs

    def _is_admin(self, u):
        return u.is_staff or u.is_superuser or (hasattr(u,"profile") and getattr(u.profile,"role","")=="admin")

    def _is_admin_ou_hse(self, u):
        """Décision finale sur un dossier : administrateur ou service HSE (les mêmes droits que dans l'écran Induction)."""
        return self._is_admin(u) or getattr(getattr(u, "profile", None), "role", "") == "hse"

    # 03/12/2026 : création / modification DIRECTES d'un dossier réservées à l'admin et au HSE. Avant,
    # tout agent pouvait créer un dossier « valide » au nom de n'importe qui, ou passer le sien en
    # « valide » (PATCH statut). Le parcours normal passe par update_etape / brouillon, qui contrôlent
    # chaque étape ; l'écran n'utilise jamais ces routes génériques.
    def create(self, request, *args, **kwargs):
        if not self._is_admin_ou_hse(request.user):
            return Response({"error": "Réservé à l'admin / HSE : utilisez le parcours d'induction."}, status=403)
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        if not self._is_admin_ou_hse(request.user):
            return Response({"error": "Réservé à l'admin / HSE : utilisez le parcours d'induction."}, status=403)
        return super().update(request, *args, **kwargs)

    @action(detail=True, methods=['post'])
    def valider(self, request, pk=None):
        """Admin / HSE valide une induction terminee (toutes les etapes + quiz reussi)."""
        if not self._is_admin_ou_hse(request.user):
            return Response({"error":"Admin ou HSE requis"}, status=403)
        rec = self.get_object()
        rec.statut = 'valide'
        rec.save(update_fields=['statut'])
        return Response(InductionRecordSerializer(rec).data)

    @action(detail=True, methods=['post'])
    def refuser(self, request, pk=None):
        """Admin / HSE refuse une induction (ex: quiz insuffisant, docs invalides) - motif obligatoire."""
        if not self._is_admin_ou_hse(request.user):
            return Response({"error":"Admin ou HSE requis"}, status=403)
        motif = request.data.get('motif','').strip()
        if not motif:
            return Response({"error":"Le motif de refus est obligatoire."}, status=400)
        rec = self.get_object()
        rec.statut = 'refuse'
        rec.motif_refus = motif
        rec.save(update_fields=['statut','motif_refus'])
        return Response(InductionRecordSerializer(rec).data)

    @action(detail=False, methods=['get'])
    def intervenants(self, request):
        """Noms proposés dans les listes « Agent d'accueil / QHSE / Médical » de l'induction.
        Ouvert à tout utilisateur connecté (un agent ne reçoit que sa propre fiche Personnel, sa liste restait donc vide) ;
        NOMS UNIQUEMENT, aucune autre donnée. Même règle que le frontend : profils attendus, sinon le personnel Roxgold."""
        from residences.models import Personnel
        tous = list(Personnel.objects.exclude(nom="").only("nom", "prenom", "profil", "type_personnel").order_by("nom", "prenom"))
        roxgold = [p for p in tous if (p.type_personnel or "").lower() == "roxgold"]
        repli = roxgold or tous

        def noms(profils):
            trouves = [p for p in tous if p.profil in profils] or repli
            return [f"{p.nom} {p.prenom or ''}".strip() for p in trouves][:200]

        return Response({
            "accueil": noms(("accueil", "admin", "agent", "securite")),
            "qhse": noms(("hse", "admin", "technicien", "manager")),
            "medical": noms(("medical", "admin")),
        })

    @action(detail=False, methods=['post'])
    def brouillon(self, request):
        """Enregistre un BROUILLON (formulaire d'accueil ou fiche médicale) sur le serveur, sans valider
        l'étape ni toucher à etapes_data : la saisie faite sur un téléphone remonte ainsi à l'admin/HSE
        et se retrouve sur n'importe quel autre appareil. Corps : {personnel_id, kind: 'form'|'medical', data:{...}}"""
        from residences.models import Personnel, InductionRecord
        kind = request.data.get('kind')
        data = request.data.get('data')
        if kind not in ('form', 'medical') or not isinstance(data, dict):
            return Response({'error': "kind ('form' ou 'medical') et data requis"}, status=400)
        personnel = Personnel.objects.filter(pk=request.data.get('personnel_id')).first()
        if not personnel:
            return Response({'error': 'Personnel introuvable'}, status=404)
        u = request.user
        role = getattr(getattr(u, "profile", None), "role", "")
        gestion = u.is_staff or u.is_superuser or role in ("admin", "hse")
        if not gestion:
            if role == "medical":
                if kind != "medical":
                    return Response({'error': "Le service médical ne saisit que la fiche médicale."}, status=403)
            else:
                if kind != "form" or getattr(u, "personnel", None) is None or u.personnel.id != personnel.id:
                    return Response({'error': "Vous ne pouvez enregistrer que votre propre brouillon."}, status=403)
        rec, _ = InductionRecord.objects.get_or_create(personnel=personnel)
        if kind == 'form':
            rec.form_data = {**(rec.form_data or {}), **data}
            rec.save(update_fields=['form_data'])
        else:
            rec.medical_data = {**(rec.medical_data or {}), **data}
            rec.save(update_fields=['medical_data'])
        return Response({'ok': True})

    @action(detail=False, methods=['post'])
    def update_etape(self, request):
        """Mettre a jour une etape pour un personnel."""
        personnel_id  = request.data.get('personnel_id')
        etape_key     = request.data.get('etape')
        done          = request.data.get('done', True)
        extra_data    = request.data.get('data', {})
        field_to_save = request.data.get('field')  # form_data|docs_data|medical_data|quiz_score

        if not personnel_id:
            return Response({'error': 'personnel_id requis'}, status=400)
        if not etape_key:
            return Response({'error': 'etape requise'}, status=400)

        u = request.user
        role = getattr(getattr(u, "profile", None), "role", "")
        is_admin = u.is_staff or u.is_superuser or role == "admin"
        if not is_admin and role != "hse":
            if role == "medical":
                # Service médical : l'étape médicale de n'importe qui, rien d'autre
                if etape_key != "medical":
                    return Response({'error': "Le service médical ne valide que l'étape médicale."}, status=403)
            else:
                # Un employe ne peut mettre a jour QUE sa propre progression
                # d'induction - sans ca, n'importe qui pouvait falsifier
                # l'induction (etapes/quiz) de n'importe quel autre employe en
                # passant simplement un personnel_id different.
                own_personnel = getattr(u, "personnel", None)
                if not own_personnel or str(own_personnel.id) != str(personnel_id):
                    return Response({'error': "Vous ne pouvez mettre à jour que votre propre induction."}, status=403)
                # ... et uniquement les étapes qu'il remplit lui-même : la visite
                # médicale et le badge sont validés par le service concerné
                # (avant : un agent pouvait s'auto-valider médical + badge).
                if etape_key not in ("accueil", "documents", "formation", "quiz"):
                    return Response({'error': "Cette étape est validée par le service HSE / médical."}, status=403)

        try:
            from residences.models import Personnel, InductionRecord
            from django.utils import timezone
            import datetime
            
            personnel = Personnel.objects.get(id=personnel_id)
            record, created = InductionRecord.objects.get_or_create(personnel=personnel)
            
            # Mettre a jour les etapes (gerer None)
            etapes = dict(record.etapes_data or {})
            etapes[etape_key] = {
                'done': done, 
                'date': timezone.now().isoformat(),
                **(extra_data if isinstance(extra_data, dict) else {})
            }
            record.etapes_data = etapes
            
            # Sauvegarder donnees specifiques
            if field_to_save == 'form_data' and isinstance(extra_data, dict):
                record.form_data = {**(record.form_data or {}), **extra_data}
            elif field_to_save == 'docs_data' and isinstance(extra_data, dict):
                record.docs_data = {**(record.docs_data or {}), **extra_data}
            elif field_to_save == 'medical_data' and isinstance(extra_data, dict):
                record.medical_data = {**(record.medical_data or {}), **extra_data}
            elif field_to_save == 'quiz_score':
                score = extra_data.get('score') if isinstance(extra_data, dict) else None
                if score is not None:
                    record.quiz_score = score
                record.quiz_tentatives = (record.quiz_tentatives or 0) + 1
                
            # Verifier si induction complete
            ETAPES_REQUISES = ['accueil','documents','formation','quiz','medical','badge']
            if all(etapes.get(e, {}).get('done') for e in ETAPES_REQUISES):
                record.statut = 'valide'
                record.date_fin = timezone.now()
                record.badge_emis = True
                record.badge_date = timezone.now()
                record.badge_expire = (timezone.now() + datetime.timedelta(days=365)).date()
                
            record.save()
            
            return Response({
                'ok': True,
                'statut': record.statut,
                'progression': record.progression_pct(),
                'etapes': record.etapes_data,
                'created': created,
            })
        except Personnel.DoesNotExist:
            return Response({'error': f'Personnel {personnel_id} introuvable'}, status=404)
        except Exception as e:
            import logging
            logging.getLogger(__name__).exception("update_etape induction")
            return Response({'error': str(e)}, status=500)  # traceback dans les journaux, jamais au client


# ═══════════════════════════════════════════════════════════════════
#  CONTENU ÉDITABLE — Induction Camp
#  CRUD complet réservé aux admins en écriture ; lecture ouverte à tout
#  utilisateur authentifié (le personnel doit pouvoir consulter le
#  contenu de son propre parcours d'induction).
# ═══════════════════════════════════════════════════════════════════

def _ensure_induction_tables():
    """Crée les 4 tables de contenu Induction Camp si elles n'existent pas encore.
    Auto-réparation sans nécessiter le secret SETUP_DB_SECRET — ces CREATE TABLE
    sont strictement additifs et sûrs à exécuter de façon répétée (IF NOT EXISTS).
    Évite que l'admin voie un onglet vide silencieusement si /api/setup-db/ n'a
    jamais été appelé après le déploiement de ces modèles."""
    from django.db import connection
    try:
        with connection.cursor() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS residences_inductioncampconfig (
                id BIGSERIAL PRIMARY KEY,
                nom VARCHAR(200) NOT NULL DEFAULT 'Camp Résidentiel',
                site VARCHAR(200) NOT NULL DEFAULT '',
                capacite INTEGER NOT NULL DEFAULT 0,
                superficie VARCHAR(50) NOT NULL DEFAULT '',
                altitude VARCHAR(50) NOT NULL DEFAULT '',
                duree_parcours_min INTEGER NOT NULL DEFAULT 15,
                date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
            )""")
            c.execute("""CREATE TABLE IF NOT EXISTS residences_inductioninfra (
                id BIGSERIAL PRIMARY KEY,
                titre VARCHAR(100) NOT NULL DEFAULT '',
                emoji VARCHAR(10) NOT NULL DEFAULT '🏠',
                couleur VARCHAR(20) NOT NULL DEFAULT '#3b82f6',
                description TEXT NOT NULL DEFAULT '',
                details JSONB NOT NULL DEFAULT '[]',
                photo_base64 TEXT NOT NULL DEFAULT '',
                photo_mime VARCHAR(50) NOT NULL DEFAULT 'image/jpeg',
                ordre INTEGER NOT NULL DEFAULT 0,
                actif BOOLEAN NOT NULL DEFAULT TRUE,
                date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
            )""")
            c.execute("""CREATE TABLE IF NOT EXISTS residences_inductionregle (
                id BIGSERIAL PRIMARY KEY,
                titre VARCHAR(150) NOT NULL DEFAULT '',
                emoji VARCHAR(10) NOT NULL DEFAULT '📋',
                niveau VARCHAR(20) NOT NULL DEFAULT 'standard',
                texte TEXT NOT NULL DEFAULT '',
                ordre INTEGER NOT NULL DEFAULT 0,
                actif BOOLEAN NOT NULL DEFAULT TRUE,
                date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
            )""")
            c.execute("""CREATE TABLE IF NOT EXISTS residences_inductionquizquestion (
                id BIGSERIAL PRIMARY KEY,
                question TEXT NOT NULL DEFAULT '',
                options JSONB NOT NULL DEFAULT '[]',
                bonne_reponse SMALLINT NOT NULL DEFAULT 0,
                explication TEXT NOT NULL DEFAULT '',
                ordre INTEGER NOT NULL DEFAULT 0,
                actif BOOLEAN NOT NULL DEFAULT TRUE,
                date_maj TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
            )""")
        return True
    except Exception:
        return False


def _is_admin_user(user):
    if user.is_staff or user.is_superuser:
        return True
    try:
        return user.profile.role == 'admin'
    except Exception:
        return False


class InductionAdminWriteMixin:
    """Lecture pour tout utilisateur authentifié, écriture réservée aux admins."""
    def get_permissions(self):
        return [IsAuthenticated()]

    def list(self, request, *args, **kwargs):
        """Auto-répare la table si elle n'existe pas encore (cas d'un déploiement
        où /api/setup-db/ n'a pas été appelé manuellement) plutôt que de renvoyer
        une 500 qui laisse l'onglet admin vide sans explication.
        Important : ne catche QUE l'erreur 'table manquante' — toute autre erreur
        remonte normalement, pour ne jamais masquer un vrai bug derrière un faux
        'aucune donnée' silencieux."""
        try:
            return super().list(request, *args, **kwargs)
        except Exception as e:
            msg = str(e).lower()
            table_missing = 'does not exist' in msg or 'no such table' in msg
            if not table_missing:
                raise  # erreur réelle (pas liée à une table absente) : ne pas la masquer
            if _ensure_induction_tables():
                return super().list(request, *args, **kwargs)
            raise

    def _check_admin(self, request):
        if not _is_admin_user(request.user):
            return Response({"error": "Admin uniquement"}, status=403)
        return None

    def create(self, request, *args, **kwargs):
        err = self._check_admin(request)
        if err: return err
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        err = self._check_admin(request)
        if err: return err
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        err = self._check_admin(request)
        if err: return err
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        err = self._check_admin(request)
        if err: return err
        return super().destroy(request, *args, **kwargs)


class InductionCampConfigViewSet(InductionAdminWriteMixin, viewsets.ModelViewSet):
    queryset = InductionCampConfig.objects.all()
    serializer_class = InductionCampConfigSerializer

    @action(detail=False, methods=["post"])
    def importer_donnees_originales(self, request):
        """Importe une seule fois le contenu qui était codé en dur dans
        InductionCamp.jsx avant la refonte admin (8 infrastructures, 8 règles,
        5 questions de quiz, config du camp). Idempotent : si des infrastructures
        existent déjà, ne réimporte rien pour éviter les doublons — un admin qui
        a déjà commencé à personnaliser le contenu ne perd jamais son travail.
        Réservé aux admins (même garde que les autres écritures)."""
        if not _is_admin_user(request.user):
            return Response({"error": "Admin uniquement"}, status=403)

        _ensure_induction_tables()

        if InductionInfra.objects.exists() or InductionRegle.objects.exists() or InductionQuizQuestion.objects.exists():
            return Response({
                "status": "skipped",
                "message": "Du contenu existe déjà — import ignoré pour ne pas créer de doublons. "
                           "Supprimez tout le contenu existant si vous voulez réimporter depuis zéro.",
            })

        if not InductionCampConfig.objects.exists():
            InductionCampConfig.objects.create(
                nom="Camp Résidentiel Roxgold Sango",
                site="Mine d'Or de Sango · Côte d'Ivoire",
                capacite=247, superficie="12 ha", altitude="347m",
                duree_parcours_min=15,
            )

        infras_data = [
            ("Résidences", "🏠", "#3b82f6",
             "5 blocs résidentiels A–E + bloc VIP. Chambres individuelles climatisées, salle de bain privée, Wi-Fi haut débit.",
             ["Clim réglable 20–26°C", "Wi-Fi 50 Mbps", "Linge de lit fourni", "Ménage quotidien"]),
            ("Restauration", "🍽️", "#f59e0b",
             "Cafétéria principale ouverte 6h–21h. 3 repas par jour inclus. Régimes spéciaux disponibles.",
             ["Buffet petit-déjeuner 6h–9h", "Déjeuner 11h30–13h30", "Dîner 18h–21h", "Snacks disponibles 24h"]),
            ("Infirmerie", "🏥", "#ef4444",
             "Infirmière présente 24h/24. Médecin en visite 3×/semaine. Évacuation médicale disponible.",
             ["Urgences 24h/7j", "Médicaments de base fournis", "Évacuation hélico si nécessaire", "Formulaires médicaux en ligne"]),
            ("Sport & Loisirs", "⚽", "#10b981",
             "Terrain de foot, salle de muscu, basket, ping-pong. Horaires : 6h–8h et 17h–20h.",
             ["Terrain foot éclairé", "Salle musculation équipée", "Court basketball", "Salle TV & bibliothèque"]),
            ("Laverie", "👕", "#8b5cf6",
             "Machines disponibles 24h/24. Service blanchisserie (délai 24h). Casier personnel.",
             ["8 machines à laver", "4 sèche-linge", "Service pressing", "Lessive fournie"]),
            ("Sécurité", "🔒", "#64748b",
             "Badge obligatoire 24h/24. Rondes toutes les 2h. Caméras dans les espaces communs.",
             ["Contrôle accès 24h", "Caméras HD", "Équipe sécurité dédiée", "Coffre-fort réception"]),
            ("Lieu de culte", "🕌", "#ca8a04",
             "Espace de prière disponible bloc C. Moment de silence respecté par tous.",
             ["Accessible 24h", "Tapis fournis", "Orientation qibla", "Espace multi-confession"]),
            ("Transport", "🚌", "#0891b2",
             "Navettes camp ↔ mine matin et soir. Rotations Abidjan planifiées toutes les 2 semaines.",
             ["Navette mine 5h45 & 17h45", "Rotation Abidjan bi-mensuelle", "Réservation 72h à l'avance", "App mobile disponible"]),
        ]
        for ordre, (titre, emoji, couleur, desc, details) in enumerate(infras_data):
            InductionInfra.objects.create(
                titre=titre, emoji=emoji, couleur=couleur, description=desc,
                details=details, ordre=ordre, actif=True,
            )

        regles_data = [
            ("Tolérance Zéro Alcool", "🚫", "critique",
             "Toute consommation ou détention d'alcool est strictement interdite dans l'enceinte du camp. Violation = rapatriement immédiat sans préavis."),
            ("Couvre-feu Sonore 22h", "🔇", "important",
             "Silence obligatoire de 22h à 6h dans les résidences. Musique uniquement avec écouteurs. Respect du sommeil des collègues."),
            ("EPI Obligatoires", "👷", "critique",
             "Port du casque, gilet, lunettes et chaussures de sécurité obligatoire dans toutes les zones opérationnelles sans exception."),
            ("Contrôle des Accès", "🪪", "important",
             "Badge obligatoire 24h/24. Aucun visiteur sans autorisation écrite préalable de la direction. Tout accès non autorisé est signalé."),
            ("Économie d'Énergie", "⚡", "important",
             "Climatisation entre 20°C et 26°C uniquement. Lumières éteintes en quittant la chambre. Appareils énergivores (>100W) à déclarer."),
            ("Tri Sélectif Obligatoire", "♻️", "standard",
             "Bacs verts (organique), bleus (plastique/verre), noirs (ordures). Tri non respecté = pénalité sur bonus mensuel."),
            ("Usage Réseau", "📶", "standard",
             "Wi-Fi pour usage personnel raisonnable. Téléchargements massifs interdits. Streaming 4K limité aux heures creuses (22h–6h)."),
            ("Respect Mutuel", "🤝", "standard",
             "Langue inclusive, respect des différences culturelles et religieuses. Tout acte de harcèlement ou discrimination est un motif de licenciement."),
        ]
        for ordre, (titre, emoji, niveau, texte) in enumerate(regles_data):
            InductionRegle.objects.create(
                titre=titre, emoji=emoji, niveau=niveau, texte=texte,
                ordre=ordre, actif=True,
            )

        quiz_data = [
            ("À quelle heure commence le couvre-feu sonore dans les résidences ?",
             ["20h00", "21h00", "22h00", "00h00"], 2,
             "Le silence est obligatoire de 22h à 6h. Respecter le sommeil de vos collègues est essentiel."),
            ("Que devez-vous faire avec un appareil électrique de plus de 100W ?",
             ["Le garder discrètement", "Le déclarer à l'administration", "L'interdire totalement", "Ne rien faire"], 1,
             "Tout appareil de plus de 100W doit être déclaré pour la gestion énergétique du camp. La déclaration est gratuite."),
            ("En cas d'urgence médicale à 3h du matin, que faites-vous ?",
             ["Attendre le matin", "Appeler l'infirmerie (24h/24)", "Aller à la pharmacie", "Gérer seul"], 1,
             "L'infirmerie est ouverte 24h/24. N'hésitez jamais à appeler en cas d'urgence."),
            ("Peut-on inviter un ami à dormir au camp sans autorisation ?",
             ["Oui, entre amis", "Oui le week-end", "Absolument pas", "Oui si discret"], 2,
             "Aucun visiteur sans autorisation écrite de la direction. La sécurité du camp est l'affaire de tous."),
            ("Quelle température de climatisation est autorisée ?",
             ["Moins de 18°C", "Entre 20°C et 26°C", "N'importe quelle température", "Au-dessus de 28°C"], 1,
             "La plage 20-26°C est le compromis entre confort et économie d'énergie."),
        ]
        for ordre, (question, options, bonne_reponse, explication) in enumerate(quiz_data):
            InductionQuizQuestion.objects.create(
                question=question, options=options, bonne_reponse=bonne_reponse,
                explication=explication, ordre=ordre, actif=True,
            )

        return Response({
            "status": "ok",
            "infras_importees": len(infras_data),
            "regles_importees": len(regles_data),
            "quiz_importes": len(quiz_data),
        })

    @action(detail=False, methods=["get"])
    def actuelle(self, request):
        """Renvoie la configuration la plus récente, ou un objet vide si aucune n'existe.
        Auto-répare la table si elle n'existe pas encore (cas d'un déploiement où
        /api/setup-db/ n'a pas été appelé manuellement après l'ajout de ce modèle)."""
        default = {
            "id": None, "nom": "Camp Résidentiel", "site": "", "capacite": 0,
            "superficie": "", "altitude": "", "duree_parcours_min": 15,
        }
        try:
            cfg = InductionCampConfig.objects.order_by("-id").first()
        except Exception:
            _ensure_induction_tables()
            try:
                cfg = InductionCampConfig.objects.order_by("-id").first()
            except Exception:
                return Response(default)
        if not cfg:
            return Response(default)
        return Response(InductionCampConfigSerializer(cfg).data)


class InductionInfraViewSet(InductionAdminWriteMixin, viewsets.ModelViewSet):
    queryset = InductionInfra.objects.all()  # requis par DRF pour le basename du router
    serializer_class = InductionInfraSerializer

    def get_queryset(self):
        qs = InductionInfra.objects.all()
        if self.request.query_params.get("actives_only"):
            qs = qs.filter(actif=True)
        return qs.order_by("ordre", "id")


class InductionRegleViewSet(InductionAdminWriteMixin, viewsets.ModelViewSet):
    queryset = InductionRegle.objects.all()  # requis par DRF pour le basename du router
    serializer_class = InductionRegleSerializer

    def get_queryset(self):
        qs = InductionRegle.objects.all()
        if self.request.query_params.get("actives_only"):
            qs = qs.filter(actif=True)
        return qs.order_by("ordre", "id")


class InductionQuizQuestionViewSet(InductionAdminWriteMixin, viewsets.ModelViewSet):
    """Le serializer change selon le rôle : un admin voit la bonne réponse pour
    l'éditer, un agent qui passe le quiz ne la voit jamais dans la réponse réseau."""
    queryset = InductionQuizQuestion.objects.all().order_by("ordre", "id")

    def get_serializer_class(self):
        if _is_admin_user(self.request.user):
            return InductionQuizQuestionSerializer
        return InductionQuizQuestionPublicSerializer

    def get_queryset(self):
        qs = InductionQuizQuestion.objects.all()
        if self.request.query_params.get("actives_only"):
            qs = qs.filter(actif=True)
        return qs.order_by("ordre", "id")

    NB_QUESTIONS_QUIZ = 10

    @action(detail=False, methods=["get"])
    def tirage(self, request):
        """Série de questions pour UNE tentative : NB_QUESTIONS_QUIZ questions actives tirées au hasard,
        propositions mélangées, jamais la bonne réponse. Chaque nouvelle tentative = nouveau tirage."""
        import random
        actives = list(InductionQuizQuestion.objects.filter(actif=True))
        random.shuffle(actives)
        serie = []
        for q in actives[:self.NB_QUESTIONS_QUIZ]:
            opts = [str(o) for o in (q.options or [])]
            random.shuffle(opts)
            serie.append({"id": q.id, "question": q.question, "options": opts})
        return Response({"questions": serie, "total": len(serie), "pool": len(actives)})

    @action(detail=False, methods=["post"])
    def verifier(self, request):
        """Vérifie une série sans JAMAIS renvoyer les bonnes réponses ni les explications (sinon, à la tentative
        suivante, on pourrait les recopier). Corps : {"reponses": {"<id question>": "<texte de la proposition choisie>"}}
        (un index est aussi accepté). Toute la série attendue doit être soumise."""
        reponses = request.data.get("reponses", {})
        if not isinstance(reponses, dict):
            return Response({"error": "reponses invalides"}, status=400)
        attendu = min(self.NB_QUESTIONS_QUIZ, InductionQuizQuestion.objects.filter(actif=True).count())
        if len(reponses) < attendu:
            return Response({"error": f"Répondez aux {attendu} questions."}, status=400)
        questions = {str(q.id): q for q in InductionQuizQuestion.objects.filter(actif=True, id__in=[k for k in reponses if str(k).isdigit()])}
        correctes, detail = 0, []
        for qid, choisi in reponses.items():
            q = questions.get(str(qid))
            if not q:
                continue
            opts = [str(o) for o in (q.options or [])]
            bonne = opts[q.bonne_reponse] if 0 <= q.bonne_reponse < len(opts) else None
            try:
                texte = opts[int(choisi)] if isinstance(choisi, int) or str(choisi).isdigit() and str(choisi) not in opts else str(choisi)
            except (IndexError, ValueError):
                texte = str(choisi)
            ok = bonne is not None and texte == bonne
            correctes += 1 if ok else 0
            detail.append({"id": q.id, "correct": ok})
        total = len(detail)
        score = round(correctes / total * 100) if total else 0
        return Response({"score": score, "correctes": correctes, "total": total, "detail": detail})


class _ReferentielAdminViewSet(viewsets.ModelViewSet):
    """Lecture ouverte à tout connecté (alimente les listes déroulantes), écriture admin."""
    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        u = self.request.user
        from accounts.perimetres import peut_modifier_referentiels
        if not peut_modifier_referentiels(u):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Admin requis")
        return [IsAuthenticated()]


class DepartementViewSet(_ReferentielAdminViewSet):
    queryset = Departement.objects.all()
    serializer_class = DepartementSerializer
    pagination_class = None

    def destroy(self, request, *args, **kwargs):
        d = self.get_object()
        if Entreprise.objects.filter(departement=d).exists() or Personnel.objects.filter(departement__iexact=d.nom).exists():
            return Response({"error": "Ce département est utilisé (personnel ou sous-traitants) — désactivez-le plutôt que de le supprimer."}, status=400)
        return super().destroy(request, *args, **kwargs)

    def perform_update(self, serializer):
        ancien = serializer.instance.nom
        d = serializer.save()
        if d.nom != ancien:  # le département est stocké en texte sur la fiche : on le renomme partout
            Personnel.objects.filter(departement__iexact=ancien).update(departement=d.nom)


class EntrepriseViewSet(_ReferentielAdminViewSet):
    queryset = Entreprise.objects.select_related("departement", "entreprise_mere").all()
    serializer_class = EntrepriseSerializer
    pagination_class = None

    def destroy(self, request, *args, **kwargs):
        e = self.get_object()
        if e.sous_traitants.exists() or Personnel.objects.filter(societe__iexact=e.nom).exists():
            return Response({"error": "Cette entreprise est utilisée (personnel ou sous-traitants) — désactivez-la plutôt que de la supprimer."}, status=400)
        return super().destroy(request, *args, **kwargs)

    def perform_update(self, serializer):
        ancien = serializer.instance.nom
        e = serializer.save()
        if e.nom != ancien:
            Personnel.objects.filter(societe__iexact=ancien).update(societe=e.nom)



class InductionCampRecordViewSet(viewsets.ViewSet):
    """GET : état de MON induction Camp (admin : toutes). POST : l'enregistre (idempotent)."""
    permission_classes = [IsAuthenticated]

    @staticmethod
    def _data(r):
        return {"id": r.id, "user": r.user_id, "complete": True, "date_completion": r.date_completion,
                "appareils": r.appareils, "quiz_score": r.quiz_score}

    def list(self, request):
        from .models import InductionCampRecord
        qs = InductionCampRecord.objects.select_related("user")
        if not _is_admin_user(request.user):
            qs = qs.filter(user=request.user)
        return Response([self._data(r) for r in qs])

    @action(detail=False, methods=["get"])
    def statut(self, request):
        """Mon induction Camp : `requise` = j'ai déjà été hébergé(e) (ou je le suis) et je ne l'ai pas encore signée.
        Une personne exemptée n'est jamais « requise »."""
        from .models import InductionCampRecord, Personnel, OccupationHistory, Batiment, InductionCampExemption
        u = request.user
        # Admin Guest House (16/12/2026, Edgar : « à la Guest House ils n'ont pas besoin d'induction camp »)
        from accounts.perimetres import role_de, ROLE_ADMIN_GUESTHOUSE
        if _is_admin_user(u) or role_de(u) == ROLE_ADMIN_GUESTHOUSE:
            return Response({"complete": True, "requise": False})
        complete = InductionCampRecord.objects.filter(user=u).exists()
        pers = Personnel.objects.filter(user=u).first()
        exempte = bool(pers) and InductionCampExemption.objects.filter(personnel=pers).exists()
        heberge = bool(pers) and (OccupationHistory.objects.filter(personnel=pers).exists() or Batiment.objects.filter(personnel=pers).exists())
        return Response({"complete": complete, "exempte": exempte, "requise": heberge and not complete and not exempte})

    @staticmethod
    def _lignes():
        """Une ligne par personne active avec compte : statut = termine | exempte | non_commence."""
        from .models import InductionCampRecord, InductionCampExemption, Personnel
        faits = {r.user_id: r for r in InductionCampRecord.objects.all()}
        exempts = {e.personnel_id: e for e in InductionCampExemption.objects.select_related("accorde_par")}
        chambres = {}
        for b in Batiment.objects.filter(statut="Occupé", personnel__isnull=False).values("personnel_id", "residence"):
            chambres.setdefault(b["personnel_id"], b["residence"])
        lignes = []
        for p in Personnel.objects.filter(actif=True, user__isnull=False).order_by("nom", "prenom"):
            r, ex = faits.get(p.user_id), exempts.get(p.id)
            statut = "termine" if r else ("exempte" if ex else "non_commence")
            lignes.append({
                "personnel_id": p.id, "nom": f"{p.nom} {p.prenom}".strip(), "societe": p.societe or "",
                "departement": p.departement or "", "type": p.type_personnel, "chambre": chambres.get(p.id, ""),
                "statut": statut, "complete": bool(r),
                "date_completion": r.date_completion if r else None,
                "quiz_score": r.quiz_score if r else None,
                "appareils": len(r.appareils) if r else 0,
                "exempte": bool(ex), "motif_exemption": ex.motif if ex else "",
                "exempte_par": (ex.accorde_par.get_full_name() or ex.accorde_par.username) if ex and ex.accorde_par else "",
                "date_exemption": ex.date_creation if ex else None,
            })
        return lignes

    @action(detail=False, methods=["get"])
    def resume(self, request):
        """Admin : situation de l'induction Camp de chaque résident ayant un compte + indicateurs (KPI).
        Source = parcours Camp (signature enregistrée), pas le suivi QHSE."""
        if not _is_admin_user(request.user):
            return Response({"error": "Admin uniquement"}, status=403)
        from collections import Counter, defaultdict
        from django.utils import timezone
        lignes = self._lignes()
        termines = sum(1 for l in lignes if l["statut"] == "termine")
        exemptes = sum(1 for l in lignes if l["statut"] == "exempte")
        attendus = len(lignes) - exemptes
        par_soc = defaultdict(lambda: {"total": 0, "termines": 0, "exemptes": 0})
        par_dep = defaultdict(lambda: {"total": 0, "termines": 0, "exemptes": 0})
        for l in lignes:
            for cle, reg in ((l["societe"] or "Non renseignée", par_soc), (l["departement"] or "Non renseigné", par_dep)):
                reg[cle]["total"] += 1
                reg[cle]["termines"] += l["statut"] == "termine"
                reg[cle]["exemptes"] += l["statut"] == "exempte"
        today = timezone.localdate()
        jours = Counter(timezone.localtime(l["date_completion"]).date() for l in lignes if l["date_completion"])
        scores = [l["quiz_score"] for l in lignes if l["quiz_score"] is not None]
        from datetime import timedelta
        return Response({
            "total": len(lignes), "termines": termines, "exemptes": exemptes,
            "non_commences": len(lignes) - termines - exemptes,
            "taux": round(termines * 100 / attendus, 1) if attendus else 100.0,
            "score_moyen": round(sum(scores) / len(scores), 1) if scores else None,
            "appareils_total": sum(l["appareils"] for l in lignes),
            "par_societe": sorted(({"societe": k, **v} for k, v in par_soc.items()), key=lambda x: -x["total"]),
            "par_departement": sorted(({"departement": k, **v} for k, v in par_dep.items()), key=lambda x: -x["total"]),
            "par_jour": [{"date": (today - timedelta(days=n)).isoformat(), "n": jours.get(today - timedelta(days=n), 0)} for n in range(29, -1, -1)],
            "lignes": lignes,
        })

    @action(detail=False, methods=["post"])
    def exempter(self, request):
        """Admin : dispense une ou plusieurs personnes (`personnel_ids`, `motif` obligatoire)."""
        if not _is_admin_user(request.user):
            return Response({"error": "Admin uniquement"}, status=403)
        from .models import InductionCampExemption, Personnel
        motif = str(request.data.get("motif") or "").strip()[:200]
        ids = [int(i) for i in (request.data.get("personnel_ids") or []) if str(i).isdigit()]
        if not motif:
            return Response({"error": "Le motif de l'exemption est obligatoire."}, status=400)
        if not ids:
            return Response({"error": "Aucune personne sélectionnée."}, status=400)
        n = 0
        for p in Personnel.objects.filter(id__in=ids):
            _, cree = InductionCampExemption.objects.update_or_create(
                personnel=p, defaults={"motif": motif, "accorde_par": request.user})
            n += 1
        return Response({"ok": True, "exemptes": n})

    @action(detail=False, methods=["post"])
    def retirer_exemption(self, request):
        if not _is_admin_user(request.user):
            return Response({"error": "Admin uniquement"}, status=403)
        from .models import InductionCampExemption
        ids = [int(i) for i in (request.data.get("personnel_ids") or []) if str(i).isdigit()]
        n, _ = InductionCampExemption.objects.filter(personnel_id__in=ids).delete()
        return Response({"ok": True, "retirees": n})

    @action(detail=False, methods=["get"])
    def export(self, request):
        """Admin : extraction CSV ou Excel. Filtres : statut (termine|non_commence|exempte), societe, departement, du, au (date de complétion)."""
        if not _is_admin_user(request.user):
            return Response({"error": "Admin uniquement"}, status=403)
        import csv, io
        from django.http import HttpResponse
        from django.utils import timezone
        q = request.query_params
        lignes = self._lignes()
        if q.get("statut") in ("termine", "non_commence", "exempte"):
            lignes = [l for l in lignes if l["statut"] == q["statut"]]
        if q.get("societe"):
            lignes = [l for l in lignes if l["societe"].lower() == q["societe"].lower()]
        if q.get("departement"):
            lignes = [l for l in lignes if l["departement"].lower() == q["departement"].lower()]
        def jour(l):
            return timezone.localtime(l["date_completion"]).date().isoformat() if l["date_completion"] else ""
        if q.get("du"):
            lignes = [l for l in lignes if jour(l) and jour(l) >= q["du"]]
        if q.get("au"):
            lignes = [l for l in lignes if jour(l) and jour(l) <= q["au"]]
        libelle = {"termine": "Terminé", "exempte": "Exempté", "non_commence": "Non commencé"}
        entetes = ["Nom", "Société", "Département", "Type", "Chambre", "Statut", "Date de complétion", "Score quiz", "Appareils déclarés", "Motif exemption", "Exempté par", "Date exemption"]
        rows = [[l["nom"], l["societe"], l["departement"], l["type"], l["chambre"], libelle[l["statut"]], jour(l),
                 l["quiz_score"] if l["quiz_score"] is not None else "", l["appareils"], l["motif_exemption"], l["exempte_par"],
                 timezone.localtime(l["date_exemption"]).date().isoformat() if l["date_exemption"] else ""] for l in lignes]
        nom = f"induction_camp_{timezone.localdate().isoformat()}"
        if q.get("fmt") == "xlsx":
            from openpyxl import Workbook
            from openpyxl.styles import Font, PatternFill
            wb = Workbook(); ws = wb.active; ws.title = "Induction Camp"
            ws.append(entetes)
            for c in ws[1]:
                c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="0F2A5C")
            for r in rows: ws.append(r)
            for col, larg in zip("ABCDEFGHIJKL", (28, 22, 20, 14, 12, 14, 16, 11, 12, 30, 20, 14)):
                ws.column_dimensions[col].width = larg
            ws.freeze_panes = "A2"
            buf = io.BytesIO(); wb.save(buf)
            rep = HttpResponse(buf.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            rep["Content-Disposition"] = f'attachment; filename="{nom}.xlsx"'
            return rep
        buf = io.StringIO(); w = csv.writer(buf, delimiter=";")
        w.writerow(entetes); w.writerows(rows)
        rep = HttpResponse("\ufeff" + buf.getvalue(), content_type="text/csv; charset=utf-8")
        rep["Content-Disposition"] = f'attachment; filename="{nom}.csv"'
        return rep

    def create(self, request):
        from .models import InductionCampRecord
        d = request.data
        appareils = d.get("appareils") if isinstance(d.get("appareils"), list) else []
        sig = str(d.get("signature_base64") or "")
        # Signature OBLIGATOIRE (image réellement tracée, pas un canevas vide)
        if not sig.startswith("data:image/") or len(sig) < 1500:
            return Response({"error": "La signature est obligatoire pour valider l'induction du camp.", "code": "signature_requise"}, status=400)
        InductionCampRecord.objects.update_or_create(user=request.user, defaults={
            "signature_base64": str(d.get("signature_base64") or "")[:300000],
            "appareils": appareils[:50],
            "quiz_score": d.get("quiz_score") if isinstance(d.get("quiz_score"), int) else None,
        })
        return Response({"complete": True}, status=201)
