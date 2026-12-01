import { useEffect, useRef, useCallback } from 'react'
import { useStore } from '../store'
import { estNatif, verrouActive } from '../utils/natif'

const TIMEOUT_MS = 15 * 60 * 1000  // 15 minutes d'inactivité
const WARN_MS    = 14 * 60 * 1000  // Avertissement à 14 min
const CLE_ACTIVITE = 'rzc_derniere_activite'
let dernierEnregistrement = 0

/** Vrai si la dernière activité enregistrée date de plus de TIMEOUT_MS (appli fermée entre-temps). */
export function inactifDepuisTropLongtemps(maintenant = Date.now()) {
  try {
    const t = Number(localStorage.getItem(CLE_ACTIVITE))
    return !!t && maintenant - t > TIMEOUT_MS
  } catch { return false }
}

export function useInactivityLogout() {
  const { logout, token } = useStore()
  const timerRef = useRef(null)
  const warnRef  = useRef(null)

  const doLogout = useCallback(() => {
    // Appli installée avec déverrouillage par empreinte / visage : on VERROUILLE au lieu de
    // déconnecter (même protection si le téléphone est laissé sans surveillance, sans retaper
    // identifiant et mot de passe). Voir components/FonctionsNatives.jsx.
    if (estNatif() && verrouActive()) {
      window.dispatchEvent(new CustomEvent('verrouiller-appli'))
      return
    }
    logout()
    window.location.replace('/login?reason=inactivity')
  }, [logout])

  const reset = useCallback(() => {
    if (!token) return
    // Mémorise la dernière activité (au plus toutes les 30 s) : l'inactivité compte aussi
    // quand l'appli / l'onglet est fermé (avant, rouvrir l'appli relançait le compteur à zéro).
    const now = Date.now()
    if (now - dernierEnregistrement > 30000) {
      dernierEnregistrement = now
      try { localStorage.setItem(CLE_ACTIVITE, String(now)) } catch { /* ignore */ }
    }
    clearTimeout(timerRef.current)
    clearTimeout(warnRef.current)
    timerRef.current = setTimeout(doLogout, TIMEOUT_MS)
    warnRef.current  = setTimeout(() => {
      window.dispatchEvent(new CustomEvent('inactivity-warning', { detail: { remaining: 60 } }))
    }, WARN_MS)
  }, [token, doLogout])

  useEffect(() => {
    if (!token) return
    if (inactifDepuisTropLongtemps()) { try { localStorage.removeItem(CLE_ACTIVITE) } catch { /* ignore */ } doLogout(); return }

    // Événements desktop + mobile (touch + pointer)
    const EVENTS = [
      'mousedown','mousemove','keydown','keypress',
      'scroll','touchstart','touchmove','pointerdown','pointermove',
      'click','focus','visibilitychange'
    ]

    // Options passives pour la perf mobile
    const opts = { passive: true, capture: false }

    EVENTS.forEach(e => document.addEventListener(e, reset, opts))
    // visibilitychange sur document
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) reset()
    })

    // Sync entre onglets via BroadcastChannel
    let bc = null
    try {
      bc = new BroadcastChannel('rzi_activity')
      bc.onmessage = () => reset()
    } catch {}

    const sendActivity = () => {
      try { bc?.postMessage('active') } catch {}
    }

    // Relayer l'activité aux autres onglets
    const relay = () => { reset(); sendActivity() }
    EVENTS.forEach(e => document.addEventListener(e, relay, opts))

    reset()

    return () => {
      EVENTS.forEach(e => {
        document.removeEventListener(e, reset)
        document.removeEventListener(e, relay)
      })
      clearTimeout(timerRef.current)
      clearTimeout(warnRef.current)
      try { bc?.close() } catch {}
    }
  }, [token, reset, doLogout])
}
