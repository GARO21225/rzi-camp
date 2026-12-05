import React, { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { useStore } from '../store'
import { personnel as personnelAPI, voyages as voyagesAPI, evenements as evenementsAPI, demandes as demandesAPI } from '../api'
import { ROLE_LABELS, getRole, iconeEtLibelle } from '../constants/roleNav'
import { nomAffiche } from '../components/MobileChrome'
import Icon, { iconeRoute } from '../components/Icon'
const SuiviTrajetDirect = lazy(() => import('../components/SuiviTrajetDirect'))

// ════════════════════════════════════════════════════════════════
// Accueil résident — direction « Filon d'or » : nuit marine profonde
// traversée de courbes de niveau dorées (la géologie du site), typo
// industrielle (IBM Plex Sans, largeur normale), chiffres en mono. Le hero sombre est
// réservé à cet écran d'accueil ; les cartes en dessous restent claires
// et lisibles en plein soleil sur le terrain.
// ════════════════════════════════════════════════════════════════

const NUIT = '#06142E'
const NUIT_2 = '#0B2350'
const OR = '#E3B23C'
const OR_PROFOND = '#C9972B'
const ENCRE = '#0F1A2E'
const GRIS = '#5B6472'
const DISPLAY = "'IBM Plex Sans', system-ui, sans-serif"
const MONO = "'JetBrains Mono', ui-monospace, monospace"
const CLE_CACHE = 'rzc_accueil' // effacé à la déconnexion (localStorage.clear())

function salutation() {
  const h = new Date().getHours()
  if (h < 5) return 'Bonne nuit'
  if (h < 12) return 'Bonjour'
  if (h < 18) return 'Bon après-midi'
  return 'Bonsoir'
}

const jourJ = (dateStr) => {
  const d = new Date(dateStr + 'T00:00:00'); const t = new Date(); t.setHours(0, 0, 0, 0)
  return Math.round((d - t) / 86400000)
}

/** Chiffre qui monte de 0 à n (ease-out, ~700 ms) ; immédiat si l'utilisateur réduit les animations. */
function Compte({ n, duree = 700, delai = 350 }) {
  const cible = Number(n) || 0
  const [v, setV] = useState(0)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || cible === 0) { setV(cible); return }
    let raf, debut = null
    const t0 = setTimeout(() => {
      const pas = (t) => {
        if (debut === null) debut = t
        const p = Math.min(1, (t - debut) / duree)
        setV(Math.round(cible * (1 - Math.pow(1 - p, 3))))
        if (p < 1) raf = requestAnimationFrame(pas)
      }
      raf = requestAnimationFrame(pas)
    }, delai)
    return () => { clearTimeout(t0); cancelAnimationFrame(raf) }
  }, [cible, duree, delai])
  return <>{v}</>
}

/** Courbes de niveau dorées, qui dérivent lentement (signature de l'écran). */
function CourbesDeNiveau() {
  const lignes = Array.from({ length: 9 }, (_, i) => i)
  return (
    <svg viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true"
      className="acc-derive" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: .55 }}>
      <defs>
        <linearGradient id="filon" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={OR} stopOpacity=".05" />
          <stop offset=".55" stopColor={OR} stopOpacity=".55" />
          <stop offset="1" stopColor={OR} stopOpacity=".08" />
        </linearGradient>
      </defs>
      {lignes.map(i => (
        <path key={i}
          d={`M -40 ${40 + i * 26} C 60 ${10 + i * 24}, 140 ${90 + i * 22}, 230 ${50 + i * 25} S 380 ${20 + i * 27}, 460 ${70 + i * 23}`}
          fill="none" stroke="url(#filon)" strokeWidth={i === 4 ? 1.6 : .8}
          pathLength="1" className="acc-trace" style={{ '--i': i }} />
      ))}
    </svg>
  )
}

/** Décor minier en bas du bandeau : gradins de la fosse, chevalement (molette
 *  qui tourne), camion-benne qui traverse, paillettes d'or. SVG pur, animé
 *  uniquement en transform / opacity (fluide même sur un petit téléphone). */
function PaysageMinier() {
  const paillettes = [[38, 18], [96, 30], [150, 12], [214, 26], [262, 8], [338, 22], [372, 34]]
  return (
    <svg viewBox="0 0 400 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 40, width: '100%', height: 118, pointerEvents: 'none' }}>
      <defs>
        <linearGradient id="accSol" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={OR} stopOpacity="0" />
          <stop offset=".5" stopColor={OR} stopOpacity=".9" />
          <stop offset="1" stopColor={OR} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="accRelief" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#12306A" />
          <stop offset="1" stopColor={NUIT} />
        </linearGradient>
      </defs>
      {paillettes.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 ? 1.1 : 1.6} fill={OR} className="acc-paillette" style={{ '--i': i }} />
      ))}
      {/* Verse à stériles en gradins (fosse à ciel ouvert) */}
      <path d="M-10 110 V74 H22 L30 66 H58 L66 58 H96 L104 50 H132 L142 42 H170 L180 50 H200 L208 58 H222 L230 66 H246 V110 Z"
        fill="url(#accRelief)" />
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
      <rect x="0" y="109" width="400" height="1.2" fill="url(#accSol)" />
    </svg>
  )
}

/** Ligne de route : villes du trajet, ville de descente en or, la suite estompée. */
function LigneDeRoute({ voyage }) {
  const etapes = [...(voyage.etapes || [])].filter(e => e.sens !== 'retour').sort((a, b) => a.ordre - b.ordre)
  const villes = etapes.length
    ? [etapes[0].origine, ...etapes.map(e => e.destination)].filter(Boolean)
    : [voyage.origine, voyage.destination].filter(Boolean)
  const iDescente = Math.max(0, villes.findIndex(v => v?.toLowerCase() === voyage.destination?.toLowerCase()))
  const fin = iDescente || villes.length - 1
  // Fait défiler la ligne pour que la ville de descente soit visible
  const refDescente = useRef(null)
  useEffect(() => { refDescente.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' }) }, [fin])
  return (
    <div style={{ overflowX: 'auto', margin: '14px -4px 0', padding: '4px 4px 2px', WebkitOverflowScrolling: 'touch' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', minWidth: Math.max(villes.length * 84, 260) }}>
        {villes.map((v, i) => {
          const parcouru = i <= fin
          const estDescente = i === fin
          return (
            <div key={`${v}${i}`} ref={estDescente ? refDescente : undefined} style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 84, padding: '0 3px' }}>
              {i > 0 && (
                <span className={i <= fin ? 'acc-segment' : undefined} style={{ '--i': i, position: 'absolute', top: 7, right: '50%', width: '100%', height: 3, borderRadius: 2,
                  background: i <= fin ? `linear-gradient(90deg, ${OR_PROFOND}, ${OR})` : '#E2E8F0' }} />
              )}
              <span style={{ position: 'relative', zIndex: 1, width: estDescente ? 17 : 11, height: estDescente ? 17 : 11, marginTop: estDescente ? 0 : 3,
                borderRadius: '50%', background: estDescente ? OR : (parcouru ? '#fff' : '#F1F5F9'),
                border: `3px solid ${parcouru ? OR_PROFOND : '#CBD5E1'}`,
                boxShadow: estDescente ? `0 0 0 5px ${OR}33` : 'none' }}>
                {estDescente && <span className="acc-halo" style={{ position: 'absolute', inset: -3, borderRadius: '50%', border: `2px solid ${OR}` }} />}
              </span>
              <span style={{ marginTop: 6, fontSize: 9.5, fontWeight: estDescente ? 800 : 600, letterSpacing: .3,
                color: parcouru ? ENCRE : '#94A3B8', textTransform: 'uppercase', textAlign: 'center', lineHeight: 1.2, maxWidth: 80, overflowWrap: 'anywhere',
                fontFamily: DISPLAY }}>{v}</span>
              {estDescente && <span style={{ fontSize: 8.5, color: OR_PROFOND, fontWeight: 700, marginTop: 3, letterSpacing: .4, whiteSpace: 'nowrap' }}>⬇ DESCENTE</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Carte({ children, delai = 0, style = {}, onClick }) {
  return (
    <div className="acc-reveal" onClick={onClick}
      style={{ animationDelay: `${Math.min(delai, 200)}ms`, background: '#fff', borderRadius: 18, padding: 16,
        boxShadow: '0 1px 2px rgba(6,20,46,.06), 0 6px 18px -10px rgba(6,20,46,.22)',
        border: '1px solid rgba(15,26,46,.06)', cursor: onClick ? 'pointer' : 'default', ...style }}>
      {children}
    </div>
  )
}

function Surtitre({ children, droite }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
      <span style={{ fontFamily: DISPLAY, fontSize: 10.5, fontWeight: 700, letterSpacing: 1.6, textTransform: 'uppercase', color: GRIS }}>
        {children}
      </span>
      {droite}
    </div>
  )
}

export default function Accueil() {
  const navigate = useNavigate()
  const { user } = useStore()
  const { nav = [], banniereDepart = null } = useOutletContext() || {}
  const role = getRole(user)
  // Dernières données connues affichées IMMÉDIATEMENT (réseau lent au camp),
  // puis rafraîchies en arrière-plan.
  const cache = useMemo(() => { try { return JSON.parse(localStorage.getItem(CLE_CACHE) || '{}') } catch { return {} } }, [])
  const [profil, setProfil] = useState(cache.profil || null)
  const [mesVoyages, setMesVoyages] = useState(cache.voyages || null)
  const [suiviDirect, setSuiviDirect] = useState(false)
  const [agenda, setAgenda] = useState(cache.agenda || [])
  const [mesDemandes, setMesDemandes] = useState(cache.demandes || [])

  useEffect(() => {
    const maj = (cle, set) => v => {
      set(v)
      try { localStorage.setItem(CLE_CACHE, JSON.stringify({ ...JSON.parse(localStorage.getItem(CLE_CACHE) || '{}'), [cle]: v })) } catch {}
    }
    personnelAPI.monProfil().then(r => maj('profil', setProfil)(r.data)).catch(() => {})
    voyagesAPI.list().then(r => maj('voyages', setMesVoyages)(r.data?.results || r.data || [])).catch(() => setMesVoyages(v => v || []))
    evenementsAPI.agenda().then(r => maj('agenda', setAgenda)((r.data?.results || r.data || []).slice(0, 3))).catch(() => {})
    demandesAPI.list().then(r => maj('demandes', setMesDemandes)(r.data?.results || r.data || [])).catch(() => {})
  }, [])

  // Trajet à mettre en avant : en cours, sinon le prochain planifié
  // UNIQUEMENT les voyages de la personne connectée : pour un admin, la liste de l'API contient TOUS les
  // voyages du camp (l'accueil affichait le trajet d'un autre, ex. un convoi du 30/11 non clôturé).
  const trajet = useMemo(() => {
    if (!profil?.id) return null
    const v = (mesVoyages || []).filter(x => ['en_voyage', 'planifie'].includes(x.statut) && Number(x.personnel) === Number(profil.id))
    return v.find(x => x.statut === 'en_voyage') || v.sort((a, b) => a.date_depart.localeCompare(b.date_depart))[0] || null
  }, [mesVoyages, profil])

  // Prénom en casse normale (les fiches Personnel sont souvent en MAJUSCULES)
  const brut = user?.first_name || profil?.prenom || nomAffiche(user).split(' ')[0] || ''
  const prenom = brut.charAt(0).toUpperCase() + brut.slice(1).toLowerCase()
  const chambre = profil?.residence_principale?.residence
  const raccourcis = nav.filter(i => i.to && !['/', '/accueil', '/mon-compte'].includes(i.to)).slice(0, 6)
  const demandesEnAttente = mesDemandes.filter(d => d.statut === 'en_attente').length
  const demandesValidees = mesDemandes.filter(d => d.statut === 'validee').length
  const j = trajet ? jourJ(trajet.date_depart) : null

  return (
    <div style={{ minHeight: '100%', background: '#EEF1F6', fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }}>
      <style>{`
        /* « translate » et non transform : l'animation (fill both) laisse le
           transform libre pour le retour au toucher des tuiles. */
        @keyframes accReveal { from { opacity: 0; translate: 0 8px } to { opacity: 1; translate: 0 0 } }
        .acc-reveal { animation: accReveal .4s cubic-bezier(.23, 1, .32, 1) both; }
        .acc-tuile { transition: transform .14s cubic-bezier(.23, 1, .32, 1); }
        .acc-tuile:active { transform: scale(.95); }
        /* Courbes de niveau : tracées une à une, puis dérive lente */
        @keyframes accTrace { to { stroke-dashoffset: 0 } }
        .acc-trace { stroke-dasharray: 1; stroke-dashoffset: 1;
          animation: accTrace 1.5s cubic-bezier(.23, 1, .32, 1) calc(var(--i) * 80ms) forwards; }
        @keyframes accDerive { from { transform: translateX(0) scale(1.04) } to { transform: translateX(-16px) scale(1.04) } }
        .acc-derive { animation: accDerive 20s ease-in-out infinite alternate; }
        /* Halo d'or qui respire */
        @keyframes accOrbe { 0%, 100% { transform: scale(1); opacity: .8 } 50% { transform: scale(1.14); opacity: 1 } }
        .acc-orbe { animation: accOrbe 6s ease-in-out infinite; }
        /* Prénom révélé en balayage */
        @keyframes accBalaye { from { clip-path: inset(0 100% 0 0); opacity: 0 } to { clip-path: inset(0 0 0 0); opacity: 1 } }
        .acc-prenom { display: inline-block; animation: accBalaye .7s cubic-bezier(.23, 1, .32, 1) .3s both; }
        /* Pastilles : apparition échelonnée */
        @keyframes accPop { from { opacity: 0; transform: scale(.85) translateY(6px) } to { opacity: 1; transform: none } }
        .acc-pop { animation: accPop .4s cubic-bezier(.23, 1, .32, 1) both; }
        /* Trajet : trait doré qui se remplit, pulsation sur la ville de descente */
        @keyframes accSegment { from { transform: scaleX(0) } to { transform: scaleX(1) } }
        .acc-segment { transform-origin: left center; animation: accSegment .5s cubic-bezier(.23, 1, .32, 1) calc(500ms + var(--i) * 110ms) both; }
        @keyframes accHalo { 0% { transform: scale(1); opacity: .7 } 100% { transform: scale(2.3); opacity: 0 } }
        .acc-halo { animation: accHalo 2.2s cubic-bezier(.23, 1, .32, 1) 1.2s infinite; }
        /* Décor minier : molette du chevalement, camion, paillettes, fenêtres */
        @keyframes accTourne { to { transform: rotate(360deg) } }
        .acc-molette { transform-box: fill-box; transform-origin: center; animation: accTourne 6s linear infinite; }
        @keyframes accRoule { from { transform: translateX(-60px) } to { transform: translateX(420px) } }
        .acc-camion { animation: accRoule 16s linear 1s infinite; transform: translateX(-60px); }
        @keyframes accScintille { 0%, 100% { opacity: .15 } 50% { opacity: 1 } }
        .acc-paillette { opacity: .15; animation: accScintille 3.2s ease-in-out calc(var(--i) * 450ms) infinite; }
        @keyframes accAllume { from { opacity: 0 } to { opacity: 1 } }
        .acc-fenetre { animation: accAllume .4s ease-out calc(700ms + var(--i) * 90ms) both; }
        @media (prefers-reduced-motion: reduce) {
          .acc-molette, .acc-camion, .acc-paillette, .acc-fenetre { animation: none !important }
          .acc-camion { transform: translateX(120px) }
          .acc-paillette { opacity: .6 }
          .acc-reveal, .acc-derive, .acc-orbe, .acc-segment, .acc-halo, .acc-pop { animation: none !important }
          .acc-prenom { animation: accFondu .3s ease both }
          .acc-trace { animation: none; stroke-dashoffset: 0 }
        }
        @keyframes accFondu { from { opacity: 0 } to { opacity: 1 } }
      `}</style>

      {/* ── HERO ─────────────────────────────────────────────── */}
      <div style={{ position: 'relative', overflow: 'hidden', padding: '20px 18px 150px',
        background: `radial-gradient(120% 90% at 85% 0%, ${NUIT_2} 0%, ${NUIT} 60%)`, color: '#fff' }}>
        <CourbesDeNiveau />
        <div className="acc-orbe" style={{ position: 'absolute', width: 220, height: 220, right: -70, top: -90, borderRadius: '50%',
          background: `radial-gradient(circle, ${OR}40, transparent 70%)`, filter: 'blur(6px)' }} />
        <PaysageMinier />
        <div style={{ position: 'relative' }}>
          <div className="acc-reveal" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 14, padding: '5px 12px 5px 6px',
            borderRadius: 99, background: 'rgba(227,178,60,.12)', border: '1px solid rgba(227,178,60,.35)' }}>
            <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center',
              background: `linear-gradient(135deg, ${OR}, ${OR_PROFOND})`, fontSize: 12 }}>⛏️</span>
            <span style={{ fontFamily: DISPLAY, fontSize: 10.5, fontWeight: 700, letterSpacing: 1.6, textTransform: 'uppercase', color: '#F6E3B0' }}>
              Camp minier · Roxgold Sango
            </span>
          </div>
          <div className="acc-reveal" style={{ fontFamily: MONO, fontSize: 11, letterSpacing: 1.5, color: OR, textTransform: 'uppercase' }}>
            {new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
          <h1 className="acc-reveal" style={{ animationDelay: '60ms', margin: '8px 0 0', fontFamily: DISPLAY,
            fontWeight: 700, fontSize: 26, lineHeight: 1.15, letterSpacing: -.3, color: '#fff' }}>
            {salutation()},<br /><span className="acc-prenom" style={{ color: OR }}>{prenom}</span>
          </h1>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
            {[
              chambre && ['🏠', `Chambre ${chambre}`],
              ['⛏️', ROLE_LABELS[role] || role],
              profil?.societe && ['🏢', profil.societe],
            ].filter(Boolean).map(([ic, t], i) => (
              <span key={t} className="acc-pop" style={{ animationDelay: `${320 + i * 80}ms`, display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 99,
                background: 'rgba(255,255,255,.08)', border: '1px solid rgba(227,178,60,.28)', fontSize: 11.5, fontWeight: 600 }}>
                <span>{ic}</span>{t}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div style={{ padding: '0 14px 24px', marginTop: -40, position: 'relative', display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 640, marginLeft: 'auto', marginRight: 'auto' }}>

        {banniereDepart && <div className="acc-reveal" style={{ animationDelay: '140ms', margin: '0 -10px' }}>{banniereDepart}</div>}

        {/* ── PROCHAIN TRAJET ───────────────────────────────── */}
        {mesVoyages !== null && (
          trajet ? (
            <Carte delai={160} onClick={() => navigate(nav.some(i => i.to === '/voyages') ? '/voyages' : '/demandes')}>
              <Surtitre droite={
                <span style={{ fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 99,
                  background: trajet.statut === 'en_voyage' ? '#DCFCE7' : '#FEF3C7',
                  color: trajet.statut === 'en_voyage' ? '#166534' : '#92400E' }}>
                  {trajet.statut === 'en_voyage' ? '● En route' : 'Planifié'}
                </span>
              }>{trajet.statut === 'en_voyage' ? 'Trajet en cours' : 'Prochain trajet'}</Surtitre>
              <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontFamily: DISPLAY, fontWeight: 700, fontSize: 20, color: ENCRE, lineHeight: 1.15 }}>
                    {trajet.destination || '—'}
                  </div>
                  <div style={{ fontSize: 12.5, color: GRIS, marginTop: 4 }}>
                    {new Date(trajet.date_depart + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
                    {trajet.heure_depart && ` · ${trajet.heure_depart.slice(0, 5)}`}
                  </div>
                  <div style={{ fontSize: 12, color: ENCRE, marginTop: 6, fontWeight: 600 }}>
                    {trajet.vehicule_personnel
                      ? `🚗 Véhicule personnel${trajet.vehicule_matricule ? ` · ${trajet.vehicule_matricule}` : ''}`
                      : trajet.vehicule_matricule
                      ? `🚌 ${trajet.vehicule || 'Convoi'} · ${trajet.vehicule_matricule}${trajet.point_rdv ? ` · RDV ${trajet.point_rdv}` : ''}`
                      : '🚌 Convoi en cours d\'organisation'}
                  </div>
                </div>
                {trajet.statut === 'planifie' && j !== null && (
                  <div style={{ textAlign: 'center', flexShrink: 0, padding: '8px 12px', borderRadius: 16,
                    background: `linear-gradient(160deg, ${NUIT_2}, ${NUIT})`, color: '#fff' }}>
                    <div style={{ fontFamily: MONO, fontWeight: 700, fontSize: 24, color: OR, lineHeight: 1 }}>{j <= 0 ? 'J' : <>J-<Compte n={j} /></>}</div>
                    <div style={{ fontSize: 9, letterSpacing: 1, opacity: .75, marginTop: 3 }}>{j <= 0 ? "AUJOURD'HUI" : j === 1 ? 'DEMAIN' : 'JOURS'}</div>
                  </div>
                )}
              </div>
              <LigneDeRoute voyage={trajet} />
              {trajet.rotation_id && !trajet.vehicule_personnel && (trajet.statut === 'en_voyage' || (j !== null && j <= 0)) && (
                <button onClick={e => { e.stopPropagation(); setSuiviDirect(true) }}
                  style={{ marginTop: 12, width: '100%', minHeight: 46, border: 'none', borderRadius: 12, cursor: 'pointer',
                    background: `linear-gradient(160deg, ${NUIT_2}, ${NUIT})`, color: '#fff', fontWeight: 800, fontSize: 14.5 }}>
                  📍 Suivre mon bus en direct
                </button>
              )}
            </Carte>
          ) : (
            <Carte delai={160}>
              <Surtitre>Prochain trajet</Surtitre>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ fontSize: 30 }}>🛣️</div>
                <div style={{ flex: 1, fontSize: 13.5, color: GRIS, lineHeight: 1.4 }}>Aucun trajet prévu. Votre prochaine rotation apparaîtra ici.</div>
              </div>
              {nav.some(i => i.to === '/demandes') && (
                <button onClick={() => navigate('/demandes')}
                  style={{ marginTop: 14, width: '100%', border: 'none', borderRadius: 14, padding: '13px 16px', cursor: 'pointer',
                    background: `linear-gradient(135deg, ${OR}, ${OR_PROFOND})`, color: NUIT, fontWeight: 700, fontSize: 14,
                    fontFamily: DISPLAY, letterSpacing: .3 }}>
                  🚌  Demander un voyage
                </button>
              )}
            </Carte>
          )
        )}

        {/* ── SOS ───────────────────────────────────────────── */}
        <button className="acc-reveal" onClick={() => navigate('/sos')} aria-label="SOS : demander de l'aide en urgence"
          style={{ animationDelay: '200ms', display: 'flex', alignItems: 'center', gap: 12, width: '100%', border: '1.5px solid #fecaca',
            borderRadius: 16, padding: '12px 14px', background: '#fff5f5', cursor: 'pointer', textAlign: 'left' }}>
          <span style={{ width: 42, height: 42, borderRadius: '50%', background: '#dc2626', color: '#fff', fontWeight: 900,
            fontSize: 13, display: 'grid', placeItems: 'center', flexShrink: 0, boxShadow: '0 4px 14px rgba(220,38,38,.35)' }}>SOS</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 800, color: '#991b1b', fontSize: 14.5 }}>Urgence ? Demander de l'aide</span>
            <span style={{ display: 'block', fontSize: 12.5, color: '#7f1d1d', opacity: .8 }}>Sécurité et médical prévenus avec votre position</span>
          </span>
          <span aria-hidden="true" style={{ color: '#dc2626', fontWeight: 800 }}>›</span>
        </button>

        {/* ── RACCOURCIS ────────────────────────────────────── */}
        {raccourcis.length > 0 && (
          <div>
            <div style={{ padding: '4px 4px 0' }}><Surtitre>Raccourcis</Surtitre></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              {raccourcis.map((item, i) => {
                const { icon, label } = iconeEtLibelle(item)
                const svg = iconeRoute(item.to)
                return (
                  <button key={item.to} className="acc-reveal acc-tuile" onClick={() => navigate(item.to)}
                    style={{ animationDelay: `${120 + i * 30}ms`, border: '1px solid rgba(15,26,46,.07)', background: '#fff',
                      borderRadius: 16, padding: '12px 4px 10px', minHeight: 0, minWidth: 0, cursor: 'pointer', display: 'flex', flexDirection: 'column',
                      alignItems: 'center', gap: 7, boxShadow: '0 2px 8px rgba(6,20,46,.06)' }}>
                    <span style={{ width: 40, height: 40, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 19, color: OR, background: `linear-gradient(150deg, ${NUIT_2}, ${NUIT})`,
                      boxShadow: `inset 0 0 0 1px ${OR}55` }}>{svg ? <Icon name={svg} size={20} /> : icon}</span>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: ENCRE, fontFamily: DISPLAY, maxWidth: '100%',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '0 2px' }}>{label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* ── MES DEMANDES ──────────────────────────────────── */}
        {mesDemandes.length > 0 && (
          <Carte delai={420} onClick={() => navigate('/demandes')}>
            <Surtitre droite={<span style={{ color: OR_PROFOND, fontWeight: 700, fontSize: 18 }}>›</span>}>Mes demandes</Surtitre>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {[[demandesEnAttente, 'En attente', '#D97706'], [demandesValidees, 'Validées', '#16A34A']].map(([n, l, c]) => (
                <div key={l} style={{ background: '#F8FAFC', borderRadius: 14, padding: '12px 14px' }}>
                  <div style={{ fontFamily: MONO, fontWeight: 700, fontSize: 26, color: c, lineHeight: 1 }}><Compte n={n} delai={600} /></div>
                  <div style={{ fontSize: 11.5, color: GRIS, marginTop: 4, fontWeight: 600 }}>{l}</div>
                </div>
              ))}
            </div>
          </Carte>
        )}

        {/* ── À VENIR ───────────────────────────────────────── */}
        {agenda.length > 0 && (
          <Carte delai={480}>
            <Surtitre droite={nav.some(i => i.to === '/evenements') && (
              <button onClick={() => navigate('/evenements')} style={{ background: 'none', border: 'none', color: OR_PROFOND, fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0, minHeight: 0, minWidth: 0 }}>Tout voir ›</button>
            )}>Au camp prochainement</Surtitre>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {agenda.map(ev => {
                const d = new Date(ev.date_debut)
                return (
                  <div key={ev.id} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ width: 50, flexShrink: 0, textAlign: 'center', borderRadius: 14, padding: '7px 0',
                      background: '#FFF8E6', border: `1px solid ${OR}55` }}>
                      <div style={{ fontFamily: MONO, fontWeight: 700, fontSize: 19, color: ENCRE, lineHeight: 1 }}>{d.getDate()}</div>
                      <div style={{ fontSize: 9.5, fontWeight: 700, color: OR_PROFOND, letterSpacing: .8, textTransform: 'uppercase', marginTop: 2 }}>
                        {d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}
                      </div>
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: ENCRE, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.titre}</div>
                      <div style={{ fontSize: 12, color: GRIS, marginTop: 2 }}>
                        {d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}{ev.lieu && ` · ${ev.lieu}`}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </Carte>
        )}

        <button onClick={() => navigate('/mon-compte')} className="acc-reveal"
          style={{ animationDelay: '540ms', alignSelf: 'center', background: 'none', border: 'none', color: GRIS, fontSize: 12.5,
            fontWeight: 600, cursor: 'pointer', padding: '6px 10px' }}>
          👤 Mon compte · mot de passe
        </button>
      </div>
      {suiviDirect && trajet && <Suspense fallback={null}><SuiviTrajetDirect voyage={trajet} onClose={() => setSuiviDirect(false)} /></Suspense>}
    </div>
  )
}
