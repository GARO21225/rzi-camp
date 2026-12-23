# Warehouse Guest House : audit et conception (phase 0)

Réponse au cahier des charges d'Edgar, version 1.0. Audit fait le 23/12/2026 sur le code et par des essais réels. **Aucune table, aucun
écran du Warehouse n'a été modifié** : le développement commence après validation de ce document.

> **Avancement.** 23/12/2026 : document validé par Edgar, **lot 1a développé** (D1, D2, D3, D5 à D10). Trouvé en plus : l'import de fichiers
> ne pouvait pas aboutir depuis l'écran (fichier converti en texte avant l'envoi), corrigé.

## 1. Ce qui existe

| Élément | Où | Rôle |
|---|---|---|
| `ArticleStockGH` | `guesthouse/models.py` | Catalogue : nom, catégorie libre, unité, référence libre, seuil d'alerte, stock, actif |
| `MouvementStockGH` | idem | Journal : type (entrée, sortie, correction), motif, variation, stock avant et après, prix, fournisseur (texte), référence, destination (texte), auteur |
| `warehouse.enregistrer()` | `guesthouse/warehouse.py` | **Seul point qui change le stock** : ligne verrouillée, transaction, sortie refusée au-delà du stock |
| `import_achats.importer()` | `guesthouse/import_achats.py` | Import Excel / CSV avec aperçu, tout ou rien |
| `/warehouse` | `pages/WarehouseGuestHouse.jsx` | Stock, à commander, mouvements, import, fiche article |
| Rapport | `guesthouse/rapport.py` | Synthèse du stock dans le rapport Guest House |

Droits actuels : tout ou rien, Super Admin ou Admin Guest House (`AccesGuestHouse`, contrôlé côté serveur). Le bar du camp utilise
d'autres tables (`ArticleBoutique`) ; la séparation est déjà testée dans les deux sens.

## 2. Défauts constatés par essai

| N° | Essai | Résultat aujourd'hui | Gravité |
|---|---|---|---|
| D1 | Importer deux fois le même fichier d'achats | Le stock est compté deux fois (10 devient 20) | Haute |
| D2 | Importer un achat daté du 01/11 | Mouvement daté du jour de l'import, la vraie date n'est que dans le commentaire | Haute |
| D3 | Envoyer deux fois la même sortie (double clic, réseau lent) | Deux déductions | Haute |
| D4 | Sortir un article | Une seule personne suffit, sans validation | Haute |
| D5 | Corriger l'inventaire à 0 | Accepté sans justification ni validation | Haute |
| D6 | Créer « Savon » puis « savon » avec la même référence | Deux articles créés, puis l'import n'en retient qu'un | Moyenne |
| D7 | Changer l'unité (pièce → carton) d'un article qui a un historique | Accepté : l'ancien historique se lit en cartons | Moyenne |
| D8 | Faire entrer du stock sur un article retiré | Accepté : stock invisible dans la liste active | Moyenne |
| D9 | Quantité 2,5 ou prix 1 066,67 | Refusés : nombres entiers seulement. Le CMP a besoin des décimales | Moyenne |
| D10 | Modifier un seuil ou un nom d'article | Aucune trace de qui l'a fait | Moyenne |
| D11 | Passer sous le seuil | Visible à l'écran, mais aucune notification | Moyenne |

Déjà conformes : mouvement validé non modifiable (refus 405), sortie supérieure au stock refusée, opérations simultanées protégées par
verrou, article avec historique archivé et non supprimé.

## 3. Existant, manquant, à corriger

| Besoin (n° du cahier) | État | Décision |
|---|---|---|
| Catalogue (3) | Partiel | **Étendre** `ArticleStockGH` |
| Emplacements (4) | Absent | Créer `EmplacementStockGH` |
| Mouvements (5) | Partiel | **Étendre** `MouvementStockGH` et `enregistrer()` |
| Double validation (6) | Absent | Créer `DemandeSortieGH` et ses lignes |
| Fournisseurs, achats, réceptions (7) | Absent (fournisseur = texte) | Créer `FournisseurGH`, `DemandeAchatGH`, `CommandeAchatGH`, `ReceptionGH` |
| CMP (8) | Absent (dernier prix saisi) | Champs `cmp` sur l'article, `cout_unitaire` figé sur le mouvement |
| Linge, équipements, mobilier (9, 10) | Absent | **Une** table `BienGH` (objet suivi à l'unité, famille linge / équipement / mobilier) et **un** journal `AffectationBienGH` |
| Lots et péremptions (11) | Absent | Créer `LotStockGH` |
| Inventaires (12) | Correction isolée | Créer `InventaireGH` et ses lignes |
| Préparation des chambres (13) | Partiel : `OccupationGH.preparee`, `preparee_le`, `preparee_par` | **Étendre** : `ModelePreparationGH`, `PreparationChambreGH` liée au séjour ; la confirmation pose le `preparee` existant |
| Pannes (10) | Existe : `maintenance.Incident` | **Réutiliser**, avec un lien vers le bien concerné |
| Bâtiments, niveaux, appartements, pièces | Existent | **Réutiliser**, clés vers ces tables et non plus du texte |
| Notifications (14) | Existent (cloche, téléphone, WhatsApp) | **Réutiliser**, une seule notification groupée par sujet et par jour |
| Rapports planifiés, exports (15) | Existent en partie | **Réutiliser** |
| Droits (16) | Tout ou rien | Voir § 6 |

`EquipementEPI` existe déjà mais concerne les protections individuelles du personnel : hors sujet, non touché.

## 4. Schéma cible

```
FamilleGH ─< CategorieGH ─< ArticleStockGH ─< LotStockGH
                                 │  │
                                 │  └─< StockEmplacementGH >─ EmplacementStockGH      (quantité par article, lot, emplacement)
                                 └──< MouvementStockGH >── document d'origine (sortie, réception, inventaire, transfert, préparation)

DemandeSortieGH ─< LigneSortieGH            FournisseurGH ─< CommandeAchatGH ─< LigneCommandeGH ─< LigneReceptionGH >─ ReceptionGH
InventaireGH ─< LigneInventaireGH           DemandeAchatGH ─< LigneDemandeAchatGH ────────┘
BienGH ─< AffectationBienGH >─ Pièce / Appartement / Niveau / Bâtiment
ModelePreparationGH ─< LigneModeleGH        PreparationChambreGH >─ OccupationGH ; crée une DemandeSortieGH
```

Règles de construction :
- **Le journal fait foi.** `ArticleStockGH.stock` et `StockEmplacementGH.quantite` restent des totaux gardés en mémoire, écrits par
  `enregistrer()` seulement. Un contrôle quotidien les compare à la somme du journal et alerte en cas d'écart, sans rien corriger seul.
- **Idempotence** : chaque opération critique porte une clé unique envoyée par l'écran. Le même envoi répété ne compte qu'une fois.
- **Transfert** : deux mouvements liés, même valeur, stock global inchangé.
- **CMP** : quantités à 3 décimales, coûts à 2 décimales, montants affichés sans décimale. Le coût est figé sur chaque mouvement.
- **Correction** : contre-mouvement lié au mouvement d'origine, jamais de modification.

## 5. Circuits

**Sortie** : brouillon → soumise → validée ou rejetée → en préparation → délivrée en partie ou en totalité → reçue. Le stock ne bouge qu'à
la délivrance. Le demandeur ne peut pas valider. Changer une quantité après validation ramène à « soumise ».

« Soumise » et « En attente de validation » désignent le même moment dans le circuit : je propose un seul statut, affiché « En attente de
validation ».

**Quantité disponible** = stock physique − quantités validées non encore délivrées. Deux demandes ne peuvent donc pas se promettre le même
article.

**Inventaire** : date de coupure et non blocage du magasin. Les mouvements faits pendant le comptage sont ajoutés au stock théorique.

## 6. Droits

Sept fonctions, contrôlées par le serveur : consultation, gestionnaire, demandeur, validateur, magasinier, approvisionnement, Super Admin.
Proposition : une table `FonctionWarehouseGH` (compte, fonctions), réglée par le Super Admin. Le système de rôles existant reste inchangé et
une personne peut cumuler plusieurs fonctions, **sauf valider sa propre demande**, ce que le serveur refuse dans tous les cas.

Au démarrage, les Admin Guest House actuels garderaient la consultation, la gestion et la demande : personne ne perd l'accès le jour de la
mise en ligne.

## 7. Migrations et données existantes

1. Sauvegarde, puis essai sur une copie.
2. Ajout de colonnes et de tables seulement : rien n'est supprimé ni renommé.
3. Chaque article reçoit un code permanent (`GH-00001`…). La référence saisie est gardée telle quelle.
4. Un emplacement « Magasin principal » reçoit tout le stock actuel.
5. Les catégories texte deviennent des fiches ; leur famille est laissée **« à classer »**, jamais devinée.
6. Les anciens achats importés gardent leur date d'enregistrement. La date lisible dans le commentaire est proposée comme « date réelle »,
   marquée « reprise du commentaire ».
7. CMP de départ : recalculé depuis les entrées ayant un prix. Articles sans aucun prix : **« non valorisé »**, comptés à part.
8. Contrôle : stock de chaque article identique avant et après, sinon la migration s'annule entièrement.

Retour arrière : nouvelles tables ignorées par l'ancienne version, donc retour au code précédent possible sans restaurer la base tant
qu'aucune demande n'a été délivrée dans le nouveau circuit. Ensuite, restauration de la sauvegarde.

## 8. Livraison par lots

Chaque lot est utilisable seul, testé et mis en ligne séparément.

| Lot | Contenu | Corrige |
|---|---|---|
| 1a | Mouvements sûrs : clé unique, date réelle, contre-mouvement, justification, décimales, codes, doublons, import protégé | D1, D2, D3, D5 à D10 |
| 1b | Fonctions, demande de sortie, double validation, délivrance, réception, alertes | D4, D11 |
| 1c | Unités et conditionnements, emplacements, transferts | |
| 2a | Fournisseurs, demandes d'achat, commandes | |
| 2b | Réceptions partielles, CMP, rapprochement avec la facture | |
| 3a | Linge, équipements, mobilier | |
| 3b | Lots, péremptions, sortie du plus proche de la péremption | |
| 4 | Préparation des chambres, retours au départ | |
| 5 | Inventaires complets, tableau de bord, exports, QR codes | |

Les inventaires sont en phase 5 dans le plan du cahier (« inventaire assisté par mobile ») mais au § 12 sans phase. Tant que le lot 5 n'est
pas livré, la correction justifiée et validée par une seconde personne (lots 1a et 1b) en tient lieu.

## 9. Tests prévus

- Non-régression : les 584 tests serveur et 144 tests d'interface existants, dont ceux de la séparation avec le bar.
- Un test par défaut D1 à D11, écrit avant la correction.
- Concurrence sur PostgreSQL : deux sorties, deux réceptions, deux validations en même temps.
- CMP : l'exemple du cahier (100 à 1 000 puis 50 à 1 200 = 1 066,67), réception partielle, retour, correction.
- Droits : chaque action essayée avec chaque fonction.
- Migration : copie avec articles, mouvements et imports, stocks comparés avant et après.

## 10. Décisions attendues d'Edgar

| N° | Question | Proposition |
|---|---|---|
| Q1 | Qui valide les sorties, et qui les délivre ? Il faut au moins **deux personnes** avec un compte | Admin Guest House demande et délivre, un autre compte valide |
| Q2 | Si le validateur est absent, le Super Admin peut-il valider ? | Oui, sauf ses propres demandes |
| Q3 | Le validateur et le magasinier peuvent-ils être la même personne ? | Oui, tant que le demandeur est quelqu'un d'autre |
| Q4 | Faut-il peser ou mesurer (2,5 kg, 0,5 litre) ? | Oui, décimales permises selon l'unité |
| Q5 | Combien de jours avant péremption faut-il alerter ? | À fixer par vous, réglable par catégorie |
| Q6 | Comment marquer chaque pièce de linge ? | Étiquette QR résistante au lavage, à choisir avec la blanchisserie |

**Réponse d'Edgar (23/12/2026)** : « lui-même par défaut, il aura son assistant qui peut demander », réglable dans le Paramétrage. Donc :
l'Admin Guest House a toutes les fonctions, son assistant demande, et personne ne valide sa propre demande (celle de l'Admin
Guest House va à une autre personne ayant « Valider », sinon au Super Admin). La même personne peut valider et délivrer.

**Lot 1b livré** : `droits_warehouse.py` (fonctions), `demandes_stock.py` (seul endroit qui change le statut d'une demande),
`demandes_views.py`, écran `components/guesthouse/DemandesStock.jsx`, réglage `ParametrageWarehouse.jsx`, tests `tests_demandes.py`.

**Lot 1c livré** : `EmplacementStockGH`, `StockEmplacementGH`, `ConditionnementGH`, `warehouse.transferer()`, tests
`tests_emplacements.py`. Le stock existant est au « Magasin principal » ; les autres emplacements sont créés par l'Admin Guest
House, jamais d'office. Un transfert ne passe pas par la double validation (il ne change pas le stock) : il est réservé à « Gérer »
et « Délivrer », et journalisé. Une correction porte sur UN emplacement et applique l'écart constaté au comptage. Restent à
faire avec le lot 2a : stock cible, délai et fournisseur habituel, familles et catégories en fiches.

**Lot 2a livré** : `achats.py`, `achats_views.py`, tests `tests_achats.py`, écran `components/guesthouse/Achats.jsx`, réglage des
catégories dans `ParametrageWarehouse.jsx`. Migrations `0016` (tables) et `0017` (fiches reprises des catégories et fournisseurs déjà
saisis ; stocks et mouvements inchangés). Choix : « Soumise » et « En validation » = un seul statut, comme pour les sorties ; toute commande
vient d'une demande validée ; seuls des articles du catalogue se commandent ; priorité basse, normale ou urgente (le cahier
ne donne pas les niveaux). La réception liée à la commande, les écarts, le CMP et la facture viennent au lot 2b.

**Lot 2b livré** : `receptions.py`, `valorisation.py`, tests `tests_receptions.py`, écran `components/guesthouse/Receptions.jsx`. Migrations
`0018` (tables et colonnes) et `0019` (CMP de départ). Choix à confirmer : la personne qui a « Gérer » reçoit et contrôle en une seule
étape ; une livraison en trop se garde avec une explication ; un retour demande l'accord d'une autre personne ; l'entrée est valorisée au
prix de la commande, la facture signale l'écart sans changer le coût moyen ; un stock sans prix prend le premier prix connu.

**Lot 3a livré** : `BienGH`, `JournalBienGH`, `ReformeBienGH`, `biens.py`, `biens_views.py`, tests `tests_biens.py`, écran
`components/guesthouse/Biens.jsx`. Migration `0020` (tables). Choix à confirmer : un objet suivi quitte le stock compté (pas de double
compte) ; « Gérer » et « Préparer et délivrer » font circuler les objets, seul « Gérer » crée les fiches ; Q6 en attendant la réponse :
étiquettes QR imprimables, sur papier ordinaire. Au lot 4 : passage automatique du linge en utilisation à l'arrivée et à récupérer au
départ. Au lot 5 : lecture des QR.

**Lot 3b livré** : `LotStockGH`, `lots.py`, `lots_views.py`, tests `tests_lots.py`, écran `components/guesthouse/Lots.jsx`. Migration `0021`.
Choix à confirmer : l'Admin choisit les articles suivis par lot ; une date est obligatoire à chaque entrée ; le stock sans date sort en
dernier ; isoler un lot ne demande pas de validation, le détruire si. Q5 : délai réglable par catégorie ou article, vide au départ.

**Lot 4 livré** : `ModelePreparationGH`, `PreparationChambreGH`, `preparations.py`, `preparations_views.py`, tests `tests_preparations.py`,
écran `components/guesthouse/Chambres.jsx`. Migration `0022`. Choix à confirmer : aucun modèle fourni d'office ; les articles d'une
préparation passent par une demande validée par une autre personne ; « prête » avec un manque demande une explication ; le linge change
d'état tout seul à l'arrivée et au départ ; au contrôle, chaque objet de la chambre est vu un par un. Reste le lot 5 : inventaires
complets, tableau de bord, exports, lecture des QR.

**Lot 5 livré** : `InventaireGH`, `LigneInventaireGH`, `inventaires.py`, `synthese.py`, `exports.py`, `reglages.py`, tests `tests_inventaires.py`,
écrans `Inventaires.jsx`, `SyntheseWarehouse.jsx`, `LecteurQR.jsx`, `Reglages.jsx`. Migration `0023`. Choix à confirmer : comptage à l'aveugle ;
celui qui valide n'a pas compté ; une ligne pas comptée ne change rien ; un objet absent est déclaré manquant, pas réformé ; un quatrième
type d'inventaire s'ajoute aux trois du cahier, pour les objets d'un lieu. Tous les lots du cahier des charges sont livrés ; reste la recette
avec les vraies données.

Q1 à Q3 sont nécessaires pour le lot 1b. Le lot 1a peut commencer dès la validation de ce document. Q5 et Q6 peuvent attendre la phase 3.
