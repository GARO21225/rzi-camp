// Visite 3D à hauteur d'homme (18/12/2026, Edgar : « commence la visite »). Calculs purs (testés dans
// visite.test.js) ; les collisions avec les murs et le suivi du sol (raycast) sont faits par Vue3DGuestHouse.
// Clavier : Z/W ou ↑ avancer, S ou ↓ reculer, Q/A et D se décaler, ← → tourner, Maj = marcher vite.
// Souris / doigt : glisser pour regarder. Téléphone : joystick (x, y entre -1 et 1).

export const OEIL = 1.65          // hauteur des yeux au-dessus du sol (m)
export const VITESSE = 1.6        // marche normale (m/s)
export const VITESSE_RAPIDE = 3.2
export const ROTATION = 1.9       // flèches gauche / droite (rad/s)
export const MARCHE_MAX = 0.45    // plus haute marche franchissable (m)
export const CHUTE_MAX = 1.6      // au-delà, on ne descend pas (bord d'un balcon, trémie) : déplacement refusé
export const RAYON = 0.32         // distance gardée aux murs (m)
export const TANGAGE_MAX = 1.25   // regarder en haut / en bas (rad)

const AVANT = ['z', 'w', 'arrowup']
const ARRIERE = ['s', 'arrowdown']
const GAUCHE = ['q', 'a']
const DROITE = ['d']

/** Entrées (touches enfoncées, joystick) → { avant, cote, tourne, rapide } entre -1 et 1. */
export function lireEntrees(cles, joy = { x: 0, y: 0 }) {
  const a = t => t.some(k => cles.has(k))
  let avant = (a(AVANT) ? 1 : 0) - (a(ARRIERE) ? 1 : 0)
  let cote = (a(DROITE) ? 1 : 0) - (a(GAUCHE) ? 1 : 0)
  const tourne = (cles.has('arrowleft') ? 1 : 0) - (cles.has('arrowright') ? 1 : 0)
  if (Math.hypot(joy.x, joy.y) > 0.12) { avant -= joy.y; cote += joy.x }
  const n = Math.hypot(avant, cote)
  if (n > 1) { avant /= n; cote /= n }
  return { avant, cote, tourne, rapide: cles.has('shift') }
}

/** Déplacement voulu pendant dt (s), dans le plan horizontal, pour un regard orienté vers « lacet ». */
export function deplacementVoulu(entree, lacet, dt) {
  const v = (entree.rapide ? VITESSE_RAPIDE : VITESSE) * dt
  // caméra Three.js : lacet 0 = regarde vers -z
  const fx = -Math.sin(lacet), fz = -Math.cos(lacet)
  const dx = Math.cos(lacet), dz = -Math.sin(lacet)
  return { x: (fx * entree.avant + dx * entree.cote) * v, z: (fz * entree.avant + dz * entree.cote) * v }
}

/** Regard après un glisser de (dx, dy) pixels. */
export function regarder(lacet, tangage, dx, dy, sensibilite = 0.0042) {
  return {
    lacet: lacet - dx * sensibilite,
    tangage: Math.max(-TANGAGE_MAX, Math.min(TANGAGE_MAX, tangage - dy * sensibilite)),
  }
}

/** Nouveau sol accepté ? (marche montable, pas de chute dans le vide, il faut un sol). */
export function solAcceptable(solActuel, solNouveau) {
  if (solNouveau === null || solNouveau === undefined) return false
  const d = solNouveau - solActuel
  return d <= MARCHE_MAX && d >= -CHUTE_MAX
}

/** Point de départ dans un appartement : un pas après la porte d'entrée (côté z min), regard vers l'intérieur. */
export function departAppartement(L, P, pl) {
  return { x: -L / 2 + pl.x + pl.l / 2, z: -P / 2 + pl.z + Math.min(1.1, pl.p / 3), lacet: Math.PI }
}
