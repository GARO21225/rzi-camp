import React, { useId } from 'react'

// Décor « camp minier » partagé (accueil résident + tableau de bord admin).
const NUIT = '#06142E'
const OR = '#E3B23C'

const CSS = `
        /* Décor minier : molette du chevalement, camion, paillettes, fenêtres */
        @keyframes accTourne { to { transform: rotate(360deg) } }
        .acc-molette { transform-box: fill-box; transform-origin: center; animation: accTourne 6s linear infinite; }
        @keyframes accRoule { from { transform: translateX(-60px) } to { transform: translateX(420px) } }
        .acc-camion { animation: accRoule 16s linear 1s infinite; transform: translateX(-60px); }
        @keyframes accScintille { 0%, 100% { opacity: .15 } 50% { opacity: 1 } }
        .acc-paillette { opacity: .15; animation: accScintille 3.2s ease-in-out calc(var(--i) * 450ms) infinite; }
        @keyframes accAllume { from { opacity: 0 } to { opacity: 1 } }
        .acc-fenetre { animation: accAllume .4s ease-out calc(700ms + var(--i) * 90ms) both; }
        @keyframes accLeve { from { transform: translateY(26px); opacity: 0 } to { transform: none; opacity: 1 } }
        .acc-soleil { animation: accLeve 1.6s cubic-bezier(.23, 1, .32, 1) .2s both; }
        @media (prefers-reduced-motion: reduce) {
          .acc-soleil { animation: none !important }
          .acc-molette, .acc-camion, .acc-paillette, .acc-fenetre { animation: none !important }
          .acc-camion { transform: translateX(120px) }
          .acc-paillette { opacity: .6 }
        }
`

/** Décor minier en bas du bandeau : gradins de la fosse, chevalement (molette
 *  qui tourne), camion-benne qui traverse, paillettes d'or. SVG pur, animé
 *  uniquement en transform / opacity (fluide même sur un petit téléphone). */
export default function PaysageMinier({ bas = 40, large = false, soleil = false, hauteur = 118 }) {
  // Identifiants propres à chaque décor : deux décors sur la même page (dont un masqué)
  // partageraient sinon leurs dégradés, et celui du décor masqué ne s'affiche pas.
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const paillettes = [[38, 18], [96, 30], [150, 12], [214, 26], [262, 8], [338, 22], [372, 34]]
  return (
    <>
    <style>{CSS}</style>
    <svg viewBox="0 0 400 110" preserveAspectRatio={large ? 'xMaxYMax meet' : 'xMidYMax slice'} aria-hidden="true"
      style={{ position: 'absolute', left: 0, right: 0, bottom: bas, width: '100%', height: hauteur, pointerEvents: 'none' }}>
      <defs>
        <linearGradient id={`accSol${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={OR} stopOpacity="0" />
          <stop offset=".5" stopColor={OR} stopOpacity=".9" />
          <stop offset="1" stopColor={OR} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`accRelief${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#12306A" />
          <stop offset="1" stopColor={NUIT} />
        </linearGradient>
        <radialGradient id={`accSoleil${uid}`}><stop offset="0" stopColor="#FFE7A3" /><stop offset="1" stopColor={OR} /></radialGradient>
        <radialGradient id={`accHalo${uid}`}><stop offset="0" stopColor={OR} stopOpacity=".45" /><stop offset="1" stopColor={OR} stopOpacity="0" /></radialGradient>
      </defs>
      {soleil && (
        <g className="acc-soleil">
          <circle cx="150" cy="58" r="46" fill={`url(#accHalo${uid})`} />
          <circle cx="150" cy="58" r="22" fill={`url(#accSoleil${uid})`} />
        </g>
      )}
      {paillettes.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 ? 1.1 : 1.6} fill={OR} className="acc-paillette" style={{ '--i': i }} />
      ))}
      {/* Verse à stériles en gradins (fosse à ciel ouvert) */}
      <path d="M-10 110 V74 H22 L30 66 H58 L66 58 H96 L104 50 H132 L142 42 H170 L180 50 H200 L208 58 H222 L230 66 H246 V110 Z"
        fill={`url(#accRelief${uid})`} />
      <path d="M22 74 L30 66 H58 L66 58 H96 L104 50 H132 L142 42 H170 L180 50 H200 L208 58 H222 L230 66"
        fill="none" stroke={OR} strokeOpacity=".35" strokeWidth=".8" />
      {/* Bâtiments du camp */}
      <g fill="#0D2756" stroke={OR} strokeOpacity=".25" strokeWidth=".6">
        <rect x="316" y="72" width="34" height="38" />
        <rect x="352" y="80" width="26" height="30" />
        <rect x="380" y="76" width="30" height="34" />
      </g>
      <g fill={OR} opacity=".7">
        {[[322, 80], [334, 80], [322, 92], [334, 92], [358, 88], [368, 88], [386, 84], [398, 84]].map(([x, y], i) => (
          <rect key={i} x={x} y={y} width="5" height="4" className="acc-fenetre" style={{ '--i': i }} />
        ))}
      </g>
      {/* Chevalement de puits */}
      <g stroke={OR} strokeWidth="1.4" fill="none" strokeLinecap="round">
        <path d="M268 110 L286 40 L304 110 M274 86 H298 M279 64 H293 M276 86 L293 64 M296 86 L279 64" strokeOpacity=".85" />
        <path d="M286 40 L312 110" strokeOpacity=".5" />
        <g className="acc-molette">
          <circle cx="286" cy="36" r="8" fill={NUIT} />
          <path d="M286 28 V44 M278 36 H294 M280.3 30.3 L291.7 41.7 M291.7 30.3 L280.3 41.7" strokeWidth=".9" />
        </g>
      </g>
      {/* Camion-benne qui traverse */}
      <g className="acc-camion">
        <path d="M0 98 H26 L32 90 H40 V98 H44 V104 H0 Z" fill="#0D2756" stroke={OR} strokeWidth=".9" strokeOpacity=".8" />
        <path d="M2 98 L6 88 H26 V98" fill={OR} fillOpacity=".25" stroke={OR} strokeWidth=".9" strokeOpacity=".8" />
        <circle cx="10" cy="105" r="4" fill={NUIT} stroke={OR} strokeWidth="1" />
        <circle cx="35" cy="105" r="4" fill={NUIT} stroke={OR} strokeWidth="1" />
      </g>
      <rect x="0" y="109" width="400" height="1.2" fill={`url(#accSol${uid})`} />
    </svg>
    </>
  )
}

