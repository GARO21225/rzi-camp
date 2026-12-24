// Paramétrage → Guest House · Administration → Bâtiment : étages, puis appartements, puis pièces (24/12/2026, Edgar : « je ne
// comprends rien à ton paramétrage »). Un seul endroit, dans l'ordre où l'on construit : chaque étage montre ses appartements,
// chaque appartement montre ses pièces, et le bouton pour ajouter est toujours là où l'ajout apparaîtra.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { confirmDialog, toast } from '../../toast'
import { dernierModele, proposerCodes, resumePieces, texteCompte } from '../../utils/structureGH'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, STYLE_GH, useTranche } from './ui'

const G = guesthouseAPI
const s = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`
const ETATS = [['disponible', 'Disponible'], ['maintenance', 'En maintenance'], ['hors_service', 'Hors service']]
const STYLE = `
.st-etage { border: 1px solid ${C.filet}; border-radius: 12px; margin-top: 14px; overflow: hidden; }
.st-etage > header { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; padding: 12px 14px; background: ${C.fond}; }
.st-etage h3 { margin: 0; font-size: 15.5px; color: ${C.encre}; }
.st-apt { border-top: 1px solid ${C.filet}; }
.st-ligne { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 56px; padding: 8px 14px; border: 0; background: #fff; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.st-ligne svg { transition: transform .15s ease-out; } .st-ligne[aria-expanded=true] svg { transform: rotate(90deg); }
.st-pieces { padding: 0 14px 14px 40px; }
.st-piece { display: flex; align-items: center; gap: 10px; min-height: 48px; border-top: 1px solid #eceff6; }
.st-pas { display: grid; grid-template-columns: 44px 40px 44px; align-items: center; text-align: center; }
.st-pas button { width: 44px; height: 44px; display: grid; place-items: center; border: 1px solid ${C.filet}; border-radius: 10px; background: #fff; color: ${C.marque}; cursor: pointer; }
.st-pas button:disabled { opacity: .4; cursor: not-allowed; }
.st-codes { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
@media (hover: hover) and (pointer: fine) { .st-ligne:hover { background: ${C.fond}; } }
@media (max-width: 599px) { .st-pieces { padding-left: 14px; } }
`

const Pas = ({ label, n, onN, min = 0, max = 30 }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52 }}><span style={{ flex: 1, minWidth: 0 }}>{label}</span>
    <div className="st-pas" role="group" aria-label={label}><button type="button" disabled={n <= min} onClick={() => onN(n - 1)} aria-label={`${label} : un de moins`}><Ico n="moins" /></button>
      <b className="ghx-num" aria-live="polite">{n}</b><button type="button" disabled={n >= max} onClick={() => onN(n + 1)} aria-label={`${label} : un de plus`}><Ico n="plus" /></button></div></div>
)

const ChoixPieces = ({ types, nb, onNb }) => <div>{types.map((t, i) => <div key={t.id} style={{ borderTop: i ? '1px solid #eceff6' : 0 }}>
  <Pas label={t.est_chambre ? `${t.label} (1 résident)` : t.label} n={nb[t.id] || 0} onN={n => onNb({ ...nb, [t.id]: n })} /></div>)}</div>

/** Enregistre, annonce, ferme ; en cas de refus la fenêtre reste ouverte avec ce qui a été saisi. */
function useEnvoi(onFait) {
  const [occupe, setOccupe] = useState(false)
  return [occupe, async (appel, message) => { setOccupe(true); try { const r = await appel(); toast.success(r?.data?.message || message); onFait(r?.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }]
}

function AjoutEtages({ batiment, niveaux, onClose, onFait }) {
  const [nombre, setNombre] = useState(1), [sous, setSous] = useState(false), [occupe, envoyer] = useEnvoi(onFait)
  const haut = Math.max(-1, ...niveaux.map(n => n.numero)), premier = !niveaux.length
  const debut = premier ? 'du rez-de-chaussée' : `de l'étage ${haut + 1}`
  return (
    <Fenetre titre="Ajouter des étages" sous={batiment.nom} onClose={onClose} pied={<Btn genre="plein" disabled={occupe} style={{ flex: 1 }} onClick={() => envoyer(() => G.batiments.ajouterEtages(batiment.id, { nombre, sous_sol: sous }), nombre > 1 ? `${nombre} étages ajoutés.` : 'Étage ajouté.')}>Ajouter {s(nombre, 'étage')}</Btn>}>
      <Pas label={premier ? "Nombre d'étages, rez-de-chaussée compris" : "Nombre d'étages"} n={nombre} min={1} onN={setNombre} />
      {!premier && <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44 }}><input type="checkbox" checked={sous} onChange={e => setSous(e.target.checked)} style={{ width: 20, height: 20 }} />Ce sont des sous-sols</label>}
      <p className="ghx-doux" style={{ margin: '8px 0 0' }}>{sous ? 'Ils se placent sous le niveau le plus bas.' : `La numérotation part ${debut}.`} Vous pourrez renommer chaque étage.</p>
    </Fenetre>
  )
}

function AjoutAppartements({ etage, appartements, pieces, types, onClose, onFait }) {
  const modele = useMemo(() => dernierModele(appartements.filter(a => a.ici), pieces), [appartements, pieces])
  const [nb, setNb] = useState(modele.nb), [occupe, envoyer] = useEnvoi(onFait)
  const proposer = n => proposerCodes(etage.numero, appartements.filter(a => a.niveau === etage.id).map(a => a.code), appartements.map(a => a.code), n)
  const [codes, setCodes] = useState(() => proposer(1))
  const changer = n => setCodes(c => (n < c.length ? c.slice(0, n) : [...c, ...proposer(30 + n).filter(x => !c.includes(x)).slice(0, n - c.length)]))
  const chambres = types.filter(t => t.est_chambre).reduce((x, t) => x + (nb[t.id] || 0), 0), compte = texteCompte(nb, types), n = codes.length
  return (
    <Fenetre titre={`Ajouter des appartements, ${etage.titre.toLowerCase()}`} onClose={onClose} largeur={520} pied={<Btn genre="plein" disabled={occupe || codes.some(c => !c.trim())} style={{ flex: 1 }}
      onClick={() => envoyer(() => G.niveaux.ajouterAppartements(etage.id, { codes, pieces: nb }), n > 1 ? `${n} appartements ajoutés.` : `Appartement ${codes[0].toUpperCase()} ajouté.`)}>Ajouter {s(n, 'appartement')}</Btn>}>
      <Pas label="Nombre d'appartements identiques" n={n} min={1} onN={changer} />
      <div style={{ margin: '6px 0 18px' }}><div className="ghx-champ" style={{ marginBottom: 6 }}>{n > 1 ? 'Leurs numéros' : 'Son numéro'}</div>
        <div className="st-codes">{codes.map((c, i) => <input key={i} className="ghx-in" maxLength={20} aria-label={`Numéro de l'appartement ${i + 1}`} value={c} onChange={e => setCodes(codes.map((x, j) => (j === i ? e.target.value : x)))} />)}</div></div>
      <div className="ghx-champ">{n > 1 ? 'Pièces de chaque appartement' : "Pièces de l'appartement"}</div>
      {modele.code && <div className="ghx-doux" style={{ marginTop: 2 }}>Comme l'appartement {modele.code}. Changez ce qui diffère.</div>}
      <ChoixPieces types={types} nb={nb} onNb={setNb} />
      <p role="status" style={{ margin: '12px 0 0', padding: '10px 12px', borderRadius: 10, background: C.marqueClair, color: C.encre }}>{compte ? <><b>{n > 1 ? `${n} appartements avec ${compte} chacun` : compte}</b>, soit {s(n * chambres, 'résident')}.</> : 'Aucune pièce choisie : vous pourrez les ajouter ensuite.'}</p>
    </Fenetre>
  )
}

function AjoutPieces({ appartement, types, onClose, onFait }) {
  const [nb, setNb] = useState({}), [occupe, envoyer] = useEnvoi(onFait), total = Object.values(nb).reduce((a, b) => a + b, 0)
  return (
    <Fenetre titre={`Ajouter des pièces à ${appartement.code}`} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !total} style={{ flex: 1 }} onClick={() => envoyer(() => G.appartements.ajouterPieces(appartement.id, { pieces: nb }), total > 1 ? `${total} pièces ajoutées.` : 'Pièce ajoutée.')}>{total ? `Ajouter ${s(total, 'pièce')}` : 'Choisissez les pièces'}</Btn>}>
      <ChoixPieces types={types} nb={nb} onNb={setNb} />
    </Fenetre>
  )
}

/** Modifier un étage, un appartement ou une pièce. L'essentiel d'abord ; le reste sous « Plus de détails ». */
function Modifier({ genre, x, niveaux, types, onClose, onFait }) {
  const [f, setF] = useState({ ...x, equipements: (x.equipements || []).join(', '), surface_m2: x.surface_m2 ?? '' }), [occupe, envoyer] = useEnvoi(onFait)
  const maj = k => e => setF({ ...f, [k]: e.target.value }), api = G[{ etage: 'niveaux', appartement: 'appartements', piece: 'pieces' }[genre]]
  const nom = genre === 'etage' ? x.titre : x.code
  const donnees = () => (genre === 'etage' ? { nom: f.nom.trim(), numero: Number(f.numero), hauteur_m: Number(f.hauteur_m) }
    : { code: f.code, nom: f.nom, etat: f.etat, description: f.description, equipements: f.equipements, surface_m2: f.surface_m2 === '' ? null : f.surface_m2, ...(genre === 'piece' ? { type_piece: Number(f.type_piece) } : { niveau: Number(f.niveau) }) })
  const retirer = async () => { if (await confirmDialog(genre === 'etage' ? `Supprimer ${nom} ?` : `Retirer ${nom} ? S'il y a eu des séjours ou des pannes, l'historique est gardé et vous pourrez le remettre.`)) envoyer(() => api.delete(x.id), genre === 'etage' ? 'Étage supprimé.' : `${nom} retiré.`) }
  return (
    <Fenetre titre={`Modifier ${genre === 'etage' ? nom : `${genre === 'piece' ? 'la pièce' : "l'appartement"} ${nom}`}`} onClose={onClose} pied={<><Btn genre="plein" disabled={occupe || (genre !== 'etage' && !f.code.trim())} style={{ flex: 1 }} onClick={() => envoyer(() => api.update(x.id, donnees()), 'Modification enregistrée.')}>Enregistrer</Btn><Btn genre="danger" disabled={occupe} onClick={retirer}>{genre === 'etage' ? 'Supprimer' : 'Retirer'}</Btn></>}>
      <div style={{ display: 'grid', gap: 12 }}>
        {genre === 'etage' ? <>
          <Champ label="Nom de l'étage"><input className="ghx-in" maxLength={80} value={f.nom} onChange={maj('nom')} /></Champ>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}><Champ label="Numéro (0 : rez-de-chaussée)"><input type="number" className="ghx-in" value={f.numero} onChange={maj('numero')} /></Champ><Champ label="Hauteur en mètres"><input type="number" step="0.1" className="ghx-in" value={f.hauteur_m} onChange={maj('hauteur_m')} /></Champ></div>
        </> : <>
          <Champ label="Numéro ou code"><input className="ghx-in" maxLength={20} value={f.code} onChange={maj('code')} /></Champ>
          {genre === 'piece' ? <Champ label="Type de pièce"><select className="ghx-in" value={f.type_piece} onChange={maj('type_piece')}>{types.filter(t => t.actif || t.id === x.type_piece).map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Champ>
            : <Champ label="Étage"><select className="ghx-in" value={f.niveau} onChange={maj('niveau')}>{niveaux.map(n => <option key={n.id} value={n.id}>{n.titre}</option>)}</select></Champ>}
          <Champ label="État"><select className="ghx-in" value={f.etat} onChange={maj('etat')}>{ETATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Champ>
          <details><summary style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center', color: C.marque, fontWeight: 600 }}>Plus de détails (facultatif)</summary><div style={{ display: 'grid', gap: 12 }}>
            <Champ label="Nom affiché"><input className="ghx-in" maxLength={100} value={f.nom} onChange={maj('nom')} /></Champ>
            <Champ label="Surface en m²"><input type="number" step="0.1" className="ghx-in" value={f.surface_m2} onChange={maj('surface_m2')} /></Champ>
            <Champ label="Équipements, séparés par des virgules"><input className="ghx-in" value={f.equipements} onChange={maj('equipements')} /></Champ>
            <Champ label="Description"><textarea className="ghx-in" rows={2} value={f.description} onChange={maj('description')} /></Champ></div></details>
          {genre === 'appartement' && f.code.trim().toUpperCase() !== x.code && <div className="ghx-doux">Ses pièces changent de code avec lui, l'historique suit.</div>}
        </>}
      </div>
    </Fenetre>
  )
}

function Appartement({ a, types, ouvert, onOuvrir, setFenetre, onFiche, remettre }) {
  const actives = a.pieces.filter(p => p.actif), retirees = a.pieces.filter(p => !p.actif)
  if (!a.actif) return <div className="st-apt" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', flexWrap: 'wrap' }}><span style={{ flex: 1 }}><b>{a.code}</b> <Badge>Retiré</Badge></span><Btn petit onClick={() => remettre(G.appartements, a)}>Remettre {a.code}</Btn></div>
  return (
    <div className="st-apt">
      <button type="button" className="st-ligne" aria-expanded={ouvert} onClick={onOuvrir}><Ico n="chevron" /><span style={{ flex: 1, minWidth: 0 }}><b>{a.code}</b>{a.nom && a.nom !== a.code ? ` ${a.nom}` : ''}<span className="ghx-doux" style={{ display: 'block' }}>{resumePieces(actives, types) || 'Aucune pièce'}</span></span>
        {a.etat !== 'disponible' && <Badge ton="ambre">{ETATS.find(e => e[0] === a.etat)?.[1]}</Badge>}</button>
      {ouvert && <div className="st-pieces">
        {actives.map(p => <div key={p.id} className="st-piece"><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{p.type_label} <span className="ghx-doux">{p.code}{p.nom && ![p.code, p.type_label].includes(p.nom) ? `, ${p.nom}` : ''}</span></span>{p.etat !== 'disponible' && <Badge ton="ambre">{ETATS.find(e => e[0] === p.etat)?.[1]}</Badge>}
          <Btn petit genre="lien" onClick={() => setFenetre({ genre: 'piece', x: p })} aria-label={`Modifier ${p.code}`}>Modifier</Btn></div>)}
        {retirees.map(p => <div key={p.id} className="st-piece"><span style={{ flex: 1 }} className="ghx-doux">{p.type_label} {p.code} <Badge>Retirée</Badge></span><Btn petit onClick={() => remettre(G.pieces, p)}>Remettre</Btn></div>)}
        <div className="ghx-actions" style={{ marginTop: 10 }}><Btn petit genre="plein" ico="plus" onClick={() => setFenetre({ genre: 'pieces', x: a })}>Ajouter des pièces</Btn><Btn petit ico="crayon" onClick={() => setFenetre({ genre: 'appartement', x: a })}>Modifier l'appartement</Btn><Btn petit genre="lien" onClick={() => onFiche('appartement', a.id)}>Voir sa fiche</Btn></div>
      </div>}
    </div>
  )
}

function Etage({ e, ouverts, setOuverts, setFenetre, ...reste }) {
  const [vus, suite] = useTranche(e.appartements, e.id), actifs = e.appartements.filter(a => a.actif), chambres = actifs.reduce((n, a) => n + a.pieces.filter(p => p.actif && p.est_chambre).length, 0)
  return (
    <section className="st-etage" aria-label={e.titre}>
      <header><div style={{ flex: '1 1 150px' }}><h3>{e.titre}</h3><div className="ghx-doux">{actifs.length ? `${s(actifs.length, 'appartement')}, ${s(chambres, 'chambre')}` : 'Aucun appartement'}</div></div>
        <div className="ghx-actions"><Btn petit genre={actifs.length ? undefined : 'plein'} ico="plus" onClick={() => setFenetre({ genre: 'appartements', x: e })} aria-label={`Ajouter un appartement, ${e.titre}`}>Ajouter un appartement</Btn><Btn petit genre="lien" onClick={() => setFenetre({ genre: 'etage', x: e })} aria-label={`Modifier ${e.titre}`}>Modifier</Btn></div></header>
      {vus.map(a => <Appartement key={a.id} a={a} ouvert={ouverts.has(a.id)} onOuvrir={() => setOuverts(o => { const n = new Set(o); if (!n.delete(a.id)) n.add(a.id); return n })} {...{ setFenetre }} {...reste} />)}
      {suite}
    </section>
  )
}

function TypesPieces({ types, onMaj }) {
  const [f, setF] = useState({ label: '', est_chambre: false }), [occupe, envoyer] = useEnvoi(() => { setF({ label: '', est_chambre: false }); onMaj() })
  const code = f.label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
  const retirer = async t => { if (await confirmDialog(`Retirer le type « ${t.label} » ? Les pièces déjà créées le gardent.`)) { try { await G.typesPieces.delete(t.id); onMaj() } catch (e) { toast.error(messageErreur(e)) } } }
  return (
    <details className="ghx-carte" style={{ marginTop: 14 }}><summary style={{ cursor: 'pointer', fontWeight: 700, minHeight: 32, display: 'flex', alignItems: 'center' }}>Types de pièces proposés</summary>
      {types.filter(t => t.actif).map(t => <div key={t.id} className="st-piece"><span style={{ flex: 1 }}>{t.label}{t.est_chambre && <span className="ghx-doux"> on y loge une personne</span>}</span><Btn petit genre="danger" onClick={() => retirer(t)} aria-label={`Retirer ${t.label}`}>Retirer</Btn></div>)}
      <form onSubmit={e => { e.preventDefault(); envoyer(() => G.typesPieces.create({ ...f, label: f.label.trim(), code, ordre: types.length }), 'Type ajouté.').finally(() => {}) }} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}>
        <Champ label="Nouveau type" style={{ flex: '1 1 200px' }}><input className="ghx-in" maxLength={60} value={f.label} onChange={e => setF({ ...f, label: e.target.value })} placeholder="Buanderie" /></Champ>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="checkbox" style={{ width: 20, height: 20 }} checked={f.est_chambre} onChange={e => setF({ ...f, est_chambre: e.target.checked })} />On y loge une personne</label>
        <button type="submit" className="ghx-btn" disabled={!code || occupe}>Ajouter</button></form>
    </details>
  )
}

export default function StructureGH({ batiment, onMaj, onFiche }) {
  const [d, setD] = useState(null), [fenetre, setFenetre] = useState(null), [ouverts, setOuverts] = useState(new Set())
  const charger = useCallback(() => Promise.all([G.niveaux.list({ batiment: batiment.id }), G.appartements.list({ inactifs: 1 }), G.pieces.list({ batiment: batiment.id, inactifs: 1 }), G.typesPieces.list()])
    .then(([n, a, p, t]) => setD({ niveaux: n.data, appartements: a.data, pieces: p.data, types: t.data })).catch(e => { setD(x => x || false); toast.error(messageErreur(e)) }), [batiment.id])
  useEffect(() => { setD(null); charger() }, [charger])
  const maj = () => { charger(); onMaj() }
  const fait = r => {
    // Ce qui vient d'être créé s'affiche ouvert : on voit tout de suite où il est
    const id = fenetre?.genre === 'appartements' && r?.length === 1 ? r[0].id : fenetre?.genre === 'pieces' ? fenetre.x.id : null
    if (id) setOuverts(o => new Set(o).add(id))
    setFenetre(null); maj()
  }
  const remettre = async (api, x) => { try { await api.reactiver(x.id); toast.success(`${x.code} est remis en service.`); maj() } catch (e) { toast.error(messageErreur(e)) } }
  const etages = useMemo(() => {
    if (!d) return []
    const parApt = {}
    d.pieces.forEach(p => { (parApt[p.appartement] ||= []).push(p) })
    return [...d.niveaux].sort((a, b) => a.numero - b.numero).map(n => ({ ...n, titre: n.nom || (n.numero === 0 ? 'Rez-de-chaussée' : `Étage ${n.numero}`), appartements: d.appartements.filter(a => a.niveau === n.id).map(a => ({ ...a, pieces: parApt[a.id] || [] })) }))
  }, [d])
  if (d === null) return <div role="status">Chargement…</div>
  if (d === false) return <div className="ghx" style={{ padding: 0 }}><style>{STYLE_GH}</style><Btn onClick={charger}>Réessayer</Btn></div>
  const types = d.types.filter(t => t.actif), apts = etages.flatMap(e => e.appartements).filter(a => a.actif), chambres = d.pieces.filter(p => p.actif && p.est_chambre && apts.some(a => a.id === p.appartement)).length
  const tous = d.appartements.map(a => ({ ...a, ici: a.batiment === batiment.id })), F = fenetre?.genre, commun = { onClose: () => setFenetre(null), onFait: fait }
  return (
    <div className="ghx" style={{ padding: 0, margin: '0 0 14px', maxWidth: 'none' }}><style>{STYLE_GH + STYLE}</style>
      <div className="ghx-carte">
        <div className="ghx-tete"><div style={{ flex: '1 1 240px' }}><h2>Étages, appartements et pièces de {batiment.nom}</h2>
          <div className="ghx-doux" style={{ marginTop: 2 }}>{etages.length ? `${s(etages.length, 'étage')}, ${s(apts.length, 'appartement')}, ${s(chambres, 'chambre')}. Touchez un appartement pour voir ses pièces.` : 'Commencez par les étages. Vous ajouterez ensuite les appartements de chaque étage, avec leurs pièces.'}</div></div>
          <Btn genre={etages.length && apts.length ? undefined : etages.length ? undefined : 'plein'} ico="plus" onClick={() => setFenetre({ genre: 'etages' })}>{etages.length ? 'Ajouter un étage' : 'Ajouter les étages'}</Btn></div>
        {etages.map(e => <Etage key={e.id} e={e} {...{ ouverts, setOuverts, setFenetre, types: d.types, onFiche, remettre }} />)}
      </div>
      <TypesPieces types={d.types} onMaj={charger} />
      {F === 'etages' && <AjoutEtages batiment={batiment} niveaux={d.niveaux} {...commun} />}
      {F === 'appartements' && <AjoutAppartements etage={fenetre.x} appartements={tous} pieces={d.pieces} types={types} {...commun} />}
      {F === 'pieces' && <AjoutPieces appartement={fenetre.x} types={types} {...commun} />}
      {['etage', 'appartement', 'piece'].includes(F) && <Modifier genre={F} x={fenetre.x} niveaux={etages} types={d.types} {...commun} />}
    </div>
  )
}
