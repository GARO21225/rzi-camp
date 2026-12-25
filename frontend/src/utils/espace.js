// Espace de travail : « camp » ou « guesthouse » (23/12/2026, Edgar : « quand je me connecte en tant que super
// admin je n'arrive pas à faire la différence entre le camp et la guest »). Le Super Admin bascule en haut de
// l'écran ; menu, accueil, couleurs ET données suivent (en-tête X-Espace lu par accounts/perimetres.py).
// L'Admin Guest House est toujours dans l'espace Guest House ; tous les autres comptes dans l'espace Camp.
import { isAdminUser } from '../constants/roleNav'

export const CLE_ESPACE = 'rzc_espace'
export const PAGES_GUEST_HOUSE = ['/guesthouse', '/warehouse', '/parcours', '/planning', '/expatries']

export function estSuperAdmin(user) {
  if (!isAdminUser(user)) return false
  return typeof user?.profile?.super_admin === 'boolean' ? user.profile.super_admin : user?.profile?.role !== 'admin_camp'
}

export const lireEspace = () => { try { return localStorage.getItem(CLE_ESPACE) === 'guesthouse' ? 'guesthouse' : 'camp' } catch { return 'camp' } }

/** Espace réellement affiché pour ce compte. */
export function espaceDe(user, choix) {
  if (user?.profile?.role === 'admin_guesthouse' && !isAdminUser(user)) return 'guesthouse'
  return estSuperAdmin(user) && choix === 'guesthouse' ? 'guesthouse' : 'camp'
}

/** Espace qui contient cette page pour un Super Admin, ou null si elle existe dans les deux (on reste où l'on est). */
export function espaceDeLaPage(chemin, espace, autoriseeCamp, autoriseeGH) {
  if (PAGES_GUEST_HOUSE.some(p => chemin === p || chemin.startsWith(p + '/'))) return 'guesthouse'
  if (espace === 'guesthouse' && !autoriseeGH && autoriseeCamp) return 'camp'
  return null
}

/** En-tête envoyé à l'API (Super Admin seulement ; le serveur l'ignore pour tout autre compte). */
export function enteteEspace() {
  try {
    const u = JSON.parse(localStorage.getItem('rzc_user') || 'null')
    return estSuperAdmin(u) ? { 'X-Espace': lireEspace() } : {}
  } catch { return {} }
}

/** Les écrans qui appellent fetch() directement envoient aussi l'en-tête, vers NOTRE API uniquement. */
export const DELAI_LECTURE = 45000
/** renouveler : () => nouveau jeton. Un écran en fetch() renouvelle sa session comme axios au lieu d'échouer après 24 h. */
export function installerEspaceFetch(baseApi, renouveler) {
  const origine = window.fetch.bind(window)
  window.fetch = (cible, options = {}) => {
    const url = typeof cible === 'string' ? cible : cible instanceof URL ? cible.href : null
    const versApi = url && (url.startsWith('/api/') || (baseApi && url.startsWith(`${baseApi}/api/`)))
    const ent = options.headers
    if (!versApi || ent instanceof Headers || Array.isArray(ent) || !ent?.Authorization) return origine(cible, options)
    const envoi = { ...options, headers: { ...ent, ...enteteEspace() } }
    // Lecture sans réponse (réseau du camp qui se coupe) : abandonnée après 45 s, l'écran dit son erreur au lieu de tourner sans fin.
    // Jamais pour un envoi : abandonné chez nous, il a pu être enregistré par le serveur.
    const avecSession = async envoyer => {
      const r = await envoyer(envoi)
      if (r?.status !== 401 || !renouveler) return r
      const jeton = await renouveler().catch(() => null)      // 401 = rien n'a été fait par le serveur : on peut renvoyer, même un enregistrement
      return jeton ? envoyer({ ...envoi, headers: { ...envoi.headers, Authorization: `Bearer ${jeton}` } }) : r
    }
    if (options.signal || (options.method || 'GET').toUpperCase() !== 'GET') return avecSession(e => origine(cible, e))
    const arret = new AbortController(), minuterie = setTimeout(() => arret.abort(), DELAI_LECTURE)
    return avecSession(e => origine(cible, { ...e, signal: arret.signal })).finally(() => clearTimeout(minuterie))
  }
}
