# DÉMO PUBLIQUE UNIQUEMENT — données 100 % fictives, lancé par deploy/demo/demarrer.sh après
# « seed_db --demo ». Ne JAMAIS lancer sur la base de production (voir deploy/demo/LISEZMOI.md).
import random, datetime
from django.utils import timezone
from residences.models import Personnel, Batiment
from voyages.models import Voyage
from maintenance.models import Incident
from evenements.models import Evenement, AlerteSOS
from accounts.models import Parametre
for cle,val in [('nom_application','SiteLife (démo)'),('nom_camp','Camp de démonstration'),('societe_defaut','Entreprise Principale (fictive)')]:
    Parametre.objects.update_or_create(cle=cle,defaults={'valeur':val})
random.seed(7)
NOMS=['KONAN','YAO','KOFFI','N\'GUESSAN','TRAORÉ','COULIBALY','OUATTARA','BAMBA','DIABATÉ','KONÉ','SORO','TOURÉ','DIARRA','KOUASSI','AKA','BROU','ASSI','ZADI','LOUA','SYLLA']
PRENOMS=['Jean','Awa','Moussa','Aya','Serge','Mariam','Didier','Fanta','Hervé','Adjoua','Lamine','Salimata','Paul','Nadège','Issa','Christelle','Arnaud','Kadi','Yves','Rokia']
SOC=['Entreprise Principale (fictive)','Société Alpha (fictive)','Transport Delta (fictif)','Restauration Omega (fictive)']
libres=list(Batiment.objects.filter(statut='Libre').order_by('residence'))
pers=[]
for i in range(40):
    p=Personnel.objects.create(nom=NOMS[i%20],prenom=PRENOMS[(i*7)%20],societe=SOC[i%4],type_personnel='roxgold' if i%4==0 else 'sous_traitant')  # pas de téléphone : rien ne doit ressembler à un vrai numéro
    pers.append(p)
    if i<28 and libres:
        b=libres.pop(0); b.statut='Occupé'; b.occupant=f'{p.nom} {p.prenom[0]}.'; b.personnel=p; b.date_arrivee=timezone.localdate()-datetime.timedelta(days=random.randint(3,20)); b.save()
today=timezone.localdate()
villes=['Abidjan','Yamoussoukro','Bouaké','Korhogo']
for i,p in enumerate(pers[:18]):
    if i<6: st,dep='en_voyage',today
    elif i<14: st,dep='planifie',today+datetime.timedelta(days=1+i%4)
    else: st,dep='retour',today-datetime.timedelta(days=6)
    Voyage.objects.create(personnel=p,origine='Camp de démonstration',destination=villes[i%4],date_depart=dep,date_retour_prevue=dep+datetime.timedelta(days=14),
        statut=st,type_voyage='rotation',rotation_id=f'ROT-{dep:%m%d}' ,vehicule='Car 70 places' if i%2==0 else 'Minibus 30 places',nb_places_total=70 if i%2==0 else 30,heure_depart=datetime.time(6,30),point_rdv='Parking principal')
occ=list(Batiment.objects.filter(statut='Occupé').exclude(latitude=None)[:10])
pannes=[('Climatisation en panne','Climatisation','haute','en_cours'),('Fuite sous le lavabo','Plomberie','moyenne','assigne'),('Prise électrique hors service','Electricite','haute','declare'),
 ('Serrure bloquée','Serrurerie','critique','declare'),('Ampoule à changer','Electricite','basse','resolu'),('Infiltration au plafond','Toiture','haute','en_cours'),
 ('Wi-Fi instable','Informatique','moyenne','declare'),('Chasse d’eau défectueuse','Plomberie','moyenne','resolu')]
for (t,c,pr,st),b in zip(pannes,occ):
    Incident.objects.create(titre=t,description=t+' (exemple de démonstration).',categorie=c,priorite=pr,statut=st,residence=b.residence,bloc=b.bloc,latitude=b.latitude,longitude=b.longitude)
now=timezone.now()
Evenement.objects.create(titre='Réunion sécurité du lundi',description='Point HSE hebdomadaire (démo).',statut='planifie',date_debut=now+datetime.timedelta(days=1,hours=2),lieu='Salle de réunion')
Evenement.objects.create(titre='Soirée cinéma',description='Projection en plein air (démo).',statut='planifie',date_debut=now+datetime.timedelta(days=3),lieu='Espace loisirs',propose_boisson=True)
b=occ[0]
AlerteSOS.objects.create(nom=f'{pers[2].prenom} {pers[2].nom}',chambre=b.residence,latitude=b.latitude+0.0004,longitude=b.longitude+0.0003,precision_m=8,date_position=now,message='Malaise (exercice de démonstration)',statut='ouvert')
print('ok', Personnel.objects.count(), Voyage.objects.count(), Incident.objects.count(), AlerteSOS.objects.count())

# Aucun nom de vraie entreprise dans la démo publique : seed_db --demo et les migrations
# (référentiel des sous-traitants) en contiennent ; on les remplace par des noms fictifs.
from django.apps import apps
from residences.models import Entreprise
RENOMMER = {'ROXGOLD': 'Entreprise Principale (fictive)', 'SGBCI MINING': 'Société Alpha (fictive)',
            'SAPH CONTRACTORS': 'Construction Bêta (fictive)', 'SAPH': 'Construction Bêta (fictive)',
            'ORICA CI': 'Fournitures Gamma (fictive)', 'BRGM': 'Bureau Delta (fictif)'}
for i, e in enumerate(Entreprise.objects.order_by('id')):
    nouveau = f'Sous-traitant {chr(65 + i % 26)}{"" if i < 26 else i // 26} (fictif)'
    RENOMMER[e.nom.upper()] = nouveau
    e.nom = nouveau
    e.save(update_fields=['nom'])
for modele in apps.get_models():
    if any(f.name == 'societe' for f in modele._meta.fields):
        for ancien, nouveau in RENOMMER.items():
            modele.objects.filter(societe__iexact=ancien).update(societe=nouveau)
print('noms fictifs :', len(RENOMMER))
