// 🏨 Guest House (15/12/2026) — extension de SITELIFE, pas une autre application.
// Supervision (voyages / hébergements des expatriés, préparatifs), jumeau numérique 3D, administration
// métier (niveaux, appartements, pièces, séjours), modélisation géométrique (plan) et SIG.
// Données : backend/guesthouse/ (+ demandes et voyages existants). Rien d'inventé.
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import AccesResident from '../components/guesthouse/AccesResident'
import { useStore } from '../store'
import { accesGuestHouse } from '../constants/roleNav'
import { guesthouseAPI } from '../api'
import { useNavigate } from 'react-router-dom'
import { toast, confirmDialog } from '../toast'
import { COULEURS_ETAT, LIBELLES_ETAT } from '../utils/guestHouse3d'
import FicheEspace from '../components/guesthouse/FicheEspace'
import { avecAccord, BoutonsSejour, TYPE_COURT } from '../components/guesthouse/Sejour'
import ImportTableau from '../components/ImportTableau'
import { useIsMobile } from '../hooks/useIsMobile'
import { VERS, suiteDepart, etatChambre, jourLocal } from '../utils/occupationGH'

const Vue3D = lazy(() => import('../components/guesthouse/Vue3DGuestHouse'))
const MaquetteGH = lazy(() => import('../components/guesthouse/MaquetteGuestHouse'))
const PlanEditeur = lazy(() => import('../components/guesthouse/PlanEditeur'))
const SitesOrigine = lazy(() => import('../components/guesthouse/SitesOrigine'))
const GuestHouses = lazy(() => import('../components/guesthouse/GuestHouses'))
const Reglages = lazy(() => import('../components/guesthouse/Reglages'))
const StructureGH = lazy(() => import('../components/guesthouse/StructureGH'))
const AttribuerChambre = lazy(() => import('../components/guesthouse/AttribuerChambre'))
const Hotels = lazy(() => import('../components/guesthouse/Hotels'))
const CarteGuestHouse = lazy(() => import('../components/guesthouse/CarteGuestHouse'))

const attente = <div role="status" style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>⏳ Chargement…</div>
export const inp = { padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, width: '100%', boxSizing: 'border-box', background: '#fff' }
const carte = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 14 }
const btn = (fond = '#1e3a8a', texte = '#fff') => ({ padding: '8px 13px', borderRadius: 9, border: fond === '#fff' ? '1px solid #cbd5e1' : 'none', background: fond, color: texte, fontWeight: 700, fontSize: 13, cursor: 'pointer', transition: 'background-color .15s ease-out, transform .1s ease-out' })
export const fmtJ = d => d ? new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short' }) : '—'
export const fmtH = d => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
export const erreur = e => {
  const d = e?.response?.data
  if (!d) return 'Action impossible.'
  if (typeof d === 'string') return d
  if (d.error || d.detail) return d.error || d.detail
  const k = Object.keys(d)[0]
  return k ? `${k === 'non_field_errors' ? '' : k + ' : '}${[].concat(d[k])[0]}` : 'Action impossible.'
}

// Styles de la page (ui-ux-pro-max, 16/12/2026) : anneau de focus visible au clavier, survol seulement
// avec une souris, cibles tactiles ≥ 44 px au doigt, aucune animation si l'utilisateur les réduit.
export const STYLES_PAGE = `
.gh-page button:not(:disabled), .gh-page select, .gh-page label:has(input) { cursor: pointer; }
.gh-page button:focus-visible, .gh-page select:focus-visible, .gh-page input:focus-visible, .gh-page textarea:focus-visible,
.gh-page [role=dialog] :focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.gh-page input:focus, .gh-page textarea:focus, .gh-page select:focus { border-color: #2563eb; }
.gh-page button:disabled { cursor: not-allowed; }
@media (hover: hover) and (pointer: fine) {
  .gh-page button:not(:disabled):hover { filter: brightness(.94); }
  .gh-page .gh-tuile:not(:disabled):hover { border-color: #93c5fd; box-shadow: 0 4px 14px rgba(15,23,42,.08); filter: none; }
  .gh-page .gh-onglet[aria-selected=false]:hover { background-color: #eef2ff; filter: none; }
}
@media (pointer: coarse) {
  .gh-page button, .gh-page select, .gh-page input:not([type=checkbox]):not([type=radio]):not([type=range]) { min-height: 44px; }
  .gh-page input, .gh-page select, .gh-page textarea { font-size: 16px !important; }
  .gh-page .gh-x { width: 44px !important; height: 44px !important; }
}
.gh-parties { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin-bottom: 14px; border-bottom: 1px solid #dfe3ee; }
.gh-parties button { flex-shrink: 0; min-height: 44px; padding: 0 14px; border: 0; border-bottom: 3px solid transparent; background: none; color: #36405c; font: 600 14px 'IBM Plex Sans', sans-serif; }
.gh-parties button[aria-current] { color: #33408b; border-bottom-color: #33408b; }
.gh-page .gh-3d-grille { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
/* Titre du rapport : la règle globale des titres le rendait foncé sur fond foncé */
.gh-page .gh-rapport :is(h1, h2):not([style*="color:"]) { color: inherit; }
.gh-page .gh-niveaux { display: flex; flex-direction: column; gap: 6px; }
/* Réglages 3D : sur une ligne qui défile au doigt sur téléphone (la vue 3D reste visible), sur plusieurs lignes ailleurs */
.gh-page .gh-reglages { flex-wrap: wrap; }
.gh-page .gh-reglages > * { flex-shrink: 0; }
@media (max-width: 699px) {
  .gh-page .gh-reglages { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .gh-page .gh-reglages label { min-width: 240px; }
  .gh-page .gh-long { display: none; }
}
@media (min-width: 1100px) { .gh-page .gh-3d-grille { grid-template-columns: minmax(0, 1fr) 260px; align-items: start; } }
@media (max-width: 1099px) { .gh-page .gh-niveaux { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr)); } }
@media (prefers-reduced-motion: reduce) { .gh-page * { transition: none !important; scroll-behavior: auto !important; } }
`
// Fenêtre modale : Échap ferme, focus placé dans la fenêtre à l'ouverture
export function Fenetre({ titre, onClose, largeur = 440, children }) {
  const id = React.useId()
  const ref = React.useRef(null)
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    ref.current?.querySelector('select, textarea, input, button')?.focus()
    return () => window.removeEventListener('keydown', k)
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} onClick={e => e.stopPropagation()}
        style={{ background: '#fff', borderRadius: 16, padding: 18, width: `min(${largeur}px, 100%)`, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 50px rgba(15,23,42,.25)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <h2 id={id} style={{ margin: 0, fontSize: 16, color: '#0f172a', flex: 1 }}>{titre}</h2>
          <button type="button" className="gh-x" onClick={onClose} aria-label="Fermer" style={{ border: 'none', background: '#f1f5f9', color: '#334155', borderRadius: 10, width: 36, height: 36, flexShrink: 0, fontSize: 16, lineHeight: 1 }}>✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}

// Synthèse des chambres (données réelles de la maquette : une personne par chambre)
export function syntheseChambres(maquette) {
  const c = { total: 0, occupe: 0, reserve: 0, disponible: 0, indisponible: 0 }, jour = jourLocal()
  ;(maquette?.niveaux || []).forEach(n => n.appartements.forEach(a => (a.pieces || []).forEach(p => {
    if (!p.est_chambre) return
    const e = etatChambre(p, jour)
    c.total += 1; c[e === 'verifier' ? 'occupe' : e] += 1
  })))
  return c
}

// Chargement partagé : page Guest House (3D + carte) et Paramétrage (Administration / Modélisation)
export function useDonneesGuestHouse(autorise) {
  const [batiments, setBatiments] = useState(null)
  const [bId, setBId] = useState(null)
  const [maquette, setMaquette] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const chargerBatiments = useCallback(() => guesthouseAPI.batiments.list().then(r => {
    const l = r.data.results || r.data
    setBatiments(l)
    setBId(id => (id && l.some(b => b.id === id)) ? id : l[0]?.id ?? null)
    setErreurChargement(null)
  }).catch(e => {
    // Ne JAMAIS confondre « serveur en panne / pas à jour » avec « aucun bâtiment » (15/12/2026).
    setErreurChargement(e?.response ? `Le serveur a répondu ${e.response.status}${e.response.status === 404 ? " : le module Guest House n'est pas encore installé sur le serveur (mise en ligne + migrations)." : '.'}` : 'Serveur injoignable (connexion ?).')
    setBatiments(null)
  }), [])
  const chargerMaquette = useCallback(() => {
    if (!bId) { setMaquette(null); return }
    guesthouseAPI.batiments.maquette(bId).then(r => setMaquette(r.data)).catch(e => toast.error(erreur(e)))
  }, [bId])
  useEffect(() => { if (autorise) chargerBatiments() }, [autorise, chargerBatiments])
  useEffect(() => { chargerMaquette() }, [chargerMaquette])
  return { batiments, bId, setBId, maquette, erreurChargement, chargerBatiments, chargerMaquette, batiment: batiments?.find(b => b.id === bId) }
}

function ErreurChargement({ texte, onReessayer }) {
  return (
    <div style={{ ...carte, borderColor: '#fecaca', background: '#fff1f2' }}>
      <b style={{ color: '#b91c1c' }}>⚠️ Impossible de charger la Guest House.</b>
      <div style={{ fontSize: 13, color: '#7f1d1d', margin: '6px 0 10px' }}>{texte}</div>
      <button type="button" onClick={onReessayer} style={btn('#b91c1c')}>↻ Réessayer</button>
    </div>
  )
}

// Les 3 types de résidents de la Guest House (réunion du 17/12/2026) — simple classement, aucune règle de durée
export const TYPES_RESIDENT = [['transitoire', 'Résident transitoire'], ['semi_resident', 'Semi-résident'], ['permanent', 'Résident permanent']]
const libelleType = c => (TYPES_RESIDENT.find(([k]) => k === c) || [])[1] || ''
/** Où la personne va ensuite, et à quelle heure elle part : la Guest House est un lieu de transit (23/12/2026). */
function SuiteDepart({ r, modifier, style, sansTitre }) {
  const [h, setH] = useState(r.heure_depart || '')
  useEffect(() => { setH(r.heure_depart || '') }, [r.heure_depart])
  const lab = { fontSize: 12, display: 'grid', gap: 3 }
  return (
    <>
      <label style={lab}>{!sansTitre && 'Repart vers'}<select value={r.vers} aria-label={`Direction de ${r.occupant}`} onChange={e => modifier(r, 'vers', e.target.value)} style={{ ...inp, ...style }}><option value="">Vers…</option>{VERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label style={lab}>{!sansTitre && 'Heure de départ'}<input type="time" aria-label={`Heure de départ de ${r.occupant}`} value={h} onChange={e => setH(e.target.value)} onBlur={() => h !== (r.heure_depart || '') && modifier(r, 'heure_depart', h)} style={{ ...inp, ...style }} /></label>
    </>
  )
}
export function ChoixTypeResident({ valeur, onChange, style }) {
  return (
    <label style={{ fontSize: 12, display: 'grid', gap: 3, ...style }}>Type de résident
      <select value={valeur || ''} onChange={e => onChange(e.target.value)} style={inp}>
        <option value="">— Non précisé —</option>
        {TYPES_RESIDENT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  )
}

const ligne = { padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }
const titreSection = { fontSize: 15, fontWeight: 800, color: '#0f172a', margin: '22px 0 10px', display: 'flex', alignItems: 'center', gap: 8 }

// Page Guest House (16/12/2026, Edgar : « Carte SIG et Bâtiment 3D sur la même page, je ne veux pas de
// bouton ») : jumeau numérique = maquette 3D puis plan de situation, l'un sous l'autre, sans onglets.
// Administration et Modélisation sont dans Paramétrage (ParametrageGuestHouse ci-dessous).
export default function GuestHouse() {
  const { user } = useStore()
  const navigate = useNavigate()
  const autorise = accesGuestHouse(user)
  const d = useDonneesGuestHouse(autorise)
  const { batiments, bId, setBId, maquette, erreurChargement, chargerBatiments, chargerMaquette, batiment } = d
  const [fiche, setFiche] = useState(null)
  const [entree, setEntree] = useState(null)   // « Entrer dans l'appartement » depuis une fiche
  const versAdministration = () => navigate('/parametrage?onglet=gh-admin')
  // Maquette et situation sur la même ligne (Edgar, 24/12/2026) ; l'une sous l'autre quand la largeur ne suffit pas
  const cote = !useIsMobile(1200)
  const situation = batiment && (
    <section key="situation" aria-labelledby="gh-titre-carte" id="gh-carte" className={cote ? 'ghx-carte' : undefined} style={cote ? { display: 'flex', flexDirection: 'column', minWidth: 0 } : undefined}>
      <h2 id="gh-titre-carte" style={cote ? { minHeight: 34, marginBottom: 12, display: 'flex', alignItems: 'center' } : titreSection}>Situation</h2>
      <Suspense fallback={attente}>
        <CarteGuestHouse key={batiment.id + JSON.stringify(batiment.emprise_geojson)} batiment={batiment} onPlacer={versAdministration} remplir={cote} />
      </Suspense>
    </section>)

  if (!autorise) {
    return <div style={{ padding: 24 }}><div style={carte}>🔒 Module réservé au Super Admin et à l'Admin Guest House.</div></div>
  }

  return (
    <div className="gh-page" style={{ padding: '16px 16px 40px', maxWidth: 1400, margin: '0 auto' }}>
      <style>{STYLES_PAGE}</style>
      <EnTete batiment={batiment} batiments={batiments} bId={bId} setBId={setBId} maquette={maquette} />
      {erreurChargement && <ErreurChargement texte={erreurChargement} onReessayer={chargerBatiments} />}
      {!erreurChargement && batiments === null && attente}
      {batiments && !batiment && (
        <div style={{ ...carte, maxWidth: 560 }}>
          <b>🏢 Aucun bâtiment enregistré</b>
          <p style={{ fontSize: 13, color: '#475569', margin: '6px 0 12px' }}>
            La maquette 3D et le plan de situation se construisent à partir du bâtiment, de ses niveaux, appartements et
            pièces, saisis dans Paramétrage → Guest House · Administration.
          </p>
          <button type="button" onClick={versAdministration} style={btn()}>⚙️ Ouvrir l'administration</button>
        </div>
      )}
      {batiment && (
        <>
          <section aria-labelledby="gh-titre-3d">
            <h2 id="gh-titre-3d" style={{ ...titreSection, marginTop: 4 }}>{cote ? 'Maquette et situation' : 'Maquette'}</h2>
            <Batiment3D maquette={maquette} entree={entree} onFiche={(type, id) => setFiche({ type, id })} onAdmin={versAdministration} onMaj={chargerMaquette} cote={cote && situation} />
          </section>
          {!cote && situation}
        </>
      )}
      {fiche && (
        <FicheEspace type={fiche.type} id={fiche.id} onClose={() => setFiche(null)} onOuvrir={(type, id) => setFiche({ type, id })}
          onChange={chargerMaquette}
          onEntrer={a => { setFiche(null); setEntree({ id: a.id, t: Date.now() }); document.getElementById('gh-titre-3d')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }} />
      )}
    </div>
  )
}

// Paramétrage → « 🏨 Guest House · Administration » / « 📐 Guest House · Modélisation » (16/12/2026)
const PARTIES = [['batiment', 'Bâtiment'], ['sejours', 'Séjours'], ['hotels', 'Hôtels et sites'], ['delais', 'Délais et rappels']]
export function ParametrageGuestHouse({ section = 'admin' }) {
  const { user } = useStore()
  const navigate = useNavigate()
  const autorise = accesGuestHouse(user)
  const { batiments, bId, setBId, maquette, erreurChargement, chargerBatiments, chargerMaquette, batiment } = useDonneesGuestHouse(autorise)
  const [fiche, setFiche] = useState(null), [structure, setStructure] = useState(0)
  const [partie, setPartie] = useState(() => { const p = new URLSearchParams(window.location.search).get('partie'); return PARTIES.some(([k]) => k === p) ? p : 'batiment' })
  if (!autorise) return <div style={carte}>🔒 Réservé au Super Admin et à l'Admin Guest House.</div>
  return (
    <div className="gh-page">
      <style>{STYLES_PAGE}</style>
      {batiments && batiments.length > 1 && (
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, marginBottom: 12 }}>
          Bâtiment
          <select value={bId ?? ''} onChange={e => setBId(Number(e.target.value))} style={{ ...inp, width: 'auto' }}>
            {batiments.map(b => <option key={b.id} value={b.id}>{b.nom}</option>)}
          </select>
        </label>
      )}
      {erreurChargement && <ErreurChargement texte={erreurChargement} onReessayer={chargerBatiments} />}
      {!erreurChargement && batiments === null && attente}
      {section === 'admin' && (
        <nav aria-label="Administration de la Guest House" className="gh-parties">
          {PARTIES.map(([k, l]) => <button key={k} type="button" aria-current={partie === k ? 'page' : undefined} onClick={() => setPartie(k)}>{l}</button>)}
        </nav>
      )}
      {section === 'admin' && partie === 'batiment' && batiments && <Suspense fallback={attente}><GuestHouses actuel={bId} onChoisir={id => chargerBatiments().then(() => setBId(id))} onMaj={() => { chargerBatiments(); chargerMaquette() }} /></Suspense>}
      {section === 'admin' && partie === 'hotels' && <Suspense fallback={attente}><Hotels /><SitesOrigine /></Suspense>}
      {section === 'admin' && partie === 'delais' && <Suspense fallback={attente}><Reglages /></Suspense>}
      {section === 'admin' && partie === 'sejours' && (batiment ? <SejoursAdmin maquette={maquette} onMaj={() => { chargerMaquette(); chargerBatiments() }} /> : batiments && <div style={carte}>Ajoutez d'abord une Guest House et ses chambres dans « Bâtiment ».</div>)}
      {section === 'modelisation' && batiments && !batiment && (
        <div style={{ ...carte, maxWidth: 560 }}>Aucun bâtiment enregistré : créez-le d'abord dans « Guest House · Administration ».</div>
      )}
      {section === 'admin' && partie === 'batiment' && batiment && (
        <>
          <Suspense fallback={attente}><StructureGH key={`${batiment.id}-${structure}`} batiment={batiment} onMaj={() => { chargerMaquette(); chargerBatiments() }} onFiche={(type, id) => setFiche({ type, id })} /></Suspense>
          <div style={{ marginBottom: 14 }}>
            <ImportTableau titre="Vous avez déjà la liste dans Excel ? Importez-la"
              aide={<>Une ligne par chambre : <b>Résidence</b> (appartement / villa), <b>Étage</b> (RDC, 1, 2…), <b>Chambre</b>, et
                facultativement <b>Nom</b>. Ce qui manque est créé dans « {batiment.nom} », ce qui existe déjà est conservé ; rien n'est
                modifié ni supprimé. Code créé : Résidence-Chambre (ex. A1-2).</>}
              modele={{ nom: 'modele_chambres_guest_house.csv', lignes: [['Résidence', 'Étage', 'Chambre', 'Nom'], ['A1', 'RDC', '1', ''], ['A1', 'RDC', '2', '']] }}
              colonnes={[{ cle: 'residence', label: 'Résidence' }, { cle: 'etage', label: 'Étage', rendu: l => (l.etage === 0 ? 'RDC' : l.etage) },
                { cle: 'chambre', label: 'Code chambre' }, { cle: 'nom', label: 'Nom' },
                { cle: 'action', label: '', rendu: l => (l.action === 'creer' ? '➕ à créer' : '✔️ existe déjà') }]}
              envoyer={(f, confirmer) => guesthouseAPI.batiments.importChambres(batiment.id, f, confirmer)}
              resume={r => `${r.a_creer.niveaux} étage(s), ${r.a_creer.appartements} résidence(s), ${r.a_creer.chambres} chambre(s) ${r.importe ? 'créé(s)' : 'à créer'} — ${r.lignes.length} ligne(s) lue(s)`}
              onImporte={() => { chargerMaquette(); chargerBatiments(); setStructure(n => n + 1) }} />
          </div>
        </>
      )}
      {section === 'modelisation' && batiment && (
        <div style={{ display: 'grid', gap: 14 }}>
          <Suspense fallback={attente}>
            <CarteGuestHouse key={batiment.id + JSON.stringify(batiment.emprise_geojson)} batiment={batiment} onEnregistrer={async f => {
              const v = Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x === '' ? null : x]))
              try { await guesthouseAPI.batiments.geometrie(batiment.id, v); toast.success('Position enregistrée.'); chargerBatiments() } catch (e) { toast.error(erreur(e)) }
            }} />
          </Suspense>
          <div style={carte}><Modele3D batiment={batiment} onMaj={() => { chargerMaquette(); chargerBatiments() }} /></div>
          <Modelisation batiment={batiment} maquette={maquette} onMaj={chargerMaquette} />
        </div>
      )}
      {fiche && (
        <FicheEspace type={fiche.type} id={fiche.id} onClose={() => setFiche(null)} onOuvrir={(type, id) => setFiche({ type, id })}
          onChange={chargerMaquette}
          onEntrer={() => { setFiche(null); navigate('/guesthouse') }} />
      )}
    </div>
  )
}

function EnTete({ batiment, batiments, bId, setBId, maquette, surtitre = 'Hébergement des expatriés' }) {
  const c = syntheseChambres(maquette)
  const taux = c.total ? Math.round((c.occupe / c.total) * 100) : 0
  const parts = [['Occupées', c.occupe, '#33408b'], ['Réservées', c.reserve, '#c67a00'], ['Libres', c.disponible, '#1a7340'], ['Indisponibles', c.indisponible, '#6b7490']]
  return (
    <header style={{ background: '#fff', border: '1px solid #dfe3ee', borderRadius: 12, padding: '16px 18px', marginBottom: 16, display: 'flex', gap: '14px 28px', flexWrap: 'wrap', alignItems: 'center', color: '#141b33' }}>
      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
        <div style={{ fontSize: 13, color: '#5a6480' }}>{surtitre}</div>
        <h1 style={{ margin: '2px 0 0', fontSize: 23, lineHeight: 1.25, color: '#141b33' }}>{batiment ? batiment.nom : 'Guest House'}</h1>
        {batiments?.length > 1 && (
          <select value={bId || ''} onChange={e => setBId(Number(e.target.value))} aria-label="Bâtiment affiché" style={{ ...inp, width: 'auto', marginTop: 8 }}>
            {batiments.map(b => <option key={b.id} value={b.id}>{b.code} — {b.nom}</option>)}
          </select>
        )}
      </div>
      {c.total > 0 && (
        <div style={{ flex: '1 1 320px', minWidth: 0, maxWidth: 560 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 26, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{taux} %</span>
            <span style={{ fontSize: 14, color: '#5a6480' }}>des chambres occupées ({c.occupe} sur {c.total})</span>
          </div>
          <div aria-hidden="true" style={{ display: 'flex', gap: 2, height: 8, borderRadius: 4, overflow: 'hidden', margin: '8px 0' }}>
            {parts.map(([l, n, f]) => n > 0 && <span key={l} style={{ flex: n, background: f }} />)}
          </div>
          <div style={{ display: 'flex', gap: '4px 14px', flexWrap: 'wrap', fontSize: 13, color: '#36405c' }}>
            {parts.map(([l, n, f]) => <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 2, background: f }} />{l} <b style={{ fontVariantNumeric: 'tabular-nums' }}>{n}</b></span>)}
          </div>
        </div>
      )}
    </header>
  )
}

// ── Création du bâtiment (aucun bâtiment, aucun niveau n'est créé d'office) ───────────────────
// ── Bâtiment 3D ────────────────────────────────────────────────────────────────────────────────
function Batiment3D({ maquette, entree, onFiche, onAdmin, onMaj, cote }) {
  const [modele, setModele] = useState(false)
  if (!maquette) return attente
  const modeleDispo = maquette.batiment.a_modele_3d && maquette.batiment.modele_3d_format !== 'ifc'
  return (
    <Suspense fallback={attente}>
      {modeleDispo && (
        <div role="group" aria-label="Affichage" style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          {[[false, 'Maquette illustrée'], [true, 'Modèle 3D importé']].map(([v, l]) => <button key={l} type="button" aria-pressed={modele === v} onClick={() => setModele(v)} style={modele === v ? btn('#33408b') : btn('#fff', '#33408b')}>{l}</button>)}
        </div>
      )}
      {modele && modeleDispo
        ? <div style={cote ? { display: 'grid', gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 4fr)', gap: 16 } : undefined}><Vue3D maquette={maquette} mode="batiment" modeleActif rendu="realiste" panneaux={false} hauteur={window.innerWidth < 700 ? 380 : 560} onSelection={s => ['piece', 'appartement'].includes(s?.type) && onFiche(s.type, s.id)} />{cote}</div>
        : <MaquetteGH maquette={maquette} entree={entree} onFiche={onFiche} onAdmin={onAdmin} onMaj={onMaj} cote={cote} />}
    </Suspense>
  )
}

// ── Séjours (Paramétrage → Guest House · Administration → Séjours) ─────────────────────────────
function SejoursAdmin({ maquette, onMaj }) {
  const [formO, setFormO] = useState(null)
  const [recherche, setRecherche] = useState([])
  const apts = (maquette?.niveaux || []).flatMap(n => n.appartements)
  const action = async (fn, ok) => { try { if (await fn() === null) return false; toast.success(ok); onMaj(); return true } catch (e) { toast.error(erreur(e)); return false } }
  if (!maquette) return attente
  return (
    <div>
      <div style={carte}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ flex: 1 }}>Séjours en cours et prévus</b>
          <button type="button" disabled={!apts.some(a => a.capacite > 0)} onClick={() => setFormO({ appartement: apts.find(a => a.capacite > 0)?.id, piece: '', personnel: null, occupant_nom: '', date_arrivee: new Date().toISOString().slice(0, 10), date_depart: '', statut: 'prevue', notes: '', type_resident: '', vers: '', heure_depart: '' })} style={btn()}>＋ Séjour</button></div>
        <Sejours maj={maquette} onMaj={onMaj} />
        {formO && (
          <div style={{ marginTop: 10, background: '#f8fafc', borderRadius: 10, padding: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6 }}>
            <select value={formO.appartement} onChange={e => setFormO({ ...formO, appartement: Number(e.target.value), piece: '' })} style={inp} aria-label="Appartement">{apts.map(a => <option key={a.id} value={a.id}>{a.code}</option>)}</select>
            <select value={formO.piece} onChange={e => setFormO({ ...formO, piece: e.target.value })} style={inp} aria-label="Chambre">
              <option value="">— Chambre —</option>
              {apts.find(a => a.id === formO.appartement)?.pieces.filter(p => p.est_chambre).map(p => <option key={p.id} value={p.id}>{p.code} · {LIBELLES_ETAT[p.etat_affiche]}</option>)}
            </select>
            <div style={{ position: 'relative' }}>
              <input placeholder="Personne (rechercher ou saisir)" value={formO.occupant_nom} onChange={async e => {
                const v = e.target.value; setFormO({ ...formO, occupant_nom: v, personnel: null })
                if (v.length >= 2) guesthouseAPI.personnes(v).then(r => setRecherche(r.data)).catch(() => setRecherche([])); else setRecherche([])
              }} style={inp} />
              {recherche.length > 0 && (
                <div style={{ position: 'absolute', zIndex: 5, top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #cbd5e1', borderRadius: 8, maxHeight: 200, overflowY: 'auto' }}>
                  {recherche.map(p => <button key={p.id} type="button" onClick={() => { setFormO({ ...formO, personnel: p.id, occupant_nom: `${p.prenom} ${p.nom}` }); setRecherche([]) }}
                    style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: '#fff', padding: '7px 9px', cursor: 'pointer', fontSize: 13 }}>{p.prenom} {p.nom} <span style={{ color: '#64748b' }}>· {p.societe}{p.est_expatrie ? ' · expatrié' : ''}</span></button>)}
                </div>
              )}
              {formO.occupant_nom.trim().length > 1 && !recherche.length && <div style={{ fontSize: 12, marginTop: 4, color: formO.personnel ? '#1a7340' : '#8a5300' }}>
                {formO.personnel ? 'Aura accès à « Sorties en ville » pendant son séjour.' : 'Nom saisi à la main : choisissez la personne dans la liste pour lui ouvrir « Sorties en ville ».'}</div>}
            </div>
            <label style={{ fontSize: 12 }}>Arrivée<input type="date" value={formO.date_arrivee} onChange={e => setFormO({ ...formO, date_arrivee: e.target.value })} style={inp} /></label>
            <label style={{ fontSize: 12 }}>Départ<input type="date" value={formO.date_depart} onChange={e => setFormO({ ...formO, date_depart: e.target.value })} style={inp} /></label>
            <ChoixTypeResident valeur={formO.type_resident} onChange={v => setFormO({ ...formO, type_resident: v })} />
            <label style={{ fontSize: 12 }}>Arrive de<select value={formO.provenance || ''} onChange={e => setFormO({ ...formO, provenance: e.target.value })} style={inp}><option value="">Non précisé</option>{VERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label style={{ fontSize: 12 }}>Repart vers<select value={formO.vers} onChange={e => setFormO({ ...formO, vers: e.target.value })} style={inp}><option value="">Non précisé</option>{VERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label style={{ fontSize: 12 }}>Heure de départ<input type="time" value={formO.heure_depart} onChange={e => setFormO({ ...formO, heure_depart: e.target.value })} style={inp} /></label>
            {formO.type_resident === 'transitoire' && !formO.date_depart && <div style={{ fontSize: 12, color: '#8a5300', alignSelf: 'center' }}>De passage : indiquez sa date de départ.</div>}
            <label style={{ fontSize: 12 }}>Statut<select value={formO.statut} onChange={e => setFormO({ ...formO, statut: e.target.value })} style={inp}><option value="prevue">Prévu</option><option value="en_cours">En cours</option></select></label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" style={{ ...btn(), flex: 1 }} onClick={async () => {
                if (!formO.piece) { toast.error('Choisissez la chambre : on loge uniquement dans les chambres.'); return }
                const d = { ...formO, date_depart: formO.date_depart || null, heure_depart: formO.heure_depart || null }
                if (await action(() => avecAccord(accord => guesthouseAPI.occupations.create({ ...d, ...accord })), 'Séjour enregistré.')) setFormO(null)
              }}>Enregistrer</button>
              <button type="button" style={btn('#fff', '#0f172a')} onClick={() => setFormO(null)}>Annuler</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Sejours({ maj, onMaj }) {
  const [liste, setListe] = useState([])
  useEffect(() => { guesthouseAPI.occupations.list({ actives: 1 }).then(r => setListe(r.data.results || r.data)).catch(() => {}) }, [maj])
  const annuler = async o => {
    if (!(await confirmDialog(`Annuler le séjour de ${o.occupant_nom} ?`))) return
    try { await guesthouseAPI.occupations.delete(o.id); onMaj() } catch (e) { toast.error(erreur(e)) }
  }
  if (!liste.length) return <div style={{ fontSize: 13, color: '#64748b', marginTop: 6 }}>Aucun séjour en cours ou prévu.</div>
  return liste.map(o => (
    <div key={o.id} style={{ ...ligne, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ flex: '1 1 180px', minWidth: 0 }}><b>{o.occupant_nom}</b>{o.type_resident ? <span style={{ color: '#1e3a8a', fontWeight: 600 }}> · {libelleType(o.type_resident)}</span> : null} <span style={{ color: '#64748b' }}>· {o.appartement_code}{o.piece_code ? `/${o.piece_code}` : ''} · {fmtJ(o.date_arrivee)} → {fmtJ(o.date_depart)}{(o.vers || o.heure_depart) ? `, ${suiteDepart({ ...o, heure_depart: (o.heure_depart || '').slice(0, 5) })}` : ''}</span></span>
      <BoutonsSejour sejour={o} onFait={onMaj} />
      <button type="button" onClick={() => annuler(o)} style={btn('#fff', '#b91c1c')} aria-label="Annuler le séjour">✕</button>
    </div>
  ))
}

function Modele3D({ batiment, onMaj }) {
  const [envoi, setEnvoi] = useState(false)
  const envoyer = async e => {
    const fichiers = Array.from(e.target.files || []); e.target.value = ''
    // SketchUp (.dae / .obj, avec ses textures et .mtl) ou un seul fichier .glb / .gltf / .ifc
    const f = fichiers.find(x => /\.(dae|obj|stl)$/i.test(x.name)) || fichiers[0]
    if (!f) return
    setEnvoi('Envoi…')
    try {
      let aEnvoyer = f
      if (/\.(dae|obj|stl)$/i.test(f.name)) {
        setEnvoi('Conversion SketchUp…')
        const { sketchupVersGlb } = await import('../components/guesthouse/convertirSketchup')
        const r = await sketchupVersGlb(fichiers)
        aEnvoyer = r.fichier
        toast.success(`Modèle SketchUp converti : ${r.nbObjets} groupe(s) / composant(s), ${r.nbMaillages} maillage(s) — unité : ${r.unite}.`)
        if (r.texturesManquantes.length) toast.error(`Textures non jointes (couleur unie à la place) : ${r.texturesManquantes.slice(0, 5).join(', ')}${r.texturesManquantes.length > 5 ? '…' : ''}`)
        setEnvoi('Envoi…')
      } else if (/\.ifc$/i.test(f.name)) {
        // IFC converti ICI, dans le navigateur (web-ifc) : objets nommés par leur GlobalId
        setEnvoi('Conversion IFC…')
        const { ifcVersGlb } = await import('../components/guesthouse/convertirIfc')
        const r = await ifcVersGlb(f, (i, total) => setEnvoi(`Conversion IFC… ${Math.round(i / Math.max(total, 1) * 100)} %`))
        aEnvoyer = r.fichier
        toast.success(`IFC converti : ${r.nbElements} éléments (${Object.entries(r.elements).slice(0, 4).map(([k, v]) => `${v} ${k}`).join(', ')}).`)
        setEnvoi('Envoi…')
      }
      await guesthouseAPI.batiments.envoyerModele(batiment.id, aEnvoyer)
      toast.success('Modèle 3D enregistré — visible dans « Bâtiment 3D ».'); onMaj()
    } catch (er) { toast.error(er?.response ? erreur(er) : (er?.message || 'Conversion impossible.')) } finally { setEnvoi(false) }
  }
  return (
    <div>
      <b style={{ fontSize: 14 }}>Modèle 3D importé (facultatif)</b>
      <div style={{ fontSize: 12, color: '#64748b', margin: '4px 0 8px' }}>
        {batiment.a_modele_3d ? `Modèle importé : ${batiment.modele_3d_format.toUpperCase()}. Reliez ses objets aux espaces dans « Modélisation » (nom de l'objet ou GlobalId IFC).`
          : 'Aucun modèle transmis par le client : la vue 3D est générée à partir des données saisies.'}
        {' '}SketchUp : exportez en COLLADA (.dae) et sélectionnez le .dae avec ses textures ; nommez chaque groupe / composant avec le code de l'espace (ex. A101, A101-2) pour le relier.
      </div>
      <label style={{ ...btn('#fff', '#0f172a'), display: 'inline-block' }}>{envoi || '⬆️ Importer SketchUp (.dae / .obj / .stl) · .ifc · .glb / .gltf'}
        <input type="file" multiple accept=".glb,.gltf,.ifc,.dae,.obj,.stl,.mtl,.png,.jpg,.jpeg" onChange={envoyer} style={{ display: 'none' }} disabled={envoi} />
      </label>
      {batiment.a_modele_3d && <button type="button" style={{ ...btn('#fff', '#b91c1c'), marginLeft: 6 }} onClick={async () => {
        if (await confirmDialog('Retirer le modèle 3D importé ?')) { try { await guesthouseAPI.batiments.retirerModele(batiment.id); onMaj() } catch (e) { toast.error(erreur(e)) } }
      }}>Retirer</button>}
    </div>
  )
}

// ── Modélisation géométrique ───────────────────────────────────────────────────────────────────
function Modelisation({ batiment, maquette, onMaj }) {
  const niveaux = maquette?.niveaux || []
  const [niveauId, setNiveauId] = useState(niveaux[0]?.id)
  const [aptId, setAptId] = useState('')
  useEffect(() => { if (!niveauId && niveaux[0]) setNiveauId(niveaux[0].id) }, [niveaux, niveauId])
  if (!maquette) return attente
  if (!niveaux.length) return <div style={carte}>Ajoutez d'abord les niveaux et les appartements (Paramétrage → Guest House · Administration).</div>
  const niveau = niveaux.find(n => n.id === niveauId) || niveaux[0]
  const apt = niveau.appartements.find(a => a.id === Number(aptId))
  const enregistrer = api => async (id, d) => {
    try { await api.geometrie(id, d) } catch (e) { toast.error(erreur(e)); throw e }
    toast.success('Géométrie enregistrée.'); onMaj()
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...carte, fontSize: 13, color: '#475569' }}>
        La <b>modélisation</b> place les espaces dans le plan (et les relie aux objets d'un modèle 3D importé). Elle ne change ni le nom, ni la capacité, ni l'occupation : c'est « Guest House · Administration ».
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <select value={niveau.id} onChange={e => { setNiveauId(Number(e.target.value)); setAptId('') }} style={{ ...inp, width: 'auto' }} aria-label="Niveau">
          {niveaux.map(n => <option key={n.id} value={n.id}>{n.nom}</option>)}
        </select>
        <select value={aptId} onChange={e => setAptId(e.target.value)} style={{ ...inp, width: 'auto' }} aria-label="Plan">
          <option value="">Plan de l'étage (appartements)</option>
          {niveau.appartements.map(a => <option key={a.id} value={a.id}>Intérieur de {a.code} (pièces)</option>)}
        </select>
      </div>
      <div style={carte}>
        <Suspense fallback={attente}>
          {!apt ? (
            niveau.appartements.length ? (
              <PlanEditeur key={`n${niveau.id}-${JSON.stringify(niveau.appartements.map(a => a.geometrie))}`} titre={`${niveau.nom} — appartements`}
                cadre={{ largeur: batiment.largeur_m, profondeur: batiment.profondeur_m }}
                elements={niveau.appartements.map(a => ({ id: a.id, code: a.code, label: a.nom, geometrie: a.geometrie, ref_modele_3d: a.ref_modele_3d, couleur: COULEURS_ETAT[a.etat_affiche] }))}
                onEnregistrer={enregistrer(guesthouseAPI.appartements)} />
            ) : <div style={{ fontSize: 13, color: '#64748b' }}>Aucun appartement sur ce niveau.</div>
          ) : apt.pieces.length ? (
            <PlanEditeur key={`a${apt.id}-${JSON.stringify(apt.pieces.map(p => p.geometrie))}`} titre={`${apt.code} — pièces (repère de l'appartement)`}
              cadre={{ largeur: apt.geometrie?.largeur, profondeur: apt.geometrie?.profondeur }}
              elements={apt.pieces.map(p => ({ id: p.id, code: p.code, label: p.nom || p.type, geometrie: p.geometrie, ref_modele_3d: p.ref_modele_3d, couleur: p.couleur }))}
              onEnregistrer={enregistrer(guesthouseAPI.pieces)} />
          ) : <div style={{ fontSize: 13, color: '#64748b' }}>Aucune pièce saisie dans cet appartement.</div>}
        </Suspense>
      </div>
    </div>
  )
}


// ── Tableau de bord de l'Admin Guest House (« / ») ─────────────────────────────────────────────────
// Synthèse de SON périmètre, données réelles uniquement : occupation des chambres, maintenance de la Guest
// House (filtrée par le serveur), stock du bar (son entrepôt), puis la supervision (demandes, préparatifs,
// voyages) avec ses actions. Le bâtiment (3D, administration, modélisation, carte) reste dans « Guest House ».
// ── Résidents et dates de départ (réunion du 17/12/2026 : « connaître les dates de départ de tous les
// résidents ») : tous les séjours en cours / prévus, départ le plus proche d'abord, sans date à la fin.
// Type de résident et date de départ modifiables sur place (PATCH du séjour). Export CSV.
export function ResidentsDeparts() {
  const [data, setData] = useState(null)
  const [filtre, setFiltre] = useState('')
  const [enCours, setEnCours] = useState(null)
  const mobile = useIsMobile(), naviguer = useNavigate()
  const nomDe = r => (r.personnel ? <button type="button" onClick={() => naviguer(`/expatries/${r.personnel}`)} aria-label={`Fiche de ${r.occupant || 'cette personne'}`} style={{ border: 0, background: 'none', padding: '4px 0', font: 'inherit', fontWeight: 700, color: '#33408b', textAlign: 'left', textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer' }}>{r.occupant || '—'}</button> : r.occupant || '—')
  const [tout, setTout] = useState(false)
  const charger = useCallback(() => guesthouseAPI.residents().then(r => setData(r.data)).catch(e => { setData(false); toast.error(erreur(e)) }), [])
  useEffect(() => { charger() }, [charger])
  const modifier = async (r, champ, valeur) => {
    setEnCours(r.id)
    try { await guesthouseAPI.occupations.update(r.id, { [champ]: valeur || (['date_depart', 'heure_depart'].includes(champ) ? null : '') }); await charger() }
    catch (e) { toast.error(erreur(e)) } finally { setEnCours(null) }
  }
  if (data === null) return <section style={carte}>{attente}</section>
  if (data === false) return <section style={carte}>Liste des résidents indisponible.</section>
  const liste = data.residents.filter(r => !filtre || (filtre === 'aucun' ? !r.type_resident : r.type_resident === filtre))
  const LIMITE = mobile ? 4 : 8, affiches = tout ? liste : liste.slice(0, LIMITE)
  const puces = [['', 'Tous', data.residents.length], ...TYPES_RESIDENT.map(([k, l]) => [k, l, data.par_type[k] || 0]), ['aucun', 'Non précisé', data.par_type.aucun || 0]]
  const exporter = () => {
    const lignes = [['Résident', 'Société', 'Type', 'Chambre', 'Résidence', 'Étage', 'Arrivée', 'Départ', 'Heure', 'Vers', 'Vol', 'Jours restants']]
    liste.forEach(r => lignes.push([r.occupant, r.societe, r.type_resident_label, r.chambre, r.appartement, r.niveau, r.date_arrivee, r.date_depart || '', r.heure_depart, VERS.find(([k]) => k === r.vers)?.[1] || '', r.vol, r.jours_restants ?? '']))
    const csv = '\ufeff' + lignes.map(l => l.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `residents_guest_house_${data.date}.csv`; document.body.appendChild(a); a.click(); a.remove()
  }
  const echeance = r => {
    if (r.jours_restants === null) return <span style={{ color: '#b45309', fontWeight: 700 }}>À renseigner</span>
    if (r.jours_restants < 0) return <span style={{ color: '#b91c1c', fontWeight: 700 }}>Dépassé ({-r.jours_restants} j)</span>
    if (r.jours_restants === 0) return <span style={{ color: '#b91c1c', fontWeight: 700 }}>Aujourd'hui</span>
    return <span style={{ color: r.jours_restants <= 3 ? '#b45309' : '#334155', fontWeight: r.jours_restants <= 3 ? 700 : 500 }}>Dans {r.jours_restants} j</span>
  }
  return (
    <section style={{ ...carte, marginBottom: 12 }} aria-labelledby="gh-residents-titre">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <h2 id="gh-residents-titre" style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#0f172a', flex: 1 }}>
          Résidents et dates de départ <span style={{ color: '#475569', fontWeight: 600 }}>({data.residents.length})</span>
        </h2>
        {data.sans_date_depart > 0 && <span style={{ fontSize: 12.5, color: '#b45309', fontWeight: 700 }}>{data.sans_date_depart} sans date de départ</span>}
        <button type="button" onClick={exporter} style={{ ...btn('#fff', '#141b33'), fontFamily: 'inherit', fontWeight: 600 }} disabled={!liste.length}>Exporter (CSV)</button>
      </div>
      <div role="group" aria-label="Filtrer par type de résident" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {puces.map(([k, l, n]) => (
          <button key={k || 'tous'} type="button" aria-pressed={filtre === k} onClick={() => setFiltre(k)}
            style={{ minHeight: 36, padding: '0 12px', borderRadius: 999, border: '1px solid ' + (filtre === k ? '#33408b' : '#cbd5e1'),
              background: filtre === k ? '#33408b' : '#fff', color: filtre === k ? '#fff' : '#334155', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer',
              transition: 'background-color .15s ease-out, color .15s ease-out' }}>{l} · {n}</button>
        ))}
      </div>
      {!liste.length ? <div style={{ fontSize: 13, color: '#475569' }}>Aucun résident {filtre ? 'de ce type ' : ''}en cours ou prévu.</div> : mobile ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          {affiches.map(r => (
            <li key={r.id} style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, opacity: enCours === r.id ? 0.6 : 1 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                <b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{nomDe(r)}</b>
                <span style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{echeance(r)}</span>
              </div>
              <div style={{ fontSize: 12.5, color: '#475569', margin: '2px 0 8px' }}>
                {r.chambre || '—'} · {r.appartement} · {r.niveau}{r.societe ? ` · ${r.societe}` : ''} · arrivée {fmtJ(r.date_arrivee)}
                {r.statut === 'prevue' ? <b style={{ color: '#1d4ed8' }}> · prévue</b> : null}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
                <label style={{ fontSize: 12, display: 'grid', gap: 3 }}>Type
                  <select value={r.type_resident} onChange={e => modifier(r, 'type_resident', e.target.value)} style={{ ...inp, minHeight: 44, fontSize: 16 }}>
                    <option value="">Non précisé</option>
                    {TYPES_RESIDENT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select></label>
                <label style={{ fontSize: 12, display: 'grid', gap: 3 }}>Départ
                  <input type="date" value={r.date_depart || ''} min={r.date_arrivee} onChange={e => modifier(r, 'date_depart', e.target.value)}
                    style={{ ...inp, minHeight: 44, fontSize: 16 }} /></label>
                <SuiteDepart r={r} modifier={modifier} style={{ minHeight: 44, fontSize: 16 }} />
              </div>
              {r.vol && <div style={{ fontSize: 12.5, color: '#475569', marginTop: 6 }}>{r.vol}</div>}
              <AccesResident r={r} onFait={charger} />
            </li>
          ))}
        </ul>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 900 }}>
            <thead><tr>{['Résident', 'Type', 'Chambre', 'Arrivée', 'Départ', 'Heure et direction', 'Échéance'].map(h => (
              <th key={h} scope="col" style={{ textAlign: 'left', padding: '8px 8px', color: '#334155', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{h}</th>))}</tr></thead>
            <tbody>
              {affiches.map(r => (
                <tr key={r.id} style={{ opacity: enCours === r.id ? 0.6 : 1 }}>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9' }}><b>{nomDe(r)}</b>{r.societe ? <div style={{ fontSize: 12, color: '#475569' }}>{r.societe}</div> : null}
                    {r.statut === 'prevue' ? <div style={{ fontSize: 11.5, color: '#1d4ed8', fontWeight: 700 }}>Arrivée prévue</div> : null}<AccesResident r={r} onFait={charger} /></td>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9' }}>
                    <select value={r.type_resident} aria-label={`Type de résident de ${r.occupant}`} onChange={e => modifier(r, 'type_resident', e.target.value)} style={{ ...inp, minWidth: 150 }}>
                      <option value="">— Non précisé —</option>
                      {TYPES_RESIDENT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select></td>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>{r.chambre || '—'}<div style={{ fontSize: 12, color: '#475569' }}>{r.appartement} · {r.niveau}</div></td>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>{fmtJ(r.date_arrivee)}</td>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9' }}>
                    <input type="date" value={r.date_depart || ''} min={r.date_arrivee} aria-label={`Date de départ de ${r.occupant}`}
                      onChange={e => modifier(r, 'date_depart', e.target.value)} style={{ ...inp, width: 150 }} /></td>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9' }}><div style={{ display: 'flex', gap: 6 }}><SuiteDepart r={r} modifier={modifier} style={{ width: 112 }} sansTitre /></div>{r.vol && <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>{r.vol}</div>}</td>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>{echeance(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {liste.length > LIMITE && <button type="button" onClick={() => setTout(v => !v)} style={{ ...btn('#fff', '#33408b'), border: 'none', marginTop: 8, fontFamily: 'inherit' }}>{tout ? 'Réduire' : `Tout afficher (${liste.length})`}</button>}
    </section>
  )
}

// ── Résidences de la Guest House (« Hébergement & Mobilité › Résidences », 16/12/2026) ─────────────────
// Même rubrique que le camp ; les chambres viennent du jumeau numérique (BIM) — créer une chambre dans
// Administration la fait apparaître ici. État réel du jour, occupant, prochaine arrivée, pannes ouvertes.
export function ResidencesGuestHouse() {
  const [data, setData] = useState(null)
  const [q, setQ] = useState('')
  const [etat, setEtat] = useState('')
  const [fiche, setFiche] = useState(null), [attribuer, setAttribuer] = useState(null)
  const etroit = useIsMobile(1100)
  const navigate = useNavigate()
  const charger = useCallback(() => guesthouseAPI.residences().then(r => setData(r.data)).catch(e => { toast.error(erreur(e)); setData({ chambres: [] }) }), [])
  useEffect(() => { charger() }, [charger])
  const chambres = data?.chambres || []
  const compte = chambres.reduce((c, x) => ({ ...c, [x.etat]: (c[x.etat] || 0) + 1 }), {})
  const filtrees = chambres.filter(c => (!etat || c.etat === etat) && (!q || `${c.code} ${c.appartement_code} ${c.niveau} ${c.occupant} ${c.prochain}`.toLowerCase().includes(q.toLowerCase())))
  const fmt = d => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : ''
  // Chambre d'un résident permanent absent : à lui, même si elle est libre ou prêtée (24/12/2026)
  const titulaire = c => c.titulaire && !c.titulaire.present && <span style={{ display: 'block', color: '#33408b', fontSize: 12.5, marginTop: 3 }}>Chambre de {c.titulaire.nom}{c.titulaire.retour ? `, retour le ${fmt(c.titulaire.retour)}` : ', retour non précisé'}</span>
  const boutonAttribuer = c => ['disponible', 'reserve'].includes(c.etat) && !c.occupant && (
    <button type="button" onClick={e => { e.stopPropagation(); setAttribuer(c) }} aria-label={`Attribuer la chambre ${c.code}`} style={{ ...btn('#33408b'), minHeight: etroit ? 44 : 34 }}>Attribuer</button>)
  return (
    <div className="gh-page" style={{ padding: '16px 16px 40px', maxWidth: 1400, margin: '0 auto' }}>
      <style>{STYLES_PAGE}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ flex: '1 1 260px' }}>
          <h1 style={{ margin: 0, fontSize: 22, color: '#0f172a' }}>🏠 Résidences · Guest House</h1>
          <div style={{ fontSize: 13, color: '#475569' }}>Chambres créées dans le bâtiment (BIM) · état réel au {data?.date ? fmt(data.date) : '…'}</div>
        </div>
        <button type="button" onClick={() => navigate('/parametrage?onglet=gh-admin')} style={btn('#fff', '#1e3a8a')}>🛠️ Ajouter / modifier des chambres</button>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {[['', 'Toutes', chambres.length, '#0f172a'], ...['disponible', 'occupe', 'reserve', 'maintenance', 'hors_service'].map(k => [k, LIBELLES_ETAT[k], compte[k] || 0, COULEURS_ETAT[k]])].map(([k, l, n, col]) => (
          <button key={k || 'tout'} type="button" aria-pressed={etat === k} onClick={() => setEtat(k)}
            style={{ padding: '7px 12px', borderRadius: 99, border: `1px solid ${etat === k ? col : '#cbd5e1'}`, background: etat === k ? '#f8fafc' : '#fff',
              fontSize: 12.5, fontWeight: 700, color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 3, background: col }} />{l} <b style={{ fontVariantNumeric: 'tabular-nums' }}>{n}</b>
          </button>
        ))}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Rechercher chambre, appartement, occupant…" aria-label="Rechercher"
          style={{ ...inp, width: 'auto', flex: '1 1 220px' }} />
      </div>
      {!data ? attente : !chambres.length ? (
        <div style={{ ...carte, maxWidth: 560 }}>Aucune chambre n'est encore créée dans le bâtiment. Ajoutez les appartements et leurs pièces de type « chambre » dans <b>Guest House › Administration</b> : elles apparaîtront ici.</div>
      ) : etroit ? (
        <ul style={{ ...carte, listStyle: 'none', margin: 0, padding: 0 }}>
          {filtrees.map(c => (
            <li key={c.id} style={{ borderTop: '1px solid #f1f5f9', padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'center' }}>
              <button type="button" onClick={() => setFiche(c.id)} aria-label={`Ouvrir la chambre ${c.code}`} style={{ flex: 1, minWidth: 0, minHeight: 44, textAlign: 'left', border: 0, background: 'none', padding: 0, font: 'inherit', fontSize: 13.5, color: '#0f172a', cursor: 'pointer', overflowWrap: 'anywhere' }}>
                <b>{c.code}</b>{c.nom ? ` · ${c.nom}` : ''} <span style={{ color: '#475569' }}>{c.niveau}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, fontSize: 13 }}><span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 3, flex: '0 0 auto', background: COULEURS_ETAT[c.etat] }} />{c.occupant || LIBELLES_ETAT[c.etat] || c.etat}{c.incidents.length ? `, ${c.incidents.length} panne${c.incidents.length > 1 ? 's' : ''}` : ''}</span>
                {c.occupant && <span style={{ display: 'block', color: c.depart_depasse ? '#b91c1c' : '#475569', fontSize: 12.5, marginTop: 2 }}>{c.depart ? `Départ ${c.depart_depasse ? 'dépassé, prévu ' : ''}le ${fmt(c.depart)}` : 'Départ non précisé'}</span>}
                {c.prochain && <span style={{ display: 'block', color: '#475569', fontSize: 12.5, marginTop: 2 }}>{c.prochain} arrive le {fmt(c.prochaine_arrivee)}</span>}
                {titulaire(c)}
              </button>{boutonAttribuer(c)}
            </li>))}
          {!filtrees.length && <li style={{ padding: 20, textAlign: 'center', color: '#475569' }}>Aucune chambre ne correspond.</li>}
        </ul>
      ) : (
        <div role="region" aria-label="Tableau, défile sur le côté" tabIndex={0} style={{ ...carte, padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 760 }}>
            <thead><tr style={{ background: '#f8fafc', textAlign: 'left' }}>
              {['Chambre', 'Appartement', 'Niveau', 'État', 'Occupant', 'Type de résident', 'Prochaine arrivée', 'Pannes'].map(h => <th key={h} style={{ padding: '10px 12px', fontSize: 12, color: '#475569' }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {filtrees.map(c => (
                <tr key={c.id} onClick={() => setFiche(c.id)} style={{ borderTop: '1px solid #f1f5f9', cursor: 'pointer' }}>
                  <td style={{ padding: '10px 12px', fontWeight: 800 }}>{c.code}{c.nom ? <span style={{ fontWeight: 400, color: '#64748b' }}> · {c.nom}</span> : ''}</td>
                  <td style={{ padding: '10px 12px' }}>{c.appartement_code}</td>
                  <td style={{ padding: '10px 12px' }}>{c.niveau}</td>
                  <td style={{ padding: '10px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                    <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 3, background: COULEURS_ETAT[c.etat] }} />{LIBELLES_ETAT[c.etat] || c.etat}</span></td>
                  <td style={{ padding: '10px 12px' }}>{c.occupant ? <>{c.occupant}<div style={{ fontSize: 12, color: '#64748b' }}>{fmt(c.arrivee)} → {c.depart ? fmt(c.depart) : '…'}{c.depart_depasse && <b style={{ color: '#b91c1c' }}> · départ à confirmer</b>}</div></> : boutonAttribuer(c) || '—'}{titulaire(c)}</td>
                  <td style={{ padding: '10px 12px' }}>{c.occupant ? TYPE_COURT[c.type_resident || ''] : '—'}</td>
                  <td style={{ padding: '10px 12px' }}>{c.prochain ? <>{c.prochain}<div style={{ fontSize: 12, color: '#64748b' }}>{fmt(c.prochaine_arrivee)}</div></> : '—'}</td>
                  <td style={{ padding: '10px 12px', color: c.incidents.length ? '#b91c1c' : '#64748b', fontWeight: c.incidents.length ? 700 : 400 }}>{c.incidents.length ? `🔧 ${c.incidents.length}` : '—'}</td>
                </tr>
              ))}
              {!filtrees.length && <tr><td colSpan={8} style={{ padding: 20, textAlign: 'center', color: '#64748b' }}>Aucune chambre ne correspond.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {fiche && <FicheEspace type="piece" id={fiche} onClose={() => setFiche(null)} onOuvrir={(type, id) => type === 'piece' && setFiche(id)} onChange={charger}
        onEntrer={() => navigate('/guesthouse')} />}
      {attribuer && <Suspense fallback={null}><AttribuerChambre chambre={attribuer} onClose={() => setAttribuer(null)} onFait={() => { setAttribuer(null); charger() }} /></Suspense>}
    </div>
  )
}

// ── Rapports de la Guest House (« Pilotage & Analyse › Rapports », 16/12/2026) ─────────────────────────
// Même contenu à l'écran, à l'impression et dans les rapports automatiques (type « guesthouse »).
const RapportsPlanifies = lazy(() => import('./Parametrage').then(m => ({ default: m.RapportsPlanifiesTab })))
export function RapportsGuestHouse() {
  const [jours, setJours] = useState(30)
  const [debut, setDebut] = useState('')
  const [fin, setFin] = useState('')
  const [details, setDetails] = useState(false)
  const [rap, setRap] = useState(null)
  const generer = useCallback(() => {
    setRap(null)
    guesthouseAPI.rapport({ gh_jours: jours, gh_debut: debut || undefined, gh_fin: fin || undefined, details: details ? 1 : undefined })
      .then(r => setRap(r.data)).catch(e => { toast.error(erreur(e)); setRap({ html: '' }) })
  }, [jours, debut, fin, details])
  useEffect(() => { generer() }, [generer])
  const imprimer = () => import('../utils/impression').then(m => m.imprimerHtml(rap.html, rap.sujet || 'Rapport Guest House'))
  return (
    <div className="gh-page" style={{ padding: '16px 16px 40px', maxWidth: 1100, margin: '0 auto' }}>
      <style>{STYLES_PAGE}</style>
      <h1 style={{ margin: '0 0 2px', fontSize: 22, color: '#0f172a' }}>📄 Rapports · Guest House</h1>
      <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>Uniquement les données de la Guest House : occupation, séjours, demandes et voyages des expatriés, maintenance, warehouse.</div>
      <div style={{ ...carte, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <span role="group" aria-label="Période" style={{ display: 'inline-flex', gap: 4 }}>
          {[7, 30, 90].map(n => (
            <button key={n} type="button" aria-pressed={!debut && jours === n} onClick={() => { setDebut(''); setFin(''); setJours(n) }}
              style={btn(!debut && jours === n ? '#1e3a8a' : '#fff', !debut && jours === n ? '#fff' : '#0f172a')}>{n} j</button>
          ))}
        </span>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Du<br /><input type="date" value={debut} onChange={e => setDebut(e.target.value)} style={{ ...inp, width: 'auto' }} /></label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Au<br /><input type="date" value={fin} onChange={e => setFin(e.target.value)} style={{ ...inp, width: 'auto' }} /></label>
        <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={details} onChange={e => setDetails(e.target.checked)} /> Détail nominatif</label>
        <button type="button" onClick={imprimer} disabled={!rap?.html} style={{ ...btn('#047857'), marginLeft: 'auto', opacity: rap?.html ? 1 : 0.5 }}>🖨️ Imprimer / PDF</button>
      </div>
      <div style={{ ...carte, padding: 0, overflow: 'hidden', marginBottom: 16 }}>
        {!rap ? attente : rap.html
          // HTML produit par NOTRE serveur (guesthouse/rapport.py, valeurs échappées) — même rendu que l'e-mail
          ? <div className="gh-rapport" role="region" aria-label="Rapport" tabIndex={0} style={{ padding: 8, overflowX: 'auto' }} dangerouslySetInnerHTML={{ __html: rap.html }} />
          : <div style={{ padding: 20, color: '#64748b' }}>Rapport indisponible.</div>}
      </div>
      <h2 style={{ fontSize: 17, color: '#0f172a', margin: '0 0 8px' }}>📧 Rapports automatiques (par e-mail)</h2>
      <div style={{ ...carte }}>
        <Suspense fallback={attente}><RapportsPlanifies isAdmin typeImpose="guesthouse" /></Suspense>
      </div>
    </div>
  )
}


// ── Historique de la Guest House (« Pilotage & Analyse › Historique », 16/12/2026) ─────────────────────
const FAMILLES_HIST = [['', 'Tout'], ['sejour', '🛏️ Séjours'], ['externe', '🏨 Hors Guest House'], ['demande', '📝 Demandes'],
  ['voyage', '🧳 Voyages'], ['maintenance', '🛠️ Maintenance'], ['plainte', '🧹 Plaintes']]
export function HistoriqueGuestHouse() {
  const aujourd = new Date().toISOString().slice(0, 10)
  const [debut, setDebut] = useState(new Date(Date.now() - 89 * 86400000).toISOString().slice(0, 10))
  const [fin, setFin] = useState(aujourd)
  const [type, setType] = useState('')
  const [q, setQ] = useState('')
  const [data, setData] = useState(null)
  useEffect(() => {
    setData(null)
    guesthouseAPI.historique({ debut, fin, type: type || undefined }).then(r => setData(r.data)).catch(e => { toast.error(erreur(e)); setData({ lignes: [] }) })
  }, [debut, fin, type])
  const lignes = (data?.lignes || []).filter(l => !q || `${l.titre} ${l.detail} ${l.statut}`.toLowerCase().includes(q.toLowerCase()))
  const libelle = Object.fromEntries(FAMILLES_HIST)
  const exporter = () => {
    const csv = ['Date;Type;Objet;Détail;Statut', ...lignes.map(l => [new Date(l.date).toLocaleDateString('fr-FR'), libelle[l.type] || l.type, l.titre, (l.detail || '').replace(/;/g, ','), l.statut].join(';'))].join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `historique-guest-house-${debut}-au-${fin}.csv`; a.click()
  }
  return (
    <div className="gh-page" style={{ padding: '16px 16px 40px', maxWidth: 1200, margin: '0 auto' }}>
      <style>{STYLES_PAGE}</style>
      <h1 style={{ margin: '0 0 2px', fontSize: 22, color: '#0f172a' }}>📋 Historique · Guest House</h1>
      <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>Séjours terminés, hébergements hors Guest House, demandes traitées, voyages des expatriés et pannes clôturées.</div>
      <div style={{ ...carte, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Du<br /><input type="date" value={debut} max={fin} onChange={e => setDebut(e.target.value)} style={{ ...inp, width: 'auto' }} /></label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Au<br /><input type="date" value={fin} min={debut} onChange={e => setFin(e.target.value)} style={{ ...inp, width: 'auto' }} /></label>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Rechercher un nom, une chambre…" aria-label="Rechercher" style={{ ...inp, width: 'auto', flex: '1 1 200px' }} />
        <button type="button" onClick={exporter} disabled={!lignes.length} style={{ ...btn('#047857'), opacity: lignes.length ? 1 : 0.5 }}>📤 Export CSV</button>
      </div>
      <div role="tablist" aria-label="Type" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {FAMILLES_HIST.map(([k, l]) => (
          <button key={k || 'tout'} type="button" role="tab" aria-selected={type === k} onClick={() => setType(k)}
            style={btn(type === k ? '#1e3a8a' : '#fff', type === k ? '#fff' : '#0f172a')}>{l}</button>
        ))}
      </div>
      <div role="region" aria-label="Tableau, défile sur le côté" tabIndex={0} style={{ ...carte, padding: 0, overflowX: 'auto' }}>
        {!data ? attente : !lignes.length ? <div style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>Rien sur cette période.</div> : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 680 }}>
            <thead><tr style={{ background: '#f8fafc', textAlign: 'left' }}>
              {['Date', 'Type', 'Objet', 'Détail', 'Statut'].map(h => <th key={h} style={{ padding: '10px 12px', fontSize: 12, color: '#475569' }}>{h}</th>)}
            </tr></thead>
            <tbody>{lignes.map((l, i) => (
              <tr key={i} style={{ borderTop: '1px solid #f1f5f9' }}>
                <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{new Date(l.date).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{libelle[l.type] || l.type}</td>
                <td style={{ padding: '9px 12px', fontWeight: 600 }}>{l.titre}</td>
                <td style={{ padding: '9px 12px', color: '#475569' }}>{l.detail || '—'}</td>
                <td style={{ padding: '9px 12px' }}>{l.statut}</td>
              </tr>))}</tbody>
          </table>
        )}
      </div>
    </div>
  )
}
