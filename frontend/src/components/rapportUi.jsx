// Briques visuelles partagées par le rapport d'un événement et l'analyse comparée (21/12/2026,
// « fais un truc waou ») : direction « or sur nuit » — bandeau nuit de mine avec courbes de niveau,
// chiffres en JetBrains Mono qui montent, jauge dorée, cartes claires lisibles en dessous.
// Animations en transform / opacity uniquement, coupées par prefers-reduced-motion.
import { useEffect, useId, useState } from 'react'

export const OR = '#f2a600'
export const NUIT = '#0b1120'
// Palette catégorielle validée (ordre fixe, jamais recyclé) : bleu, orange, aqua, jaune…
export const SERIE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
export const NEUTRE = '#cbd5e1'
export const MONO = "'JetBrains Mono', ui-monospace, monospace"

export const STYLE_RAPPORT = `
@keyframes rz-monte { from { opacity: 0; transform: translateY(14px) } to { opacity: 1; transform: none } }
.rz-rev { animation: rz-monte .4s cubic-bezier(.23,1,.32,1) both }
.rz-btn { transition: transform .16s ease-out, background-color .15s ease-out }
.rz-btn:active { transform: scale(.97) }
.rz-carte { transition: box-shadow .2s ease-out, border-color .2s ease-out }
@media (hover: hover) and (pointer: fine) { .rz-carte:hover { box-shadow: 0 10px 30px -12px rgba(15,23,42,.25); border-color: #cbd5e1 } }
.rz-btn:focus-visible, .rz-carte button:focus-visible { outline: 2px solid ${OR}; outline-offset: 2px }
@media (prefers-reduced-motion: reduce) { .rz-rev { animation: none !important } .rz-btn:active { transform: none } }
`

const reduit = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Nombre qui monte de 0 à sa valeur (0,7 s, easing doux) ; affichage immédiat si mouvement réduit. */
export function Compteur({ valeur, suffixe = '', duree = 700 }) {
  const cible = Number(valeur) || 0
  const [v, setV] = useState(reduit() ? cible : 0)
  useEffect(() => {
    if (reduit()) { setV(cible); return }
    let raf, t0
    const pas = (t) => {
      t0 ??= t
      const k = Math.min(1, (t - t0) / duree)
      setV(Math.round(cible * (1 - Math.pow(1 - k, 3))))
      if (k < 1) raf = requestAnimationFrame(pas)
    }
    raf = requestAnimationFrame(pas)
    return () => cancelAnimationFrame(raf)
  }, [cible, duree])
  return <>{v.toLocaleString('fr-FR')}{suffixe}</>
}

/** Courbes de niveau (relief d'une fosse) en fond du bandeau. */
export function CourbesNiveau() {
  const id = useId().replace(/:/g, '')
  return (
    <svg aria-hidden="true" viewBox="0 0 600 260" preserveAspectRatio="xMidYMid slice"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
      <defs>
        <radialGradient id={`g${id}`} cx="82%" cy="10%" r="70%">
          <stop offset="0" stopColor={OR} stopOpacity=".28" /><stop offset="1" stopColor={OR} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="600" height="260" fill={`url(#g${id})`} />
      <g fill="none" stroke={OR} strokeOpacity=".13" strokeWidth="1">
        {[0, 1, 2, 3, 4, 5, 6, 7].map(i => (
          <ellipse key={i} cx="500" cy="40" rx={60 + i * 48} ry={28 + i * 26} transform={`rotate(${-12 + i * 2} 500 40)`} />
        ))}
      </g>
    </svg>
  )
}

/** Jauge circulaire dorée (pourcentage), le chiffre au centre. */
export function Jauge({ pct, libelle, taille = 132, mesure = true }) {
  const r = (taille - 14) / 2, c = 2 * Math.PI * r
  const [p, setP] = useState(reduit() ? pct : 0)
  useEffect(() => { const t = setTimeout(() => setP(pct), 80); return () => clearTimeout(t) }, [pct])
  return (
    <div style={{ position: 'relative', width: taille, height: taille, flexShrink: 0 }} role="img" aria-label={`${libelle} : ${mesure ? pct + ' %' : 'non mesuré'}`}>
      <svg width={taille} height={taille} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={taille / 2} cy={taille / 2} r={r} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="9" />
        {mesure && <circle cx={taille / 2} cy={taille / 2} r={r} fill="none" stroke={OR} strokeWidth="9" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, p) / 100)}
          style={{ transition: 'stroke-dashoffset .8s cubic-bezier(.23,1,.32,1)', filter: `drop-shadow(0 0 6px ${OR}88)` }} />}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
        <div style={{ fontFamily: MONO, fontSize: taille > 120 ? 30 : 22, fontWeight: 700, letterSpacing: '-.02em' }}>{mesure ? <Compteur valeur={pct} suffixe="%" /> : '—'}</div>
        <div style={{ fontSize: 11, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '.08em' }}>{libelle}</div>
      </div>
    </div>
  )
}

/** Chiffre du bandeau : petit intitulé en capitales, gros chiffre mono, précision dessous. */
export function ChiffreNuit({ titre, valeur, suffixe, total, sous, delai = 0 }) {
  return (
    <div className="rz-rev" style={{ animationDelay: `${delai}ms`, minWidth: 0 }}>
      <div style={{ fontSize: 10.5, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '.1em', fontWeight: 700 }}>{titre}</div>
      <div style={{ fontFamily: MONO, fontSize: 26, fontWeight: 700, color: '#fff', letterSpacing: '-.02em', lineHeight: 1.25, whiteSpace: 'nowrap' }}>
        {valeur == null ? '—' : <Compteur valeur={valeur} suffixe={suffixe} />}
        {total != null && <span style={{ fontSize: 15, color: '#94a3b8', fontWeight: 500 }}> / {Number(total).toLocaleString('fr-FR')}</span>}
      </div>
      {sous && <div style={{ fontSize: 11.5, color: '#cbd5e1' }}>{sous}</div>}
    </div>
  )
}

/** Carte claire du corps du rapport, avec sur-titre en capitales. */
export function Carte({ sur, titre, children, plein, delai = 0, aside }) {
  return (
    <section className="rz-carte rz-rev" style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 16, minWidth: 0, gridColumn: plein ? '1 / -1' : undefined, animationDelay: `${delai}ms` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 12 }}>
        <div style={{ minWidth: 0 }}>
          {sur && <div style={{ fontSize: 10.5, color: '#b45309', textTransform: 'uppercase', letterSpacing: '.1em', fontWeight: 800 }}>{sur}</div>}
          <h3 style={{ fontSize: 15, margin: '2px 0 0', color: '#0f172a', fontWeight: 700 }}>{titre}</h3>
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

export const Vide = ({ texte }) => <div style={{ fontSize: 12.5, color: '#475569', padding: '20px 0', textAlign: 'center' }}>{texte}</div>

/** Légende (≥ 2 séries) : pastille + nom, en encre de texte. */
export function Legende({ items }) {
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5, color: '#334155', marginTop: 6 }}>
      {items.map(([nom, c]) => <span key={nom} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: c }} />{nom}</span>)}
    </div>
  )
}

/** Info-bulle recharts sobre (fond nuit, chiffres mono). */
export function Bulle({ active, payload, label, formatLabel, unite = '' }) {
  if (!active || !payload?.length) return null
  return (
    <div style={{ background: NUIT, color: '#fff', borderRadius: 10, padding: '8px 10px', fontSize: 12, boxShadow: '0 8px 24px rgba(0,0,0,.3)' }}>
      <div style={{ color: '#cbd5e1', marginBottom: 3 }}>{formatLabel ? formatLabel(label, payload) : label}</div>
      {payload.map(p => (
        <div key={p.dataKey} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: p.color || p.fill }} />
          <span>{p.name}</span><b style={{ fontFamily: MONO, marginLeft: 'auto', paddingLeft: 10 }}>{Number(p.value).toLocaleString('fr-FR')}{unite}</b>
        </div>
      ))}
    </div>
  )
}

/** Barre de progression en ligne (part d'un total), sans animer la largeur. */
export function Piste({ pct, couleur = SERIE[0], hauteur = 8 }) {
  const p = Math.max(0, Math.min(100, pct))
  return (
    <div style={{ height: hauteur, background: '#eef2f7', borderRadius: 99, overflow: 'hidden' }}>
      <div style={{ width: '100%', height: '100%', background: couleur, clipPath: `inset(0 ${100 - p}% 0 0 round 99px)`, transition: 'clip-path .6s cubic-bezier(.23,1,.32,1)' }} />
    </div>
  )
}

/** Les 3 états possibles d'un QR / ticket, dont la somme fait TOUJOURS le total (22/12/2026 : « 286
 *  présentés / 500, 273 épuisés, 214 jamais scannés » semblait incohérent, les 13 entamés manquaient). */
export function EtatCodes({ total, termines, jamais, mot = 'codes' }) {
  if (!total) return null
  const etats = [
    ['Toutes les boissons reçues', termines, SERIE[2]],
    ['Une partie seulement', Math.max(0, total - termines - jamais), OR],
    ['Jamais présentés', jamais, NEUTRE],
  ]
  return (
    <div>
      <div aria-hidden="true" style={{ display: 'flex', gap: 2, height: 10, borderRadius: 99, overflow: 'hidden' }}>
        {etats.map(([l, n, c]) => n > 0 && <span key={l} style={{ flex: `${n} 1 0`, background: c }} />)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', marginTop: 7, fontSize: 12, color: '#334155' }}>
        {etats.map(([l, n, c]) => <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 9, height: 9, borderRadius: 3, background: c, flexShrink: 0 }} />{l} : <b style={{ fontFamily: MONO }}>{n}</b></span>)}
        <span style={{ color: '#475569' }}>= {total} {mot}</span>
      </div>
    </div>
  )
}
