// Sections du warehouse (23/12/2026) : 12 onglets regroupés en sections ; « Historique » à part (25/12/2026, Edgar : « je n'ai pas vu d'historique »). Les écrans et leurs adresses (?vue=lots…) ne changent pas.
/** [{ code, libelle, vues: [[vue, libellé, nombre]] }] selon les fonctions du compte ; n = { demandes, achats, commander }. */
export function groupesWarehouse(droits, n = {}, demarrageTermine = false) {
  const tout = [...droits].some(d => d !== 'demander')
  return [
    { code: 'stock', libelle: 'Stock', vues: [['stock', 'Articles'], ...(tout ? [['commander', 'À commander', n.commander]] : []), ...(droits.has('gerer') ? [['rangement', 'Catégories et emplacements']] : []), ...(droits.has('gerer') && !demarrageTermine ? [['import', 'Importer des achats']] : [])] },
    { code: 'demandes', libelle: 'Demandes', vues: [['demandes', 'Demandes', n.demandes]] },
    { code: 'achats', libelle: 'Achats', vues: [['achats', 'Achats', n.achats]] },
    ...(tout ? [{ code: 'chambres', libelle: 'Chambres', vues: [['chambres', 'Chambres']] }, { code: 'objets', libelle: 'Objets et lots', vues: [['objets', "Suivis à l'unité"], ['lots', 'Péremptions']] }] : []),
    ...(tout ? [{ code: 'historique', libelle: 'Historique', vues: [['mouvements', 'Historique']] }] : []),
    { code: 'controle', libelle: tout ? 'Inventaire et suivi' : 'Inventaire', vues: [['inventaires', 'Inventaires'], ...(tout ? [['synthese', 'Tableau de bord']] : [])] },
  ]
}
export const groupeDe = (groupes, vue) => groupes.find(g => g.vues.some(v => v[0] === vue)) || groupes[0]
