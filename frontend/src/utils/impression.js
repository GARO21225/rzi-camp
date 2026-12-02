// Impression d'un rapport SEUL.
//
// window.print() dans l'application imprimait toute la page (menu, en-tête,
// barre du bas) et le navigateur ajoutait en marge l'adresse du serveur
// (IP), la date et le titre. Ici le rapport est imprimé depuis un cadre
// invisible qui ne contient QUE le rapport, avec des marges de page à zéro :
// le navigateur n'a plus de place pour ses en-têtes/pieds (adresse IP).
// Les marges réelles sont recréées par un padding répété sur chaque page.

const CSS_IMPRESSION = `
@page { size: A4; margin: 0; }
@media print {
  html, body { margin: 0 !important; background: #fff !important; }
  body {
    padding: 12mm 12mm 14mm !important;
    -webkit-box-decoration-break: clone; box-decoration-break: clone;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .no-print { display: none !important; }
}`

/** Retire tout ce qui pourrait EXÉCUTER du code : le document est écrit dans un cadre (ou un onglet)
 *  de la même origine que l'appli, donc un nom saisi par un résident contenant « <img onerror=…> »
 *  ou « <script> » (formulaire d'induction, ville d'un voyage…) aurait tourné avec la session de
 *  l'admin qui imprime. Les impressions n'ont jamais besoin de script : rien d'utile n'est perdu. */
export function nettoyerHtml(html) {
  try {
    const complet = /<html[\s>]/i.test(html)
    const d = new DOMParser().parseFromString(complet ? html : `<body>${html}</body>`, 'text/html')
    d.querySelectorAll('script, iframe, object, embed, frame, frameset, base, meta[http-equiv]').forEach(n => n.remove())
    d.querySelectorAll('*').forEach(el => {
      for (const a of [...el.attributes]) {
        // eslint-disable-next-line no-control-regex -- voulu : « java\tscript: » doit être reconnu
        const nom = a.name.toLowerCase(), val = (a.value || '').replace(/[\s\u0000-\u001f]/g, '').toLowerCase()
        if (nom.startsWith('on') || ((nom === 'href' || nom === 'src' || nom === 'xlink:href' || nom === 'action' || nom === 'formaction')
            && (val.startsWith('javascript:') || val.startsWith('vbscript:') || (val.startsWith('data:') && !val.startsWith('data:image/'))))) {
          el.removeAttribute(a.name)
        }
      }
    })
    return complet ? '<!DOCTYPE html>' + d.documentElement.outerHTML : d.body.innerHTML
  } catch {
    return String(html).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=/gi, ' data-x=')
  }
}

/** Ajoute à un document HTML les règles d'impression (pas d'adresse IP en marge). */
// Script ÉCRIT PAR L'APPLI (jamais issu des données) : rebranche les boutons « Imprimer » / « Fermer »
// des aperçus (leurs onclick ont été retirés par nettoyerHtml) et l'impression automatique demandée
// par l'aperçu d'origine — seulement dans un onglet, pas dans le cadre caché (qui imprime déjà).
const scriptBoutons = (auto) => `<script>(function(){
  function brancher(){document.querySelectorAll('button').forEach(function(b){var t=(b.textContent||'').toLowerCase();
    if(t.indexOf('imprimer')>=0||t.indexOf('pdf')>=0){b.addEventListener('click',function(){window.print()})}
    else if(t.indexOf('fermer')>=0){b.addEventListener('click',function(){window.close()})}});
    ${auto ? "if(window.top===window){setTimeout(function(){window.print()},400)}" : ''}}
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',brancher)}else{brancher()}})()</script>`

export function documentComplet(html, titre) {
  const auto = /<script[^>]*>[^<]*window\.print\(\)/i.test(String(html))
  html = nettoyerHtml(html)
  titre = String(titre || '').replace(/[<>&]/g, '')
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, scriptBoutons(auto) + '</body>') : html + scriptBoutons(auto)
  const style = `<style>${CSS_IMPRESSION}</style>`
  if (/<html[\s>]/i.test(html)) {
    let doc = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : html.replace(/<body/i, `<head>${style}</head><body`)
    if (titre) doc = doc.replace(/<title>[\s\S]*?<\/title>/i, `<title>${titre}</title>`)
    return doc
  }
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${titre || 'Rapport'}</title>`
    + `<style>body{font-family:Inter,Arial,sans-serif;color:#0f172a}</style>${style}</head><body>${html}</body></html>`
}

// Application installée (Capacitor) : window.print() ne fait rien dans la WebView
// Android/iOS — le bouton 🖨️ restait sans effet. Le plugin natif « Impression »
// (android/.../ImpressionPlugin.java, ios/App/App/SceneDelegate.swift) ouvre la
// fenêtre d'impression du téléphone (imprimante ou enregistrement en PDF).
export const estNatif = () => !!window.Capacitor?.isNativePlatform?.()
async function imprimerNatif(html, titre) {
  const { registerPlugin } = await import('@capacitor/core')
  return registerPlugin('Impression').imprimer({ html: documentComplet(html, titre), titre: titre || 'Rapport' })
}

/** Imprime un document HTML (complet ou fragment) sans le reste de l'application. */
export function imprimerHtml(html, titre) {
  if (estNatif() && window.Capacitor?.isPluginAvailable?.('Impression')) {
    imprimerNatif(html, titre).catch(() => imprimerDansCadre(html, titre))
    return
  }
  imprimerDansCadre(html, titre)
}

function imprimerDansCadre(html, titre) {
  const cadre = document.createElement('iframe')
  cadre.setAttribute('aria-hidden', 'true')
  Object.assign(cadre.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' })
  document.body.appendChild(cadre)
  const doc = cadre.contentDocument
  doc.open(); doc.write(documentComplet(html, titre)); doc.close()
  let lance = false
  const lancer = () => {
    if (lance) return
    lance = true
    try { cadre.contentWindow.focus(); cadre.contentWindow.print() } catch { /* ignore */ }
    setTimeout(() => cadre.remove(), 60000)
  }
  // Laisse le temps aux images (photos, logos) de se charger.
  const imgs = [...doc.images].filter(i => !i.complete)
  if (!imgs.length) setTimeout(lancer, 250)
  else {
    let reste = imgs.length
    const fin = () => { if (--reste === 0) setTimeout(lancer, 100) }
    imgs.forEach(i => { i.onload = fin; i.onerror = fin })
    setTimeout(lancer, 4000)
  }
}

/** Imprime un élément affiché à l'écran (avec les styles de l'application). */
export function imprimerElement(el, titre) {
  if (!el) return
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map(n => n.outerHTML).join('')
  imprimerHtml(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${titre || 'Rapport'}</title>${styles}</head>`
    + `<body style="background:#fff">${el.outerHTML}</body></html>`, titre)
}

/** Aperçu dans un nouvel onglet (navigateur) ; dans l'application installée,
 *  où les nouveaux onglets ne s'ouvrent pas, ouvre directement l'impression.
 *  `imprimer` : lancer aussi l'impression dans l'onglet d'aperçu. */
export function ouvrirApercu(html, titre, { imprimer = false } = {}) {
  if (estNatif()) return imprimerHtml(html, titre)
  const w = window.open('', '_blank')
  if (!w) return imprimerHtml(html, titre)   // fenêtres bloquées : impression directe
  w.document.write(documentComplet(html, titre)); w.document.close()
  if (imprimer) w.onload = () => { w.focus(); w.print() }
}
