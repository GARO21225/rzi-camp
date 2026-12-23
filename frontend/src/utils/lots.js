// Lots et péremptions (lot 3b) : textes et calculs de l'écran. L'état d'un lot vient du serveur (guesthouse/lots.py).
export const TON_LOT = { perime: ['rouge', 'Périmé'], isole: ['rouge', 'Isolé'], bientot: ['ambre', 'À consommer bientôt'], bon: ['vert', 'Bon'] }
export const texteJours = n => (n < -1 ? `périmé depuis ${-n} jours` : n === -1 ? 'périmé depuis hier' : n === 0 ? "dernier jour aujourd'hui" : n === 1 ? 'demain' : `dans ${n} jours`)
export const compterLots = lots => Object.keys(TON_LOT).map(k => [k, lots.filter(l => l.etat === k).length]).filter(x => x[1])
const rond = n => Math.round(n * 1000) / 1000
/** Répartit une quantité sur les lots dans l'ordre donné (le serveur les range par péremption) → { index: quantité }. */
export function repartirLots(lots, quantite) {
  let reste = quantite || 0
  return Object.fromEntries(lots.map((l, i) => { const p = Math.max(0, Math.min(reste, l.quantite)); reste = rond(reste - p); return [i, rond(p)] }))
}
