// Inventaires du warehouse (lot 5, 23/12/2026). Comptage à l'aveugle : la quantité attendue n'apparaît qu'une fois la sienne saisie.
// Chaque saisie est enregistrée tout de suite ; le stock ne change qu'à la validation, par une personne qui n'a pas compté.
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { enNombre, nouvelleCle, unite } from '../../utils/entrepot'
import { filtrerLignes, lignesDuCode, parLieu, signe, TON_INVENTAIRE } from '../../utils/inventaire'
import { Badge, Btn, C, Champ, Fenetre, Ico, messageErreur, useTranche } from './ui'
import { telechargerExport } from './SyntheseWarehouse'

const LecteurQR = lazy(() => import('./LecteurQR'))
const W = guesthouseAPI.warehouse, I = W.inventaires
const nombre = n => Number(n || 0).toLocaleString('fr-FR'), fcfa = n => `${nombre(Math.round(n || 0))} FCFA`, pluriel = (n, m) => `${nombre(n)} ${m}${n > 1 ? 's' : ''}`
const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const ETAPES = { cree: 'Créé', soumis: 'Comptage envoyé', renvoye: 'Renvoyé au comptage', cloture: 'Validé et clôturé', annule: 'Annulé', agents: 'Personnes changées' }
const boite = { width: 18, height: 18, accentColor: C.marque, flexShrink: 0 }

/** Ce que valent les écarts, en clair. */
const TexteBilan = ({ b }) => (!b.ecarts ? <>Aucun écart.</> : <>{pluriel(b.ecarts, 'écart')}{b.moins > 0 && `, ${fcfa(b.moins)} en moins`}{b.plus > 0 && `, ${fcfa(b.plus)} en plus`}{b.absents > 0 && `, ${pluriel(b.absents, 'objet')} absent${b.absents > 1 ? 's' : ''}`}{b.sans_cout > 0 && ` (${pluriel(b.sans_cout, 'article')} sans coût connu)`}.</>)

function Cases({ liste, choisis, onChange, chercher }) {
  const [q, setQ] = useState(''), l = liste.filter(x => !q || x.nom.toLowerCase().includes(q.toLowerCase().trim())), [vus, suite] = useTranche(l, q)
  const basculer = id => onChange(choisis.includes(id) ? choisis.filter(x => x !== id) : [...choisis, id])
  return <div>{chercher && <input type="search" className="ghx-in" placeholder="Chercher" aria-label="Chercher" value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 6 }} />}
    <div style={{ maxHeight: 230, overflowY: 'auto', border: `1px solid ${C.filet}`, borderRadius: 9, padding: '2px 12px' }}>{vus.map(x => <label key={x.id} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 42, cursor: 'pointer' }}><input type="checkbox" style={boite} checked={choisis.includes(x.id)} onChange={() => basculer(x.id)} /><span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{x.nom}</span></label>)}{suite}{!l.length && <div className="ghx-doux" style={{ padding: '10px 0' }}>Rien ne correspond.</div>}</div></div>
}

const CHOIX = [['emplacement', 'Un emplacement du magasin'], ['famille', "Une famille d'articles"], ['articles', 'Quelques articles'], ['lieu', "Linge, équipements et meubles d'un lieu"], ['general', 'Tout']]
function FormInventaire({ articles, lieux, onClose, onFait }) {
  const [f, setF] = useState({ perimetre: 'emplacement', emplacement: String(lieux[0]?.id || ''), famille: '', articles: [], lieu: '', agents: [] }), [d, setD] = useState(null), [occupe, setOccupe] = useState(false), [cle] = useState(nouvelleCle)
  useEffect(() => { Promise.all([I.candidats(), W.familles.list(), W.biens.lieux()]).then(([a, b, c]) => setD({ agents: a.data, familles: b.data, lieux: c.data })).catch(e => { toast.error(messageErreur(e)); onClose() }) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const p = f.perimetre, pret = f.agents.length > 0 && (p === 'general' || (p === 'articles' ? f.articles.length > 0 : !!f[p]))
  const creer = async () => { setOccupe(true); try { const r = await I.creer({ ...f, cle }); toast.success(`${r.data.numero} est ouvert.`); onFait(r.data.id) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) } }
  return (
    <Fenetre titre="Nouvel inventaire" onClose={onClose} largeur={520} pied={<Btn genre="plein" disabled={occupe || !pret} onClick={creer} style={{ flex: 1 }}>Ouvrir l'inventaire</Btn>}>
      {!d ? <div role="status" className="ghx-doux">Chargement…</div> : <div style={{ display: 'grid', gap: 14 }}>
        <Champ label="Que faut-il compter ?"><select className="ghx-in" value={p} onChange={e => setF({ ...f, perimetre: e.target.value })}>{CHOIX.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ>
        {p === 'emplacement' && <Champ label="Emplacement"><select className="ghx-in" value={f.emplacement} onChange={e => setF({ ...f, emplacement: e.target.value })}>{lieux.map(l => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></Champ>}
        {p === 'famille' && <Champ label="Famille"><select className="ghx-in" value={f.famille} onChange={e => setF({ ...f, famille: e.target.value })}><option value="">Choisir…</option>{d.familles.map(l => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></Champ>}
        {p === 'lieu' && <Champ label="Lieu"><select className="ghx-in" value={f.lieu} onChange={e => setF({ ...f, lieu: e.target.value })}><option value="">Choisir…</option>{d.lieux.map(g => <optgroup key={g.groupe} label={g.groupe}>{g.lieux.map(l => <option key={l.valeur} value={l.valeur}>{l.nom}</option>)}</optgroup>)}</select></Champ>}
        {p === 'articles' && <div><h2 style={{ fontSize: 13, marginBottom: 6 }}>Articles ({f.articles.length})</h2><Cases liste={articles} choisis={f.articles} chercher onChange={x => setF({ ...f, articles: x })} /></div>}
        <div><h2 style={{ fontSize: 13, marginBottom: 6 }}>Qui compte ?</h2><Cases liste={d.agents} choisis={f.agents} onChange={x => setF({ ...f, agents: x })} /></div>
        <div className="ghx-doux">Le magasin reste ouvert pendant le comptage. La validation devra être faite par une personne qui n'a pas compté.</div></div>}
    </Fenetre>
  )
}

/** Une ligne à compter. La saisie part au serveur quand on quitte la case ou qu'on appuie sur Entrée. */
const Ligne = React.memo(function Ligne({ l, saisie, vise, onCompter }) {
  const [q, setQ] = useState(l.comptee ?? ''), [note, setNote] = useState(l.justification), [occupe, setOccupe] = useState(false), ref = useRef(null)
  useEffect(() => { setQ(l.comptee == null ? '' : String(l.comptee).replace('.', ',')); setNote(l.justification) }, [l])
  useEffect(() => { if (vise) { ref.current?.scrollIntoView({ block: 'center' }); ref.current?.querySelector('input')?.focus() } }, [vise])
  const n = enNombre(q), faux = q !== '' && (n === null || (!l.bien && !l.fractionnable && !Number.isInteger(n)))
  const envoyer = async d => { setOccupe(true); const ok = await onCompter(l, d); setOccupe(false); if (!ok) setQ(l.comptee == null ? '' : String(l.comptee).replace('.', ',')) }
  const quitter = () => { if (faux || occupe) return; const v = q === '' ? null : n; if (v !== l.comptee) envoyer({ quantite: v }) }
  return (
    <li ref={ref} style={{ padding: '11px 16px', borderTop: '1px solid #eceff6', background: vise ? C.marqueClair : undefined }}>
      <div style={{ display: 'flex', gap: '8px 12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{l.nom}</b> {!l.prevu && <Badge ton="bleu">Trouvé en plus</Badge>}{l.manquant && saisie && <Badge ton="ambre">Déclaré manquant</Badge>}
          <div className="ghx-doux ghx-num">{l.code}{l.lot && `, lot ${l.lot}`}{!l.prevu && l.bien && l.ou && `, sa fiche dit : ${l.ou}`}</div></div>
        {!saisie ? <div className="ghx-num" style={{ textAlign: 'right' }}>{l.comptee == null ? <span className="ghx-doux">Pas {l.bien ? 'contrôlé' : 'compté'}</span> : l.bien ? <Badge ton={l.comptee ? 'vert' : 'rouge'}>{l.comptee ? 'Présent' : 'Absent'}</Badge> : <><b>{nombre(l.comptee)}</b> {unite(l.comptee, l.unite)}</>}</div>
          : l.bien ? <div role="group" aria-label={`${l.nom} ${l.code}`} style={{ display: 'flex', gap: 6 }}><Btn petit disabled={occupe} aria-pressed={l.comptee === 1} onClick={() => envoyer({ quantite: 1 })}>Présent</Btn><Btn petit disabled={occupe} aria-pressed={l.comptee === 0} onClick={() => envoyer({ quantite: 0 })}>Absent</Btn></div>
            : <label style={{ display: 'flex', gap: 7, alignItems: 'center' }}><input className="ghx-in ghx-num" style={{ width: 92, textAlign: 'right' }} inputMode="decimal" aria-label={`Compté : ${l.nom}${l.lot ? `, lot ${l.lot}` : ''}, ${l.ou}`} aria-invalid={faux || undefined} placeholder="Compté" value={q} onChange={e => setQ(e.target.value)} onBlur={quitter} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} /><span className="ghx-doux" style={{ minWidth: 42 }}>{unite(2, l.unite)}</span></label>}
      </div>
      {faux && <div style={{ color: C.rouge, fontSize: 13, marginTop: 4 }}>Quantité invalide, pas enregistrée.</div>}
      {l.comptee != null && !!l.ecart && !l.bien && <div className="ghx-num" style={{ marginTop: 5, fontSize: 13.5, color: C.rouge }}>Écart {signe(l.ecart)} : {nombre(l.theorique)} attendu{l.theorique >= 2 ? 's' : ''}{l.valeur ? `, ${signe(l.valeur)} FCFA` : ''}</div>}
      {l.ecart === 0 && !l.bien && <div style={{ marginTop: 5, fontSize: 13.5, color: C.vert }}>Conforme</div>}
      {!!l.ecart && (saisie ? <input className="ghx-in" style={{ marginTop: 7 }} maxLength={250} aria-label={`Explication de l'écart : ${l.nom}`} placeholder="Explication (vous pourrez aussi en donner une pour tous à la fin)" value={note} onChange={e => setNote(e.target.value)} onBlur={() => note !== l.justification && envoyer({ justification: note })} /> : l.justification && <div className="ghx-doux" style={{ marginTop: 3 }}>{l.justification}</div>)}
      {!saisie && l.par && <div className="ghx-doux" style={{ marginTop: 3, fontSize: 12.5 }}>{l.par}{l.le && `, ${quand(l.le)}`}{l.nb_comptages > 1 && `, compté ${l.nb_comptages} fois`}{l.mouvement && `, corrigé par ${l.mouvement}`}</div>}
    </li>
  )
})

function Fiche({ id, articles, lieux, onClose, onChange }) {
  const [i, setI] = useState(null), [vue, setVue] = useState(null), [q, setQ] = useState(''), [vise, setVise] = useState(null), [mode, setMode] = useState(null), [t, setT] = useState(''), [scan, setScan] = useState(false), [ajout, setAjout] = useState(null), [occupe, setOccupe] = useState(false)
  const recu = d => { setI(d); setMode(null); setT('') }
  useEffect(() => { let vivant = true; I.get(id).then(r => { if (vivant) { recu(r.data); setVue(r.data.actions.includes('compter') ? 'reste' : r.data.bilan.ecarts ? 'ecarts' : 'tout') } }).catch(e => { if (vivant) { toast.error(messageErreur(e)); onClose() } }); return () => { vivant = false } }, [id])   // eslint-disable-line react-hooks/exhaustive-deps
  const integrer = r => setI(x => { const m = new Map(r.data.lignes.map(l => [l.id, l])), l = x.lignes.map(y => { const z = m.get(y.id); m.delete(y.id); return z || y }); return { ...x, lignes: [...l, ...m.values()], bilan: r.data.bilan } })
  const compter = useCallback(async (l, d) => { try { integrer(await I.agir(id, 'compter', { lignes: [{ id: l.id, ...d }] })); return true } catch (e) { toast.error(messageErreur(e)); return false } }, [id])
  // Une ligne comptée reste visible dans « À compter » jusqu'au prochain changement de vue : sinon elle disparaîtrait sous les doigts
  const [gardees, setGardees] = useState(() => new Set())
  const noter = useCallback(async (l, d) => { setGardees(s => new Set(s).add(l.id)); return compter(l, d) }, [compter])
  const lignes = useMemo(() => { if (!i) return []; const f = new Set(filtrerLignes(i.lignes, vue, q).map(l => l.id)); return i.lignes.filter(l => f.has(l.id) || (vue === 'reste' && gardees.has(l.id) && filtrerLignes([l], 'tout', q).length)) }, [i, vue, q, gardees])
  const [vus, suite] = useTranche(lignes, `${vue}|${q}|${vise || ''}`)
  if (!i) return <Fenetre panneau titre="Inventaire" onClose={onClose} largeur={640}><div role="status" className="ghx-doux">Chargement…</div></Fenetre>
  const peut = a => i.actions.includes(a), saisie = peut('compter'), b = i.bilan, restent = b.lignes - b.comptees, muets = i.lignes.filter(l => l.ecart && !l.justification).length
  const changer = v => { setVue(v); setGardees(new Set()); setVise(null) }
  const agir = async (a, d, message) => { setOccupe(true); try { const r = await I.agir(id, a, d); toast.success(message); recu(r.data); changer(r.data.bilan.ecarts ? 'ecarts' : 'tout'); onChange() } catch (e) { toast.error(messageErreur(e)) } setOccupe(false) }
  const lu = async code => {
    const l = lignesDuCode(i.lignes, code)
    if (l.length && !l[0].bien) { setScan(false); setVue('tout'); setQ(l[0].code); setVise((l.find(x => x.comptee == null) || l[0]).id); return null }
    if (l.length && l[0].comptee === 1) return { ok: true, message: `${l[0].nom} (${l[0].code}) : déjà vu.` }
    try { const r = await I.agir(id, 'ajouter', { code }), x = r.data.lignes[0]; integrer(r); setGardees(s => new Set(s).add(x.id)); if (!x.bien) { setScan(false); setVue('tout'); setQ(x.code); setVise(x.id); return null } return { ok: true, message: `${x.nom} (${x.code}) : présent.${x.prevu ? '' : ' Il n’était pas prévu ici.'}` } } catch (e) { return { ok: false, message: messageErreur(e) } }
  }
  const pied = mode ? <><Btn genre={mode === 'annuler' ? 'danger' : 'plein'} disabled={occupe || (!t.trim() && (mode !== 'soumettre' || muets > 0))} style={{ flex: 1 }} onClick={() => (mode === 'soumettre' ? agir('soumettre', { explication: t, incomplet: restent > 0 }, 'Comptage envoyé pour validation.') : agir(mode, { raison: t }, mode === 'annuler' ? 'Inventaire annulé.' : 'Renvoyé au comptage.'))}>{{ soumettre: 'Envoyer pour validation', annuler: "Annuler l'inventaire", renvoyer: 'Renvoyer au comptage' }[mode]}</Btn><Btn onClick={() => setMode(null)}>Retour</Btn></>
    : <>{peut('soumettre') && <Btn genre="plein" disabled={!b.comptees} onClick={() => setMode('soumettre')} style={{ flex: 1 }}>Terminer le comptage</Btn>}{peut('valider') && <Btn genre="plein" ico="coche" disabled={occupe} onClick={() => agir('valider', {}, 'Inventaire clôturé, stock corrigé.')} style={{ flex: 1 }}>Valider et corriger le stock</Btn>}{peut('renvoyer') && <Btn onClick={() => setMode('renvoyer')}>Faire recompter</Btn>}{peut('annuler') && <Btn genre="danger" onClick={() => setMode('annuler')}>Annuler</Btn>}</>
  return (
    <Fenetre panneau titre={`${i.numero}, ${i.nom}`} sous={`Ouvert par ${i.createur} le ${quand(i.date)}`} onClose={onClose} largeur={640} pied={i.actions.length ? pied : null}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><Badge ton={TON_INVENTAIRE[i.statut]}>{i.statut_label}</Badge><span className="ghx-doux">Chargés du comptage : {i.agents.map(a => a.nom).join(', ')}</span></div>
      <div className="ghx-num" style={{ marginTop: 10, color: C.texte }}><b>{nombre(b.comptees)}</b> sur {pluriel(b.lignes, 'ligne')}. <TexteBilan b={b} /></div>
      <div role="img" aria-label={`${b.comptees} lignes sur ${b.lignes}`} style={{ height: 7, borderRadius: 99, background: '#e6eaf5', marginTop: 7, overflow: 'hidden' }}><div style={{ width: '100%', height: '100%', background: C.marque, clipPath: `inset(0 ${100 - (b.lignes ? b.comptees / b.lignes : 0) * 100}% 0 0 round 99px)`, transition: 'clip-path .3s cubic-bezier(.23,1,.32,1)' }} /></div>
      {i.a_participe && <p style={{ margin: '12px 0 0', padding: '10px 12px', borderRadius: 9, background: C.ambreClair, color: C.ambre }}>Vous avez participé à ce comptage : une autre personne doit le valider.</p>}
      {mode && <div style={{ marginTop: 14 }}>{mode === 'soumettre' && restent > 0 && <p style={{ margin: '0 0 10px', color: C.ambre }}>{pluriel(restent, 'ligne')} pas encore comptée{restent > 1 ? 's' : ''}. Leur stock ne changera pas.</p>}
        <Champ label={mode === 'soumettre' ? (muets ? `Explication pour ${muets > 1 ? `les ${muets} écarts qui n'en ont pas` : "l'écart qui n'en a pas"}` : 'Remarque : tous les écarts sont déjà expliqués') : mode === 'annuler' ? 'Pourquoi annuler ?' : 'Que faut-il recompter ?'}>{mode === 'soumettre' && !muets ? <span className="ghx-doux">Rien à ajouter.</span> : <textarea className="ghx-in" rows={2} autoFocus maxLength={250} value={t} onChange={e => setT(e.target.value)} />}</Champ></div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>{saisie && <><Btn genre="plein" ico="chercher" onClick={() => setScan(true)}>Scanner</Btn>{i.perimetre !== 'lieu' && <Btn ico="plus" onClick={() => setAjout({ article: '', emplacement: '' })}>Article pas dans la liste</Btn>}</>}
        <Btn ico="export" onClick={() => telechargerExport('inventaires', 'xlsx', { inventaire: id })}>Excel</Btn><Btn ico="export" onClick={() => telechargerExport('inventaires', 'pdf', { inventaire: id })}>PDF</Btn></div>
      <div role="group" aria-label="Lignes affichées" style={{ display: 'flex', gap: 6, margin: '16px 0 8px', flexWrap: 'wrap' }}>{[['reste', `À compter (${restent})`], ['ecarts', `Écarts (${b.ecarts})`], ['tout', `Tout (${b.lignes})`]].map(([k, l]) => <Btn key={k} petit aria-pressed={vue === k} onClick={() => changer(k)}>{l}</Btn>)}</div>
      <input type="search" className="ghx-in" placeholder="Chercher un article, un code ou un lieu" aria-label="Chercher dans l'inventaire" value={q} onChange={e => { setQ(e.target.value); setVise(null) }} />
      <div style={{ margin: '4px -18px 0' }}>{!lignes.length ? <div className="ghx-doux" style={{ padding: '18px' }}>{q ? 'Rien ne correspond.' : vue === 'reste' ? 'Tout est compté.' : vue === 'ecarts' ? 'Aucun écart.' : ''}</div>
        : parLieu(vus).map(([lieu, l]) => <section key={lieu} aria-label={lieu}><h2 style={{ fontSize: 13, padding: '16px 18px 6px', color: C.doux }}>{lieu}</h2><ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{l.map(x => <Ligne key={x.id} l={x} saisie={saisie} vise={vise === x.id} onCompter={noter} />)}</ul></section>)}{suite}</div>
      <h2 style={{ fontSize: 14, margin: '22px 0 6px' }}>Historique</h2>
      {i.etapes.map((e, k) => <div key={k} style={{ padding: '6px 0', overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{ETAPES[e.action] || e.action}</b> <span className="ghx-doux">{e.par}, {quand(e.le)}</span>{e.detail && <div className="ghx-doux">{e.detail}</div>}</div>)}
      {scan && <Suspense fallback={null}><LecteurQR sous={i.nom} onCode={lu} onClose={() => setScan(false)} /></Suspense>}
      {ajout && <Fenetre titre="Article pas dans la liste" sous="Il y en a sur place, mais le stock n'en connaît pas ici" onClose={() => setAjout(null)} pied={<Btn genre="plein" disabled={occupe || !ajout.article} style={{ flex: 1 }} onClick={async () => { setOccupe(true); try { const r = await I.agir(id, 'ajouter', ajout); integrer(r); setVue('tout'); setQ(''); setAjout(null); setQ(r.data.lignes[0].code); setVise(r.data.lignes[0].id) } catch (e) { toast.error(messageErreur(e)) } setOccupe(false) }}>Ajouter à la liste</Btn>}>
        <div style={{ display: 'grid', gap: 12 }}><Champ label="Article"><select className="ghx-in" value={ajout.article} onChange={e => setAjout({ ...ajout, article: e.target.value })}><option value="">Choisir…</option>{articles.map(a => <option key={a.id} value={a.id}>{a.nom}</option>)}</select></Champ>
          {i.perimetre !== 'emplacement' && lieux.length > 1 && <Champ label="Où ?"><select className="ghx-in" value={ajout.emplacement} onChange={e => setAjout({ ...ajout, emplacement: e.target.value })}><option value="">Son emplacement habituel</option>{lieux.map(l => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></Champ>}</div></Fenetre>}
    </Fenetre>
  )
}

export default function Inventaires({ droits, articles, lieux, inventaire, version, onOuvrir, onChange }) {
  const [l, setL] = useState(null), [creer, setCreer] = useState(false)
  const charger = useCallback(() => I.list().then(r => setL(r.data)).catch(e => { toast.error(messageErreur(e)); setL([]) }), [])
  useEffect(() => { charger() }, [charger, version])
  const groupes = l && [['En cours', l.filter(i => ['en_cours', 'a_valider'].includes(i.statut))], ['Terminés', l.filter(i => ['cloture', 'annule'].includes(i.statut))]].filter(([, x]) => x.length)
  return (
    <>
      {droits.has('gerer') && <div style={{ marginBottom: 14 }}><Btn genre="plein" ico="plus" onClick={() => setCreer(true)}>Nouvel inventaire</Btn></div>}
      {!l ? <div role="status" className="ghx-doux">Chargement…</div> : !l.length ? <section className="ghx-carte" style={{ textAlign: 'center', padding: '40px 20px' }}><h2>Aucun inventaire</h2><p style={{ color: C.texte, margin: '6px auto 0', maxWidth: 440 }}>Comptez un emplacement, une famille ou une chambre, puis comparez avec le stock enregistré.</p></section>
        : groupes.map(([titre, x]) => <section key={titre} className="ghx-carte" style={{ padding: 0, marginBottom: 14 }} aria-label={titre}><h2 style={{ fontSize: 15, padding: '14px 16px' }}>{titre}</h2><ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{x.map(i => (
          <li key={i.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', alignItems: 'center', padding: '13px 16px', borderTop: '1px solid #eceff6' }}>
            <span style={{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ display: 'block', fontWeight: 600 }}>{i.nom}</b><span className="ghx-doux ghx-num">{i.numero}, {quand(i.cloture_le || i.date)}. {i.bilan.comptees} sur {pluriel(i.bilan.lignes, 'ligne')}. {i.bilan.comptees > 0 && <TexteBilan b={i.bilan} />}</span></span>
            <Badge ton={TON_INVENTAIRE[i.statut]}>{i.statut_label}</Badge><Btn petit genre={i.a_faire || i.actions.includes('valider') ? 'plein' : undefined} onClick={() => onOuvrir(i.id)}>{i.a_faire ? 'Compter' : i.actions.includes('valider') ? 'Examiner' : 'Ouvrir'}</Btn></li>))}</ul></section>)}
      {creer && <FormInventaire articles={articles} lieux={lieux} onClose={() => setCreer(false)} onFait={id => { setCreer(false); charger(); onOuvrir(id) }} />}
      {inventaire && <Fiche key={inventaire} id={inventaire} articles={articles} lieux={lieux} onClose={() => { onOuvrir(); charger() }} onChange={() => { charger(); onChange() }} />}
    </>
  )
}
