// Monté une fois dans App : liens sitelife:// (raccourcis de l'icône) et verrou empreinte / visage.
// Sans effet dans le navigateur et sur une APK sans ces modules.
import React, { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store'
import { estNatif, ecouterLiens, verrouActive, authentifier, biometrie } from '../utils/natif'

const DELAI_VERROU_MS = 2 * 60 * 1000   // verrouille si l'appli est restée plus de 2 min en arrière-plan

export default function FonctionsNatives() {
  const navigate = useNavigate()
  const { token, logout } = useStore()
  const [verrouille, setVerrouille] = useState(() => estNatif() && !!token && verrouActive())
  const [type, setType] = useState('empreinte')
  const enCours = useRef(false)
  const parti = useRef(0)

  useEffect(() => {
    let retirer = () => {}
    ecouterLiens(chemin => navigate(chemin)).then(f => { retirer = f }).catch(() => {})
    return () => retirer()
  }, [navigate])

  const deverrouiller = async () => {
    if (enCours.current) return
    enCours.current = true
    const ok = await authentifier()
    enCours.current = false
    if (ok) setVerrouille(false)
  }

  useEffect(() => {
    if (!estNatif()) return
    biometrie().then(b => b.disponible && setType(b.type))
    let h
    import('@capacitor/app').then(({ App }) => App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) { parti.current = Date.now(); return }
      if (verrouActive() && useStore.getState().token && parti.current && Date.now() - parti.current > DELAI_VERROU_MS) setVerrouille(true)
    })).then(x => { h = x }).catch(() => {})
    return () => h?.remove?.()
  }, [])

  // Inactivité (hooks/useInactivityLogout) : verrouiller au lieu de déconnecter
  useEffect(() => {
    const h = () => { if (verrouActive() && useStore.getState().token) setVerrouille(true) }
    window.addEventListener('verrouiller-appli', h)
    return () => window.removeEventListener('verrouiller-appli', h)
  }, [])

  useEffect(() => { if (verrouille) deverrouiller() }, [verrouille]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!token) setVerrouille(false) }, [token])

  if (!verrouille) return null
  const icone = type === 'visage' ? '🙂' : type === 'code' ? '🔢' : '👆'
  return (
    <div role="dialog" aria-modal="true" aria-label="Appli verrouillée"
      style={{ position: 'fixed', inset: 0, zIndex: 100000, background: 'linear-gradient(160deg,#0f2a5c,#06142e)', color: '#fff',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 24, textAlign: 'center' }}>
      <div style={{ width: 84, height: 84, borderRadius: '50%', border: '2px solid #f0a500', display: 'grid', placeItems: 'center', fontSize: 40 }}>{icone}</div>
      <div style={{ fontSize: 20, fontWeight: 800 }}>SiteLife est verrouillé</div>
      <div style={{ fontSize: 14, opacity: .75, maxWidth: 300 }}>
        {type === 'visage' ? 'Regardez votre téléphone pour continuer.' : type === 'code' ? 'Saisissez le code de votre téléphone.' : 'Posez votre doigt sur le capteur pour continuer.'}
      </div>
      <button onClick={deverrouiller}
        style={{ minWidth: 220, minHeight: 48, border: 'none', borderRadius: 12, background: '#f0a500', color: '#000', fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
        Déverrouiller
      </button>
      <button onClick={() => { setVerrouille(false); logout() }}
        style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.6)', textDecoration: 'underline', fontSize: 13, cursor: 'pointer' }}>
        Se connecter avec le mot de passe
      </button>
    </div>
  )
}
