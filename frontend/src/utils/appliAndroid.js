// Distribution directe de l'appli Android (sans Play Store). Ce lien pointe TOUJOURS vers la dernière version.
// Adresse de NOTRE serveur (le serveur récupère l'APK publiée et la sert sous le nom SiteLife.apk) :
// la provenance (GitHub) n'apparaît jamais dans le lien partagé au personnel.
const SERVEUR = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '')
export const URL_APK_ANDROID = `${SERVEUR}/telecharger/android`

const CLE = 'rzc_nouvelle_appli_proposee'
let proposeeEnMemoire = 0   // si le stockage du navigateur est indisponible

/** Navigateur Android (pas l'appli installée) : on peut proposer de télécharger l'appli. */
export function estNavigateurAndroid() {
  if (window.Capacitor?.isNativePlatform?.()) return false
  return /Android/i.test(navigator.userAgent || '')
}

/** Appli Android installée trop ancienne pour la nouvelle interface : propose (au plus 1 fois / jour)
 *  de télécharger la nouvelle version. Dans l'appli, ouvrir une adresse externe ouvre le navigateur
 *  du téléphone, qui télécharge l'APK ; l'installer par-dessus garde les données (même signature). */
export function proposerNouvelleAppli() {
  if (window.Capacitor?.getPlatform?.() !== 'android') return false
  let derniere = proposeeEnMemoire
  try { derniere = Math.max(derniere, Number(localStorage.getItem(CLE)) || 0) } catch { /* stockage indisponible */ }
  if (Date.now() - derniere < 24 * 3600 * 1000) return false
  proposeeEnMemoire = Date.now()
  try { localStorage.setItem(CLE, String(Date.now())) } catch { /* ignore */ }
  if (window.confirm('Une nouvelle version de l\'application SiteLife est disponible.\n\nLa télécharger maintenant ? (Installez-la par-dessus : vos données sont conservées.)')) {
    window.location.href = URL_APK_ANDROID
    return true
  }
  return false
}
