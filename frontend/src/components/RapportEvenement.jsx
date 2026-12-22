// Rapport complet d'un événement (21/12/2026, demande d'Edgar : « lorsqu'un événement est clôturé
// on n'a plus accès aux données — rapports, statistiques, graphes, toute analyse possible »), puis
// version « waou » : bandeau nuit de mine (jauge dorée, chiffres qui montent, courbe d'affluence),
// podium des sociétés, classement des agents (sans tombola, demande d'Edgar). Fonctionne pour TOUT statut.
// Données réelles : /api/evenements/<id>/rapport/. Graphiques : une seule échelle par graphique.
import React, { useEffect, useMemo, useState } from 'react'
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'
import { imprimerHtml } from '../utils/impression'
import { esc } from '../utils/html'
import { useIsMobile } from '../hooks/useIsMobile'
import { Icone } from './rapportIcones'
import { OR, NUIT, SERIE, NEUTRE, MONO, STYLE_RAPPORT, Compteur, CourbesNiveau, Jauge, ChiffreNuit, Carte, Vide, Legende, Bulle, Piste, EtatCodes } from './rapportUi'

const fmtDT = (d) => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
const fmtH = (d) => d ? new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—'
const fmtJour = (d) => d ? new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''
const fmtDuree = (m) => m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`
const court = (v, n = 16) => v.length > n ? v.slice(0, n - 1) + '…' : v
const AXE = { fontSize: 11, fill: '#475569' }

function Groupes({ lignes, libelle }) {
  if (!lignes.length) return <Vide texte="Pas de QR personnel : répartition impossible." />
  const top = lignes.slice(0, 10).map(l => ({ ...l, absents: l.invites - l.presents }))
  return (
    <>
      <div style={{ height: Math.max(130, top.length * 32 + 30) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={top} layout="vertical" margin={{ left: 4, right: 12 }} barCategoryGap={6}>
            <CartesianGrid stroke="#eef2f7" horizontal={false} />
            <XAxis type="number" allowDecimals={false} tick={AXE} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="nom" width={112} tick={AXE} axisLine={false} tickLine={false} tickFormatter={v => court(v)} />
            <Tooltip cursor={{ fill: '#f1f5f9' }} content={<Bulle />} />
            <Bar dataKey="presents" name="Présents" stackId="a" fill={SERIE[0]} stroke="#fff" strokeWidth={2} isAnimationActive={false} />
            <Bar dataKey="absents" name="Absents" stackId="a" fill={NEUTRE} stroke="#fff" strokeWidth={2} radius={[0, 4, 4, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <Legende items={[['Présents', SERIE[0]], ['Absents', NEUTRE]]} />
      <details style={{ marginTop: 10 }}>
        <summary style={{ cursor: 'pointer', fontSize: 12.5, color: '#334155', fontWeight: 700, minHeight: 32, display: 'flex', alignItems: 'center' }}>Voir le tableau ({lignes.length})</summary>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead><tr style={{ color: '#475569', textAlign: 'right' }}>
              <th style={{ textAlign: 'left', padding: '6px' }}>{libelle}</th><th style={{ padding: 6 }}>Invités</th><th style={{ padding: 6 }}>Présents</th><th style={{ padding: 6 }}>Taux</th><th style={{ padding: 6 }}>Boissons</th>
            </tr></thead>
            <tbody>{lignes.map(l => (
              <tr key={l.nom} style={{ borderTop: '1px solid #f1f5f9', textAlign: 'right', fontFamily: MONO, fontSize: 12 }}>
                <td style={{ textAlign: 'left', padding: 6, fontFamily: 'inherit' }}>{l.nom}</td><td style={{ padding: 6 }}>{l.invites}</td><td style={{ padding: 6 }}>{l.presents}</td><td style={{ padding: 6, fontWeight: 700 }}>{l.taux} %</td><td style={{ padding: 6 }}>{l.boissons}</td>
              </tr>))}</tbody>
          </table>
        </div>
      </details>
    </>
  )
}

/** Tickets papier = personnes NON inscrites (« occasionnels ») : présentés / imprimés, boissons,
 *  catégories, heure d'arrivée, numéros jamais présentés. */
function TicketsOccasionnels({ t, isMobile }) {
  const maxArr = Math.max(1, ...t.arrivees.map(a => a.tickets))
  return (
    <section className="rz-carte rz-rev" style={{ gridColumn: '1 / -1', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 16, minWidth: 0, animationDelay: '80ms' }}>
      <div style={{ fontSize: 10.5, color: '#b45309', textTransform: 'uppercase', letterSpacing: '.1em', fontWeight: 800 }}>Tickets occasionnels</div>
      <h3 style={{ fontSize: 15, margin: '2px 0 14px', color: '#0f172a', fontWeight: 700 }}>Les personnes venues sans inscription</h3>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,280px) minmax(0,1fr) minmax(0,1fr)', gap: isMobile ? 16 : 22, alignItems: 'start' }}>

        {/* Le ticket : talon doré + chiffres */}
        <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: '64px minmax(0,1fr)', borderRadius: 14, overflow: 'hidden', background: `linear-gradient(135deg, #1a1408, ${NUIT})`, color: '#fff', border: `1px solid ${OR}66` }}>
          <div style={{ background: OR, color: '#1a1206', display: 'grid', placeItems: 'center', borderRight: '2px dashed #1a120655' }}>
            <span style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontSize: 11, fontWeight: 800, letterSpacing: '.18em', textTransform: 'uppercase' }}>Ticket</span>
          </div>
          <div style={{ padding: '12px 14px' }}>
            <div style={{ fontSize: 10.5, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '.1em', fontWeight: 700 }}>Présentés</div>
            <div style={{ fontFamily: MONO, fontSize: 30, fontWeight: 700, lineHeight: 1.15 }}><Compteur valeur={t.utilises} /><span style={{ fontSize: 15, color: '#94a3b8' }}> / {t.imprimes}</span></div>
            <div style={{ margin: '8px 0 6px' }}><Piste pct={t.taux} couleur={OR} hauteur={6} /></div>
            <div style={{ fontSize: 11.5, color: '#cbd5e1' }}>{t.taux} % des tickets imprimés · {t.part_participants} % des participants</div>
            <div style={{ display: 'flex', gap: 16, marginTop: 10 }}>
              <div><div style={{ fontFamily: MONO, fontSize: 17, fontWeight: 700 }}>{t.boissons_servies}<span style={{ fontSize: 12, color: '#94a3b8' }}> / {t.boissons_prevues}</span></div><div style={{ fontSize: 10.5, color: '#cbd5e1' }}>boissons servies</div></div>
              <div><div style={{ fontFamily: MONO, fontSize: 17, fontWeight: 700 }}>{String(t.moyenne_boissons).replace('.', ',')}</div><div style={{ fontSize: 10.5, color: '#cbd5e1' }}>par ticket présenté</div></div>
            </div>
          </div>
        </div>

        {/* Par catégorie de boisson */}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 8 }}>Par catégorie</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {t.par_categorie.map(c => (
              <div key={c.categorie || 'aucune'}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12.5, marginBottom: 5 }}>
                  <b>{c.label}</b>
                  <span style={{ fontFamily: MONO, fontSize: 12 }}><b>{c.utilises}</b><span style={{ color: '#475569' }}> / {c.imprimes} tickets</span></span>
                </div>
                <Piste pct={c.taux} couleur={SERIE[1]} hauteur={8} />
                <div style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>{c.boissons_servies} / {c.boissons_prevues} boissons servies ({c.taux_boissons} %)</div>
              </div>
            ))}
          </div>
        </div>

        {/* Heure d'arrivée + numéros jamais présentés */}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 8 }}>Heure de présentation</div>
          {t.arrivees.length ? (
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 90 }} role="img" aria-label={`Tickets présentés par quart d'heure : ${t.arrivees.map(a => `${a.heure} ${a.tickets}`).join(', ')}`}>
              {t.arrivees.map(a => (
                <div key={a.heure} title={`${a.heure} · ${a.tickets} ticket(s)`} style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                  <span style={{ fontFamily: MONO, fontSize: 10.5, color: '#334155' }}>{a.tickets}</span>
                  <div style={{ width: '100%', maxWidth: 26, height: Math.max(4, 56 * a.tickets / maxArr), background: OR, borderRadius: '4px 4px 0 0' }} />
                  <span style={{ fontSize: 10, color: '#475569' }}>{a.heure}</span>
                </div>
              ))}
            </div>
          ) : <Vide texte="Aucun ticket présenté." />}
          <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', margin: '14px 0 6px' }}>Jamais présentés ({t.jamais_utilises})</div>
          {t.numeros_inutilises.length ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: 96, overflowY: 'auto' }}>
              {t.numeros_inutilises.map(n => <span key={n} style={{ fontFamily: MONO, fontSize: 11.5, padding: '3px 8px', borderRadius: 99, background: '#f1f5f9', color: '#334155', border: '1px dashed #cbd5e1' }}>n° {n}</span>)}
            </div>
          ) : <div style={{ fontSize: 12, color: '#475569' }}>Tous les tickets ont été présentés.</div>}
        </div>
      </div>
      <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #e2e8f0' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 8 }}>Où en sont les {t.imprimes} tickets</div>
        <EtatCodes total={t.imprimes} termines={t.epuises} jamais={t.jamais_utilises} mot="tickets imprimés" />
      </div>
    </section>
  )
}

/** Podium des 3 sociétés les plus présentes (2e · 1re · 3e). */
function Podium({ lignes }) {
  const top = lignes.filter(l => l.presents > 0).slice(0, 3)
  if (top.length < 2) return null
  const ordre = [top[1], top[0], top[2]].filter(Boolean)
  const haut = { 0: 118, 1: 86, 2: 64 }
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 8, padding: '8px 0 2px' }}>
      {ordre.map(l => {
        const rang = top.indexOf(l)
        return (
          <div key={l.nom} style={{ flex: '1 1 0', maxWidth: 170, minWidth: 0, textAlign: 'center' }}>
            <div style={{ margin: '0 auto 4px', width: rang ? 26 : 32, height: rang ? 26 : 32, borderRadius: 99, display: 'grid', placeItems: 'center', fontFamily: MONO, fontWeight: 700, fontSize: rang ? 12 : 14, background: rang ? '#e2e8f0' : OR, color: rang ? '#334155' : '#1a1206' }}>{rang + 1}</div>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.nom}>{l.nom}</div>
            <div style={{ fontSize: 11.5, color: '#475569', marginBottom: 6 }}>{l.taux} % présents</div>
            <div className="rz-rev" style={{ height: haut[rang], borderRadius: '10px 10px 0 0', background: rang ? 'linear-gradient(180deg,#334155,#1e293b)' : `linear-gradient(180deg,${OR},#b45309)`, color: '#fff', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 10, fontFamily: MONO, fontWeight: 700, fontSize: rang ? 18 : 24, animationDelay: `${200 + rang * 120}ms`, transformOrigin: 'bottom' }}>
              {l.presents}
            </div>
          </div>
        )
      })}
    </div>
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
  <div>Personnes présentes<b>${p.presence_mesuree ? `${p.participants} / ${p.attendus}` : '—'}</b>${p.presence_mesuree ? p.taux_presence + ' %' : 'non mesurée'}</div>
  <div>Tickets papier utilisés<b>${p.tickets_utilises} / ${p.tickets_papier}</b></div>
  <div>Boissons servies<b>${b.boissons_servies} / ${b.boissons_prevues}</b>${b.taux} %</div>
  <div>Pic d'arrivées<b>${r.pic_arrivees ? esc(r.pic_arrivees.heure) : '—'}</b>${r.pic_arrivees ? r.pic_arrivees.arrivees + ' arrivée(s)' : ''}</div></div>
  ${r.tickets.imprimes ? `<h2>Tickets occasionnels</h2><div>${r.tickets.utilises} présentés sur ${r.tickets.imprimes} imprimés (${r.tickets.taux} %) · ${r.tickets.boissons_servies} boisson(s) servie(s) sur ${r.tickets.boissons_prevues} · ${r.tickets.part_participants} % des participants</div><div>${r.tickets.epuises} ont reçu toutes leurs boissons + ${r.tickets.utilises - r.tickets.epuises} une partie seulement + ${r.tickets.jamais_utilises} jamais présentés = ${r.tickets.imprimes} tickets${r.tickets.numeros_inutilises.length ? ' · jamais présentés : n° ' + esc(r.tickets.numeros_inutilises.join(', ')) : ''}</div>${table(['Catégorie', 'Imprimés', 'Présentés', 'Taux', 'Boissons servies', 'Prévues'], r.tickets.par_categorie.map(c => [c.label, c.imprimes, c.utilises, c.taux + ' %', c.boissons_servies, c.boissons_prevues]))}` : ''}
  <h2>Par société</h2>${table(['Société', 'Invités', 'Présents', 'Taux', 'Boissons'], r.par_societe.map(l => [l.nom, l.invites, l.presents, l.taux + ' %', l.boissons]))}
  <h2>Par département</h2>${table(['Département', 'Invités', 'Présents', 'Taux', 'Boissons'], r.par_departement.map(l => [l.nom, l.invites, l.presents, l.taux + ' %', l.boissons]))}
  <h2>Arrivées par quart d'heure</h2>${table(['Heure', 'Arrivées', 'Cumul'], r.arrivees.map(a => [`${a.jour} ${a.heure}`, a.arrivees, a.cumul]))}
  <h2>Boissons par catégorie</h2>${table(['Catégorie', 'Prévues', 'Servies', 'Restantes', 'Taux'], r.boissons.par_categorie.map(c => [c.label, c.boissons_prevues, c.boissons_servies, c.boissons_restantes, c.taux + ' %']))}
  <h2>Boissons par agent</h2>${table(['Agent', 'Boissons'], r.boissons.par_agent.map(a => [a.agent, a.boissons]))}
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
  const [pptEnCours, setPptEnCours] = useState(false)
  const powerPoint = async () => {
    setPptEnCours(true)
    try {
      const { telechargerRapportPptx } = await import('../utils/rapportPptx')
      await telechargerRapportPptx(r)
      toast.success('PowerPoint prêt')
    } catch (x) {
      console.error('PowerPoint du rapport', x)
      toast.error('PowerPoint non créé : vérifiez la connexion puis réessayez')
    } finally { setPptEnCours(false) }
  }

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
  const mesure = !!(p?.presence_mesuree && p?.attendus)
  const maxAgent = Math.max(1, ...(r?.boissons?.par_agent || []).map(a => a.boissons))
  const btn = { background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.18)', color: '#fff', borderRadius: 10, cursor: 'pointer', minHeight: 40, minWidth: 40, padding: '0 12px', fontSize: 12.5, fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }

  const boutonPpt = (
    <button className="rz-btn" onClick={powerPoint} disabled={!r || pptEnCours} aria-busy={pptEnCours}
      style={{ ...btn, background: OR, border: `1px solid ${OR}`, color: '#1a1206', width: isMobile ? '100%' : undefined, minHeight: isMobile ? 44 : 40, opacity: r ? 1 : .5 }}>
      <Icone nom="diapo" />{pptEnCours ? 'Création…' : isMobile ? 'Télécharger en PowerPoint' : 'PowerPoint'}
    </button>
  )

  return (
    <div role="dialog" aria-modal="true" aria-label={`Rapport — ${evt.titre}`}
      style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,.72)', backdropFilter: 'blur(6px)', zIndex: 1100, display: 'flex', justifyContent: 'center', padding: isMobile ? 0 : 16 }}
      onClick={x => x.target === x.currentTarget && onFermer()}>
      <style>{STYLE_RAPPORT}</style>
      <div style={{ background: '#f4f6fa', borderRadius: isMobile ? 0 : 20, width: '100%', maxWidth: 1180, height: '100%', overflowY: 'auto', alignSelf: 'stretch', boxShadow: '0 30px 80px rgba(0,0,0,.45)' }}>

        {/* ── Bandeau nuit de mine ─────────────────────────────────────────── */}
        <header style={{ position: 'relative', overflow: 'hidden', background: `linear-gradient(160deg, ${NUIT} 0%, #111a2e 55%, #1a1408 100%)`, color: '#fff', padding: isMobile ? '12px 14px 18px' : '16px 24px 24px' }}>
          <CourbesNiveau />
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5, letterSpacing: '.14em', textTransform: 'uppercase', fontWeight: 800, color: OR, border: `1px solid ${OR}55`, borderRadius: 99, padding: '3px 10px', whiteSpace: 'nowrap' }}><Icone nom="rapport" taille={13} />{isMobile ? 'Rapport' : "Rapport d'événement"}</span>
            {e && <span style={{ fontSize: 11, fontWeight: 700, borderRadius: 99, padding: '3px 10px', background: e.statut === 'annule' ? 'rgba(236,70,71,.18)' : 'rgba(0,184,148,.18)', color: e.statut === 'annule' ? '#fca5a5' : '#6ee7b7' }}>{e.statut_label}</span>}
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              {!isMobile && boutonPpt}
              <a className="rz-btn" href={evtAPI.exportScannesCsvUrl(evt.id)} target="_blank" rel="noreferrer" style={btn} aria-label="Exporter en Excel"><Icone nom="telecharger" />{isMobile ? '' : 'Excel'}</a>
              <button className="rz-btn" style={btn} disabled={!r} onClick={() => r && imprimerHtml(rapportHtml(r), `Rapport — ${evt.titre}`)} aria-label="Imprimer le rapport"><Icone nom="imprimer" />{isMobile ? '' : 'Imprimer'}</button>
              <button className="rz-btn" style={{ ...btn, padding: 0 }} onClick={onFermer} aria-label="Fermer"><Icone nom="fermer" /></button>
            </div>
          </div>

          <div role="heading" aria-level={2} className="rz-rev" style={{ position: 'relative', color: '#fff', margin: isMobile ? '14px 0 4px' : '18px 0 4px', fontSize: isMobile ? 24 : 34, lineHeight: 1.1, fontWeight: 800, letterSpacing: '-.02em', textWrap: 'balance' }}>{evt.titre}</div>
          {e && (
            <div className="rz-rev" style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 12.5, color: '#cbd5e1', animationDelay: '60ms' }}>
              <span style={{ textTransform: 'capitalize' }}>{fmtJour(e.date_debut)}</span>
              <span>{fmtH(e.date_debut)}{e.date_fin ? ` → ${fmtH(e.date_fin)}` : ''} · {fmtDuree(e.duree_min)}</span>
              {e.lieu && <span>{e.lieu}</span>}
              <span>{e.type_label}</span>
              {e.groupe && <span>Groupe : {e.groupe}</span>}
              {e.obligatoire && <span style={{ color: '#fca5a5', fontWeight: 700 }}>Obligatoire</span>}
            </div>
          )}

          {isMobile && r && <div style={{ position: 'relative', marginTop: 12 }}>{boutonPpt}</div>}

          {!r ? (
            <div style={{ position: 'relative', padding: '40px 0 20px', color: '#cbd5e1' }}>{erreur || 'Chargement du rapport…'}</div>
          ) : (
            <div style={{ position: 'relative', marginTop: isMobile ? 16 : 22, display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'auto minmax(0,1fr) minmax(0,1.2fr)', gap: isMobile ? 16 : 28, alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', justifyContent: isMobile ? 'center' : 'flex-start' }}>
                <Jauge pct={p.taux_presence} libelle="présence" mesure={mesure} taille={isMobile ? 118 : 140} />
                {isMobile && <Jauge pct={d.taux_lecture} libelle="ont lu" taille={96} />}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '14px 18px' }}>
                <ChiffreNuit titre="Personnes présentes" valeur={mesure ? p.participants : null} total={mesure ? p.attendus : null} sous={mesure ? 'sur les QR et tickets prévus' : 'non mesurée (aucun code)'} delai={100} />
                {p.qr_personnels > 0
                  ? <ChiffreNuit titre="Invités présents" valeur={p.presents} total={p.qr_personnels} sous={r.tickets.utilises ? `+ ${r.tickets.utilises} avec ticket` : 'QR personnels'} delai={160} />
                  : <ChiffreNuit titre="Venus avec ticket" valeur={r.tickets.utilises} total={r.tickets.imprimes} sous="aucun QR personnel" delai={160} />}
                <ChiffreNuit titre="Notifiés" valeur={d.notifies} sous={`${d.taux_lecture} % ont lu`} delai={220} />
                <ChiffreNuit titre="Boissons" valeur={b.boissons_servies} total={b.boissons_prevues} sous={`${b.taux} % servies`} delai={280} />
              </div>
              <div className="rz-rev" style={{ animationDelay: '320ms', minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <div style={{ fontSize: 10.5, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '.1em', fontWeight: 700 }}>Remplissage de la salle</div>
                  {r.pic_arrivees && <div style={{ fontSize: 11.5, color: OR, fontWeight: 700 }}>Pic {r.pic_arrivees.heure} · {r.pic_arrivees.arrivees} arrivées</div>}
                </div>
                {r.arrivees.length ? (
                  <div style={{ height: isMobile ? 110 : 130 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={r.arrivees} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
                        <defs>
                          <linearGradient id="rzAffluence" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0" stopColor={OR} stopOpacity=".55" /><stop offset="1" stopColor={OR} stopOpacity="0" />
                          </linearGradient>
                        </defs>
                        <XAxis dataKey="heure" tick={{ fontSize: 10.5, fill: '#cbd5e1' }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                        <YAxis hide />
                        <Tooltip cursor={{ stroke: '#ffffff55' }} content={<Bulle formatLabel={(h, x) => `${x[0]?.payload.jour} à ${h}`} />} />
                        <Area type="monotone" dataKey="cumul" name="Personnes arrivées" stroke={OR} strokeWidth={2} fill="url(#rzAffluence)" isAnimationActive={false}
                          activeDot={{ r: 5, fill: OR, stroke: NUIT, strokeWidth: 2 }} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : <div style={{ fontSize: 12.5, color: '#cbd5e1', padding: '24px 0' }}>Aucun scan enregistré.</div>}
              </div>
            </div>
          )}
        </header>

        {r && (
          <div style={{ padding: isMobile ? 10 : 20, display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))', gap: isMobile ? 10 : 14 }}>

            {r.tickets.imprimes > 0 && <TicketsOccasionnels t={r.tickets} isMobile={isMobile} />}

            {r.par_societe.filter(l => l.presents).length >= 2 && (
              <Carte sur="Classement" titre="Les sociétés les plus présentes" delai={60}>
                <Podium lignes={r.par_societe} />
              </Carte>
            )}

            <Carte sur="Affluence" titre="Arrivées par quart d'heure" delai={100}>
              {r.arrivees.length ? (
                <div style={{ height: 210 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={r.arrivees} margin={{ right: 4, left: -18 }}>
                      <CartesianGrid stroke="#eef2f7" vertical={false} />
                      <XAxis dataKey="heure" tick={AXE} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={AXE} axisLine={false} tickLine={false} />
                      <Tooltip cursor={{ fill: '#f1f5f9' }} content={<Bulle formatLabel={(h, x) => `${x[0]?.payload.jour} à ${h}`} />} />
                      <Bar dataKey="arrivees" name="Arrivées" fill={SERIE[0]} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <Vide texte="Aucun scan enregistré." />}
            </Carte>

            <Carte sur="Présence" titre="Par société" delai={140}><Groupes lignes={r.par_societe} libelle="Société" /></Carte>
            <Carte sur="Présence" titre="Par département" delai={180}><Groupes lignes={r.par_departement} libelle="Département" /></Carte>

            <Carte sur="Boissons" titre="Servies par catégorie" delai={220}
              aside={<div style={{ fontFamily: MONO, fontSize: 20, fontWeight: 700, color: '#b45309' }}><Compteur valeur={b.taux} suffixe="%" /></div>}>
              {r.boissons.par_categorie.length ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {r.boissons.par_categorie.map(c => (
                    <div key={c.categorie || 'aucune'}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, marginBottom: 6 }}>
                        <b>{c.label}</b>
                        <span style={{ fontFamily: MONO, fontSize: 12.5 }}><b>{c.boissons_servies}</b><span style={{ color: '#475569' }}> / {c.boissons_prevues} · {c.taux} %</span></span>
                      </div>
                      <Piste pct={c.taux} couleur={SERIE[1]} hauteur={10} />
                      <div style={{ fontSize: 11.5, color: '#475569', marginTop: 4 }}>{c.boissons_restantes} boisson(s) non servie(s)</div>
                      <div style={{ marginTop: 10 }}><EtatCodes total={c.codes} termines={c.epuises} jamais={c.jamais_scannes} mot="QR et tickets" /></div>
                    </div>
                  ))}
                </div>
              ) : <Vide texte="Aucun QR ni ticket." />}
            </Carte>

            <Carte sur="Boissons" titre="Rythme du service (par quart d'heure)" delai={260}>
              {r.boissons_quart_heure.length ? (
                <div style={{ height: 210 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={r.boissons_quart_heure} margin={{ right: 4, left: -18 }}>
                      <CartesianGrid stroke="#eef2f7" vertical={false} />
                      <XAxis dataKey="heure" tick={AXE} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={AXE} axisLine={false} tickLine={false} />
                      <Tooltip cursor={{ fill: '#f1f5f9' }} content={<Bulle />} />
                      <Bar dataKey="boissons" name="Boissons" fill={SERIE[1]} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <Vide texte="Aucune boisson servie." />}
            </Carte>

            <Carte sur="Boissons" titre="Combien chaque code a reçu" delai={300}>
              {r.repartition_boissons.length ? (
                <div style={{ height: 190 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={r.repartition_boissons} margin={{ right: 4, left: -18 }}>
                      <CartesianGrid stroke="#eef2f7" vertical={false} />
                      <XAxis dataKey="boissons" tick={AXE} axisLine={false} tickLine={false} tickFormatter={v => `${v}`} />
                      <YAxis allowDecimals={false} tick={AXE} axisLine={false} tickLine={false} />
                      <Tooltip cursor={{ fill: '#f1f5f9' }} content={<Bulle formatLabel={v => `${v} boisson(s) reçue(s)`} />} />
                      <Bar dataKey="codes" name="Codes" fill={SERIE[2]} radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <Vide texte="Aucun QR ni ticket." />}
              <div style={{ fontSize: 11.5, color: '#475569' }}>Axe horizontal : nombre de boissons reçues par QR / ticket.</div>
            </Carte>

            <Carte sur="Équipe" titre="Boissons servies par agent" delai={340}>
              {r.boissons.par_agent.length ? (
                <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {r.boissons.par_agent.map((a, i) => (
                    <li key={a.agent} style={{ display: 'grid', gridTemplateColumns: '28px minmax(0,1fr) auto', alignItems: 'center', gap: 10 }}>
                      <span style={{ width: 28, height: 28, borderRadius: 99, display: 'grid', placeItems: 'center', fontFamily: MONO, fontSize: 12, fontWeight: 700, background: i ? '#f1f5f9' : OR, color: i ? '#334155' : '#1a1206' }}>{i + 1}</span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 }}>{a.agent}</div>
                        <Piste pct={100 * a.boissons / maxAgent} couleur={i ? '#334155' : OR} hauteur={6} />
                      </div>
                      <b style={{ fontFamily: MONO, fontSize: 14 }}>{a.boissons}</b>
                    </li>
                  ))}
                </ol>
              ) : <Vide texte="Aucun scan." />}
            </Carte>

            <Carte sur="Liste nominative" titre={liste === 'absents' ? 'Qui manquait' : 'Qui était là'} plein delai={420}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
                <div role="tablist" aria-label="Liste" style={{ display: 'flex', gap: 4, background: '#f1f5f9', padding: 3, borderRadius: 10 }}>
                  {[['absents', `Absents · ${p.absents}`], ['presents', `Présents · ${p.presents}`]].map(([k, l]) => (
                    <button key={k} role="tab" aria-selected={liste === k} onClick={() => setListe(k)}
                      style={{ minHeight: 36, padding: '0 14px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, background: liste === k ? '#fff' : 'transparent', color: liste === k ? '#0f172a' : '#475569', boxShadow: liste === k ? '0 1px 3px rgba(15,23,42,.15)' : 'none', transition: 'background-color .15s ease-out, box-shadow .15s ease-out' }}>{l}</button>
                  ))}
                </div>
                <input value={cherche} onChange={x => setCherche(x.target.value)} placeholder="Nom, société…" aria-label="Rechercher une personne"
                  style={{ flex: '1 1 160px', minHeight: 40, border: '1px solid #cbd5e1', borderRadius: 10, padding: '0 12px', fontSize: 16 }} />
                <button onClick={() => csv(personnes, `${liste}_${evt.titre}.csv`)} disabled={!personnes.length}
                  className="rz-btn" style={{ minHeight: 40, padding: '0 14px', borderRadius: 10, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icone nom="telecharger" /> CSV</button>
              </div>
              {r.listes_tronquees && <div style={{ fontSize: 11.5, color: '#b45309', marginBottom: 6 }}>Liste limitée aux 500 premières personnes — l'export Excel contient tous les scannés.</div>}
              {personnes.length === 0 ? <Vide texte={liste === 'absents' ? 'Aucun absent.' : 'Aucun présent.'} /> : (
                <div style={{ maxHeight: 340, overflowY: 'auto', display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(auto-fill, minmax(250px, 1fr))', gap: 6 }}>
                  {personnes.map((x, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, padding: '7px 10px', background: '#f8fafc', borderRadius: 10, minWidth: 0 }}>
                      <span aria-hidden="true" style={{ width: 32, height: 32, borderRadius: 99, flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: 11.5, fontWeight: 800, background: liste === 'absents' ? '#e2e8f0' : '#dbeafe', color: liste === 'absents' ? '#475569' : '#1e3a8a' }}>
                        {x.nom.split(' ').slice(0, 2).map(m => m[0]).join('')}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.nom}</div>
                        <div style={{ color: '#475569', fontSize: 11.5 }}>{x.societe || '—'}{liste === 'presents' ? ` · ${fmtH(x.arrivee)} · ${x.boissons} boisson(s)` : ''}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Carte>

            <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: '#475569', textAlign: 'center', padding: '4px 0 12px' }}>
              {e.cree_par ? `Créé par ${e.cree_par} · ` : ''}{fmtDT(e.date_debut)} · données réelles de l'application (notifications et scans)
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
