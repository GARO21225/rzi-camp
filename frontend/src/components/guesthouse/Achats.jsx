// Achats du warehouse (lot 2a, 23/12/2026) : demande d'achat → validation par une AUTRE personne → commande au fournisseur.
// Le stock ne change qu'à la réception (Receptions.jsx, lot 2b). Les boutons viennent du serveur (`actions`, guesthouse/achats.py), qui revérifie tout.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { confirmDialog, toast } from '../../toast'
import { convertir, enNombre, montantLigne, nouvelleCle, quantiteValable, unite } from '../../utils/entrepot'
import { imprimerHtml } from '../../utils/impression'
import { FormFacture, FormReception, PiecesCommande, SuiteCommande } from './Receptions'
import { quiDoitAgir } from '../../utils/demandesStock'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, useTranche } from './ui'

const W = guesthouseAPI.warehouse, A = W.achats, B = W.commandes, F = W.fournisseurs
const nombre = n => Number(n || 0).toLocaleString('fr-FR'), fcfa = n => `${Math.round(n || 0).toLocaleString('fr-FR')} FCFA`, virgule = n => (n == null ? '' : String(n).replace('.', ','))
const jour = d => (d ? new Date(`${d}`.length > 10 ? d : `${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const html = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const TON = { brouillon: 'gris', attente: 'ambre', autorisee: 'bleu', en_attente: 'ambre', validee: 'bleu', commandee_partie: 'ambre', commandee: 'marque', passee: 'marque', partielle: 'ambre', recue: 'vert', cloturee: 'vert', rejetee: 'rouge', annulee: 'gris' }
const ETAPE = { creee: 'Créée', modifiee: 'Modifiée', soumise: 'Envoyée pour validation', validee: 'Validée', rejetee: 'Rejetée', annulee: 'Annulée', commandee: 'Commandée', commande_annulee: 'Commande annulée', passee: 'Commande passée', a_autoriser: 'Autorisation demandée', autorisee: 'Achat autorisé', non_autorisee: 'Achat non autorisé', soldee: 'Le reste ne sera pas commandé', cloturee: 'Clôturée', recue: 'Articles reçus', retour_demande: 'Retour demandé', retour_valide: 'Retour validé', retour_rejete: 'Retour rejeté', facture: 'Facture enregistrée', ecart_justifie: 'Écart expliqué', facture_annulee: 'Facture annulée', mouvement_annule: 'Mouvement annulé dans le journal' }
const PRIORITES = [['basse', 'Basse'], ['normale', 'Normale'], ['urgente', 'Urgente']]
const ligneListe = { width: '100%', display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center', padding: '13px 16px', border: 0, background: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }
const DEUX = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }
export const achatAFaire = d => (d.actions.includes('valider') ? 'À valider' : d.actions.includes('commander') ? 'À commander' : d.actions.includes('soumettre') ? 'À envoyer' : '')
export const commandeAFaire = c => (c.actions?.includes('autoriser') ? 'À autoriser' : c.actions?.includes('passer') ? 'À commander' : '')
const qte = (l, n = l.quantite) => `${nombre(n)} ${unite(n, l.unite)}`

function Suivi({ etapes }) {
  return (
    <><h2 style={{ fontSize: 14, margin: '20px 0 8px' }}>Suivi</h2>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>{etapes.map((e, i) => (
        <li key={e.id} style={{ position: 'relative', padding: '0 0 14px 20px' }}>
          <span aria-hidden="true" style={{ position: 'absolute', left: 0, top: 5, width: 9, height: 9, borderRadius: 99, background: C.marque }} />{i < etapes.length - 1 && <span aria-hidden="true" style={{ position: 'absolute', left: 4, top: 17, bottom: -2, width: 1, background: C.filet }} />}
          <div style={{ fontWeight: 600 }}>{ETAPE[e.action] || e.action}</div>{e.detail && <div style={{ color: C.texte, fontSize: 13, overflowWrap: 'anywhere' }}>{e.detail}</div>}<div className="ghx-doux" style={{ fontSize: 12.5 }}>{e.par}, {quand(e.le)}</div></li>))}</ol></>
  )
}
const Vide = ({ children }) => <div style={{ padding: '34px 20px', textAlign: 'center', color: C.texte }}>{children}</div>
const Attente = () => <div role="status" className="ghx-doux" style={{ padding: 20 }}>Chargement…</div>

async function supprimerFournisseur(x, onFait) {
  if (!(await confirmDialog(`Supprimer « ${x.nom} » ? S'il a déjà servi, il est retiré de la liste, son historique est conservé et vous pourrez le remettre.`))) return
  try { const r = await F.delete(x.id); toast.success(r.data?.message || 'Fournisseur supprimé.'); onFait() } catch (e) { toast.error(messageErreur(e)) }
}

/** Onglet « Achats » : demandes, commandes, fournisseurs. */
export default function Achats({ commandesAFaire, droits, articles, demandes, version, onChange, onNouvelle, onAchat, onCommande }) {
  const acheteur = droits.has('approvisionner'), voit = [...droits].some(d => d !== 'demander')
  const [vue, setVue] = useState(() => (commandesAFaire && !(demandes || []).some(achatAFaire) ? 'commandes' : 'demandes')), [tout, setTout] = useState(false), [l, setL] = useState(null), [commander, setCommander] = useState(null), [f, setF] = useState(null)
  useEffect(() => {
    let vivant = true; setL(null)
    const p = vue === 'commandes' ? B.list(tout ? {} : { ouvertes: 1 }) : vue === 'fournisseurs' ? F.list() : tout ? A.list() : null
    p?.then(r => vivant && setL(r.data)).catch(e => { if (vivant) { setL([]); toast.error(messageErreur(e)) } })
    return () => { vivant = false }
  }, [vue, tout, version])
  const vues = vue === 'demandes' && !tout ? demandes : l
  const liste = vue === 'fournisseurs' && vues ? vues.filter(x => tout || x.actif) : vues
  const [vus, suite] = useTranche(liste || [], `${vue}${tout}`)
  const aCommander = (demandes || []).some(d => d.actions.includes('commander'))
  return (
    <section className="ghx-carte" style={{ padding: 0 }} aria-label="Achats">
      <div className="wh-filtres" style={{ flexWrap: 'wrap' }}>
        <div role="group" aria-label="Partie affichée" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: '1 1 260px' }}>
          {[['demandes', "Demandes d'achat"], ...(voit ? [['commandes', 'Commandes'], ['fournisseurs', 'Fournisseurs']] : [])].map(([k, t]) => <Btn key={k} petit aria-pressed={vue === k} onClick={() => { setVue(k); setTout(false) }}>{t}</Btn>)}</div>
        <Btn petit genre="lien" onClick={() => setTout(x => !x)}>{tout ? (vue === 'fournisseurs' ? 'Masquer les retirés' : 'Seulement en cours') : vue === 'fournisseurs' ? 'Voir aussi les retirés' : 'Voir tout'}</Btn>
        {vue === 'demandes' && onNouvelle && <Btn petit genre="plein" ico="plus" onClick={onNouvelle}>Demander un achat</Btn>}
        {vue === 'commandes' && acheteur && <Btn petit genre="plein" ico="plus" disabled={!aCommander} title={aCommander ? undefined : "Aucune demande d'achat validée à commander"} onClick={() => setCommander({})}>Préparer une commande</Btn>}
        {vue === 'fournisseurs' && acheteur && <Btn petit genre="plein" ico="plus" onClick={() => setF({})}>Ajouter un fournisseur</Btn>}
      </div>
      {!liste ? <Attente /> : !liste.length ? <Vide>{vue === 'demandes' ? (tout ? "Aucune demande d'achat." : "Aucune demande d'achat en cours.") : vue === 'commandes' ? (aCommander ? 'Aucune commande en cours. Des demandes validées attendent d’être commandées.' : 'Aucune commande en cours. Une commande se prépare à partir d’une demande d’achat validée.') : 'Aucun fournisseur enregistré.'}</Vide> : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map(x => (
          <li key={x.id} style={{ borderTop: '1px solid #eceff6', display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="ghx-ligne-l" style={{ ...ligneListe, flex: '1 1 320px', width: 'auto', minWidth: 0 }} onClick={() => (vue === 'demandes' ? onAchat(x.id) : vue === 'commandes' ? onCommande(x.id) : setF(x))}>
              {vue === 'fournisseurs' ? <>
                <span style={{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ display: 'block', fontWeight: 600 }}>{x.nom}</span><span className="ghx-doux" style={{ display: 'block' }}>{[x.contact, x.telephone, x.categories_noms.join(', ')].filter(Boolean).join(' · ') || 'Fiche à compléter'}</span></span>
                {!x.actif && <Badge>Retiré</Badge>}<span className="ghx-doux">{x.nb_commandes ? `${x.nb_commandes} commande${x.nb_commandes > 1 ? 's' : ''}` : ''}</span></> : vue === 'commandes' ? <>
                <span style={{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ display: 'block', fontWeight: 600 }}>{x.fournisseur_nom}</span><span className="ghx-doux" style={{ display: 'block' }}>{x.numero}, {x.nb_lignes} article{x.nb_lignes > 1 ? 's' : ''}{x.date_livraison_prevue ? `, livraison prévue le ${jour(x.date_livraison_prevue)}` : ''}</span></span>
                <b className="ghx-num">{x.total ? fcfa(x.total) : ''}</b>{commandeAFaire(x) && <b style={{ color: C.marque, fontSize: 13 }}>{commandeAFaire(x)}</b>}{['passee', 'partielle'].includes(x.statut) && x.date_livraison_prevue < new Date().toISOString().slice(0, 10) ? <Badge ton="rouge">En retard</Badge> : <Badge ton={TON[x.statut]}>{x.statut_label}</Badge>}{['recue', 'cloturee'].includes(x.statut) && !x.rapprochee && <Badge ton="ambre">Facture à rapprocher</Badge>}</> : <>
                <span style={{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ display: 'block', fontWeight: 600 }}>{x.lignes.slice(0, 3).map(y => `${qte(y, y.validee ?? y.quantite)} ${y.nom}`).join(', ')}{x.lignes.length > 3 ? ` et ${x.lignes.length - 3} de plus` : ''}</span>
                  <span className="ghx-doux" style={{ display: 'block' }}>{x.numero}, {x.a_moi ? 'ma demande' : x.demandeur}{x.date_souhaitee ? `, pour le ${jour(x.date_souhaitee)}` : ''}</span></span>
                {x.priorite === 'urgente' && !['cloturee', 'rejetee', 'annulee'].includes(x.statut) && <Badge ton="rouge">Urgente</Badge>}{achatAFaire(x) && <b style={{ color: C.marque, fontSize: 13 }}>{achatAFaire(x)}</b>}<Badge ton={TON[x.statut]}>{x.statut_label}</Badge></>}
              <Ico n="chevron" />
            </button>
            {vue === 'fournisseurs' && acheteur && <div className="ghx-actions" style={{ padding: '6px 16px' }}>{x.actif ? <><Btn petit ico="crayon" onClick={() => setF(x)} aria-label={`Modifier ${x.nom}`}>Modifier</Btn><Btn petit genre="danger" ico="corbeille" onClick={() => supprimerFournisseur(x, onChange)} aria-label={`Supprimer ${x.nom}`}>Supprimer</Btn></>
              : <Btn petit onClick={async () => { try { await F.update(x.id, { actif: true }); toast.success(`${x.nom} est de nouveau dans la liste.`); onChange() } catch (e) { toast.error(messageErreur(e)) } }}>Remettre dans la liste</Btn>}</div>}</li>))}</ul>)}
      {suite}
      {commander && <FormCommande initial={commander} articles={articles} onClose={() => setCommander(null)} onFait={c => { setCommander(null); onChange(); onCommande(c.id) }} />}
      {f && <Fournisseur initial={f} modifiable={acheteur} onClose={() => setF(null)} onFait={() => { setF(null); onChange() }} />}
    </section>
  )
}

const LV = { article: '', quantite: '', conditionnement: '' }
export function FormAchat({ initial, articles, onClose, onFait }) {
  const par = id => articles.find(a => a.id === Number(id)), habituel = a => a?.conditionnements.find(c => c.achat)?.id || ''
  const [f, setF] = useState(() => ({ motif: '', priorite: 'normale', ...initial, date_souhaitee: initial.date_souhaitee || '', lignes: (initial.lignes?.length ? initial.lignes : [LV]).map(l => ({ article: l.article || '', quantite: virgule(l.quantite), conditionnement: '' })) }))
  const [occupe, setOccupe] = useState(false), [cle, setCle] = useState(nouvelleCle)
  const change = p => { setF(x => ({ ...x, ...p })); setCle(nouvelleCle()) }, ligne = (i, p) => change({ lignes: f.lignes.map((l, k) => (k === i ? { ...l, ...p } : l)) })
  const cond = l => par(l.article)?.conditionnements.find(c => c.id === Number(l.conditionnement))
  const total = l => (cond(l) ? convertir(par(l.article), cond(l), l.quantite) : enNombre(l.quantite))
  const bonne = l => !!par(l.article) && (cond(l) ? total(l) > 0 : quantiteValable(par(l.article), 'entree', l.quantite))
  const envoyer = async soumettre => {
    setOccupe(true)
    const d = { motif: f.motif, priorite: f.priorite, date_souhaitee: f.date_souhaitee || null, soumettre, cle, lignes: f.lignes.map(l => ({ article: Number(l.article), quantite: enNombre(l.quantite), ...(cond(l) ? { conditionnement: cond(l).id, coefficient: cond(l).quantite } : {}) })) }
    try { const r = f.id ? await A.agir(f.id, 'modifier', d) : await A.create(d); toast.success(r.data.statut === 'brouillon' ? `${r.data.numero} gardée en brouillon.` : `${r.data.numero} envoyée pour validation.`); onFait(r.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={f.id ? `Modifier ${f.numero}` : 'Demander un achat'} sous="Une autre personne valide avant la commande." onClose={onClose} largeur={600}
      pied={<><Btn genre="plein" disabled={occupe || !f.lignes.every(bonne) || !f.motif.trim()} onClick={() => envoyer(true)} style={{ flex: 1 }}>Envoyer la demande</Btn>{(!f.id || f.statut === 'brouillon') && <Btn disabled={occupe || !f.lignes.every(bonne)} onClick={() => envoyer(false)}>Garder en brouillon</Btn>}</>}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div><h2 style={{ fontSize: 14, marginBottom: 8 }}>Articles à acheter</h2>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>{f.lignes.map((l, i) => { const a = par(l.article), c = cond(l); return (
            <li key={i}><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select className="ghx-in" style={{ flex: '1 1 190px', width: 'auto' }} aria-label={`Article ${i + 1}`} value={l.article} onChange={e => ligne(i, { article: e.target.value, conditionnement: habituel(par(e.target.value)) })}><option value="">Choisir un article…</option>
                {articles.filter(x => x.id === Number(l.article) || !f.lignes.some(y => Number(y.article) === x.id)).map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select>
              <input className="ghx-in ghx-num" style={{ flex: '0 0 84px', width: 84, textAlign: 'right' }} aria-label={`Quantité ${i + 1}`} inputMode="decimal" placeholder="Qté" value={l.quantite} aria-invalid={(l.quantite !== '' && a && !bonne(l)) || undefined} onChange={e => ligne(i, { quantite: e.target.value })} />
              {a?.conditionnements.length > 0 && <select className="ghx-in" style={{ flex: '0 1 130px', width: 'auto' }} aria-label={`Unité ${i + 1}`} value={l.conditionnement} onChange={e => ligne(i, { conditionnement: e.target.value })}><option value="">{a.unite}</option>{a.conditionnements.map(x => <option key={x.id} value={x.id}>{x.nom} de {virgule(x.quantite)}</option>)}</select>}
              {f.lignes.length > 1 && <Btn ico="fermer" aria-label={`Retirer la ligne ${i + 1}`} onClick={() => change({ lignes: f.lignes.filter((_, k) => k !== i) })} style={{ width: 40, padding: 0 }} />}</div>
              {a && <div className="ghx-doux ghx-num" style={{ marginTop: 4 }}>{[c && bonne(l) && `soit ${nombre(total(l))} ${unite(total(l), a.unite)}`, `${nombre(a.stock)} en stock`, a.en_commande > 0 && `${nombre(a.en_commande)} déjà en commande`, a.stock_cible > 0 && `cible ${nombre(a.stock_cible)}`].filter(Boolean).join(', ')}</div>}</li>) })}</ul>
          {f.lignes.length < Math.min(100, articles.length) && <Btn genre="lien" ico="plus" onClick={() => change({ lignes: [...f.lignes, LV] })} style={{ marginTop: 6 }}>Ajouter un article</Btn>}</div>
        <Champ label="Pourquoi cet achat"><input className="ghx-in" maxLength={250} value={f.motif} onChange={e => change({ motif: e.target.value })} /></Champ>
        <div style={DEUX}><Champ label="Priorité"><select className="ghx-in" value={f.priorite} onChange={e => change({ priorite: e.target.value })}>{PRIORITES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ>
          <Champ label="Livraison souhaitée (facultatif)"><input type="date" className="ghx-in" value={f.date_souhaitee} onChange={e => change({ date_souhaitee: e.target.value })} /></Champ></div>
        {!f.id && <div className="ghx-doux">Un devis ou une photo s'ajoute ensuite, dans la fiche de la demande.</div>}
      </div>
    </Fenetre>
  )
}

const RAISONS = { rejeter: ['Pourquoi cette demande est-elle rejetée ?', 'Rejeter la demande', 'Demande rejetée.'], annuler: ['Pourquoi annuler ?', 'Annuler', 'Annulée.'], cloturer: ['Pourquoi le reste ne sera-t-il pas commandé ?', 'Clôturer la demande', 'Demande clôturée.'] }
export function FicheAchat({ id, articles, onClose, onModifier, onChange, onCommande }) {
  const [d, setD] = useState(null), [mode, setMode] = useState(null), [q, setQ] = useState({}), [raison, setRaison] = useState(''), [occupe, setOccupe] = useState(false), [commander, setCommander] = useState(false)
  const charger = useCallback(() => A.get(id).then(r => setD(r.data)).catch(e => { toast.error(messageErreur(e)); onClose() }), [id])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { charger() }, [charger])
  if (!d) return <Fenetre panneau titre="Demande d'achat" onClose={onClose} largeur={520}><div role="status" className="ghx-doux">Chargement…</div></Fenetre>
  const peut = a => d.actions.includes(a), m = RAISONS[mode]
  const agir = async (faire, message) => { setOccupe(true); try { const r = await faire(); setD(r.data); setMode(null); setRaison(''); toast.success(message); onChange() } catch (e) { toast.error(messageErreur(e)); charger() } setOccupe(false) }
  const valable = l => { const n = enNombre(q[l.id]); return n !== null && n <= l.quantite && (l.fractionnable || Number.isInteger(n)) }
  const joindre = e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) agir(() => A.joindre(id, f), 'Pièce ajoutée.') }
  const telecharger = async p => { try { const r = await A.piece(id, p.id); const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = p.nom; document.body.appendChild(a); a.click(); a.remove() } catch (e) { toast.error('Cette pièce n’a pas pu être ouverte.') } }
  const pied = m ? <><Btn genre="plein" disabled={occupe || (!raison.trim() && d.statut !== 'brouillon')} onClick={() => agir(() => A.agir(id, mode, { raison }), m[2])} style={{ flex: 1 }}>{m[1]}</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
    : mode === 'valider' ? <><Btn genre="plein" disabled={occupe || !d.lignes.every(valable) || !d.lignes.some(l => enNombre(q[l.id]) > 0)} onClick={() => agir(() => A.agir(id, 'valider', { quantites: Object.fromEntries(d.lignes.map(l => [l.id, enNombre(q[l.id])])) }), 'Achat validé.')} style={{ flex: 1 }}>Valider l'achat</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
      : <>{peut('valider') && <Btn genre="plein" ico="coche" onClick={() => { setQ(Object.fromEntries(d.lignes.map(l => [l.id, virgule(l.quantite)]))); setMode('valider') }} style={{ flex: 1 }}>Valider</Btn>}
        {peut('commander') && <Btn genre="plein" onClick={() => setCommander(true)} style={{ flex: 1 }}>Préparer la commande</Btn>}
        {peut('soumettre') && <Btn genre="plein" disabled={occupe} onClick={() => agir(() => A.agir(id, 'soumettre'), 'Demande envoyée pour validation.')} style={{ flex: 1 }}>Envoyer la demande</Btn>}
        {peut('modifier') && <Btn ico="crayon" onClick={() => onModifier(d)}>Modifier</Btn>}{peut('cloturer') && <Btn onClick={() => setMode('cloturer')}>Ne pas commander le reste</Btn>}
        {peut('rejeter') && <Btn genre="danger" onClick={() => setMode('rejeter')}>Rejeter</Btn>}{peut('annuler') && <Btn genre="danger" onClick={() => setMode('annuler')}>Annuler</Btn>}</>
  return (
    <Fenetre panneau titre={d.motif || "Demande d'achat"} sous={`${d.numero}, ${d.demandeur}, ${quand(d.date)}`} onClose={onClose} largeur={520} pied={mode || d.actions.some(a => a !== 'joindre') ? pied : null}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><Badge ton={TON[d.statut]}>{d.statut_label}</Badge>{d.priorite !== 'normale' && <Badge ton={d.priorite === 'urgente' ? 'rouge' : 'gris'}>Priorité {d.priorite_label.toLowerCase()}</Badge>}{d.date_souhaitee && <span className="ghx-doux">Pour le {jour(d.date_souhaitee)}</span>}</div>
      {d.a_moi && d.statut === 'en_attente' && !peut('valider') && <p style={{ margin: '12px 0 0', padding: '10px 12px', borderRadius: 9, background: C.fond, color: C.texte }}>{quiDoitAgir(d.attend)} Vous ne pouvez pas valider votre propre demande.</p>}
      {m && <div style={{ marginTop: 16 }}><Champ label={m[0]}><textarea className="ghx-in" rows={2} autoFocus value={raison} onChange={e => setRaison(e.target.value)} /></Champ></div>}
      <h2 style={{ fontSize: 14, margin: '20px 0 2px' }}>{mode === 'valider' ? 'Quantités à valider' : 'Articles'}</h2>
      {d.lignes.map(l => (
        <div key={l.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '11px 0', borderTop: '1px solid #eceff6' }}>
          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{l.nom}</div><div className="ghx-doux ghx-num">{[`${nombre(l.stock)} en stock`, l.validee != null && l.validee !== l.quantite && `${nombre(l.quantite)} demandés`, l.commandee > 0 && `${nombre(l.commandee)} commandés`, l.commandee > 0 && l.a_commander > 0 && `reste ${nombre(l.a_commander)}`].filter(Boolean).join(', ')}</div></div>
          {mode === 'valider' ? <label style={{ display: 'flex', alignItems: 'center', gap: 7 }}><input className="ghx-in ghx-num" style={{ width: 84, textAlign: 'right' }} aria-label={`Quantité validée : ${l.nom}`} inputMode="decimal" value={q[l.id] ?? ''} aria-invalid={!valable(l) || undefined} onChange={e => setQ({ ...q, [l.id]: e.target.value })} /><span className="ghx-doux">{unite(2, l.unite)}</span></label>
            : <b className="ghx-num" style={{ whiteSpace: 'nowrap' }}>{qte(l, l.validee ?? l.quantite)}</b>}</div>))}
      {!mode && <>
        {d.commandes.length > 0 && <><h2 style={{ fontSize: 14, margin: '20px 0 4px' }}>Commandes</h2>{d.commandes.map(c => <button key={c.id} type="button" className="ghx-ligne-l" onClick={() => onCommande(c.id)} style={{ ...ligneListe, padding: '10px 0', borderTop: '1px solid #eceff6' }}><span style={{ flex: 1, minWidth: 0 }}>{c.fournisseur_nom} <span className="ghx-doux">{c.numero}</span></span><Badge ton={TON[c.statut]}>{c.statut_label}</Badge><Ico n="chevron" /></button>)}</>}
        <h2 style={{ fontSize: 14, margin: '20px 0 6px' }}>Pièces justificatives</h2>
        {d.pieces.map(p => <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Btn petit genre="lien" onClick={() => telecharger(p)} style={{ minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'left' }}>{p.nom}</Btn>{d.statut === 'brouillon' && d.a_moi && <Btn petit ico="fermer" aria-label={`Retirer ${p.nom}`} onClick={() => agir(() => A.retirerPiece(id, p.id), 'Pièce retirée.')} style={{ width: 40, padding: 0 }} />}</div>)}
        {!d.pieces.length && <div className="ghx-doux">Aucune pièce.</div>}
        {peut('joindre') && <label className="ghx-btn" data-petit="true" style={{ marginTop: 6 }}><Ico n="importer" />Ajouter un devis ou une photo<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.docx" onChange={joindre} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} /></label>}
        <Suivi etapes={d.etapes} /></>}
      {commander && <FormCommande initial={{ demande: d.id }} articles={articles} onClose={() => setCommander(false)} onFait={c => { setCommander(false); onChange(); onCommande(c.id) }} />}
    </Fenetre>
  )
}

/** Commande : des lignes de demandes VALIDÉES, une ou plusieurs demandes, un fournisseur. */
export function FormCommande({ initial, articles, onClose, onFait }) {
  const [fournisseurs, setFournisseurs] = useState([]), [src, setSrc] = useState(null), [occupe, setOccupe] = useState(false), [cle] = useState(nouvelleCle)
  const [f, setF] = useState(() => ({ fournisseur: initial.fournisseur || '', date_livraison_prevue: initial.date_livraison_prevue || '', conditions: initial.conditions ?? null, notes: initial.notes || '' })), [l, setL] = useState({})
  const art = useMemo(() => new Map(articles.map(a => [a.id, a])), [articles])
  useEffect(() => {
    F.list().then(r => setFournisseurs(r.data.filter(x => x.actif || x.id === initial.fournisseur))).catch(() => {})
    A.list({ a_commander: 1 }).then(r => {
      const lignes = r.data.flatMap(d => d.lignes.map(x => ({ ...x, demande: d.id, numero: d.numero, urgente: d.priorite === 'urgente' }))), deja = new Map((initial.lignes || []).map(x => [x.ligne_demande, x])), s = {}
      const utiles = lignes.map(x => ({ ...x, reste: Math.round((x.a_commander + (deja.get(x.id)?.quantite || 0)) * 1000) / 1000 })).filter(x => x.reste > 0)
      utiles.forEach(x => {
        const a = art.get(x.article), y = deja.get(x.id), c = y ? a?.conditionnements.find(z => z.nom === y.conditionnement) : a?.conditionnements.find(z => z.achat && Number.isInteger(x.reste / z.quantite))
        s[x.id] = { pris: initial.id ? !!y : initial.demande ? x.demande === initial.demande : false, cond: c?.id || '', q: virgule(y ? (c ? y.conditionnement_nb : y.quantite) : c ? x.reste / c.quantite : x.reste), prix: virgule(y ? y.prix : a?.dernier_prix != null ? Math.round(a.dernier_prix * (c?.quantite || 1)) : '') }
      })
      setL(s); setSrc(utiles)
    }).catch(e => { toast.error(messageErreur(e)); onClose() })
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const maj = (id, p) => setL(x => ({ ...x, [id]: { ...x[id], ...p } }))
  const condDe = x => art.get(x.article)?.conditionnements.find(c => c.id === Number(l[x.id].cond))
  const total = x => (condDe(x) ? convertir(art.get(x.article), condDe(x), l[x.id].q) : enNombre(l[x.id].q))
  const bonne = x => { const t = total(x); return t > 0 && t <= x.reste && (x.fractionnable || Number.isInteger(t)) }
  const prises = (src || []).filter(x => l[x.id]?.pris), montant = prises.reduce((n, x) => n + (montantLigne(l[x.id].q, l[x.id].prix) || 0), 0)
  const pret = f.fournisseur && prises.length && prises.every(bonne), complet = pret && f.date_livraison_prevue && prises.every(x => enNombre(l[x.id].prix) > 0)
  const choisirF = e => { const x = fournisseurs.find(y => y.id === Number(e.target.value)); setF({ ...f, fournisseur: x?.id || '', conditions: x?.conditions || '' })
    if (x && !initial.id && !initial.demande) setL(s => Object.fromEntries((src || []).map(y => [y.id, { ...s[y.id], pris: s[y.id].pris || art.get(y.article)?.fournisseur_habituel === x.id }]))) }
  const envoyer = async soumettre => {
    setOccupe(true)
    const d = { fournisseur: f.fournisseur, date_livraison_prevue: f.date_livraison_prevue || null, conditions: f.conditions || '', notes: f.notes, soumettre, cle, lignes: prises.map(x => ({ ligne_demande: x.id, quantite: enNombre(l[x.id].q), prix: enNombre(l[x.id].prix), ...(condDe(x) ? { conditionnement: condDe(x).id, coefficient: condDe(x).quantite } : {}) })) }
    try { const r = initial.id ? await B.agir(initial.id, 'modifier', d) : await B.create(d); toast.success(soumettre ? `${r.data.numero} envoyée pour autorisation.` : `${r.data.numero} gardée en brouillon.`); onFait(r.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={initial.id ? `Modifier ${initial.numero}` : 'Préparer une commande'} sous="Articles des demandes d'achat validées" onClose={onClose} largeur={720}
      pied={<><div style={{ flex: '1 1 130px', alignSelf: 'center' }}><span className="ghx-doux">Total </span><b className="ghx-num">{fcfa(montant)}</b></div><Btn disabled={occupe || !pret} onClick={() => envoyer(false)}>Garder en brouillon</Btn><Btn genre="plein" disabled={occupe || !complet} onClick={() => envoyer(true)}>Demander l'autorisation</Btn></>}>
      {!src ? <div role="status" className="ghx-doux">Chargement…</div> : <div style={{ display: 'grid', gap: 16 }}>
        {!fournisseurs.length && <p style={{ margin: 0, color: C.ambre }}>Aucun fournisseur enregistré : ajoutez-le d'abord dans Achats, Fournisseurs.</p>}
        <div style={DEUX}><Champ label="Fournisseur"><select className="ghx-in" data-focus value={f.fournisseur} onChange={choisirF}><option value="">Choisir…</option>{fournisseurs.map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select></Champ>
          <Champ label="Livraison prévue"><input type="date" className="ghx-in" value={f.date_livraison_prevue} onChange={e => setF({ ...f, date_livraison_prevue: e.target.value })} /></Champ></div>
        <div>{src.map(x => { const e = l[x.id], a = art.get(x.article), c = condDe(x), t = e.pris ? total(x) : null; return (
          <div key={x.id} style={{ padding: '10px 0', borderTop: '1px solid #eceff6' }}>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 36, cursor: 'pointer' }}><input type="checkbox" checked={e.pris} onChange={() => maj(x.id, { pris: !e.pris })} style={{ width: 18, height: 18, accentColor: C.marque, flexShrink: 0 }} /><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{x.nom}</b> <span className="ghx-doux ghx-num">{qte(x, x.reste)} à commander, {x.numero}</span></span>{x.urgente && <Badge ton="rouge">Urgente</Badge>}</label>
            {e.pris && <><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '6px 0 0 28px' }}>
              <input className="ghx-in ghx-num" style={{ flex: '0 0 90px', width: 90, textAlign: 'right' }} aria-label={`Quantité de ${x.nom}`} inputMode="decimal" value={e.q} aria-invalid={!bonne(x) || undefined} onChange={y => maj(x.id, { q: y.target.value })} />
              {a?.conditionnements.length > 0 ? <select className="ghx-in" style={{ flex: '1 1 120px', width: 'auto' }} aria-label={`Unité de ${x.nom}`} value={e.cond} onChange={y => { const n = a.conditionnements.find(z => z.id === Number(y.target.value)); maj(x.id, { cond: y.target.value, q: virgule(n ? Math.floor(x.reste / n.quantite) : x.reste), prix: a.dernier_prix != null ? virgule(Math.round(a.dernier_prix * (n?.quantite || 1))) : '' }) }}><option value="">{x.unite}</option>{a.conditionnements.map(z => <option key={z.id} value={z.id}>{z.nom} de {virgule(z.quantite)}</option>)}</select> : <span className="ghx-doux" style={{ alignSelf: 'center' }}>{unite(2, x.unite)}</span>}
              <input className="ghx-in ghx-num" style={{ flex: '0 1 150px', width: 150, textAlign: 'right' }} aria-label={`Prix par ${c?.nom || x.unite} de ${x.nom}`} inputMode="decimal" placeholder={`Prix par ${c?.nom || x.unite}`} value={e.prix} onChange={y => maj(x.id, { prix: y.target.value })} /></div>
              <div className="ghx-doux ghx-num" style={{ padding: '4px 0 0 28px', color: t > x.reste ? C.rouge : undefined }}>{t > x.reste ? `Au plus ${qte(x, x.reste)} : pour davantage, faites une nouvelle demande d'achat.` : [c && t && `soit ${qte(x, t)}`, montantLigne(e.q, e.prix) && fcfa(montantLigne(e.q, e.prix)), `prix par ${c?.nom || x.unite}`].filter(Boolean).join(', ')}</div></>}
          </div>) })}{!src.length && <div className="ghx-doux">Aucun article à commander.</div>}</div>
        <Champ label="Conditions commerciales (facultatif)"><textarea className="ghx-in" rows={2} value={f.conditions || ''} onChange={e => setF({ ...f, conditions: e.target.value })} /></Champ>
        <Champ label="Note pour le fournisseur (facultatif)"><input className="ghx-in" maxLength={250} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Champ>
      </div>}
    </Fenetre>
  )
}

const imprimerCommande = c => imprimerHtml(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${html(c.numero)}</title><style>body{font:13px Arial,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0 0 4px}.g{display:flex;gap:40px;margin:16px 0;flex-wrap:wrap}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #bbb;padding:7px 9px;text-align:left}th{background:#eee}.d{text-align:right}p{white-space:pre-line}</style></head><body>
  <h1>Bon de commande ${html(c.numero)}</h1><div>Guest House, ${html(jour(c.date_commande || c.date))}${['brouillon', 'attente'].includes(c.statut) ? ' · NON AUTORISÉ' : c.statut === 'autorisee' ? ' · AUTORISÉ' : c.statut === 'annulee' ? ' · ANNULÉE' : ''}</div>
  <div class="g"><div><b>Fournisseur</b><br>${[c.fournisseur_nom, c.contact.nom, c.contact.telephone, c.contact.email, c.contact.adresse].filter(Boolean).map(html).join('<br>')}</div><div><b>Livraison prévue</b><br>${html(jour(c.date_livraison_prevue)) || 'à préciser'}</div><div><b>Demandes d'achat</b><br>${html([...new Set(c.lignes.map(l => l.demande_numero))].join(', '))}</div></div>
  <table><thead><tr><th>Article</th><th class="d">Quantité</th><th class="d">Prix unitaire</th><th class="d">Montant</th></tr></thead><tbody>${c.lignes.map(l => `<tr><td>${html(l.nom)}</td><td class="d">${l.conditionnement ? `${nombre(l.conditionnement_nb)} ${html(unite(l.conditionnement_nb, l.conditionnement))} de ${nombre(l.conditionnement_quantite)}` : html(qte(l))}</td><td class="d">${l.prix != null ? fcfa(l.prix) : ''}</td><td class="d">${l.montant != null ? fcfa(l.montant) : ''}</td></tr>`).join('')}</tbody><tfoot><tr><th colspan="3" class="d">Total</th><th class="d">${fcfa(c.total)}</th></tr></tfoot></table>
  ${c.conditions ? `<p><b>Conditions</b>\n${html(c.conditions)}</p>` : ''}${c.notes ? `<p>${html(c.notes)}</p>` : ''}<p style="margin-top:44px">Commandé par ${html(c.par)}</p></body></html>`)

export function FicheCommande({ id, articles, onClose, onChange, onAchat, lieux }) {
  const [c, setC] = useState(null), [mode, setMode] = useState(null), [raison, setRaison] = useState(''), [occupe, setOccupe] = useState(false)
  const charger = useCallback(() => B.get(id).then(r => setC(r.data)).catch(e => { toast.error(messageErreur(e)); onClose() }), [id])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { charger() }, [charger])
  if (!c) return <Fenetre panneau titre="Commande" onClose={onClose} largeur={520}><div role="status" className="ghx-doux">Chargement…</div></Fenetre>
  const peut = a => c.actions.includes(a), passee = ['passee', 'partielle', 'recue', 'cloturee'].includes(c.statut)
  const agir = async (action, d, message) => { setOccupe(true); try { const r = await B.agir(id, action, d); toast.success(message); onChange(); if (action === 'supprimer') return onClose(); setC(r.data); setMode(null) } catch (e) { toast.error(messageErreur(e)); charger() } setOccupe(false) }
  const maj = r => { setC(r); setMode(null); onChange() }
  const pied = mode === 'refuser' ? <><Btn genre="danger" disabled={occupe || !raison.trim()} onClick={() => agir('refuser', { raison }, 'Achat non autorisé, l\'acheteur est prévenu.')} style={{ flex: 1 }}>Ne pas autoriser</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
    : mode === 'annuler' ? <><Btn genre="danger" disabled={occupe || !raison.trim()} onClick={() => agir('annuler', { raison }, 'Commande annulée, les articles sont de nouveau à commander.')} style={{ flex: 1 }}>Annuler la commande</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
    : mode === 'cloturer' ? <><Btn genre="plein" disabled={occupe || !raison.trim()} onClick={() => agir('cloturer', { raison }, 'Commande clôturée.')} style={{ flex: 1 }}>Clôturer la commande</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
    : <>{peut('autoriser') && <Btn genre="plein" ico="coche" disabled={occupe} onClick={() => agir('autoriser', {}, 'Achat autorisé, l\'acheteur est prévenu.')} style={{ flex: 1 }}>Autoriser l'achat</Btn>}{peut('refuser') && <Btn genre="danger" onClick={() => { setRaison(''); setMode('refuser') }}>Refuser</Btn>}{peut('passer') && <Btn genre="plein" disabled={occupe} onClick={() => agir('passer', {}, 'Commande passée.')} style={{ flex: 1 }}>Passer la commande</Btn>}{peut('modifier') && <Btn genre={peut('soumettre') ? 'plein' : undefined} ico={peut('soumettre') ? undefined : 'crayon'} onClick={() => setMode('modifier')}>{peut('soumettre') ? 'Compléter la commande' : 'Modifier'}</Btn>}{peut('recevoir') && <Btn genre="plein" ico="entree" onClick={() => setMode('recevoir')} style={{ flex: '1 1 150px' }}>Réceptionner</Btn>}{peut('facturer') && <Btn genre={c.statut === 'recue' && !c.rapprochee ? 'plein' : undefined} onClick={() => setMode('facturer')}>Facture</Btn>}<Btn ico="imprimer" onClick={() => imprimerCommande(c)}>Bon de commande</Btn>
      {peut('cloturer') && <Btn onClick={() => { setRaison(''); setMode('cloturer') }}>Clôturer</Btn>}{peut('annuler') && <Btn genre="danger" onClick={() => { setRaison(''); setMode('annuler') }}>Annuler</Btn>}
      {peut('supprimer') && <Btn genre="danger" disabled={occupe} onClick={async () => { if (await confirmDialog(`Supprimer la commande ${c.numero} ? Elle n'a pas été envoyée au fournisseur.`)) agir('supprimer', {}, 'Commande supprimée.') }}>Supprimer</Btn>}</>
  return (
    <Fenetre panneau titre={c.fournisseur_nom} sous={`${c.numero}, ${c.par}, ${jour(c.date_commande || c.date)}`} onClose={onClose} largeur={540} pied={pied}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><Badge ton={TON[c.statut]}>{c.statut_label}</Badge>{c.date_livraison_prevue && <span className="ghx-doux">Livraison prévue le {jour(c.date_livraison_prevue)}</span>}</div>
      {c.statut === 'attente' && !peut('autoriser') && <p style={{ margin: '12px 0 0', padding: '10px 12px', borderRadius: 9, background: C.fond, color: C.texte }}>En attente de l'accord d'une autre personne avant de commander.</p>}
      {c.statut === 'autorisee' && peut('modifier') && <p className="ghx-doux" style={{ margin: '10px 0 0' }}>Modifier la commande annule l'autorisation.</p>}
      {mode === 'refuser' && <div style={{ marginTop: 16 }}><Champ label="Pourquoi cet achat n'est-il pas autorisé ?"><textarea className="ghx-in" rows={2} autoFocus value={raison} onChange={e => setRaison(e.target.value)} /></Champ></div>}
      {mode === 'annuler' && <div style={{ marginTop: 16 }}><Champ label="Pourquoi annuler cette commande ?"><textarea className="ghx-in" rows={2} autoFocus value={raison} onChange={e => setRaison(e.target.value)} /></Champ></div>}
      {mode === 'cloturer' && <div style={{ marginTop: 16 }}><Champ label="Pourquoi le reste n'est-il plus attendu ?"><textarea className="ghx-in" rows={2} autoFocus value={raison} onChange={e => setRaison(e.target.value)} /></Champ><div className="ghx-doux" style={{ marginTop: 6 }}>Pour racheter ce qui manque, faites une nouvelle demande d'achat.</div></div>}
      {(c.contact.telephone || c.contact.email) && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>{c.contact.telephone && <a className="ghx-btn" data-petit="true" href={`tel:${c.contact.telephone}`}>Appeler {c.contact.telephone}</a>}{c.contact.email && <a className="ghx-btn" data-petit="true" href={`mailto:${c.contact.email}?subject=${encodeURIComponent(`Bon de commande ${c.numero}`)}`}>Écrire</a>}</div>}
      <h2 style={{ fontSize: 14, margin: '20px 0 2px' }}>Articles</h2>
      {c.lignes.map(l => (
        <div key={l.id} style={{ display: 'flex', gap: '6px 12px', alignItems: 'center', padding: '11px 0', borderTop: '1px solid #eceff6', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 190px', minWidth: 0 }}><div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{l.nom}</div><div className="ghx-doux ghx-num">{l.conditionnement ? `${nombre(l.conditionnement_nb)} ${unite(l.conditionnement_nb, l.conditionnement)} de ${nombre(l.conditionnement_quantite)}, soit ${qte(l)}` : qte(l)}{l.prix != null ? `, à ${fcfa(l.prix)}` : ''}</div>
            {passee && <div className="ghx-num" style={{ fontSize: 13, color: C.texte }}>{[['Reçu', l.recu], ['Rendu', l.rendu], ['Refusé', l.refuse], ['Encore attendu', l.reste], ['Facturé', l.facture]].filter(x => x[1] > 0).map(([t, n]) => `${t} : ${nombre(n)}`).join(' · ')}</div>}</div>
          <b className="ghx-num">{l.montant != null ? fcfa(l.montant) : 'sans prix'}</b></div>))}
      <div style={{ display: 'flex', padding: '11px 0', borderTop: `1px solid ${C.filet}` }}><b style={{ flex: 1 }}>Total</b><b className="ghx-num">{fcfa(c.total)}</b></div>
      {c.conditions && <p style={{ margin: '8px 0 0', color: C.texte, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{c.conditions}</p>}{c.notes && <p style={{ margin: '8px 0 0', color: C.texte, overflowWrap: 'anywhere' }}>{c.notes}</p>}
      {passee && <><SuiteCommande c={c} lieux={lieux} onMaj={maj} onErreur={charger} /><PiecesCommande c={c} onMaj={setC} /></>}
      <h2 style={{ fontSize: 14, margin: '20px 0 4px' }}>Demandes d'achat d'origine</h2><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{[...new Map(c.lignes.map(l => [l.demande, l.demande_numero]))].map(([k, n]) => <Btn key={k} petit onClick={() => onAchat(k)}>{n}</Btn>)}</div>
      <Suivi etapes={c.etapes} />
      {mode === 'modifier' && <FormCommande initial={c} articles={articles} onClose={() => setMode(null)} onFait={maj} />}
      {mode === 'recevoir' && <FormReception c={c} lieux={lieux} onClose={() => setMode(null)} onFait={maj} />}
      {mode === 'facturer' && <FormFacture c={c} onClose={() => setMode(null)} onFait={maj} />}
    </Fenetre>
  )
}

function Fournisseur({ initial, modifiable, onClose, onFait }) {
  const [f, setF] = useState({ nom: '', contact: '', telephone: '', email: '', adresse: '', conditions: '', categories: [], actif: true, ...initial }), [cat, setCat] = useState([]), [h, setH] = useState(null), [occupe, setOccupe] = useState(false)
  useEffect(() => { W.categories.list().then(r => setCat(r.data)).catch(() => {}); if (initial.id) F.historique(initial.id).then(r => setH(r.data)).catch(() => {}) }, [initial.id])
  const maj = k => e => setF({ ...f, [k]: e.target.value })
  const agir = async (faire, message) => { setOccupe(true); try { const r = await faire(); toast.success(r.data?.message || message); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  const champ = (k, t, p = {}) => <Champ label={t}><input className="ghx-in" disabled={!modifiable} value={f[k]} onChange={maj(k)} {...p} /></Champ>
  const corps = { nom: f.nom.trim(), contact: f.contact, telephone: f.telephone, email: f.email.trim(), adresse: f.adresse, conditions: f.conditions, categories: f.categories }
  return (
    <Fenetre panneau titre={f.id ? initial.nom : 'Nouveau fournisseur'} sous={f.code} onClose={onClose} largeur={520} pied={modifiable && (f.actif ? <><Btn genre="plein" disabled={occupe || !f.nom.trim()} onClick={() => agir(() => (f.id ? F.update(f.id, corps) : F.create(corps)), f.id ? 'Fournisseur modifié.' : 'Fournisseur ajouté.')} style={{ flex: 1 }}>{f.id ? 'Enregistrer' : 'Ajouter le fournisseur'}</Btn>
      {f.id && <Btn genre="danger" disabled={occupe} ico="corbeille" onClick={() => supprimerFournisseur(initial, onFait)}>Supprimer</Btn>}</> : <Btn genre="plein" disabled={occupe} onClick={() => agir(() => F.update(f.id, { actif: true }), 'Fournisseur remis dans la liste.')} style={{ flex: 1 }}>Remettre dans la liste</Btn>)}>
      <div style={{ display: 'grid', gap: 12 }}>
        {champ('nom', 'Raison sociale', { maxLength: 150 })}<div style={DEUX}>{champ('contact', 'Personne à contacter')}{champ('telephone', 'Téléphone', { type: 'tel' })}</div><div style={DEUX}>{champ('email', 'E-mail', { type: 'email' })}{champ('adresse', 'Adresse')}</div>
        {cat.length > 0 && <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={!modifiable}><legend className="ghx-champ" style={{ marginBottom: 6 }}>Ce qu'il fournit</legend><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{cat.map(c => <Btn key={c.id} petit aria-pressed={f.categories.includes(c.id)} onClick={() => setF({ ...f, categories: f.categories.includes(c.id) ? f.categories.filter(x => x !== c.id) : [...f.categories, c.id] })}>{c.nom}</Btn>)}</div></fieldset>}
        <Champ label="Conditions commerciales"><textarea className="ghx-in" rows={2} disabled={!modifiable} value={f.conditions} onChange={maj('conditions')} placeholder="Paiement, remise, livraison" /></Champ>
      </div>
      {h && <><h2 style={{ fontSize: 14, margin: '22px 0 4px' }}>Achats entrés en stock</h2>
        {!h.nb_achats ? <div className="ghx-doux">Aucun pour le moment.</div> : <><div className="ghx-num" style={{ color: C.texte, marginBottom: 6 }}>{h.nb_achats} achat{h.nb_achats > 1 ? 's' : ''}, <b>{fcfa(h.total)}</b>{h.rendus ? `, dont ${fcfa(h.rendus)} rendus` : ''}{h.sans_prix ? `, dont ${h.sans_prix} sans prix, non compté${h.sans_prix > 1 ? 's' : ''}` : ''}</div>
          {h.achats.slice(0, 15).map(x => <div key={x.id} className="ghx-num" style={{ display: 'flex', gap: 10, padding: '8px 0', borderTop: '1px solid #eceff6' }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{x.article}<span className="ghx-doux" style={{ display: 'block' }}>{jour(x.date)}</span></span><span>{qte(x)}{x.prix_unitaire != null && <span className="ghx-doux" style={{ display: 'block', textAlign: 'right' }}>{fcfa(x.prix_unitaire)}</span>}</span></div>)}</>}</>}
    </Fenetre>
  )
}
