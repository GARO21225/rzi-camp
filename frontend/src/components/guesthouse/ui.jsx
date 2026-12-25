// Briques visuelles de l'espace Guest House (tableau de bord et entrepôt, 23/12/2026) : fond clair, le bleu du logo Roxgold (marque),
// peu de couleur, des chiffres alignés. La couleur ne sert qu'à un ÉTAT (à faire, bas, épuisé, occupé…).
import React, { useEffect, useId, useRef, useState } from 'react'

export const C = {
  encre: '#141b33', texte: '#36405c', doux: '#5a6480', filet: '#dfe3ee', fond: '#f5f7fc',
  marque: '#33408b', marqueClair: '#eceef8', vert: '#1a7340', vertClair: '#e7f5ec', rouge: '#b3261e', rougeClair: '#fdeeec', ambre: '#8a5300', ambreClair: '#fdf3e0', bleu: '#1f5fae', bleuClair: '#e9f1fb',
}

export const STYLE_GH = `
.ghx { color: ${C.encre}; padding: 20px 24px 48px; max-width: 1440px; margin: 0 auto; font-size: 14px; }
.ghx *, .ghx *::before { box-sizing: border-box; }
.ghx h1 { margin: 0; font-size: 24px; line-height: 1.2; font-weight: 700; letter-spacing: -.01em; color: ${C.encre}; }
.ghx h2 { margin: 0; font-size: 15px; line-height: 1.35; font-weight: 700; color: ${C.encre}; }
.ghx-carte { background: #fff; border: 1px solid ${C.filet}; border-radius: 12px; padding: 18px; min-width: 0; }
.ghx-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.ghx-tete { display: flex; align-items: center; gap: 10px 14px; flex-wrap: wrap; }
.ghx-num { font-variant-numeric: tabular-nums; }
.ghx-doux { color: ${C.doux}; font-size: 13px; }
.ghx-btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 40px; padding: 0 14px; border-radius: 9px; border: 1px solid ${C.filet};
  background: #fff; color: ${C.encre}; font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; white-space: nowrap; text-decoration: none;
  transition: background-color .15s ease-out, border-color .15s ease-out, transform .12s ease-out; }
.ghx-btn:active:not(:disabled) { transform: scale(.98); }
.ghx-btn:disabled { opacity: .5; cursor: not-allowed; }
.ghx-btn[data-genre=plein] { background: ${C.marque}; border-color: ${C.marque}; color: #fff; }
.ghx-btn[data-genre=danger] { color: ${C.rouge}; }
.ghx-btn[data-genre=lien] { border-color: transparent; background: transparent; color: ${C.marque}; padding: 0 8px; }
.ghx-btn[aria-pressed=true] { background: ${C.marqueClair}; border-color: ${C.marque}; color: ${C.marque}; }
.ghx-pied > .ghx-btn { flex-basis: auto !important; flex-shrink: 0 !important; max-width: 100%; }
.ghx-btn[data-petit] { min-height: 34px; padding: 0 11px; font-size: 13px; }
.ghx-champ { display: grid; gap: 5px; font-size: 13px; font-weight: 600; color: ${C.texte}; min-width: 0; }
.ghx-in { width: 100%; min-width: 0; max-width: 100%; min-height: 40px; padding: 0 11px; border: 1px solid #c3cadc; border-radius: 9px; background: #fff; color: ${C.encre}; font: inherit; font-size: 14px; font-weight: 400; }
textarea.ghx-in { padding: 9px 11px; }
.ghx-in:focus { outline: 2px solid ${C.marque}; outline-offset: 0; border-color: ${C.marque}; }
.ghx button:focus-visible, .ghx a:focus-visible, .ghx [tabindex]:focus-visible { outline: 2px solid ${C.marque}; outline-offset: 2px; }
.ghx-badge { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 6px; font-size: 12.5px; font-weight: 600; white-space: nowrap; }
.ghx-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.ghx-table th { text-align: left; padding: 9px 12px; font-size: 12.5px; font-weight: 600; color: ${C.doux}; border-bottom: 1px solid ${C.filet}; white-space: nowrap; background: #fff; }
.ghx-table td { padding: 11px 12px; border-bottom: 1px solid #eceff6; vertical-align: middle; }
.ghx-table tr:last-child td { border-bottom: 0; }
.ghx-table .d { text-align: right; }
@media (hover: hover) and (pointer: fine) {
  .ghx-btn:not(:disabled):hover { background: ${C.fond}; border-color: #b4bdd6; }
  .ghx-btn[data-genre=plein]:not(:disabled):hover { background: #28336f; border-color: #28336f; }
  .ghx-ligne:hover td, .ghx-ligne-l:hover { background: ${C.fond}; }
}
@media (pointer: coarse) { .ghx-btn, .ghx-btn[data-petit], .ghx-in { min-height: 44px; } .ghx-in { font-size: 16px; } }
@media (max-width: 767px) { .ghx { padding: 16px 14px 40px; } .ghx h1 { font-size: 21px; } .ghx-carte { padding: 14px; } }
@media (prefers-reduced-motion: reduce) { .ghx *, .ghx-panneau { transition: none !important; animation: none !important; } }
@keyframes ghx-entre { from { transform: translateX(24px); opacity: 0 } to { transform: none; opacity: 1 } }
`

const TRACES = {
  plus: 'M12 5v14M5 12h14', moins: 'M5 12h14', entree: 'M12 4v11m0 0-4-4m4 4 4-4M5 20h14', sortie: 'M12 15V4m0 0L8 8m4-4 4 4M5 20h14',
  compter: 'M9 5h6M9 3h6v4H9zM7 5H5v16h14V5h-2M9 13l2 2 4-4', export: 'M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3', imprimer: 'M6 9V3h12v6M6 18H4v-8h16v8h-2M7 14h10v7H7z',
  crayon: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', corbeille: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5', fermer: 'M18 6 6 18M6 6l12 12', chevron: 'M9 6l6 6-6 6', arrivee: 'M4 12h11m0 0-4-4m4 4-4 4M20 4v16', depart: 'M9 12h11m0 0-4-4m4 4-4 4M4 4v16',
  outil: 'M14.5 6.5a4 4 0 0 0 5 5L11 20a2.1 2.1 0 0 1-3-3l8.5-8.5a4 4 0 0 0-2-2z', alerte: 'M12 4l9 16H3zM12 10v4M12 17v.5', coche: 'M5 12l5 5L20 7', lit: 'M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5',
  chercher: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', horloge: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2', importer: 'M12 15V3m0 0L8 7m4-4 4 4M4 15v5h16v-5', valise: 'M3 8h18v12H3zM9 8V4h6v4',
}
export const Ico = ({ n, t = 16 }) => (
  <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}><path d={TRACES[n]} /></svg>
)

export const Btn = ({ genre, petit, ico, children, ...p }) => (
  <button type="button" className="ghx-btn" data-genre={genre} data-petit={petit || undefined} {...p}>{ico && <Ico n={ico} />}{children}</button>
)

const TONS = { rouge: [C.rouge, C.rougeClair], ambre: [C.ambre, C.ambreClair], vert: [C.vert, C.vertClair], marque: [C.marque, C.marqueClair], bleu: [C.bleu, C.bleuClair], gris: [C.doux, '#eef1f8'] }
export const Badge = ({ ton = 'gris', ico, children }) => (
  <span className="ghx-badge" style={{ color: TONS[ton][0], background: TONS[ton][1] }}>{ico && <Ico n={ico} t={13} />}{children}</span>
)

export const Champ = ({ label, children, style }) => <label className="ghx-champ" style={style}>{label}{children}</label>

/** Fenêtre (centrée) ou panneau (à droite) : Échap ferme, focus à l'intérieur puis rendu à l'ouverture. */
export function Fenetre({ titre, sous, onClose, largeur = 480, panneau = false, children, pied }) {
  const id = useId(), ref = useRef(null)
  useEffect(() => {
    const avant = document.activeElement
    ref.current?.querySelector('[data-focus], input, select, textarea')?.focus()
    // Une fenêtre ouverte par-dessus une autre : Échap ne ferme que celle du dessus
    const k = e => { if (e.key === 'Escape' && [...document.querySelectorAll('.ghx-panneau')].pop() === ref.current) { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', k)
    return () => { window.removeEventListener('keydown', k); avant?.focus?.() }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ghx-voile" onMouseDown={e => e.target === e.currentTarget && onClose()} style={{ position: 'fixed', inset: 0, zIndex: panneau ? 2900 : 3000, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)',
      display: 'flex', alignItems: panneau ? 'stretch' : 'center', justifyContent: panneau ? 'flex-end' : 'center', padding: panneau ? 0 : 16 }}>
      <div ref={ref} className="ghx-panneau" role="dialog" aria-modal="true" aria-labelledby={id} style={{ background: '#fff', width: `min(${largeur}px, 100%)`, display: 'flex', flexDirection: 'column', color: C.encre,
        ...(panneau ? { height: '100%', animation: 'ghx-entre .22s cubic-bezier(.23,1,.32,1)' } : { borderRadius: 14, maxHeight: '90vh' }) }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '16px 18px 12px', borderBottom: `1px solid ${C.filet}`, position: 'sticky', top: 0, background: '#fff', zIndex: 1, borderRadius: panneau ? 0 : '14px 14px 0 0' }}>
          <div style={{ flex: 1, minWidth: 0 }}><h2 id={id} style={{ margin: 0, fontSize: 17, overflowWrap: 'anywhere' }}>{titre}</h2>{sous && <div className="ghx-doux" style={{ marginTop: 2 }}>{sous}</div>}</div>
          <button type="button" className="ghx-btn" onClick={onClose} aria-label="Fermer" style={{ width: 40, padding: 0 }}><Ico n="fermer" /></button>
        </div>
        <div style={{ padding: 18, overflowY: 'auto', flex: 1, overscrollBehavior: 'contain' }}>{children}</div>
        {pied && <div className="ghx-pied" style={{ padding: '12px 18px', borderTop: `1px solid ${C.filet}`, display: 'flex', gap: 8, flexWrap: 'wrap', background: '#fff', borderRadius: panneau ? 0 : '0 0 14px 14px' }}>{pied}</div>}
      </div>
    </div>
  )
}

/** Longue liste : seules les premières lignes sont dessinées, la suite s'ajoute en défilant (23/12/2026 : 800 articles
 *  dessinés d'un coup figeaient l'écran plus d'une seconde à chaque touche). cle : change → retour au début. */
export function useTranche(liste, cle = '', pas = 40) {
  const [etat, setEtat] = useState({ cle, n: pas }), n = etat.cle === cle ? etat.n : pas, reste = liste.length - n
  const fin = useRef(null), suite = () => setEtat({ cle, n: n + pas })
  useEffect(() => {
    if (reste <= 0 || !fin.current || !window.IntersectionObserver) return
    const o = new IntersectionObserver(e => e[0].isIntersecting && suite(), { rootMargin: '500px' })
    o.observe(fin.current); return () => o.disconnect()
  }, [n, cle, reste > 0])   // eslint-disable-line react-hooks/exhaustive-deps
  return [reste > 0 ? liste.slice(0, n) : liste, reste > 0 && <div ref={fin} style={{ padding: 12, textAlign: 'center' }}><Btn petit onClick={suite}>Afficher la suite ({reste})</Btn></div>]
}

/** Largeur d'écran ≤ max (tableaux → cartes : le menu latéral prend déjà 240 px). */
export function useEtroit(max) {
  const q = `(max-width: ${max}px)`
  const [v, setV] = useState(() => !!window.matchMedia?.(q).matches)
  useEffect(() => {
    const m = window.matchMedia?.(q); if (!m) return
    const f = () => setV(m.matches); f()
    m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f)
  }, [q])
  return v
}

export function telechargerCsv(nom, lignes) {
  const csv = '\ufeff' + lignes.map(l => l.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.download = nom; document.body.appendChild(a); a.click(); a.remove()
}
/** Message du serveur, ou la vraie raison : pas de réseau, ou serveur qui ne répond pas (mise à jour en cours…). */
export const messageErreur = e => {
  const r = e?.response, d = r?.data && typeof r.data === 'object' ? r.data : {}
  return d.error || d.detail || Object.values(d).flat().find(v => typeof v === 'string') || (!r && e?.isAxiosError ? 'Pas de réponse : vérifiez votre connexion, puis réessayez.' : r?.status >= 500 ? 'Le serveur ne répond pas pour le moment. Réessayez dans une minute.' : "Cette action n'a pas abouti. Réessayez.")
}
