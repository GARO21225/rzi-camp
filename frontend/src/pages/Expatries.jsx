// Fiches des expatriés et des personnes logées à la Guest House (étape 4 du plan, 23/12/2026) : la liste dit où est chacun,
// la fiche rassemble logement, parcours, séjours, hôtels, transferts, voyages, demandes et plaintes. Serveur : guesthouse/personnes.py.
import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { guesthouseAPI } from '../api'
import { FenetreBillet, FenetreHotel, Fil, STYLE_PARCOURS } from '../components/guesthouse/Parcours'
import { Badge, Btn, C, STYLE_GH, useEtroit, useTranche } from '../components/guesthouse/ui'
import { jourCourt } from '../utils/parcours'

const fr = d => (d ? new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const periode = (a, b) => [fr(a), fr(b)].filter(Boolean).join(' au ')
const TON_LIEU = { guesthouse: 'marque', camp: 'vert', hotel: 'ambre', voyage: 'bleu' }
const TON_STATUT = { en_cours: 'marque', prevue: 'ambre', en_voyage: 'bleu', planifie: 'ambre', en_attente: 'ambre', proposition: 'ambre', nouvelle: 'ambre', annulee: 'gris', annule: 'gris', rejetee: 'rouge', validee: 'vert' }
const LIEUX = [['', 'Tous'], ['guesthouse', 'À la Guest House'], ['camp', 'Au camp'], ['hotel', "À l'hôtel"], ['voyage', 'En route'], ['aucun', 'Lieu inconnu']]

const STYLE = `
.ex-ligne { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1.2fr) minmax(0, 1fr); gap: 4px 14px; width: 100%; align-items: center; text-align: left; border: 0; border-top: 1px solid #eceff6; background: transparent; padding: 12px 6px; font: inherit; color: inherit; cursor: pointer; }
.ex-liste li:first-child .ex-ligne { border-top: 0; }
@media (hover: hover) and (pointer: fine) { .ex-ligne:hover { background: ${C.fond}; } }
@media (max-width: 767px) { .ex-ligne { grid-template-columns: minmax(0, 1fr); } }
.ex-grille { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 16px; align-items: start; }
.ex-grille li { padding: 11px 0; border-top: 1px solid #eceff6; }
.ex-grille li:first-child { border-top: 0; }
`

export default function Expatries() {
  const { id } = useParams()
  return <div className="ghx"><style>{STYLE_GH + STYLE_PARCOURS + STYLE}</style>{id ? <Fiche id={id} key={id} /> : <Liste />}</div>
}

function Liste() {
  const naviguer = useNavigate()
  const [l, setL] = useState(null), [panne, setPanne] = useState(false), [q, setQ] = useState(''), [ou, setOu] = useState('')
  const charger = useCallback(() => guesthouseAPI.fiches.liste().then(r => { setL(r.data.personnes); setPanne(false) }).catch(() => setPanne(true)), [])
  useEffect(() => { charger() }, [charger])
  const cherche = q.trim().toLowerCase()
  const vus = (l || []).filter(p => (!ou || (ou === 'aucun' ? !p.lieu : p.lieu?.genre === ou)) && (!cherche || `${p.nom} ${p.societe} ${p.pays} ${p.site} ${p.lieu?.libelle || ''}`.toLowerCase().includes(cherche)))
  const [affiches, fin] = useTranche(vus, `${q}|${ou}`)
  const compte = k => (l || []).filter(p => (k === 'aucun' ? !p.lieu : p.lieu?.genre === k)).length
  return (
    <>
      <header style={{ marginBottom: 16 }}><h1>Expatriés et résidents</h1><div className="ghx-doux" style={{ marginTop: 3 }}>Où est chacun, et ce qui vient ensuite</div></header>
      <div className="ghx-tete" style={{ marginBottom: 12, gap: 8 }}>
        <input className="ghx-in" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Nom, société, pays, site ou chambre" aria-label="Chercher une personne" style={{ flex: '1 1 220px', maxWidth: 340 }} />
        <div role="group" aria-label="Filtrer par lieu" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{LIEUX.filter(([k]) => !k || compte(k)).map(([k, t]) => <Btn key={k} petit aria-pressed={ou === k} onClick={() => setOu(k)}>{t}{k && <span className="ghx-num" style={{ color: C.doux }}>{compte(k)}</span>}</Btn>)}</div>
      </div>
      {panne && <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf' }}><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>La liste n'a pas pu être chargée.</span><Btn petit onClick={charger}>Réessayer</Btn></div>}
      {!l ? !panne && <div role="status" className="ghx-doux">Chargement…</div> : !vus.length ? <div className="ghx-carte">{l.length ? 'Personne ne correspond.' : 'Aucun expatrié. Cochez « Personnel expatrié » sur une fiche dans Personnel.'}</div> : (
        <ul className="ghx-carte ex-liste" style={{ listStyle: 'none', margin: 0, padding: '4px 12px' }}>{affiches.map(p => (
          <li key={p.id}><button type="button" className="ex-ligne" onClick={() => naviguer(`/expatries/${p.id}`)}>
            <span style={{ minWidth: 0 }}><b style={{ overflowWrap: 'anywhere' }}>{p.nom}</b><span className="ghx-doux" style={{ display: 'block' }}>{[p.societe, p.pays, p.site].filter(Boolean).join(', ')}</span></span>
            <span>{p.lieu ? <Badge ton={TON_LIEU[p.lieu.genre]}><span style={{ whiteSpace: 'normal' }}>{p.lieu.libelle}</span></Badge> : <span className="ghx-doux">Lieu non enregistré</span>}</span>
            <span className="ghx-doux">{p.prochaine ? `Prochaine étape le ${jourCourt(p.prochaine)}` : ''}{p.a_faire > 0 && <span style={{ color: C.ambre, fontWeight: 600, display: 'block' }}>{p.a_faire} à compléter</span>}</span>
          </button></li>))}</ul>)}
      {fin}
    </>
  )
}

function Rubrique({ titre, d, vide, rendu }) {
  const [tout, setTout] = useState(false)
  const l = tout ? d.lignes : d.lignes.slice(0, 5)
  return (
    <section className="ghx-carte"><h2>{titre} <span className="ghx-doux" style={{ fontWeight: 500 }}>({d.total})</span></h2>
      {!d.total ? <div className="ghx-doux" style={{ marginTop: 8 }}>{vide}</div> : <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0 }}>{l.map(x => <li key={x.id}>{rendu(x)}</li>)}</ul>}
      {d.lignes.length > 5 && <Btn genre="lien" petit onClick={() => setTout(v => !v)}>{tout ? 'Réduire' : `Tout afficher (${d.lignes.length})`}</Btn>}
      {tout && d.total > d.lignes.length && <div className="ghx-doux">Les {d.lignes.length} plus récents sur {d.total}.</div>}
    </section>
  )
}
const Ligne = ({ titre, statut, sous, children }) => <><div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{titre}</b><Badge ton={TON_STATUT[statut[0]]}>{statut[1]}</Badge></div><div className="ghx-doux ghx-num">{sous}</div>{children}</>

function Fiche({ id }) {
  const naviguer = useNavigate(), etroit = useEtroit(1199)
  const [d, setD] = useState(null), [panne, setPanne] = useState(''), [ouvert, setOuvert] = useState(null)
  const charger = useCallback(() => guesthouseAPI.fiches.lire(id).then(r => { setD(r.data); setPanne('') }).catch(e => setPanne(e?.response?.data?.error || "La fiche n'a pas pu être chargée.")), [id])
  useEffect(() => { charger() }, [charger])
  const retour = <Btn petit genre="lien" onClick={() => naviguer('/expatries')} style={{ marginBottom: 8, paddingLeft: 0 }}>← Toutes les personnes</Btn>
  if (panne) return <>{retour}<div role="alert" className="ghx-carte ghx-tete"><span style={{ flex: 1 }}>{panne}</span><Btn petit onClick={charger}>Réessayer</Btn></div></>
  if (!d) return <div role="status" className="ghx-doux">Chargement…</div>
  const p = d.personne, tel = [p.telephone, p.telephone_2].filter(Boolean)
  const agir = e => (e.action === 'billet' ? setOuvert({ genre: 'billet', e }) : e.action === 'hotel' ? setOuvert({ genre: 'hotel', id: e.sejour }) : naviguer('/parcours'))
  const fait = () => { setOuvert(null); charger() }
  return (
    <>
      {retour}
      <header className="ghx-carte ghx-tete" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}><h1 style={{ overflowWrap: 'anywhere' }}>{p.nom}</h1><div className="ghx-doux" style={{ marginTop: 3 }}>{[p.societe, p.departement, p.pays, p.site].filter(Boolean).join(', ')}</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>{d.lieu ? <Badge ton={TON_LIEU[d.lieu.genre]}><span style={{ whiteSpace: 'normal' }}>{d.lieu.libelle}</span></Badge> : <Badge>Lieu non enregistré</Badge>}{p.expatrie && <Badge>Expatrié</Badge>}{!p.actif && <Badge ton="rouge">Fiche inactive</Badge>}{!p.compte && <Badge ton="ambre">Sans accès à l'application</Badge>}</div></div>
        <div style={{ display: 'grid', gap: 4, fontSize: 14 }}>{tel.map(t => <a key={t} href={`tel:${t}`} style={{ color: C.marque, fontWeight: 600, padding: '3px 0' }}>{t}</a>)}{p.email && <a href={`mailto:${p.email}`} style={{ color: C.marque, overflowWrap: 'anywhere', padding: '3px 0' }}>{p.email}</a>}{!tel.length && !p.email && <span className="ghx-doux">Aucun contact enregistré</span>}</div>
        <div style={{ display: 'flex', gap: 22 }}>{[['Nuits ici', d.nuits.guesthouse], ["Nuits à l'hôtel", d.nuits.hotel]].map(([l, n]) => <div key={l}><div className="ghx-num" style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.1 }}>{n}</div><div className="ghx-doux">{l}</div></div>)}</div>
      </header>
      <section className="ghx-carte" style={{ marginBottom: 16 }}><h2 style={{ marginBottom: 12 }}>Parcours en cours</h2>
        {d.parcours ? <Fil etapes={d.parcours.etapes} horizontal={!etroit} actions={['billet', 'transfert', 'voyage', 'chambre', 'hotel', 'preciser']} onAction={agir} /> : <div className="ghx-doux">Aucun déplacement en cours ou prévu.</div>}</section>
      <div className="ex-grille">
        <Rubrique titre="Séjours et hôtels" d={d.sejours} vide="Aucun séjour enregistré." rendu={s => <Ligne titre={s.lieu} statut={[s.statut, s.statut_label]} sous={[periode(s.date_arrivee, s.date_depart), s.nuits !== null && `${s.nuits} nuit${s.nuits > 1 ? 's' : ''}`, s.type_resident].filter(Boolean).join(', ')}>
          {s.vols.length > 0 && <div style={{ fontSize: 13 }}>Vol {s.vols.join(', vol ')}</div>}{s.transferts.map(t => <div key={t.sens} style={{ fontSize: 13 }}>{t.sens} : {t.qui}</div>)}</Ligne>} />
        <Rubrique titre="Voyages" d={d.voyages} vide="Aucun voyage enregistré." rendu={v => <Ligne titre={`${v.origine || '?'} → ${v.destination || '?'}`} statut={v.validation === 'en_attente' ? ['en_attente', 'À valider'] : [v.statut, v.statut_label]} sous={[fr(v.date_depart) + (v.heure ? ` à ${v.heure}` : ''), v.convoi && `convoi ${v.convoi}`].filter(Boolean).join(', ')} />} />
        <Rubrique titre="Demandes" d={d.demandes} vide={p.compte ? 'Aucune demande.' : "Aucune demande : cette personne n'a pas de compte."} rendu={x => <Ligne titre={x.type} statut={[x.statut, x.statut_label]} sous={x.debut ? periode(x.debut, x.fin) : `Envoyée le ${fr(x.date)}`}><Btn petit genre="lien" style={{ paddingLeft: 0 }} onClick={() => naviguer(`/demandes?demande=${x.id}`)}>Ouvrir la demande</Btn></Ligne>} />
        <Rubrique titre="Plaintes" d={d.plaintes} vide="Aucune plainte." rendu={x => <Ligne titre={`${(x.categorie || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())}${x.lieu ? `, ${x.lieu}` : ''}`} statut={[x.statut, x.statut_label]} sous={fr(x.date)} />} />
      </div>
      {ouvert?.genre === 'billet' && <FenetreBillet etape={ouvert.e} nom={p.nom} onClose={() => setOuvert(null)} onFait={fait} />}
      {ouvert?.genre === 'hotel' && <FenetreHotel id={ouvert.id} admin onClose={() => setOuvert(null)} onFait={fait} />}
    </>
  )
}
