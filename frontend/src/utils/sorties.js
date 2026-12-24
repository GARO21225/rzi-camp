// Sorties en ville (23/12/2026) : calculs du guidage et liens Yango, sans Leaflet (testés dans sorties.test.js).
import { distanceM } from './guidageSos'

export const YANGO = { android: 'https://play.google.com/store/apps/details?id=com.yandex.yango', ios: 'https://apps.apple.com/app/id1437157286' }

/** Course Yango déjà remplie, comme dans REZI (jeton public de la documentation partenaires de Yango). Ouvre l'application ;
 *  sans elle, Yango renvoie vers le magasin d'applications, ou vers sa page de commande sur ordinateur. */
export function lienYango(de, vers) {
  const f = v => Number(v).toFixed(6), [d, a] = [de || vers, vers]
  const repli = `https://yango.com/fr_ci/order/?gfrom=${f(d[1])},${f(d[0])}&gto=${f(a[1])},${f(a[0])}&ref=sitelife`
  const p = new URLSearchParams({ 'end-lat': f(a[0]), 'end-lon': f(a[1]), ...(de ? { 'start-lat': f(de[0]), 'start-lon': f(de[1]) } : {}), adj_t: 'vokme8e_nd9s9z9', adj_deeplink_js: 1, lang: 'fr', ref: 'sitelife', adj_fallback: repli })
  return `https://yango.go.link/route?${p}`
}

/** Ouvre l'application Yango sans la page de redirection de yango.go.link (blanche, 0,3 à 0,7 s, plus sur un réseau lent).
 *  iPhone : adresse que cette page utilise elle-même (yandexyango://, relevée le 23/12/2026). Chrome sur Android : nom de paquet, que
 *  yango.go.link déclare bien. Application Android installée : le lien habituel ouvre déjà Yango directement. */
export function lienYangoDirect(url, agent = '', natif = false) {
  if (/iphone|ipad|ipod/i.test(agent)) return `yandexyango://route?${url.split('?')[1]}`
  if (natif || !/android/i.test(agent) || !/chrome\//i.test(agent)) return url
  return `intent://${url.replace(/^https:\/\//, '')}#Intent;scheme=https;package=com.yandex.yango;S.browser_fallback_url=${encodeURIComponent(url)};end`
}

/** Message WhatsApp prêt à envoyer : la personne choisit à qui, rien ne part tout seul. Le lien ouvre l'endroit sur une carte. */
export const lienWhatsApp = (lignes, [lat, lng]) =>
  `https://wa.me/?text=${encodeURIComponent([...lignes, `https://www.google.com/maps/search/?api=1&query=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`].filter(Boolean).join('\n'))}`

/** « 5.359952, -3.987654 » ou un lien Google Maps complet → [lat, lng], sinon null. */
export function lireCoordonnees(t) {
  const s = String(t || ''), m = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(s) || /(-?\d{1,2}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})/.exec(s)
  const p = m && [Number(m[1]), Number(m[2])]
  return p && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 ? p : null
}

/** Autres applications de navigation (secondaires : le guidage se fait dans l'appli). */
export const autresApplis = (de, v) => [
  ['Google Maps', `https://www.google.com/maps/dir/?api=1${de ? `&origin=${de.join(',')}` : ''}&destination=${v.join(',')}&travelmode=driving`],
  ['Waze', `https://waze.com/ul?ll=${v.join(',')}&navigate=yes`],
  ['Plans', `https://maps.apple.com/?${de ? `saddr=${de.join(',')}&` : ''}daddr=${v.join(',')}&dirflg=d`],
]

export const texteKm = m => (m == null ? '' : m >= 950 ? `${(m / 1000).toFixed(m < 9950 ? 1 : 0).replace('.', ',')} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`)
export const texteMin = s => { if (s == null) return ''; const n = Math.max(1, Math.round(s / 60)); return n < 60 ? `${n} min` : `${Math.floor(n / 60)} h ${String(n % 60).padStart(2, '0')}` }

/** Où en est-on sur le tracé : écart (m) au tracé, reste à parcourir (m), indice du segment le plus proche. */
export function avancement(moi, trace) {
  if (!moi || !trace || trace.length < 2) return null
  const kx = 111320 * Math.cos(moi[0] * Math.PI / 180), ky = 110540
  let best = { ecart: Infinity, i: 0, t: 0 }
  for (let i = 0; i < trace.length - 1; i++) {
    const ax = (trace[i][1] - moi[1]) * kx, ay = (trace[i][0] - moi[0]) * ky, bx = (trace[i + 1][1] - moi[1]) * kx, by = (trace[i + 1][0] - moi[0]) * ky
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0
    const d = Math.hypot(ax + t * dx, ay + t * dy)
    if (d < best.ecart) best = { ecart: d, i, t }
  }
  let reste = distanceM(trace[best.i], trace[best.i + 1]) * (1 - best.t)
  for (let i = best.i + 1; i < trace.length - 1; i++) reste += distanceM(trace[i], trace[i + 1])
  return { ecart: best.ecart, reste, i: best.i }
}

/** Reste à parcourir au point de chaque manœuvre : à calculer une fois par itinéraire. */
export const placerEtapes = (etapes, trace) => etapes.map(e => ({ ...e, reste: avancement(e.point, trace)?.reste ?? 0 }))

/** Prochaine manœuvre, et distance jusqu'à elle. */
export function prochaine(etapes, reste) {
  const e = etapes.find(x => x.genre !== 'depart' && x.reste < reste - 8) || etapes[etapes.length - 1]
  return e ? { etape: e, dans: Math.max(0, reste - e.reste) } : null
}

const SENS = {
  fr: { left: 'à gauche', right: 'à droite', 'slight left': 'légèrement à gauche', 'slight right': 'légèrement à droite', 'sharp left': 'franchement à gauche', 'sharp right': 'franchement à droite' },
  en: { left: 'left', right: 'right', 'slight left': 'slightly left', 'slight right': 'slightly right', 'sharp left': 'sharp left', 'sharp right': 'sharp right' },
}
const ORDINAL_EN = n => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`

/** Manœuvre → phrase, dans la langue de l'application. */
export function phrase(e, langue = 'fr') {
  const en = langue === 'en', rue = e.rue ? (en ? ` onto ${e.rue}` : ` sur ${e.rue}`) : ''
  if (e.genre === 'depart') return (en ? 'Set off' : 'Partez') + (e.rue ? (en ? ` on ${e.rue}` : rue) : '')
  if (e.genre === 'arrive') return en ? 'You have arrived' : 'Vous êtes arrivé'
  if (e.genre === 'roundabout' || e.genre === 'rotary') {
    if (!e.sortie) return (en ? 'Enter the roundabout' : 'Prenez le rond-point') + rue
    return (en ? `At the roundabout, take the ${ORDINAL_EN(e.sortie)} exit` : `Au rond-point, prenez la ${e.sortie}${e.sortie === 1 ? 're' : 'e'} sortie`) + rue
  }
  if (e.sens === 'uturn') return (en ? 'Make a U-turn' : 'Faites demi-tour') + rue
  const s = SENS[en ? 'en' : 'fr'][e.sens]
  if (s) { const serre = ['fork', 'merge', 'on ramp', 'off ramp'].includes(e.genre); return `${en ? (serre ? 'Keep' : 'Turn') : (serre ? 'Serrez' : 'Tournez')} ${s}${rue}` }
  return (en ? 'Continue straight' : 'Continuez tout droit') + rue
}

/** Phrase à DIRE : « Dans 200 mètres, tournez à gauche ». */
export function phraseDite(e, dans, langue = 'fr') {
  const p = phrase(e, langue)
  if (dans < 40) return p
  const m = dans >= 1000 ? `${(dans / 1000).toFixed(1)} ` : `${Math.round(dans / 10) * 10} `
  const u = langue === 'en' ? (dans >= 1000 ? 'kilometres' : 'metres') : (dans >= 1000 ? 'kilomètres' : 'mètres')
  return `${langue === 'en' ? 'In' : 'Dans'} ${langue === 'en' ? m : m.replace('.', ',')}${u}, ${p[0].toLowerCase()}${p.slice(1)}`
}

const simple = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** Nom coupé en trois autour du mot cherché, sans tenir compte des accents : ['Chez ', 'Awa', '']. */
export function couper(nom, q) {
  const m = simple((q || '').trim()), i = m ? simple(nom).indexOf(m) : -1
  return i < 0 || simple(nom).length !== nom.length ? [nom, '', ''] : [nom.slice(0, i), nom.slice(i, i + m.length), nom.slice(i + m.length)]
}

/** Lieux à montrer (les quartiers seulement en recherche) : le nom exact d'abord (« Cocody »), puis les recommandés, puis du plus proche au plus loin.
 *  `trouves` : réponse du serveur à cette recherche, qui comprend le type (« hyper marché ») et les fautes de frappe (« soccoce ») : gardée telle quelle, dans son ordre. */
export function trier(lieux, { q = '', cat = '' }, depart, guest, maisons = [], trouves = []) {
  const rang = new Map(trouves.map((l, i) => [l.id, i])), place = l => rang.get(l.id) ?? 999
  const n = simple, mot = n(q.trim())
  const auGuest = depart && guest && distanceM(depart, guest) < 300
  return lieux.filter(l => l.actif && (l.categorie !== 'quartier' || mot) && (cat === 'recommande' ? l.recommande : !cat || l.categorie === cat) && (!mot || rang.has(l.id) || n(`${l.nom} ${l.adresse} ${l.note}`).includes(mot)))
    .map(l => { const droit = depart ? distanceM(depart, [l.latitude, l.longitude]) : null; 
      // distance_m = par la route depuis la Guest House la plus proche du lieu : vrai seulement si c'est celle d'où l'on part
      const ici = auGuest && l.distance_m != null, p = [l.latitude, l.longitude]
      return { ...l, droit, parRoute: ici && maisons.every(m => distanceM(guest, p) <= distanceM([m.latitude, m.longitude], p) + 1) } })
    .sort((a, b) => (mot ? (n(b.nom) === mot) - (n(a.nom) === mot) || place(a) - place(b) : 0) || (b.recommande - a.recommande) || ((a.droit ?? 0) - (b.droit ?? 0)))
}

/** Lieux à dessiner dans le cadre de la carte { s, n, o, e }. Au-delà de `max`, on en garde un sur k PARTOUT, jamais « les plus proches » :
 *  avant (24/12/2026), les 400 plus proches s'arrêtaient à 3,6 km et la carte semblait limitée à Cocody. */
export function dansLeCadre(lieux, c, max = 800, vu) {
  const l = lieux.filter(x => x.id === vu || (x.latitude >= c.s && x.latitude <= c.n && x.longitude >= c.o && x.longitude <= c.e))
  if (l.length <= max) return l
  const pas = l.length / max
  return l.filter((x, i) => x.id === vu || x.recommande || Math.floor(i / pas) !== Math.floor((i - 1) / pas))
}

/** Pastilles de la carte qui ne se recouvrent pas : les lieux consultés ou recommandés (avant) d'abord. Renvoie les identifiants
 *  dessinés en entier ; les autres restent de petits points. Grille : rapide même avec des centaines de lieux. */
export function placerPastilles(points, ecart) {
  const cases = new Map(), gardes = new Set(), cle = (x, y) => `${x}:${y}`
  ;[...points].sort((a, b) => b.avant - a.avant).forEach(p => {
    const cx = Math.floor(p.x / ecart), cy = Math.floor(p.y / ecart)
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if ((cases.get(cle(cx + i, cy + j)) || []).some(q => Math.hypot(q.x - p.x, q.y - p.y) < ecart)) return
    cases.set(cle(cx, cy), [...(cases.get(cle(cx, cy)) || []), p]); gardes.add(p.id)
  })
  return gardes
}
