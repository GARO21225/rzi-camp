import { API_BASE } from '../../../api'
// Accès API du Centre de Mobilité (fetch authentifié) — séparé de l'interface.
export const BASE = API_BASE
export const tok = () => localStorage.getItem('access_token') || ''
export const hdrs = () => ({ Authorization: `Bearer ${tok()}`, 'Content-Type': 'application/json' })
export const api = (path, opts) => fetch(`${BASE}${path}`, { headers: hdrs(), ...opts })

const json = (path) => api(path).then(r => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
})

// Un appel par ressource ; chaque échec est isolé (réponse partielle acceptée) et nommé.
const RESSOURCES = {
  voyages: '/api/voyages/?page_size=1000',
  stats: '/api/voyages/stats/',
  personnel: '/api/personnel/?page_size=5000&actif=true&droit_mobilite=true',
  rotations: '/api/voyages/rotations/',
  rappels: '/api/voyages/rappels_rotation/',
  flotte: '/api/vehicules-flotte/',
  retoursAnticipes: '/api/voyages/retours_anticipes/',
  demandesAOrganiser: '/api/voyages/demandes_a_organiser/',
  itineraires: '/api/itineraires-modeles/',
  demandesVoyageEnAttente: '/api/demandes/?type_demande=voyage&statut=en_attente&page_size=1000',
}

const LIBELLES = { voyages: 'voyages', stats: 'chiffres', personnel: 'personnel', rotations: 'convois', rappels: 'rappels', flotte: 'véhicules', retoursAnticipes: 'retours anticipés',
  demandesAOrganiser: 'demandes à organiser', itineraires: 'itinéraires', demandesVoyageEnAttente: 'demandes à valider' }
export const toutEnEchec = echecs => echecs.length === Object.keys(RESSOURCES).length
/** Ce qui manque, en clair. Tout manque = le serveur ne répond pas (souvent un redémarrage après une mise à jour). */
export const messageEchecs = echecs => (toutEnEchec(echecs)
  ? 'Le serveur ne répond pas. Il redémarre peut-être après une mise à jour. Nouvel essai automatique dans quelques secondes.'
  : `Pas encore à jour : ${echecs.map(e => LIBELLES[e] || e).join(', ')}. Les dernières valeurs connues sont affichées.`)

const liste = (v) => v?.results || v || []

// Normalisation de chaque ressource vers la forme utilisée par l'interface.
const NORMALISER = {
  voyages: liste,
  stats: (v) => v || {},
  personnel: liste,
  rotations: (v) => v?.rotations || [],
  rappels: (v) => (Array.isArray(v) ? v : []),
  flotte: liste,
  retoursAnticipes: (v) => (Array.isArray(v) ? v : []),
  demandesAOrganiser: (v) => v?.demandes_a_organiser || [],
  itineraires: liste,
  demandesVoyageEnAttente: liste,
}

/** Charge tout le Centre de Mobilité. Renvoie { donnees, echecs } (echecs = noms des ressources en erreur). */
export async function chargerCentreMobilite() {
  const noms = Object.keys(RESSOURCES)
  const res = await Promise.allSettled(noms.map(n => json(RESSOURCES[n])))
  const donnees = {}, echecs = []
  res.forEach((r, i) => {
    if (r.status === 'fulfilled') donnees[noms[i]] = NORMALISER[noms[i]](r.value)
    else echecs.push(noms[i])
  })
  return { donnees, echecs }
}
