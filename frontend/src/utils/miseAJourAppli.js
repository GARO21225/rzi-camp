// Mise à jour automatique de l'INTERFACE de l'application installée (Android / iOS), sans passer
// par le Play Store / l'App Store. Le serveur publie, à chaque déploiement (Dockerfile du frontend) :
//   /mobile/version.json  { version, url, sha256, natif_min }
//   /mobile/bundle-<version>.zip   (interface construite en mode mobile)
// L'appli télécharge une version PLUS RÉCENTE que la sienne en arrière-plan ; elle s'applique au
// prochain passage en arrière-plan ou redémarrage (CapacitorUpdater.next). Si la nouvelle interface
// ne démarre pas (notifyAppReady jamais appelé), le module revient seul à la précédente.
// Ce qui exige toujours une version Play Store : icône, nom, permissions, nouveaux modules natifs
// (voir natif-min.json).

const estNatif = () => !!window.Capacitor?.isNativePlatform?.()
/* global __BUNDLE_VERSION__ */
// Version de l'interface qui tourne en ce moment (injectée au build : vite.config.js)
export const VERSION_INTERFACE = typeof __BUNDLE_VERSION__ !== 'undefined' ? __BUNDLE_VERSION__ : '0'

let derniereVerif = 0
let enCours = false

/** À appeler le plus tôt possible au démarrage : confirme que cette interface fonctionne. */
export async function confirmerInterface() {
  if (!estNatif()) return
  try {
    const { CapacitorUpdater } = await import('@capgo/capacitor-updater')
    await CapacitorUpdater.notifyAppReady()
  } catch { /* module absent (ancienne appli) : rien à faire */ }
}

/** Cherche une interface plus récente sur le serveur et la prépare pour le prochain démarrage. */
export async function verifierMiseAJour(base = import.meta.env.VITE_API_URL || '') {
  if (!estNatif() || enCours || Date.now() - derniereVerif < 15 * 60 * 1000) return
  enCours = true
  derniereVerif = Date.now()
  try {
    const r = await fetch(`${base}/mobile/version.json`, { cache: 'no-store' })
    if (!r.ok) return
    const m = await r.json()
    // Versions = horodatages AAAAMMJJHHMMSS : on ne revient JAMAIS en arrière
    if (!m?.version || !m?.url || String(m.version) <= String(VERSION_INTERFACE)) return
    const { App } = await import('@capacitor/app')
    const info = await App.getInfo().catch(() => null)
    if (info && Number(info.build) < Number(m.natif_min || 0)) {   // appli trop ancienne : nouvelle APK nécessaire
      const { proposerNouvelleAppli } = await import('./appliAndroid')
      proposerNouvelleAppli()
      return
    }
    const { CapacitorUpdater } = await import('@capgo/capacitor-updater')
    const { bundles = [] } = await CapacitorUpdater.list()
    let b = bundles.find(x => x.version === String(m.version) && x.status !== 'error')
    if (!b) {
      const url = /^https?:/.test(m.url) ? m.url : `${base}${m.url}`
      b = await CapacitorUpdater.download({ url, version: String(m.version), ...(m.sha256 ? { checksum: m.sha256 } : {}) })
    }
    await CapacitorUpdater.next({ id: b.id })
    // Ménage : on ne garde que la version qui tourne et celle qui vient d'être préparée
    const { bundle: actuel } = await CapacitorUpdater.current()
    for (const x of bundles) {
      if (x.id !== b.id && x.id !== actuel?.id && x.id !== 'builtin') CapacitorUpdater.delete({ id: x.id }).catch(() => {})
    }
  } catch { /* réseau absent, serveur pas encore à jour… : on réessaiera au prochain retour dans l'appli */ }
  finally { enCours = false }
}

/** Vérifie au démarrage puis à chaque retour au premier plan (au plus toutes les 15 min). */
export async function demarrerMisesAJour() {
  if (!estNatif()) return
  setTimeout(() => verifierMiseAJour(), 4000)
  try {
    const { App } = await import('@capacitor/app')
    App.addListener('resume', () => verifierMiseAJour())
  } catch { /* ignore */ }
}
