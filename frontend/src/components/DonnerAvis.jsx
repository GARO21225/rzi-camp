// « 🗣️ Donner mon avis » (phase pilote, 07/12/2026) : un problème ou une idée, envoyé aux admins
// (cloche) et listé dans Diagnostic. La page d'origine est jointe pour aider à reproduire.
import React, { useState } from 'react'
import { avisPilote } from '../api'

const TYPES = [['probleme', '🐞 Un problème'], ['suggestion', '💡 Une idée'], ['autre', '💬 Autre']]

export default function DonnerAvis({ page = '' }) {
  const [ouvert, setOuvert] = useState(false)
  const [type, setType] = useState('probleme')
  const [message, setMessage] = useState('')
  const [etat, setEtat] = useState('')   // '' | envoi | ok | erreur
  const fermer = () => { setOuvert(false); setEtat(''); setMessage('') }
  const envoyer = e => {
    e.preventDefault()
    if (message.trim().length < 3) return
    setEtat('envoi')
    avisPilote.envoyer({ type_avis: type, message: message.trim(), page: page || window.location.pathname })
      .then(() => setEtat('ok')).catch(() => setEtat('erreur'))
  }
  return (
    <>
      <button type="button" onClick={() => setOuvert(true)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderRadius: 14, cursor: 'pointer',
          border: '1.5px dashed #93c5fd', background: '#eff6ff', color: '#1e3a8a', textAlign: 'left', marginBottom: 16 }}>
        <span style={{ fontSize: 24 }}>🗣️</span>
        <span><b style={{ display: 'block', fontSize: 14.5 }}>Donner mon avis</b>
          <span style={{ fontSize: 12.5, color: '#475569' }}>Un problème, une idée ? L&apos;équipe le lit pendant la phase pilote.</span></span>
      </button>
      {ouvert && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 2500, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget) fermer() }}>
          <form onSubmit={envoyer} style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 440, padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 18, color: '#0f172a' }}>🗣️ Donner mon avis</h3>
              <button type="button" onClick={fermer} aria-label="Fermer" style={{ width: 40, height: 40, border: 'none', borderRadius: 10, background: '#f1f5f9', cursor: 'pointer', fontSize: 16 }}>✕</button>
            </div>
            {etat === 'ok' ? (
              <>
                <div style={{ background: '#dcfce7', color: '#166534', borderRadius: 12, padding: 14, fontWeight: 700 }}>✅ Merci ! Votre avis a été transmis à l&apos;équipe.</div>
                <button type="button" onClick={fermer} style={{ minHeight: 46, border: 'none', borderRadius: 12, background: '#0f2a5c', color: '#fff', fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>Fermer</button>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {TYPES.map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setType(k)} aria-pressed={type === k}
                      style={{ flex: 1, minHeight: 42, borderRadius: 10, cursor: 'pointer', fontSize: 13, fontWeight: 700,
                        border: `1.5px solid ${type === k ? '#0f2a5c' : '#e2e8f0'}`, background: type === k ? '#0f2a5c' : '#fff', color: type === k ? '#fff' : '#334155' }}>{l}</button>
                  ))}
                </div>
                <textarea value={message} onChange={e => setMessage(e.target.value)} rows={5} maxLength={2000} autoFocus
                  placeholder={type === 'probleme' ? 'Que s\'est-il passé ? Sur quel écran ?' : 'Votre idée…'}
                  style={{ width: '100%', boxSizing: 'border-box', borderRadius: 12, border: '1.5px solid #e2e8f0', padding: 12, fontSize: 16, fontFamily: 'inherit', resize: 'vertical' }} />
                {etat === 'erreur' && <div style={{ color: '#dc2626', fontSize: 13, fontWeight: 700 }}>Échec de l&apos;envoi (réseau ?). Réessayez.</div>}
                <button type="submit" disabled={etat === 'envoi' || message.trim().length < 3}
                  style={{ minHeight: 48, border: 'none', borderRadius: 12, background: '#0f2a5c', color: '#fff', fontWeight: 800, fontSize: 15,
                    cursor: 'pointer', opacity: etat === 'envoi' || message.trim().length < 3 ? .5 : 1 }}>{etat === 'envoi' ? 'Envoi…' : 'Envoyer'}</button>
              </>
            )}
          </form>
        </div>
      )}
    </>
  )
}
