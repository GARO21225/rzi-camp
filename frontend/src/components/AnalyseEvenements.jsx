// Analyse comparée de tous les événements (21/12/2026) : évolution par mois, par type, classement
// par présence, tableau triable. Clic sur un événement → son rapport complet (onOuvrir).
// Données réelles : /api/evenements/analyse/ (agrégats SQL, aucune estimation).
import React, { useEffect, useMemo, useState } from 'react'
import {
  ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid,
} from 'recharts'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'
import { imprimerHtml } from '../utils/impression'
import { esc } from '../utils/html'
import { useIsMobile } from '../hooks/useIsMobile'

const C = { navy: '#1e3a8a', vert: '#16a34a', ambre: '#d97706', gris: '#cbd5e1', bleu: '#2563eb' }
const fmtD = (d) => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
const STATUTS = [['passes', 'Terminés + annulés'], ['termine', 'Terminés'], ['annule', 'Annulés'], ['', 'Tous']]
const COLONNES = [
  ['date', 'Date'], ['titre', 'Événement'], ['type_label', 'Type'], ['notifies', 'Notifiés'], ['taux_lecture', 'Lu %'],
  ['presents', 'Présents'], ['taux_presence', 'Présence %'], ['participants', 'Participants'], ['boissons', 'Boissons'],
]

function Tuile({ titre, valeur, sous, couleur }) {
  return (
    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px', minWidth: 0 }}>
      <div style={{ fontSize: 11.5, color: '#475569', fontWeight: 700 }}>{titre}</div>
      <div style={{ fontSize: 22, fontWeight: 900, color: couleur || '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{valeur}</div>
      {sous && <div style={{ fontSize: 11.5, color: '#475569' }}>{sous}</div>}
    </div>
  )
}
const Carte = ({ titre, children, plein }) => (
  <section style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 14, minWidth: 0, gridColumn: plein ? '1 / -1' : undefined }}>
    <h3 style={{ fontSize: 13.5, margin: '0 0 10px' }}>{titre}</h3>{children}
  </section>
)
const Vide = ({ texte }) => <div style={{ fontSize: 12.5, color: '#475569', padding: '18px 0', textAlign: 'center' }}>{texte}</div>

export default function AnalyseEvenements({ onFermer, onOuvrir }) {
  const isMobile = useIsMobile()
  const [a, setA] = useState(null)
  const [statut, setStatut] = useState('passes')
  const [debut, setDebut] = useState('')
  const [fin, setFin] = useState('')
  const [tri, setTri] = useState({ col: 'date', sens: -1 })

  useEffect(() => {
    setA(null)
    const params = { statut }
    if (debut) params.debut = debut
    if (fin) params.fin = fin
    evtAPI.analyse(params).then(r => setA(r.data)).catch(e => { toast.error(e.response?.data?.error || 'Analyse indisponible'); setA({ erreur: true }) })
  }, [statut, debut, fin])
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onFermer()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onFermer])

  const lignes = useMemo(() => {
    const l = [...(a?.evenements || [])]
    return l.sort((x, y) => {
      const u = x[tri.col], v = y[tri.col]
      return (typeof u === 'number' ? u - v : String(u || '').localeCompare(String(v || ''), 'fr')) * tri.sens
    })
  }, [a, tri])
  const classement = useMemo(() => (a?.evenements || []).filter(l => l.qr_personnels > 0)
    .sort((x, y) => y.taux_presence - x.taux_presence).slice(0, 12)
    .map(l => ({ ...l, court: l.titre.length > 22 ? l.titre.slice(0, 21) + '…' : l.titre })), [a])

  const imprimer = () => {
    const t = a.total
    imprimerHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Analyse des événements</title><style>
    body{font-family:Arial,sans-serif;margin:14mm;font-size:10pt;color:#0f172a}h1{font-size:17pt}h2{font-size:12pt;color:#1e3a8a;margin:6mm 0 2mm}
    table{border-collapse:collapse;width:100%;font-size:9pt}th,td{border:1px solid #cbd5e1;padding:3px 5px;text-align:left}
    th{background:#1e3a8a;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>
    <h1>📈 Analyse des événements</h1>
    <div>${t.evenements} événement(s) · ${t.termines} terminé(s) · ${t.annules} annulé(s) · ${t.participants} participant(s) · ${t.boissons} boisson(s) · lecture moyenne ${t.taux_lecture_moyen} % · présence moyenne ${t.taux_presence_moyen} %${debut || fin ? ` · période ${esc(debut || '…')} → ${esc(fin || '…')}` : ''}</div>
    <h2>Par type</h2><table><tr><th>Type</th><th>Événements</th><th>Notifiés</th><th>Participants</th><th>Présence</th><th>Boissons</th></tr>
    ${a.par_type.map(p => `<tr><td>${esc(p.libelle)}</td><td>${p.evenements}</td><td>${p.notifies}</td><td>${p.participants}</td><td>${p.taux_presence} %</td><td>${p.boissons}</td></tr>`).join('')}</table>
    <h2>Par mois</h2><table><tr><th>Mois</th><th>Événements</th><th>Participants</th><th>Présence</th><th>Boissons</th></tr>
    ${a.par_mois.map(p => `<tr><td>${esc(p.libelle)}</td><td>${p.evenements}</td><td>${p.participants}</td><td>${p.taux_presence} %</td><td>${p.boissons}</td></tr>`).join('')}</table>
    <h2>Détail</h2><table><tr>${COLONNES.map(([, l]) => `<th>${l}</th>`).join('')}<th>Statut</th></tr>
    ${lignes.map(l => `<tr><td>${fmtD(l.date)}</td><td>${esc(l.titre)}</td><td>${esc(l.type_label)}</td><td>${l.notifies}</td><td>${l.taux_lecture} %</td><td>${l.qr_personnels ? `${l.presents}/${l.qr_personnels}` : '—'}</td><td>${l.qr_personnels ? l.taux_presence + ' %' : '—'}</td><td>${l.participants}</td><td>${l.boissons}</td><td>${l.statut === 'annule' ? 'Annulé' : l.statut === 'termine' ? 'Terminé' : 'En cours / planifié'}</td></tr>`).join('')}</table>
    </body></html>`, 'Analyse des événements')
  }

  const champ = { minHeight: 36, border: '1px solid #cbd5e1', borderRadius: 8, padding: '0 8px', fontSize: 14, background: '#fff' }
  const t = a?.total

  return (
    <div role="dialog" aria-modal="true" aria-label="Analyse des événements"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', zIndex: 1090, display: 'flex', justifyContent: 'center', padding: isMobile ? 0 : 16 }}
      onClick={x => x.target === x.currentTarget && onFermer()}>
      <div style={{ background: '#f1f5f9', borderRadius: isMobile ? 0 : 16, width: '100%', maxWidth: 1180, height: '100%', overflowY: 'auto', alignSelf: 'stretch' }}>
        <div style={{ position: 'sticky', top: 0, zIndex: 2, background: '#0f2a5c', color: '#fff', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 200px', fontWeight: 800, fontSize: 15 }}>📈 Analyse des événements</div>
          <button onClick={imprimer} disabled={!t} style={{ background: 'rgba(255,255,255,.18)', border: 'none', color: '#fff', borderRadius: 8, minHeight: 36, padding: '0 10px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>🖨️ Imprimer</button>
          <button onClick={onFermer} aria-label="Fermer" style={{ background: 'rgba(255,255,255,.18)', border: 'none', color: '#fff', borderRadius: 8, width: 36, height: 36, fontSize: 16, cursor: 'pointer' }}>✕</button>
        </div>

        <div style={{ padding: isMobile ? 10 : 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
            <label style={{ fontSize: 11.5, color: '#475569', fontWeight: 700, display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 160px' }}>Statut
              <select value={statut} onChange={e => setStatut(e.target.value)} style={champ}>{STATUTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label style={{ fontSize: 11.5, color: '#475569', fontWeight: 700, display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 130px' }}>Du
              <input type="date" value={debut} onChange={e => setDebut(e.target.value)} style={champ} /></label>
            <label style={{ fontSize: 11.5, color: '#475569', fontWeight: 700, display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 130px' }}>Au
              <input type="date" value={fin} onChange={e => setFin(e.target.value)} style={champ} /></label>
          </div>

          {!a ? <div style={{ padding: 40, textAlign: 'center', color: '#475569' }}>⏳ Calcul en cours…</div> : a.erreur ? null : !t.evenements ? <Vide texte="Aucun événement sur cette période." /> : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0,1fr))' : 'repeat(6, minmax(0,1fr))', gap: 8 }}>
                <Tuile titre="📅 Événements" valeur={t.evenements} sous={`${t.termines} terminé(s) · ${t.annules} annulé(s)`} couleur={C.navy} />
                <Tuile titre="📣 Notifiés" valeur={t.notifies} sous={`${t.taux_lecture_moyen} % de lecture`} />
                <Tuile titre="✅ Présence moyenne" valeur={`${t.taux_presence_moyen} %`} sous="événements avec QR" couleur={C.vert} />
                <Tuile titre="👥 Participants" valeur={t.participants} sous="QR + tickets scannés" />
                <Tuile titre="🍹 Boissons" valeur={t.boissons} sous="servies au total" couleur={C.ambre} />
                <Tuile titre="📊 Moyenne" valeur={t.evenements - t.annules ? Math.round(t.participants / (t.evenements - t.annules)) : 0} sous="participants / événement tenu" />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))', gap: 12 }}>
                <Carte titre="Évolution par mois : participants et taux de présence" plein>
                  <div style={{ height: 250 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={a.par_mois.map(m => ({ ...m, libelle: `${m.libelle} (${m.evenements} évt)` }))} margin={{ right: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="libelle" fontSize={11} />
                        <YAxis yAxisId="g" allowDecimals={false} fontSize={11} />
                        <YAxis yAxisId="d" orientation="right" unit=" %" domain={[0, 100]} fontSize={11} />
                        <Tooltip /><Legend wrapperStyle={{ fontSize: 11.5 }} />
                        <Bar yAxisId="g" dataKey="participants" name="Participants" fill={C.bleu} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                        <Line yAxisId="d" dataKey="taux_presence" name="Présence %" stroke={C.vert} strokeWidth={2} isAnimationActive={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </Carte>
                <Carte titre="Participants par type d'événement (nombre d'événements)">
                  <div style={{ height: Math.max(160, a.par_type.length * 34 + 40) }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={a.par_type.map(t => ({ ...t, libelle: `${t.libelle} (${t.evenements})` }))} layout="vertical" margin={{ left: 8, right: 16 }}>
                        <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                        <XAxis type="number" allowDecimals={false} fontSize={11} />
                        <YAxis type="category" dataKey="libelle" width={130} fontSize={11} />
                        <Tooltip /><Legend wrapperStyle={{ fontSize: 11.5 }} />
                        <Bar dataKey="participants" name="Participants" fill={C.bleu} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Carte>
                <Carte titre="Classement par taux de présence">
                  {classement.length ? (
                    <div style={{ height: Math.max(160, classement.length * 30 + 30) }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={classement} layout="vertical" margin={{ left: 8, right: 16 }}>
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                          <XAxis type="number" domain={[0, 100]} unit=" %" fontSize={11} />
                          <YAxis type="category" dataKey="court" width={130} fontSize={11} />
                          <Tooltip formatter={(v, n, x) => [`${v} % (${x.payload.presents}/${x.payload.qr_personnels})`, 'Présence']} />
                          <Bar dataKey="taux_presence" name="Présence" fill={C.vert} isAnimationActive={false} cursor="pointer" onClick={x => onOuvrir?.(x?.payload || x)} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : <Vide texte="Aucun événement avec QR personnels." />}
                </Carte>

                <Carte titre={`Détail (${lignes.length}) — cliquer pour le rapport complet`} plein>
                  {isMobile ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {lignes.map(l => (
                        <button key={l.id} onClick={() => onOuvrir?.(l)} style={{ textAlign: 'left', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '9px 11px', cursor: 'pointer', fontSize: 12.5 }}>
                          <div style={{ fontWeight: 700 }}>{l.titre}</div>
                          <div style={{ color: '#475569', fontSize: 11.5 }}>{fmtD(l.date)} · {l.type_label}{l.statut === 'annule' ? ' · annulé' : ''}</div>
                          <div style={{ fontSize: 11.5, marginTop: 2 }}>📣 {l.notifies} · ✅ {l.qr_personnels ? `${l.presents}/${l.qr_personnels} (${l.taux_presence} %)` : '—'} · 👥 {l.participants} · 🍹 {l.boissons}</div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                        <thead><tr>{COLONNES.map(([k, l]) => (
                          <th key={k} aria-sort={tri.col === k ? (tri.sens > 0 ? 'ascending' : 'descending') : 'none'} style={{ textAlign: k === 'titre' || k === 'type_label' || k === 'date' ? 'left' : 'right', padding: 0, borderBottom: '2px solid #e2e8f0' }}>
                            <button onClick={() => setTri(s => ({ col: k, sens: s.col === k ? -s.sens : -1 }))}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', font: 'inherit', fontWeight: 700, color: '#334155', padding: '8px 6px', minHeight: 36, width: '100%', textAlign: 'inherit' }}>
                              {l}{tri.col === k ? (tri.sens > 0 ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>))}</tr></thead>
                        <tbody>{lignes.map(l => (
                          <tr key={l.id} onClick={() => onOuvrir?.(l)} style={{ cursor: 'pointer', borderTop: '1px solid #f1f5f9', fontVariantNumeric: 'tabular-nums', color: l.statut === 'annule' ? '#64748b' : '#0f172a' }}>
                            <td style={{ padding: '7px 6px', whiteSpace: 'nowrap' }}>{fmtD(l.date)}</td>
                            <td style={{ padding: '7px 6px', fontWeight: 700 }}>{l.titre}{l.statut === 'annule' ? ' (annulé)' : ''}</td>
                            <td style={{ padding: '7px 6px' }}>{l.type_label}</td>
                            <td style={{ padding: '7px 6px', textAlign: 'right' }}>{l.notifies}</td>
                            <td style={{ padding: '7px 6px', textAlign: 'right' }}>{l.taux_lecture} %</td>
                            <td style={{ padding: '7px 6px', textAlign: 'right' }}>{l.qr_personnels ? `${l.presents}/${l.qr_personnels}` : '—'}</td>
                            <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 700 }}>{l.qr_personnels ? `${l.taux_presence} %` : '—'}</td>
                            <td style={{ padding: '7px 6px', textAlign: 'right' }}>{l.participants}</td>
                            <td style={{ padding: '7px 6px', textAlign: 'right' }}>{l.boissons}</td>
                          </tr>))}</tbody>
                      </table>
                    </div>
                  )}
                </Carte>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
