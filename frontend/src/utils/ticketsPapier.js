// Tickets papier d'un évènement (02/12/2026) : planche A4 ordinaire, 15 tickets par page (3 × 5),
// traits pointillés pour le découpage. Lisible aussi en noir et blanc : chaque catégorie a son
// propre bandeau (plein noir / blanc encadré / gris) en plus de son nom en gros.
import { esc } from './html'

export const CATEGORIES_TICKETS = [
  { cle: 'alcool', label: 'Alcool', icone: '🍺', fond: '#111827', texte: '#fff', bord: '#111827' },
  { cle: 'sucrerie', label: 'Sucrerie', icone: '🥤', fond: '#fff', texte: '#111827', bord: '#111827' },
  { cle: 'alcool_sucrerie', label: 'Alcool + Sucrerie', icone: '🍺🥤', fond: '#9ca3af', texte: '#111827', bord: '#4b5563' },
]
export const TICKETS_PAR_PAGE = 15

const cat = (cle) => CATEGORIES_TICKETS.find(c => c.cle === cle) || { label: cle || 'Invité', icone: '🎫', fond: '#fff', texte: '#111827', bord: '#111827' }
export const numeroTicket = (n) => String(n ?? '').padStart(4, '0')

function dateEvt(evt) {
  if (!evt?.date_debut) return ''
  const d = new Date(evt.date_debut)
  if (isNaN(d)) return ''
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
    + ' · ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
}

function ticket(t, evt) {
  const c = cat(t.categorie)
  return `<div class="tk">
  <div class="bd" style="background:${c.fond};color:${c.texte};border-bottom:1.5px solid ${c.bord};font-size:${c.label.length > 10 ? 10.5 : 13}pt">${c.icone} ${esc(c.label.toUpperCase())}</div>
  <div class="cp">
    <img class="qr" src="data:image/svg+xml;base64,${t.qr || ''}" alt="">
    <div class="tx">
      <div class="ti">${esc(evt?.titre)}</div>
      <div class="dt">${esc(dateEvt(evt))}</div>
      ${evt?.lieu ? `<div class="dt">📍 ${esc(evt.lieu)}</div>` : ''}
      ${t.nom ? `<div class="nm">${esc(t.nom)}</div>${t.societe ? `<div class="dt">${esc(t.societe)}</div>` : ''}` : `<div class="no">N° ${esc(numeroTicket(t.numero))}</div>`}
    </div>
  </div>
  <div class="pd">Usage unique · à présenter à l'entrée</div>
</div>`
}

/** Document HTML complet à passer à imprimerHtml(). */
export function planchesTickets(tickets, evt) {
  const pages = []
  for (let i = 0; i < tickets.length; i += TICKETS_PAR_PAGE) pages.push(tickets.slice(i, i + TICKETS_PAR_PAGE))
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Tickets — ${esc(evt?.titre)}</title><style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111827; }
  .pg { display: grid; grid-template-columns: repeat(3, 62mm); grid-auto-rows: 53mm; width: 186mm; margin: 0 auto; }
  .pg + .pg { break-before: page; page-break-before: always; }
  .tk { border: 1px dashed #6b7280; display: flex; flex-direction: column; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
  .bd { font-weight: 900; font-size: 13pt; text-align: center; padding: 2.2mm 1mm; letter-spacing: .3px;
        -webkit-print-color-adjust: exact; print-color-adjust: exact; white-space: nowrap; overflow: hidden; }
  .cp { flex: 1; display: flex; gap: 2.5mm; padding: 2mm 2.5mm 0; align-items: center; min-height: 0; }
  .qr { width: 27mm; height: 27mm; flex-shrink: 0; }
  .tx { min-width: 0; flex: 1; }
  .ti { font-weight: 800; font-size: 9.5pt; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
  .dt { font-size: 7pt; color: #374151; margin-top: 1mm; line-height: 1.2; }
  .no { font-family: 'Courier New', monospace; font-weight: 900; font-size: 13pt; margin-top: 1.5mm; }
  .nm { font-weight: 900; font-size: 10.5pt; margin-top: 1.5mm; line-height: 1.15; max-height: 2.4em; overflow: hidden; }
  .pd { font-size: 6.5pt; color: #4b5563; text-align: center; padding: 1mm 0 1.6mm; }
</style></head><body>${pages.map(p => `<div class="pg">${p.map(t => ticket(t, evt)).join('')}</div>`).join('')}</body></html>`
}
