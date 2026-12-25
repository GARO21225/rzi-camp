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

// État de la dernière vérification (affiché dans Mon compte → Sécurité) : plus d'échec silencieux.
export const journalMaj = { etape: 'non_verifiee', detail: '', serveur: '', date: '' }
const noter = (etape, detail = '') => { journalMaj.etape = etape; journalMaj.detail = String(detail || ''); journalMaj.date = new Date().toLocaleTimeString('fr-FR') }

/** À appeler le plus tôt possible au démarrage : confirme que cette interface fonctionne. */
export async function confirmerInterface() {
  if (!estNatif()) return
  try {
    const { CapacitorUpdater } = await import('@capgo/capacitor-updater')
    await CapacitorUpdater.notifyAppReady()
  } catch { /* module absent (ancienne appli) : rien à faire */ }
}

/** Cherche une interface plus récente sur le serveur et la prépare pour le prochain démarrage. */
export async function verifierMiseAJour(base = import.meta.env.VITE_API_URL || '', { force = false } = {}) {
  if (!estNatif() || enCours || (!force && Date.now() - derniereVerif < 15 * 60 * 1000)) return
  enCours = true
  derniereVerif = Date.now()
  try {
    noter('verification')
    const r = await fetch(`${base}/mobile/version.json`, { cache: 'no-store' })
    if (!r.ok) { noter('erreur', `version.json : HTTP ${r.status}`); return }
    const m = await r.json()
    journalMaj.serveur = String(m?.version || '')
    // Versions = horodatages AAAAMMJJHHMMSS : on ne revient JAMAIS en arrière
    if (!m?.version || !m?.url || String(m.version) <= String(VERSION_INTERFACE)) { noter('a_jour'); return }
    const { App } = await import('@capacitor/app')
    const info = await App.getInfo().catch(() => null)
    if (info && Number(info.build) < Number(m.natif_min || 0)) {   // appli trop ancienne : nouvelle APK nécessaire
      const { proposerNouvelleAppli } = await import('./appliAndroid')
      await proposerNouvelleAppli()
      return
    }
    const { CapacitorUpdater } = await import('@capgo/capacitor-updater')
    const { bundles = [] } = await CapacitorUpdater.list()
    let b = bundles.find(x => x.version === String(m.version) && x.status !== 'error')
    if (!b) {
      noter('telechargement')
      const url = /^https?:/.test(m.url) ? m.url : `${base}${m.url}`
      b = await CapacitorUpdater.download({ url, version: String(m.version), ...(m.sha256 ? { checksum: m.sha256 } : {}) })
    }
    await CapacitorUpdater.next({ id: b.id })
    noter('prete')
    // Ménage : on ne garde que la version qui tourne et celle qui vient d'être préparée
    const { bundle: actuel } = await CapacitorUpdater.current()
    for (const x of bundles) {
      if (x.id !== b.id && x.id !== actuel?.id && x.id !== 'builtin') CapacitorUpdater.delete({ id: x.id }).catch(() => {})
    }
  } catch (e) { noter('erreur', e?.message || e) /* on réessaiera au prochain retour dans l'appli */ }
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

/** Applique tout de suite une interface déjà téléchargée (bouton « Installer maintenant »). */
export async function appliquerMaintenant() {
  const { CapacitorUpdater } = await import('@capgo/capacitor-updater')
  const { bundles = [] } = await CapacitorUpdater.list()
  const b = bundles.filter(x => x.id !== 'builtin' && x.status !== 'error').sort((a, c) => String(c.version).localeCompare(String(a.version)))[0]
  if (b && String(b.version) > String(VERSION_INTERFACE)) await CapacitorUpdater.set({ id: b.id })
}

export const LIBELLES_MAJ = {
  non_verifiee: 'Pas encore vérifiée',
  verification: 'Vérification en cours…',
  a_jour: '✅ Interface à jour',
  telechargement: 'Téléchargement de la nouvelle version…',
  prete: '✅ Nouvelle version prête : fermez et rouvrez l\'appli (ou « Installer maintenant »)',
  erreur: '❌ Échec de la vérification',
}
