// Statistiques de distribution des boissons d'un évènement (10/12/2026, demande d'Edgar) :
// prévues / servies / restantes par catégorie, codes épuisés ou jamais scannés, passages par heure
// et par agent. Données : /api/evenements/<id>/stats-boissons/ (journal ScanBoisson).
import React, { useEffect, useState } from 'react'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'
import { imprimerHtml } from '../utils/impression'
import { esc } from '../utils/html'
import BoutonPowerPoint from './BoutonPowerPoint'

const fmtDate = (d) => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

function Tuile({ titre, valeur, sous, couleur }) {
  return (
    <div style={{ flex: '1 1 130px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px', minWidth: 0 }}>
      <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700 }}>{titre}</div>
      <div style={{ fontSize: 22, fontWeight: 900, color: couleur || '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{valeur}</div>
      {sous && <div style={{ fontSize: 11, color: '#64748b' }}>{sous}</div>}
    </div>
  )
}

function Barre({ part, couleur = '#16a34a' }) {
  return (
    <div style={{ height: 8, background: '#e2e8f0', borderRadius: 99, overflow: 'hidden' }}>
      <div style={{ width: `${Math.min(100, Math.max(0, part))}%`, height: '100%', background: couleur, borderRadius: 99 }} />
    </div>
  )
}

function rapportHtml(st) {
  const t = st.total
  const ligne = (c) => `<tr><td>${esc(c.label)}</td><td>${c.codes}</td><td>${c.qr_personnels}</td><td>${c.tickets_papier}</td><td>${c.boissons_prevues}</td><td>${c.boissons_servies}</td><td>${c.boissons_restantes}</td><td>${c.taux} %</td><td>${c.epuises}</td><td>${c.servis - c.epuises}</td><td>${c.jamais_scannes}</td></tr>`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Boissons — ${esc(st.evenement)}</title><style>
  body{font-family:Arial,sans-serif;color:#0f172a;margin:16mm}h1{font-size:18pt;margin:0 0 4mm}h2{font-size:12pt;margin:6mm 0 2mm}
  table{border-collapse:collapse;width:100%;font-size:9.5pt}th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:right}
  th{background:#1e3a8a;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}td:first-child,th:first-child{text-align:left}
  tr.tot td{font-weight:800;background:#f1f5f9}</style></head><body>
  <h1>🍹 Distribution des boissons — ${esc(st.evenement)}</h1>
  <div>${t.boissons_servies} servies sur ${t.boissons_prevues} prévues (${t.taux} %) · ${t.boissons_restantes} restantes · premier passage ${esc(fmtDate(st.premier_scan))} · dernier ${esc(fmtDate(st.dernier_scan))}</div>
  <h2>Par catégorie</h2><table><tr><th>Catégorie</th><th>Codes</th><th>QR perso</th><th>Tickets</th><th>Prévues</th><th>Servies</th><th>Restantes</th><th>Taux</th><th>Tout reçu</th><th>Une partie</th><th>Jamais venus</th></tr>
  ${st.par_categorie.map(ligne).join('')}${ligne({ label: 'TOTAL', ...t }).replace('<tr>', '<tr class="tot">')}</table>
  <h2>Par heure</h2><table><tr><th>Heure</th><th>Boissons</th></tr>${st.par_heure.map(h => `<tr><td>${esc(h.heure)}</td><td>${h.boissons}</td></tr>`).join('') || '<tr><td colspan="2">—</td></tr>'}</table>
  <h2>Par agent</h2><table><tr><th>Agent</th><th>Boissons</th></tr>${st.par_agent.map(a => `<tr><td>${esc(a.agent)}</td><td>${a.boissons}</td></tr>`).join('') || '<tr><td colspan="2">—</td></tr>'}</table>
  </body></html>`
}

export default function StatsBoissons({ evt, onFermer }) {
  const [st, setSt] = useState(null)
  const charger = () => evtAPI.statsBoissons(evt.id).then(r => setSt(r.data)).catch(e => toast.error(e.response?.data?.error || 'Statistiques indisponibles'))
  useEffect(() => {
    charger()
    const t = setInterval(charger, 20000)   // suivi en direct pendant la distribution
    return () => clearInterval(t)
  }, [evt.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const maxHeure = Math.max(1, ...(st?.par_heure || []).map(h => h.boissons))
  const t = st?.total

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 16 }}
      onClick={e => e.target === e.currentTarget && onFermer()}>
      <div style={{ background: '#fff', borderRadius: 16, maxWidth: 620, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ padding: '14px 18px', background: '#0f2a5c', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, position: 'sticky', top: 0, zIndex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 14, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>📊 Boissons — {evt.titre}</div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <BoutonPowerPoint evtId={evt.id} style={{ minHeight: 28, fontSize: 12, padding: '3px 9px', borderRadius: 6 }} />
            <a href={evtAPI.exportScannesCsvUrl(evt.id)} target="_blank" rel="noreferrer" aria-label="Exporter en Excel"
              style={{ background: 'rgba(255,255,255,.2)', color: '#fff', borderRadius: 6, padding: '5px 9px', fontSize: 12, fontWeight: 700, textDecoration: 'none' }}>⬇ Excel</a>
            <button onClick={() => st && imprimerHtml(rapportHtml(st), `Boissons — ${evt.titre}`)} disabled={!st} aria-label="Imprimer"
              style={{ background: 'rgba(255,255,255,.2)', border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer', width: 32, height: 28, fontSize: 14 }}>🖨️</button>
            <button onClick={onFermer} aria-label="Fermer" style={{ background: 'rgba(255,255,255,.2)', border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer', width: 28, height: 28, fontSize: 16 }}>✕</button>
          </div>
        </div>
        {!st ? (
          <div style={{ padding: 30, textAlign: 'center', color: '#64748b' }}>⏳ Chargement…</div>
        ) : (
          <div style={{ padding: 16 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Tuile titre="🍹 Servies" valeur={`${t.boissons_servies} / ${t.boissons_prevues}`} sous={`${t.taux} % distribuées`} couleur="#16a34a" />
              <Tuile titre="⏳ Restantes" valeur={t.boissons_restantes} sous="encore à servir" couleur="#b45309" />
              <Tuile titre="🎫 Codes" valeur={t.codes} sous={`${t.qr_personnels} QR perso · ${t.tickets_papier} tickets`} />
              <Tuile titre="👥 Servis" valeur={t.servis} sous={`${t.epuises} ont tout reçu · ${t.servis - t.epuises} une partie · ${t.jamais_scannes} jamais venus`} />
            </div>
            <div style={{ marginTop: 10 }}><Barre part={t.taux} /></div>
            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 6 }}>
              Premier passage {fmtDate(st.premier_scan)} · dernier {fmtDate(st.dernier_scan)} · mis à jour toutes les 20 s
            </div>

            <h3 style={{ fontSize: 13, margin: '16px 0 8px' }}>Par catégorie</h3>
            {st.par_categorie.length === 0 ? <div style={{ fontSize: 12.5, color: '#64748b' }}>Aucun QR ni ticket pour cet évènement.</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {st.par_categorie.map(c => (
                  <div key={c.categorie || 'aucune'} style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <b style={{ fontSize: 13.5 }}>{c.label}</b>
                      <span style={{ fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{c.boissons_servies} / {c.boissons_prevues} · {c.taux} %</span>
                    </div>
                    <div style={{ margin: '6px 0' }}><Barre part={c.taux} /></div>
                    <div style={{ fontSize: 11.5, color: '#64748b' }}>
                      {c.boissons_restantes} restante(s) · {c.codes} code(s) ({c.qr_personnels} QR perso, {c.tickets_papier} tickets) · {c.epuises} ont tout reçu · {c.servis - c.epuises} une partie · {c.jamais_scannes} jamais venus
                      {c.categorie && st.reglage?.par_categorie?.[c.categorie] ? ` · ${st.reglage.par_categorie[c.categorie]} boisson(s) par code` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <h3 style={{ fontSize: 13, margin: '16px 0 8px' }}>Par heure</h3>
            {st.par_heure.length === 0 ? <div style={{ fontSize: 12.5, color: '#64748b' }}>Aucun passage pour l'instant.</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {st.par_heure.map(h => (
                  <div key={h.heure} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                    <span style={{ width: 70, flexShrink: 0, color: '#475569', fontVariantNumeric: 'tabular-nums' }}>{h.heure}</span>
                    <div style={{ flex: 1 }}><Barre part={100 * h.boissons / maxHeure} couleur="#2563eb" /></div>
                    <b style={{ width: 34, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{h.boissons}</b>
                  </div>
                ))}
              </div>
            )}

            <h3 style={{ fontSize: 13, margin: '16px 0 8px' }}>Par agent (qui a scanné)</h3>
            {st.par_agent.length === 0 ? <div style={{ fontSize: 12.5, color: '#64748b' }}>—</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {st.par_agent.map(a => (
                  <div key={a.agent} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '6px 10px', background: '#f8fafc', borderRadius: 8 }}>
                    <span>{a.agent}</span><b style={{ fontVariantNumeric: 'tabular-nums' }}>{a.boissons}</b>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
