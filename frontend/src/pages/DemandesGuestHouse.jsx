// Demandes de l'espace Guest House (étape 6 du plan, 23/12/2026) : chercher, trier, filtrer, ouvrir le détail et décider.
// Liste : guesthouse/demandes_liste.py. Les décisions passent par les mêmes adresses et les mêmes règles que l'écran du camp (Demandes.jsx).
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { demandes as demandesAPI, guesthouseAPI } from '../api'
import { CorpsHistorique } from '../components/guesthouse/SuiviDemande'
import { FenetreLoger, FenetreRefus } from '../components/guesthouse/TraiterDemande'
import { Badge, Btn, C, Champ, Fenetre, messageErreur, STYLE_GH, useEtroit, useTranche } from '../components/guesthouse/ui'
import { useSurPulse } from '../hooks/useSurPulse'
import { libelleMotif } from '../hooks/useMotifsMobilite'
import { useStore } from '../store'
import { confirmDialog, toast } from '../toast'
import { aLoger, compter, ETATS, OUVERTES, filtrer, TRIS } from '../utils/demandesGH'
import { estSuperAdmin } from '../utils/espace'

const jour = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const court = d => (d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '')
const periode = (a, b) => (a && b && a !== b ? `${jour(a)} au ${jour(b)}` : jour(a || b))
const aujourdhui = () => new Date().toLocaleDateString('en-CA')      // AAAA-MM-JJ, heure locale
const TON = { en_attente: 'ambre', proposition: 'bleu', acceptee: 'bleu', validee: 'vert', rejetee: 'rouge', annulee: 'gris' }
const STATUT = { en_attente: 'En attente', proposition: 'Proposition envoyée', acceptee: 'Proposition acceptée', validee: 'Validée', rejetee: 'Refusée', annulee: 'Annulée' }
const TYPES = { voyage: 'Voyage', reservation_residence: 'Hébergement', maintenance: 'Maintenance' }
const Statut = ({ d }) => <Badge ton={TON[d.statut]}>{STATUT[d.statut] || d.statut_label}</Badge>
const trajet = d => (d.origine || d.destination ? `${d.origine || 'Départ non précisé'} → ${d.destination || 'destination non précisée'}` : '')
const versLoger = d => ({ id: d.id, nom: d.nom, transit: d.transit, date_debut: d.logement.debut, date_fin: d.logement.fin })

const STYLE = `
.dg-filtres { display: grid; grid-template-columns: minmax(220px, 1fr) repeat(3, minmax(130px, max-content)); gap: 8px; margin-bottom: 12px; }
.dg-ouvrir { border: 0; background: none; padding: 0; font: inherit; font-weight: 700; color: ${C.encre}; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
.dg-carte { display: grid; gap: 6px; width: 100%; text-align: left; border: 0; border-top: 1px solid #eceff6; background: none; padding: 13px 2px; font: inherit; color: inherit; cursor: pointer; }
li:first-child > .dg-carte { border-top: 0; }
.dg-dl { display: grid; grid-template-columns: minmax(0, 130px) minmax(0, 1fr); gap: 7px 14px; margin: 0; font-size: 14px; }
.dg-dl dt { color: ${C.doux}; } .dg-dl dd { margin: 0; overflow-wrap: anywhere; }
@media (max-width: 1023px) { .dg-filtres { grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); } .dg-filtres > :first-child { grid-column: 1 / -1; } }
@media (hover: hover) and (pointer: fine) { .dg-ligne { cursor: pointer; } .dg-ouvrir:hover { text-decoration: underline; } }
`

const Logement = ({ d }) => (!d.logement ? <span className="ghx-doux">{d.type_demande === 'voyage' && !d.transit ? 'Non demandé' : ''}</span>
  : <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>{aLoger(d) ? <Badge ton="rouge">À loger</Badge> : <span style={{ overflowWrap: 'anywhere' }}>{d.logement.libelle}</span>}{d.ecart && <Badge ton="ambre">Dates à revoir</Badge>}</span>)

export default function DemandesGuestHouse() {
  const { user } = useStore(), superAdmin = estSuperAdmin(user), etroit = useEtroit(1199)
  const [params, setParams] = useSearchParams(), cible = params.get('demande')
  const [data, setData] = useState(null), [panne, setPanne] = useState(false)
  const [f, setF] = useState({ q: '', etat: 'traiter', type: '', site: '', tri: 'recentes' }), poser = (k, v) => setF(x => ({ ...x, [k]: v }))
  const [seule, setSeule] = useState(null)
  const charger = useCallback(() => guesthouseAPI.demandes().then(r => { setData(r.data); setPanne(false) }).catch(() => setPanne(true)), [])
  useEffect(() => { charger() }, [charger])
  useSurPulse(['demandes'], charger)
  const ouvrir = id => setParams({ demande: id }), fermer = useCallback(() => setParams({}, { replace: true }), [setParams])
  const liste = data?.demandes, trouvee = cible && liste?.find(d => String(d.id) === cible), ouverte = trouvee || (seule && String(seule.id) === cible ? seule : null)
  // Lien d'une notification vers une demande absente de la liste (hébergement au camp, demande ancienne…)
  useEffect(() => {
    if (!cible || !liste || trouvee) return
    let vivant = true
    guesthouseAPI.demandes(cible).then(r => vivant && setSeule(r.data.demandes[0])).catch(e => { if (vivant) { toast.error(messageErreur(e)); fermer() } })
    return () => { vivant = false }
  }, [cible, liste, trouvee, fermer])
  const nb = useMemo(() => compter(liste || [], superAdmin), [liste, superAdmin])
  const sites = useMemo(() => [...new Set((liste || []).map(d => d.site).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')), [liste])
  const vues = useMemo(() => filtrer(liste || [], f, superAdmin, aujourdhui()), [liste, f, superAdmin])
  const [affichees, fin] = useTranche(vues, JSON.stringify(f))
  const filtre = f.q || f.type || f.site

  return (
    <div className="ghx"><style>{STYLE_GH + STYLE}</style>
      <header style={{ marginBottom: 16 }}><h1>Demandes</h1><div className="ghx-doux" style={{ marginTop: 3 }}>Voyages des expatriés et hébergements à la Guest House</div></header>
      <div role="group" aria-label="Filtrer par état" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {ETATS.map(([k, t]) => <Btn key={k} petit aria-pressed={f.etat === k} onClick={() => poser('etat', k)}>{t}{liste && <span className="ghx-num" style={{ color: C.doux }}>{nb[k]}</span>}</Btn>)}</div>
      <div className="dg-filtres">
        <input className="ghx-in" type="search" value={f.q} onChange={e => poser('q', e.target.value)} placeholder="Nom, société, vol, ville, chambre…" aria-label="Chercher une demande" />
        <select className="ghx-in" aria-label="Type de demande" value={f.type} onChange={e => poser('type', e.target.value)}><option value="">Tous les types</option><option value="voyage">Voyages</option><option value="reservation_residence">Hébergements</option></select>
        {sites.length > 0 && <select className="ghx-in" aria-label="Site d'origine" value={f.site} onChange={e => poser('site', e.target.value)}><option value="">Tous les sites</option>{sites.map(s => <option key={s}>{s}</option>)}</select>}
        <select className="ghx-in" aria-label="Trier" value={f.tri} onChange={e => poser('tri', e.target.value)}>{TRIS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      </div>
      {panne && <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf', marginBottom: 12 }}><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>Les demandes n'ont pas pu être chargées.</span><Btn petit onClick={charger}>Réessayer</Btn></div>}
      {!liste ? !panne && <div role="status" className="ghx-doux">Chargement…</div> : !vues.length ? (
        <div className="ghx-carte" style={{ display: 'grid', gap: 10, justifyItems: 'start' }}>{filtre ? 'Aucune demande ne correspond.' : f.etat === 'traiter' ? 'Rien à traiter.' : liste.length ? 'Aucune demande dans cette liste.' : 'Aucune demande pour le moment.'}
          {(filtre || f.etat) && liste.length > 0 && <Btn petit onClick={() => setF({ ...f, q: '', type: '', site: '', etat: '' })}>Voir toutes les demandes</Btn>}</div>
      ) : etroit ? (
        <ul className="ghx-carte" style={{ listStyle: 'none', margin: 0, paddingTop: 4, paddingBottom: 4 }}>{affichees.map(d => (
          <li key={d.id}><button type="button" className="dg-carte" onClick={() => ouvrir(d.id)}>
            <span style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{d.nom}</b><Statut d={d} /></span>
            <span>{[TYPES[d.type_demande], trajet(d)].filter(Boolean).join(', ')}</span>
            <span className="ghx-doux ghx-num">{periode(d.debut, d.fin) || 'Sans date'}, envoyée le {court(d.creee)}</span>
            {d.logement && <Logement d={d} />}</button></li>))}</ul>
      ) : (
        <div className="ghx-carte" style={{ padding: 0, overflow: 'hidden' }}><table className="ghx-table"><thead><tr><th scope="col">Personne</th><th scope="col">Demande</th><th scope="col">Dates</th><th scope="col">Logement</th><th scope="col">Statut</th><th scope="col">Envoyée</th></tr></thead>
          <tbody>{affichees.map(d => (
            <tr key={d.id} className="ghx-ligne dg-ligne" onClick={() => ouvrir(d.id)}>
              <td><button type="button" className="dg-ouvrir" onClick={e => { e.stopPropagation(); ouvrir(d.id) }}>{d.nom}</button><div className="ghx-doux">{[d.societe, d.pays, d.site].filter(Boolean).join(', ')}</div></td>
              <td>{TYPES[d.type_demande]}<div className="ghx-doux">{trajet(d)}</div></td><td className="ghx-num">{periode(d.debut, d.fin) || <span className="ghx-doux">Sans date</span>}</td>
              <td><Logement d={d} /></td><td><Statut d={d} /></td><td className="ghx-num ghx-doux" style={{ whiteSpace: 'nowrap' }}>{court(d.creee)}</td></tr>))}</tbody></table></div>
      )}
      {fin}
      {data && data.total > data.demandes.length && <p className="ghx-doux">Les {data.demandes.length} demandes les plus récentes sur {data.total}, celles en cours d'abord.</p>}
      {ouverte && <Detail key={ouverte.id} d={ouverte} superAdmin={superAdmin} onClose={fermer} onFait={() => { setSeule(null); charger() }} />}
    </div>
  )
}

function Detail({ d, superAdmin, onClose, onFait }) {
  const naviguer = useNavigate(), changerEspace = useStore(s => s.setEspace)
  const [fenetre, setFenetre] = useState(null), [version, setVersion] = useState(0)
  const camp = d.camp, attente = ['en_attente', 'acceptee'].includes(d.statut), voyage = d.type_demande === 'voyage'
  const fait = () => { setFenetre(null); setVersion(v => v + 1); onFait() }
  const supprimer = async () => {
    if (!await confirmDialog(`Supprimer définitivement la demande de ${d.nom} ? Son historique disparaît aussi.`)) return
    try { await demandesAPI.delete(d.id); toast.success('Demande supprimée.'); onClose(); onFait() } catch (e) { toast.error(messageErreur(e)) }
  }
  const infos = [
    ['Trajet', trajet(d)], [voyage ? 'Départ et retour' : 'Dates', periode(d.debut, d.fin)], ['Motif', libelleMotif(d.motif)], ['Vol', d.vol],
    ['Logement', d.logement && !aLoger(d) ? [d.logement.libelle, periode(d.logement.debut, d.logement.fin)].filter(Boolean).join(', ') : ''],
    ['À loger', aLoger(d) ? periode(d.logement.debut, d.logement.fin) : ''], ['Voyage', d.voyage ? `${d.voyage.statut_label}, ${jour(d.voyage.date)}` : ''],
    ['Message', d.message], ['Réponse', d.reponse ? `${d.reponse}${d.traite_par ? ` (${d.traite_par})` : ''}` : ''], ['Envoyée le', new Date(d.creee).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })],
  ].filter(([, v]) => v)
  const boutons = camp ? superAdmin && <Btn genre="plein" onClick={() => { changerEspace('camp'); naviguer(`/demandes?demande=${d.id}`) }}>Ouvrir dans l'espace Camp</Btn> : <>
    {aLoger(d) && <Btn genre="plein" ico="lit" onClick={() => setFenetre('loger')}>Loger</Btn>}
    {superAdmin && voyage && attente && <Btn genre={aLoger(d) ? undefined : 'plein'} onClick={() => setFenetre('valider')}>Valider le voyage</Btn>}
    {superAdmin && voyage && attente && <Btn onClick={() => setFenetre('proposer')}>Proposer autre chose</Btn>}
    {(voyage ? superAdmin && attente : d.expatrie && OUVERTES.includes(d.statut)) && <Btn genre="danger" onClick={() => setFenetre(voyage ? 'rejeter' : 'refus')}>Refuser</Btn>}
    {superAdmin && <Btn genre="lien" style={{ color: C.rouge, marginLeft: 'auto' }} onClick={supprimer}>Supprimer</Btn>}</>
  const attendu = d.statut === 'proposition' ? 'La personne doit répondre à la proposition.' : d.statut === 'acceptee' && superAdmin && !camp ? 'La personne a accepté la proposition. Il reste à valider.' : camp ? "Cette demande relève de l'administration du camp." : voyage && attente && !superAdmin ? "Le voyage lui-même est validé par l'administration du camp." : ''
  return (
    <>
      <Fenetre panneau largeur={580} titre={d.nom} sous={[d.societe, d.pays, d.site].filter(Boolean).join(', ')} onClose={onClose} pied={boutons || undefined}>
        <div className="ghx" style={{ padding: 0, background: 'none' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}><Badge ton="marque">{TYPES[d.type_demande] || d.type_label}</Badge><Statut d={d} />
            {d.personnel && d.expatrie && <Btn petit genre="lien" style={{ marginLeft: 'auto' }} onClick={() => naviguer(`/expatries/${d.personnel}`)}>Voir la fiche</Btn>}</div>
          {attendu && <p style={{ background: C.fond, borderRadius: 9, padding: '10px 12px', margin: '0 0 14px' }}>{attendu}</p>}
          <dl className="dg-dl">{infos.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd style={k === 'Message' || k === 'Réponse' ? { whiteSpace: 'pre-line' } : undefined}>{v}</dd></React.Fragment>)}</dl>
          <h3 style={{ fontSize: 15, margin: '24px 0 8px' }}>Historique</h3>
          <CorpsHistorique key={`${version}${d.statut}`} demande={d} onChange={onFait} />
        </div>
      </Fenetre>
      {fenetre === 'loger' && <FenetreLoger demande={versLoger(d)} onClose={() => setFenetre(null)} onFait={fait} />}
      {fenetre === 'refus' && <FenetreRefus demande={d} onClose={() => setFenetre(null)} onFait={fait} />}
      {['valider', 'proposer', 'rejeter'].includes(fenetre) && <Decision d={d} action={fenetre} onClose={() => setFenetre(null)} onFait={fait} />}
    </>
  )
}

const DECISION = {
  valider: { titre: 'Valider le voyage de', bouton: 'Valider le voyage', genre: 'plein', label: 'Message pour la personne (facultatif)', ok: 'Voyage validé, la personne est prévenue.', aide: 'Le voyage est créé dans le Centre de mobilité.' },
  proposer: { titre: 'Proposer autre chose à', bouton: 'Envoyer la proposition', genre: 'plein', label: 'Votre proposition', ok: 'Proposition envoyée.', requis: true },
  rejeter: { titre: 'Refuser le voyage de', bouton: 'Refuser le voyage', genre: 'danger', label: 'Motif, transmis à la personne', ok: 'Voyage refusé, la personne est prévenue.', requis: true },
}
function Decision({ d, action, onClose, onFait }) {
  const x = DECISION[action], [texte, setTexte] = useState(''), [occupe, setOccupe] = useState(false)
  const [dates, setDates] = useState({ date_debut_souhaitee: d.debut || '', date_fin_souhaitee: d.fin || '' }), convenir = action === 'valider' && d.statut === 'acceptee'
  const envoyer = async forcer => {
    setOccupe(true)
    try {
      // Proposition acceptée : les dates convenues remplacent celles de la demande avant de valider
      if (convenir && (dates.date_debut_souhaitee !== (d.debut || '') || dates.date_fin_souhaitee !== (d.fin || ''))) await demandesAPI.update(d.id, { date_debut_souhaitee: dates.date_debut_souhaitee || null, date_fin_souhaitee: dates.date_fin_souhaitee || null, ...(forcer ? { forcer_jour: true } : {}) })
      const r = await demandesAPI[action](d.id, { ...(texte.trim() ? { commentaire: texte.trim() } : {}), ...(forcer ? { forcer_jour: true } : {}) })
      // Le serveur valide la demande même quand le voyage n'a pas pu être créé, et le dit dans sa réponse
      if (/⚠️/.test(r.data?.commentaire_admin || '')) toast.error(r.data.commentaire_admin.slice(r.data.commentaire_admin.indexOf('⚠️') + 2).trim()); else toast.success(x.ok)
      onFait()
    } catch (e) {
      const r = e?.response?.data
      if (!forcer && r?.code === 'jour_non_autorise' && r.forcable && await confirmDialog(`${r.error}\n\nValider quand même ?`)) return envoyer(true)
      if (!(r?.code === 'jour_non_autorise' && r.forcable)) toast.error(messageErreur(e))
      setOccupe(false)
    }
  }
  return (
    <Fenetre titre={`${x.titre} ${d.nom}`} sous={[trajet(d), periode(d.debut, d.fin)].filter(Boolean).join(', ')} onClose={onClose} largeur={460}
      pied={<><Btn genre={x.genre} disabled={occupe || (x.requis && !texte.trim())} onClick={() => envoyer(false)} style={{ flex: 1 }}>{x.bouton}</Btn><Btn onClick={onClose}>Annuler</Btn></>}>
      {convenir && <><p style={{ background: C.bleuClair, borderRadius: 9, padding: '10px 12px', margin: '0 0 12px', whiteSpace: 'pre-line' }}><b>Proposition acceptée :</b> {d.reponse || 'sans texte'}</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 12 }}>{[['date_debut_souhaitee', 'Départ convenu'], ['date_fin_souhaitee', 'Retour convenu']].map(([k, l]) => <Champ key={k} label={l}><input type="date" className="ghx-in" value={dates[k]} onChange={e => setDates(v => ({ ...v, [k]: e.target.value }))} /></Champ>)}</div></>}
      <Champ label={x.label}><textarea className="ghx-in" rows={3} value={texte} onChange={e => setTexte(e.target.value)} /></Champ>
      {x.aide && <p className="ghx-doux" style={{ margin: '10px 0 0' }}>{x.aide}</p>}
    </Fenetre>
  )
}
