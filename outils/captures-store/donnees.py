import datetime, json
from django.utils import timezone
from django.contrib.auth.models import User
from rest_framework_simplejwt.tokens import RefreshToken
from residences.models import *
from voyages.models import Voyage
from maintenance.models import Incident
from evenements.models import *
from accounts.models import Parametre
for c,v in (('nom_application','Roxgold SiteLife'),('nom_camp','Camp Roxgold Sango'),('societe_defaut','ROXGOLD')): Parametre.objects.update_or_create(cle=c,defaults={'valeur':v})
u=User.objects.get(username='agent'); p=Personnel.objects.get(user=u); j=timezone.localdate(); n=timezone.now(); d=datetime.timedelta
u.first_name,u.last_name='Awa','Exemple'; u.save()
p.prenom,p.nom,p.societe,p.eligible_mobilite,p.type_personnel='Awa','Exemple','ROXGOLD',True,'roxgold'; p.save()
b=Batiment.objects.get(residence='B144'); b.statut='Occupé'; b.personnel=p; b.occupant='Exemple Awa'; b.date_arrivee=j-d(9); b.save()
Voyage.objects.filter(personnel=p).delete()
Voyage.objects.create(personnel=p,origine='Camp Roxgold Sango',destination='Abidjan',date_depart=j+d(3),date_retour_prevue=j+d(17),statut='planifie',statut_validation='valide',type_voyage='rotation',rotation_id='ROT-EX',vehicule='Car 70 places',nb_places_total=70,heure_depart=datetime.time(6,30),point_rdv='Parking principal')
Voyage.objects.filter(origine='Camp de démonstration').update(origine='Camp Roxgold Sango')
Incident.objects.filter(auteur=u).delete()
for t,x,c,pr,st in (("Climatisation en panne","La climatisation ne refroidit plus.","Climatisation","haute","en_cours"),("Ampoule à changer","Lampe de chevet grillée.","Electricite","basse","declare"),("Robinet qui fuit","Petite fuite au lavabo.","Plomberie","moyenne","resolu")): Incident.objects.create(titre=t,description=x,categorie=c,priorite=pr,statut=st,residence="B144",bloc=b.bloc,auteur=u)
from residences.models import Demande
Demande.objects.filter(demandeur=u).delete()
for k,st,don in (("voyage","validee",{"destination":"Abidjan","motif":"Repos"}),("voyage","en_attente",{"destination":"Bouaké","motif":"Mission"})): Demande.objects.create(type_demande=k,statut=st,demandeur=u,donnees=don,date_debut_souhaitee=j+d(3),date_fin_souhaitee=j+d(17))
Evenement.objects.all().delete(); AlerteSOS.objects.all().delete()
for t,x,k,l,bo in (('Réunion sécurité','Point HSE de la semaine, présence recommandée.',1,'Salle de réunion',False),('Soirée cinéma','Projection en plein air.',3,'Espace loisirs',True),('Tournoi de football','Inscriptions auprès des loisirs.',6,'Terrain de sport',False)):
    Evenement.objects.create(titre=t,description=x,statut='planifie',date_debut=(n+d(days=k)).replace(hour=18,minute=0),lieu=l,propose_boisson=bo)
SimpleNotification.objects.filter(user=u).delete()
for t,m,k in (('✅ Voyage validé','Départ du camp à 6 h 30, parking principal.','succes'),('🔧 Climatisation : intervention prévue','Un technicien passe demain matin.','info'),('📅 Réunion sécurité','Demain à 18 h, salle de réunion.','info')): SimpleNotification.objects.create(user=u,titre=t,message=m,type_notif=k)
try: InductionCampExemption.objects.get_or_create(personnel=p)
except Exception as e: print('exempt',e,[f.name for f in InductionCampExemption._meta.fields])
json.dump(str(RefreshToken.for_user(u).access_token),open(__import__('os').environ['JETON'],'w'))
