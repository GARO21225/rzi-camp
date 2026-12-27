// Page restée ouverte pendant une mise à jour du serveur (27/12/2026, Edgar : « error loading dynamically imported module ») : ses
// morceaux d'écran portent les noms de l'ancienne version, qui n'existent plus. On recharge, UNE fois, et seulement si le serveur
// répond bien avec une autre version ; sinon (réseau coupé, serveur qui redémarre) l'écran dit son erreur et propose de réessayer.
import { confirmDialog } from '../toast'

const CLE = 'rzc_rechargement_version', PAUSE = 60 * 1000
export const erreurDeModule = e => /dynamically imported module|importing a module script failed|unable to preload css/i.test(String(e?.message || e || ''))

const entree = html => (String(html).match(/<script[^>]+src="([^"]*\/assets\/index-[^"]+\.js)"/) || [])[1]
/** Le serveur publie-t-il une autre version que celle de cette page ? */
export async function autreVersion() {
  const ici = [...document.querySelectorAll('script[src*="/assets/index-"]')].map(s => s.getAttribute('src'))[0]
  const r = await fetch('/index.html', { cache: 'no-store' })
  const la = r.ok ? entree(await r.text()) : null
  return !!(ici && la && new URL(ici, location.href).pathname !== new URL(la, location.href).pathname)
}

const recemment = () => { try { return Date.now() - Number(sessionStorage.getItem(CLE) || 0) < PAUSE } catch { return true } }
// Une fenêtre ouverte contient peut-être une saisie : on demande avant de recharger
const fenetreOuverte = () => !!document.querySelector('[role="dialog"][aria-modal="true"], div[style*="position: fixed"][style*="inset: 0"]')

export async function recharger(aller = () => location.reload()) {
  if (recemment() || !(await autreVersion().catch(() => false))) return false
  if (fenetreOuverte() && !await confirmDialog("L'application vient d'être mise à jour. Recharger la page maintenant ? Ce qui est en cours de saisie dans la fenêtre ouverte sera perdu.", { titre: 'Nouvelle version', danger: false })) return false
  try { sessionStorage.setItem(CLE, String(Date.now())) } catch { return false }      // sans mémoire, on risquerait de recharger sans fin
  aller()
  return true
}

let enCours = null
export function surveillerNouvelleVersion() {
  if (window.Capacitor?.isNativePlatform?.()) return      // appli installée : tous ses fichiers sont dans le téléphone
  window.addEventListener('vite:preloadError', () => { enCours = enCours || recharger().finally(() => { enCours = null }) })
}
