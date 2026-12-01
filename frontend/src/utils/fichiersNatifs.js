// Téléchargements dans l'APPLICATION INSTALLÉE (Android / iOS).
// Une trentaine d'écrans exportent un fichier avec un lien <a download href="blob:…"> ou
// window.open(url_d_export) : dans la WebView de l'appli, ni l'un ni l'autre ne fait rien.
// Plutôt que de modifier chaque écran, on intercepte ces deux mécanismes UNE fois au démarrage :
// le fichier est écrit dans le cache de l'appli puis proposé via le menu « Partager » du téléphone
// (Enregistrer dans Fichiers / Drive, WhatsApp, e-mail…). Sans effet dans le navigateur (PWA).
// Modules natifs requis : @capacitor/filesystem + @capacitor/share (absents d'une APK trop ancienne :
// rien n'est intercepté, comportement inchangé).

const estNatif = () => !!window.Capacitor?.isNativePlatform?.()
const disponible = () => ['Filesystem', 'Share'].every(p => window.Capacitor?.isPluginAvailable?.(p))

const enBase64 = (blob) => new Promise((ok, ko) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] || '')
  r.onerror = ko
  r.readAsDataURL(blob)
})

/** Écrit le fichier dans le cache de l'appli et ouvre le menu « Partager » du téléphone. */
export async function partagerFichier(blob, nom) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const { Share } = await import('@capacitor/share')
  const propre = String(nom || 'fichier').replace(/[\\/:*?"<>|]+/g, '_')
  const { uri } = await Filesystem.writeFile({ path: propre, data: await enBase64(blob), directory: Directory.Cache })
  await Share.share({ title: propre, files: [uri], dialogTitle: 'Enregistrer ou envoyer' })
}

const nomDepuisUrl = (url, type) => {
  try {
    const n = decodeURIComponent(new URL(url, window.location.href).pathname.split('/').filter(Boolean).pop() || '')
    if (/\.[a-z0-9]{2,5}$/i.test(n)) return n
  } catch { /* ignore */ }
  const ext = /pdf/.test(type) ? 'pdf' : /csv/.test(type) ? 'csv' : /json/.test(type) ? 'json' : /image\//.test(type) ? type.split('/')[1] : /html/.test(type) ? 'html' : 'txt'
  return `export_${new Date().toISOString().slice(0, 10)}.${ext}`
}

// Fichiers créés par l'interface (URL.createObjectURL), gardés 60 s : plusieurs écrans appellent
// URL.revokeObjectURL juste après a.click(), avant que le partage (asynchrone) ait pu les lire.
const blobsRecents = new Map()

async function recupererEtPartager(url, nom) {
  if (blobsRecents.has(url)) {
    const blob = blobsRecents.get(url)
    return partagerFichier(blob, nom || nomDepuisUrl(url, blob.type))
  }
  const r = await fetch(url)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const blob = await r.blob()
  const dispo = r.headers.get('content-disposition') || ''
  const m = dispo.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
  await partagerFichier(blob, nom || (m && decodeURIComponent(m[1])) || nomDepuisUrl(url, blob.type))
}

const avertir = async (e) => {
  try { const { toast } = await import('../toast'); toast.error(`Fichier non disponible : ${e?.message || e}`) } catch { /* ignore */ }
}

let installe = false
export function installerTelechargementsNatifs() {
  if (installe || !estNatif() || !disponible()) return
  installe = true

  const creerOrigine = URL.createObjectURL.bind(URL)
  URL.createObjectURL = (obj) => {
    const url = creerOrigine(obj)
    if (obj instanceof Blob) { blobsRecents.set(url, obj); setTimeout(() => blobsRecents.delete(url), 60000) }
    return url
  }

  // 1) <a download href="blob:|data:"> … a.click()
  const clicOrigine = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    const href = this.getAttribute('href') || ''
    if (this.hasAttribute('download') && /^(blob:|data:)/.test(href)) {
      recupererEtPartager(this.href, this.getAttribute('download') || undefined).catch(avertir)
      return
    }
    return clicOrigine.call(this)
  }
  // Même chose pour un vrai toucher sur un lien <a download> affiché à l'écran
  document.addEventListener('click', (e) => {
    const a = e.target?.closest?.('a[download]')
    if (!a || !/^(blob:|data:)/.test(a.getAttribute('href') || '')) return
    e.preventDefault()
    recupererEtPartager(a.href, a.getAttribute('download') || undefined).catch(avertir)
  }, true)

  // 2) window.open(url_d_export | data:image…) : pas de nouvel onglet dans l'appli
  const ouvrirOrigine = window.open.bind(window)
  window.open = function (url, ...reste) {
    const u = String(url || '')
    const api = import.meta.env.VITE_API_URL || ''
    if (/^(blob:|data:)/.test(u) || (api && u.startsWith(api) && /\/api\//.test(u))) {
      recupererEtPartager(u).catch(avertir)
      return null
    }
    return ouvrirOrigine(url, ...reste)
  }
}
