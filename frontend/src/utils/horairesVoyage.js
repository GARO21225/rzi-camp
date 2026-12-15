// Heure d'arrivée estimée d'un voyage d'expatrié — même calcul que backend/guesthouse/horaires.py
// (aperçu immédiat dans le formulaire ; la valeur qui fait foi est celle du serveur).
// Uniquement si date, heure d'embarquement, fuseau de départ et durée sont connus : rien n'est deviné.

export const FUSEAU_CAMP = 'Africa/Abidjan'

export const FUSEAUX_COURANTS = [
  ['Africa/Abidjan', "Côte d'Ivoire, Burkina, Ghana, Mali, Sénégal (UTC+0)"],
  ['Europe/London', 'Royaume-Uni'],
  ['Europe/Paris', 'France, Belgique, Suisse'],
  ['Africa/Lagos', 'Nigeria, Cameroun (UTC+1)'],
  ['Africa/Johannesburg', 'Afrique du Sud (UTC+2)'],
  ['Africa/Casablanca', 'Maroc'],
  ['Asia/Dubai', 'Émirats (UTC+4)'],
  ['America/Toronto', 'Canada Est'],
  ['America/Vancouver', 'Canada Ouest'],
  ['Australia/Perth', 'Australie Ouest (UTC+8)'],
  ['Australia/Sydney', 'Australie Est'],
]

// Décalage (minutes) du fuseau `tz` à l'instant UTC `ms`
function decalage(tz, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]))
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
  return Math.round((local - ms) / 60000)
}

function fuseauValide(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return !!tz } catch { return false }
}

// → { camp: {date:'AAAA-MM-JJ', heure:'HH:MM'}, depart: {...}, decalageH } ou null
export function arriveeEstimee(date, heure, fuseau, dureeMin, fuseauCamp = FUSEAU_CAMP) {
  const duree = Number(dureeMin)
  if (!date || !heure || !fuseau || !(duree > 0) || duree > 72 * 60 || !fuseauValide(fuseau)) return null
  const [a, m, j] = String(date).split('-').map(Number)
  const [h, mi] = String(heure).split(':').map(Number)
  if (![a, m, j, h, mi].every(Number.isFinite)) return null
  // Heure murale du lieu de départ → instant UTC (deux passes pour les changements d'heure)
  const mural = Date.UTC(a, m - 1, j, h, mi)
  let utc = mural - decalage(fuseau, mural) * 60000
  utc = mural - decalage(fuseau, utc) * 60000
  const arrivee = utc + duree * 60000
  const vers = tz => {
    const d = new Date(arrivee + decalage(tz, arrivee) * 60000)
    return { date: d.toISOString().slice(0, 10), heure: d.toISOString().slice(11, 16) }
  }
  return { camp: vers(fuseauCamp), depart: vers(fuseau), decalageH: (decalage(fuseauCamp, arrivee) - decalage(fuseau, utc)) / 60 }
}
