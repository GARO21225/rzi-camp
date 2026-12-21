// Analyse comparée de tous les événements (21/12/2026), version « or sur nuit » : bandeau avec
// totaux qui montent et courbe des participants, puis tendance de présence, types, classement,
// tableau triable. Clic sur un événement → son rapport complet (onOuvrir).
// Données réelles : /api/evenements/analyse/ (agrégats SQL). Une seule échelle par graphique.
import React, { useEffect, useMemo, useState } from 'react'
import { ResponsiveContainer, AreaChart, Area, LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'
import { imprimerHtml } from '../utils/impression'
import { esc } from '../utils/html'
import { useIsMobile } from '../hooks/useIsMobile'
import { Icone } from './rapportIcones'
import { OR, NUIT, SERIE, MONO, STYLE_RAPPORT, CourbesNiveau, Jauge, ChiffreNuit, Carte, Vide, Bulle } from './rapportUi'

const fmtD = (d) => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
const STATUTS = [['passes', 'Terminés + annulés'], ['termine', 'Terminés'], ['annule', 'Annulés'], ['', 'Tous']]
const COLONNES = [
  ['date', 'Date'], ['titre', 'Événement'], ['type_label', 'Type'], ['notifies', 'Notifiés'], ['taux_lecture', 'Lu %'],
  ['presents', 'Présents'], ['taux_presence', 'Présence %'], ['tickets_utilises', 'Tickets'], ['participants', 'Participants'], ['boissons', 'Boissons'],
]
const AXE = { fontSize: 11, fill: '#475569' }
const court = (v, n = 20) => v.length > n ? v.slice(0, n - 1) + '…' : v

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
    .sort((x, y) => y.taux_presence - x.taux_presence).slice(0, 10)
    .map(l => ({ ...l, court: court(l.titre, 22) })), [a])
  const mois = useMemo(() => (a?.par_mois || []).map(m => ({ ...m, libelle: m.libelle })), [a])
  const types = useMemo(() => (a?.par_type || []).map(t => ({ ...t, libelle: `${t.libelle} (${t.evenements})` })), [a])

  const imprimer = () => {
    const t = a.total
    imprimerHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Analyse des événements</title><style>
    body{font-family:Arial,sans-serif;margin:14mm;font-size:10pt;color:#0f172a}h1{font-size:17pt}h2{font-size:12pt;color:#1e3a8a;margin:6mm 0 2mm}
    table{border-collapse:collapse;width:100%;font-size:9pt}th,td{border:1px solid #cbd5e1;padding:3px 5px;text-align:left}
    th{background:#1e3a8a;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>
    <h1>Analyse des événements</h1>
    <div>${t.evenements} événement(s) · ${t.termines} terminé(s) · ${t.annules} annulé(s) · ${t.participants} participant(s) · ${t.boissons} boisson(s) · lecture moyenne ${t.taux_lecture_moyen} % · présence moyenne ${t.taux_presence_moyen} %${debut || fin ? ` · période ${esc(debut || '…')} → ${esc(fin || '…')}` : ''}</div>
    <h2>Par type</h2><table><tr><th>Type</th><th>Événements</th><th>Notifiés</th><th>Participants</th><th>Présence</th><th>Boissons</th></tr>
    ${a.par_type.map(p => `<tr><td>${esc(p.libelle)}</td><td>${p.evenements}</td><td>${p.notifies}</td><td>${p.participants}</td><td>${p.taux_presence} %</td><td>${p.boissons}</td></tr>`).join('')}</table>
    <h2>Par mois</h2><table><tr><th>Mois</th><th>Événements</th><th>Participants</th><th>Présence</th><th>Boissons</th></tr>
    ${a.par_mois.map(p => `<tr><td>${esc(p.libelle)}</td><td>${p.evenements}</td><td>${p.participants}</td><td>${p.taux_presence} %</td><td>${p.boissons}</td></tr>`).join('')}</table>
    <h2>Détail</h2><table><tr>${COLONNES.map(([, l]) => `<th>${l}</th>`).join('')}<th>Statut</th></tr>
    ${lignes.map(l => `<tr><td>${fmtD(l.date)}</td><td>${esc(l.titre)}</td><td>${esc(l.type_label)}</td><td>${l.notifies}</td><td>${l.taux_lecture} %</td><td>${l.qr_personnels ? `${l.presents}/${l.qr_personnels}` : '—'}</td><td>${l.qr_personnels ? l.taux_presence + ' %' : '—'}</td><td>${l.tickets_papier ? `${l.tickets_utilises}/${l.tickets_papier}` : '—'}</td><td>${l.participants}</td><td>${l.boissons}</td><td>${l.statut === 'annule' ? 'Annulé' : l.statut === 'termine' ? 'Terminé' : 'En cours / planifié'}</td></tr>`).join('')}</table>
    </body></html>`, 'Analyse des événements')
  }

  const champ = { minHeight: 40, border: '1px solid rgba(255,255,255,.22)', borderRadius: 10, padding: '0 10px', fontSize: 16, background: 'rgba(255,255,255,.08)', color: '#fff', colorScheme: 'dark' }
  const libChamp = { fontSize: 10.5, color: '#cbd5e1', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', display: 'flex', flexDirection: 'column', gap: 4 }
  const btn = { background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.18)', color: '#fff', borderRadius: 10, cursor: 'pointer', minHeight: 40, minWidth: 40, padding: '0 12px', fontSize: 12.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }
  const t = a && !a.erreur ? a.total : null
  const tenus = t ? t.evenements - t.annules : 0

  return (
    <div role="dialog" aria-modal="true" aria-label="Analyse des événements"
      style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,.72)', backdropFilter: 'blur(6px)', zIndex: 1090, display: 'flex', justifyContent: 'center', padding: isMobile ? 0 : 16 }}
      onClick={x => x.target === x.currentTarget && onFermer()}>
      <style>{STYLE_RAPPORT}</style>
      <div style={{ background: '#f4f6fa', borderRadius: isMobile ? 0 : 20, width: '100%', maxWidth: 1180, height: '100%', overflowY: 'auto', alignSelf: 'stretch', boxShadow: '0 30px 80px rgba(0,0,0,.45)' }}>

        <header style={{ position: 'relative', overflow: 'hidden', background: `linear-gradient(160deg, ${NUIT} 0%, #111a2e 55%, #1a1408 100%)`, color: '#fff', padding: isMobile ? '12px 14px 18px' : '16px 24px 24px' }}>
          <CourbesNiveau />
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5, letterSpacing: '.14em', textTransform: 'uppercase', fontWeight: 800, color: OR, border: `1px solid ${OR}55`, borderRadius: 99, padding: '3px 10px', whiteSpace: 'nowrap' }}><Icone nom="tendance" taille={13} />{isMobile ? 'Analyse' : 'Analyse comparée'}</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              <button className="rz-btn" onClick={imprimer} disabled={!t} style={btn} aria-label="Imprimer l'analyse"><Icone nom="imprimer" />{isMobile ? '' : 'Imprimer'}</button>
              <button className="rz-btn" onClick={onFermer} aria-label="Fermer" style={{ ...btn, padding: 0 }}><Icone nom="fermer" /></button>
            </div>
          </div>
          <div role="heading" aria-level={2} className="rz-rev" style={{ position: 'relative', color: '#fff', margin: isMobile ? '14px 0 12px' : '18px 0 14px', fontSize: isMobile ? 24 : 34, lineHeight: 1.1, fontWeight: 800, letterSpacing: '-.02em' }}>Tous les événements, côte à côte</div>

          <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0,1fr))' : 'repeat(3, minmax(0,180px))', gap: 10 }}>
            <label style={{ ...libChamp, gridColumn: isMobile ? '1 / -1' : undefined }}>Statut
              <select value={statut} onChange={e => setStatut(e.target.value)} style={champ}>{STATUTS.map(([k, l]) => <option key={k} value={k} style={{ color: '#0f172a' }}>{l}</option>)}</select></label>
            <label style={libChamp}>Du<input type="date" value={debut} onChange={e => setDebut(e.target.value)} style={champ} /></label>
            <label style={libChamp}>Au<input type="date" value={fin} onChange={e => setFin(e.target.value)} style={champ} /></label>
          </div>

          {!a ? <div style={{ position: 'relative', padding: '30px 0 10px', color: '#cbd5e1' }}>Calcul en cours…</div>
            : t && t.evenements > 0 && (
            <div style={{ position: 'relative', marginTop: isMobile ? 16 : 22, display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'auto minmax(0,1fr) minmax(0,1.2fr)', gap: isMobile ? 16 : 28, alignItems: 'center' }}>
              <div style={{ display: 'flex', justifyContent: isMobile ? 'center' : 'flex-start', gap: 14 }}>
                <Jauge pct={t.taux_presence_moyen} libelle="présence" taille={isMobile ? 118 : 140} />
                {isMobile && <Jauge pct={t.taux_lecture_moyen} libelle="lecture" taille={96} />}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '14px 18px' }}>
                <ChiffreNuit titre="Événements" valeur={t.evenements} sous={`${t.termines} terminé(s) · ${t.annules} annulé(s)`} delai={100} />
                <ChiffreNuit titre="Participants" valeur={t.participants} sous={`${tenus ? Math.round(t.participants / tenus) : 0} par événement${t.tickets_utilises ? ` · ${t.tickets_utilises} tickets` : ''}`} delai={140} />
                <ChiffreNuit titre="Notifiés" valeur={t.notifies} sous={`${t.taux_lecture_moyen} % ont lu`} delai={180} />
                <ChiffreNuit titre="Boissons" valeur={t.boissons} sous="servies au total" delai={220} />
              </div>
              <div className="rz-rev" style={{ animationDelay: '260ms', minWidth: 0 }}>
                <div style={{ fontSize: 10.5, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '.1em', fontWeight: 700 }}>Participants par mois</div>
                <div style={{ height: isMobile ? 110 : 130 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={mois} margin={{ top: 8, right: 6, left: 6, bottom: 0 }}>
                      <defs>
                        <linearGradient id="rzMois" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0" stopColor={OR} stopOpacity=".55" /><stop offset="1" stopColor={OR} stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="libelle" tick={{ fontSize: 10.5, fill: '#cbd5e1' }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                      <YAxis hide />
                      <Tooltip cursor={{ stroke: '#ffffff55' }} content={<Bulle formatLabel={(l, x) => `${l} · ${x[0]?.payload.evenements} événement(s)`} />} />
                      <Area type="monotone" dataKey="participants" name="Participants" stroke={OR} strokeWidth={2} fill="url(#rzMois)" isAnimationActive={false}
                        dot={mois.length < 3 ? { r: 4, fill: OR } : false} activeDot={{ r: 5, fill: OR, stroke: NUIT, strokeWidth: 2 }} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </header>

        <div style={{ padding: isMobile ? 10 : 20 }}>
          {!a || a.erreur ? null : !t.evenements ? <Vide texte="Aucun événement sur cette période." /> : (
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))', gap: isMobile ? 10 : 14 }}>
              <Carte sur="Tendance" titre="Taux de présence, mois par mois" delai={60}>
                <div style={{ height: 210 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={mois} margin={{ top: 8, right: 10, left: -14 }}>
                      <CartesianGrid stroke="#eef2f7" vertical={false} />
                      <XAxis dataKey="libelle" tick={AXE} axisLine={false} tickLine={false} />
                      <YAxis domain={[0, 100]} unit=" %" tick={AXE} axisLine={false} tickLine={false} />
                      <Tooltip content={<Bulle unite=" %" />} />
                      <Line dataKey="taux_presence" name="Présence" stroke={SERIE[2]} strokeWidth={2} dot={{ r: 4, fill: SERIE[2], stroke: '#fff', strokeWidth: 2 }} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Carte>

              <Carte sur="Répartition" titre="Participants par type (nombre d'événements)" delai={100}>
                <div style={{ height: Math.max(150, types.length * 34 + 30) }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={types} layout="vertical" margin={{ left: 4, right: 14 }} barCategoryGap={8}>
                      <CartesianGrid stroke="#eef2f7" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={AXE} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="libelle" width={140} tick={AXE} axisLine={false} tickLine={false} />
                      <Tooltip cursor={{ fill: '#f1f5f9' }} content={<Bulle />} />
                      <Bar dataKey="participants" name="Participants" fill={SERIE[0]} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Carte>

              <Carte sur="Classement" titre="Les événements qui ont le mieux rassemblé" plein delai={140}>
                {classement.length ? (
                  <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))', gap: '10px 24px' }}>
                    {classement.map((l, i) => (
                      <li key={l.id}>
                        <button className="rz-btn" onClick={() => onOuvrir?.(l)}
                          style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '4px 0', cursor: 'pointer', display: 'grid', gridTemplateColumns: '28px minmax(0,1fr) auto', alignItems: 'center', gap: 10, minHeight: 44 }}>
                          <span style={{ width: 28, height: 28, borderRadius: 99, display: 'grid', placeItems: 'center', fontFamily: MONO, fontSize: 12, fontWeight: 700, background: i ? '#f1f5f9' : OR, color: i ? '#334155' : '#1a1206' }}>{i + 1}</span>
                          <span style={{ minWidth: 0 }}>
                            <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 }}>{l.titre}</span>
                            <span style={{ display: 'block', height: 6, background: '#eef2f7', borderRadius: 99, overflow: 'hidden' }}>
                              <span style={{ display: 'block', height: '100%', background: i ? SERIE[2] : OR, clipPath: `inset(0 ${100 - l.taux_presence}% 0 0 round 99px)` }} />
                            </span>
                          </span>
                          <span style={{ fontFamily: MONO, fontSize: 13, fontWeight: 700, color: '#0f172a' }}>{l.taux_presence}%<span style={{ display: 'block', fontSize: 10.5, color: '#475569', fontWeight: 500, textAlign: 'right' }}>{l.presents}/{l.qr_personnels}</span></span>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : <Vide texte="Aucun événement avec QR personnels." />}
              </Carte>

              <Carte sur="Détail" titre={`${lignes.length} événement${lignes.length > 1 ? 's' : ''} — toucher une ligne pour son rapport`} plein delai={180}>
                {isMobile ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {lignes.map(l => (
                      <button key={l.id} className="rz-btn" onClick={() => onOuvrir?.(l)} style={{ textAlign: 'left', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px', cursor: 'pointer', fontSize: 12.5, color: '#0f172a' }}>
                        <div style={{ fontWeight: 700 }}>{l.titre}</div>
                        <div style={{ color: '#475569', fontSize: 11.5 }}>{fmtD(l.date)} · {l.type_label}{l.statut === 'annule' ? ' · annulé' : ''}</div>
                        <div style={{ display: 'flex', gap: 12, marginTop: 6, fontFamily: MONO, fontSize: 12 }}>
                          <span>{l.qr_personnels ? `${l.taux_presence}% présents` : 'présence —'}</span>{l.tickets_papier > 0 && <span>{l.tickets_utilises}/{l.tickets_papier} tickets</span>}<span>{l.participants} part.</span><span>{l.boissons} boiss.</span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                      <thead><tr>{COLONNES.map(([k, l]) => (
                        <th key={k} aria-sort={tri.col === k ? (tri.sens > 0 ? 'ascending' : 'descending') : 'none'} style={{ textAlign: ['titre', 'type_label', 'date'].includes(k) ? 'left' : 'right', padding: 0, borderBottom: '2px solid #e2e8f0' }}>
                          <button onClick={() => setTri(s => ({ col: k, sens: s.col === k ? -s.sens : -1 }))}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', font: 'inherit', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 800, color: tri.col === k ? '#0f172a' : '#475569', padding: '8px 6px', minHeight: 40, width: '100%', textAlign: 'inherit' }}>
                            {l}{tri.col === k ? (tri.sens > 0 ? ' ▲' : ' ▼') : ''}
                          </button>
                        </th>))}</tr></thead>
                      <tbody>{lignes.map(l => (
                        <tr key={l.id} tabIndex={0} onClick={() => onOuvrir?.(l)} onKeyDown={e => e.key === 'Enter' && onOuvrir?.(l)}
                          style={{ cursor: 'pointer', borderTop: '1px solid #f1f5f9', color: l.statut === 'annule' ? '#64748b' : '#0f172a' }}>
                          <td style={{ padding: '9px 6px', whiteSpace: 'nowrap', fontFamily: MONO, fontSize: 12 }}>{fmtD(l.date)}</td>
                          <td style={{ padding: '9px 6px', fontWeight: 700 }}>{l.titre}{l.statut === 'annule' ? ' (annulé)' : ''}</td>
                          <td style={{ padding: '9px 6px' }}>{l.type_label}</td>
                          {[l.notifies, `${l.taux_lecture} %`, l.qr_personnels ? `${l.presents}/${l.qr_personnels}` : '—'].map((v, i) => <td key={i} style={{ padding: '9px 6px', textAlign: 'right', fontFamily: MONO, fontSize: 12 }}>{v}</td>)}
                          <td style={{ padding: '9px 6px', textAlign: 'right', fontFamily: MONO, fontSize: 12, fontWeight: 700 }}>{l.qr_personnels ? `${l.taux_presence} %` : '—'}</td>
                          <td style={{ padding: '9px 6px', textAlign: 'right', fontFamily: MONO, fontSize: 12 }}>{l.tickets_papier ? `${l.tickets_utilises}/${l.tickets_papier}` : '—'}</td>
                          <td style={{ padding: '9px 6px', textAlign: 'right', fontFamily: MONO, fontSize: 12 }}>{l.participants}</td>
                          <td style={{ padding: '9px 6px', textAlign: 'right', fontFamily: MONO, fontSize: 12 }}>{l.boissons}</td>
                        </tr>))}</tbody>
                    </table>
                  </div>
                )}
              </Carte>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
