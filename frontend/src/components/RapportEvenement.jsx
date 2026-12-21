// Rapport complet d'un événement (21/12/2026, demande d'Edgar : « lorsqu'un événement est clôturé
// on n'a plus accès aux données — rapports, statistiques, graphes, toute analyse possible »).
// Fonctionne pour TOUT statut (en cours, terminé, annulé). Données réelles : /api/evenements/<id>/rapport/.
import React, { useEffect, useMemo, useState } from 'react'
import {
  ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid, PieChart, Pie, Cell,
} from 'recharts'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'
import { imprimerHtml } from '../utils/impression'
import { esc } from '../utils/html'
import { useIsMobile } from '../hooks/useIsMobile'

const C = { navy: '#1e3a8a', vert: '#16a34a', ambre: '#d97706', gris: '#cbd5e1', bleu: '#2563eb', violet: '#7c3aed', rouge: '#dc2626' }
const fmtDT = (d) => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const fmtH = (d) => d ? new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—'
const fmtDuree = (m) => m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`

function Tuile({ titre, valeur, sous, couleur }) {
  return (
    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px', minWidth: 0 }}>
      <div style={{ fontSize: 11.5, color: '#475569', fontWeight: 700 }}>{titre}</div>
      <div style={{ fontSize: 22, fontWeight: 900, color: couleur || '#0f172a', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>{valeur}</div>
      {sous && <div style={{ fontSize: 11.5, color: '#475569' }}>{sous}</div>}
    </div>
  )
}

function Carte({ titre, children, plein }) {
  return (
    <section style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 14, minWidth: 0, gridColumn: plein ? '1 / -1' : undefined }}>
      <h3 style={{ fontSize: 13.5, margin: '0 0 10px', color: '#0f172a' }}>{titre}</h3>
      {children}
    </section>
  )
}

const Vide = ({ texte }) => <div style={{ fontSize: 12.5, color: '#475569', padding: '18px 0', textAlign: 'center' }}>{texte}</div>

function Anneau({ donnees, centre, sous }) {
  const total = donnees.reduce((s, d) => s + d.valeur, 0)
  if (!total) return <Vide texte="Aucune donnée" />
  return (
    <div>
     <div style={{ position: 'relative', height: 170 }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={donnees} dataKey="valeur" nameKey="nom" innerRadius={52} outerRadius={78} paddingAngle={2} stroke="#fff" isAnimationActive={false}>
            {donnees.map(d => <Cell key={d.nom} fill={d.couleur} />)}
          </Pie>
          <Tooltip formatter={(v, n) => [`${v} (${Math.round(100 * v / total)} %)`, n]} />
        </PieChart>
      </ResponsiveContainer>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        <div style={{ fontSize: 22, fontWeight: 900, color: '#0f172a' }}>{centre}</div>
        <div style={{ fontSize: 11, color: '#475569' }}>{sous}</div>
      </div>
     </div>
      <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', fontSize: 11.5, color: '#334155' }}>
        {donnees.map(d => <span key={d.nom}><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: d.couleur, marginRight: 4 }} />{d.nom} : {d.valeur}</span>)}
      </div>
    </div>
  )
}

function Groupes({ lignes, libelle }) {
  if (!lignes.length) return <Vide texte="Pas de QR personnel : répartition impossible." />
  const top = lignes.slice(0, 12).map(l => ({ ...l, absents: l.invites - l.presents }))
  return (
    <>
      <div style={{ height: Math.max(140, top.length * 30 + 40) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={top} layout="vertical" margin={{ left: 8, right: 16 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" allowDecimals={false} fontSize={11} />
            <YAxis type="category" dataKey="nom" width={110} fontSize={11} tickFormatter={v => v.length > 16 ? v.slice(0, 15) + '…' : v} />
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 11.5 }} />
            <Bar dataKey="presents" name="Présents" stackId="a" fill={C.vert} isAnimationActive={false} />
            <Bar dataKey="absents" name="Absents" stackId="a" fill={C.gris} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div style={{ overflowX: 'auto', marginTop: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead><tr style={{ color: '#475569', textAlign: 'right' }}>
            <th style={{ textAlign: 'left', padding: '4px 6px' }}>{libelle}</th><th style={{ padding: '4px 6px' }}>Invités</th><th style={{ padding: '4px 6px' }}>Présents</th><th style={{ padding: '4px 6px' }}>Taux</th><th style={{ padding: '4px 6px' }}>Boissons</th>
          </tr></thead>
          <tbody>{lignes.map(l => (
            <tr key={l.nom} style={{ borderTop: '1px solid #f1f5f9', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
              <td style={{ textAlign: 'left', padding: '5px 6px' }}>{l.nom}</td><td style={{ padding: '5px 6px' }}>{l.invites}</td><td style={{ padding: '5px 6px' }}>{l.presents}</td><td style={{ padding: '5px 6px', fontWeight: 700 }}>{l.taux} %</td><td style={{ padding: '5px 6px' }}>{l.boissons}</td>
            </tr>))}</tbody>
        </table>
      </div>
    </>
  )
}

function csv(lignes, nom) {
  const contenu = '\ufeff' + ['Nom;Société;Arrivée;Boissons', ...lignes.map(l => [l.nom, l.societe, l.arrivee ? fmtDT(l.arrivee) : '', l.boissons]
    .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';'))].join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([contenu], { type: 'text/csv;charset=utf-8' }))
  a.download = nom
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

function rapportHtml(r) {
  const e = r.evenement, p = r.participation, d = r.diffusion, b = r.boissons.total
  const table = (entetes, lignes) => `<table><tr>${entetes.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${lignes.length ? lignes.map(l => `<tr>${l.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${entetes.length}">—</td></tr>`}</table>`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Rapport — ${esc(e.titre)}</title><style>
  body{font-family:Arial,sans-serif;color:#0f172a;margin:14mm;font-size:10pt}h1{font-size:17pt;margin:0 0 2mm}h2{font-size:12pt;margin:6mm 0 2mm;color:#1e3a8a}
  .kpi{display:flex;flex-wrap:wrap;gap:3mm}.kpi div{border:1px solid #cbd5e1;border-radius:3mm;padding:2mm 3mm;min-width:32mm}.kpi b{display:block;font-size:14pt}
  table{border-collapse:collapse;width:100%;font-size:9pt}th,td{border:1px solid #cbd5e1;padding:3px 5px;text-align:left}
  th{background:#1e3a8a;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>
  <h1>📊 Rapport — ${esc(e.titre)}</h1>
  <div>${esc(e.type_label)} · ${esc(e.statut_label)} · ${esc(fmtDT(e.date_debut))}${e.date_fin ? ' → ' + esc(fmtDT(e.date_fin)) : ''}${e.lieu ? ' · 📍 ' + esc(e.lieu) : ''}${e.groupe ? ' · Groupe : ' + esc(e.groupe) : ''}</div>
  <h2>Indicateurs</h2><div class="kpi">
  <div>Notifiés<b>${d.notifies}</b>${d.taux_lecture} % ont lu</div>
  <div>Présents (QR perso)<b>${p.presence_mesuree ? `${p.presents} / ${p.qr_personnels}` : '—'}</b>${p.presence_mesuree ? p.taux_presence + ' %' : 'non mesurée'}</div>
  <div>Tickets papier utilisés<b>${p.tickets_utilises} / ${p.tickets_papier}</b></div>
  <div>Participants<b>${p.participants}</b></div>
  <div>Boissons servies<b>${b.boissons_servies} / ${b.boissons_prevues}</b>${b.taux} %</div>
  <div>Pic d'arrivées<b>${r.pic_arrivees ? esc(r.pic_arrivees.heure) : '—'}</b>${r.pic_arrivees ? r.pic_arrivees.arrivees + ' arrivée(s)' : ''}</div></div>
  <h2>Par société</h2>${table(['Société', 'Invités', 'Présents', 'Taux', 'Boissons'], r.par_societe.map(l => [l.nom, l.invites, l.presents, l.taux + ' %', l.boissons]))}
  <h2>Par département</h2>${table(['Département', 'Invités', 'Présents', 'Taux', 'Boissons'], r.par_departement.map(l => [l.nom, l.invites, l.presents, l.taux + ' %', l.boissons]))}
  <h2>Arrivées par quart d'heure</h2>${table(['Heure', 'Arrivées', 'Cumul'], r.arrivees.map(a => [`${a.jour} ${a.heure}`, a.arrivees, a.cumul]))}
  <h2>Boissons par catégorie</h2>${table(['Catégorie', 'Prévues', 'Servies', 'Restantes', 'Taux'], r.boissons.par_categorie.map(c => [c.label, c.boissons_prevues, c.boissons_servies, c.boissons_restantes, c.taux + ' %']))}
  <h2>Boissons par agent</h2>${table(['Agent', 'Boissons'], r.boissons.par_agent.map(a => [a.agent, a.boissons]))}
  <h2>Tombola</h2>${table(['Lot', 'Gagnant', 'Société', 'Participants', 'Heure', 'État'], r.tombola.map(t => [t.lot || '—', t.gagnant, t.societe, t.nb_participants, fmtH(t.tire_le), t.annule ? 'Absent — retiré' : 'Gagné']))}
  <h2>Absents (${r.absents_liste.length})</h2>${table(['Nom', 'Société'], r.absents_liste.map(a => [a.nom, a.societe]))}
  <h2>Présents (${r.presents_liste.length})</h2>${table(['Nom', 'Société', 'Arrivée', 'Boissons'], r.presents_liste.map(a => [a.nom, a.societe, fmtH(a.arrivee), a.boissons]))}
  </body></html>`
}

export default function RapportEvenement({ evt, onFermer }) {
  const isMobile = useIsMobile()
  const [r, setR] = useState(null)
  const [erreur, setErreur] = useState('')
  const [liste, setListe] = useState('absents')
  const [cherche, setCherche] = useState('')

  useEffect(() => {
    evtAPI.rapport(evt.id).then(x => setR(x.data)).catch(e => {
      const m = e.response?.data?.error || 'Rapport indisponible'
      setErreur(m); toast.error(m)
    })
  }, [evt.id])
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onFermer()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onFermer])

  const personnes = useMemo(() => {
    const l = r ? (liste === 'absents' ? r.absents_liste : r.presents_liste) : []
    const q = cherche.trim().toLowerCase()
    return q ? l.filter(p => `${p.nom} ${p.societe}`.toLowerCase().includes(q)) : l
  }, [r, liste, cherche])

  const p = r?.participation, d = r?.diffusion, b = r?.boissons?.total, e = r?.evenement
  const btn = { background: 'rgba(255,255,255,.18)', border: 'none', color: '#fff', borderRadius: 8, cursor: 'pointer', minHeight: 36, padding: '0 10px', fontSize: 12.5, fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }

  return (
    <div role="dialog" aria-modal="true" aria-label={`Rapport — ${evt.titre}`}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', zIndex: 1100, display: 'flex', justifyContent: 'center', padding: isMobile ? 0 : 16 }}
      onClick={x => x.target === x.currentTarget && onFermer()}>
      <div style={{ background: '#f1f5f9', borderRadius: isMobile ? 0 : 16, width: '100%', maxWidth: 1180, height: '100%', overflowY: 'auto', alignSelf: 'stretch' }}>
        <div style={{ position: 'sticky', top: 0, zIndex: 2, background: '#0f2a5c', color: '#fff', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 0', minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>📊 Rapport — {evt.titre}</div>
            {e && <div style={{ fontSize: 11.5, opacity: .85 }}>{e.type_label} · {e.statut_label} · {fmtDT(e.date_debut)}</div>}
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <a href={evtAPI.exportScannesCsvUrl(evt.id)} target="_blank" rel="noreferrer" style={btn} aria-label="Exporter en Excel">⬇{isMobile ? '' : ' Excel'}</a>
            <button style={btn} disabled={!r} onClick={() => r && imprimerHtml(rapportHtml(r), `Rapport — ${evt.titre}`)} aria-label="Imprimer le rapport">🖨️{isMobile ? '' : ' Imprimer'}</button>
            <button style={{ ...btn, width: 36, justifyContent: 'center', padding: 0, fontSize: 16 }} onClick={onFermer} aria-label="Fermer">✕</button>
          </div>
        </div>

        {!r ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#475569' }}>{erreur || '⏳ Chargement du rapport…'}</div>
        ) : (
          <div style={{ padding: isMobile ? 10 : 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Fiche */}
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 14, fontSize: 12.5, color: '#334155', display: 'flex', flexWrap: 'wrap', gap: '6px 18px' }}>
              <span>🗓️ {fmtDT(e.date_debut)}{e.date_fin ? ` → ${fmtDT(e.date_fin)}` : ''}</span>
              <span>⏱️ Durée : {fmtDuree(e.duree_min)}</span>
              {e.lieu && <span>📍 {e.lieu}</span>}
              {e.groupe && <span>👥 Groupe : {e.groupe}</span>}
              {e.obligatoire && <span style={{ color: C.rouge, fontWeight: 700 }}>⚠️ Obligatoire</span>}
              {e.cree_par && <span>✍️ Créé par {e.cree_par}</span>}
              {e.description && <div style={{ flexBasis: '100%', color: '#475569' }}>{e.description}</div>}
            </div>

            {/* Indicateurs */}
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0,1fr))' : 'repeat(6, minmax(0,1fr))', gap: 8 }}>
              <Tuile titre="📣 Notifiés" valeur={d.notifies} sous={`${d.taux_lecture} % ont lu`} couleur={C.navy} />
              <Tuile titre="✅ Présents" valeur={p.presence_mesuree && p.qr_personnels ? `${p.presents} / ${p.qr_personnels}` : '—'}
                sous={p.presence_mesuree && p.qr_personnels ? `${p.taux_presence} % de présence` : 'présence non mesurée (pas de QR)'} couleur={C.vert} />
              <Tuile titre="🎟️ Tickets papier" valeur={p.tickets_papier ? `${p.tickets_utilises} / ${p.tickets_papier}` : '—'} sous={p.tickets_papier ? `${p.taux_tickets} % utilisés` : 'aucun ticket'} />
              <Tuile titre="👥 Participants" valeur={p.participants} sous="QR + tickets scannés" />
              <Tuile titre="🍹 Boissons" valeur={`${b.boissons_servies} / ${b.boissons_prevues}`} sous={`${b.taux} % servies`} couleur={C.ambre} />
              <Tuile titre="📈 Pic d'arrivées" valeur={r.pic_arrivees ? r.pic_arrivees.heure : '—'} sous={r.pic_arrivees ? `${r.pic_arrivees.arrivees} arrivée(s) en 15 min` : 'aucun scan'} couleur={C.violet} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))', gap: 12 }}>
              <Carte titre="Présence (QR personnels)">
                {p.qr_personnels
                  ? <Anneau centre={`${p.taux_presence} %`} sous="présents" donnees={[{ nom: 'Présents', valeur: p.presents, couleur: C.vert }, { nom: 'Absents', valeur: p.absents, couleur: C.gris }]} />
                  : <Vide texte="Aucun QR personnel : la présence n'est pas mesurée pour cet événement." />}
              </Carte>
              <Carte titre="Lecture de la notification">
                <Anneau centre={`${d.taux_lecture} %`} sous="ont lu" donnees={[{ nom: 'Lu', valeur: d.lus, couleur: C.navy }, { nom: 'Non lu', valeur: d.non_lus, couleur: C.gris }]} />
                {d.notifies_sans_qr > 0 && p.qr_personnels > 0 && <div style={{ fontSize: 11.5, color: '#475569', marginTop: 6 }}>{d.notifies_sans_qr} personne(s) notifiée(s) sans QR personnel : présence non mesurable pour elles.</div>}
              </Carte>

              <Carte titre="Arrivées par quart d'heure (1er scan) et cumul" plein>
                {r.arrivees.length ? (
                  <div style={{ height: 240 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={r.arrivees} margin={{ right: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="heure" fontSize={11} />
                        <YAxis yAxisId="g" allowDecimals={false} fontSize={11} />
                        <YAxis yAxisId="d" orientation="right" allowDecimals={false} fontSize={11} />
                        <Tooltip labelFormatter={(h, x) => x?.[0] ? `${x[0].payload.jour} à ${h}` : h} />
                        <Legend wrapperStyle={{ fontSize: 11.5 }} />
                        <Bar yAxisId="g" dataKey="arrivees" name="Arrivées" fill={C.bleu} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                        <Line yAxisId="d" dataKey="cumul" name="Cumul" stroke={C.vert} strokeWidth={2} dot={false} isAnimationActive={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                ) : <Vide texte="Aucun scan enregistré." />}
              </Carte>

              <Carte titre="Présence par société" plein={isMobile}><Groupes lignes={r.par_societe} libelle="Société" /></Carte>
              <Carte titre="Présence par département" plein={isMobile}><Groupes lignes={r.par_departement} libelle="Département" /></Carte>

              <Carte titre="Boissons servies par quart d'heure">
                {r.boissons_quart_heure.length ? (
                  <div style={{ height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={r.boissons_quart_heure}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="heure" fontSize={11} /><YAxis allowDecimals={false} fontSize={11} /><Tooltip />
                        <Bar dataKey="boissons" name="Boissons" fill={C.ambre} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : <Vide texte="Aucune boisson servie." />}
              </Carte>
              <Carte titre="Boissons par catégorie (servies / prévues)">
                {r.boissons.par_categorie.length ? (
                  <div style={{ height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={r.boissons.par_categorie}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="label" fontSize={11} tickFormatter={v => v.length > 14 ? v.slice(0, 13) + '…' : v} /><YAxis allowDecimals={false} fontSize={11} /><Tooltip />
                        <Legend wrapperStyle={{ fontSize: 11.5 }} />
                        <Bar dataKey="boissons_prevues" name="Prévues" fill={C.gris} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                        <Bar dataKey="boissons_servies" name="Servies" fill={C.vert} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : <Vide texte="Aucun QR ni ticket." />}
              </Carte>
              <Carte titre="Boissons prises par code (répartition)">
                {r.repartition_boissons.length ? (
                  <div style={{ height: 200 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={r.repartition_boissons}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="boissons" fontSize={11} tickFormatter={v => `${v} boisson${v > 1 ? 's' : ''}`} /><YAxis allowDecimals={false} fontSize={11} />
                        <Tooltip labelFormatter={v => `${v} boisson(s)`} />
                        <Bar dataKey="codes" name="Codes" fill={C.violet} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : <Vide texte="Aucun QR ni ticket." />}
              </Carte>
              <Carte titre="Boissons par agent (qui a scanné)">
                {r.boissons.par_agent.length ? (
                  <div style={{ height: Math.max(140, r.boissons.par_agent.length * 30 + 30) }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={r.boissons.par_agent} layout="vertical" margin={{ left: 8, right: 16 }}>
                        <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                        <XAxis type="number" allowDecimals={false} fontSize={11} />
                        <YAxis type="category" dataKey="agent" width={110} fontSize={11} tickFormatter={v => v.length > 16 ? v.slice(0, 15) + '…' : v} />
                        <Tooltip /><Bar dataKey="boissons" name="Boissons" fill={C.navy} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : <Vide texte="Aucun scan." />}
              </Carte>

              <Carte titre={`🎰 Tombola (${r.tombola.length} tirage${r.tombola.length > 1 ? 's' : ''})`} plein>
                {r.tombola.length ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {r.tombola.map((t, i) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 12.5, padding: '7px 10px', background: '#f8fafc', borderRadius: 8, textDecoration: t.annule ? 'line-through' : 'none', color: t.annule ? '#64748b' : '#0f172a' }}>
                        <span><b>{t.lot || 'Lot'}</b> → {t.gagnant}{t.societe ? ` (${t.societe})` : ''}</span>
                        <span style={{ color: '#475569' }}>{fmtH(t.tire_le)} · parmi {t.nb_participants}{t.annule ? ' · absent, retiré' : ''}</span>
                      </div>
                    ))}
                  </div>
                ) : <Vide texte="Aucun tirage." />}
              </Carte>

              <Carte titre="Liste nominative" plein>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
                  <div role="tablist" style={{ display: 'flex', gap: 4 }}>
                    {[['absents', `Absents (${p.absents})`], ['presents', `Présents (${p.presents})`]].map(([k, l]) => (
                      <button key={k} role="tab" aria-selected={liste === k} onClick={() => setListe(k)}
                        style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: '1px solid #cbd5e1', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, background: liste === k ? C.navy : '#fff', color: liste === k ? '#fff' : '#334155' }}>{l}</button>
                    ))}
                  </div>
                  <input value={cherche} onChange={x => setCherche(x.target.value)} placeholder="Nom, société…" aria-label="Rechercher une personne"
                    style={{ flex: '1 1 160px', minHeight: 36, border: '1px solid #cbd5e1', borderRadius: 8, padding: '0 10px', fontSize: 14 }} />
                  <button onClick={() => csv(personnes, `${liste}_${evt.titre}.csv`)} disabled={!personnes.length}
                    style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: 'none', background: C.vert, color: '#fff', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>⬇ CSV</button>
                </div>
                {r.listes_tronquees && <div style={{ fontSize: 11.5, color: C.ambre, marginBottom: 6 }}>Liste limitée aux 500 premières personnes — l'export Excel contient tous les scannés.</div>}
                {personnes.length === 0 ? <Vide texte={liste === 'absents' ? 'Aucun absent.' : 'Aucun présent.'} /> : (
                  <div style={{ maxHeight: 320, overflowY: 'auto', display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(auto-fill, minmax(240px, 1fr))', gap: 6 }}>
                    {personnes.map((x, i) => (
                      <div key={i} style={{ fontSize: 12.5, padding: '6px 10px', background: '#f8fafc', borderRadius: 8, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.nom}</div>
                        <div style={{ color: '#475569', fontSize: 11.5 }}>{x.societe || '—'}{liste === 'presents' ? ` · arrivé ${fmtH(x.arrivee)} · ${x.boissons} boisson(s)` : ''}</div>
                      </div>
                    ))}
                  </div>
                )}
              </Carte>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
