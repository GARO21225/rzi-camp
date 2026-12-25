// Tableau de bord de la Guest House (refait le 23/12/2026, Edgar : « rien ne me plaît dans le dashboard »).
// Trois questions, dans l'ordre : qui est où (plan des chambres), que dois-je faire (une seule file, du plus urgent
// au moins urgent, action directe), que se passe-t-il ensuite (occupation des prochains jours). Données réelles
// uniquement : maquette, séjours, demandes, maintenance, entrepôt.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI, incidents as incidentsAPI } from '../api'
import { toast } from '../toast'
import FicheEspace from '../components/guesthouse/FicheEspace'
import { FenetreLoger, FenetreRefus } from '../components/guesthouse/TraiterDemande'
import { Badge, Btn, C, Ico, messageErreur, STYLE_GH, useEtroit } from '../components/guesthouse/ui'
import { unite } from '../utils/entrepot'
import { aFaire, suiteDepart, departInconnu, etatChambre, jourLocal as local, previsions } from '../utils/occupationGH'
import { FenetreEcart } from '../components/guesthouse/SuiviDemande'
import { FenetreSejour, TYPE_COURT } from '../components/guesthouse/Sejour'
import { ResidentsDeparts, STYLES_PAGE, syntheseChambres } from './GuestHouse'

const jourLong = d => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const jourCourt = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : 'sans date')
const pluriel = (n, un, des) => `${n} ${n > 1 ? des : un}`

// Type de résident (rattaché au séjour de la personne, pas à la chambre) : seconde lecture du plan
const TYPES = { permanent: [C.marque, '#fff', C.marque], semi_resident: [C.bleuClair, C.bleu, '#a9c6ec'], transitoire: [C.ambreClair, C.ambre, '#e3c48b'], '': ['#eceff1', '#55606b', '#cfd6da'] }

// États d'une chambre : couleur + mot (jamais la couleur seule)
const ETATS = {
  occupe: ['Occupée', C.marque, '#fff', C.marque], reserve: ['Réservée', C.ambreClair, C.ambre, '#e3c48b'],
  verifier: ['Départ dépassé', C.rougeClair, C.rouge, '#e2a49e'],
  disponible: ['Libre', C.vertClair, C.vert, '#a3d2b4'], indisponible: ['Indisponible', '#eceff1', '#55606b', '#cfd6da'],
}
// Quelqu'un y dort = occupée, même en panne ; départ dépassé = à confirmer (la chambre reste bloquée)
const cleEtat = p => etatChambre(p, local())

const STYLE = `
.tb-haut { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; margin-bottom: 16px; }
@media (min-width: 1100px) { .tb-haut { grid-template-columns: minmax(0, 1.55fr) minmax(360px, 1fr); } }
.tb-etage { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 10px; padding: 9px 0; border-top: 1px solid #eceff6; align-items: start; }
.tb-chambres { display: grid; grid-template-columns: repeat(auto-fill, minmax(98px, 1fr)); gap: 6px; }
.tb-ch { text-align: left; border-radius: 8px; border: 1px solid; padding: 7px 9px; min-height: 48px; font: inherit; cursor: pointer; min-width: 0; transition: transform .12s ease-out, box-shadow .15s ease-out; }
.tb-ch b, .tb-ch span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tb-ch b { font-size: 13px; } .tb-ch span { font-size: 12px; }
.tb-ch:active { transform: scale(.97); }
@media (hover: hover) and (pointer: fine) { .tb-ch:hover { box-shadow: 0 3px 10px rgba(19,33,31,.16); } }
@media (max-width: 767px) { .tb-etage { grid-template-columns: minmax(0, 1fr); gap: 5px; } .tb-chambres { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); } }
.tb-jours { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 3px; }
.tb-jour { display: flex; flex-direction: column; align-items: stretch; border: 0; background: transparent; padding: 4px 1px 6px; border-radius: 8px; font: inherit; color: inherit; cursor: pointer; min-width: 0; }
.tb-jour[aria-pressed=true] { background: ${C.marqueClair}; }
@media (hover: hover) and (pointer: fine) { .tb-jour:hover { background: ${C.fond}; } .tb-jour[aria-pressed=true]:hover { background: ${C.marqueClair}; } }
.tb-chiffres { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 0 !important; margin-bottom: 16px; overflow: hidden; gap: 1px; background: ${C.filet} !important; }
.tb-chiffres button { display: flex; flex-direction: column; align-items: flex-start; text-align: left; border: 0; background: #fff; padding: 13px 16px; font: inherit; color: inherit; cursor: pointer; min-width: 0; transition: background-color .15s ease-out; }
.tb-chiffres button:focus-visible { outline-offset: -2px; }
@media (hover: hover) and (pointer: fine) { .tb-chiffres button:hover { background: ${C.fond}; } }
@media (max-width: 999px) { .tb-chiffres { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.tb-bas { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 16px; }
`

export default function TableauBordGuestHouse() {
  const navigate = useNavigate()
  const [d, setD] = useState({})
  const [panne, setPanne] = useState(false)
  const [fiche, setFiche] = useState(null)
  const [loger, setLoger] = useState(null)
  const [refus, setRefus] = useState(null)
  const [sejour, setSejour] = useState(null)         // { genre, ref } : arrivée ou départ à confirmer
  const [ecart, setEcart] = useState(null)           // la demande a changé, pas la chambre
  const [version, setVersion] = useState(0)          // recharge la liste des résidents après une action
  const charger = useCallback(async () => {
    const poser = (k, p) => p.then(v => setD(x => ({ ...x, [k]: v }))).catch(() => setD(x => ({ ...x, [k]: x[k] || false })))
    poser('tableau', guesthouseAPI.tableau().then(r => r.data))
    poser('residents', guesthouseAPI.residents().then(r => r.data))
    poser('maintenance', incidentsAPI.stats().then(r => r.data))
    poser('stock', guesthouseAPI.warehouse.articles.list({ actifs: 1 }).then(r => r.data.results || r.data || []))
    poser('demandesStock', guesthouseAPI.warehouse.demandes.list({ ouvertes: 1 }).then(r => r.data))
    try {
      const l = await guesthouseAPI.batiments.list().then(r => r.data.results || r.data)
      const maquettes = await Promise.all(l.map(b => guesthouseAPI.batiments.maquette(b.id).then(r => r.data)))
      setD(x => ({ ...x, batiments: l, maquettes })); setPanne(false)
    } catch { setPanne(true) }
  }, [])
  useEffect(() => {
    charger()
    const i = setInterval(() => { if (!document.hidden) charger() }, 60000)
    return () => clearInterval(i)
  }, [charger])
  const apresAction = () => { setLoger(null); setRefus(null); setSejour(null); setEcart(null); setVersion(v => v + 1); charger() }

  const aujourdhui = d.residents?.date || local()
  const residents = d.residents?.residents || []
  const file = useMemo(() => aFaire(d.tableau, d.residents?.residents || [], aujourdhui, d.demandesStock || []), [d.tableau, d.residents, d.demandesStock, aujourdhui])
  const prete = async o => {
    try { await guesthouseAPI.occupations.preparee(o.id, true); toast.success(`${o.piece_code || o.appartement_code} est prête.`); charger() } catch (e) { toast.error(messageErreur(e)) }
  }

  return (
    <div className="ghx gh-page">
      <style>{STYLES_PAGE + STYLE_GH + STYLE}</style>
      <header className="ghx-tete" style={{ marginBottom: 18 }}>
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <h1>{d.batiments?.length === 1 ? d.batiments[0].nom : 'Guest House'}</h1>
          <div className="ghx-doux" style={{ marginTop: 3 }}>{jourLong(aujourdhui).replace(/^./, c => c.toUpperCase())}</div>
        </div>
        <div className="ghx-actions"><Btn ico="horloge" onClick={() => navigate('/planning')}>Planning</Btn><Btn ico="lit" onClick={() => navigate('/residences')}>Chambres</Btn>
          <Btn ico="valise" onClick={() => navigate('/demandes')}>Demandes</Btn></div>
      </header>
      {panne && (
        <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf', marginBottom: 16 }}>
          <span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>Le plan des chambres n'a pas pu être chargé.</span><Btn petit onClick={charger}>Réessayer</Btn>
        </div>
      )}
      <Chiffres d={d} aujourdhui={aujourdhui} />
      <div className="tb-haut">
        <PlanChambres maquettes={d.maquettes} residents={residents} aujourdhui={aujourdhui} onOuvrir={id => setFiche({ type: 'piece', id })} onAdmin={() => navigate('/parametrage?onglet=gh-admin')} />
        <AFaire onTransfert={() => navigate('/rotations?vue=aeroport')} onStock={x => navigate(`/warehouse?demande=${x.id}`)} file={file} pret={d.tableau !== undefined && d.residents !== undefined} indisponible={d.tableau === false}
          onEcart={setEcart} onLoger={setLoger} onRefuser={setRefus} onPrete={prete} onPreparer={() => navigate('/warehouse?vue=chambres')} onVoyage={d => navigate(`/demandes?demande=${d.id}`)}
          onSejour={x => setSejour({ genre: x.genre, ref: x.ref })} />
      </div>
      <ProchainsJours residents={residents} pret={!!d.residents} aujourdhui={aujourdhui} capacite={(d.maquettes || []).reduce((n, m) => n + syntheseChambres(m).total, 0)} />
      <Voyages t={d.tableau} onOuvrir={() => navigate('/rotations')} />
      <div style={{ margin: '16px 0' }}><ResidentsDeparts key={version} /></div>
      <div className="tb-bas">
        <Maintenance m={d.maintenance} onOuvrir={() => navigate('/maintenance')} />
        <Entrepot articles={d.stock} onOuvrir={() => navigate('/warehouse')} />
        <Solutions t={d.tableau} />
        <Modifications t={d.tableau} />
      </div>
      {fiche && <FicheEspace type={fiche.type} id={fiche.id} onClose={() => setFiche(null)} onOuvrir={(type, id) => setFiche({ type, id })} onChange={() => { setVersion(v => v + 1); charger() }} onEntrer={() => { setFiche(null); navigate('/guesthouse') }} />}
      {loger && <FenetreLoger demande={loger} onClose={() => setLoger(null)} onFait={apresAction} />}
      {sejour && <FenetreSejour sejour={sejour.ref} genre={sejour.genre} onClose={() => setSejour(null)} onFait={apresAction} />}
      {ecart && <FenetreEcart ecart={ecart} onClose={() => setEcart(null)} onFait={apresAction} />}
      {refus && <FenetreRefus demande={refus} onClose={() => setRefus(null)} onFait={apresAction} />}
    </div>
  )
}

/** État de chaque chambre et total, tous bâtiments confondus : même calcul pour les chiffres et pour le plan. */
function compterChambres(maquettes, residents, aujourdhui) {
  const depasses = Object.fromEntries(residents.filter(r => r.date_depart && r.date_depart < aujourdhui).map(r => [r.chambre, r.occupant]))
  const c = { total: 0 }
  ;(maquettes || []).forEach(m => m.niveaux.forEach(n => n.appartements.forEach(a => (a.pieces || []).forEach(p => {
    if (!p.est_chambre) return
    const k = cleEtat(p); c.total += 1; c[k] = (c[k] || 0) + 1
  }))))
  return { c, depasses, occupees: (c.occupe || 0) + (c.verifier || 0) }
}

// Tous les indicateurs de l'ancien tableau de bord, en une bande ; un clic mène au détail (23/12/2026, Edgar :
// « tu es sûr que le dashboard reprend toutes les synthèses et les KPI ? »).
function Chiffres({ d, aujourdhui }) {
  const { c, occupees } = compterChambres(d.maquettes, d.residents?.residents || [], aujourdhui)
  const k = d.tableau?.compteurs, v = x => (d.tableau === undefined ? '…' : x ?? '—')
  const ch = x => (d.maquettes ? x : '…')
  const cases = [
    ["Taux d'occupation", ch(c.total ? `${Math.round((occupees / c.total) * 100)} %` : '—'), c.total ? `${occupees} chambres sur ${c.total}` : 'aucune chambre', 'tb-plan'],
    ['Chambres libres', ch(c.disponible || 0), pluriel(c.reserve || 0, 'réservée', 'réservées') + (c.indisponible ? `, ${pluriel(c.indisponible, 'indisponible', 'indisponibles')}` : ''), 'tb-plan'],
    ['Nouvelles demandes', v(k?.nouvelles_demandes), 'voyage et hébergement', 'tb-faire', 1],
    ['À loger', v(k?.demandes_hebergement), 'sans chambre attribuée', 'tb-faire', 1],
    ['Chambres à préparer', v(k?.a_preparer), 'arrivées à venir', 'tb-faire', 1],
    ['Arrivées à venir', v(k?.arrivees), 'voyages et chambres, 30 jours', 'tb-voyages'],
    ['Départs à venir', v(k?.departs), 'voyages et chambres, 30 jours', 'tb-voyages'],
    ['Changements', v(k?.modifications_30j), 'sur les 30 derniers jours', 'tb-changements'],
  ]
  return (
    <section className="ghx-carte tb-chiffres" aria-label="Chiffres clés">
      {cases.map(([l, n, s, cible, agir]) => (
        <button key={l} type="button" onClick={() => document.getElementById(cible)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} aria-label={`${l} : ${n}, ${s}. Voir le détail`}>
          <span style={{ fontSize: 13, fontWeight: 600, color: C.doux }}>{l}</span>
          <span className="ghx-num" style={{ fontSize: 25, fontWeight: 700, lineHeight: 1.3, letterSpacing: '-.01em', color: agir && n > 0 ? C.ambre : C.encre }}>{n}</span>
          <span className="ghx-doux" style={{ fontSize: 12.5 }}>{s}</span>
        </button>))}
    </section>
  )
}

const heureCamp = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
function Voyages({ t, onOuvrir }) {
  const etroit = useEtroit(999)
  const [tout, setTout] = useState(false)
  const l = t?.voyages || [], vus = tout ? l : l.slice(0, 6)
  const sens = v => (v.sens === 'arrivee' ? <Badge ton="vert" ico="arrivee">Arrivée</Badge> : <Badge ton="ambre" ico="depart">Départ</Badge>)
  const trajet = v => `${v.origine || '—'} → ${v.destination || '—'}`
  const embarquement = v => [jourCourt(v.date_depart), v.heure_embarquement, v.lieu_embarquement].filter(Boolean).join(' · ')
  return (
    <section className="ghx-carte" aria-labelledby="tb-voyages" style={{ marginTop: 16 }}>
      <div className="ghx-tete" style={{ marginBottom: 8 }}><h2 id="tb-voyages" style={{ flex: 1, scrollMarginTop: 16 }}>Voyages des expatriés, 30 jours {t && <span className="ghx-doux" style={{ fontWeight: 500 }}>({l.length})</span>}</h2>
        <Btn genre="lien" petit onClick={onOuvrir}>Centre de Mobilité<Ico n="chevron" t={14} /></Btn></div>
      {etatCharge(t, () => (!l.length ? <div className="ghx-doux">Aucun voyage prévu.</div> : etroit ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map(v => (
          <li key={v.id} style={{ padding: '11px 0', borderTop: '1px solid #eceff6' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><b style={{ flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{v.nom}</b>{sens(v)}</div>
            <div style={{ color: C.texte, fontSize: 13.5, overflowWrap: 'anywhere' }}>{trajet(v)}{v.numero_vol ? ` · vol ${v.numero_vol}` : ''}</div>
            <div className="ghx-doux">{embarquement(v)}{v.arrivee_estimee ? ` · arrivée vers ${heureCamp(v.arrivee_estimee)}` : ''}</div>
          </li>))}</ul>
      ) : (
        <div style={{ overflowX: 'auto' }}><table className="ghx-table">
          <thead><tr>{['Voyageur', 'Sens', 'Trajet', 'Embarquement', 'Vol', 'Arrivée estimée'].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{vus.map(v => (
            <tr key={v.id} className="ghx-ligne"><td><span style={{ fontWeight: 600 }}>{v.nom}</span><div className="ghx-doux">{[v.societe, v.pays_origine].filter(Boolean).join(' · ')}</div></td><td>{sens(v)}</td>
              <td>{trajet(v)}</td><td>{embarquement(v)}</td><td>{v.numero_vol || '—'}</td><td style={{ whiteSpace: 'nowrap' }}>{v.arrivee_estimee ? heureCamp(v.arrivee_estimee) : '—'}</td></tr>))}</tbody>
        </table></div>)))}
      {l.length > 6 && <Btn genre="lien" petit onClick={() => setTout(x => !x)} style={{ marginTop: 6 }}>{tout ? 'Réduire' : `Tout afficher (${l.length})`}</Btn>}
    </section>
  )
}

function PlanChambres({ maquettes, residents, aujourdhui, onOuvrir, onAdmin }) {
  const [vue, setVue] = useState('etat')
  const { c, occupees } = compterChambres(maquettes, residents, aujourdhui)
  const etages = (maquettes || []).flatMap(m => [...m.niveaux].sort((a, b) => b.numero - a.numero).map(n => ({
    cle: `${m.batiment?.id}-${n.id}`, nom: n.nom || (n.numero ? `Niveau ${n.numero}` : 'Rez-de-chaussée'), batiment: maquettes.length > 1 ? m.batiment?.nom : '',
    chambres: n.appartements.flatMap(a => (a.pieces || []).filter(p => p.est_chambre)),
  }))).filter(e => e.chambres.length)
  // Occupant du jour (le dernier arrivé), sinon le prochain attendu
  const occupant = p => { const l = [...(p.occupants || [])].sort((a, b) => a.date_arrivee.localeCompare(b.date_arrivee)); return l.filter(o => o.date_arrivee <= aujourdhui).pop() || l[0] }
  const parType = {}
  etages.forEach(e => e.chambres.forEach(p => { const o = occupant(p); if (o) parType[o.type_resident || ''] = (parType[o.type_resident || ''] || 0) + 1 }))
  return (
    <section className="ghx-carte" aria-labelledby="tb-plan">
      <div className="ghx-tete" style={{ marginBottom: 12 }}><h2 id="tb-plan" style={{ flex: 1 }}>Chambres</h2>
        {c.total > 0 && <div role="group" aria-label="Couleurs du plan" style={{ display: 'flex', gap: 6 }}>{[['etat', 'État'], ['type', 'Type de résident']].map(([k, l]) => <Btn key={k} petit aria-pressed={vue === k} onClick={() => setVue(k)}>{l}</Btn>)}</div>}</div>
      {!maquettes ? <div role="status" className="ghx-doux">Chargement…</div> : !c.total ? (
        <div><p style={{ margin: '0 0 12px', color: C.texte }}>Aucune chambre enregistrée. Ajoutez-les une par une ou importez la liste.</p><Btn genre="plein" onClick={onAdmin}>Ajouter les chambres</Btn></div>
      ) : (
        <>
          <div className="ghx-tete" style={{ marginBottom: 14, gap: '8px 22px' }}>
            <div className="ghx-num" style={{ fontSize: 34, fontWeight: 700, lineHeight: 1, letterSpacing: '-.02em' }}>{occupees}<span style={{ fontSize: 18, color: C.doux, fontWeight: 500 }}> / {c.total} occupées</span></div>
            <ul style={{ display: 'flex', gap: '4px 16px', flexWrap: 'wrap', listStyle: 'none', margin: 0, padding: 0, fontSize: 13 }}>
              {vue === 'type' ? Object.entries(TYPES).map(([k, [fond, , bord]]) => (
                <li key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: 4, background: fond, border: `1px solid ${bord}` }} />{TYPE_COURT[k]} <b className="ghx-num">{parType[k] || 0}</b></li>))
                : Object.entries(ETATS).map(([k, [l, fond, , bord]]) => (['indisponible', 'verifier'].includes(k) && !c[k] ? null : (
                <li key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: 4, background: fond, border: `1px solid ${bord}` }} />{l} <b className="ghx-num">{c[k] || 0}</b></li>)))}
            </ul>
          </div>
          {etages.map(e => (
            <div key={e.cle} className="tb-etage">
              <div style={{ fontSize: 13, fontWeight: 600, color: C.doux, paddingTop: 6 }}>{e.nom}{e.batiment && <div style={{ fontWeight: 400, fontSize: 12 }}>{e.batiment}</div>}</div>
              <div className="tb-chambres">
                {e.chambres.map(p => {
                  const occ = occupant(p), qui = occ?.occupant_nom, parLeType = vue === 'type'
                  const [l, fond, texte, bord] = !parLeType ? ETATS[cleEtat(p)] : occ ? [TYPE_COURT[occ.type_resident || ''], ...TYPES[occ.type_resident || '']] : ['Libre', '#fff', C.doux, C.filet]
                  return (
                    <button key={p.id} type="button" className="tb-ch" onClick={() => onOuvrir(p.id)} style={{ background: fond, color: texte, borderColor: bord }}
                      title={`${p.code} · ${l}${qui ? ` · ${qui}` : ''}${occ ? ` · ${TYPE_COURT[occ.type_resident || '']}` : ''}`} aria-label={`Chambre ${p.code}, ${l}${qui ? `, ${qui}` : ''}${p.incidents_ouverts ? `, ${p.incidents_ouverts} panne en cours` : ''}`}>
                      <b>{p.code}</b><span>{p.incidents_ouverts > 0 && <Ico n="outil" t={11} />}{p.incidents_ouverts > 0 ? ' ' : ''}{parLeType && occ ? l : qui || l}</span>
                    </button>)
                })}
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  )
}

const GENRES = {
  ecart: ['rouge', 'alerte', x => (x.ref.plus_besoin ? `N'a plus besoin de la ${x.lieu}` : `${x.ref.changements.length ? 'Dates changées' : x.ref.voyage}, ${x.lieu} à vérifier`)],
  depart: ['rouge', 'depart', x => [x.retard ? 'Départ dépassé' : 'Départ prévu', suiteDepart(x.ref), x.lieu || 'chambre ?'].filter(Boolean).join(' · ')],
  bientot: ['ambre', 'depart', x => ['Part bientôt', suiteDepart(x.ref), x.ref.vol, x.lieu].filter(Boolean).join(' · ')], sansdate: ['ambre', 'horloge', x => `En transit, départ à renseigner · ${x.lieu}`],
  arrivee: ['vert', 'arrivee', x => `${x.retard ? 'Arrivée à confirmer' : 'Arrivée prévue'} · ${x.lieu || 'chambre ?'}`], preparer: ['ambre', 'lit', x => `Préparer ${x.lieu}`],
  destination: ['ambre', 'depart', x => `Parti de la chambre ${x.lieu}, destination à préciser`],
  transfert: ['ambre', 'valise', x => `Trajet aéroport à organiser · ${x.lieu}`],
  loger: ['bleu', 'lit', x => (x.ref.transit ? 'À loger pendant son voyage' : 'À loger')], voyage: ['marque', 'valise', x => `Demande de voyage${x.lieu ? ` · ${x.lieu}` : ''}`],
  stock: ['bleu', 'sortie', x => `Warehouse, ${x.ref.actions.includes('valider') ? 'à valider' : 'à remettre'} · ${x.ref.demandeur}`],
}
const COULEUR_TON = { marque: [C.marque, C.marqueClair], rouge: [C.rouge, C.rougeClair], ambre: [C.ambre, C.ambreClair], bleu: [C.bleu, C.bleuClair], vert: [C.vert, C.vertClair] }

function AFaire({ file, pret, indisponible, onEcart, onLoger, onRefuser, onPrete, onPreparer, onVoyage, onStock, onSejour, onTransfert }) {
  const [tout, setTout] = useState(false)
  const l = tout ? file : file.slice(0, 7)
  return (
    <section className="ghx-carte" aria-labelledby="tb-faire">
      <div className="ghx-tete" style={{ marginBottom: 6 }}><h2 id="tb-faire" style={{ flex: 1 }}>À faire</h2>{file.length > 0 && <Badge ton={file.some(x => x.retard) ? 'rouge' : 'gris'}>{file.length}</Badge>}</div>
      {!pret ? <div role="status" className="ghx-doux">Chargement…</div> : indisponible ? <div style={{ color: C.rouge }}>Liste indisponible pour le moment.</div> : !file.length ? (
        <div style={{ padding: '26px 0', textAlign: 'center', color: C.doux }}><span style={{ color: C.vert, display: 'inline-block' }}><Ico n="coche" t={26} /></span><div style={{ marginTop: 4 }}>Rien en attente.</div></div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {l.map(x => {
            const [ton, ico, texte] = GENRES[x.genre], [coul, fond] = COULEUR_TON[ton]
            return (
              <li key={x.cle} style={{ display: 'flex', alignItems: 'center', gap: '8px 11px', padding: '10px 0', borderTop: '1px solid #eceff6', flexWrap: 'wrap' }}>
                <span style={{ width: 34, height: 34, borderRadius: 9, background: fond, color: coul, display: 'grid', placeItems: 'center', flexShrink: 0 }}><Ico n={ico} /></span>
                <div style={{ flex: '1 1 150px', minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{x.nom || 'Sans nom'}</div>
                  <div style={{ fontSize: 13, color: x.retard ? C.rouge : C.doux }}>{texte(x)} · {jourCourt(x.date)}{x.fin ? ` au ${jourCourt(x.fin)}` : ''}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {x.genre === 'ecart' && <Btn petit genre="plein" onClick={() => onEcart(x.ref)}>Décider</Btn>}
                  {x.genre === 'depart' && <Btn petit onClick={() => onSejour(x)}>Départ</Btn>}
                  {x.genre === 'sansdate' && <Btn petit genre="plein" onClick={() => onSejour({ ...x, genre: 'depart' })}>Renseigner</Btn>}
                  {x.genre === 'destination' && <Btn petit genre="plein" onClick={() => onSejour(x)}>Où ?</Btn>}
                  {x.genre === 'transfert' && <Btn petit genre="plein" onClick={onTransfert}>Organiser</Btn>}
                  {x.genre === 'arrivee' && <Btn petit genre="plein" onClick={() => onSejour(x)}>Arrivé</Btn>}
                  {x.genre === 'preparer' && <><Btn petit onClick={onPreparer}>Préparer</Btn><Btn petit ico="coche" onClick={() => onPrete(x.ref)}>Prête</Btn></>}
                  {x.genre === 'voyage' && <Btn petit onClick={() => onVoyage(x.ref)}>Voir</Btn>}
                  {x.genre === 'stock' && <Btn petit onClick={() => onStock(x.ref)}>{x.ref.actions.includes('valider') ? 'Examiner' : 'Remettre'}</Btn>}
                  {x.genre === 'loger' && <>{!x.ref.transit && ['en_attente', 'proposition', 'acceptee'].includes(x.ref.statut) && <Btn petit genre="danger" onClick={() => onRefuser(x.ref)}>Refuser</Btn>}<Btn petit genre="plein" onClick={() => onLoger(x.ref)}>Loger</Btn></>}
                </div>
              </li>)
          })}
        </ul>
      )}
      {file.length > 7 && <Btn genre="lien" petit onClick={() => setTout(v => !v)} style={{ marginTop: 6 }}>{tout ? 'Réduire' : `Tout afficher (${file.length})`}</Btn>}
    </section>
  )
}

function ProchainsJours({ residents, pret, aujourdhui, capacite }) {
  const mobile = useEtroit(999)
  const nb = mobile ? 14 : 21
  const p = useMemo(() => previsions(residents, aujourdhui, nb), [residents, aujourdhui, nb])
  const [choix, setChoix] = useState(0)
  const sel = p[Math.min(choix, nb - 1)]
  const max = Math.max(capacite, ...p.map(x => x.loges), 1)
  const inconnus = residents.filter(r => departInconnu(r, aujourdhui)).length
  const listes = [['Arrivées', 'arrivee', sel.arrivees], ['Départs', 'depart', sel.departs]]
  return (
    <section className="ghx-carte" aria-labelledby="tb-jours">
      <div className="ghx-tete" style={{ marginBottom: 14 }}>
        <h2 id="tb-jours" style={{ flex: 1, minWidth: 200 }}>Les {nb} prochains jours</h2>
        <span className="ghx-doux">Personnes logées chaque nuit{capacite ? ` · ${pluriel(capacite, 'chambre', 'chambres')}` : ''}</span>
      </div>
      {!pret ? <div role="status" className="ghx-doux">Chargement…</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: mobile ? 'minmax(0,1fr)' : 'minmax(0,1fr) 250px', gap: mobile ? 14 : 24 }}>
          <div className="tb-jours" role="group" aria-label="Choisir un jour">
            {p.map((x, i) => {
              const dt = new Date(`${x.jour}T12:00:00`), we = [0, 6].includes(dt.getDay())
              return (
                <button key={x.jour} type="button" className="tb-jour" aria-pressed={i === choix} onClick={() => setChoix(i)} onFocus={() => setChoix(i)}
                  aria-label={`${jourLong(x.jour)} : ${pluriel(x.loges, 'personne logée', 'personnes logées')}, ${pluriel(x.arrivees.length, 'arrivée', 'arrivées')}, ${pluriel(x.departs.length, 'départ', 'départs')}`}>
                  <span className="ghx-num" style={{ fontSize: 12, fontWeight: 600, textAlign: 'center', color: C.texte }}>{x.loges}</span>
                  <span aria-hidden="true" style={{ height: 96, display: 'flex', alignItems: 'flex-end', background: '#eef1f8', borderRadius: 5, overflow: 'hidden', margin: '3px 0 5px' }}>
                    <span style={{ width: '100%', height: '100%', transformOrigin: 'bottom', transform: `scaleY(${x.loges / max})`, background: capacite && x.loges >= capacite ? C.ambre : C.marque, transition: 'transform .3s cubic-bezier(.23,1,.32,1)' }} />
                  </span>
                  <span className="ghx-num" style={{ fontSize: 11.5, textAlign: 'center', fontWeight: 600, color: C.vert, minHeight: 16, lineHeight: '16px' }}>{x.arrivees.length ? `+${x.arrivees.length}` : ''}</span>
                  <span className="ghx-num" style={{ fontSize: 11.5, textAlign: 'center', fontWeight: 600, color: C.ambre, minHeight: 16, lineHeight: '16px' }}>{x.departs.length ? `−${x.departs.length}` : ''}</span>
                  <span style={{ fontSize: 12, textAlign: 'center', fontWeight: i === 0 ? 700 : 500, color: we ? '#6b7490' : C.encre }}>{dt.getDate()}</span>
                </button>)
            })}
          </div>
          <div aria-live="polite">
            <div style={{ fontWeight: 700, marginBottom: 8 }}>{choix === 0 ? "Aujourd'hui" : jourLong(sel.jour).replace(/^./, c => c.toUpperCase())}</div>
            {listes.map(([titre, ico, l]) => (
              <div key={titre} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: ico === 'arrivee' ? C.vert : C.ambre }}><Ico n={ico} t={14} />{titre} ({l.length})</div>
                {l.length ? <ul style={{ listStyle: 'none', margin: '3px 0 0', padding: 0 }}>{l.slice(0, 6).map(r => <li key={r.id} style={{ fontSize: 13.5, padding: '2px 0', overflowWrap: 'anywhere' }}>{r.occupant || '—'} <span className="ghx-doux">{r.chambre || r.appartement}</span></li>)}
                  {l.length > 6 && <li className="ghx-doux">et {l.length - 6} de plus</li>}</ul> : <div className="ghx-doux">Aucune personne</div>}
              </div>
            ))}
          </div>
        </div>
      )}
      {inconnus > 0 && pret && <div className="ghx-doux" style={{ marginTop: 10 }}>{pluriel(inconnus, 'séjour sans date de départ valable est compté', 'séjours sans date de départ valable sont comptés')} comme présent{inconnus > 1 ? 's' : ''} chaque nuit.</div>}
    </section>
  )
}

function Resume({ titre, id, onOuvrir, lien, children }) {
  return (
    <section id={id} className="ghx-carte" aria-label={titre} style={{ scrollMarginTop: 16 }}>
      <div className="ghx-tete" style={{ marginBottom: 10 }}><h2 style={{ flex: 1 }}>{titre}</h2>{onOuvrir && <Btn genre="lien" petit onClick={onOuvrir}>{lien}<Ico n="chevron" t={14} /></Btn>}</div>
      {children}
    </section>
  )
}
const Lignes = ({ lignes }) => (
  <dl style={{ margin: 0 }}>{lignes.map(([l, n, ton]) => (
    <div key={l} style={{ display: 'flex', alignItems: 'baseline', padding: '8px 0', borderTop: '1px solid #eceff6' }}>
      <dt style={{ flex: 1, color: C.texte }}>{l}</dt><dd className="ghx-num" style={{ margin: 0, fontWeight: 700, fontSize: 17, color: n && ton ? ton : C.encre }}>{n}</dd></div>))}</dl>
)
const etatCharge = (v, f) => (v === undefined ? <div role="status" className="ghx-doux">Chargement…</div> : v === false ? <div className="ghx-doux">Indisponible pour le moment.</div> : f(v))

const Maintenance = ({ m, onOuvrir }) => (
  <Resume titre="Maintenance" lien="Ouvrir" onOuvrir={onOuvrir}>{etatCharge(m, x => <Lignes lignes={[['Pannes en cours', x.ouverts ?? 0], ['Délai dépassé', x.sla_depasse ?? 0, C.rouge], ['Critiques', x.critique ?? 0, C.rouge]]} />)}</Resume>
)
function Entrepot({ articles, onOuvrir }) {
  return (
    <Resume titre="Warehouse" lien="Ouvrir" onOuvrir={onOuvrir}>{etatCharge(articles, l => {
      const manque = l.filter(a => a.stock <= 0 || a.stock_bas).sort((a, b) => a.stock - b.stock)
      if (!l.length) return <div className="ghx-doux">Aucun article enregistré.</div>
      const epuises = manque.filter(a => a.stock <= 0).length
      return <><Lignes lignes={[['Articles au catalogue', l.length], ['Épuisés', epuises, C.rouge], ['Stock bas', manque.length - epuises, C.ambre]]} />
        {manque.slice(0, 3).map(a => (
          <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid #eceff6' }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{a.nom}</span>
            <Badge ton={a.stock <= 0 ? 'rouge' : 'ambre'}>{a.stock <= 0 ? 'Épuisé' : `${a.stock} ${unite(a.stock, a.unite)}`}</Badge></div>))}</>
    })}</Resume>
  )
}
/** Demandes d'hébergement déjà traitées : chambre, hôtel ou logement par ses propres moyens. */
const Solutions = ({ t }) => (
  <Resume titre="Hébergements attribués">{etatCharge(t, x => {
    const l = x.demandes_hebergement.filter(d => d.attribuee)
    return !l.length ? <div className="ghx-doux">Aucune demande en cours n'a encore de logement.</div> : <Repliable l={l} rendu={d => (
      <li key={d.id} style={{ padding: '8px 0', borderTop: '1px solid #eceff6', display: 'flex', gap: 8, alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{d.nom}</div><div className="ghx-doux">{jourCourt(d.date_debut)}{d.date_fin ? ` au ${jourCourt(d.date_fin)}` : ''}</div></div>
        <Badge ton={d.solution?.type === 'chambre' ? 'vert' : 'ambre'}>{d.solution?.libelle || 'Attribué'}</Badge></li>)} />
  })}</Resume>
)
function Repliable({ l, rendu, n = 5 }) {
  const [tout, setTout] = useState(false)
  return <><ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{(tout ? l : l.slice(0, n)).map(rendu)}</ul>
    {l.length > n && <Btn genre="lien" petit onClick={() => setTout(x => !x)}>{tout ? 'Réduire' : `Tout afficher (${l.length})`}</Btn>}</>
}
const Modifications = ({ t }) => (
  <Resume titre="Changements récents" id="tb-changements">{etatCharge(t, x => (!x.modifications.length ? <div className="ghx-doux">Aucun changement de voyage ou d'hébergement en 30 jours.</div> : (
    <Repliable l={x.modifications} rendu={(m, i) => (
      <li key={i} style={{ padding: '8px 0', borderTop: '1px solid #eceff6' }}>
        <div style={{ fontWeight: 600 }}>{m.nom || '—'} <span className="ghx-doux" style={{ fontWeight: 400 }}>{new Date(m.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}, par {m.par}</span></div>
        {m.changements.map((c, k) => <div key={k} style={{ fontSize: 13, color: C.texte, overflowWrap: 'anywhere' }}>{c.champ} : {String(c.avant ?? '—')} → <b>{String(c.apres ?? '—')}</b></div>)}
      </li>)} />)))}</Resume>
)
