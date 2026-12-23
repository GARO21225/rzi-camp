// Géolocalisation du chauffeur : états, erreurs et lecture de position — sans jamais supposer une autorisation.
export const LIBELLE_GPS = {
  non_autorisee: 'Localisation non autorisée',
  requise: 'Autorisation de localisation requise',
  autorisee: 'Localisation autorisée',
  recherche: 'Recherche de la position GPS…',
  active: 'Position GPS active',
  erreur: 'Erreur de géolocalisation',
}

/** Environnement : null si OK, sinon { code, message }. */
export function verifierEnvironnement(win = window, nav = navigator) {
  if (!win.isSecureContext) return { code: 'non_securise', message: "Connexion non sécurisée : la localisation exige HTTPS. Ouvrez l'application via son adresse officielle (https://…), pas une adresse IP." }
  if (!nav.geolocation) return { code: 'absent', message: "Ce téléphone ou ce navigateur ne fournit pas de géolocalisation." }
  return null
}

export function messageErreur(code, aide = '') {
  switch (code) {
    case 'refuse': return `Localisation refusée. ${aide}`.trim()
    case 'delai': return "Délai dépassé : aucune position reçue. Sortez à l'air libre, vérifiez que le GPS du téléphone est activé, puis réessayez."
    case 'indisponible': return "Position indisponible : le GPS n'a pas pu déterminer votre position. Activez la localisation du téléphone (mode précision élevée) et réessayez."
    default: return 'Erreur de géolocalisation. Réessayez.'
  }
}

const CODES = { 1: 'refuse', 2: 'indisponible', 3: 'delai' }

/** Demande une position réelle. Résout toujours : { ok:true, coords, horodatage } ou { ok:false, code }.
 *  Le GPS précis ne répond souvent pas à l'intérieur : au bout de `secours` ms, on demande AUSSI la position approchée
 *  (Wi-Fi, réseau mobile) et on garde la première réponse. Échec seulement si les deux échouent. */
export function demanderPosition({ timeout = 15000, maximumAge = 0, secours = 4000 } = {}, nav = navigator, win = window) {
  const env = verifierEnvironnement(win, nav)
  if (env) return Promise.resolve({ ok: false, code: env.code })
  return new Promise(resolve => {
    let fini = false, approcheeLancee = false, echecs = 0, minuteur = null
    const rendre = r => { if (!fini) { fini = true; clearTimeout(minuteur); resolve(r) } }
    const lire = options => nav.geolocation.getCurrentPosition(
      p => rendre({ ok: true, coords: p.coords, horodatage: p.timestamp || Date.now() }),
      e => {
        const code = CODES[e?.code] || 'erreur'
        echecs += 1
        if (code === 'refuse' || echecs === 2) rendre({ ok: false, code })
        else approchee()
      }, options)
    const approchee = () => {
      if (fini || approcheeLancee) return
      approcheeLancee = true
      lire({ enableHighAccuracy: false, timeout: Math.max(8000, timeout - secours), maximumAge: Math.max(maximumAge, 60000) })
    }
    minuteur = setTimeout(approchee, secours)
    lire({ enableHighAccuracy: true, timeout, maximumAge })
  })
}

/** Où redonner l'autorisation, selon le téléphone. */
export function messageLocalisationRefusee() {
  const ua = navigator.userAgent || ''
  const natif = !!window.Capacitor?.isNativePlatform?.()
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)   // iPad récent
  // Pas d'appli iPhone publiée : Safari ou l'icône posée sur l'écran d'accueil, qui dépend des réglages de Safari
  if (ios && !natif) return "Localisation refusée. Sur l'iPhone : Réglages → Confidentialité et sécurité → Service de localisation (activé) → Sites web Safari → « Lorsque l'app est active ». Puis Réglages → Safari → Position → « Autoriser ». Revenez ici et touchez « Réessayer »."
  if (natif || window.matchMedia?.('(display-mode: standalone)').matches) {
    return ios
      ? "Localisation refusée. Ouvrez Réglages → Confidentialité → Service de localisation → Roxgold SiteLife → « Pendant l'utilisation », puis revenez ici et touchez « Réessayer »."
      : "Localisation refusée. Ouvrez Paramètres Android → Applications → Roxgold SiteLife → Autorisations → Position → « Autoriser », puis revenez ici et touchez « Réessayer ». (Si l'option n'existe pas, l'application doit être mise à jour.)"
  }
  return "Localisation refusée. Touchez le cadenas à côté de l'adresse → Autorisations → Position → Autoriser, puis « Réessayer »."
}

/** Statut affiché. `permission` = 'granted'|'denied'|'prompt'|null (Permissions API, absente sur certains mobiles). */
export function statutGps({ permission, position, enRecherche, erreur }) {
  if (position) return 'active'
  if (enRecherche) return 'recherche'
  if (erreur) return erreur === 'refuse' ? 'non_autorisee' : 'erreur'
  if (permission === 'denied') return 'non_autorisee'
  if (permission === 'granted') return 'autorisee'
  return 'requise'
}

/** Vrai si la position est assez récente (en ms) pour autoriser un départ. */
export const positionFraiche = (position, maintenant = Date.now(), maxMs = 60000) =>
  !!position && Number.isFinite(position.lat) && Number.isFinite(position.lng) && maintenant - position.t <= maxMs

/** Enregistre un Blob reçu du serveur sous `nom` (téléchargement navigateur / WebView). */
export function sauverBlob(blob, nom) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = nom
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
