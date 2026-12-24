// Recherche des sorties (refaite le 23/12/2026, Edgar : « la recherche d'un lieu n'est pas chic ») : « Où allez-vous ? » posée
// sur la carte ; sur téléphone elle ouvre un écran entier (catégories, derniers lieux, résultats). Icônes au trait, bleu et or.
import React, { useEffect, useRef } from 'react'
import { C } from './guesthouse/ui'
import { couper, texteKm, texteMin } from '../utils/sorties'

export const TRACES = {
  restaurant: 'M7 3v7a2 2 0 0 0 4 0V3M9 12v9M9 3v6M17 3c-2 1-3 3.5-3 6.5V13h3zM17 13v8',
  maquis: 'M5 8h11v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM16 11h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2M5 8c-1-3 2-4 3-3 1-2 4-2 5 0 2-1 4 1 3 3M9 12v5M12 12v5',
  cafe: 'M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1a2.5 2.5 0 0 1 0 5h-1M8 3v3M12 3v3',
  supermarche: 'M3 4h2l2.4 11h10.4L20 7H6M9 20a1 1 0 1 0 0-.01M16 20a1 1 0 1 0 0-.01',
  marche: 'M4 10h16l-1.5 9h-13zM8 10l3-6M16 10l-3-6M9.5 13.5v2.5M14.5 13.5v2.5',
  hotel: 'M3 19V6M3 15h18v4M21 15v-2a3 3 0 0 0-3-3h-7v5M7 12a1.5 1.5 0 1 0 0-.01',
  loisir: 'M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM14 6v12',
  sante: 'M12 5v14M5 12h14', banque: 'M4 10l8-5 8 5zM6 10v7M10 10v7M14 10v7M18 10v7M4 20h16',
  quartier: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21zM12 9.5v.01', recommande: 'M12 4l2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z',
  tout: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z', recent: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 1.5',
  chercher: 'M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.3-4.3', retour: 'M19 12H5m0 0l6-6m-6 6l6 6', effacer: 'M17 7L7 17M7 7l10 10',
}
export const IcoLieu = ({ n, t = 20 }) => <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}><path d={TRACES[n] || TRACES.quartier} /></svg>

// Une couleur et un pictogramme par catégorie, les mêmes sur la carte, dans les filtres et dans la liste (Edgar, 24/12/2026)
export const COULEURS_LIEU = { restaurant: '#c2410c', maquis: '#7e22ce', cafe: '#7c4a21', supermarche: '#0f766e', marche: '#4d7c0f', hotel: '#3949ab', loisir: '#be185d', sante: '#b91c1c', banque: '#334155', quartier: '#33408b' }
const teinte = c => (COULEURS_LIEU[c] ? { background: `${COULEURS_LIEU[c]}1c`, color: COULEURS_LIEU[c] } : undefined)

export const STYLE_RECHERCHE = `
.rs-barre { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 54px; padding: 0 8px 0 16px; border: 1px solid ${C.filet}; border-radius: 16px; background: #fff; color: ${C.encre}; font: 600 16px 'IBM Plex Sans', sans-serif; text-align: left; transition: border-color .15s ease-out, box-shadow .15s ease-out; }
button.rs-barre { cursor: pointer; }
.rs-flotte { position: absolute; z-index: 600; top: 12px; left: 12px; right: 12px; width: auto; border: 0; box-shadow: 0 8px 26px rgba(20,27,51,.24); }
.rs-barre:focus-within { border-color: ${C.marque}; box-shadow: 0 0 0 3px ${C.marqueClair}; }
.rs-barre input { flex: 1; min-width: 0; height: 50px; border: 0; outline: 0; background: none; color: ${C.encre}; font: 600 16px 'IBM Plex Sans', sans-serif; -webkit-appearance: none; appearance: none; }
.rs-barre input:focus { outline: none !important; box-shadow: none !important; }
.rs-barre input::placeholder { color: ${C.doux}; font-weight: 500; } .rs-barre input::-webkit-search-cancel-button { display: none; }
.rs-rond { width: 44px; height: 44px; flex-shrink: 0; display: grid; place-items: center; border: 0; border-radius: 12px; background: none; color: ${C.texte}; cursor: pointer; }
.rs-cats { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; margin: 12px -16px 0; padding: 0 12px 4px; scroll-snap-type: x proximity; }
.rs-cats button { flex: 0 0 84px; scroll-snap-align: start; display: grid; justify-items: center; gap: 6px; padding: 4px 2px; border: 0; background: none; color: ${C.texte}; font: 500 12px/1.2 'IBM Plex Sans', sans-serif; cursor: pointer; }
.rs-cats i { width: 50px; height: 50px; display: grid; place-items: center; border-radius: 16px; background: ${C.marqueClair}; color: ${C.marque}; transition: background-color .15s ease-out, color .15s ease-out; }
.rs-cats button[data-or] i { background: #fff3d1; color: #8a5a00; }
.rs-cats button[aria-pressed=true] { font-weight: 700; color: ${C.marque}; } .rs-cats button[aria-pressed=true] i { background: ${C.marque}; color: #f2b01e; }
.rs-lieu { width: 100%; display: flex; align-items: center; gap: 13px; min-height: 68px; padding: 10px 16px; border: 0; background: #fff; color: inherit; font: inherit; text-align: left; cursor: pointer; transition: background-color .15s ease-out; }
.rs-lieu + .rs-lieu { box-shadow: inset 0 1px 0 #eceff6; } .rs-lieu[aria-current] { background: ${C.marqueClair}; }
.rs-tuile { width: 44px; height: 44px; flex-shrink: 0; display: grid; place-items: center; border-radius: 13px; background: ${C.marqueClair}; color: ${C.marque}; } .rs-tuile[data-or] { background: #fff3d1; color: #8a5a00; }
.rs-lieu mark { background: none; color: ${C.marque}; box-shadow: inset 0 -2px 0 #f2b01e; }
@media (hover: hover) and (pointer: fine) { .rs-lieu:hover { background: ${C.fond}; } .rs-cats button[aria-pressed=false]:hover i { background: #dfe3f4; } }
`

export function LigneLieu({ l, libelle, q, actif, onClick, recent }) {
  const [a, b, c] = couper(l.nom, q)
  return (
    <button type="button" className="rs-lieu" aria-current={actif || undefined} onClick={onClick}>
      <span className="rs-tuile" style={recent ? undefined : teinte(l.categorie)}><IcoLieu n={recent ? 'recent' : l.categorie} /></span>
      <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', overflowWrap: 'anywhere', lineHeight: 1.3 }}>{a}{b && <mark>{b}</mark>}{c}</b>
        <span className="ghx-doux" style={{ display: 'block', marginTop: 2 }}>{l.recommande && <span style={{ color: '#8a5a00', fontWeight: 600 }}>Recommandé · </span>}{[libelle(l.categorie), l.adresse].filter(Boolean).join(' · ')}</span></span>
      <span className="ghx-num" style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700 }}>{l.parRoute ? texteKm(l.distance_m) : l.droit != null ? texteKm(l.droit) : ''}
        {l.parRoute && l.duree_s != null && <span className="ghx-doux" style={{ display: 'block', fontWeight: 400 }}>{texteMin(l.duree_s)}</span>}</span>
    </button>
  )
}

export const Champ = React.forwardRef(({ q, onQ, avant }, ref) => (
  <div className="rs-barre" style={avant ? { paddingLeft: 4 } : undefined}>{avant || <span style={{ color: C.marque, display: 'flex' }}><IcoLieu n="chercher" t={21} /></span>}
    <input ref={ref} type="search" enterKeyHint="search" autoComplete="off" placeholder="Où allez-vous ?" aria-label="Où allez-vous ? Chercher un lieu ou un quartier" value={q} onChange={e => onQ(e.target.value)} />
    {q && <button type="button" className="rs-rond" aria-label="Effacer" onClick={() => { onQ(''); ref?.current?.focus() }}><IcoLieu n="effacer" /></button>}</div>
))
Champ.displayName = 'Champ'

export const Categories = ({ liste, cat, onCat }) => (
  <div className="rs-cats" role="group" aria-label="Catégories">{liste.map(([k, l]) => <button key={k} type="button" aria-pressed={cat === k} data-or={k === 'recommande' || undefined} onClick={() => onCat(cat === k ? '' : k)}><i style={cat === k ? undefined : teinte(k)}><IcoLieu n={k || 'tout'} t={22} /></i><span>{l}</span></button>)}</div>
)

/** Téléphone : écran entier. Fermé par ←, Échap ou le choix d'un lieu. */
export function EcranRecherche({ filtre, setFiltre, categories, lieux, recents, libelle, vide, eloignes, onChoisir, onFermer }) {
  const champ = useRef(null)
  useEffect(() => {
    champ.current?.focus()
    const k = e => e.key === 'Escape' && onFermer()
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const cherche = filtre.q.trim() || filtre.cat
  return (
    <div role="dialog" aria-modal="true" aria-label="Où allez-vous ?" style={{ position: 'fixed', inset: 0, zIndex: 2900, background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start' }}>
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ padding: '10px 16px 12px', borderBottom: `1px solid ${C.filet}`, flexShrink: 0 }}>
          <Champ ref={champ} q={filtre.q} onQ={q => setFiltre({ ...filtre, q })} avant={<button type="button" className="rs-rond" aria-label="Revenir à la carte" onClick={onFermer}><IcoLieu n="retour" t={22} /></button>} />
          <Categories liste={categories} cat={filtre.cat} onCat={cat => setFiltre({ ...filtre, cat })} />
        </div>
        <div style={{ flex: 1, overflowY: 'auto', overscrollBehavior: 'contain', paddingBottom: 'var(--zone-bas, 0px)' }}>
          {!cherche && recents.length > 0 && <><h2 style={{ fontSize: 13.5, padding: '16px 16px 4px', color: C.doux }}>Vos derniers lieux</h2>{recents.map(l => <LigneLieu key={`r${l.id}`} l={l} libelle={libelle} recent onClick={() => onChoisir(l)} />)}</>}
          {lieux.length > 0 && <h2 style={{ fontSize: 13.5, padding: '16px 16px 4px', color: C.doux }}>{cherche ? 'Résultats' : eloignes ? 'Les plus proches' : 'Près de vous'}</h2>}
          {eloignes && <div style={{ padding: '4px 16px 10px', color: C.texte }}>Aucun lieu connu à moins de 20 km. Voici les plus proches.</div>}
          {lieux.slice(0, 60).map(l => <LigneLieu key={l.id} l={l} q={filtre.q} libelle={libelle} onClick={() => onChoisir(l)} />)}
          {!lieux.length && <div style={{ padding: 28, textAlign: 'center', color: C.doux }}>{vide}</div>}
        </div>
      </div>
    </div>
  )
}
