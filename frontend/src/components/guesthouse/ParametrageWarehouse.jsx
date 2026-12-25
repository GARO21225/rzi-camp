// Paramétrage → « 🏬 Guest House · Warehouse » (23/12/2026, Edgar : « lui-même par défaut, il aura son assistant qui
// peut demander »). Qui fait quoi : guesthouse/droits_warehouse.py ; le serveur revérifie chaque changement.
import React, { useEffect, useState } from 'react'
import { useStore } from '../../store'
import { guesthouseAPI } from '../../api'
import { toast, confirmDialog } from '../../toast'
import { simple } from '../../utils/choixSaisie'
import { Badge, Btn, C, Champ, messageErreur, STYLE_GH } from './ui'

const F = guesthouseAPI.warehouse.fonctions

const E = guesthouseAPI.warehouse.emplacements
const PROPOSES = ['Réserve', 'Local technique', 'Stock alimentaire', 'Stock du linge']

function Emplacements({ onChange }) {
  const [l, setL] = useState(null), [nom, setNom] = useState(''), [modif, setModif] = useState(null), [occupe, setOccupe] = useState(false)
  const charger = () => E.list().then(r => setL(r.data)).catch(e => { setL([]); toast.error(messageErreur(e)) })
  useEffect(() => { charger() }, [])
  const faire = async (p, message) => {
    setOccupe(true)
    try { const r = await p(); toast.success(r.data?.message || message); setNom(''); setModif(null); await charger(); onChange?.() } catch (e) { toast.error(messageErreur(e)) }
    setOccupe(false)
  }
  const ajouter = n => faire(() => E.create({ nom: n.trim() }), `« ${n.trim()} » ajouté.`)
  const enService = (l || []).filter(e => e.actif), retires = (l || []).filter(e => !e.actif)
  const libres = PROPOSES.filter(p => !(l || []).some(e => e.nom.toLowerCase() === p.toLowerCase()))
  const ligne = { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: `1px solid ${C.filet}` }
  return (
    <section className="ghx-carte" style={{ marginTop: 14 }}>
      <h2>Emplacements de stockage</h2>
      <p style={{ margin: '6px 0 12px', color: C.texte, lineHeight: 1.5, maxWidth: 640 }}>Les endroits où les articles sont rangés. Le stock déjà enregistré est au magasin principal ; déplacez-le avec « Transférer » dans la fiche d'un article.</p>
      {!l ? <div role="status">Chargement…</div> : enService.map(e => (
        <div key={e.id} style={ligne}>{modif?.id === e.id ? <><input className="ghx-in" autoFocus style={{ flex: '1 1 180px', width: 'auto' }} aria-label="Nom de l'emplacement" maxLength={80} value={modif.nom} onChange={x => setModif({ ...modif, nom: x.target.value })} />
          <Btn petit genre="plein" disabled={occupe || !modif.nom.trim()} onClick={() => faire(() => E.update(e.id, { nom: modif.nom.trim() }), 'Emplacement renommé.')}>Enregistrer</Btn><Btn petit onClick={() => setModif(null)}>Retour</Btn></>
          : <><span style={{ flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{e.nom}</b> <span className="ghx-doux">{e.nb_articles ? `${e.nb_articles} article${e.nb_articles > 1 ? 's' : ''}` : 'vide'}</span></span>{e.principal && <Badge ton="marque">Principal</Badge>}
            <Btn petit ico="crayon" aria-label={`Modifier ${e.nom}`} onClick={() => setModif({ id: e.id, nom: e.nom })}>Modifier</Btn>{!e.principal && <Btn petit genre="danger" ico="corbeille" disabled={occupe || e.nb_articles > 0} title={e.nb_articles ? "Transférez d'abord son stock" : undefined} aria-label={`Supprimer ${e.nom}`} onClick={async () => { if (await confirmDialog(`Supprimer l'emplacement « ${e.nom} » ?`)) faire(() => E.delete(e.id), 'Emplacement supprimé.') }}>Supprimer</Btn>}</>}</div>))}
      {retires.map(e => <div key={e.id} style={ligne}><span style={{ flex: 1, color: C.doux }}>{e.nom}, retiré</span><Btn petit disabled={occupe} onClick={() => faire(() => E.update(e.id, { actif: true }), 'Emplacement remis en service.')}>Remettre</Btn></div>)}
      <form onSubmit={x => { x.preventDefault(); if (nom.trim()) ajouter(nom) }} style={{ ...ligne, alignItems: 'flex-end' }}><Champ label="Nouvel emplacement" style={{ flex: '1 1 200px' }}><input className="ghx-in" maxLength={80} value={nom} onChange={x => setNom(x.target.value)} /></Champ><button type="submit" className="ghx-btn" data-genre="plein" disabled={occupe || !nom.trim()}>Ajouter</button></form>
      {libres.length > 0 && l && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}><span className="ghx-doux">Souvent utilisés :</span>{libres.map(p => <Btn key={p} petit ico="plus" disabled={occupe} onClick={() => ajouter(p)}>{p}</Btn>)}</div>}
    </section>
  )
}

const K = guesthouseAPI.warehouse.categories, FA = guesthouseAPI.warehouse.familles

/** Catégories d'articles, rangées par famille (lot 2a). Une catégorie sans famille reste « à classer » : jamais devinée. */
function Categories({ onChange }) {
  const [l, setL] = useState(null), [fam, setFam] = useState([]), [n, setN] = useState({ nom: '', famille: '' }), [nf, setNf] = useState(''), [modif, setModif] = useState(null), [occupe, setOccupe] = useState(false)
  const charger = () => Promise.all([K.list(), FA.list()]).then(([a, b]) => { setL(a.data); setFam(b.data) }).catch(e => { setL([]); toast.error(messageErreur(e)) })
  useEffect(() => { charger() }, [])
  const faire = async (p, message) => { setOccupe(true); try { await p(); toast.success(message); setModif(null); await charger(); onChange?.(); return true } catch (e) { toast.error(messageErreur(e)); return false } finally { setOccupe(false) } }
  const ligne = { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '9px 0', borderTop: `1px solid ${C.filet}` }
  const choix = (valeur, onChange, nom) => <select className="ghx-in" style={{ flex: '0 1 190px', width: 'auto' }} aria-label={nom} value={valeur || ''} disabled={occupe} onChange={onChange}><option value="">À classer</option>{fam.map(f => <option key={f.id} value={f.id}>{f.nom}</option>)}</select>
  const aClasser = (l || []).filter(c => !c.famille).length
  return (
    <section className="ghx-carte" style={{ marginTop: 14 }}>
      <div className="ghx-tete"><h2 style={{ flex: 1 }}>Catégories et familles</h2>{aClasser > 0 && <Badge ton="ambre">{aClasser} à classer</Badge>}</div>
      <p style={{ margin: '6px 0 12px', color: C.texte, lineHeight: 1.5, maxWidth: 640 }}>Rangez chaque catégorie dans une famille. Renommer une catégorie renomme celle de tous ses articles. Pour les denrées et boissons suivies par lot, indiquez combien de jours avant la péremption vous voulez être prévenu.</p>
      {!l ? <div role="status">Chargement…</div> : l.map(c => <div key={c.id} style={ligne}>
        {modif?.id === c.id ? <><input className="ghx-in" autoFocus style={{ flex: '1 1 180px', width: 'auto' }} aria-label="Nom de la catégorie" maxLength={60} value={modif.nom} onChange={e => setModif({ ...modif, nom: e.target.value })} /><Btn petit genre="plein" disabled={occupe || !modif.nom.trim()} onClick={() => faire(() => K.update(c.id, { nom: modif.nom.trim() }), 'Catégorie renommée.')}>Enregistrer</Btn><Btn petit onClick={() => setModif(null)}>Retour</Btn></>
          : <><span style={{ flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{c.nom}</b> <span className="ghx-doux">{c.nb_articles ? `${c.nb_articles} article${c.nb_articles > 1 ? 's' : ''}` : 'vide'}</span></span>
            {choix(c.famille, e => faire(() => K.update(c.id, { famille: e.target.value || null }), 'Famille enregistrée.'), `Famille de ${c.nom}`)}<label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input className="ghx-in ghx-num" style={{ width: 62, textAlign: 'right' }} inputMode="numeric" placeholder="—" aria-label={`Jours d'alerte avant péremption : ${c.nom}`} defaultValue={c.alerte_peremption ?? ''} disabled={occupe} onBlur={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 3); if (v !== String(c.alerte_peremption ?? '')) faire(() => K.update(c.id, { alerte_peremption: v === '' ? null : Number(v) }), 'Délai enregistré.') }} /><span className="ghx-doux">j avant</span></label><span style={{ display: 'flex', gap: 8 }}><Btn petit ico="crayon" onClick={() => setModif({ id: c.id, nom: c.nom })} aria-label={`Modifier ${c.nom}`}>Modifier</Btn><Btn petit genre="danger" ico="corbeille" disabled={occupe || c.nb_articles > 0} title={c.nb_articles ? "Changez d'abord la catégorie de ses articles" : undefined} aria-label={`Supprimer ${c.nom}`} onClick={async () => { if (await confirmDialog(`Supprimer la catégorie « ${c.nom} » ?`)) faire(() => K.delete(c.id), 'Catégorie supprimée.') }}>Supprimer</Btn></span></>}</div>)}
      <form style={{ ...ligne, alignItems: 'flex-end' }} onSubmit={async e => { e.preventDefault(); if (n.nom.trim() && await faire(() => K.create({ nom: n.nom.trim(), famille: n.famille || null }), 'Catégorie ajoutée.')) setN({ nom: '', famille: '' }) }}><Champ label="Nouvelle catégorie" style={{ flex: '1 1 180px' }}><input className="ghx-in" maxLength={60} value={n.nom} onChange={e => setN({ ...n, nom: e.target.value })} /></Champ>{choix(n.famille, e => setN({ ...n, famille: e.target.value }), 'Famille de la nouvelle catégorie')}<button type="submit" className="ghx-btn" disabled={occupe || !n.nom.trim()}>Ajouter</button></form>
      <h3 style={{ margin: '18px 0 8px', fontSize: 14 }}>Familles</h3>
      {fam.map(f => { const nb = (l || []).filter(c => c.famille === f.id).length; return <div key={`f${f.id}`} style={ligne}>{modif?.id === `f${f.id}`
        ? <><input className="ghx-in" autoFocus style={{ flex: '1 1 180px', width: 'auto' }} aria-label="Nom de la famille" maxLength={60} value={modif.nom} onChange={e => setModif({ ...modif, nom: e.target.value })} /><Btn petit genre="plein" disabled={occupe || !modif.nom.trim()} onClick={() => faire(() => FA.update(f.id, { nom: modif.nom.trim() }), 'Famille renommée.')}>Enregistrer</Btn><Btn petit onClick={() => setModif(null)}>Retour</Btn></>
        : <><span style={{ flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{f.nom}</b> <span className="ghx-doux">{nb ? `${nb} catégorie${nb > 1 ? 's' : ''}` : 'vide'}</span></span>
          <Btn petit ico="crayon" onClick={() => setModif({ id: `f${f.id}`, nom: f.nom })} aria-label={`Modifier la famille ${f.nom}`}>Modifier</Btn><Btn petit genre="danger" ico="corbeille" disabled={occupe || nb > 0} title={nb ? "Changez d'abord la famille de ses catégories" : undefined} aria-label={`Supprimer la famille ${f.nom}`} onClick={async () => { if (await confirmDialog(`Supprimer la famille « ${f.nom} » ?`)) faire(() => FA.delete(f.id), 'Famille supprimée.') }}>Supprimer</Btn></>}</div> })}
      <form style={{ ...ligne, alignItems: 'flex-end' }} onSubmit={async e => { e.preventDefault(); if (nf.trim() && await faire(() => FA.create({ nom: nf.trim() }), 'Famille ajoutée.')) setNf('') }}><Champ label="Nouvelle famille" style={{ flex: '1 1 180px' }}><input className="ghx-in" maxLength={60} value={nf} onChange={e => setNf(e.target.value)} /></Champ><button type="submit" className="ghx-btn" disabled={occupe || !nf.trim()}>Ajouter</button></form>
    </section>
  )
}

/** Les mêmes listes, ouvertes depuis le warehouse lui-même (24/12/2026) */
export const Rangement = ({ onChange }) => <div style={{ maxWidth: 900 }}><Categories onChange={onChange} /><Emplacements onChange={onChange} /></div>

export default function ParametrageWarehouse() {
  const { user, setUser } = useStore()
  const [d, setD] = useState(null), [erreur, setErreur] = useState(''), [occupe, setOccupe] = useState(false)
  const [q, setQ] = useState(''), [trouves, setTrouves] = useState(null)
  useEffect(() => { F.get().then(r => setD(r.data)).catch(e => setErreur(messageErreur(e))) }, [])
  const ouvrir = () => { if (!trouves) F.tous().then(r => setTrouves(r.data.candidats)).catch(e => toast.error(messageErreur(e))) }
  const liste = trouves && (q.trim() ? trouves.filter(c => simple(`${c.nom} ${c.identifiant}`).includes(simple(q.trim()))) : trouves)
  if (erreur) return <div role="alert" className="ghx-carte">{erreur}</div>
  if (!d) return <div role="status">Chargement…</div>
  const poser = async (c, fonctions, message) => {
    setOccupe(true)
    try { const r = await F.poser(c.id, fonctions); setD(r.data); toast.success(message || 'Fonctions enregistrées.') } catch (e) { toast.error(messageErreur(e)) }
    setOccupe(false)
  }
  const poserPersonnes = async n => {
    setOccupe(true)
    try { const r = await F.personnes(n); setD(r.data); toast.success('Règle enregistrée.') } catch (e) { toast.error(messageErreur(e)) }
    setOccupe(false)
  }
  const poserDemarrage = async termine => {
    if (!await confirmDialog(termine ? "Terminer le démarrage ? L'import des achats et la quantité de départ d'un nouvel article seront fermés. Tout achat passera par une commande et sa réception. Vous pourrez le rouvrir." : "Rouvrir le démarrage ? Du stock pourra de nouveau entrer sans commande ni réception.")) return
    setOccupe(true)
    try { const r = await F.demarrage(termine); setD(r.data); setUser({ ...user, profile: { ...user.profile, warehouse_demarrage_termine: termine } }); toast.success(termine ? 'Démarrage terminé.' : 'Démarrage rouvert.') } catch (e) { toast.error(messageErreur(e)) }
    setOccupe(false)
  }
  const basculer = (c, code) => poser(c, c.fonctions.includes(code) ? c.fonctions.filter(x => x !== code) : [...c.fonctions, code])
  const bloque = (c, code) => occupe || (!d.super_admin && (c.admin_gh || c.id === user?.id || d.sensibles.includes(code))) || (code === 'consulter' && c.fonctions.some(x => !['consulter', 'demander'].includes(x)))
  const presents = new Set(d.comptes.map(c => c.id))
  return (
    <div className="ghx" style={{ padding: 0, margin: 0, maxWidth: 900 }}>
      <style>{STYLE_GH}</style>
      <section className="ghx-carte">
        <h2>Qui fait quoi dans le warehouse</h2>
        <p style={{ margin: '6px 0 14px', color: C.texte, lineHeight: 1.5, maxWidth: 640 }}>L'Admin Guest House a toutes les fonctions par défaut. Son assistant peut demander. Personne ne valide sa propre demande : l'Admin Guest House désigne donc ici une autre personne pour valider les siennes. Sans personne désignée, elles vont au Super Admin, qui peut aussi valider les siennes.</p>
        {d.blocages.map(b => <div key={b} role="alert" style={{ background: C.rougeClair, color: C.rouge, borderRadius: 9, padding: '10px 12px', fontWeight: 600, marginBottom: 12 }}>{b} Donnez les fonctions à une personne de plus.</div>)}
        <fieldset style={{ border: 0, borderTop: `1px solid ${C.filet}`, margin: 0, padding: '14px 0' }} disabled={!d.super_admin || occupe}>
          <legend style={{ float: 'left', width: '100%', padding: 0, marginBottom: 6 }}><b style={{ fontSize: 15 }}>Personnes différentes pour une sortie de stock</b></legend>
          <div style={{ clear: 'both', display: 'grid', gap: 2 }}>{[[3, 'Trois personnes', 'Une demande, une autre valide, une troisième remet les articles.'], [2, 'Deux personnes', 'Pour une petite équipe : celui qui valide peut aussi remettre, jamais celui qui demande.']].map(([n, t, a]) => (
            <label key={n} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0' }}><input type="radio" name="gh-personnes" checked={d.personnes_sortie === n} onChange={() => poserPersonnes(n)} style={{ width: 20, height: 20, margin: 0, flexShrink: 0, accentColor: C.marque }} /><span><span style={{ display: 'block', fontWeight: 600 }}>{t}</span><span className="ghx-doux">{a}</span></span></label>))}</div>
          {!d.super_admin && <div className="ghx-doux">Réglé par le Super Admin.</div>}
        </fieldset>
        {d.comptes.map(c => (
          <fieldset key={c.id} style={{ border: 0, borderTop: `1px solid ${C.filet}`, margin: 0, padding: '14px 0', minWidth: 0 }}>
            <legend style={{ float: 'left', width: '100%', padding: 0, marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <b style={{ fontSize: 15 }}>{c.nom}</b><span className="ghx-doux">{c.identifiant}</span>{c.admin_gh && <Badge ton="marque">Admin Guest House</Badge>}
              {!c.admin_gh && (d.super_admin || !c.fonctions.some(x => d.sensibles.includes(x))) && <Btn petit genre="danger" disabled={occupe} style={{ marginLeft: 'auto' }} onClick={async () => { if (await confirmDialog(`Retirer à ${c.nom} l'accès au warehouse ?`)) poser(c, [], 'Accès retiré.') }}>Retirer</Btn>}</legend>
            <div style={{ clear: 'both', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '2px 16px' }}>{d.fonctions.map(f => (
              <label key={f.code} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '9px 0', cursor: bloque(c, f.code) ? 'default' : 'pointer' }}>
                <input type="checkbox" checked={c.fonctions.includes(f.code)} disabled={bloque(c, f.code)} onChange={() => basculer(c, f.code)} style={{ width: 20, height: 20, margin: 0, flexShrink: 0, accentColor: C.marque }} />
                <span><span style={{ display: 'block', fontWeight: 600 }}>{f.libelle}</span><span className="ghx-doux">{f.aide}</span></span></label>))}</div>
          </fieldset>))}
        {!d.comptes.length && <p style={{ color: C.texte }}>Aucun compte n'a encore de fonction.</p>}
        {!d.super_admin && <p className="ghx-doux" style={{ margin: 0 }}>La fonction « Autoriser un achat » et vos propres fonctions sont réglées par le Super Admin.</p>}
      </section>
      <section className="ghx-carte" style={{ marginTop: 14 }}>
        <h2 style={{ marginBottom: 10 }}>Désigner un assistant ou un valideur</h2>
        <Champ label="Nom ou identifiant du compte"><input type="search" className="ghx-in" value={q} onChange={e => setQ(e.target.value)} onFocus={ouvrir} placeholder="Choisir ou écrire un nom…" /></Champ>
        {liste && (liste.length ? <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, maxHeight: 340, overflowY: 'auto' }}>{liste.map(c => (
          <li key={c.id} style={{ display: 'flex', gap: '6px 10px', flexWrap: 'wrap', alignItems: 'center', padding: '9px 0', borderTop: '1px solid #eceff6' }}><span style={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{c.nom}</b> <span className="ghx-doux">{c.identifiant}</span></span>
            {c.fonctions.includes('valider') ? <span className="ghx-doux">valide déjà</span> : !c.admin_gh && c.id !== user?.id && <Btn petit genre="plein" ico="coche" disabled={occupe} onClick={() => poser(c, [...c.fonctions, 'consulter', 'valider'], `${c.nom} peut maintenant valider.`).then(() => { setQ(''); setTrouves(null) })}>Peut valider</Btn>}
            {presents.has(c.id) ? <span className="ghx-doux">déjà dans la liste</span> : <Btn petit ico="plus" disabled={occupe} onClick={() => poser(c, ['demander'], `${c.nom} peut maintenant demander.`).then(() => { setQ(''); setTrouves(null) })}>Peut demander</Btn>}</li>))}</ul>
          : <p className="ghx-doux" style={{ margin: '10px 0 0' }}>Aucun compte trouvé. La personne doit d'abord avoir un compte dans l'application.</p>)}
      </section>
      <section className="ghx-carte" style={{ marginTop: 14 }}>
        <div className="ghx-tete"><h2 style={{ flex: 1 }}>Démarrage du stock</h2><Badge ton={d.demarrage_termine ? 'vert' : 'ambre'}>{d.demarrage_termine ? `Terminé le ${new Date(`${d.demarrage_termine}T12:00:00`).toLocaleDateString('fr-FR')}` : 'En cours'}</Badge></div>
        <p style={{ margin: '6px 0 12px', color: C.texte, lineHeight: 1.5, maxWidth: 640 }}>{d.demarrage_termine ? "L'import des achats et la quantité de départ d'un nouvel article sont fermés. Un achat entre en stock par la réception de sa commande. Un écart se règle par un inventaire ou une correction validée." : "Pendant le démarrage, vous pouvez importer votre liste d'achats et saisir la quantité déjà en stock d'un article. Une fois vos vraies listes chargées, terminez-le : tout achat passera alors par une commande et sa réception."}</p>
        {d.super_admin ? <Btn genre={d.demarrage_termine ? undefined : 'plein'} disabled={occupe} onClick={() => poserDemarrage(!d.demarrage_termine)}>{d.demarrage_termine ? 'Rouvrir le démarrage' : 'Terminer le démarrage'}</Btn> : <div className="ghx-doux">Réglé par le Super Admin.</div>}
      </section>
      <Emplacements /><Categories />
    </div>
  )
}
