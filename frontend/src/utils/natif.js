// Fonctions propres à l'appli installée (Android / iOS) : vibrations, liens sitelife://,
// déverrouillage par empreinte / visage. Tout est sans effet dans le navigateur (PWA)
// et sur une ancienne APK qui n'a pas le module : chaque appel vérifie isPluginAvailable.
import { Capacitor } from '@capacitor/core'

export const estNatif = () => !!Capacitor?.isNativePlatform?.()
const dispo = nom => estNatif() && Capacitor.isPluginAvailable(nom)

/** Vibration courte : 'leger' (appui), 'succes', 'alerte' (SOS). Jamais bloquant. */
export async function vibrer(type = 'leger') {
  try {
    if (dispo('Haptics')) {
      const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics')
      if (type === 'succes') return await Haptics.notification({ type: NotificationType.Success })
      if (type === 'alerte') return await Haptics.notification({ type: NotificationType.Error })
      return await Haptics.impact({ style: ImpactStyle.Medium })
    }
    navigator.vibrate?.(type === 'alerte' ? [200, 80, 200] : 40)
  } catch { /* ignore */ }
}

/** sitelife://sos -> /sos ; sitelife://voyages/12 -> /voyages/12 ; lien https de l'appli -> son chemin. */
export function cheminDepuisLien(lien) {
  try {
    const u = new URL(lien)
    if (u.protocol === 'sitelife:') {
      const chemin = '/' + [u.host, u.pathname.replace(/^\/+/, '')].filter(Boolean).join('/')
      return chemin.replace(/\/+$/, '') || '/'
    }
    if (u.protocol === 'https:' && /roxgold-sitelife\.com$/.test(u.hostname)) return (u.pathname || '/') + u.search
  } catch { /* lien illisible */ }
  return null
}

/** Ouvre le bon écran quand l'appli est lancée / rappelée par un lien (raccourcis de l'icône). */
export async function ecouterLiens(naviguer) {
  if (!dispo('App')) return () => {}
  const { App } = await import('@capacitor/app')
  const aller = url => { const c = cheminDepuisLien(url); if (c) naviguer(c) }
  const lancement = await App.getLaunchUrl().catch(() => null)
  if (lancement?.url) aller(lancement.url)
  const h = await App.addListener('appUrlOpen', e => aller(e.url))
  return () => h.remove()
}

// ── Déverrouillage par empreinte / visage ───────────────────────────────────
const CLE_VERROU = 'rzc_verrou_bio'
export const verrouActive = () => { try { return localStorage.getItem(CLE_VERROU) === '1' } catch { return false } }
export const activerVerrou = oui => { try { oui ? localStorage.setItem(CLE_VERROU, '1') : localStorage.removeItem(CLE_VERROU) } catch { /* ignore */ } }

/** { disponible, type } : type = 'empreinte' | 'visage' | 'code' (code du téléphone seulement). */
export async function biometrie() {
  if (!dispo('BiometricAuthNative')) return { disponible: false }
  try {
    const { BiometricAuth, BiometryType } = await import('@aparajita/capacitor-biometric-auth')
    const r = await BiometricAuth.checkBiometry()
    if (!r.isAvailable && !r.deviceIsSecure) return { disponible: false }
    const visage = [BiometryType.faceId, BiometryType.faceAuthentication].includes(r.biometryType)
    return { disponible: true, type: r.isAvailable ? (visage ? 'visage' : 'empreinte') : 'code' }
  } catch { return { disponible: false } }
}

/** Demande l'empreinte / le visage (ou le code du téléphone en secours). true si réussi. */
export async function authentifier(raison = 'Déverrouiller SiteLife') {
  try {
    const { BiometricAuth } = await import('@aparajita/capacitor-biometric-auth')
    await BiometricAuth.authenticate({
      reason: raison, cancelTitle: 'Annuler', allowDeviceCredential: true,
      androidTitle: 'SiteLife', androidSubtitle: raison, iosFallbackTitle: 'Utiliser le code',
    })
    return true
  } catch { return false }
}
