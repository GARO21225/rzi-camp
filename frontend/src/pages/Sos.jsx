// SOS : appel à l'aide. Maintenir le bouton 2 secondes (évite les appuis accidentels).
// L'alerte part tout de suite, la position GPS la complète dès qu'elle arrive.
// Admins / sécurité / médical / HSE : liste des SOS et prise en charge.
import React, { useEffect, useRef, useState } from 'react'
import { sos as sosAPI } from '../api'
import { demanderPosition } from '../utils/gps'
import { vibrer } from '../utils/natif'

const DUREE_APPUI_MS = 2000
const ROUGE = '#dc2626'
const STATUTS = { ouvert: ['En attente', '#fee2e2', '#991b1b'], pris_en_charge: ['Pris en charge', '#fef3c7', '#92400e'], clos: ['Clos', '#dcfce7', '#166534'] }

function heure(iso) {
  return new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

const lien = (c, plein = false) => ({
  display: 'inline-flex', alignItems: 'center', minHeight: 38, padding: '0 14px', borderRadius: 10, fontSize: 13.5, fontWeight: 700,
  textDecoration: 'none', cursor: 'pointer', border: plein ? 'none' : `1.5px solid ${c}`, background: plein ? c : 'transparent', color: plein ? '#fff' : c,
})

export default function Sos() {
  const [etat, setEtat] = useState('pret')        // pret | appui | envoi | envoye | erreur
  const [progres, setProgres] = useState(0)
  const [dernier, setDernier] = useState(null)
  const [gps, setGps] = useState('')
  const [liste, setListe] = useState({ peut_traiter: false, alertes: [] })
  const minuteur = useRef(null)
  const debut = useRef(0)

  const charger = () => sosAPI.liste().then(r => setListe(r.data)).catch(() => {})
  useEffect(() => { charger(); const id = setInterval(charger, 15000); return () => clearInterval(id) }, [])
  useEffect(() => () => clearInterval(minuteur.current), [])

  // Le SOS envoyé par cette personne : suivre sa prise en charge
  useEffect(() => {
    if (!dernier) return
    const maj = liste.alertes.find(a => a.id === dernier.id)
    if (maj && maj.statut !== dernier.statut) { setDernier(maj); if (maj.statut === 'pris_en_charge') vibrer('succes') }
  }, [liste]) // eslint-disable-line react-hooks/exhaustive-deps

  const envoyer = async () => {
    setEtat('envoi'); vibrer('alerte')
    try {
      const r = await sosAPI.envoyer({})
      setDernier(r.data); setEtat('envoye'); charger()
      setGps('Recherche de votre position…')
      const p = await demanderPosition({ timeout: 20000, maximumAge: 30000 })
      if (p.ok) {
        const r2 = await sosAPI.envoyer({ latitude: p.coords.latitude, longitude: p.coords.longitude, precision: p.coords.accuracy })
        setDernier(r2.data); setGps(`Position envoyée (±${Math.round(p.coords.accuracy)} m).`); charger()
      } else setGps('Position non disponible : indiquez où vous êtes en appelant la sécurité.')
    } catch {
      setEtat('erreur')
    }
  }

  const commencer = e => {
    e.preventDefault()
    if (etat === 'envoi') return
    setEtat('appui'); vibrer('leger'); debut.current = Date.now()
    clearInterval(minuteur.current)
    minuteur.current = setInterval(() => {
      const x = Math.min(1, (Date.now() - debut.current) / DUREE_APPUI_MS)
      setProgres(x)
      if (x >= 1) { clearInterval(minuteur.current); setProgres(0); envoyer() }
    }, 30)
  }
  const relacher = () => {
    if (etat !== 'appui') return
    clearInterval(minuteur.current); setProgres(0); setEtat(dernier ? 'envoye' : 'pret')
  }

  const traiter = (id, action) => sosAPI.priseEnCharge(id, action).then(() => { vibrer('succes'); charger() }).catch(() => {})
  const enCours = liste.alertes.filter(a => a.statut !== 'clos')

  return (
    <div style={{ maxWidth: 560, margin: '0 auto', padding: '20px 16px 40px', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 24, color: '#0f172a' }}>SOS</h1>
        <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: 14 }}>
          En cas d&apos;urgence (malaise, blessure, incendie, danger) : maintenez le bouton 2 secondes.
          La sécurité, le médical et les responsables sont prévenus immédiatement avec votre position.
        </p>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '10px 0' }}>
        <button type="button" aria-label="Maintenir 2 secondes pour envoyer un SOS"
          onPointerDown={commencer} onPointerUp={relacher} onPointerLeave={relacher} onPointerCancel={relacher}
          onContextMenu={e => e.preventDefault()}
          style={{ position: 'relative', width: 210, height: 210, borderRadius: '50%', border: 'none', cursor: 'pointer',
            background: `conic-gradient(#fff ${progres * 360}deg, ${ROUGE} 0deg)`, padding: 8, touchAction: 'none',
            userSelect: 'none', WebkitUserSelect: 'none', boxShadow: '0 12px 40px rgba(220,38,38,.45)',
            transform: etat === 'appui' ? 'scale(.97)' : 'none', transition: 'transform .15s' }}>
          <span style={{ display: 'grid', placeItems: 'center', width: '100%', height: '100%', borderRadius: '50%', background: ROUGE,
            color: '#fff', fontWeight: 900, fontSize: 46, letterSpacing: 2 }}>
            {etat === 'envoi' ? '…' : 'SOS'}
          </span>
        </button>
        <div aria-live="assertive" style={{ minHeight: 44, textAlign: 'center', fontSize: 14.5, fontWeight: 700,
          color: etat === 'erreur' ? ROUGE : etat === 'envoye' ? '#166534' : '#334155' }}>
          {etat === 'pret' && 'Maintenez le bouton appuyé'}
          {etat === 'appui' && 'Continuez à appuyer…'}
          {etat === 'envoi' && 'Envoi de l\'alerte…'}
          {etat === 'envoye' && (dernier?.statut === 'pris_en_charge'
            ? `✅ Pris en charge par ${dernier.pris_en_charge_par}. Restez joignable.`
            : '✅ Alerte envoyée. Les secours sont prévenus.')}
          {etat === 'erreur' && 'Échec de l\'envoi (pas de réseau ?). Appelez directement la sécurité.'}
          {gps && <div style={{ fontWeight: 500, color: '#64748b', fontSize: 13, marginTop: 4 }}>{gps}</div>}
        </div>
      </div>

      {liste.peut_traiter && (
        <section style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, overflow: 'hidden' }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid #f1f5f9', fontWeight: 800, color: '#0f172a' }}>
            Alertes SOS {enCours.length > 0 && <span style={{ marginLeft: 6, background: ROUGE, color: '#fff', borderRadius: 99, padding: '1px 9px', fontSize: 12 }}>{enCours.length} en cours</span>}
          </div>
          {liste.alertes.length === 0 && <div style={{ padding: 16, color: '#64748b', fontSize: 14 }}>Aucune alerte.</div>}
          {liste.alertes.map(a => {
            const [lib, fond, coul] = STATUTS[a.statut] || STATUTS.ouvert
            return (
              <div key={a.id} style={{ padding: '12px 16px', borderBottom: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <b style={{ color: '#0f172a' }}>{a.nom}</b>
                  <span style={{ fontSize: 12, fontWeight: 700, background: fond, color: coul, borderRadius: 99, padding: '2px 10px' }}>{lib}</span>
                </div>
                <div style={{ fontSize: 13, color: '#475569' }}>
                  {heure(a.date_creation)}{a.chambre && ` · chambre ${a.chambre}`}{a.pris_en_charge_par && ` · ${a.pris_en_charge_par}`}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {a.telephone && <a href={`tel:${a.telephone}`} style={lien('#0f2a5c')}>📞 {a.telephone}</a>}
                  {a.carte ? <a href={a.carte} target="_blank" rel="noopener noreferrer" style={lien('#0f2a5c')}>📍 Voir sur la carte</a>
                    : <span style={{ fontSize: 13, color: '#94a3b8', alignSelf: 'center' }}>Position inconnue</span>}
                  {a.statut === 'ouvert' && <button onClick={() => traiter(a.id, 'prendre')} style={lien(ROUGE, true)}>Je m&apos;en occupe</button>}
                  {a.statut === 'pris_en_charge' && <button onClick={() => traiter(a.id, 'clore')} style={lien('#166534', true)}>Clore</button>}
                </div>
              </div>
            )
          })}
        </section>
      )}
    </div>
  )
}
