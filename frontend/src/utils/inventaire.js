// Inventaires du warehouse (lot 5) : calculs de l'écran. Les règles sont sur le serveur (guesthouse/inventaires.py).
export const TON_INVENTAIRE = { en_cours: 'ambre', a_valider: 'marque', cloture: 'vert', annule: 'gris' }
const sans = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Code lu ou tapé → sa ligne. « gh-00012 » = « GH-00012 ». Un article rangé à plusieurs endroits a plusieurs lignes. */
export const lignesDuCode = (lignes, code) => lignes.filter(l => l.code && l.code.toUpperCase() === String(code || '').trim().toUpperCase())

/** vue : « reste », « ecarts » ou « tout ». */
export function filtrerLignes(lignes, vue, q) {
  const mots = sans(q).split(/\s+/).filter(Boolean)
  return lignes.filter(l => (vue === 'tout' || (vue === 'reste' ? l.comptee == null : !!l.ecart)) && mots.every(m => sans(`${l.code} ${l.nom} ${l.reference || ''} ${l.ou} ${l.lot || ''}`).includes(m)))
}
/** Lignes regroupées par lieu, dans l'ordre reçu. */
export function parLieu(lignes) {
  const g = new Map()
  lignes.forEach(l => { const k = l.ou || 'Sans lieu'; if (!g.has(k)) g.set(k, []); g.get(k).push(l) })
  return [...g]
}
export const signe = n => (n > 0 ? `+${n.toLocaleString('fr-FR')}` : n.toLocaleString('fr-FR').replace('-', '−'))
