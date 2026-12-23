// Linge, équipements et mobilier suivis à l'unité (lot 3a, 23/12/2026) : où est cet objet, dans quel état, qui l'a affecté.
// Les boutons viennent du serveur (`actions`, guesthouse/biens.py), qui revérifie tout. Une action porte sur un ou plusieurs objets.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { guesthouseAPI, incidents as incidentsAPI } from '../../api'
import { toast } from '../../toast'
import { ACTIONS, communes, compter, filtrer, GENRES, PASSE, TON_STATUT } from '../../utils/biens'
import { enNombre, nouvelleCle } from '../../utils/entrepot'
import { imprimerHtml } from '../../utils/impression'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, telechargerCsv, useEtroit, useTranche } from './ui'

const W = guesthouseAPI.warehouse, B = W.biens, R = W.reformes
const fcfa = n => `${Math.round(n || 0).toLocaleString('fr-FR')} FCFA`, objets = n => `${n} objet${n > 1 ? 's' : ''}`
const jour = d => (d ? new Date(`${d}`.length > 10 ? d : `${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const aujourdhui = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const html = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const DEUX = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }
const ETATS = [['neuf', 'Neuf'], ['bon', 'Bon'], ['use', 'Usé'], ['abime', 'Abîmé']]
const CATEGORIES = [['Climatisation', 'Climatisation'], ['Electricite', 'Électricité'], ['Plomberie', 'Plomberie'], ['Serrurerie', 'Serrurerie'], ['Informatique', 'Informatique'], ['Autre', 'Autre']]
const caseAcocher = { width: 18, height: 18, accentColor: C.marque, flexShrink: 0 }
const DANGER = ['manquer', 'endommager', 'indisponible', 'reformer']

const Statut = ({ b }) => <>{b.manquant_depuis ? <Badge ton="rouge">Manquant</Badge> : <Badge ton={TON_STATUT[b.statut]}>{b.statut_label}</Badge>}{b.reforme && <Badge ton="ambre">Réforme demandée</Badge>}</>

export async function imprimerEtiquettes(biens) {
  const l = (await B.etiquettes(biens.map(b => b.id))).data
  imprimerHtml(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Étiquettes</title><style>body{font:11px Arial,sans-serif;margin:10mm;color:#000}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:4mm}.e{border:1px solid #999;border-radius:2mm;padding:2mm;text-align:center;break-inside:avoid}.e img{width:26mm;height:26mm}.e b{display:block;font-size:13px}.e span{display:block;overflow-wrap:anywhere}</style></head><body><div class="g">${l.map(e => `<div class="e"><img src="data:image/png;base64,${e.qr}" alt=""><b>${html(e.code)}</b><span>${html(e.designation)}</span></div>`).join('')}</div></body></html>`)
}

function ChoixLieu({ lieux, genre, valeur, onChange, label, facultatif }) {
  const groupes = lieux.filter(g => genre === 'tout' || (genre === 'magasin') === (g.groupe === 'Warehouse'))
  return <Champ label={label}><select className="ghx-in" value={valeur} onChange={e => onChange(e.target.value)}><option value="">{facultatif || 'Choisir…'}</option>{groupes.map(g => <optgroup key={g.groupe} label={g.groupe}>{g.lieux.map(l => <option key={l.valeur} value={l.valeur}>{l.nom}</option>)}</optgroup>)}</select></Champ>
}

/** Fenêtre d'une action, sur un ou plusieurs objets. */
function FormAction({ action, biens, lieux, onClose, onFait }) {
  const [, titre, ou, fait] = ACTIONS[action], b0 = biens[0], magasin = lieux[0]?.lieux[0]?.valeur || ''
  const panne = action === 'reparation' && biens.length === 1 && /^(piece|appartement):/.test(b0.lieu)
  const [f, setF] = useState({ lieu: ou === 'magasin' ? magasin : '', etat: '', commentaire: '', suite: 'reparation', categorie: 'Autre', priorite: 'moyenne', prevenir: true }), [occupe, setOccupe] = useState(false)
  const expliquer = ['endommager', 'reparation', 'indisponible', 'manquer', 'reformer'].includes(action)
  const pret = (ou !== 'espace' || f.lieu) && (!expliquer || f.commentaire.trim())
  const faire = async () => {
    setOccupe(true)
    try {
      const ids = biens.map(b => b.id)
      if (action === 'reformer') { await R.demander({ biens: ids, motif: f.commentaire }); toast.success(fait); return onFait() }
      let incident
      if (panne && f.prevenir) {
        const d = (await B.get(b0.id)).data
        incident = (await incidentsAPI.create({ titre: `${b0.designation} (${b0.code}) : ${f.commentaire}`.slice(0, 200), description: f.commentaire, categorie: f.categorie, priorite: f.priorite, residence: d.espace_code, bloc: d.batiment_code })).data.id
      }
      await B.agir({ action: action === 'reparation' ? f.suite : action, biens: ids, lieu: f.lieu || undefined, etat: f.etat || undefined, commentaire: f.commentaire, incident })
      toast.success(biens.length > 1 ? `${objets(biens.length)} : ${fait.toLowerCase()}` : fait); onFait()
    } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={titre} sous={biens.length > 1 ? `${objets(biens.length)} : ${biens.slice(0, 4).map(b => b.code).join(', ')}${biens.length > 4 ? '…' : ''}` : `${b0.code}, ${b0.designation}`} onClose={onClose}
      pied={<Btn genre={DANGER.includes(action) ? 'danger' : 'plein'} disabled={occupe || !pret} onClick={faire} style={{ flex: 1 }}>{action === 'reformer' ? 'Envoyer la demande' : 'Confirmer'}</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}>
        {ou && <ChoixLieu lieux={lieux} genre={ou} valeur={f.lieu} onChange={lieu => setF({ ...f, lieu })} label={{ espace: 'Où ?', magasin: 'Rangé dans', tout: 'Retrouvé où ?' }[ou]} facultatif={ou === 'tout' ? 'Là où il devait être' : undefined} />}
        {action === 'reparation' && <Champ label="Situation"><select className="ghx-in" value={f.suite} onChange={e => setF({ ...f, suite: e.target.value })}><option value="reparation">En réparation</option><option value="maintenance">En maintenance</option><option value="indisponible">Inutilisable pour le moment</option></select></Champ>}
        {['revenir', 'ranger', 'retrouver', 'affecter'].includes(action) && <Champ label="État constaté"><select className="ghx-in" value={f.etat} onChange={e => setF({ ...f, etat: e.target.value })}><option value="">Inchangé{biens.length === 1 ? ` (${b0.etat_label.toLowerCase()})` : ''}</option>{ETATS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ>}
        <Champ label={action === 'reparation' ? 'Quelle panne ?' : expliquer ? 'Que s’est-il passé ?' : 'Commentaire (facultatif)'}><textarea className="ghx-in" rows={2} maxLength={250} value={f.commentaire} onChange={e => setF({ ...f, commentaire: e.target.value })} /></Champ>
        {panne && <><label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, cursor: 'pointer' }}><input type="checkbox" checked={f.prevenir} onChange={e => setF({ ...f, prevenir: e.target.checked })} style={caseAcocher} />Prévenir la maintenance ({b0.lieu_nom})</label>
          {f.prevenir && <div style={DEUX}><Champ label="Type de panne"><select className="ghx-in" value={f.categorie} onChange={e => setF({ ...f, categorie: e.target.value })}>{CATEGORIES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ>
            <Champ label="Priorité"><select className="ghx-in" value={f.priorite} onChange={e => setF({ ...f, priorite: e.target.value })}>{[['basse', 'Basse'], ['moyenne', 'Moyenne'], ['haute', 'Haute'], ['critique', 'Critique']].map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ></div>}</>}
        {action === 'reformer' && <p style={{ margin: 0, color: C.texte }}>Une autre personne valide la réforme. Les fiches et leur historique sont gardés.</p>}
      </div>
    </Fenetre>
  )
}

const VIDE = { source: 'place', article: '', quantite: '1', designation: '', lieu: '', etat: 'bon', marque: '', modele: '', numero_serie: '', date_acquisition: '', cout_acquisition: '', garantie_fin: '', fournisseur: '', notes: '' }
function FormBien({ initial, genre: g0, articles, lieux, onClose, onFait }) {
  const [f, setF] = useState(() => (initial ? { ...VIDE, ...initial, cout_acquisition: initial.cout ?? '', fournisseur: initial.fournisseur || '', date_acquisition: initial.date_acquisition || '', garantie_fin: initial.garantie_fin || '' } : { ...VIDE, genre: g0 })), [fo, setFo] = useState([]), [occupe, setOccupe] = useState(false), [cle] = useState(nouvelleCle)
  useEffect(() => { W.fournisseurs.list().then(r => setFo(r.data)).catch(() => {}) }, [])
  const maj = k => e => setF({ ...f, [k]: e.target.value }), stock = !initial && f.source === 'stock'
  const a = articles.find(x => x.id === Number(f.article)), n = enNombre(f.quantite), durable = f.genre !== 'linge'
  const bonNombre = Number.isInteger(n) && n > 0 && n <= 200 && (!stock || (a && n <= a.stock))
  const pret = initial ? f.designation.trim() : bonNombre && (stock ? !!a : f.designation.trim() && f.lieu)
  const enregistrer = async () => {
    setOccupe(true)
    const commun = { marque: f.marque, modele: f.modele, date_acquisition: f.date_acquisition || null, garantie_fin: f.garantie_fin || null, fournisseur: f.fournisseur || null, etat: f.etat, notes: f.notes }
    try {
      if (initial) { await B.modifier(initial.id, { ...commun, designation: f.designation, numero_serie: f.numero_serie, cout_acquisition: String(f.cout_acquisition).replace('.', ',') }); toast.success('Fiche modifiée.'); return onFait([]) }
      const r = stock ? await B.identifier({ ...commun, genre: f.genre, article: a.id, quantite: n, emplacement: f.lieu ? f.lieu.split(':')[1] : null, cle }) : await B.creer({ ...commun, genre: f.genre, designation: f.designation, numero_serie: f.numero_serie, cout_acquisition: f.cout_acquisition, quantite: n, lieu: f.lieu, cle })
      const l = r.data.biens; toast.success(l.length > 1 ? `${l.length} fiches créées, de ${l[0].code} à ${l[l.length - 1].code}.` : `Fiche ${l[0].code} créée.`); onFait(l)
    } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={initial ? `Modifier ${initial.code}` : 'Suivre des objets'} sous={initial ? 'Le lieu et le statut changent par les boutons de la fiche.' : 'Chaque objet reçoit son propre code.'} onClose={onClose} largeur={600} pied={<Btn genre="plein" disabled={occupe || !pret} onClick={enregistrer} style={{ flex: 1 }}>{initial ? 'Enregistrer' : n > 1 ? `Créer ${n} fiches` : 'Créer la fiche'}</Btn>}>
      <div style={{ display: 'grid', gap: 14 }}>
        {!initial && <>
          <div style={DEUX}><Champ label="Type"><select className="ghx-in" value={f.genre} onChange={maj('genre')}>{GENRES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ>
            <Champ label="D'où vient-il ?"><select className="ghx-in" value={f.source} onChange={e => setF({ ...f, source: e.target.value, lieu: '' })}><option value="place">Déjà en place, hors du stock</option><option value="stock">Du stock du warehouse</option></select></Champ></div>
          {stock ? <><Champ label="Article"><select className="ghx-in" value={f.article} onChange={maj('article')}><option value="">Choisir…</option>{articles.filter(x => !x.fractionnable && x.stock > 0).map(x => <option key={x.id} value={x.id}>{x.nom} ({x.stock.toLocaleString('fr-FR')} en stock)</option>)}</select></Champ>
            {a && a.emplacements.length > 1 && <Champ label="Pris dans"><select className="ghx-in" value={f.lieu} onChange={maj('lieu')}><option value="">Choisir…</option>{a.emplacements.map(x => <option key={x.id} value={`emplacement:${x.id}`}>{x.nom} ({x.quantite})</option>)}</select></Champ>}
            <p style={{ margin: 0, color: C.texte }}>Ces pièces quittent le stock compté et sont suivies une par une, sans double compte. {a && (a.cmp != null ? `Coût repris pour chacune : ${fcfa(a.cmp)}.` : 'Aucun prix connu pour cet article : le coût reste vide.')}</p></>
            : <ChoixLieu lieux={lieux} genre="tout" valeur={f.lieu} onChange={lieu => setF({ ...f, lieu })} label="Où se trouve-t-il ?" />}</>}
        <div style={DEUX}>{!stock && <Champ label={f.genre === 'linge' ? 'Type de linge' : 'Désignation'}><input className="ghx-in" maxLength={150} placeholder={{ linge: 'Drap 2 places', equipement: 'Téléviseur', mobilier: 'Lit 2 places' }[f.genre]} value={f.designation} onChange={maj('designation')} /></Champ>}
          {!initial && <Champ label="Combien ?"><input className="ghx-in" inputMode="numeric" value={f.quantite} aria-invalid={(f.quantite !== '' && !bonNombre && (!stock || !!a)) || undefined} onChange={maj('quantite')} /></Champ>}
          <Champ label="État"><select className="ghx-in" value={f.etat} onChange={maj('etat')}>{ETATS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ></div>
        {durable && <div style={DEUX}><Champ label="Marque"><input className="ghx-in" maxLength={80} value={f.marque} onChange={maj('marque')} /></Champ><Champ label="Modèle"><input className="ghx-in" maxLength={80} value={f.modele} onChange={maj('modele')} /></Champ>{(initial || (!stock && n === 1)) && <Champ label="Numéro de série"><input className="ghx-in" maxLength={80} value={f.numero_serie} onChange={maj('numero_serie')} /></Champ>}</div>}
        <div style={DEUX}><Champ label="Acquis le"><input type="date" className="ghx-in" max={aujourdhui()} value={f.date_acquisition} onChange={maj('date_acquisition')} /></Champ>
          {!stock && <Champ label={`Coût${n > 1 && !initial ? ' de chacun' : ''} (FCFA)`}><input className="ghx-in" inputMode="decimal" value={f.cout_acquisition} onChange={maj('cout_acquisition')} /></Champ>}
          {durable && <Champ label="Garantie jusqu'au"><input type="date" className="ghx-in" value={f.garantie_fin} onChange={maj('garantie_fin')} /></Champ>}
          <Champ label="Fournisseur"><select className="ghx-in" value={f.fournisseur} onChange={maj('fournisseur')}><option value="">Non connu</option>{fo.filter(x => x.actif || x.id === f.fournisseur).map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select></Champ></div>
        <Champ label="Remarque (facultatif)"><input className="ghx-in" maxLength={250} value={f.notes} onChange={maj('notes')} /></Champ>
      </div>
    </Fenetre>
  )
}

function BoutonsActions({ actions, onAction, petit }) {
  return actions.map((a, i) => <Btn key={a} petit={petit} genre={DANGER.includes(a) ? 'danger' : i === 0 && a !== 'deplacer' ? 'plein' : undefined} onClick={() => onAction(a)}>{ACTIONS[a][0]}</Btn>)
}

function Fiche({ id, version, onClose, onAction, onModifier }) {
  const [b, setB] = useState(null)
  useEffect(() => { let vivant = true; B.get(id).then(r => vivant && setB(r.data)).catch(e => { if (vivant) { toast.error(messageErreur(e)); onClose() } }); return () => { vivant = false } }, [id, version])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return <Fenetre panneau titre="Objet" onClose={onClose} largeur={500}><div role="status" className="ghx-doux">Chargement…</div></Fenetre>
  const faits = [['Où', b.lieu_nom || (b.statut === 'blanchisserie' ? 'À la blanchisserie' : 'Nulle part')], ['État', b.etat_label], ['Marque et modèle', [b.marque, b.modele].filter(Boolean).join(' ')], ['Numéro de série', b.numero_serie], ['Article', b.article_nom && `${b.article_nom} (${b.article_code})`], ['Acquis le', jour(b.date_acquisition)], ['Coût', b.cout != null ? fcfa(b.cout) : 'non renseigné'],
    ['Fournisseur', b.fournisseur_nom], ['Garantie', b.garantie_fin && `${b.garantie_fin < aujourdhui() ? 'terminée depuis le' : 'jusqu’au'} ${jour(b.garantie_fin)}`], ['Passages en blanchisserie', b.genre === 'linge' ? String(b.nb_cycles) : ''], ['Remarque', b.notes]].filter(x => x[1])
  return (
    <Fenetre panneau titre={b.designation} sous={`${b.code}, ${b.genre_label.toLowerCase()}`} onClose={onClose} largeur={500} pied={b.actions.length > 0 && <BoutonsActions actions={b.actions} petit onAction={a => onAction(a, [b])} />}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><Statut b={b} />{b.manquant_depuis && <span className="ghx-doux">depuis le {jour(b.manquant_depuis)}</span>}<span style={{ flex: 1 }} />
        <Btn petit ico="imprimer" onClick={() => imprimerEtiquettes([b]).catch(e => toast.error(messageErreur(e)))}>Étiquette</Btn>{b.modifiable && <Btn petit ico="crayon" onClick={() => onModifier(b)}>Modifier</Btn>}</div>
      {b.derniere_reforme && <p style={{ margin: '12px 0 0', padding: '10px 12px', borderRadius: 9, background: C.fond, color: C.texte }}>Réforme {b.derniere_reforme.numero}, {b.derniere_reforme.statut.toLowerCase()} : {b.derniere_reforme.motif} <span className="ghx-doux">({b.derniere_reforme.par}{b.derniere_reforme.decideur ? `, décision de ${b.derniere_reforme.decideur}` : ''})</span></p>}
      <dl style={{ margin: '14px 0 0' }}>{faits.map(([k, v]) => <div key={k} style={{ display: 'flex', gap: 12, padding: '8px 0', borderTop: '1px solid #eceff6' }}><dt className="ghx-doux" style={{ flex: '0 0 130px' }}>{k}</dt><dd style={{ margin: 0, flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{v}</dd></div>)}</dl>
      <h2 style={{ fontSize: 14, margin: '20px 0 8px' }}>Historique</h2>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>{b.journal.map(j => (
        <li key={j.id} style={{ padding: '9px 0', borderTop: '1px solid #eceff6' }}><div style={{ fontWeight: 600 }}>{PASSE[j.action] || j.action}</div>
          {j.lieu !== j.de_lieu && (j.lieu || j.de_lieu) && <div style={{ fontSize: 13, color: C.texte, overflowWrap: 'anywhere' }}>{[j.de_lieu && `de ${j.de_lieu}`, j.lieu && `vers ${j.lieu}`].filter(Boolean).join(' ')}</div>}
          {j.commentaire && <div style={{ fontSize: 13, color: C.texte, overflowWrap: 'anywhere' }}>{j.commentaire}</div>}
          {j.incident && <div style={{ fontSize: 13, color: j.incident.clos ? C.vert : C.ambre, overflowWrap: 'anywhere' }}>Maintenance : {j.incident.statut.toLowerCase()}{j.incident.responsable ? `, ${j.incident.responsable}` : ''}{j.incident.resolution ? `. ${j.incident.resolution}` : ''}</div>}
          <div className="ghx-doux" style={{ fontSize: 12.5 }}>{j.par}, {quand(j.le)}</div></li>))}</ol>
    </Fenetre>
  )
}

function Reformes({ choisie, onClose, onChange }) {
  const [l, setL] = useState(null), [rejet, setRejet] = useState(null), [raison, setRaison] = useState(''), [occupe, setOccupe] = useState(false)
  const charger = useCallback(() => R.list().then(r => setL(r.data)).catch(e => { toast.error(messageErreur(e)); setL([]) }), [])
  useEffect(() => { charger() }, [charger])
  const agir = async (r, action, d, message) => { setOccupe(true); try { await R.decider(r.id, action, d); toast.success(message); setRejet(null); setRaison(''); onChange() } catch (e) { toast.error(messageErreur(e)) } await charger(); setOccupe(false) }
  const tri = l && [...l].sort((a, b) => (b.id === choisie) - (a.id === choisie) || (b.statut === 'en_attente') - (a.statut === 'en_attente') || b.id - a.id)
  return (
    <Fenetre panneau titre="Réformes" sous="Sorties définitives, validées par une autre personne" onClose={onClose} largeur={520}>
      {!tri ? <div role="status" className="ghx-doux">Chargement…</div> : !tri.length ? <div className="ghx-doux">Aucune demande de réforme.</div> : tri.map(r => (
        <div key={r.id} style={{ padding: '14px 0', borderTop: '1px solid #eceff6' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><b style={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' }}>{r.motif}</b><Badge ton={{ en_attente: 'ambre', validee: 'gris', rejetee: 'rouge', annulee: 'gris' }[r.statut]}>{r.statut_label}</Badge></div>
          <div className="ghx-doux">{r.numero}, {r.demandeur}, {quand(r.date)}{r.decideur ? `. Décision : ${r.decideur}` : ''}</div>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: C.texte }}>{r.biens.slice(0, 12).map(b => <li key={b.id} style={{ overflowWrap: 'anywhere' }}>{b.code} {b.designation}, {b.manquant ? 'manquant' : b.etat.toLowerCase()}{b.cout != null ? `, ${fcfa(b.cout)}` : ''}</li>)}{r.biens.length > 12 && <li>et {r.biens.length - 12} de plus</li>}</ul>
          {r.raison && <div style={{ marginTop: 6, color: C.texte }}>{r.raison}</div>}
          {rejet === r.id ? <div style={{ display: 'grid', gap: 8, marginTop: 10 }}><Champ label="Pourquoi rejeter ?"><input className="ghx-in" autoFocus maxLength={250} value={raison} onChange={e => setRaison(e.target.value)} /></Champ><div style={{ display: 'flex', gap: 8 }}><Btn petit genre="danger" disabled={occupe || !raison.trim()} onClick={() => agir(r, 'rejeter', { raison }, 'Réforme rejetée.')}>Rejeter la réforme</Btn><Btn petit onClick={() => setRejet(null)}>Retour</Btn></div></div>
            : r.actions.length > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>{r.actions.includes('valider') && <Btn petit genre="plein" disabled={occupe} onClick={() => agir(r, 'valider', {}, 'Réforme validée.')}>Valider la réforme</Btn>}{r.actions.includes('rejeter') && <Btn petit onClick={() => setRejet(r.id)}>Rejeter</Btn>}{r.actions.includes('annuler') && <Btn petit onClick={() => agir(r, 'annuler', {}, 'Demande annulée.')}>Annuler ma demande</Btn>}</div>}
          {r.statut === 'en_attente' && r.a_moi && <div className="ghx-doux" style={{ marginTop: 6 }}>Une autre personne doit la valider.</div>}
        </div>))}
    </Fenetre>
  )
}

export default function Biens({ droits, articles, reforme, objet, onOuvrir, onChange }) {
  const mobile = useEtroit(768), [data, setData] = useState(null), [genre, setGenre] = useState('linge'), [f, setF] = useState({ q: '', statut: '', appartement: '' }), [horsParc, setHorsParc] = useState(false), [version, setVersion] = useState(0)
  const [choix, setChoix] = useState(() => new Set()), [action, setAction] = useState(null), [form, setForm] = useState(null), [lieux, setLieux] = useState([]), [voirReformes, setVoirReformes] = useState(!!reforme)
  const charger = useCallback(() => { B.list(horsParc ? { hors_parc: 1 } : {}).then(r => setData(r.data)).catch(e => { toast.error(messageErreur(e)); setData({ biens: [], valeurs: {}, reformes: 0 }) }); setVersion(v => v + 1) }, [horsParc])
  useEffect(() => { charger() }, [charger])
  useEffect(() => { B.lieux().then(r => setLieux(r.data)).catch(() => {}) }, [])
  useEffect(() => { if (reforme) setVoirReformes(true) }, [reforme])
  const tous = useMemo(() => data?.biens || [], [data]), duGenre = useMemo(() => tous.filter(b => b.genre === genre), [tous, genre])
  const liste = useMemo(() => filtrer(duGenre, f), [duGenre, f]), [vus, suite] = useTranche(liste, JSON.stringify([genre, f, horsParc]))
  const choisis = tous.filter(b => choix.has(b.id)), possibles = communes(choisis), appartements = lieux.filter(g => g.groupe.startsWith('Appartement ')).map(g => [g.lieux[0].valeur.split(':')[1], g.groupe])
  const gere = droits.has('gerer'), agit = gere || droits.has('delivrer'), v = data?.valeurs[genre]
  const vider = () => setChoix(new Set()), changerGenre = k => { setGenre(k); setF({ ...f, statut: '' }); vider() }
  const basculer = id => setChoix(s => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const fait = () => { setAction(null); vider(); charger(); onChange() }
  const exporter = () => telechargerCsv(`objets_suivis_${genre}_${aujourdhui()}.csv`, [['Code', 'Désignation', 'Marque', 'Modèle', 'Numéro de série', 'Statut', 'Manquant depuis', 'État', 'Lieu', 'Coût', 'Garantie', 'Passages en blanchisserie', 'Dernier changement'], ...liste.map(b => [b.code, b.designation, b.marque, b.modele, b.numero_serie, b.statut_label, b.manquant_depuis || '', b.etat_label, b.lieu_nom, b.cout ?? '', b.garantie_fin || '', b.nb_cycles, b.depuis ? new Date(b.depuis).toLocaleString('fr-FR') : ''])])
  return (
    <section className="ghx-carte" style={{ padding: 0 }} aria-label="Objets suivis">
      <div className="wh-filtres">
        <div role="group" aria-label="Type d'objet" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: '1 1 260px' }}>{GENRES.map(([k, t]) => <Btn key={k} petit aria-pressed={genre === k} onClick={() => changerGenre(k)}>{t} ({tous.filter(b => b.genre === k).length})</Btn>)}</div>
        <Btn petit onClick={() => setVoirReformes(true)}>Réformes{data?.reformes > 0 && <Badge ton="ambre">{data.reformes}</Badge>}</Btn><Btn petit ico="export" disabled={!liste.length} onClick={exporter}>Exporter</Btn>{gere && <Btn petit genre="plein" ico="plus" onClick={() => setForm({})}>Suivre des objets</Btn>}</div>
      <div className="wh-filtres">
        <input type="search" className="ghx-in" style={{ flex: '1 1 220px', width: 'auto' }} aria-label="Chercher un objet" placeholder="Chercher un code, un objet, un lieu" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} />
        <select className="ghx-in" style={{ flex: '1 1 170px', width: 'auto' }} aria-label="Statut" value={f.statut} onChange={e => setF({ ...f, statut: e.target.value })}><option value="">Tous les statuts</option>{compter(duGenre).map(([k, t, n]) => <option key={k} value={k}>{t} ({n})</option>)}</select>
        {appartements.length > 0 && <select className="ghx-in" style={{ flex: '1 1 170px', width: 'auto' }} aria-label="Appartement" value={f.appartement} onChange={e => setF({ ...f, appartement: e.target.value })}><option value="">Tous les lieux</option>{appartements.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}
        <Btn petit genre="lien" onClick={() => { setHorsParc(x => !x); vider(); setData(null) }}>{horsParc ? 'Revenir au parc' : 'Voir les réformés'}</Btn></div>
      {!data ? <div role="status" className="ghx-doux" style={{ padding: 20 }}>Chargement…</div> : !liste.length ? <div style={{ padding: '36px 20px', textAlign: 'center', color: C.texte }}>{horsParc ? 'Aucun objet réformé.' : duGenre.length ? 'Aucun objet ne correspond.' : <>Aucun objet suivi ici pour le moment.{gere && <div style={{ marginTop: 12 }}><Btn genre="plein" ico="plus" onClick={() => setForm({})}>Suivre des objets</Btn></div>}</>}</div> : <>
        {agit && !horsParc && <label style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '6px 16px', minHeight: 44, cursor: 'pointer', color: C.texte }}><input type="checkbox" checked={liste.every(b => choix.has(b.id))} onChange={e => setChoix(e.target.checked ? new Set(liste.slice(0, 200).map(b => b.id)) : new Set())} style={caseAcocher} />Tout choisir ({Math.min(200, liste.length)})</label>}
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map(b => (
          <li key={b.id} style={{ display: 'flex', alignItems: 'center', borderTop: '1px solid #eceff6', background: choix.has(b.id) ? C.marqueClair : undefined }}>
            {agit && !horsParc && <label style={{ padding: '12px 0 12px 16px', display: 'flex', alignItems: 'center', minHeight: 44, cursor: 'pointer' }}><input type="checkbox" aria-label={`Choisir ${b.code}`} checked={choix.has(b.id)} onChange={() => basculer(b.id)} style={caseAcocher} /></label>}
            <button type="button" className="ghx-ligne-l" onClick={() => onOuvrir(b.id)} style={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center', padding: '12px 16px', border: 0, background: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
              <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ display: 'block', fontWeight: 600 }}>{b.designation}</span><span className="ghx-doux" style={{ display: 'block' }}>{[b.code, [b.marque, b.modele].filter(Boolean).join(' '), b.lieu_nom].filter(Boolean).join(', ')}</span></span>
              <span className="ghx-doux">{b.etat_label}</span><Statut b={b} /><Ico n="chevron" /></button></li>))}</ul>{suite}
        <div className="ghx-doux ghx-num" style={{ padding: '10px 16px', borderTop: `1px solid ${C.filet}` }}>{objets(liste.length)}{!horsParc && v ? `. Coût d'achat du parc : ${fcfa(v.valeur)}${v.sans_cout ? `, ${objets(v.sans_cout)} sans coût connu` : ''}` : ''}</div></>}
      {choisis.length > 0 && <div role="region" aria-label="Actions sur les objets choisis" style={{ position: 'sticky', bottom: mobile ? 'calc(88px + var(--zone-bas, 0px))' : 12, zIndex: 5, margin: 8, padding: 12, borderRadius: 12, background: '#fff', border: `1px solid ${C.filet}`, boxShadow: '0 8px 28px rgba(15,23,42,.18)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <b style={{ flex: '1 1 110px' }}>{objets(choisis.length)}</b>{possibles.length ? <BoutonsActions actions={possibles} petit onAction={a => setAction([a, choisis])} /> : <span className="ghx-doux">Aucune action commune : choisissez des objets au même statut.</span>}
        <Btn petit ico="imprimer" onClick={() => imprimerEtiquettes(choisis).catch(e => toast.error(messageErreur(e)))}>Étiquettes</Btn><Btn petit genre="lien" onClick={vider}>Tout décocher</Btn></div>}
      {objet && <Fiche key={objet} id={objet} version={version} onClose={() => onOuvrir()} onAction={(a, l) => setAction([a, l])} onModifier={b => setForm(b)} />}
      {voirReformes && <Reformes choisie={reforme} onClose={() => { setVoirReformes(false); if (reforme) onOuvrir() }} onChange={() => { charger(); onChange() }} />}
      {action && <FormAction action={action[0]} biens={action[1]} lieux={lieux} onClose={() => setAction(null)} onFait={fait} />}
      {form && <FormBien initial={form.id ? form : null} genre={genre} articles={articles} lieux={lieux} onClose={() => setForm(null)} onFait={l => { setForm(null); if (l.length) { setGenre(l[0].genre); setF({ q: '', statut: '', appartement: '' }); setChoix(new Set(l.map(b => b.id))) } charger(); onChange() }} />}
    </section>
  )
}
