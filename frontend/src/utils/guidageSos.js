// Guidage SOS dans l'appli (sans Leaflet) : distances, direction, temps estimé, seuils de vibration.
const R = 6371000
const rad = d => d * Math.PI / 180

/** Distance en mètres entre deux points [lat, lng]. */
export function distanceM(a, b) {
  if (!a || !b) return null
  const p1 = rad(a[0]), p2 = rad(b[0]), dp = p2 - p1, dl = rad(b[1] - a[1])
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Longueur d'un tracé [[lat, lng], …] en mètres. */
export function longueurTrace(points) {
  let d = 0
  for (let i = 1; i < (points || []).length; i++) d += distanceM(points[i - 1], points[i])
  return d
}

/** Cap (0 = nord, 90 = est) de a vers b, en degrés. */
export function capDeg(a, b) {
  const p1 = rad(a[0]), p2 = rad(b[0]), dl = rad(b[1] - a[1])
  const y = Math.sin(dl) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
}

const DIRECTIONS = ['le nord', 'le nord-est', "l'est", 'le sud-est', 'le sud', 'le sud-ouest', "l'ouest", 'le nord-ouest']
export const direction = cap => DIRECTIONS[Math.round(cap / 45) % 8]

/** Prochain point du tracé à viser : le premier à plus de 12 m de soi (sinon l'arrivée). */
export function pointVise(moi, trace) {
  const pts = trace || []
  for (let i = 1; i < pts.length; i++) if (distanceM(moi, pts[i]) > 12) return pts[i]
  return pts[pts.length - 1] || null
}

export const texteDistance = m => m == null ? '—' : m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m / 5) * 5} m`

/** Temps estimé : à pied (≈ 5 km/h) jusqu'à 2 km, au-delà en véhicule (≈ 40 km/h). */
export function texteDuree(m) {
  if (m == null) return ''
  const pied = m <= 2000
  const min = Math.max(1, Math.round(m / (pied ? 1.4 : 11) / 60))
  return `~${min} min ${pied ? 'à pied' : 'en véhicule'}`
}

export const SEUILS_VIBRATION = [100, 50]
export const DISTANCE_ARRIVEE_M = 20

/** Seuil franchi depuis la dernière mesure (pour vibrer une seule fois à 100 m, 50 m). */
export function seuilFranchi(avant, apres) {
  if (avant == null || apres == null) return null
  return SEUILS_VIBRATION.find(s => avant > s && apres <= s) ?? null
}

// ── Annonces vocales ──
export const SEUILS_VOIX = [500, 200, 100, 50]

/** Distance dite à voix haute : « 150 mètres », « 1,2 kilomètre ». */
export function distanceParlee(m) {
  if (m == null) return ''
  if (m >= 1000) { const km = (m / 1000).toFixed(1).replace('.', ',').replace(/,0$/, ''); return `${km} kilomètre${parseFloat(km) >= 2 ? 's' : ''}` }
  const r = m >= 100 ? Math.round(m / 10) * 10 : Math.max(5, Math.round(m / 5) * 5)
  return `${r} mètres`
}

/**
 * Phrase à dire selon l'évolution de la distance (ou null) :
 *  - début du guidage : « Guidage vers Kone Awa. 250 mètres, vers le nord. »
 *  - seuil franchi (500, 200, 100, 50 m) : « Plus que 100 mètres, vers le nord-est. »
 *  - arrivée : « Vous êtes sur place. »
 */
export function annonceGuidage({ avant, apres, cap, nom, arrive, dejaArrive }) {
  const vers = cap != null ? `, vers ${direction(cap)}` : ''
  if (arrive && !dejaArrive) return `Vous êtes sur place${nom ? `. ${nom} est tout près` : ''}.`
  if (arrive || apres == null) return null
  if (avant == null) return `Guidage vers ${nom || 'la personne en détresse'}. ${distanceParlee(apres)}${vers}.`
  const s = SEUILS_VOIX.find(x => avant > x && apres <= x)
  return s ? `Plus que ${distanceParlee(s)}${vers}.` : null
}
