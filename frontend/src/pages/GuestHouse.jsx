// 🏨 Guest House (15/12/2026) — extension de SITELIFE, pas une autre application.
// Supervision (voyages / hébergements des expatriés, préparatifs), jumeau numérique 3D, administration
// métier (niveaux, appartements, pièces, séjours), modélisation géométrique (plan) et SIG.
// Données : backend/guesthouse/ (+ demandes et voyages existants). Rien d'inventé.
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import { accesGuestHouse } from '../constants/roleNav'
import { guesthouseAPI, incidents as incidentsAPI } from '../api'
import { useNavigate } from 'react-router-dom'
import { toast, confirmDialog } from '../toast'
import { COULEURS_ETAT, LIBELLES_ETAT } from '../utils/guestHouse3d'
import FicheEspace from '../components/guesthouse/FicheEspace'
import ImportTableau from '../components/ImportTableau'
import { useIsMobile } from '../hooks/useIsMobile'

const Vue3D = lazy(() => import('../components/guesthouse/Vue3DGuestHouse'))
const PlanEditeur = lazy(() => import('../components/guesthouse/PlanEditeur'))
const CarteGuestHouse = lazy(() => import('../components/guesthouse/CarteGuestHouse'))

const attente = <div role="status" style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>⏳ Chargement…</div>
const inp = { padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, width: '100%', boxSizing: 'border-box', background: '#fff' }
const carte = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 14 }
const btn = (fond = '#1e3a8a', texte = '#fff') => ({ padding: '8px 13px', borderRadius: 9, border: fond === '#fff' ? '1px solid #cbd5e1' : 'none', background: fond, color: texte, fontWeight: 700, fontSize: 13, cursor: 'pointer', transition: 'background-color .15s ease-out, transform .1s ease-out' })
const fmtJ = d => d ? new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short' }) : '—'
const fmtH = d => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
const erreur = e => {
  const d = e?.response?.data
  if (!d) return 'Action impossible.'
  if (typeof d === 'string') return d
  if (d.error || d.detail) return d.error || d.detail
  const k = Object.keys(d)[0]
  return k ? `${k === 'non_field_errors' ? '' : k + ' : '}${[].concat(d[k])[0]}` : 'Action impossible.'
}

// Styles de la page (ui-ux-pro-max, 16/12/2026) : anneau de focus visible au clavier, survol seulement
// avec une souris, cibles tactiles ≥ 44 px au doigt, aucune animation si l'utilisateur les réduit.
const STYLES_PAGE = `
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
.gh-page .gh-3d-grille { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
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
function Fenetre({ titre, onClose, largeur = 440, children }) {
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
function syntheseChambres(maquette) {
  const c = { total: 0, occupe: 0, reserve: 0, disponible: 0, indisponible: 0 }
  ;(maquette?.niveaux || []).forEach(n => n.appartements.forEach(a => (a.pieces || []).forEach(p => {
    if (!p.est_chambre) return
    c.total += 1
    if (p.etat_affiche === 'occupe') c.occupe += 1
    else if (p.etat_affiche === 'reserve') c.reserve += 1
    else if (p.etat_affiche === 'disponible') c.disponible += 1
    else c.indisponible += 1
  })))
  return c
}

// Admin Guest House (pas Super Admin) : la supervision EST son tableau de bord (« / ») ; la page Guest House ne
// garde que le bâtiment (16/12/2026, Edgar : « tableau de bord et Guest House, tout est mélangé »)
const estAdminGHSeul = user => user?.profile?.role === 'admin_guesthouse' && !user?.is_staff && !user?.is_superuser

// Chargement partagé : page Guest House (3D + carte) et Paramétrage (Administration / Modélisation)
function useDonneesGuestHouse(autorise) {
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
function ChoixTypeResident({ valeur, onChange, style }) {
  return (
    <label style={{ fontSize: 12, display: 'grid', gap: 3, ...style }}>Type de résident
      <select value={valeur || ''} onChange={e => onChange(e.target.value)} style={inp}>
        <option value="">— Non précisé —</option>
        {TYPES_RESIDENT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  )
}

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
            <h2 id="gh-titre-3d" style={{ ...titreSection, marginTop: 4 }}>🏢 Bâtiment 3D</h2>
            <Batiment3D maquette={maquette} entree={entree} onFiche={(type, id) => setFiche({ type, id })} onAdmin={versAdministration} />
          </section>
          <section aria-labelledby="gh-titre-carte" id="gh-carte">
            <h2 id="gh-titre-carte" style={titreSection}>📍 Plan de situation</h2>
            <Suspense fallback={attente}>
              <CarteGuestHouse key={batiment.id + JSON.stringify(batiment.emprise_geojson)} batiment={batiment} peutModifier
                onOuvrir3D={() => document.getElementById('gh-titre-3d')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                onEnregistrer={async f => {
                  const v = Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x === '' ? null : x]))
                  try { await guesthouseAPI.batiments.geometrie(batiment.id, v); toast.success('Position enregistrée.'); chargerBatiments() } catch (e) { toast.error(erreur(e)) }
                }} />
            </Suspense>
          </section>
        </>
      )}
      {/* Super Admin : la supervision (demandes, préparatifs, voyages) reste sur sa page Guest House, sous le
          bâtiment ; l'Admin GH l'a sur son tableau de bord. */}
      {!estAdminGHSeul(user) && (
        <section aria-labelledby="gh-titre-sup">
          <h2 id="gh-titre-sup" style={titreSection}>📊 Supervision</h2>
          <ResidentsDeparts />
          <Supervision batiment={batiment} maquette={maquette} onMaj={chargerMaquette} />
        </section>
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
export function ParametrageGuestHouse({ section = 'admin' }) {
  const { user } = useStore()
  const navigate = useNavigate()
  const autorise = accesGuestHouse(user)
  const { batiments, bId, setBId, maquette, erreurChargement, chargerBatiments, chargerMaquette, batiment } = useDonneesGuestHouse(autorise)
  const [fiche, setFiche] = useState(null)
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
      {section === 'admin' && batiments && !batiment && <CreationBatiment onCree={b => { chargerBatiments().then(() => setBId(b.id)) }} />}
      {section === 'modelisation' && batiments && !batiment && (
        <div style={{ ...carte, maxWidth: 560 }}>Aucun bâtiment enregistré : créez-le d'abord dans « Guest House · Administration ».</div>
      )}
      {section === 'admin' && batiment && (
        <>
          <div style={{ marginBottom: 14 }}>
            <ImportTableau titre="📥 Importer la liste des chambres"
              aide={<>Une ligne par chambre : <b>Résidence</b> (appartement / villa), <b>Étage</b> (RDC, 1, 2…), <b>Chambre</b>, et
                facultativement <b>Nom</b>. Ce qui manque est créé dans « {batiment.nom} », ce qui existe déjà est conservé ; rien n'est
                modifié ni supprimé. Code créé : Résidence-Chambre (ex. A1-2).</>}
              modele={{ nom: 'modele_chambres_guest_house.csv', lignes: [['Résidence', 'Étage', 'Chambre', 'Nom'], ['A1', 'RDC', '1', ''], ['A1', 'RDC', '2', '']] }}
              colonnes={[{ cle: 'residence', label: 'Résidence' }, { cle: 'etage', label: 'Étage', rendu: l => (l.etage === 0 ? 'RDC' : l.etage) },
                { cle: 'chambre', label: 'Code chambre' }, { cle: 'nom', label: 'Nom' },
                { cle: 'action', label: '', rendu: l => (l.action === 'creer' ? '➕ à créer' : '✔️ existe déjà') }]}
              envoyer={(f, confirmer) => guesthouseAPI.batiments.importChambres(batiment.id, f, confirmer)}
              resume={r => `${r.a_creer.niveaux} étage(s), ${r.a_creer.appartements} résidence(s), ${r.a_creer.chambres} chambre(s) ${r.importe ? 'créé(s)' : 'à créer'} — ${r.lignes.length} ligne(s) lue(s)`}
              onImporte={() => { chargerMaquette(); chargerBatiments() }} />
          </div>
          <Administration batiment={batiment} maquette={maquette} onMaj={() => { chargerMaquette(); chargerBatiments() }} onFiche={(type, id) => setFiche({ type, id })} />
        </>
      )}
      {section === 'modelisation' && batiment && <Modelisation batiment={batiment} maquette={maquette} onMaj={chargerMaquette} />}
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
  const pastilles = [['occupe', c.occupe], ['reserve', c.reserve], ['disponible', c.disponible], ['indisponible', c.indisponible]]
  return (
    <header style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)', color: '#fff', borderRadius: 16, padding: '16px 18px', marginBottom: 12,
      display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#bfdbfe' }}>{surtitre}</div>
        <h1 style={{ margin: '2px 0 0', fontSize: 22, lineHeight: 1.25, textWrap: 'balance', color: '#fff' }}>🏨 {batiment ? batiment.nom : 'Guest House'}</h1>
        <div style={{ fontSize: 13, color: '#cbd5e1', marginTop: 2 }}>
          {batiment ? `${batiment.code} · ${maquette?.niveaux?.length ?? '…'} niveau(x) · jumeau numérique, voyages et logistique` : 'Jumeau numérique · voyages et logistique'}
        </div>
        {batiments?.length > 1 && (
          <select value={bId || ''} onChange={e => setBId(Number(e.target.value))} aria-label="Bâtiment affiché"
            style={{ ...inp, width: 'auto', marginTop: 8, background: 'rgba(255,255,255,.12)', color: '#fff', borderColor: 'rgba(255,255,255,.3)' }}>
            {batiments.map(b => <option key={b.id} value={b.id} style={{ color: '#0f172a' }}>{b.code} — {b.nom}</option>)}
          </select>
        )}
      </div>
      {c.total > 0 && (
        <div style={{ flex: '1 1 280px', minWidth: 0, background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.16)', borderRadius: 12, padding: '10px 12px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 26, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{taux} %</span>
            <span style={{ fontSize: 13, color: '#cbd5e1' }}>des chambres occupées · {c.occupe}/{c.total}</span>
          </div>
          <div role="img" aria-label={`Chambres : ${c.occupe} occupées, ${c.reserve} réservées, ${c.disponible} disponibles, ${c.indisponible} indisponibles`}
            style={{ display: 'flex', height: 8, borderRadius: 99, overflow: 'hidden', background: 'rgba(255,255,255,.15)', margin: '8px 0' }}>
            {pastilles.map(([k, n]) => n > 0 && <span key={k} style={{ width: `${(n / c.total) * 100}%`, background: COULEURS_ETAT[k === 'indisponible' ? 'maintenance' : k] || '#94a3b8' }} />)}
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: '#e2e8f0' }}>
            {pastilles.map(([k, n]) => (
              <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: COULEURS_ETAT[k === 'indisponible' ? 'maintenance' : k] || '#94a3b8' }} />
                {{ occupe: 'Occupées', reserve: 'Réservées', disponible: 'Libres', indisponible: 'Indisponibles' }[k]} <b style={{ fontVariantNumeric: 'tabular-nums' }}>{n}</b>
              </span>
            ))}
          </div>
        </div>
      )}
    </header>
  )
}

// ── Création du bâtiment (aucun bâtiment, aucun niveau n'est créé d'office) ───────────────────
function CreationBatiment({ onCree }) {
  const [f, setF] = useState({ code: '', nom: '', description: '', nb_niveaux_prevus: 6 })
  const creer = async () => {
    try { const r = await guesthouseAPI.batiments.create(f); toast.success('Bâtiment créé. Ajoutez maintenant ses niveaux.'); onCree(r.data) }
    catch (e) { toast.error(erreur(e)) }
  }
  return (
    <div style={{ ...carte, maxWidth: 560 }}>
      <b>Aucun bâtiment Guest House enregistré.</b>
      <p style={{ fontSize: 13, color: '#64748b' }}>Saisissez le bâtiment tel que décrit par le client ; ses niveaux, appartements et pièces s'ajoutent ensuite dans « Administration ».</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
        <input placeholder="Identifiant (ex. GH)" value={f.code} onChange={e => setF({ ...f, code: e.target.value })} style={inp} />
        <input placeholder="Nom" value={f.nom} onChange={e => setF({ ...f, nom: e.target.value })} style={inp} />
        <label style={{ fontSize: 12, color: '#475569' }}>Nombre de niveaux<input type="number" min={1} max={60} value={f.nb_niveaux_prevus} onChange={e => setF({ ...f, nb_niveaux_prevus: e.target.value })} style={inp} /></label>
      </div>
      <textarea placeholder="Description (facultatif)" rows={2} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} style={{ ...inp, marginTop: 8 }} />
      <button type="button" onClick={creer} style={{ ...btn(), marginTop: 10 }} disabled={!f.code || !f.nom}>Créer le bâtiment</button>
    </div>
  )
}

// ── Supervision ────────────────────────────────────────────────────────────────────────────────
function Liste({ id, titre, vide, children, nb }) {
  const plein = React.Children.toArray(children).length > 0
  return (
    <section id={id} aria-label={titre} style={{ ...carte, minWidth: 0, scrollMarginTop: 80 }}>
      <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14, margin: '0 0 8px', color: '#0f172a' }}>
        <span style={{ flex: 1, minWidth: 0 }}>{titre}</span>
        {nb != null && <span style={{ background: nb ? '#eff6ff' : '#f1f5f9', color: nb ? '#1d4ed8' : '#64748b', borderRadius: 99, padding: '2px 9px', fontSize: 12, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{nb}</span>}
      </h2>
      {plein ? children : <div style={{ fontSize: 13, color: '#64748b', padding: '10px 0', textAlign: 'center' }}>✓ {vide}</div>}
    </section>
  )
}
const ligne = { padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }

function Supervision({ maquette, onMaj }) {
  const [t, setT] = useState(null)
  const [attrib, setAttrib] = useState(null)
  const [refus, setRefus] = useState(null)   // { demande, motif }
  // Attribution : chambres RÉELLEMENT libres sur les dates ; si aucune → hôtel ou « se loge lui-même »
  const ouvrirAttribution = async d => {
    setAttrib({ demande: d, piece: '', libres: null, externe: null })
    try {
      const r = await guesthouseAPI.chambresLibres(d.date_debut, d.date_fin || d.date_debut)
      const libres = r.data.chambres || []
      setAttrib(a => a && a.demande.id === d.id ? { ...a, libres, externe: libres.length ? null : { solution: 'hotel', nom_hotel: '', adresse: '', notes: '' } } : a)
    } catch (e) { toast.error(erreur(e)); setAttrib(null) }
  }
  const validerExterne = async () => {
    const x = attrib.externe
    try {
      await guesthouseAPI.horsGuestHouse(attrib.demande.id, x)
      toast.success(x.solution === 'hotel' ? 'Hébergement à l\'hôtel enregistré — la personne est prévenue.' : 'Enregistré : la personne se loge par ses propres moyens (prévenue).')
      setAttrib(null); charger()
    } catch (e) { toast.error(erreur(e)) }
  }
  const charger = useCallback(() => guesthouseAPI.tableau().then(r => setT(r.data)).catch(e => toast.error(erreur(e))), [])
  useEffect(() => { charger(); const i = setInterval(charger, 60000); return () => clearInterval(i) }, [charger])
  if (!t) return attente
  const c = t.compteurs
  const apts = (maquette?.niveaux || []).flatMap(n => n.appartements.map(a => ({ ...a, niveau: n.nom })))
  const prete = async (o, fait) => { try { await guesthouseAPI.occupations.preparee(o.id, fait); charger(); onMaj() } catch (e) { toast.error(erreur(e)) } }
  const attribuer = async () => {
    if (!attrib.piece) { toast.error('Choisissez la chambre.'); return }
    try { await guesthouseAPI.attribuer(attrib.demande.id, { piece: attrib.piece, type_resident: attrib.type_resident || '' }); toast.success(attrib.demande.transit ? 'Chambre attribuée — le voyageur est prévenu.' : 'Chambre attribuée — demande validée, le résident est prévenu.'); setAttrib(null); charger(); onMaj() }
    catch (e) { toast.error(erreur(e)) }
  }
  const tuiles = [['📝', 'Nouvelles demandes', c.nouvelles_demandes, '#1d4ed8', 'gh-l-demandes'], ['⚠️', 'Modifications (30 j)', c.modifications_30j, '#b45309', 'gh-l-modifs'],
    ['🛬', 'Arrivées à venir', c.arrivees, '#047857', 'gh-l-voyages'], ['🛫', 'Départs à venir', c.departs, '#7c3aed', 'gh-l-voyages'],
    ['🛏️', 'Hébergements à attribuer', c.demandes_hebergement, '#0e7490', 'gh-l-hebergement'], ['🧹', 'Logements à préparer', c.a_preparer, '#b91c1c', 'gh-l-preparer']]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {tuiles.map(([i, l, n, col, cible]) => (
          // Tuile = raccourci vers la liste détaillée (motif « chiffres puis détail »)
          <button key={l} type="button" className="gh-tuile" onClick={() => document.getElementById(cible)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            aria-label={`${l} : ${n}. Voir la liste`}
            style={{ ...carte, padding: '12px 12px 12px 14px', textAlign: 'left', borderLeft: `4px solid ${n ? col : '#e2e8f0'}`, font: 'inherit', color: 'inherit',
              transition: 'border-color .15s ease-out, box-shadow .15s ease-out' }}>
            <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}><span aria-hidden="true">{i}</span> {l}</div>
            <div style={{ fontSize: 26, fontWeight: 800, color: n ? col : '#64748b', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>{n}</div>
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', gap: 12 }}>
        <Liste id="gh-l-preparer" titre="🧹 Préparatifs restant à faire (14 j)" nb={t.a_preparer.length} vide="Rien à préparer.">
          {t.a_preparer.map(o => (
            <div key={o.id} style={{ ...ligne, display: 'flex', gap: 8, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}><b>{o.appartement_code}{o.piece_code ? ` · ${o.piece_code}` : ''}</b> — {o.occupant_nom}<div style={{ color: '#64748b', fontSize: 12 }}>arrivée {fmtJ(o.date_arrivee)}</div></div>
              <button type="button" onClick={() => prete(o, true)} style={btn('#047857')}>✅ Prêt</button>
            </div>
          ))}
        </Liste>
        <Liste id="gh-l-modifs" titre="⚠️ Modifications de voyages / hébergements" nb={t.modifications.length} vide="Aucune modification sur 30 jours.">
          {t.modifications.map((m, i) => (
            <div key={i} style={ligne}>
              <b>{m.nom || '—'}</b> <span style={{ color: '#64748b', fontSize: 12 }}>· {m.genre === 'demande' ? 'sa demande' : 'voyage'} · {fmtH(m.date)} par {m.par}</span>
              {m.changements.map((x, j) => <div key={j} style={{ fontSize: 12, color: '#334155' }}>• {x.champ} : <s style={{ color: '#64748b' }}>{String(x.avant ?? '—')}</s> → <b>{String(x.apres ?? '—')}</b></div>)}
            </div>
          ))}
        </Liste>
        <Liste id="gh-l-demandes" titre="📝 Nouvelles demandes d'expatriés" nb={t.nouvelles_demandes.length} vide="Aucune demande en attente.">
          {t.nouvelles_demandes.map(d => (
            <div key={d.id} style={ligne}>
              <b>{d.nom}</b> <span style={{ color: '#64748b', fontSize: 12 }}>· {d.type_demande === 'voyage' ? '✈️ voyage' : '🛏️ hébergement'} · {d.statut_label}</span>
              <div style={{ fontSize: 12, color: '#334155' }}>
                {fmtJ(d.date_debut)}{d.heure_embarquement ? ` · embarquement ${d.heure_embarquement}` : ''}{d.lieu_embarquement ? ` · ${d.lieu_embarquement}` : ''}
                {d.type_demande === 'voyage' && (d.origine || d.destination) ? ` · ${d.origine || '—'} → ${d.destination || '—'}` : ''}
                {d.numero_vol ? ` · vol ${d.numero_vol}` : ''}{d.arrivee_estimee ? ` · arrivée estimée ${fmtH(d.arrivee_estimee)}` : ''}
              </div>
            </div>
          ))}
        </Liste>
        <Liste id="gh-l-voyages" titre="🧳 Voyages des expatriés (30 j)" nb={t.voyages.length} vide="Aucun voyage prévu.">
          {t.voyages.map(v => (
            <div key={v.id} style={ligne}>
              <b>{v.sens === 'arrivee' ? '🛬' : '🛫'} {v.nom}</b> <span style={{ color: '#64748b', fontSize: 12 }}>· {v.societe}{v.pays_origine ? ` · ${v.pays_origine}` : ''}</span>
              <div style={{ fontSize: 12, color: '#334155' }}>{fmtJ(v.date_depart)}{v.heure_embarquement ? ` · ${v.heure_embarquement}` : ''}{v.lieu_embarquement ? ` · ${v.lieu_embarquement}` : ''} · {v.origine || '—'} → {v.destination || '—'}{v.numero_vol ? ` · vol ${v.numero_vol}` : ''}{v.arrivee_estimee ? ` · arrivée ${fmtH(v.arrivee_estimee)}` : ''}</div>
            </div>
          ))}
        </Liste>
        <Liste id="gh-l-hebergement" titre="🛏️ Demandes d'hébergement" nb={t.demandes_hebergement.length} vide="Aucune demande d'hébergement.">
          {t.demandes_hebergement.map(d => (
            <div key={d.id} style={{ ...ligne, display: 'flex', gap: 8, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}><b>{d.nom}</b> <span style={{ color: '#64748b', fontSize: 12 }}>· {d.transit ? '🧳 transit (voyage)' : d.hebergement === 'guesthouse' ? 'Guest House' : 'Camp'} · {d.statut_label}</span>
                <div style={{ fontSize: 12 }}>{fmtJ(d.date_debut)} → {fmtJ(d.date_fin)}{d.transit && (d.origine || d.destination) ? ` · ${d.origine || '—'} → ${d.destination || '—'}` : ''}</div></div>
              {d.attribuee ? <span style={{ fontSize: 12, color: d.solution?.type === 'chambre' ? '#047857' : '#b45309', fontWeight: 700, textAlign: 'right' }}>{d.solution?.libelle || 'Attribué'}</span>
                : <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <button type="button" onClick={() => ouvrirAttribution(d)} style={btn('#0e7490')}>Loger</button>
                  {['en_attente', 'proposition'].includes(d.statut) && <button type="button" onClick={() => setRefus({ demande: d, motif: '' })} style={btn('#fff', '#b91c1c')}>Refuser</button>}
                </span>}
            </div>
          ))}
        </Liste>
        <Liste titre="🏨 Arrivées / départs Guest House" nb={t.arrivees_guesthouse.length + t.departs_guesthouse.length} vide="Aucun mouvement prévu.">
          {t.arrivees_guesthouse.map(o => <div key={`a${o.id}`} style={ligne}>🛬 <b>{fmtJ(o.date_arrivee)}</b> — {o.occupant_nom} · {o.appartement_code}{o.preparee ? ' · ✅ prêt' : ' · à préparer'}</div>)}
          {t.departs_guesthouse.map(o => <div key={`d${o.id}`} style={ligne}>🛫 <b>{fmtJ(o.date_depart)}</b> — {o.occupant_nom} · {o.appartement_code}</div>)}
        </Liste>
      </div>
      {refus && (
        <Fenetre titre={`Refuser la demande de ${refus.demande.nom}`} onClose={() => setRefus(null)} largeur={420}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginTop: 10 }}>Motif du refus (obligatoire, transmis au demandeur)
              <textarea rows={3} value={refus.motif} onChange={e => setRefus({ ...refus, motif: e.target.value })} placeholder="Ex. dates indisponibles…" style={{ ...inp, marginTop: 4, fontWeight: 400 }} />
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" style={{ ...btn('#b91c1c'), flex: 1 }} onClick={async () => {
                if (!refus.motif.trim()) { toast.error('Indiquez le motif du refus.'); return }
                try { await guesthouseAPI.refuser(refus.demande.id, refus.motif.trim()); toast.success('Demande refusée, le demandeur est prévenu.'); setRefus(null); charger() } catch (e) { toast.error(erreur(e)) }
              }}>Refuser</button>
              <button type="button" onClick={() => setRefus(null)} style={btn('#fff', '#0f172a')}>Annuler</button>
            </div>
        </Fenetre>
      )}
      {attrib && (
        <Fenetre titre={`Loger ${attrib.demande.nom}`} onClose={() => setAttrib(null)}>
            <div style={{ fontSize: 12, color: '#64748b', margin: '2px 0 10px' }}>
              {attrib.demande.transit ? '🧳 Passage par la Guest House pendant son voyage · ' : ''}du {fmtJ(attrib.demande.date_debut)} au {fmtJ(attrib.demande.date_fin)}
            </div>
            {attrib.libres === null && <div style={{ fontSize: 13, color: '#64748b' }}>Recherche des chambres libres…</div>}
            {attrib.libres && !attrib.externe && (
              <>
                <select value={attrib.piece} onChange={e => setAttrib({ ...attrib, piece: e.target.value })} style={inp} aria-label="Chambre libre">
                  <option value="">— Choisir une chambre libre ({attrib.libres.length}) —</option>
                  {attrib.libres.map(c => <option key={c.id} value={c.id}>{c.code} · appartement {c.appartement_code} · {c.niveau}</option>)}
                </select>
                <ChoixTypeResident valeur={attrib.type_resident} onChange={v => setAttrib({ ...attrib, type_resident: v })} style={{ marginTop: 8 }} />
                <div style={{ fontSize: 12, color: '#047857', marginTop: 6 }}>
                  {attrib.demande.transit ? 'Le voyageur est prévenu de sa chambre ; son voyage garde sa propre validation.' : 'La demande est validée en même temps et le résident est prévenu.'}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button type="button" onClick={attribuer} style={{ ...btn(), flex: 1 }}>Attribuer la chambre</button>
                  <button type="button" onClick={() => setAttrib({ ...attrib, externe: { solution: 'hotel', nom_hotel: '', adresse: '', notes: '' } })} style={btn('#fff', '#b45309')}>Pas de chambre…</button>
                </div>
              </>
            )}
            {attrib.externe && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13, color: '#b45309', fontWeight: 700, background: '#fffbeb', borderRadius: 10, padding: '8px 10px' }}>
                  {attrib.libres?.length === 0 ? '🏨 Guest House complète sur ces dates.' : 'Pas de chambre à la Guest House pour cette demande.'} Solution :
                </div>
                {[['hotel', '🏨 Hébergé à l\'hôtel'], ['autonome', '🏠 Se loge par ses propres moyens']].map(([v, l]) => (
                  <label key={v} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, cursor: 'pointer' }}>
                    <input type="radio" name="sol-gh" checked={attrib.externe.solution === v} onChange={() => setAttrib({ ...attrib, externe: { ...attrib.externe, solution: v } })} /> {l}
                  </label>
                ))}
                {attrib.externe.solution === 'hotel' && (
                  <>
                    <input value={attrib.externe.nom_hotel} onChange={e => setAttrib({ ...attrib, externe: { ...attrib.externe, nom_hotel: e.target.value } })} placeholder="Nom de l'hôtel (conseillé)" style={inp} />
                    <input value={attrib.externe.adresse} onChange={e => setAttrib({ ...attrib, externe: { ...attrib.externe, adresse: e.target.value } })} placeholder="Adresse / quartier (facultatif)" style={inp} />
                  </>
                )}
                <textarea rows={2} value={attrib.externe.notes} onChange={e => setAttrib({ ...attrib, externe: { ...attrib.externe, notes: e.target.value } })} placeholder="Message pour la personne (facultatif)" style={inp} />
                <div style={{ fontSize: 12, color: '#64748b' }}>La personne est prévenue.{attrib.demande.transit ? '' : ' Sa demande d\'hébergement est traitée avec cette solution.'}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" onClick={validerExterne} style={{ ...btn('#b45309'), flex: 1 }}>Valider cette solution</button>
                  {attrib.libres?.length > 0 && <button type="button" onClick={() => setAttrib({ ...attrib, externe: null })} style={btn('#fff', '#0f172a')}>← Chambres libres</button>}
                </div>
              </div>
            )}
            <button type="button" onClick={() => setAttrib(null)} style={{ ...btn('#fff', '#0f172a'), marginTop: 10, width: '100%' }}>Fermer</button>
        </Fenetre>
      )}
    </div>
  )
}

// ── Bâtiment 3D ────────────────────────────────────────────────────────────────────────────────
function Batiment3D({ maquette, entree, onFiche, onAdmin }) {
  const [mode, setMode] = useState('batiment')
  const [niveauId, setNiveauId] = useState(null)
  const [aptId, setAptId] = useState(null)
  const [eclate, setEclate] = useState(0)
  const [masques, setMasques] = useState([])
  const [modeleActif, setModeleActif] = useState(true)
  // Présentation : maquette blanche « en coupe » (par défaut) ou matières ; façade ouverte ; panneaux de données
  // « Photo » par défaut (16/12/2026) : vrai ciel HDRI (éclairage + reflets) + tonalité AgX
  const [rendu, setRendu] = useState('photo')
  const [facadeOuverte, setFacadeOuverte] = useState(true)
  const [panneaux, setPanneaux] = useState(true)
  // Rendu photoréaliste (lancer de rayons) : passes calculées, demande d'image
  const [photo, setPhoto] = useState(false)
  const [passes, setPasses] = useState(0)
  const [capture, setCapture] = useState(0)
  // Visite à hauteur d'homme (18/12/2026) : l'étage courant (ou le 1er), départ dans l'appartement choisi
  const [visite, setVisite] = useState(false)
  useEffect(() => { setPhoto(false) }, [mode, niveauId, aptId, eclate, masques, modeleActif, rendu, facadeOuverte, panneaux])
  const niveaux = maquette?.niveaux || []
  useEffect(() => {
    if (!entree) return
    setNiveauId(niveaux.find(n => n.appartements.some(a => a.id === entree.id))?.id ?? null)
    setAptId(entree.id); setMode('interieur')
  }, [entree])   // eslint-disable-line react-hooks/exhaustive-deps
  const compte = useMemo(() => {
    const c = {}; niveaux.forEach(n => n.appartements.forEach(a => { c[a.etat_affiche] = (c[a.etat_affiche] || 0) + 1 })); return c
  }, [niveaux])
  const selection = useCallback(s => {
    if (!s) return
    if (s.type === 'niveau') { setNiveauId(s.id); setMode('etage'); return }
    if (s.type === 'appartement') { setNiveauId(s.niveau); setAptId(s.id); onFiche('appartement', s.id); return }
    if (s.type === 'piece') onFiche('piece', s.id)
  }, [onFiche])
  if (!maquette) return attente
  if (!niveaux.length) return <div style={carte}>Aucun niveau saisi. <button type="button" onClick={onAdmin} style={btn()}>Ajouter les niveaux</button></div>
  const modeleDispo = maquette.batiment.a_modele_3d && maquette.batiment.modele_3d_format !== 'ifc'
  const niveauCourant = niveaux.find(n => n.id === niveauId)
  const aptCourant = niveauCourant?.appartements.find(a => a.id === aptId)
  // Rendu photoréaliste : ordinateur seulement (16/12/2026 : sur téléphone, le lancer de rayons sature la carte
  // graphique → perte du contexte WebGL et page plantée). Petit écran tactile ou appareil à peu de mémoire = non.
  const photoPossible = typeof window === 'undefined' || !(
    (window.matchMedia?.('(pointer: coarse)').matches && window.innerWidth < 1024) || (navigator.deviceMemory && navigator.deviceMemory < 4))
  const fil = [['batiment', '🏢 Bâtiment', true], ['etage', niveauCourant ? niveauCourant.nom : 'Étage', !!niveauId], ['interieur', aptCourant ? aptCourant.code : 'Intérieur', !!aptId]]
  const demarrerVisite = () => {
    if (!niveauId && niveaux[0]) setNiveauId(niveaux[0].id)
    setPhoto(false); setVisite(true)
  }
  const etageVisite = d => {
    const i = Math.max(0, niveaux.findIndex(n => n.id === niveauId))
    const n = niveaux[Math.min(niveaux.length - 1, Math.max(0, i + d))]
    if (n && n.id !== niveauId) { setNiveauId(n.id); if (!n.appartements.some(a => a.id === aptId)) setAptId(null) }
  }
  const consigne = visite ? `Visite de ${niveauCourant?.nom || 'l\'étage'}${aptCourant ? ` · départ dans ${aptCourant.code}` : ''} — marchez librement d'une pièce à l'autre ; « ✕ Quitter la visite » pour revenir à la maquette.`
    : photo ? "Rendu en cours : ne bougez pas la vue, l'image s'affine à chaque passe (bouger relance le calcul)."
    : mode === 'batiment' ? 'Touchez un plancher pour ouvrir l\'étage · glisser pour tourner, pincer pour zoomer'
      : mode === 'etage' ? 'Touchez un appartement pour ouvrir sa fiche' : 'Touchez une pièce pour ouvrir sa fiche'
  const bascule = (actif, onClick, libelle, titre) => (
    <button type="button" aria-pressed={actif} onClick={onClick} title={titre}
      style={{ padding: '7px 11px', borderRadius: 99, fontSize: 12, fontWeight: 700, border: `1px solid ${actif ? '#1e3a8a' : '#cbd5e1'}`,
        background: actif ? '#eef2ff' : '#fff', color: actif ? '#1e3a8a' : '#475569', transition: 'background-color .15s ease-out, border-color .15s ease-out, color .15s ease-out' }}>
      <span aria-hidden="true">{actif ? '✓ ' : ''}</span>{libelle}
    </button>
  )
  return (
    <div className="gh-3d-grille">
      <div style={{ ...carte, padding: 0, overflow: 'hidden', minWidth: 0 }}>
        {/* Barre du haut : fil d'Ariane (bâtiment › étage › appartement) + rendu photoréaliste */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '10px 12px', borderBottom: '1px solid #e2e8f0' }}>
          <nav aria-label="Niveau de détail" style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', flex: '1 1 0', minWidth: 0 }}>
            {fil.map(([k, l, ok], n) => (
              <React.Fragment key={k}>
                {n > 0 && <span aria-hidden="true" style={{ color: '#94a3b8', padding: '0 2px' }}>›</span>}
                <button type="button" disabled={!ok} aria-current={mode === k ? 'page' : undefined} onClick={() => setMode(k)}
                  style={{ border: 'none', borderRadius: 8, padding: '6px 9px', fontSize: 13, fontWeight: mode === k ? 800 : 600,
                    background: mode === k ? '#0f172a' : 'transparent', color: mode === k ? '#fff' : ok ? '#1e3a8a' : '#94a3b8',
                    transition: 'background-color .15s ease-out, color .15s ease-out' }}>{l}</button>
              </React.Fragment>
            ))}
          </nav>
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {photo && (
              <span aria-live="polite" style={{ fontSize: 12, color: '#475569', fontVariantNumeric: 'tabular-nums' }}>
                {passes < 0 ? 'Rendu impossible sur cet appareil' : passes < 2 ? 'Préparation…' : `${passes} passes`}
              </span>
            )}
            {photo && <button type="button" disabled={passes < 20} onClick={() => setCapture(c => c + 1)} title={passes < 20 ? "Disponible après 20 passes" : "Enregistrer l'image"}
              style={{ ...btn('#047857'), opacity: passes < 20 ? 0.5 : 1 }}>💾 Image</button>}
            <button type="button" aria-pressed={visite} onClick={() => (visite ? setVisite(false) : demarrerVisite())}
              title={aptCourant ? `Visiter l'appartement ${aptCourant.code} à hauteur d'homme` : "Visiter l'étage à hauteur d'homme"}
              style={btn(visite ? '#0f172a' : '#1e3a8a')}>🚶<span className="gh-long">{visite ? ' Quitter la visite' : aptCourant ? ` Visiter ${aptCourant.code}` : ' Visite 3D'}</span></button>
            <button type="button" aria-pressed={photo} disabled={!photoPossible || visite} onClick={() => { setPasses(0); setPhoto(p => !p) }}
              title={photoPossible ? undefined : "Le rendu photoréaliste demande la carte graphique d'un ordinateur : il n'est pas proposé sur téléphone (il faisait planter la page)."}
              aria-label={photo ? 'Arrêter le rendu photoréaliste' : 'Rendu photoréaliste'}
              style={btn(photo ? '#b45309' : '#fff', photo ? '#fff' : '#0f172a')}>{photo ? '⏹' : '📸'}<span className="gh-long">{photo ? ' Arrêter le rendu' : ' Rendu photoréaliste'}</span></button>
          </span>
        </div>
        {/* Réglages de présentation */}
        <div className="gh-reglages" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
          <span role="group" aria-label="Présentation" style={{ display: 'inline-flex', padding: 3, gap: 2, background: '#e2e8f0', borderRadius: 10 }}>
            {[['photo', '📷 Photo'], ['maquette', '🏛️ Maquette'], ['realiste', '🎨 Matières']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setRendu(k)} aria-pressed={rendu === k}
                style={{ border: 'none', borderRadius: 8, padding: '6px 11px', fontSize: 12, fontWeight: 700, background: rendu === k ? '#fff' : 'transparent', color: rendu === k ? '#0f172a' : '#475569',
                  boxShadow: rendu === k ? '0 1px 2px rgba(15,23,42,.15)' : 'none', transition: 'background-color .15s ease-out, color .15s ease-out, box-shadow .15s ease-out' }}>{l}</button>
            ))}
          </span>
          {mode === 'batiment' && bascule(facadeOuverte, () => setFacadeOuverte(v => !v), '✂️ Façade ouverte', 'Retire la façade avant pour voir l\'intérieur des étages')}
          {mode === 'batiment' && bascule(panneaux, () => setPanneaux(v => !v), '📊 Données par niveau', 'Panneaux d\'occupation au-dessus de chaque niveau')}
          {modeleDispo && bascule(modeleActif, () => setModeleActif(v => !v), '🧊 Modèle importé', 'Affiche le modèle 3D importé (glTF / IFC converti)')}
          {mode === 'batiment' && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, color: '#475569', flex: '1 1 200px', maxWidth: 320 }}>
              Vue éclatée
              <input type="range" min={0} max={1} step={0.05} value={eclate} onChange={e => setEclate(Number(e.target.value))} style={{ flex: 1, accentColor: '#1e3a8a' }}
                aria-valuetext={`${Math.round(eclate * 100)} %`} />
              <span style={{ width: 38, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{Math.round(eclate * 100)} %</span>
            </label>
          )}
        </div>
        <div style={{ background: '#0b1220', position: 'relative' }}>
          <Suspense fallback={<div role="status" style={{ height: typeof window !== 'undefined' && window.innerWidth < 700 ? 380 : 540, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#cbd5e1', fontSize: 13 }}>⏳ Préparation de la maquette 3D…</div>}>
            <Vue3D maquette={maquette} mode={mode} niveauId={niveauId} appartementId={aptId} eclate={eclate} masques={masques}
              modeleActif={modeleActif && modeleDispo} onSelection={selection} hauteur={typeof window !== 'undefined' && window.innerWidth < 700 ? 380 : 540}
              photo={photo} onPhoto={setPasses} capture={capture} rendu={rendu} facadeOuverte={facadeOuverte} panneaux={panneaux}
              visite={visite} onQuitterVisite={() => setVisite(false)} onEtageVisite={niveaux.length > 1 ? etageVisite : undefined} />
          </Suspense>
        </div>
        <div aria-live="polite" style={{ padding: '8px 12px', fontSize: 12, color: '#475569', borderTop: '1px solid #e2e8f0' }}>👆 {consigne}</div>
      </div>

      {/* Panneau latéral : niveaux (ouvrir / masquer) + légende des états */}
      <aside style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        <section aria-label="Niveaux" style={carte}>
          <h2 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 8px', color: '#0f172a' }}>Niveaux</h2>
          <div className="gh-niveaux">
            {[...niveaux].reverse().map(n => {
              const cache = masques.includes(n.id)
              const actif = n.id === niveauId
              return (
                <div key={n.id} style={{ display: 'flex', alignItems: 'stretch', border: `1px solid ${actif ? '#1e3a8a' : '#e2e8f0'}`, borderRadius: 10, overflow: 'hidden', background: actif ? '#eef2ff' : '#fff' }}>
                  <button type="button" aria-current={actif ? 'true' : undefined} onClick={() => { setNiveauId(n.id); setMode('etage') }}
                    style={{ flex: 1, minWidth: 0, border: 'none', background: 'transparent', padding: '8px 10px', textAlign: 'left', fontSize: 13, fontWeight: 700,
                      color: cache ? '#64748b' : '#0f172a', textDecoration: cache ? 'line-through' : 'none' }}>
                    {n.nom}<span style={{ display: 'block', fontSize: 11, fontWeight: 600, color: '#64748b' }}>{n.appartements.length} appartement(s)</span>
                  </button>
                  <button type="button" aria-pressed={!cache} aria-label={cache ? `Afficher ${n.nom}` : `Masquer ${n.nom}`} title={cache ? 'Afficher' : 'Masquer'}
                    onClick={() => setMasques(m => cache ? m.filter(x => x !== n.id) : [...m, n.id])}
                    style={{ border: 'none', borderLeft: '1px solid #e2e8f0', background: cache ? '#f1f5f9' : 'transparent', width: 44, fontSize: 15 }}>{cache ? '🙈' : '👁️'}</button>
                </div>
              )
            })}
          </div>
          {masques.length > 0 && <button type="button" onClick={() => setMasques([])} style={{ ...btn('#fff', '#1e3a8a'), marginTop: 8, width: '100%' }}>Tout afficher</button>}
        </section>
        <section aria-label="Légende des états" style={carte}>
          <h2 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 8px', color: '#0f172a' }}>Appartements</h2>
          <div style={{ display: 'grid', gap: 6 }}>
            {Object.entries(LIBELLES_ETAT).filter(([k]) => k !== 'retire').map(([k, l]) => (
              <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: compte[k] ? '#0f172a' : '#64748b' }}>
                <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: 3, background: COULEURS_ETAT[k], opacity: compte[k] ? 1 : 0.45, flexShrink: 0 }} />
                <span style={{ flex: 1 }}>{l}</span>
                <b style={{ fontVariantNumeric: 'tabular-nums' }}>{compte[k] || 0}</b>
              </div>
            ))}
          </div>
          {niveaux.some(n => n.appartements.some(a => !a.geometrie)) && !(modeleActif && modeleDispo) && (
            <div style={{ marginTop: 10, fontSize: 12, color: '#92400e', background: '#fffbeb', borderRadius: 8, padding: '7px 9px' }}>⚠️ Disposition automatique pour les espaces sans géométrie (Paramétrage → Guest House · Modélisation).</div>
          )}
        </section>
      </aside>
    </div>
  )
}

// ── Administration métier ──────────────────────────────────────────────────────────────────────
function Administration({ batiment, maquette, onMaj, onFiche }) {
  const [niveaux, setNiveaux] = useState([])
  const [apts, setApts] = useState([])
  const [types, setTypes] = useState([])
  const [aptSel, setAptSel] = useState(null)
  const [pieces, setPieces] = useState([])
  const [formN, setFormN] = useState({ numero: '', nom: '', hauteur_m: 3 })
  const [formA, setFormA] = useState(null)
  const [formP, setFormP] = useState(null)
  const [formT, setFormT] = useState({ label: '', icone: '', est_chambre: false })
  const [formO, setFormO] = useState(null)
  const [recherche, setRecherche] = useState([])

  const charger = useCallback(() => Promise.all([
    guesthouseAPI.niveaux.list({ batiment: batiment.id }), guesthouseAPI.appartements.list({ batiment: batiment.id, inactifs: 1 }), guesthouseAPI.typesPieces.list(),
  ]).then(([n, a, t]) => { setNiveaux(n.data); setApts(a.data); setTypes(t.data) }).catch(e => toast.error(erreur(e))), [batiment.id])
  const chargerPieces = useCallback(() => { if (aptSel) guesthouseAPI.pieces.list({ appartement: aptSel, inactifs: 1 }).then(r => setPieces(r.data)) }, [aptSel])
  useEffect(() => { charger() }, [charger])
  useEffect(() => { chargerPieces() }, [chargerPieces])
  const apres = () => { charger(); chargerPieces(); onMaj() }
  const etatMaquette = useMemo(() => {
    const m = {}; (maquette?.niveaux || []).forEach(n => n.appartements.forEach(a => { m[`a${a.id}`] = a.etat_affiche; a.pieces.forEach(p => { m[`p${p.id}`] = p.etat_affiche }) })); return m
  }, [maquette])

  const action = async (fn, ok) => { try { const r = await fn(); if (r?.data?.message || ok) toast.success(r?.data?.message || ok); apres(); return true } catch (e) { toast.error(erreur(e)); return false } }
  const supprimer = async (api, id, nom) => {
    if (!(await confirmDialog(`Supprimer ${nom} ? S'il a un historique (séjours, maintenance), il sera seulement retiré du parc.`))) return
    action(() => api.delete(id))
  }
  const listeEq = v => Array.isArray(v) ? v.join(', ') : v

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 12 }}>
      {/* Niveaux */}
      <div style={carte}>
        <b>🧱 Niveaux ({niveaux.length}{batiment.nb_niveaux_prevus ? ` / ${batiment.nb_niveaux_prevus} prévus` : ''})</b>
        {niveaux.map(n => (
          <div key={n.id} style={{ ...ligne, display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ flex: 1 }}><b>{n.nom || `Niveau ${n.numero}`}</b> <span style={{ color: '#64748b' }}>· n° {n.numero} · {n.hauteur_m} m · {n.nb_appartements} appart.</span></span>
            <button type="button" onClick={() => supprimer(guesthouseAPI.niveaux, n.id, n.nom || `le niveau ${n.numero}`)} style={btn('#fff', '#b91c1c')} aria-label="Supprimer le niveau">🗑️</button>
          </div>
        ))}
        <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr 80px auto', gap: 6, marginTop: 8 }}>
          <input type="number" placeholder="N°" value={formN.numero} onChange={e => setFormN({ ...formN, numero: e.target.value })} style={inp} aria-label="Numéro" />
          <input placeholder="Nom (ex. Rez-de-chaussée)" value={formN.nom} onChange={e => setFormN({ ...formN, nom: e.target.value })} style={inp} />
          <input type="number" step="0.1" value={formN.hauteur_m} onChange={e => setFormN({ ...formN, hauteur_m: e.target.value })} style={inp} aria-label="Hauteur (m)" />
          <button type="button" style={btn()} onClick={async () => { if (await action(() => guesthouseAPI.niveaux.create({ ...formN, batiment: batiment.id }), 'Niveau ajouté.')) setFormN({ numero: '', nom: '', hauteur_m: formN.hauteur_m }) }}>＋</button>
        </div>
        <Modele3D batiment={batiment} onMaj={onMaj} />
      </div>

      {/* Appartements */}
      <div style={carte}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ flex: 1 }}>🏠 Appartements ({apts.filter(a => a.actif).length})</b>
          <button type="button" disabled={!niveaux.length} onClick={() => setFormA({ niveau: niveaux[0]?.id, code: '', nom: '', surface_m2: '', etat: 'disponible', equipements: '', description: '' })} style={btn()}>＋ Appartement</button></div>
        {apts.map(a => (
          <div key={a.id} style={{ ...ligne, display: 'flex', gap: 6, alignItems: 'center', opacity: a.actif ? 1 : 0.55, background: a.id === aptSel ? '#eef2ff' : 'transparent' }}>
            <button type="button" onClick={() => setAptSel(a.id)} style={{ flex: 1, minWidth: 0, textAlign: 'left', border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}>
              <b>{a.code}</b> <span style={{ color: '#64748b' }}>· niv. {a.niveau_numero} · {a.capacite} chambre(s) = {a.capacite} résident(s) · {a.nb_pieces} pièces</span>
              {etatMaquette[`a${a.id}`] && <span style={{ marginLeft: 6, width: 9, height: 9, borderRadius: 9, background: COULEURS_ETAT[etatMaquette[`a${a.id}`]], display: 'inline-block' }} title={LIBELLES_ETAT[etatMaquette[`a${a.id}`]]} />}
              {!a.actif && <span style={{ color: '#b91c1c' }}> · retiré</span>}
            </button>
            <button type="button" onClick={() => onFiche('appartement', a.id)} style={btn('#fff', '#0f172a')} aria-label="Fiche">📄</button>
            {a.actif ? <>
              <button type="button" onClick={() => setFormA({ ...a, equipements: listeEq(a.equipements), surface_m2: a.surface_m2 ?? '' })} style={btn('#fff', '#0f172a')} aria-label="Modifier">✏️</button>
              <button type="button" onClick={() => supprimer(guesthouseAPI.appartements, a.id, a.code)} style={btn('#fff', '#b91c1c')} aria-label="Supprimer">🗑️</button>
            </> : <button type="button" onClick={() => action(() => guesthouseAPI.appartements.reactiver(a.id), 'Réactivé.')} style={btn('#fff', '#047857')}>Réactiver</button>}
          </div>
        ))}
        {formA && (
          <div style={{ marginTop: 10, background: '#f8fafc', borderRadius: 10, padding: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 6 }}>
            <select value={formA.niveau} onChange={e => setFormA({ ...formA, niveau: Number(e.target.value) })} style={inp} aria-label="Niveau">{niveaux.map(n => <option key={n.id} value={n.id}>{n.nom || `Niveau ${n.numero}`}</option>)}</select>
            <input placeholder="Identifiant (ex. A201)" value={formA.code} onChange={e => setFormA({ ...formA, code: e.target.value })} style={inp} />
            <input placeholder="Nom / numéro" value={formA.nom} onChange={e => setFormA({ ...formA, nom: e.target.value })} style={inp} />
            <label style={{ fontSize: 12 }}>Surface (m²)<input type="number" step="0.1" value={formA.surface_m2} onChange={e => setFormA({ ...formA, surface_m2: e.target.value })} style={inp} /></label>
            <label style={{ fontSize: 12 }}>Disponibilité<select value={formA.etat} onChange={e => setFormA({ ...formA, etat: e.target.value })} style={inp}><option value="disponible">Disponible</option><option value="maintenance">En maintenance</option><option value="hors_service">Hors service</option></select></label>
            <input placeholder="Équipements (séparés par des virgules)" value={formA.equipements} onChange={e => setFormA({ ...formA, equipements: e.target.value })} style={inp} />
            <textarea placeholder="Description" rows={2} value={formA.description} onChange={e => setFormA({ ...formA, description: e.target.value })} style={inp} />
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" style={{ ...btn(), flex: 1 }} onClick={async () => {
                const { capacite, ...reste } = formA; void capacite
                const d = { ...reste, surface_m2: formA.surface_m2 === '' ? null : formA.surface_m2 }
                if (await action(() => formA.id ? guesthouseAPI.appartements.update(formA.id, d) : guesthouseAPI.appartements.create(d), 'Appartement enregistré.')) setFormA(null)
              }}>Enregistrer</button>
              <button type="button" style={btn('#fff', '#0f172a')} onClick={() => setFormA(null)}>Annuler</button>
            </div>
          </div>
        )}
      </div>

      {/* Pièces de l'appartement choisi */}
      <div style={carte}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ flex: 1 }}>🚪 Pièces {aptSel ? `de ${apts.find(a => a.id === aptSel)?.code}` : ''}</b>
          <button type="button" disabled={!aptSel || !types.length} onClick={() => setFormP({ appartement: aptSel, type_piece: types.find(t => t.actif)?.id, code: '', nom: '', surface_m2: '', etat: 'disponible', equipements: '', description: '' })} style={btn()}>＋ Pièce</button></div>
        {!aptSel && <div style={{ fontSize: 13, color: '#64748b', marginTop: 6 }}>Choisissez un appartement dans la liste.</div>}
        {aptSel && pieces.map(p => (
          <div key={p.id} style={{ ...ligne, display: 'flex', gap: 6, alignItems: 'center', opacity: p.actif ? 1 : 0.55 }}>
            <span style={{ flex: 1, minWidth: 0 }}>{p.type_icone} <b>{p.code}</b> <span style={{ color: '#64748b' }}>· {p.nom || p.type_label}{p.est_chambre ? ' · 1 résident' : ''}</span>{!p.actif && <span style={{ color: '#b91c1c' }}> · retirée</span>}</span>
            <button type="button" onClick={() => onFiche('piece', p.id)} style={btn('#fff', '#0f172a')} aria-label="Fiche">📄</button>
            {p.actif ? <>
              <button type="button" onClick={() => setFormP({ ...p, equipements: listeEq(p.equipements), surface_m2: p.surface_m2 ?? '' })} style={btn('#fff', '#0f172a')} aria-label="Modifier">✏️</button>
              <button type="button" onClick={() => supprimer(guesthouseAPI.pieces, p.id, p.code)} style={btn('#fff', '#b91c1c')} aria-label="Supprimer">🗑️</button>
            </> : <button type="button" onClick={() => action(() => guesthouseAPI.pieces.reactiver(p.id), 'Réactivée.')} style={btn('#fff', '#047857')}>Réactiver</button>}
          </div>
        ))}
        {formP && (
          <div style={{ marginTop: 10, background: '#f8fafc', borderRadius: 10, padding: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 6 }}>
            <select value={formP.type_piece} onChange={e => setFormP({ ...formP, type_piece: Number(e.target.value) })} style={inp} aria-label="Type">{types.filter(t => t.actif || t.id === formP.type_piece).map(t => <option key={t.id} value={t.id}>{t.icone} {t.label}</option>)}</select>
            <input placeholder="Identifiant (ex. A201-CH1)" value={formP.code} onChange={e => setFormP({ ...formP, code: e.target.value })} style={inp} />
            <input placeholder="Nom" value={formP.nom} onChange={e => setFormP({ ...formP, nom: e.target.value })} style={inp} />
            <label style={{ fontSize: 12 }}>Surface (m²)<input type="number" step="0.1" value={formP.surface_m2} onChange={e => setFormP({ ...formP, surface_m2: e.target.value })} style={inp} /></label>
            <label style={{ fontSize: 12 }}>État<select value={formP.etat} onChange={e => setFormP({ ...formP, etat: e.target.value })} style={inp}><option value="disponible">Disponible</option><option value="maintenance">En maintenance</option><option value="hors_service">Hors service</option></select></label>
            <input placeholder="Équipements (virgules)" value={formP.equipements} onChange={e => setFormP({ ...formP, equipements: e.target.value })} style={inp} />
            <textarea placeholder="Description" rows={2} value={formP.description} onChange={e => setFormP({ ...formP, description: e.target.value })} style={inp} />
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" style={{ ...btn(), flex: 1 }} onClick={async () => {
                const d = { ...formP, surface_m2: formP.surface_m2 === '' ? null : formP.surface_m2 }
                if (await action(() => formP.id ? guesthouseAPI.pieces.update(formP.id, d) : guesthouseAPI.pieces.create(d), 'Pièce enregistrée.')) setFormP(null)
              }}>Enregistrer</button>
              <button type="button" style={btn('#fff', '#0f172a')} onClick={() => setFormP(null)}>Annuler</button>
            </div>
          </div>
        )}
        <div style={{ marginTop: 14, borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
          <b style={{ fontSize: 13 }}>Types de pièces</b>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {types.map(t => (
              <span key={t.id} style={{ fontSize: 12, border: '1px solid #e2e8f0', borderRadius: 99, padding: '3px 4px 3px 10px', opacity: t.actif ? 1 : 0.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {t.icone} {t.label}{t.est_chambre ? ' 🛏' : ''}
                <button type="button" aria-label={`Retirer ${t.label}`} onClick={() => supprimer(guesthouseAPI.typesPieces, t.id, t.label)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 11 }}>✕</button>
              </span>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 60px auto auto', gap: 6, marginTop: 6, alignItems: 'center' }}>
            <input placeholder="Nouveau type (ex. Buanderie)" value={formT.label} onChange={e => setFormT({ ...formT, label: e.target.value })} style={inp} />
            <input placeholder="🧺" value={formT.icone} onChange={e => setFormT({ ...formT, icone: e.target.value })} style={inp} aria-label="Icône" />
            <label style={{ fontSize: 12, whiteSpace: 'nowrap' }}><input type="checkbox" checked={formT.est_chambre} onChange={e => setFormT({ ...formT, est_chambre: e.target.checked })} /> chambre</label>
            <button type="button" style={btn()} onClick={async () => {
              const code = formT.label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
              if (code && await action(() => guesthouseAPI.typesPieces.create({ ...formT, code, ordre: types.length }), 'Type ajouté.')) setFormT({ label: '', icone: '', est_chambre: false })
            }}>＋</button>
          </div>
        </div>
      </div>

      {/* Séjours */}
      <div style={carte}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ flex: 1 }}>🛏️ Séjours (occupation)</b>
          <button type="button" disabled={!apts.some(a => a.actif)} onClick={() => setFormO({ appartement: aptSel || apts.find(a => a.actif && a.capacite > 0)?.id || apts.find(a => a.actif)?.id, piece: '', personnel: null, occupant_nom: '', date_arrivee: new Date().toISOString().slice(0, 10), date_depart: '', statut: 'prevue', notes: '', type_resident: '' })} style={btn()}>＋ Séjour</button></div>
        <Sejours maj={maquette} onMaj={apres} />
        {formO && (
          <div style={{ marginTop: 10, background: '#f8fafc', borderRadius: 10, padding: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6 }}>
            <select value={formO.appartement} onChange={e => setFormO({ ...formO, appartement: Number(e.target.value), piece: '' })} style={inp} aria-label="Appartement">{apts.filter(a => a.actif).map(a => <option key={a.id} value={a.id}>{a.code}</option>)}</select>
            <select value={formO.piece} onChange={e => setFormO({ ...formO, piece: e.target.value })} style={inp} aria-label="Chambre">
              <option value="">— Chambre —</option>
              {(maquette?.niveaux || []).flatMap(n => n.appartements).find(a => a.id === formO.appartement)?.pieces.filter(p => p.est_chambre).map(p => <option key={p.id} value={p.id}>{p.code} · {LIBELLES_ETAT[p.etat_affiche]}</option>)}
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
            </div>
            <label style={{ fontSize: 12 }}>Arrivée<input type="date" value={formO.date_arrivee} onChange={e => setFormO({ ...formO, date_arrivee: e.target.value })} style={inp} /></label>
            <label style={{ fontSize: 12 }}>Départ<input type="date" value={formO.date_depart} onChange={e => setFormO({ ...formO, date_depart: e.target.value })} style={inp} /></label>
            <ChoixTypeResident valeur={formO.type_resident} onChange={v => setFormO({ ...formO, type_resident: v })} />
            <label style={{ fontSize: 12 }}>Statut<select value={formO.statut} onChange={e => setFormO({ ...formO, statut: e.target.value })} style={inp}><option value="prevue">Prévu</option><option value="en_cours">En cours</option></select></label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" style={{ ...btn(), flex: 1 }} onClick={async () => {
                if (!formO.piece) { toast.error('Choisissez la chambre : on loge uniquement dans les chambres.'); return }
                const d = { ...formO, date_depart: formO.date_depart || null }
                if (await action(() => guesthouseAPI.occupations.create(d), 'Séjour enregistré.')) setFormO(null)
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
  const changer = async (o, statut) => {
    try {
      if (statut === 'annulee') {
        if (!(await confirmDialog(`Annuler le séjour de ${o.occupant_nom} ?`))) return
        await guesthouseAPI.occupations.delete(o.id)
      } else await guesthouseAPI.occupations.update(o.id, { statut })
      onMaj()
    } catch (e) { toast.error(erreur(e)) }
  }
  if (!liste.length) return <div style={{ fontSize: 13, color: '#64748b', marginTop: 6 }}>Aucun séjour en cours ou prévu.</div>
  return liste.map(o => (
    <div key={o.id} style={{ ...ligne, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ flex: '1 1 180px', minWidth: 0 }}><b>{o.occupant_nom}</b>{o.type_resident ? <span style={{ color: '#1e3a8a', fontWeight: 600 }}> · {libelleType(o.type_resident)}</span> : null} <span style={{ color: '#64748b' }}>· {o.appartement_code}{o.piece_code ? `/${o.piece_code}` : ''} · {fmtJ(o.date_arrivee)} → {fmtJ(o.date_depart)}</span></span>
      {o.statut === 'prevue' && <button type="button" onClick={() => changer(o, 'en_cours')} style={btn('#fff', '#1d4ed8')}>Arrivé</button>}
      {o.statut === 'en_cours' && <button type="button" onClick={() => changer(o, 'terminee')} style={btn('#fff', '#7c3aed')}>Parti</button>}
      <button type="button" onClick={() => changer(o, 'annulee')} style={btn('#fff', '#b91c1c')} aria-label="Annuler le séjour">✕</button>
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
    <div style={{ marginTop: 14, borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
      <b style={{ fontSize: 13 }}>📦 Modèle 3D source (BIM)</b>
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
  const mobile = useIsMobile()
  const charger = useCallback(() => guesthouseAPI.residents().then(r => setData(r.data)).catch(e => { setData(false); toast.error(erreur(e)) }), [])
  useEffect(() => { charger() }, [charger])
  const modifier = async (r, champ, valeur) => {
    setEnCours(r.id)
    try { await guesthouseAPI.occupations.update(r.id, { [champ]: valeur || (champ === 'date_depart' ? null : '') }); await charger() }
    catch (e) { toast.error(erreur(e)) } finally { setEnCours(null) }
  }
  if (data === null) return <section style={carte}>{attente}</section>
  if (data === false) return <section style={carte}>Liste des résidents indisponible.</section>
  const liste = data.residents.filter(r => !filtre || (filtre === 'aucun' ? !r.type_resident : r.type_resident === filtre))
  const puces = [['', 'Tous', data.residents.length], ...TYPES_RESIDENT.map(([k, l]) => [k, l, data.par_type[k] || 0]), ['aucun', 'Non précisé', data.par_type.aucun || 0]]
  const exporter = () => {
    const lignes = [['Résident', 'Société', 'Type', 'Chambre', 'Résidence', 'Étage', 'Arrivée', 'Départ', 'Jours restants']]
    liste.forEach(r => lignes.push([r.occupant, r.societe, r.type_resident_label, r.chambre, r.appartement, r.niveau, r.date_arrivee, r.date_depart || '', r.jours_restants ?? '']))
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
          🛏️ Résidents et dates de départ <span style={{ color: '#475569', fontWeight: 600 }}>({data.residents.length})</span>
        </h2>
        {data.sans_date_depart > 0 && <span style={{ fontSize: 12.5, color: '#b45309', fontWeight: 700 }}>⚠️ {data.sans_date_depart} sans date de départ</span>}
        <button type="button" onClick={exporter} style={btn('#fff', '#1e3a8a')} disabled={!liste.length}>⬇️ CSV</button>
      </div>
      <div role="group" aria-label="Filtrer par type de résident" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {puces.map(([k, l, n]) => (
          <button key={k || 'tous'} type="button" aria-pressed={filtre === k} onClick={() => setFiltre(k)}
            style={{ minHeight: 36, padding: '0 12px', borderRadius: 999, border: '1px solid ' + (filtre === k ? '#1e3a8a' : '#cbd5e1'),
              background: filtre === k ? '#1e3a8a' : '#fff', color: filtre === k ? '#fff' : '#334155', fontWeight: 700, fontSize: 12.5, cursor: 'pointer',
              transition: 'background-color .15s ease-out, color .15s ease-out' }}>{l} · {n}</button>
        ))}
      </div>
      {!liste.length ? <div style={{ fontSize: 13, color: '#475569' }}>Aucun résident {filtre ? 'de ce type ' : ''}en cours ou prévu.</div> : mobile ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          {liste.map(r => (
            <li key={r.id} style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, opacity: enCours === r.id ? 0.6 : 1 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                <b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{r.occupant || '—'}</b>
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
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 720 }}>
            <thead><tr>{['Résident', 'Type', 'Chambre', 'Arrivée', 'Départ', 'Échéance'].map(h => (
              <th key={h} scope="col" style={{ textAlign: 'left', padding: '8px 8px', color: '#334155', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{h}</th>))}</tr></thead>
            <tbody>
              {liste.map(r => (
                <tr key={r.id} style={{ opacity: enCours === r.id ? 0.6 : 1 }}>
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9' }}><b>{r.occupant || '—'}</b>{r.societe ? <div style={{ fontSize: 12, color: '#475569' }}>{r.societe}</div> : null}
                    {r.statut === 'prevue' ? <div style={{ fontSize: 11.5, color: '#1d4ed8', fontWeight: 700 }}>Arrivée prévue</div> : null}</td>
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
                  <td style={{ padding: '7px 8px', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>{echeance(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function TableauBordGuestHouse() {
  const navigate = useNavigate()
  const [batiments, setBatiments] = useState(null)
  const [maquette, setMaquette] = useState(null)
  const [maint, setMaint] = useState(null)
  const [stock, setStock] = useState(null)
  const bId = batiments?.[0]?.id
  const chargerMaquette = useCallback(() => {
    if (bId) guesthouseAPI.batiments.maquette(bId).then(r => setMaquette(r.data)).catch(() => {})
  }, [bId])
  useEffect(() => {
    guesthouseAPI.batiments.list().then(r => setBatiments(r.data.results || r.data)).catch(() => setBatiments([]))
    incidentsAPI.stats().then(r => setMaint(r.data)).catch(() => setMaint(false))
    // Warehouse de la Guest House (séparé du bar du camp, 18/12/2026) : seuils propres à chaque article
    guesthouseAPI.warehouse.articles.list({ actifs: 1 }).then(r => {
      const l = r.data.results || r.data || []
      setStock({ rupture: l.filter(a => Number(a.stock) <= 0).length, faible: l.filter(a => a.stock_bas && Number(a.stock) > 0).length, total: l.length })
    }).catch(() => setStock(false))
  }, [])
  useEffect(() => { chargerMaquette() }, [chargerMaquette])
  const modules = [
    { titre: '🛠️ Maintenance Guest House', lien: '/maintenance', vide: maint === false ? 'Indisponible' : null,
      chiffres: maint ? [['Ouvertes', maint.ouverts ?? 0, '#1d4ed8'], ['SLA dépassé', maint.sla_depasse ?? 0, '#b91c1c'], ['Critiques', maint.critique ?? 0, '#b45309']] : null },
    { titre: '🏬 Warehouse', lien: '/warehouse', vide: stock === false ? 'Indisponible' : null,
      chiffres: stock ? [['Articles', stock.total, '#0f172a'], ['Épuisés', stock.rupture, '#b91c1c'], ['Stock bas', stock.faible, '#b45309']] : null },
  ]
  return (
    <div className="gh-page" style={{ padding: '16px 16px 40px', maxWidth: 1400, margin: '0 auto' }}>
      <style>{STYLES_PAGE}</style>
      <EnTete batiment={batiments?.[0]} batiments={null} maquette={maquette} surtitre="Tableau de bord · Guest House" />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 12, marginBottom: 12 }}>
        {modules.map(m => (
          <button key={m.lien} type="button" className="gh-tuile" onClick={() => navigate(m.lien)} aria-label={`${m.titre} — ouvrir`}
            style={{ ...carte, textAlign: 'left', font: 'inherit', color: 'inherit', transition: 'border-color .15s ease-out, box-shadow .15s ease-out' }}>
            <div style={{ display: 'flex', alignItems: 'center', fontWeight: 800, fontSize: 14, color: '#0f172a', marginBottom: 8 }}>
              <span style={{ flex: 1 }}>{m.titre}</span><span aria-hidden="true" style={{ color: '#64748b' }}>›</span>
            </div>
            {m.vide ? <div style={{ fontSize: 13, color: '#64748b' }}>{m.vide}</div> : !m.chiffres ? <div style={{ fontSize: 13, color: '#64748b' }}>⏳</div> : (
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                {m.chiffres.map(([l, n, col]) => (
                  <div key={l}><div style={{ fontSize: 24, fontWeight: 800, color: n ? col : '#64748b', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>{n}</div>
                    <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>{l}</div></div>
                ))}
              </div>
            )}
          </button>
        ))}
      </div>
      <ResidentsDeparts />
      <Supervision maquette={maquette} onMaj={chargerMaquette} />
    </div>
  )
}


// ── Résidences de la Guest House (« Hébergement & Mobilité › Résidences », 16/12/2026) ─────────────────
// Même rubrique que le camp ; les chambres viennent du jumeau numérique (BIM) — créer une chambre dans
// Administration la fait apparaître ici. État réel du jour, occupant, prochaine arrivée, pannes ouvertes.
export function ResidencesGuestHouse() {
  const [data, setData] = useState(null)
  const [q, setQ] = useState('')
  const [etat, setEtat] = useState('')
  const [fiche, setFiche] = useState(null)
  const navigate = useNavigate()
  const charger = useCallback(() => guesthouseAPI.residences().then(r => setData(r.data)).catch(e => { toast.error(erreur(e)); setData({ chambres: [] }) }), [])
  useEffect(() => { charger() }, [charger])
  const chambres = data?.chambres || []
  const compte = chambres.reduce((c, x) => ({ ...c, [x.etat]: (c[x.etat] || 0) + 1 }), {})
  const filtrees = chambres.filter(c => (!etat || c.etat === etat) && (!q || `${c.code} ${c.appartement_code} ${c.niveau} ${c.occupant} ${c.prochain}`.toLowerCase().includes(q.toLowerCase())))
  const fmt = d => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : ''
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
      ) : (
        <div style={{ ...carte, padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 760 }}>
            <thead><tr style={{ background: '#f8fafc', textAlign: 'left' }}>
              {['Chambre', 'Appartement', 'Niveau', 'État', 'Occupant', 'Prochaine arrivée', 'Pannes'].map(h => <th key={h} style={{ padding: '10px 12px', fontSize: 12, color: '#475569' }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {filtrees.map(c => (
                <tr key={c.id} onClick={() => setFiche(c.id)} style={{ borderTop: '1px solid #f1f5f9', cursor: 'pointer' }}>
                  <td style={{ padding: '10px 12px', fontWeight: 800 }}>{c.code}{c.nom ? <span style={{ fontWeight: 400, color: '#64748b' }}> · {c.nom}</span> : ''}</td>
                  <td style={{ padding: '10px 12px' }}>{c.appartement_code}</td>
                  <td style={{ padding: '10px 12px' }}>{c.niveau}</td>
                  <td style={{ padding: '10px 12px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                    <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 3, background: COULEURS_ETAT[c.etat] }} />{LIBELLES_ETAT[c.etat] || c.etat}</span></td>
                  <td style={{ padding: '10px 12px' }}>{c.occupant ? <>{c.occupant}<div style={{ fontSize: 12, color: '#64748b' }}>{fmt(c.arrivee)} → {c.depart ? fmt(c.depart) : '…'}</div></> : '—'}</td>
                  <td style={{ padding: '10px 12px' }}>{c.prochain ? <>{c.prochain}<div style={{ fontSize: 12, color: '#64748b' }}>{fmt(c.prochaine_arrivee)}</div></> : '—'}</td>
                  <td style={{ padding: '10px 12px', color: c.incidents.length ? '#b91c1c' : '#64748b', fontWeight: c.incidents.length ? 700 : 400 }}>{c.incidents.length ? `🔧 ${c.incidents.length}` : '—'}</td>
                </tr>
              ))}
              {!filtrees.length && <tr><td colSpan={7} style={{ padding: 20, textAlign: 'center', color: '#64748b' }}>Aucune chambre ne correspond.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {fiche && <FicheEspace type="piece" id={fiche} onClose={() => setFiche(null)} onOuvrir={(type, id) => type === 'piece' && setFiche(id)} onChange={charger}
        onEntrer={() => navigate('/guesthouse')} />}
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
          ? <div style={{ padding: 8, overflowX: 'auto' }} dangerouslySetInnerHTML={{ __html: rap.html }} />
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
  ['voyage', '🧳 Voyages'], ['maintenance', '🛠️ Maintenance']]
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
      <div style={{ ...carte, padding: 0, overflowX: 'auto' }}>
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
