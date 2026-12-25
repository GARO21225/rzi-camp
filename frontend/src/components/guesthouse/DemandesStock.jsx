// Demandes de sortie et de correction du warehouse (lot 1b, 23/12/2026) : l'un demande, un AUTRE valide, on prépare,
// on délivre. Le stock ne bouge qu'à la délivrance. Les boutons viennent du serveur (`actions`), qui revérifie tout.
import React, { useCallback, useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast, confirmDialog } from '../../toast'
import { dans, enNombre, nouvelleCle, quantiteValable, unite } from '../../utils/entrepot'
import { repartirLots } from '../../utils/lots'
import { effetStock, etapesSortie, quiDoitAgir } from '../../utils/demandesStock'
import { bonDeSortie, bonPossible } from '../../utils/bons'
import { imprimerHtml } from '../../utils/impression'
import { Link } from 'react-router-dom'
import { useStore } from '../../store'
import { accesGuestHouse } from '../../constants/roleNav'
import ChoixSaisie from './ChoixSaisie'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, useTranche } from './ui'

const D = guesthouseAPI.warehouse.demandes
const nombre = n => Number(n || 0).toLocaleString('fr-FR')
const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const virgule = n => String(n).replace('.', ',')
const TON = { brouillon: 'gris', en_attente: 'ambre', validee: 'bleu', en_preparation: 'bleu', partielle: 'ambre', delivree: 'vert', rejetee: 'rouge', annulee: 'gris' }
const ETAPE = { creee: 'Créée', modifiee: 'Modifiée', soumise: 'Envoyée pour validation', validee: 'Validée', rejetee: 'Rejetée', en_preparation: 'En préparation', delivrance: 'Articles remis',
  soldee: 'Clôturée sans le reste', annulee: 'Annulée', recue: 'Réception confirmée', remise_annulee: 'Remise annulée' }
const MOTIFS = [['consommation', 'Utilisation'], ['perte', 'Perte, casse ou péremption'], ['autre', 'Autre']]
const ecart = (q, t) => `${q > t ? '+' : '−'}${nombre(Math.abs(Math.round((q - t) * 1000) / 1000))}`
const statut = d => (d.genre === 'correction' && d.statut === 'delivree' ? 'Stock corrigé' : d.recue_le ? 'Reçue' : d.statut_label)
const VERBE = [['valider', 'À valider'], ['delivrer', 'À remettre'], ['soumettre', 'À envoyer'], ['recevoir', 'À confirmer']]
export const aFaire = d => VERBE.find(([a]) => d.actions.includes(a))?.[1]

const Statut = ({ d }) => <Badge ton={TON[d.statut]}>{statut(d)}</Badge>
const articles = d => d.lignes.slice(0, 3).map(l => `${nombre(l.validee ?? l.quantite)} ${unite(l.validee ?? l.quantite, l.unite)} ${l.nom}`).join(', ') + (d.lignes.length > 3 ? ` et ${d.lignes.length - 3} autre${d.lignes.length > 4 ? 's' : ''}` : '')

export function Demandes({ ouvertes, version, onOuvrir, onNouvelle }) {
  const [tout, setTout] = useState(null)
  const [vue, setVue] = useState('cours')
  useEffect(() => {
    if (vue !== 'tout') return
    let vivant = true
    D.list().then(r => vivant && setTout(r.data)).catch(e => { if (vivant) { setTout([]); toast.error(messageErreur(e)) } })
    return () => { vivant = false }
  }, [vue, version])
  const l = vue === 'cours' ? ouvertes : tout, [vus, suite] = useTranche(l || [], vue)
  return (
    <section className="ghx-carte" style={{ padding: 0 }} aria-label="Demandes">
      <div className="wh-filtres">
        <div role="group" aria-label="Demandes affichées" style={{ display: 'flex', gap: 6, flex: '1 1 200px' }}>
          <Btn petit aria-pressed={vue === 'cours'} onClick={() => setVue('cours')}>En cours</Btn><Btn petit aria-pressed={vue === 'tout'} onClick={() => setVue('tout')}>Toutes</Btn></div>
        {onNouvelle && <Btn genre="plein" petit ico="plus" onClick={onNouvelle}>Nouvelle demande</Btn>}
      </div>
      {!l ? <div role="status" className="ghx-doux" style={{ padding: 20 }}>Chargement…</div>
        : !l.length ? <div style={{ padding: '34px 20px', textAlign: 'center', color: C.texte }}>{vue === 'cours' ? 'Aucune demande en cours.' : 'Aucune demande.'}</div>
          : <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map(d => (
            <li key={d.id} style={{ borderTop: '1px solid #eceff6' }}>
              <button type="button" className="ghx-ligne-l" onClick={() => onOuvrir(d.id)} style={{ width: '100%', display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center', padding: '13px 16px', border: 0, background: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
                <span style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 600, overflowWrap: 'anywhere' }}>{d.genre === 'correction' ? 'Correction de stock' : d.destination || 'Sans destination'}</span>
                  <span style={{ display: 'block', color: C.texte, overflowWrap: 'anywhere' }}>{articles(d)}</span>
                  <span className="ghx-doux" style={{ display: 'block', fontSize: 12.5 }}>{d.numero} · {d.a_moi ? 'ma demande' : d.demandeur} · {quand(d.date)}</span>
                </span>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{aFaire(d) && <b style={{ color: C.marque, fontSize: 13 }}>{aFaire(d)}</b>}<Statut d={d} /><Ico n="chevron" /></span>
              </button></li>))}</ul>}
      {l && suite}
    </section>
  )
}

const jourLot = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : 'sans date')
const VIDE = { article: '', quantite: '' }
export function FormDemande({ initial, lieux = [], articles: catalogue, onClose, onFait }) {
  const [f, setF] = useState(() => ({ genre: 'sortie', motif: 'consommation', destination: '', justification: '', ...initial, emplacement: initial.emplacement || lieux.find(l => l.principal)?.id || '',
    lignes: (initial.lignes?.length ? initial.lignes : [VIDE]).map(l => ({ article: l.article || '', lot: l.lot || '', lot_code: l.lot_code, quantite: l.quantite == null ? '' : virgule(l.quantite) })) }))
  const [occupe, setOccupe] = useState(false), [cle, setCle] = useState(nouvelleCle), [lots, setLots] = useState(null)
  const [endroits, setEndroits] = useState([])
  useEffect(() => { guesthouseAPI.warehouse.destinations().then(r => setEndroits(r.data)).catch(() => {}) }, [])      // sans la liste, on peut toujours écrire
  const parLot = f.lignes.some(l => catalogue.find(a => a.id === Number(l.article))?.par_lot) && (f.genre === 'correction' || f.motif === 'perte')
  useEffect(() => { if (parLot) guesthouseAPI.warehouse.lots.list().then(r => setLots(r.data)).catch(() => {}) }, [parLot])
  const change = p => { setF(x => ({ ...x, ...p })); setCle(nouvelleCle()) }
  const ligne = (i, p) => change({ lignes: f.lignes.map((l, k) => (k === i ? { ...l, ...p } : l)) })
  const sortie = f.genre === 'sortie', par = id => catalogue.find(a => a.id === Number(id))
  const bonne = l => quantiteValable(par(l.article), f.genre, l.quantite)
  const pret = f.lignes.every(bonne) && (sortie ? f.destination.trim() : f.justification.trim())
  const envoyer = async soumettre => {
    setOccupe(true)
    const d = { genre: f.genre, motif: f.motif, destination: f.destination, justification: f.justification, ...(f.genre === 'correction' ? { emplacement: f.emplacement } : {}), soumettre, cle, lignes: f.lignes.map(l => ({ article: Number(l.article), lot: l.lot || null, quantite: enNombre(l.quantite) })) }
    try {
      const r = f.id ? await D.agir(f.id, 'modifier', d) : await D.create(d)
      toast.success(soumettre || r.data.statut !== 'brouillon' ? `${r.data.numero} envoyée pour validation.` : `${r.data.numero} enregistrée en brouillon.`); onFait(r.data)
    } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={f.id ? `Modifier ${f.numero}` : sortie ? 'Demander une sortie' : 'Signaler un écart de stock'} sous="La demande est validée, puis le stock change à la remise." onClose={onClose} largeur={560}
      pied={<><Btn genre="plein" disabled={occupe || !pret} onClick={() => envoyer(true)} style={{ flex: 1 }}>Envoyer la demande</Btn>
        {(!f.id || f.statut === 'brouillon') && <Btn disabled={occupe || !f.lignes.every(bonne)} onClick={() => envoyer(false)}>Garder en brouillon</Btn>}</>}>
      <div style={{ display: 'grid', gap: 14 }}>
        {!f.id && <div role="group" aria-label="Type de demande" style={{ display: 'flex', gap: 6 }}>{[['sortie', 'Sortie', 'sortie'], ['correction', 'Écart de stock', 'compter']].map(([g, l, ico]) => <Btn key={g} ico={ico} aria-pressed={f.genre === g} onClick={() => change({ genre: g })} style={{ flex: 1, padding: '0 6px' }}>{l}</Btn>)}</div>}
        {sortie && <>
          <ChoixSaisie label="Destination (chambre, bureau, service…)" libre focus groupes={endroits} valeur={f.destination} onChange={destination => change({ destination })} />
          <Champ label="Motif"><select className="ghx-in" value={f.motif} onChange={e => change({ motif: e.target.value })}>{[...MOTIFS, ...(f.motif === 'transfert' ? [['transfert', 'Transfert']] : [])].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Champ></>}
        {!sortie && lieux.length > 1 && <Champ label="Emplacement compté"><select className="ghx-in" value={f.emplacement} onChange={e => change({ emplacement: Number(e.target.value) })}>{lieux.map(l => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></Champ>}
        <div>
          <h2 style={{ fontSize: 14, marginBottom: 8 }}>{sortie ? 'Articles demandés' : 'Quantités comptées'}</h2>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>{f.lignes.map((l, i) => {
            const a = par(l.article), duLot = lots?.lots.find(x => x.id === Number(l.lot)), sansDate = lots?.a_dater.find(x => x.article === a?.id && x.emplacement === Number(f.emplacement))?.quantite || 0
            const ici = a?.par_lot && !sortie ? (l.lot ? duLot?.emplacements.find(x => x.id === Number(f.emplacement))?.quantite || 0 : sansDate) : lieux.length > 1 ? dans(a, f.emplacement) : a?.stock, libre = a ? a.stock - (a.reserve || 0) - (f.motif === 'perte' ? 0 : a.inutilisable || 0) : 0, q = enNombre(l.quantite)
            return (
              <li key={i}><div style={{ display: 'flex', gap: 8 }}>
                <select className="ghx-in" style={{ flex: '1 1 0' }} aria-label={`Article ${i + 1}`} value={l.article} onChange={e => ligne(i, { article: e.target.value, lot: '', lot_code: '' })}><option value="">Choisir un article…</option>
                  {catalogue.filter(x => x.id === Number(l.article) || x.par_lot || !f.lignes.some(y => Number(y.article) === x.id)).map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select>
                <input className="ghx-in ghx-num" style={{ flex: '0 0 84px', width: 84, textAlign: 'right' }} aria-label={`${sortie ? 'Quantité' : 'Quantité comptée'} ${i + 1}`} inputMode={a?.fractionnable ? 'decimal' : 'numeric'} placeholder="Qté" value={l.quantite} aria-invalid={(l.quantite !== '' && a && !bonne(l)) || undefined} onChange={e => ligne(i, { quantite: e.target.value })} />
                {f.lignes.length > 1 && <Btn ico="fermer" aria-label={`Retirer la ligne ${i + 1}`} onClick={() => change({ lignes: f.lignes.filter((_, k) => k !== i) })} style={{ width: 40, padding: 0 }} />}</div>
              {a?.par_lot && (!sortie || f.motif === 'perte') && <select className="ghx-in" style={{ marginTop: 6 }} aria-label={`Lot ${i + 1}`} value={l.lot} onChange={e => ligne(i, { lot: e.target.value })}><option value="">{sortie ? 'Lot le plus proche de sa péremption' : 'Sans date de péremption'}</option>{(lots?.lots || []).filter(x => x.article === a.id && (sortie || x.emplacements.some(y => y.id === Number(f.emplacement)))).map(x => <option key={x.id} value={x.id}>Lot {x.code}, {jourLot(x.peremption)} ({nombre(x.quantite)})</option>)}</select>}
              {a && <div className="ghx-doux ghx-num" style={{ marginTop: 4, color: sortie && q > libre ? C.ambre : undefined }}>
                {sortie ? `${nombre(Math.max(0, libre))} ${unite(libre, a.unite)} disponible${libre >= 2 ? 's' : ''}${a.reserve ? `, ${nombre(a.reserve)} déjà réservé${a.reserve >= 2 ? 's' : ''}` : ''}${q > libre ? '. La quantité validée pourra être réduite.' : ''}`
                  : `${nombre(ici)} ${unite(ici, a.unite)} dans l'application${q !== null && bonne(l) && q !== ici ? `, écart de ${ecart(q, ici)}` : ''}`}</div>}</li>)
          })}</ul>
          {f.lignes.length < Math.min(100, catalogue.length) && <Btn genre="lien" ico="plus" onClick={() => change({ lignes: [...f.lignes, VIDE] })} style={{ marginTop: 6 }}>Ajouter un article</Btn>}
        </div>
        <Champ label={sortie ? 'Commentaire (facultatif)' : "Raison de l'écart (obligatoire)"}><input className="ghx-in" value={f.justification} maxLength={250} onChange={e => change({ justification: e.target.value })} /></Champ>
      </div>
    </Fenetre>
  )
}

/** Demande → Validation → Remise → Réception, puis qui doit agir et quand le stock baisse. */
function Avancement({ d }) {
  const { user } = useStore(), etapes = etapesSortie(d), qui = quiDoitAgir(d.attend), effet = effetStock(d), remet = d.actions.includes('delivrer'), seul = remet || (d.a_moi && d.actions.includes('valider')), personne = !seul && d.attend && !d.attend.par.length && !d.attend.super_admin
  return <>
    {d.genre === 'sortie' && etapes.length > 0 && <ol aria-label="Avancement de la demande" style={{ listStyle: 'none', margin: '16px 0 0', padding: 0, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>{etapes.map((e, i) => (
      <li key={e.nom} aria-current={e.etat === 'en_cours' ? 'step' : undefined} style={{ position: 'relative', textAlign: 'center', fontSize: 12.5, fontWeight: e.etat === 'en_cours' ? 700 : 500, color: e.etat === 'fait' ? C.vert : e.etat === 'en_cours' ? C.marque : C.doux }}>
        {i > 0 && <span aria-hidden="true" style={{ position: 'absolute', top: 13, right: 'calc(50% + 15px)', width: 'calc(100% - 30px)', height: 2, background: e.etat === 'vide' ? C.filet : C.vert }} />}
        <span aria-hidden="true" style={{ display: 'flex', width: 28, height: 28, margin: '0 auto 5px', borderRadius: 99, alignItems: 'center', justifyContent: 'center', color: e.etat === 'vide' ? C.doux : '#fff', background: e.etat === 'fait' ? C.vert : e.etat === 'en_cours' ? C.marque : '#fff', border: e.etat === 'vide' ? `2px solid ${C.filet}` : 0 }}>{e.etat === 'fait' ? <Ico n="coche" /> : i + 1}</span>
        {e.nom}{e.etat === 'fait' && <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>, fait</span>}</li>))}</ol>}
    {(qui || effet) && <div style={{ margin: '14px 0 0', padding: '10px 12px', borderRadius: 9, lineHeight: 1.5, background: personne ? C.rougeClair : C.fond, color: C.texte }}>
      {seul ? <div style={{ fontWeight: 600, color: C.encre }}>{remet ? 'À remettre : vous pouvez le faire vous-même.' : 'À valider : vous pouvez le faire vous-même.'}</div> : qui && <div style={{ fontWeight: 600, color: personne ? C.rouge : C.encre, overflowWrap: 'anywhere' }}>{qui}</div>}
      {d.a_moi && d.statut === 'en_attente' && !personne && !seul && <div>Vous ne pouvez pas valider votre propre demande. Vous serez prévenu de la réponse.</div>}
      {d.a_moi && d.statut === 'en_attente' && !seul && accesGuestHouse(user) && <Link to="/parametrage?onglet=gh-warehouse" style={{ color: C.marque, fontWeight: 600, display: 'inline-block', padding: '6px 0' }}>Désigner une autre personne pour valider</Link>}
      {effet && <div>{effet}</div>}</div>}
  </>
}

const aValider = d => Object.fromEntries(d.lignes.map(l => [l.id, virgule(Math.max(0, Math.min(l.quantite, l.disponible)))]))
const MODES = {
  valider: { titre: 'Quantités à valider', bouton: 'Valider', fait: 'Demande validée.' },
  delivrer: { titre: 'Quantités remises', bouton: 'Confirmer la remise', fait: 'Remise enregistrée, stock mis à jour.' },
  rejeter: { raison: 'Pourquoi cette demande est-elle rejetée ?', bouton: 'Rejeter la demande', fait: 'Demande rejetée.' },
  annuler: { raison: 'Pourquoi annuler cette demande ?', bouton: 'Annuler la demande', fait: 'Demande annulée.' },
}
export function FicheDemande({ id, onClose, onModifier, onChange }) {
  const [d, setD] = useState(null), [mode, setMode] = useState(null), [q, setQ] = useState({}), [raison, setRaison] = useState('')
  const [occupe, setOccupe] = useState(false), [cle, setCle] = useState(nouvelleCle), [ou, setOu] = useState({}), [parts, setParts] = useState({}), [clore, setClore] = useState(false)   // parts : quantité prise dans chaque lot, si on change la proposition
  const recevoir = x => { setD(x); setQ(aValider(x)) }
  const charger = useCallback(() => D.get(id).then(r => recevoir(r.data)).catch(e => { toast.error(messageErreur(e)); onClose() }), [id])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { charger() }, [charger])
  if (!d) return <Fenetre panneau titre="Demande" onClose={onClose} largeur={500}><div role="status" className="ghx-doux">Chargement…</div></Fenetre>
  const peut = a => d.actions.includes(a), sortie = d.genre === 'sortie'
  const reste = l => Math.round(((l.validee || 0) - l.delivree) * 1000) / 1000
  const ouvrir = m => {
    setMode(m); setRaison(''); setClore(false); setCle(nouvelleCle()); setParts({})
    // Remise : l'emplacement le plus fourni d'abord ; modifiable ligne par ligne
    setOu(Object.fromEntries(d.lignes.map(l => [l.id, [...l.emplacements].sort((a, b) => b.quantite - a.quantite)[0]?.id])))
    setQ(Object.fromEntries(d.lignes.map(l => [l.id, virgule(reste(l))])))
  }
  const agir = async (action, corps = {}, message) => {
    setOccupe(true)
    try { const r = await D.agir(id, action, corps); recevoir(r.data); setMode(null); toast.success(message); onChange() } catch (e) { toast.error(messageErreur(e)); charger() }
    setOccupe(false)
  }
  // À valider : les quantités se changent directement dans la fiche, sans bouton à toucher avant (25/12/2026)
  const direct = !mode && sortie && peut('valider'), acte = direct ? 'valider' : mode
  const m = MODES[mode], saisie = direct || mode === 'delivrer'
  const maximum = l => (direct ? Math.max(0, l.disponible) : d.depasser && reste(l) > 0 ? Math.max(reste(l), l.disponible) : reste(l))
  const moins = mode === 'delivrer' && d.lignes.some(l => reste(l) > 0 && (enNombre(q[l.id]) ?? reste(l)) < reste(l))
  const lisible = l => { const n = enNombre(q[l.id]); return n !== null && n <= maximum(l) && (l.fractionnable || Number.isInteger(n)) }
  const saisieBonne = !saisie || (d.lignes.every(lisible) && d.lignes.some(l => enNombre(q[l.id]) > 0))
  const pret = m && (m.raison ? raison.trim() || d.statut === 'brouillon' : saisieBonne)
  // Lots : la proposition suit la quantité tant qu'on ne l'a pas changée à la main
  const partsDe = l => parts[l.id] || Object.fromEntries(Object.entries(repartirLots(l.lots, enNombre(q[l.id]))).map(([k, n]) => [k, n ? virgule(n) : '']))
  const choisis = l => l.lots.map((x, i) => ({ lot: x.lot, emplacement: x.emplacement, quantite: enNombre(partsDe(l)[i] || '0') })).filter(x => x.quantite !== 0)
  const lotsBons = l => !l.lots?.length || mode !== 'delivrer' || (choisis(l).every((x) => x.quantite !== null) && Math.abs(choisis(l).reduce((n, x) => n + x.quantite, 0) - enNombre(q[l.id])) < 1e-6)
  const confirmer = () => agir(acte, m?.raison ? { raison } : { cle, ...(mode === 'delivrer' ? { solder: moins && clore, emplacements: ou, lots: Object.fromEntries(d.lignes.filter(l => l.lots?.length && enNombre(q[l.id]) > 0).map(l => [l.id, choisis(l)])) } : {}), ...(saisie ? { quantites: Object.fromEntries(d.lignes.map(l => [l.id, enNombre(q[l.id])])) } : {}) }, acte === 'valider' && !sortie ? 'Stock corrigé.' : MODES[acte].fait)
  const solder = async () => { if (await confirmDialog(`Clôturer ${d.numero} sans remettre le reste ? Les quantités restantes redeviennent disponibles.`)) agir('solder', {}, 'Demande clôturée.') }
  const pied = m ? <><Btn genre="plein" disabled={occupe || !pret || !d.lignes.every(lotsBons)} onClick={confirmer} style={{ flex: 1 }}>{m.bouton}</Btn><Btn disabled={occupe} onClick={() => setMode(null)}>Retour</Btn></> : (
    <>{peut('valider') && <Btn genre="plein" ico="coche" disabled={occupe || (direct && !saisieBonne)} onClick={direct ? confirmer : () => ouvrir('valider')} style={{ flex: 1 }}>Valider</Btn>}
      {peut('delivrer') && <Btn genre="plein" ico="sortie" onClick={() => ouvrir('delivrer')} style={{ flex: 1 }}>Remettre les articles</Btn>}
      {peut('soumettre') && <Btn genre="plein" disabled={occupe} onClick={() => agir('soumettre', {}, 'Demande envoyée pour validation.')} style={{ flex: 1 }}>Envoyer la demande</Btn>}
      {peut('recevoir') && <Btn genre="plein" ico="coche" disabled={occupe} onClick={() => agir('recevoir', {}, 'Réception confirmée.')} style={{ flex: 1 }}>J'ai bien reçu</Btn>}
      {peut('preparer') && <Btn disabled={occupe} onClick={() => agir('preparer', {}, 'Demande en préparation.')}>Préparer</Btn>}
      {peut('solder') && <Btn disabled={occupe} onClick={solder}>Clôturer sans le reste</Btn>}
      {bonPossible(d) && <Btn ico="imprimer" onClick={() => imprimerHtml(bonDeSortie(d), d.numero)}>{d.lignes.some(l => l.delivree > 0) ? 'Bon de sortie' : 'Bon de préparation'}</Btn>}
      {peut('modifier') && <Btn ico="crayon" onClick={() => onModifier(d)}>Modifier</Btn>}
      {peut('rejeter') && <Btn genre="danger" onClick={() => ouvrir('rejeter')}>Rejeter</Btn>}
      {peut('annuler') && <Btn genre="danger" onClick={() => ouvrir('annuler')}>Annuler</Btn>}</>)
  return (
    <Fenetre panneau titre={sortie ? d.destination || 'Sans destination' : `Correction de stock${d.emplacement_nom ? `, ${d.emplacement_nom}` : ''}`} sous={`${d.numero} · ${d.demandeur} · ${quand(d.date)}`} onClose={onClose} largeur={500} pied={m || d.actions.length || bonPossible(d) ? pied : null}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><Statut d={d} />{sortie && <span className="ghx-doux">{d.motif_label}</span>}</div>
      {d.justification && <p style={{ margin: '10px 0 0', color: C.texte, overflowWrap: 'anywhere' }}>{d.justification}</p>}
      {!m && <Avancement d={d} />}
      {d.remise_bloquee && <p style={{ margin: '12px 0 0', padding: '10px 12px', borderRadius: 9, background: C.fond, color: C.texte }}>{d.remise_bloquee.raison}</p>}
      {m?.raison && <div style={{ marginTop: 16 }}><Champ label={m.raison}><textarea className="ghx-in" rows={2} autoFocus value={raison} onChange={e => setRaison(e.target.value)} /></Champ></div>}
      <h2 style={{ fontSize: 14, margin: '20px 0 2px' }}>{(saisie && MODES[acte].titre) || (sortie ? 'Articles' : 'Quantités comptées')}</h2>
      {d.lignes.map(l => (
        <div key={l.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '11px 0', borderTop: '1px solid #eceff6' }}>
          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{l.nom}{l.lot_code && <span className="ghx-doux"> lot {l.lot_code}, {jourLot(l.peremption)}</span>}</div>
            <div className="ghx-doux ghx-num">{!sortie ? (l.theorique == null ? `${nombre(l.stock)} dans l'application` : `${nombre(l.theorique)} dans l'application au moment du comptage, écart de ${l.quantite === l.theorique ? '0' : ecart(l.quantite, l.theorique)}`) : direct ? `${nombre(l.quantite)} demandé${l.quantite >= 2 ? 's' : ''}, ${nombre(Math.max(0, l.disponible))} disponible${l.disponible >= 2 ? 's' : ''}`
              : [l.validee != null && l.validee !== l.quantite && `${nombre(l.quantite)} demandé${l.quantite >= 2 ? 's' : ''}`, l.delivree > 0 && `${nombre(l.delivree)} remis`, l.validee != null && reste(l) > 0 && `reste ${nombre(reste(l))}`].filter(Boolean).join(', ') || `${nombre(l.stock)} en stock`}</div>
            {saisie && enNombre(q[l.id]) > maximum(l) && <div role="alert" style={{ color: C.rouge }}>{direct || d.depasser ? 'Pas plus que le disponible.' : 'Pas plus que la quantité validée : une personne qui valide peut remettre davantage.'}</div>}
            {mode === 'delivrer' && maximum(l) > 0 && !l.par_lot && l.emplacements.length > 1 && <select className="ghx-in" style={{ marginTop: 6 }} aria-label={`Pris dans : ${l.nom}`} value={ou[l.id]} onChange={e => { setOu({ ...ou, [l.id]: Number(e.target.value) }); setCle(nouvelleCle()) }}>{l.emplacements.map(x => <option key={x.id} value={x.id}>Pris dans : {x.nom} ({nombre(x.quantite)})</option>)}</select>}
            {mode === 'delivrer' && maximum(l) > 0 && l.par_lot && <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>{!l.lots.length && <div style={{ color: C.rouge }}>Aucun lot utilisable : tout est périmé ou isolé.</div>}{l.lots.map((x, i) => <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input className="ghx-in ghx-num" style={{ width: 70, textAlign: 'right' }} inputMode="decimal" aria-label={`Pris dans le lot ${x.code || 'sans date'} : ${l.nom}`} value={partsDe(l)[i] ?? ''} placeholder="0" onChange={e => { setParts({ ...parts, [l.id]: { ...partsDe(l), [i]: e.target.value } }); setCle(nouvelleCle()) }} /><span className="ghx-doux ghx-num" style={{ minWidth: 0, overflowWrap: 'anywhere', color: x.perime || x.isole ? C.rouge : undefined }}>{x.lot ? `lot ${x.code}, ${x.perime ? 'périmé le' : 'péremption'} ${jourLot(x.peremption)}` : 'sans date'}, {nombre(x.quantite)} {x.emplacement_nom}</span></label>)}{!lotsBons(l) && l.lots.length > 0 && <div role="alert" style={{ color: C.rouge }}>Les lots doivent faire {q[l.id]} au total.</div>}</div>}</div>
          {saisie && (direct || maximum(l) > 0) ? <label style={{ display: 'flex', alignItems: 'center', gap: 7 }}><input className="ghx-in ghx-num" style={{ width: 84, textAlign: 'right' }} aria-label={`${MODES[acte].titre} : ${l.nom}`} inputMode={l.fractionnable ? 'decimal' : 'numeric'} value={q[l.id] ?? ''} aria-invalid={!lisible(l) || undefined} onChange={e => { setQ({ ...q, [l.id]: e.target.value }); setParts(({ [l.id]: _, ...p }) => p); setCle(nouvelleCle()) }} /><span className="ghx-doux">{unite(2, l.unite)}</span></label>
            : <b className="ghx-num" style={{ whiteSpace: 'nowrap' }}>{nombre(l.validee ?? l.quantite)} {unite(l.validee ?? l.quantite, l.unite)}</b>}
        </div>))}
      {moins && <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, marginTop: 8, cursor: 'pointer' }}><input type="checkbox" checked={clore} onChange={e => { setClore(e.target.checked); setCle(nouvelleCle()) }} style={{ width: 20, height: 20, flexShrink: 0, accentColor: C.marque }} />Le reste ne sera pas remis, clôturer la demande</label>}
      {!m && <><h2 style={{ fontSize: 14, margin: '20px 0 8px' }}>Suivi</h2>
        <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>{d.etapes.map((e, i) => (
          <li key={e.id} style={{ position: 'relative', padding: '0 0 14px 20px' }}>
            <span aria-hidden="true" style={{ position: 'absolute', left: 0, top: 5, width: 9, height: 9, borderRadius: 99, background: C.marque }} />{i < d.etapes.length - 1 && <span aria-hidden="true" style={{ position: 'absolute', left: 4, top: 17, bottom: -2, width: 1, background: C.filet }} />}
            <div style={{ fontWeight: 600 }}>{ETAPE[e.action] || e.action}</div>{e.detail && <div style={{ color: C.texte, fontSize: 13, overflowWrap: 'anywhere' }}>{e.detail}</div>}<div className="ghx-doux" style={{ fontSize: 12.5 }}>{e.par}, {quand(e.le)}</div></li>))}</ol></>}
    </Fenetre>
  )
}
