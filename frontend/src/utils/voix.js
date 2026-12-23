// Annonces vocales (07/12/2026, guidage SOS) : « Plus que 100 mètres, vers le nord-est ».
//  - navigateur et iPhone (WKWebView) : speechSynthesis du système ;
//  - appli Android : la WebView n'a pas speechSynthesis → module local Natif.parler()
//    (NatifPlugin.java, moteur de synthèse du téléphone). Une APK plus ancienne sans cette méthode :
//    l'appel échoue, on se tait (aucune erreur, les vibrations restent).
const CLE = 'rzc_voix_guidage'

export const voixActivee = () => { try { return localStorage.getItem(CLE) !== '0' } catch { return true } }
export const activerVoix = oui => { try { oui ? localStorage.removeItem(CLE) : localStorage.setItem(CLE, '0') } catch { /* ignoré */ } }

const androidNatif = () => {
  const C = typeof window !== 'undefined' ? window.Capacitor : null
  return !!(C?.isNativePlatform?.() && C.getPlatform?.() === 'android')
}
const web = () => typeof window !== 'undefined' && window.speechSynthesis && window.SpeechSynthesisUtterance

/** À appeler DANS un geste de l'utilisateur (clic) : iPhone n'autorise la voix qu'après un geste. */
export function debloquerVoix() {
  if (androidNatif() || !web()) return
  try {
    const u = new window.SpeechSynthesisUtterance(' ')
    u.volume = 0
    window.speechSynthesis.speak(u)
  } catch { /* ignoré */ }
}

/** Dit la phrase (remplace celle en cours). Renvoie false si rien ne peut parler ou si la voix est coupée. */
export async function parler(texte, langue = 'fr-FR') {
  if (!texte || !voixActivee()) return false
  if (androidNatif()) {
    try {
      const { Capacitor, registerPlugin } = await import('@capacitor/core')
      if (!Capacitor.isPluginAvailable('Natif')) return false
      await registerPlugin('Natif').parler({ texte })
      return true
    } catch { return false }
  }
  if (!web()) return false
  try {
    window.speechSynthesis.cancel()
    const u = new window.SpeechSynthesisUtterance(texte)
    u.lang = langue
    window.speechSynthesis.speak(u)
    return true
  } catch { return false }
}

export async function taire() {
  if (androidNatif()) {
    try { const { registerPlugin } = await import('@capacitor/core'); await registerPlugin('Natif').taire() } catch { /* ignoré */ }
    return
  }
  try { if (web()) window.speechSynthesis.cancel() } catch { /* ignoré */ }
}
