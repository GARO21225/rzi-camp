// Bons à imprimer et à signer (23/12/2026, demande d'Edgar) : sortie du warehouse et réception d'une commande. Les quantités viennent du
// serveur : ce qui a VRAIMENT été remis ou reçu, jamais ce qui était seulement demandé.
import { html } from './etiquettes'
import { unite } from './entrepot'

const nombre = n => Number(n || 0).toLocaleString('fr-FR'), qte = (n, u) => `${nombre(n)} ${unite(n, u)}`
const jour = d => (d ? new Date(`${d}`.length > 10 ? d : `${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '')
const heure = d => (d ? `${jour(d)} à ${new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '')
const lot = x => (x.lot ? `lot ${x.lot}${x.peremption ? `, périme le ${jour(x.peremption)}` : ''}` : '')
const STYLE = 'body{font:12.5px Arial,sans-serif;color:#111;margin:26px}header{display:flex;gap:20px;align-items:flex-start;border-bottom:3px solid #33408b;padding-bottom:10px}h1{font-size:20px;margin:0}header div{flex:1}.n{font-size:18px;font-weight:700;color:#33408b;white-space:nowrap}.g{display:flex;gap:10px 36px;margin:14px 0;flex-wrap:wrap}.g span{display:block;color:#555;font-size:11px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left;vertical-align:top}th{background:#eceef8}small{color:#555;display:block}.d{text-align:right;white-space:nowrap}.a{border:1px solid #b3261e;color:#b3261e;padding:7px 10px;margin:12px 0;font-weight:700}.s{display:flex;gap:16px;margin-top:26px;break-inside:avoid}.s div{flex:1;border:1px solid #999;padding:8px 10px;min-height:104px}.s b{display:block}.s span{display:block;margin-top:9px;color:#555}footer{margin-top:14px;color:#555;font-size:11px}'

const page = ({ titre, numero, alerte, infos, colonnes, lignes, notes, signatures, pied }) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${html(numero)}</title><style>${STYLE}</style></head><body>
<header><div><h1>${html(titre)}</h1>Guest House, warehouse</div><div class="n" style="flex:none">${html(numero)}</div></header>
${alerte ? `<div class="a">${html(alerte)}</div>` : ''}<div class="g">${infos.filter(([, v]) => v).map(([k, v]) => `<div><span>${html(k)}</span><b>${html(v)}</b></div>`).join('')}</div>
<table><thead><tr>${colonnes.map(([t, c]) => `<th${c ? ` class="${c}"` : ''}>${html(t)}</th>`).join('')}</tr></thead><tbody>${lignes.map(l => `<tr>${l.map((v, i) => `<td${colonnes[i][1] ? ` class="${colonnes[i][1]}"` : ''}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>
${notes ? `<p>${html(notes)}</p>` : ''}<div class="s">${signatures.map(([t, nom]) => `<div><b>${html(t)}</b><span>Nom : ${html(nom || '')}</span><span>Date :</span><span>Signature :</span></div>`).join('')}</div>
<footer>${html(pied)}</footer></body></html>`
const petit = l => l.filter(Boolean).map(x => `<small>${html(x)}</small>`).join('')

/** Un bon de sortie n'existe qu'une fois la demande validée. Rien de remis encore : bon de préparation, quantités à remettre. */
export const bonPossible = d => d.genre === 'sortie' && ['validee', 'en_preparation', 'partielle', 'delivree'].includes(d.statut)
export function bonDeSortie(d) {
  const derniere = a => [...d.etapes].reverse().find(e => e.action === a), v = derniere('validee'), r = derniere('delivrance'), c = derniere('recue'), remis = d.lignes.some(l => l.delivree > 0)
  return page({
    titre: remis ? 'Bon de sortie' : 'Bon de préparation', numero: d.numero, alerte: d.statut === 'partielle' ? 'Remise partielle : le reste est encore à remettre.' : !remis ? 'Articles pas encore remis.' : '',
    infos: [['Pour', d.destination], ['Demandé par', d.demandeur], ['Validé par', v && `${v.par}, ${jour(v.le)}`], ['Remis par', r && `${r.par}, ${heure(r.le)}`], ['Motif', d.motif_label]],
    colonnes: [['Article'], ['Demandé', 'd'], ['Validé', 'd'], [remis ? 'Remis' : 'À remettre', 'd']],
    lignes: d.lignes.map(l => [`<b>${html(l.nom)}</b>${petit((l.remises || []).map(x => [l.remises.length > 1 && qte(x.quantite, l.unite), x.emplacement, lot(x)].filter(Boolean).join(', ')))}`, html(qte(l.quantite, l.unite)), html(qte(l.validee, l.unite)), `<b>${html(qte(remis ? l.delivree : l.validee, l.unite))}</b>`]),
    notes: d.justification, signatures: [['Remis par', r?.par], ['Reçu par', c?.par]],
    pied: c ? `Réception confirmée dans l'application par ${c.par}, le ${heure(c.le)}.` : "La signature sur papier ne remplace pas « J'ai bien reçu » dans l'application.",
  })
}

export function bonDeReception(c, r) {
  const valables = r.lignes.filter(l => !l.annulee)
  return page({
    titre: 'Bon de réception', numero: r.numero, alerte: !valables.length ? 'Réception annulée.' : valables.length < r.lignes.length ? 'Une partie de cette réception a été annulée.' : '',
    infos: [['Fournisseur', c.fournisseur_nom], ['Commande', c.numero], ['Reçu le', jour(r.date)], ['Bon de livraison', r.bon_livraison], ['Contrôlé par', r.par]],
    colonnes: [['Article'], ['Arrivé', 'd'], ['Refusé', 'd'], ['Entré en stock', 'd']],
    lignes: r.lignes.map(l => [`<b>${html(l.nom)}</b>${petit([l.annulee && 'Entrée annulée', l.emplacement_nom && `rangé dans ${l.emplacement_nom}`, lot(l), l.refusee > 0 && `refusé : ${l.motif_refus}`, l.raison_ecart && `plus que prévu : ${l.raison_ecart}`])}`,
      html(qte(l.acceptee + l.refusee, l.unite)), l.refusee > 0 ? html(qte(l.refusee, l.unite)) : '', `<b>${html(qte(l.annulee ? 0 : l.acceptee, l.unite))}</b>`]),
    notes: r.notes, signatures: [['Livré par', ''], ['Reçu et contrôlé par', r.par]], pied: 'Le bon signé peut être joint à la commande, dans « Pièces ».',
  })
}
