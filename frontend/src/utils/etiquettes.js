// Feuille A4 d'étiquettes QR du warehouse (articles et objets suivis à l'unité) : [{ code, designation, qr }] → impression.
import { imprimerHtml } from './impression'

export const html = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
export function feuilleEtiquettes(l) {
  imprimerHtml(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Étiquettes</title><style>body{font:11px Arial,sans-serif;margin:10mm;color:#000}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:4mm}.e{border:1px solid #999;border-radius:2mm;padding:2mm;text-align:center;break-inside:avoid}.e img{width:26mm;height:26mm}.e b{display:block;font-size:13px}.e span{display:block;overflow-wrap:anywhere}</style></head><body><div class="g">${l.map(e => `<div class="e"><img src="data:image/png;base64,${e.qr}" alt=""><b>${html(e.code)}</b><span>${html(e.designation)}</span></div>`).join('')}</div></body></html>`)
}
