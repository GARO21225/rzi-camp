// Lecture d'une étiquette QR du warehouse (lot 5) : appareil photo, ou code tapé à la main. onCode renvoie le texte affiché sous l'image.
import React, { useEffect, useRef, useState } from 'react'
import { vibrer } from '../../utils/natif'
import { Btn, C, Champ, Fenetre } from './ui'

export default function LecteurQR({ titre = 'Scanner une étiquette', sous, onCode, onClose }) {
  const [etat, setEtat] = useState('attente'), [retour, setRetour] = useState(null), [code, setCode] = useState('')
  const suite = useRef(onCode), occupe = useRef(false)
  suite.current = onCode
  const lire = async texte => {
    if (occupe.current || !texte.trim()) return
    occupe.current = true
    const r = await suite.current(texte.trim())
    if (r) { vibrer(r.ok ? 'succes' : 'alerte'); setRetour(r) }
    setTimeout(() => { occupe.current = false }, 1500)      // la même étiquette reste devant l'objectif
  }
  useEffect(() => {
    let vivant = true, s = null
    const arreter = async () => { try { await s?.stop() } catch { /* pas encore démarré */ } try { s?.clear() } catch { /* déjà vidé */ } }
    ;(async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode')
        if (!vivant) return
        s = new Html5Qrcode('gh_lecteur_qr')
        await s.start({ facingMode: 'environment' }, { fps: 10, qrbox: (l, h) => { const n = Math.round(Math.max(120, Math.min(l, h) * .7)); return { width: n, height: n } } }, lire, () => {})
        if (vivant) setEtat('pret'); else arreter()
      } catch { if (vivant) setEtat('panne') }
    })()
    return () => { vivant = false; arreter() }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Fenetre titre={titre} sous={sous} onClose={onClose} largeur={440}>
      <div id="gh_lecteur_qr" style={{ width: '100%', minHeight: etat === 'panne' ? 0 : 220, background: etat === 'panne' ? 'none' : '#0b1020', borderRadius: 10, overflow: 'hidden' }} />
      <div role="status" style={{ margin: '10px 0', minHeight: 22, fontWeight: 600, color: retour ? (retour.ok ? C.vert : C.rouge) : C.texte }}>{retour ? retour.message : etat === 'pret' ? "Placez l'étiquette dans le cadre." : etat === 'panne' ? "L'appareil photo n'est pas disponible. Vérifiez l'autorisation, ou tapez le code." : "Ouverture de l'appareil photo…"}</div>
      <form onSubmit={e => { e.preventDefault(); lire(code); setCode('') }} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}><Champ label="Code écrit sur l'étiquette" style={{ flex: 1 }}><input className="ghx-in" autoCapitalize="characters" autoComplete="off" placeholder="GH-00012" value={code} onChange={e => setCode(e.target.value)} /></Champ><Btn type="submit" disabled={!code.trim()}>Valider</Btn></form>
    </Fenetre>
  )
}
