// Lots et péremptions des denrées et boissons (lot 3b, 23/12/2026). Le serveur (guesthouse/lots.py) calcule tout depuis le journal :
// quantités, état, ordre de sortie. Un lot périmé ou isolé ne se consomme pas : il se détruit (demande validée par une autre personne).
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { enNombre, nouvelleCle, unite } from '../../utils/entrepot'
import { compterLots, texteJours, TON_LOT } from '../../utils/lots'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, useTranche } from './ui'

const L = guesthouseAPI.warehouse.lots
const nombre = n => Number(n || 0).toLocaleString('fr-FR'), qte = (n, u) => `${nombre(n)} ${unite(n, u)}`
const jour = d => (d ? new Date(`${d}`.length > 10 ? d : `${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const ligne = { display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center', padding: '13px 16px' }
const DEUX = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }
const Etat = ({ l }) => <Badge ton={TON_LOT[l.etat][0]}>{TON_LOT[l.etat][1]}</Badge>

/** Date de péremption et numéro de lot, dans une entrée ou une réception. */
export function ChampsLot({ valeur, onChange, obligatoire = true }) {
  return <><Champ label={`Péremption${obligatoire ? '' : ' (facultatif)'}`}><input type="date" className="ghx-in" value={valeur.peremption || ''} onChange={e => onChange({ peremption: e.target.value })} /></Champ>
    <Champ label="N° de lot (facultatif)"><input className="ghx-in" maxLength={60} value={valeur.reference_lot || ''} onChange={e => onChange({ reference_lot: e.target.value })} /></Champ></>
}

function Dater({ d, onClose, onFait }) {
  const [f, setF] = useState({ quantite: String(d.quantite).replace('.', ','), peremption: '', reference_lot: '' }), [occupe, setOccupe] = useState(false), [cle] = useState(nouvelleCle)
  const q = enNombre(f.quantite), bon = q > 0 && q <= d.quantite && (d.fractionnable || Number.isInteger(q))
  const faire = async () => { setOccupe(true); try { const r = await L.dater({ article: d.article, emplacement: d.emplacement, ...f, quantite: q, cle }); toast.success('Date enregistrée.'); onFait(r.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  return (
    <Fenetre titre="Donner une date" sous={`${d.article_nom}, ${d.emplacement_nom}`} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !bon || !f.peremption} onClick={faire} style={{ flex: 1 }}>Enregistrer la date</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}><Champ label={`Quantité (${nombre(d.quantite)} ${unite(d.quantite, d.unite)} sans date)`}><input className="ghx-in" inputMode="decimal" value={f.quantite} aria-invalid={!bon || undefined} onChange={e => setF({ ...f, quantite: e.target.value })} /></Champ>
        <div style={DEUX}><ChampsLot valeur={f} onChange={p => setF({ ...f, ...p })} /></div>
        <p style={{ margin: 0, color: C.texte }}>Plusieurs dates dans le même rayon ? Enregistrez-les l'une après l'autre. Le stock total ne change pas.</p></div>
    </Fenetre>
  )
}

/** Choisir les articles suivis par lot, par catégorie. */
function Suivre({ articles, onClose, onFait }) {
  const libres = articles.filter(a => !a.par_lot), [choix, setChoix] = useState(() => new Set()), [occupe, setOccupe] = useState(false)
  const groupes = useMemo(() => { const g = new Map(); libres.forEach(a => { const k = a.categorie || 'Sans catégorie'; if (!g.has(k)) g.set(k, { famille: a.famille, l: [] }); g.get(k).l.push(a) }); return [...g].sort((a, b) => ['Denrées', 'Boissons'].includes(b[1].famille) - ['Denrées', 'Boissons'].includes(a[1].famille) || a[0].localeCompare(b[0])) }, [articles])   // eslint-disable-line react-hooks/exhaustive-deps
  const poser = (ids, oui) => setChoix(s => { const n = new Set(s); ids.forEach(i => (oui ? n.add(i) : n.delete(i))); return n })
  const faire = async () => { setOccupe(true); try { const r = await L.suivre([...choix]); toast.success(`${choix.size} article${choix.size > 1 ? 's' : ''} suivi${choix.size > 1 ? 's' : ''} par lot.`); onFait(r.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  const boite = { width: 18, height: 18, accentColor: C.marque, flexShrink: 0 }, rang = { display: 'flex', gap: 10, alignItems: 'center', minHeight: 40, cursor: 'pointer' }
  return (
    <Fenetre titre="Articles à suivre par lot" sous="Une date de péremption sera demandée à chaque entrée." onClose={onClose} largeur={560} pied={<Btn genre="plein" disabled={occupe || !choix.size} onClick={faire} style={{ flex: 1 }}>Suivre {choix.size || ''} article{choix.size > 1 ? 's' : ''} par lot</Btn>}>
      {!groupes.length && <div className="ghx-doux">Tous les articles sont déjà suivis par lot.</div>}
      {groupes.map(([nom, { l }]) => { const ids = l.map(a => a.id), tous = ids.every(i => choix.has(i)); return (
        <details key={nom} style={{ borderTop: '1px solid #eceff6', padding: '4px 0' }}><summary style={{ ...rang, listStyle: 'none' }}><input type="checkbox" aria-label={`Toute la catégorie ${nom}`} checked={tous} onClick={e => e.stopPropagation()} onChange={e => poser(ids, e.target.checked)} style={boite} /><b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{nom}</b><span className="ghx-doux">{ids.filter(i => choix.has(i)).length} sur {l.length}</span><Ico n="chevron" /></summary>
          <div style={{ paddingLeft: 28 }}>{l.map(a => <label key={a.id} style={rang}><input type="checkbox" checked={choix.has(a.id)} onChange={e => poser([a.id], e.target.checked)} style={boite} /><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{a.nom}</span></label>)}</div></details>) })}
    </Fenetre>
  )
}

function FicheLot({ id, gere, onDetruire, onClose, onChange }) {
  const [l, setL] = useState(null), [mode, setMode] = useState(null), [f, setF] = useState({}), [occupe, setOccupe] = useState(false)
  const charger = useCallback(() => L.get(id).then(r => setL(r.data)).catch(e => { toast.error(messageErreur(e)); onClose() }), [id])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { charger() }, [charger])
  if (!l) return <Fenetre panneau titre="Lot" onClose={onClose} largeur={500}><div role="status" className="ghx-doux">Chargement…</div></Fenetre>
  const agir = async (d, message) => { setOccupe(true); try { const r = await L.modifier(id, d); setL(r.data); setMode(null); toast.success(message); onChange() } catch (e) { toast.error(messageErreur(e)) } setOccupe(false) }
  const pied = mode === 'isoler' ? <><Btn genre="danger" disabled={occupe || !f.raison?.trim()} onClick={() => agir({ isole: true, raison: f.raison }, 'Lot isolé.')} style={{ flex: 1 }}>Isoler le lot</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
    : mode === 'corriger' ? <><Btn genre="plein" disabled={occupe || !f.peremption} onClick={() => agir({ peremption: f.peremption, reference: f.reference_lot }, 'Lot corrigé.')} style={{ flex: 1 }}>Enregistrer</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
      : <>{onDetruire && l.quantite > 0 && <Btn genre={['perime', 'isole'].includes(l.etat) ? 'plein' : undefined} onClick={() => onDetruire(l)} style={{ flex: '1 1 160px' }}>Demander la destruction</Btn>}
        {l.modifiable && l.etat !== 'perime' && (l.isole ? <Btn disabled={occupe} onClick={() => agir({ isole: false }, 'Lot remis en service.')}>Remettre en service</Btn> : l.quantite > 0 && <Btn genre="danger" onClick={() => { setF({ raison: '' }); setMode('isoler') }}>Isoler</Btn>)}
        {gere && <Btn ico="crayon" onClick={() => { setF({ peremption: l.peremption, reference_lot: l.reference }); setMode('corriger') }}>Corriger</Btn>}</>
  const faits = [['Péremption', `${jour(l.peremption)}, ${texteJours(l.jours)}`], ['En stock', qte(l.quantite, l.unite)], ['Entré au total', qte(l.recu, l.unite)], ['Rangé dans', l.emplacements.map(e => (l.emplacements.length > 1 ? `${e.nom} (${nombre(e.quantite)})` : e.nom)).join(', ')], ['Fournisseur', l.fournisseur], ['Reçu le', jour(l.date_reception)], ['Conservation', l.conservation], ['Isolé car', l.isole && l.raison]].filter(x => x[1])
  return (
    <Fenetre panneau titre={l.article_nom} sous={`Lot ${l.code}`} onClose={onClose} largeur={500} pied={mode || l.modifiable || onDetruire ? pied : null}>
      <Etat l={l} />
      {mode === 'isoler' && <div style={{ marginTop: 14 }}><Champ label="Pourquoi l'isoler ?"><input className="ghx-in" autoFocus maxLength={250} value={f.raison} onChange={e => setF({ ...f, raison: e.target.value })} /></Champ><div className="ghx-doux" style={{ marginTop: 6 }}>Il reste en stock mais n'est plus proposé.</div></div>}
      {mode === 'corriger' && <div style={{ ...DEUX, marginTop: 14 }}><ChampsLot valeur={f} onChange={p => setF({ ...f, ...p })} /></div>}
      <dl style={{ margin: '14px 0 0' }}>{faits.map(([k, v]) => <div key={k} style={{ display: 'flex', gap: 12, padding: '8px 0', borderTop: '1px solid #eceff6' }}><dt className="ghx-doux" style={{ flex: '0 0 120px' }}>{k}</dt><dd style={{ margin: 0, flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{v}</dd></div>)}</dl>
      <h2 style={{ fontSize: 14, margin: '20px 0 4px' }}>D'où il vient, où il est allé</h2>
      {l.mouvements.map(m => <div key={m.id} className="ghx-num" style={{ display: 'flex', gap: 12, padding: '9px 0', borderTop: '1px solid #eceff6' }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{m.destination || m.motif}</b><span className="ghx-doux" style={{ display: 'block' }}>{[m.destination && m.motif, m.reference, m.emplacement, m.par, quand(m.le)].filter(Boolean).join(', ')}</span></span><b>{m.quantite > 0 ? '+' : '−'}{nombre(Math.abs(m.quantite))}</b></div>)}
      {l.historique.length > 1 && <><h2 style={{ fontSize: 14, margin: '20px 0 4px' }}>Corrections du lot</h2>{l.historique.map((h, i) => <div key={i} className="ghx-doux" style={{ padding: '6px 0' }}>{quand(h.le)}{h.par ? `, ${h.par}` : ''} : péremption {jour(h.peremption)}{h.isole ? `, isolé (${h.raison})` : ''}</div>)}</>}
    </Fenetre>
  )
}

export default function Lots({ droits, articles, onDetruire, onChange, onParametrer }) {
  const [d, setD] = useState(null), [f, setF] = useState({ q: '', etat: '' }), [ouvert, setOuvert] = useState(null), [dater, setDater] = useState(null), [suivre, setSuivre] = useState(false)
  const charger = useCallback(() => L.list().then(r => setD(r.data)).catch(e => { toast.error(messageErreur(e)); setD({ lots: [], a_dater: [], suivis: 0, sans_delai: 0 }) }), [])
  useEffect(() => { charger() }, [charger])
  const liste = useMemo(() => (d?.lots || []).filter(l => (!f.etat || l.etat === f.etat) && `${l.article_nom} ${l.code}`.toLowerCase().includes(f.q.toLowerCase().trim())), [d, f]), [vus, suite] = useTranche(liste, JSON.stringify(f))
  const gere = droits.has('gerer'), fait = r => { setDater(null); setSuivre(false); setD(r); onChange() }
  if (!d) return <div role="status" className="ghx-doux">Chargement…</div>
  return (
    <>
      {d.suivis > 0 && d.sans_delai > 0 && <section className="ghx-carte" style={{ marginBottom: 14, display: 'flex', gap: '8px 14px', flexWrap: 'wrap', alignItems: 'center' }}><div style={{ flex: '1 1 260px', color: C.texte }}><b style={{ color: C.encre }}>{d.sans_delai} article{d.sans_delai > 1 ? 's' : ''} sans délai d'alerte.</b> Vous serez prévenu à la péremption, mais pas avant.</div>{gere && <Btn petit onClick={onParametrer}>Régler les délais</Btn>}</section>}
      {d.a_dater.length > 0 && <section className="ghx-carte" style={{ padding: 0, marginBottom: 14 }} aria-label="Stock sans date"><div style={{ padding: '14px 16px' }}><h2 style={{ fontSize: 15 }}>Stock sans date de péremption</h2><div className="ghx-doux" style={{ marginTop: 3 }}>Il était là avant le suivi, ou a été trouvé au comptage. Lisez la date sur l'emballage.</div></div>
        {d.a_dater.slice(0, 60).map(x => <div key={`${x.article}-${x.emplacement}`} style={{ ...ligne, borderTop: '1px solid #eceff6' }}><span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{x.article_nom}</b> <span className="ghx-doux ghx-num">{qte(x.quantite, x.unite)}, {x.emplacement_nom}</span></span>{gere && <Btn petit onClick={() => setDater(x)}>Donner une date</Btn>}</div>)}{d.a_dater.length > 60 && <div className="ghx-doux" style={ligne}>et {d.a_dater.length - 60} de plus</div>}</section>}
      <section className="ghx-carte" style={{ padding: 0 }} aria-label="Lots">
        {!d.suivis ? <div style={{ padding: '40px 20px', textAlign: 'center' }}><h2 style={{ fontSize: 17 }}>Aucun article suivi par lot</h2><p style={{ color: C.texte, margin: '6px auto 16px', maxWidth: 460 }}>Choisissez les denrées et boissons à suivre. L'application demandera leur date de péremption et fera sortir d'abord ce qui périme le plus tôt.</p>{gere && <Btn genre="plein" ico="plus" onClick={() => setSuivre(true)}>Choisir les articles</Btn>}</div> : <>
          <div className="wh-filtres"><input type="search" className="ghx-in" style={{ flex: '1 1 220px', width: 'auto' }} aria-label="Chercher un lot" placeholder="Chercher un article ou un lot" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} />
            <select className="ghx-in" style={{ flex: '1 1 170px', width: 'auto' }} aria-label="État des lots" value={f.etat} onChange={e => setF({ ...f, etat: e.target.value })}><option value="">Tous les lots ({d.lots.length})</option>{compterLots(d.lots).map(([k, n]) => <option key={k} value={k}>{TON_LOT[k][1]} ({n})</option>)}</select>
            {gere && <Btn ico="plus" onClick={() => setSuivre(true)}>Suivre d'autres articles</Btn>}</div>
          {!liste.length ? <div style={{ padding: 28, textAlign: 'center', color: C.texte }}>{d.lots.length ? 'Aucun lot ne correspond.' : 'Aucun lot en stock. Les prochaines entrées en créeront.'}</div> : <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map(l => (
            <li key={l.id} style={{ borderTop: '1px solid #eceff6' }}><button type="button" className="ghx-ligne-l" onClick={() => setOuvert(l.id)} style={{ ...ligne, width: '100%', border: 0, background: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
              <span style={{ flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ display: 'block', fontWeight: 600 }}>{l.article_nom}</span><span className="ghx-doux" style={{ display: 'block' }}>Lot {l.code}, {l.emplacements.map(e => e.nom).join(', ')}</span></span>
              <span className="ghx-num" style={{ flex: '0 1 170px' }}><b style={{ fontWeight: 600 }}>{jour(l.peremption)}</b><span className="ghx-doux" style={{ display: 'block' }}>{texteJours(l.jours)}</span></span><b className="ghx-num">{qte(l.quantite, l.unite)}</b><Etat l={l} /><Ico n="chevron" /></button></li>))}</ul>}{suite}</>}
      </section>
      {ouvert && <FicheLot key={ouvert} id={ouvert} gere={gere} onClose={() => setOuvert(null)} onChange={() => { charger(); onChange() }} onDetruire={onDetruire && (l => { setOuvert(null); onDetruire(l) })} />}
      {dater && <Dater d={dater} onClose={() => setDater(null)} onFait={fait} />}
      {suivre && <Suivre articles={articles} onClose={() => setSuivre(false)} onFait={fait} />}
    </>
  )
}
