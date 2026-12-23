// Objets suivis à l'unité (lot 3a) : calculs de l'écran. Les actions possibles viennent du serveur (guesthouse/biens.py).
export const GENRES = [['linge', 'Linge'], ['equipement', 'Équipements'], ['mobilier', 'Mobilier']]
export const TON_STATUT = { disponible: 'vert', en_stock: 'vert', affecte: 'marque', en_utilisation: 'marque', a_recuperer: 'ambre', blanchisserie: 'bleu', propre: 'bleu', endommage: 'rouge', maintenance: 'ambre', reparation: 'ambre', indisponible: 'rouge', reforme: 'gris', annule: 'gris' }
const ORDRE = Object.keys(TON_STATUT)

/** [bouton, titre de la fenêtre, lieu demandé, message] ; lieu : « espace », « magasin » ou rien. */
export const ACTIONS = {
  affecter: ['Affecter', 'Affecter à un lieu', 'espace', 'Affecté.'], utiliser: ['En utilisation', 'Mettre en utilisation', '', 'En utilisation.'], recuperer: ['À récupérer', 'Marquer à récupérer', '', 'À récupérer.'],
  blanchir: ['Blanchisserie', 'Envoyer en blanchisserie', '', 'Envoyé en blanchisserie.'], revenir: ['Retour de blanchisserie', 'Retour de blanchisserie', 'magasin', 'Revenu, à contrôler.'], ranger: ['Remettre en magasin', 'Remettre en magasin', 'magasin', 'Remis en magasin.'],
  endommager: ['Endommagé', 'Déclarer endommagé', 'magasin', 'Mis de côté.'], deplacer: ['Changer d’emplacement', 'Changer d’emplacement', 'magasin', 'Déplacé.'], maintenance: ['Maintenance', 'Mettre en maintenance', '', 'En maintenance.'],
  reparation: ['Signaler une panne', 'Signaler une panne', '', 'Panne enregistrée.'], indisponible: ['Indisponible', 'Rendre indisponible', '', 'Indisponible.'], remettre: ['Remettre en service', 'Remettre en service', '', 'Remis en service.'],
  manquer: ['Manquant', 'Déclarer manquant', '', 'Déclaré manquant.'], retrouver: ['Retrouvé', 'Objet retrouvé', 'tout', 'Retrouvé.'], reformer: ['Réformer', 'Demander la réforme', '', 'Demande envoyée pour validation.'],
}
export const PASSE = { creer: 'Fiche créée', identifier: 'Passé en suivi à l’unité', affecter: 'Affecté', utiliser: 'Mis en utilisation', recuperer: 'À récupérer', blanchir: 'Envoyé en blanchisserie', revenir: 'Revenu de blanchisserie', ranger: 'Remis en magasin', endommager: 'Déclaré endommagé', deplacer: 'Changé d’emplacement',
  maintenance: 'Mis en maintenance', reparation: 'Panne signalée', indisponible: 'Rendu indisponible', remettre: 'Remis en service', manquer: 'Déclaré manquant', retrouver: 'Retrouvé', annuler: 'Fiche annulée', demander_reforme: 'Réforme demandée', valider_reforme: 'Réformé', rejeter_reforme: 'Réforme rejetée', annuler_reforme: 'Demande de réforme annulée' }

/** Actions possibles pour TOUS les objets choisis. */
export const communes = biens => (biens.length ? biens[0].actions.filter(a => biens.every(b => b.actions.includes(a))) : [])

const simple = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export function filtrer(biens, { q = '', statut = '', appartement = '' }) {
  const m = simple(q).trim().split(/\s+/).filter(Boolean)
  return biens.filter(b => (!statut || (statut === 'manquant' ? !!b.manquant_depuis : !b.manquant_depuis && b.statut === statut)) && (!appartement || b.appartement === Number(appartement))
    && m.every(x => simple(`${b.code} ${b.designation} ${b.marque} ${b.modele} ${b.numero_serie} ${b.lieu_nom}`).includes(x)))
}

/** [[statut, libellé, nombre]] dans l'ordre du circuit ; un objet manquant ne compte que comme manquant. */
export function compter(biens) {
  const n = new Map(), noms = {}
  biens.forEach(b => { const k = b.manquant_depuis ? 'manquant' : b.statut; noms[k] = b.manquant_depuis ? 'Manquant' : b.statut_label; n.set(k, (n.get(k) || 0) + 1) })
  return [...n].map(([k, x]) => [k, noms[k], x]).sort((a, b) => (ORDRE.indexOf(a[0]) + 1 || 99) - (ORDRE.indexOf(b[0]) + 1 || 99))
}
