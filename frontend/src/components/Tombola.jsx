// 🎰 Tombola en direct d'un évènement (10/12/2026, « un truc de ouf ») : tirage au sort parmi les
// présents (QR / tickets scannés) ou tous les codes, défilement façon machine à sous, roulement de
// tambour, révélation avec confettis, « Absent → on retire » et historique des gagnants.
// Plein écran, pensé pour être projeté. Le tirage est fait par le serveur (module secrets).
import React, { useEffect, useRef, useState } from 'react'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'

const OR = '#f5b301'

let ctxAudio = null
const audio = () => (ctxAudio = ctxAudio || new (window.AudioContext || window.webkitAudioContext)())
function tic(f = 900) {
  try {
    const c = audio(), o = c.createOscillator(), g = c.createGain(), t = c.currentTime
    o.type = 'square'; o.frequency.value = f
    g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05)
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.06)
  } catch { /* sans son */ }
}
function fanfare() {
  try {
    const c = audio();
    [523, 659, 784, 1047].forEach((f, i) => {
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.13
      o.type = 'triangle'; o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + (i === 3 ? 0.9 : 0.2))
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + 1)
    })
  } catch { /* sans son */ }
}

function Confettis() {
  return (
    <div className="tb-confettis" aria-hidden="true">
      {Array.from({ length: 90 }, (_, i) => (
        <span key={i} style={{ left: `${(i * 41) % 100}%`, background: ['#f5b301', '#22d3ee', '#a78bfa', '#4ade80', '#f87171', '#fff'][i % 6],
          animationDelay: `${(i % 12) * 0.07}s`, animationDuration: `${2.4 + (i % 8) * 0.22}s` }} />
      ))}
    </div>
  )
}

export default function Tombola({ evt, onFermer }) {
  const [lot, setLot] = useState('')
  const [source, setSource] = useState('presents')
  const [infos, setInfos] = useState(null)            // { participants, tirages }
  const [phase, setPhase] = useState('pret')          // pret | roule | gagne
  const [nomAffiche, setNomAffiche] = useState('')
  const [gagnant, setGagnant] = useState(null)
  const [son, setSon] = useState(true)
  const vivant = useRef(true)
  const racine = useRef(null)

  const charger = () => evtAPI.tombola(evt.id, { source }).then(r => vivant.current && setInfos(r.data)).catch(e => toast.error(e.response?.data?.error || 'Tombola indisponible'))
  useEffect(() => { vivant.current = true; charger(); return () => { vivant.current = false } }, [evt.id, source]) // eslint-disable-line react-hooks/exhaustive-deps

  const tirer = async () => {
    if (phase === 'roule') return
    try { audio().resume?.() } catch { /* sans son */ }
    setGagnant(null)
    let r
    try { r = (await evtAPI.tirerTombola(evt.id, { lot, source })).data } catch (e) { toast.error(e.response?.data?.error || 'Tirage impossible'); return }
    setPhase('roule')
    const noms = r.defilement?.length ? r.defilement : [r.gagnant]
    const reduit = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // Défilement qui ralentit : 34 pas, intervalle de 45 ms à ~380 ms (≈ 5 s)
    const pas = reduit ? 1 : 34
    for (let i = 0; i < pas; i++) {
      if (!vivant.current) return
      setNomAffiche(noms[i % noms.length])
      if (son) tic(700 + (i % 2) * 200)
      await new Promise(ok => setTimeout(ok, 45 + Math.pow(i / pas, 3) * 340))
    }
    if (!vivant.current) return
    setNomAffiche(r.gagnant); setGagnant(r); setPhase('gagne')
    if (son) fanfare()
    navigator.vibrate?.([80, 60, 160])
    charger()
  }

  const absent = async () => {
    if (!gagnant) return
    try {
      await evtAPI.annulerTirage(evt.id, gagnant.id)
      toast.info(`${gagnant.gagnant} absent — tirage annulé, on relance !`)
      setPhase('pret'); setGagnant(null); setNomAffiche(''); charger()
    } catch { toast.error('Annulation impossible') }
  }

  const pleinEcran = () => {
    if (!document.fullscreenElement) racine.current?.requestFullscreen?.().catch(() => {})
    else document.exitFullscreen?.()
  }

  const valides = (infos?.tirages || []).filter(t => !t.annule)
  const bouton = (fond, couleur = '#fff') => ({ background: fond, color: couleur, border: 'none', borderRadius: 12, padding: '10px 16px', fontWeight: 800, fontSize: 14, cursor: 'pointer' })

  return (
    <div ref={racine} style={{ position: 'fixed', inset: 0, zIndex: 1300, color: '#fff', overflow: 'hidden',
      background: 'radial-gradient(900px 520px at 50% -10%, rgba(245,179,1,.28), transparent 65%), radial-gradient(700px 420px at 0% 110%, rgba(167,139,250,.22), transparent 60%), #070b16' }}>
      <style>{`
        .tb-confettis{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:4}
        .tb-confettis span{position:absolute;top:-24px;width:10px;height:16px;border-radius:2px;animation:tb-chute linear forwards}
        @keyframes tb-chute{to{transform:translateY(110vh) rotate(760deg);opacity:.7}}
        .tb-gagne{animation:tb-pop .7s cubic-bezier(.2,1.4,.3,1) both}
        @keyframes tb-pop{from{transform:scale(.6);opacity:0}to{transform:none;opacity:1}}
        .tb-roule{filter:blur(.6px)}
        .tb-lumieres{animation:tb-clign 1.2s steps(2) infinite}
        @keyframes tb-clign{50%{opacity:.35}}
        @media (prefers-reduced-motion: reduce){.tb-confettis{display:none}.tb-gagne,.tb-lumieres{animation:none}}
      `}</style>
      <div style={{ width: '100%', height: '100%', alignSelf: 'stretch', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
        {/* Barre du haut */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="tb-lumieres" style={{ fontSize: 12, letterSpacing: 2, color: OR, fontWeight: 800 }}>🎰 TOMBOLA EN DIRECT</div>
            <div style={{ fontWeight: 800, fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{evt.titre}</div>
          </div>
          <button onClick={() => setSon(v => !v)} aria-label={son ? 'Couper le son' : 'Activer le son'} style={bouton('rgba(255,255,255,.1)')}>{son ? '🔊' : '🔇'}</button>
          <button onClick={pleinEcran} style={bouton('rgba(255,255,255,.1)')}>⛶ Plein écran</button>
          <button onClick={() => { if (document.fullscreenElement) document.exitFullscreen?.(); onFermer() }} aria-label="Fermer la tombola" style={bouton('rgba(255,255,255,.1)')}>✕</button>
        </div>

        {/* Scène */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '10px 16px 20px', gap: 18, textAlign: 'center', minHeight: 340 }}>
          {lot && <div style={{ fontSize: 'clamp(18px,2.6vw,36px)', fontWeight: 800 }}>🎁 À gagner : <span style={{ color: OR }}>{lot}</span></div>}
          <div style={{ width: 'min(900px, 100%)', minHeight: 'clamp(120px,18vw,220px)', borderRadius: 28, border: `3px solid ${phase === 'gagne' ? OR : 'rgba(255,255,255,.15)'}`,
            background: 'rgba(255,255,255,.04)', boxShadow: phase === 'gagne' ? `0 0 60px rgba(245,179,1,.45)` : 'none',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 18, boxSizing: 'border-box', transition: 'box-shadow .4s, border-color .4s' }}>
            {phase === 'pret' && (
              <>
                <div style={{ fontSize: 'clamp(46px,7vw,96px)' }}>🎁</div>
                <div style={{ fontSize: 'clamp(16px,2vw,26px)', color: '#cbd5e1' }}>
                  {infos ? <><b style={{ color: '#fff' }}>{infos.participants}</b> participant(s) dans l'urne</> : '…'}
                </div>
              </>
            )}
            {phase === 'roule' && <div className="tb-roule" style={{ fontSize: 'clamp(30px,6vw,84px)', fontWeight: 900 }}>{nomAffiche}</div>}
            {phase === 'gagne' && gagnant && (
              <div className="tb-gagne">
                <div style={{ fontSize: 'clamp(16px,2vw,26px)', color: OR, fontWeight: 800, letterSpacing: 1 }}>🏆 ET LE GAGNANT EST…</div>
                <div style={{ fontSize: 'clamp(36px,7vw,104px)', fontWeight: 900, lineHeight: 1.05 }}>{gagnant.gagnant}</div>
                {gagnant.societe && <div style={{ fontSize: 'clamp(15px,1.8vw,24px)', color: '#cbd5e1' }}>{gagnant.societe}</div>}
                <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 6 }}>tiré parmi {gagnant.nb_participants} participant(s)</div>
              </div>
            )}
          </div>

          {/* Commandes */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', width: 'min(900px,100%)' }}>
            <input value={lot} onChange={e => setLot(e.target.value)} placeholder="🎁 Lot à gagner (ex : Télévision)" aria-label="Lot à gagner" maxLength={150}
              disabled={phase === 'roule'}
              style={{ flex: '1 1 240px', minWidth: 0, background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.18)', color: '#fff', borderRadius: 12, padding: '12px 14px', fontSize: 15 }} />
            <div role="group" aria-label="Qui participe" style={{ display: 'flex', background: 'rgba(255,255,255,.08)', borderRadius: 12, padding: 4 }}>
              {[['presents', '✅ Présents'], ['tous', '🎟️ Tous les codes']].map(([v, l]) => (
                <button key={v} onClick={() => setSource(v)} aria-pressed={source === v} disabled={phase === 'roule'}
                  style={{ ...bouton(source === v ? OR : 'transparent', source === v ? '#1a1206' : '#fff'), padding: '8px 12px', fontSize: 13 }}>{l}</button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button onClick={tirer} disabled={phase === 'roule' || !infos?.participants}
              style={{ ...bouton(phase === 'roule' || !infos?.participants ? '#475569' : `linear-gradient(135deg, ${OR}, #d97706)`, phase === 'roule' || !infos?.participants ? '#fff' : '#1a1206'),
                fontSize: 'clamp(18px,2.2vw,28px)', padding: '16px 34px', borderRadius: 18, boxShadow: '0 10px 30px rgba(245,179,1,.3)' }}>
              {phase === 'roule' ? '🥁 Roulement de tambour…' : phase === 'gagne' ? '🎰 Tirage suivant' : '🎰 TIRER AU SORT'}
            </button>
            {phase === 'gagne' && <button onClick={absent} style={{ ...bouton('rgba(239,68,68,.18)', '#fecaca'), border: '1px solid rgba(239,68,68,.5)' }}>🙋 Absent → on retire</button>}
          </div>
          {infos && !infos.participants && <div style={{ color: '#fca5a5', fontSize: 14 }}>
            {source === 'presents' ? 'Personne n\'a encore été scanné : choisissez « Tous les codes » ou scannez les QR à l\'entrée.' : 'Aucun QR ni ticket pour cet évènement (ou tous ont déjà gagné).'}
          </div>}
        </div>

        {/* Gagnants */}
        {(infos?.tirages || []).length > 0 && (
          <div style={{ padding: '0 16px calc(16px + var(--zone-bas, 0px))' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#cbd5e1', marginBottom: 8 }}>🏆 Gagnants ({valides.length})</div>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>
              {infos.tirages.map(t => (
                <div key={t.id} style={{ flexShrink: 0, background: t.annule ? 'rgba(255,255,255,.03)' : 'rgba(245,179,1,.1)', border: `1px solid ${t.annule ? 'rgba(255,255,255,.08)' : 'rgba(245,179,1,.35)'}`,
                  borderRadius: 12, padding: '8px 12px', minWidth: 150, opacity: t.annule ? .55 : 1 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, textDecoration: t.annule ? 'line-through' : 'none' }}>{t.gagnant}</div>
                  <div style={{ fontSize: 12, color: '#cbd5e1' }}>{t.lot ? `🎁 ${t.lot}` : 'Sans lot précisé'}{t.annule ? ' · absent' : ''}</div>
                  <div style={{ fontSize: 11, color: '#64748b' }}>{new Date(t.tire_le).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {phase === 'gagne' && <Confettis key={gagnant?.id} />}
    </div>
  )
}
