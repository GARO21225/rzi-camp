// Guest House : calculs purs de la maquette (testés dans guestHouse3d.test.js).
// Repère d'un niveau : x = largeur (est), y = profondeur ; mètres. La géométrie saisie
// ({x, y, largeur, profondeur}) est TOUJOURS prioritaire ; sinon disposition automatique en
// rangée, signalée à l'écran (auto = true) pour ne jamais la faire passer pour le plan réel.

export const COULEURS_ETAT = {
  disponible: '#22c55e',
  occupe: '#3b82f6',
  partiel: '#8b5cf6',
  reserve: '#f59e0b',
  maintenance: '#ef4444',
  hors_service: '#64748b',
  retire: '#cbd5e1',
}

export const LIBELLES_ETAT = {
  disponible: 'Disponible',
  occupe: 'Occupé',
  partiel: 'Partiellement occupé',
  reserve: 'Réservé',
  maintenance: 'Maintenance',
  hors_service: 'Hors service',
  retire: 'Retiré du parc',
}

const AUTO_L = 8, AUTO_P = 6, ECART = 0.6

const geomValide = g => g && [g.x, g.y, g.largeur, g.profondeur].every(v => Number.isFinite(Number(v))) && g.largeur > 0 && g.profondeur > 0

export function disposerNiveau(niveau) {
  const apts = niveau?.appartements || []
  const places = []
  let curseur = 0, maxX = 0, maxZ = 0, auto = false
  // D'abord les appartements dessinés, puis les autres à la suite (sur la droite)
  apts.forEach(a => {
    if (geomValide(a.geometrie)) {
      const g = a.geometrie
      places.push({ apt: a, x: Number(g.x), z: Number(g.y), l: Number(g.largeur), p: Number(g.profondeur), auto: false })
      maxX = Math.max(maxX, Number(g.x) + Number(g.largeur))
      maxZ = Math.max(maxZ, Number(g.y) + Number(g.profondeur))
    }
  })
  curseur = places.length ? maxX + ECART : 0
  apts.forEach(a => {
    if (geomValide(a.geometrie)) return
    auto = true
    places.push({ apt: a, x: curseur, z: 0, l: AUTO_L, p: AUTO_P, auto: true })
    curseur += AUTO_L + ECART
    maxX = Math.max(maxX, curseur - ECART)
    maxZ = Math.max(maxZ, AUTO_P)
  })
  return { appartements: places, largeur: maxX, profondeur: maxZ, auto }
}

export function disposerPieces(apt, l, p) {
  const pieces = apt?.pieces || []
  const dessinees = pieces.filter(x => geomValide(x.geometrie))
  const autres = pieces.filter(x => !geomValide(x.geometrie))
  const out = dessinees.map(x => ({ piece: x, x: Number(x.geometrie.x), z: Number(x.geometrie.y), l: Number(x.geometrie.largeur), p: Number(x.geometrie.profondeur), auto: false }))
  if (autres.length) {
    // Grille régulière dans l'emprise de l'appartement
    const cols = Math.ceil(Math.sqrt(autres.length))
    const rows = Math.ceil(autres.length / cols)
    const cl = l / cols, cp = p / rows
    autres.forEach((x, i) => out.push({ piece: x, x: (i % cols) * cl, z: Math.floor(i / cols) * cp, l: cl, p: cp, auto: true }))
  }
  return out
}

// Arrondi au pas d'aimantation (éditeur de plan)
export function aimanter(v, pas = 0.25) {
  return Math.round(Number(v) / pas) * pas
}

// Rectangle valide pour l'API (mêmes bornes que backend/guesthouse/serializers.valider_geometrie)
export function rectangleValide(g) {
  if (!g) return false
  const ok = ['x', 'y', 'largeur', 'profondeur'].every(k => Number.isFinite(Number(g[k])))
  return ok && g.largeur > 0 && g.profondeur > 0 && g.largeur <= 500 && g.profondeur <= 500
    && Math.abs(g.x) <= 1000 && Math.abs(g.y) <= 1000
}

// Deux rectangles se chevauchent-ils (alerte dans l'éditeur, pas de blocage) ?
export function chevauche(a, b) {
  return a.x < b.x + b.largeur && b.x < a.x + a.largeur && a.y < b.y + b.profondeur && b.y < a.y + a.profondeur
}
