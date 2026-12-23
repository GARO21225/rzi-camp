// Préparation des chambres et contrôle au départ (lot 4, 23/12/2026). Le serveur (guesthouse/preparations.py) revérifie tout :
// les articles sortent par une demande validée par une autre personne, le linge est posé pièce par pièce, rien ne sort tout seul.
import React, { useCallback, useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { confirmDialog, toast } from '../../toast'
import { enNombre, unite } from '../../utils/entrepot'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, telechargerCsv } from './ui'

const W = guesthouseAPI.warehouse, P = W.preparations, M = W.modeles
const nombre = n => Number(n || 0).toLocaleString('fr-FR'), qte = (n, u) => `${nombre(n)} ${unite(n, u)}`, virgule = n => String(n ?? '').replace('.', ',')
const jour = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : '')
const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const isoJour = n => { const d = new Date(Date.now() + n * 864e5); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const bord = { padding: '12px 0', borderTop: '1px solid #eceff6' }, boite = { width: 18, height: 18, accentColor: C.marque, flexShrink: 0 }
const DEUX = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }
const sejourTexte = s => `${s.occupant || 'Résident'}, ${s.date_depart ? `du ${jour(s.date_arrivee)} au ${jour(s.date_depart)}` : `arrivée ${jour(s.date_arrivee)}, sans date de départ`}`
const cleLigne = l => (l.article ? `a:${l.article}` : l.designation ? `o:${l.designation}` : '')
const NEUVE = { article: null, designation: '', quantite: '' }

/** Lignes d'un modèle ou d'une préparation : un article du stock, ou un objet suivi sans article (« Drap 2 places »). */
function Lignes({ lignes, onChange, articles, objets, stock = true }) {
  const maj = (i, p) => onChange(lignes.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const choisir = (i, v) => { const [g, ...r] = v.split(':'), x = r.join(':'), a = g === 'a' && articles.find(y => y.id === Number(x)); maj(i, { article: a ? a.id : null, designation: a ? a.nom : x, unite: a ? a.unite : 'pièce', disponible: undefined }) }
  return (
    <div><ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>{lignes.map((l, i) => { const q = enNombre(l.quantite), a = articles.find(x => x.id === l.article), dispo = l.disponible ?? (a ? (a.suivis ? a.suivis.disponibles : a.stock - (a.reserve || 0) - (a.inutilisable || 0)) : objets.find(o => o.designation === l.designation)?.disponible), cle = cleLigne(l); return (
      <li key={i}><div style={{ display: 'flex', gap: 8 }}><select className="ghx-in" style={{ flex: '1 1 0', minWidth: 0 }} aria-label={`Article ${i + 1}`} value={cle} onChange={e => choisir(i, e.target.value)}><option value="">Choisir…</option>
        <optgroup label="Articles">{articles.filter(x => x.id === l.article || !lignes.some(y => y.article === x.id)).map(x => <option key={x.id} value={`a:${x.id}`}>{x.nom}</option>)}</optgroup>
        {objets.length > 0 && <optgroup label="Linge suivi à l'unité">{objets.filter(o => o.designation === l.designation || !lignes.some(y => y.designation === o.designation)).map(o => <option key={o.designation} value={`o:${o.designation}`}>{o.designation}</option>)}</optgroup>}</select>
        <input className="ghx-in ghx-num" style={{ flex: '0 0 76px', width: 76, textAlign: 'right' }} inputMode="decimal" aria-label={`Quantité ${i + 1}`} placeholder="Qté" value={l.quantite} onChange={e => maj(i, { quantite: e.target.value })} />
        <Btn ico="fermer" aria-label={`Retirer la ligne ${i + 1}`} onClick={() => onChange(lignes.filter((_, k) => k !== i))} style={{ width: 40, padding: 0 }} /></div>
        {stock && cle && dispo != null && <div className="ghx-num" style={{ marginTop: 4, fontSize: 13, color: q > dispo ? C.rouge : C.doux }}>{q > dispo ? `Il n'y en a que ${nombre(Math.max(0, dispo))} disponible${dispo >= 2 ? 's' : ''}` : `${nombre(dispo)} disponible${dispo >= 2 ? 's' : ''}`}</div>}</li>) })}</ul>
      <Btn genre="lien" ico="plus" onClick={() => onChange([...lignes, NEUVE])} style={{ marginTop: 6 }}>Ajouter une ligne</Btn></div>
  )
}
const bonnes = l => l.length > 0 && l.every(x => cleLigne(x) && enNombre(x.quantite) > 0)
const envoi = l => l.map(x => ({ article: x.article, designation: x.article ? '' : x.designation, quantite: x.quantite }))

function FormPreparation({ sejour: s, articles, onClose, onFait }) {
  const [d, setD] = useState(null), [modele, setModele] = useState(''), [lignes, setLignes] = useState([]), [info, setInfo] = useState({}), [occupe, setOccupe] = useState(false)
  const proposer = useCallback(m => P.proposer({ sejour: s.sejour, modele: m || undefined }).then(r => { setInfo(r.data); setModele(r.data.modele || ''); setLignes(r.data.lignes.length ? r.data.lignes.map(l => ({ ...l, quantite: virgule(l.quantite) })) : [NEUVE]) }).catch(e => toast.error(messageErreur(e))), [s.sejour])
  useEffect(() => { M.list().then(r => { setD(r.data); return proposer() }).catch(e => { toast.error(messageErreur(e)); onClose() }) }, [proposer])   // eslint-disable-line react-hooks/exhaustive-deps
  const manque = lignes.some(l => l.disponible != null && enNombre(l.quantite) > l.disponible)
  const creer = async () => { setOccupe(true); try { const r = await P.creer({ sejour: s.sejour, modele: modele || null, lignes: envoi(lignes) }); toast.success(r.data.demande ? `Préparation créée. ${r.data.demande_numero} attend une validation.` : 'Préparation créée.'); onFait(r.data.id) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  return (
    <Fenetre titre={`Préparer ${s.chambre}`} sous={sejourTexte(s)} onClose={onClose} largeur={580} pied={<Btn genre="plein" disabled={occupe || !d || !bonnes(lignes)} onClick={creer} style={{ flex: 1 }}>Lancer la préparation</Btn>}>
      {!d ? <div role="status" className="ghx-doux">Chargement…</div> : <div style={{ display: 'grid', gap: 14 }}>
        {d.modeles.some(m => m.actif) ? <Champ label="Modèle"><select className="ghx-in" value={modele} onChange={e => { if (e.target.value) proposer(e.target.value); else { setModele(''); setInfo({}); setLignes([NEUVE]) } }}><option value="">Liste personnalisée</option>{d.modeles.filter(m => m.actif).map(m => <option key={m.id} value={m.id}>{m.nom}</option>)}</select></Champ> : <p style={{ margin: 0, color: C.texte }}>Aucun modèle enregistré. Composez la liste ci-dessous ; créez des modèles pour ne plus la refaire à chaque fois.</p>}
        {info.consignes && <p style={{ margin: 0, padding: '10px 12px', borderRadius: 9, background: C.fond, color: C.texte, whiteSpace: 'pre-line' }}>{info.consignes}</p>}
        {info.linge_a_recuperer > 0 && <p style={{ margin: 0, color: C.ambre }}>Il reste {info.linge_a_recuperer} pièce{info.linge_a_recuperer > 1 ? 's' : ''} de linge du séjour précédent dans cette chambre.</p>}
        <div><h2 style={{ fontSize: 14, marginBottom: 8 }}>À mettre dans la chambre</h2><Lignes lignes={lignes} onChange={setLignes} articles={articles} objets={d.objets} /></div>
        <div className="ghx-doux">{manque ? 'Vous pouvez lancer quand même : la quantité remise pourra être réduite. ' : ''}Les articles font l'objet d'une demande de sortie, validée par une autre personne. Le stock ne bouge qu'à la remise.</div></div>}
    </Fenetre>
  )
}

function Poser({ p, l, onClose, onFait }) {
  const reste = Math.max(0, l.quantite - l.fait), [choix, setChoix] = useState(() => new Set(l.choix.slice(0, reste).map(b => b.id))), [occupe, setOccupe] = useState(false)
  const poser = async () => { setOccupe(true); try { const r = await P.agir(p.id, 'poser', { ligne: l.id, biens: [...choix] }); toast.success(`${l.designation} : posé dans ${p.chambre}.`); onFait(r.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  return <Fenetre titre={l.designation} sous={`Encore ${qte(reste, l.unite)} à mettre dans ${p.chambre}`} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !choix.size} onClick={poser} style={{ flex: 1 }}>Mettre dans la chambre ({choix.size})</Btn>}>
    {!l.choix.length ? <div style={{ color: C.rouge }}>Aucune pièce disponible en magasin.</div> : <><p style={{ margin: '0 0 6px', color: C.texte }}>Cochez les pièces que vous prenez, d'après leur étiquette.</p>{l.choix.map(b => <label key={b.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, borderTop: '1px solid #eceff6', cursor: 'pointer' }}><input type="checkbox" checked={choix.has(b.id)} onChange={() => setChoix(s => { const n = new Set(s); if (!n.delete(b.id)) n.add(b.id); return n })} style={boite} /><b style={{ fontWeight: 600 }}>{b.code}</b><span className="ghx-doux">{b.etat.toLowerCase()}, {b.lieu}</span></label>)}</>}
  </Fenetre>
}

const CHOIX = { linge: [['laver', 'À laver'], ['plus_tard', 'Reste ici'], ['abime', 'Abîmé'], ['manquant', 'Manquant']], durable: [['bon', 'En ordre'], ['panne', 'En panne'], ['abime', 'Abîmé'], ['manquant', 'Manquant']] }
/** Contrôle après le départ : chaque objet est vu, ce qui n'a pas servi revient au stock. */
function Controle({ p, onFait }) {
  const [b, setB] = useState(() => Object.fromEntries(p.objets.map(o => [o.id, { resultat: '', commentaire: '' }]))), [r, setR] = useState({}), [note, setNote] = useState(''), [occupe, setOccupe] = useState(false)
  const table = o => CHOIX[o.genre === 'linge' ? 'linge' : 'durable'], grave = x => ['abime', 'manquant', 'panne'].includes(x.resultat), maj = (id, x) => setB(s => ({ ...s, [id]: { ...s[id], ...x } }))
  const bonRetour = a => { const v = r[a.ligne] || ''; if (!v) return true; const n = enNombre(v); return n !== null && n <= a.possible && (a.fractionnable || Number.isInteger(n)) }
  const reste = p.objets.filter(o => !b[o.id].resultat).length, pret = !reste && p.objets.every(o => !grave(b[o.id]) || b[o.id].commentaire.trim()) && p.articles.every(bonRetour)
  const toutLaver = () => p.objets.filter(o => !b[o.id].resultat).forEach(o => maj(o.id, { resultat: o.genre === 'linge' ? 'laver' : 'bon' }))
  const valider = async () => { setOccupe(true); try { const x = await P.agir(p.id, 'controler', { biens: p.objets.map(o => ({ id: o.id, ...b[o.id] })), retours: p.articles.filter(a => enNombre(r[a.ligne]) > 0).map(a => ({ ligne: a.ligne, quantite: r[a.ligne] })), note }); toast.success(`Chambre ${p.chambre} contrôlée.`); onFait(x.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  return (
    <div style={{ marginTop: 18, display: 'grid', gap: 16 }}>
      {p.objets.length > 0 && <div><div className="ghx-tete" style={{ marginBottom: 6 }}><h2 style={{ fontSize: 14, flex: 1 }}>Linge, équipements et meubles</h2>{reste > 0 && <Btn petit genre="lien" onClick={toutLaver}>Le reste est normal</Btn>}</div>
        {p.objets.map(o => <div key={o.id} style={bord}><div style={{ overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{o.designation}</b> <span className="ghx-doux">{o.code}</span></div>
          <div role="group" aria-label={`État de ${o.code}`} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 7 }}>{table(o).map(([k, t]) => <Btn key={k} petit aria-pressed={b[o.id].resultat === k} onClick={() => maj(o.id, { resultat: k })}>{t}</Btn>)}</div>
          {grave(b[o.id]) && <input className="ghx-in" style={{ marginTop: 8 }} maxLength={250} aria-label={`Ce qui s'est passé : ${o.code}`} placeholder="Ce qui s'est passé" value={b[o.id].commentaire} onChange={e => maj(o.id, { commentaire: e.target.value })} />}</div>)}</div>}
      {p.articles.length > 0 && <div><h2 style={{ fontSize: 14, marginBottom: 2 }}>Articles non utilisés, rendus au stock</h2><div className="ghx-doux">Laissez vide ce qui a été consommé.</div>
        {p.articles.map(a => <label key={a.ligne} style={{ ...bord, display: 'flex', gap: 10, alignItems: 'center' }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{a.nom}</b><span className="ghx-doux ghx-num" style={{ display: 'block' }}>Remis : {qte(a.remis, a.unite)}</span></span><input className="ghx-in ghx-num" style={{ width: 84, textAlign: 'right' }} inputMode="decimal" placeholder="0" aria-label={`Rendu : ${a.nom}`} value={r[a.ligne] || ''} aria-invalid={!bonRetour(a) || undefined} onChange={e => setR({ ...r, [a.ligne]: e.target.value })} /><span className="ghx-doux">{unite(2, a.unite)}</span></label>)}</div>}
      <Champ label="Remarque (facultatif)"><input className="ghx-in" maxLength={250} value={note} onChange={e => setNote(e.target.value)} /></Champ>
      <Btn genre="plein" disabled={occupe || !pret} onClick={valider}>{reste ? `Encore ${reste} objet${reste > 1 ? 's' : ''} à contrôler` : 'Terminer le contrôle'}</Btn>
    </div>
  )
}

function Fiche({ id, onClose, onChange, onDemande }) {
  const [p, setP] = useState(null), [poser, setPoser] = useState(null), [mode, setMode] = useState(null), [t, setT] = useState(''), [occupe, setOccupe] = useState(false)
  useEffect(() => { let vivant = true; P.get(id).then(r => vivant && setP(r.data)).catch(e => { if (vivant) { toast.error(messageErreur(e)); onClose() } }); return () => { vivant = false } }, [id])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return <Fenetre panneau titre="Chambre" onClose={onClose} largeur={520}><div role="status" className="ghx-doux">Chargement…</div></Fenetre>
  const peut = a => p.actions.includes(a), maj = d => { setP(d); setPoser(null); setMode(null); setT(''); onChange() }
  const agir = async (a, d, message) => { setOccupe(true); try { const r = await P.agir(id, a, d); toast.success(message); maj(r.data) } catch (e) { toast.error(messageErreur(e)) } setOccupe(false) }
  const fini = ['terminee', 'annulee'].includes(p.sejour_statut), ouverte = ['en_cours', 'prete'].includes(p.statut)
  const pied = mode === 'annuler' ? <><Btn genre="danger" disabled={occupe || !t.trim()} onClick={() => agir('annuler', { raison: t }, 'Préparation annulée.')} style={{ flex: 1 }}>Annuler la préparation</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
    : mode === 'prete' ? <><Btn genre="plein" disabled={occupe || !t.trim()} onClick={() => agir('prete', { remarque: t }, `${p.chambre} est prête.`)} style={{ flex: 1 }}>Prête quand même</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
      : <>{peut('prete') && <Btn genre="plein" ico="coche" disabled={occupe} onClick={() => (p.complete ? agir('prete', {}, `${p.chambre} est prête.`) : setMode('prete'))} style={{ flex: 1 }}>Chambre prête</Btn>}{peut('annuler') && <Btn genre="danger" onClick={() => setMode('annuler')}>Annuler</Btn>}</>
  return (
    <Fenetre panneau titre={`Chambre ${p.chambre}`} sous={sejourTexte(p)} onClose={onClose} largeur={520} pied={mode || peut('prete') || peut('annuler') ? pied : null}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><Badge ton={fini && ouverte ? 'rouge' : { en_cours: 'ambre', prete: 'vert', cloturee: 'gris', annulee: 'gris' }[p.statut]}>{fini && ouverte ? 'À contrôler' : p.statut_label}</Badge>{p.modele && <span className="ghx-doux">{p.modele}</span>}{p.sejour_statut === 'annulee' && <Badge ton="rouge">Séjour annulé</Badge>}</div>
      {p.remarque && <p style={{ margin: '10px 0 0', color: C.texte, overflowWrap: 'anywhere' }}>{p.remarque}</p>}
      {mode && <div style={{ marginTop: 14 }}><Champ label={mode === 'annuler' ? 'Pourquoi annuler ?' : 'Tout n’est pas en place. Pourquoi est-elle prête quand même ?'}><textarea className="ghx-in" rows={2} autoFocus maxLength={250} value={t} onChange={e => setT(e.target.value)} /></Champ></div>}
      {p.lignes.length > 0 && !fini && <><h2 style={{ fontSize: 14, margin: '20px 0 2px' }}>À mettre dans la chambre</h2>
        {p.lignes.map(l => <div key={l.id} style={{ ...bord, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}><span style={{ color: l.fait >= l.quantite ? C.vert : C.doux, display: 'flex' }} aria-hidden="true"><Ico n={l.fait >= l.quantite ? 'coche' : 'compter'} /></span><div style={{ flex: '1 1 170px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{l.designation}</b><div className="ghx-doux ghx-num">{l.suivi ? 'En place' : 'Remis'} : {nombre(l.fait)} sur {qte(l.quantite, l.unite)}{l.poses.length > 0 && ` (${l.poses.map(b => b.code).join(', ')})`}</div></div>{l.suivi && peut('poser') && l.fait < l.quantite && <Btn petit genre="plein" onClick={() => setPoser(l)}>Choisir</Btn>}</div>)}</>}
      {p.demande && !fini && <div style={{ marginTop: 14, padding: '11px 12px', borderRadius: 9, background: C.fond, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><span style={{ flex: '1 1 180px', color: C.texte }}>Articles : {p.demande_numero}, <b>{p.demande_statut.toLowerCase()}</b></span><Btn petit onClick={() => onDemande(p.demande)}>Ouvrir la demande</Btn></div>}
      {peut('controler') && <Controle p={p} onFait={maj} />}
      {p.controle && <><h2 style={{ fontSize: 14, margin: '20px 0 4px' }}>Contrôle de départ</h2><div className="ghx-doux">{p.controle.par}, {quand(p.controle.le)}</div>{p.controle.resume.length ? <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: C.texte }}>{p.controle.resume.map(x => <li key={x} style={{ overflowWrap: 'anywhere' }}>{x}</li>)}</ul> : <p style={{ margin: '8px 0 0', color: C.texte }}>Rien à signaler.</p>}{p.controle.note && <p style={{ margin: '8px 0 0', color: C.texte }}>{p.controle.note}</p>}</>}
      {poser && <Poser p={p} l={poser} onClose={() => setPoser(null)} onFait={maj} />}
    </Fenetre>
  )
}

function Modeles({ articles, onClose }) {
  const [d, setD] = useState(null), [f, setF] = useState(null), [occupe, setOccupe] = useState(false)
  const charger = useCallback(() => M.list().then(r => setD(r.data)).catch(e => { toast.error(messageErreur(e)); setD({ modeles: [], objets: [] }) }), [])
  useEffect(() => { charger() }, [charger])
  const faire = async (g, message) => { setOccupe(true); try { await g(); toast.success(message); setF(null); await charger() } catch (e) { toast.error(messageErreur(e)) } setOccupe(false) }
  const enregistrer = () => { const c = { nom: f.nom, jours_min: f.jours_min || null, jours_max: f.jours_max || null, consignes: f.consignes, lignes: envoi(f.lignes) }; faire(() => (f.id ? M.modifier(f.id, c) : M.creer(c)), 'Modèle enregistré.') }
  if (f) return (
    <Fenetre titre={f.id ? 'Modifier le modèle' : 'Nouveau modèle'} onClose={() => setF(null)} largeur={580} pied={<><Btn genre="plein" disabled={occupe || !f.nom.trim() || !bonnes(f.lignes)} onClick={enregistrer} style={{ flex: 1 }}>Enregistrer le modèle</Btn>{f.id && <Btn genre="danger" disabled={occupe} onClick={async () => { if (await confirmDialog(`Supprimer le modèle « ${f.nom} » ? Les préparations déjà faites ne changent pas.`)) faire(() => M.supprimer(f.id), 'Modèle supprimé.') }}>Supprimer</Btn>}</>}>
      <div style={{ display: 'grid', gap: 14 }}><Champ label="Nom"><input className="ghx-in" data-focus maxLength={80} placeholder="Séjour court" value={f.nom} onChange={e => setF({ ...f, nom: e.target.value })} /></Champ>
        <div style={DEUX}><Champ label="Dès (jours)"><input className="ghx-in" inputMode="numeric" value={f.jours_min ?? ''} onChange={e => setF({ ...f, jours_min: e.target.value.replace(/\D/g, '') })} /></Champ><Champ label="Jusqu'à (jours)"><input className="ghx-in" inputMode="numeric" value={f.jours_max ?? ''} onChange={e => setF({ ...f, jours_max: e.target.value.replace(/\D/g, '') })} /></Champ></div>
        <div className="ghx-doux">Le modèle est proposé pour les séjours de cette durée. Laissez vide pour toujours choisir le modèle à la main.</div>
        <Lignes lignes={f.lignes} onChange={lignes => setF({ ...f, lignes })} articles={articles} objets={d.objets} stock={false} />
        <Champ label="Consignes (facultatif)"><textarea className="ghx-in" rows={3} value={f.consignes} onChange={e => setF({ ...f, consignes: e.target.value })} /></Champ></div>
    </Fenetre>)
  return (
    <Fenetre titre="Modèles de préparation" sous="La liste des articles pour chaque type de séjour" onClose={onClose} largeur={560} pied={<Btn genre="plein" ico="plus" disabled={!d} onClick={() => setF({ nom: '', jours_min: '', jours_max: '', consignes: '', lignes: [NEUVE] })} style={{ flex: 1 }}>Nouveau modèle</Btn>}>
      {!d ? <div role="status" className="ghx-doux">Chargement…</div> : !d.modeles.length ? <div style={{ color: C.texte }}>Aucun modèle. Créez par exemple « Séjour court » et « Séjour long ».</div> : d.modeles.map(m => <div key={m.id} style={{ ...bord, display: 'flex', gap: 10, alignItems: 'center' }}><div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{m.nom}</b><div className="ghx-doux">{[m.jours_min && `dès ${m.jours_min} j`, m.jours_max && `jusqu'à ${m.jours_max} j`, m.lignes.map(l => `${nombre(l.quantite)} ${l.designation}${l.retire ? ' (retiré du catalogue)' : ''}`).join(', ')].filter(Boolean).join(' · ')}</div></div><Btn petit ico="crayon" onClick={() => setF({ ...m, lignes: m.lignes.map(l => ({ ...l, quantite: virgule(l.quantite) })) })}>Modifier</Btn></div>)}
    </Fenetre>
  )
}

function Consommations({ onClose }) {
  const [f, setF] = useState({ debut: isoJour(-30), fin: isoJour(0) }), [l, setL] = useState(null)
  useEffect(() => { let vivant = true; setL(null); P.consommations(f).then(r => vivant && setL(r.data)).catch(e => { if (vivant) { toast.error(messageErreur(e)); setL([]) } }); return () => { vivant = false } }, [f])
  return (
    <Fenetre panneau titre="Consommations par chambre" sous="Ce qui a été remis, moins ce qui a été rendu" onClose={onClose} largeur={540} pied={<Btn ico="export" disabled={!l?.length} onClick={() => telechargerCsv(`consommations_chambres_${f.debut}_${f.fin}.csv`, [['Destination', 'Article', 'Quantité', 'Unité'], ...l.flatMap(x => x.articles.map(a => [x.destination, a.nom, a.quantite, a.unite]))])} style={{ flex: 1 }}>Exporter</Btn>}>
      <div style={DEUX}><Champ label="Du"><input type="date" className="ghx-in" max={f.fin} value={f.debut} onChange={e => e.target.value && setF({ ...f, debut: e.target.value })} /></Champ><Champ label="Au"><input type="date" className="ghx-in" min={f.debut} value={f.fin} onChange={e => e.target.value && setF({ ...f, fin: e.target.value })} /></Champ></div>
      <div style={{ marginTop: 14 }}>{!l ? <div role="status" className="ghx-doux">Chargement…</div> : !l.length ? <div className="ghx-doux">Aucune consommation sur cette période.</div> : l.map(x => <div key={x.destination} style={bord}><div style={{ display: 'flex', gap: 10 }}><b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{x.destination}</b><b className="ghx-num">{nombre(x.valeur)} FCFA</b></div><div className="ghx-doux ghx-num">{x.articles.map(a => `${qte(a.quantite, a.unite)} ${a.nom}`).join(', ') || 'Tout a été rendu'}{x.sans_cout ? `. ${x.sans_cout} sortie${x.sans_cout > 1 ? 's' : ''} sans coût connu` : ''}</div></div>)}</div>
    </Fenetre>
  )
}

export default function Chambres({ droits, articles, version, preparation, onOuvrir, onDemande, onChange }) {
  const [d, setD] = useState(null), [creer, setCreer] = useState(null), [vue, setVue] = useState(null)
  const charger = useCallback(() => P.list().then(r => setD(r.data)).catch(e => { toast.error(messageErreur(e)); setD({ a_preparer: [], en_cours: [], a_controler: [] }) }), [])
  useEffect(() => { charger() }, [charger, version])
  if (!d) return <div role="status" className="ghx-doux">Chargement…</div>
  const demain = isoJour(1), sections = [['a_controler', 'À contrôler après un départ', 'Aucun contrôle en attente.'], ['a_preparer', 'Arrivées à préparer', `Aucune arrivée à préparer dans les ${d.jours} jours.`], ['en_cours', 'En préparation et prêtes', 'Aucune préparation en cours.']]
  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>{droits.has('gerer') && <Btn onClick={() => setVue('modeles')}>Modèles de préparation</Btn>}<Btn onClick={() => setVue('conso')}>Consommations par chambre</Btn></div>
      {sections.filter(([k]) => k !== 'a_controler' || d[k].length).map(([k, titre, vide]) => (
        <section key={k} className="ghx-carte" style={{ padding: 0, marginBottom: 14 }} aria-label={titre}><h2 style={{ fontSize: 15, padding: '14px 16px' }}>{titre}{d[k].length > 0 && <> <Badge ton={k === 'a_controler' ? 'rouge' : 'marque'}>{d[k].length}</Badge></>}</h2>
          {!d[k].length ? <div className="ghx-doux" style={{ padding: '0 16px 16px' }}>{vide}</div> : <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{d[k].map(s => (
            <li key={s.sejour} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', alignItems: 'center', padding: '13px 16px', borderTop: '1px solid #eceff6' }}>
              <span style={{ flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ display: 'block', fontWeight: 600 }}>{s.chambre}{s.chambre_nom ? `, ${s.chambre_nom}` : ''}</b><span className="ghx-doux">{sejourTexte(s)}</span></span>
              {k === 'a_preparer' && s.date_arrivee <= demain && <Badge ton="rouge">{s.date_arrivee < isoJour(0) ? 'En retard' : s.date_arrivee === isoJour(0) ? "Aujourd'hui" : 'Demain'}</Badge>}
              {k === 'en_cours' && <Badge ton={s.statut === 'prete' ? 'vert' : 'ambre'}>{s.statut === 'prete' ? 'Prête' : s.demande_statut || s.statut_label}</Badge>}{s.sejour_statut === 'annulee' && <Badge ton="rouge">Séjour annulé</Badge>}
              {k === 'a_preparer' ? d.agit && <Btn petit genre="plein" onClick={() => setCreer(s)}>Préparer</Btn> : <Btn petit genre={k === 'a_controler' ? 'plein' : undefined} onClick={() => onOuvrir(s.preparation)}>{k === 'a_controler' && d.agit ? 'Contrôler' : 'Ouvrir'}</Btn>}</li>))}</ul>}</section>))}
      {creer && <FormPreparation sejour={creer} articles={articles} onClose={() => setCreer(null)} onFait={id => { setCreer(null); charger(); onChange(); onOuvrir(id) }} />}
      {preparation && <Fiche key={preparation} id={preparation} onClose={() => onOuvrir()} onDemande={onDemande} onChange={() => { charger(); onChange() }} />}
      {vue === 'modeles' && <Modeles articles={articles} onClose={() => setVue(null)} />}{vue === 'conso' && <Consommations onClose={() => setVue(null)} />}
    </>
  )
}
