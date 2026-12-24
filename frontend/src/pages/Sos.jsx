// SOS : appel à l'aide. Maintenir le bouton 2 secondes (évite les appuis accidentels).
// L'alerte part tout de suite, la position GPS la complète dès qu'elle arrive.
// Ensuite le téléphone partage sa position EN DIRECT (toutes les ~10 s) tant que le SOS est ouvert.
// Admins / sécurité / médical / HSE : carte SIG du camp (au camp / hors camp), liste et prise en charge.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { sos as sosAPI, parametres as paramAPI } from '../api'
import { demanderPosition } from '../utils/gps'
import { vibrer } from '../utils/natif'
import { useStore } from '../store'
import { etiquetteCamp, depuis } from '../utils/sosCarte'
import { texteDistance, texteDuree, distanceParlee } from '../utils/guidageSos'
import { parler, debloquerVoix } from '../utils/voix'

const CarteSOS = lazy(() => import('../components/CarteSOS'))
const GuidageSOS = lazy(() => import('../components/GuidageSOS'))
const INTERVALLE_SUIVI_MS = 10000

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
  const [focusId, setFocusId] = useState(null)
  const [suiviActif, setSuiviActif] = useState(false)
  const [guideId, setGuideId] = useState(null)      // secouriste : guidage dans l'appli vers ce SOS
  // SOS sans internet (07/12/2026) : appel / SMS direct à la sécurité. Numéro gardé sur le téléphone
  // (Paramétrage → « SOS — téléphone de la sécurité ») pour rester disponible hors réseau.
  const [telSecu, setTelSecu] = useState(() => { try { return localStorage.getItem('rzc_tel_securite') || '' } catch { return '' } })
  const [posSecours, setPosSecours] = useState(null)   // dernière position connue, pour le SMS de secours
  useEffect(() => {
    paramAPI.list().then(r => {
      const v = ((r.data || []).find(x => x.cle === 'sos_telephone_securite')?.valeur || '').trim()
      setTelSecu(v)
      try { v ? localStorage.setItem('rzc_tel_securite', v) : localStorage.removeItem('rzc_tel_securite') } catch { /* ignoré */ }
    }).catch(() => {})
  }, [])
  const moi = useStore(s => s.user)
  const minuteur = useRef(null)
  const debut = useRef(0)
  const surveillance = useRef(null)
  const dernierEnvoi = useRef(0)
  const zoneCarte = useRef(null)

  const charger = () => sosAPI.liste().then(r => setListe(r.data)).catch(() => {})
  // Rafraîchissement : 5 s quand une alerte est en cours (suivi en direct), sinon 15 s
  const enCoursNb = liste.alertes.filter(a => a.statut !== 'clos').length
  useEffect(() => { charger(); const id = setInterval(charger, enCoursNb ? 5000 : 15000); return () => clearInterval(id) }, [enCoursNb])
  useEffect(() => () => { clearInterval(minuteur.current); arreterSuivi() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Suivi en direct : la position du téléphone part vers les secours tant que le SOS n'est pas clos
  const arreterSuivi = () => {
    if (surveillance.current != null && typeof navigator !== 'undefined') navigator.geolocation?.clearWatch(surveillance.current)
    surveillance.current = null; setSuiviActif(false)
  }
  const demarrerSuivi = id => {
    if (surveillance.current != null || typeof navigator === 'undefined' || !navigator.geolocation) return
    setSuiviActif(true)
    surveillance.current = navigator.geolocation.watchPosition(p => {
      if (Date.now() - dernierEnvoi.current < INTERVALLE_SUIVI_MS) return
      dernierEnvoi.current = Date.now()
      sosAPI.position(id, { latitude: p.coords.latitude, longitude: p.coords.longitude, precision: p.coords.accuracy })
        .then(r => {
          setDernier(r.data); setGps(`📡 Position partagée en direct (±${Math.round(p.coords.accuracy)} m).`)
          if (r.data.suivi_termine || r.data.statut === 'clos') arreterSuivi()
        }).catch(() => {})
    }, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 })
  }

  // Retour sur l'écran avec un SOS encore ouvert : reprendre le suivi
  useEffect(() => {
    if (!moi?.id || dernier) return
    const mien = liste.alertes.find(a => a.user_id === moi.id && a.statut !== 'clos')
    if (mien) { setDernier(mien); setEtat('envoye'); demarrerSuivi(mien.id) }
  }, [liste, moi]) // eslint-disable-line react-hooks/exhaustive-deps

  // Le SOS envoyé par cette personne : suivre sa prise en charge
  useEffect(() => {
    if (!dernier) return
    const maj = liste.alertes.find(a => a.id === dernier.id)
    if (!maj) return
    // « Les secours arrivent » : vibration quand un secouriste se met en route
    if (maj.secours && !dernier.secours) {
      vibrer('succes')
      const qui = (maj.secours.nom || '').toLowerCase().replace(/(^|[\s-])\S/g, c => c.toUpperCase())
      parler(`Les secours arrivent.${qui ? ` ${qui} est en route` : ''}${maj.secours.distance_m != null ? `, à ${distanceParlee(maj.secours.distance_m)}` : ''}.`)
    }
    if (maj.statut !== dernier.statut) {
      if (maj.statut === 'pris_en_charge') vibrer('succes')
      if (maj.statut === 'clos') arreterSuivi()
    }
    setDernier(maj)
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
        dernierEnvoi.current = Date.now()
        demarrerSuivi(r.data.id)
      } else {
        setGps('Position pas encore trouvée : la recherche continue. Indiquez où vous êtes en appelant la sécurité.')
        demarrerSuivi(r.data.id)   // watchPosition peut réussir plus tard (sortie d'un bâtiment…)
      }
    } catch {
      setEtat('erreur')
      // Pas de réseau : on cherche quand même la position pour le SMS de secours
      demanderPosition({ timeout: 15000, maximumAge: 60000 }).then(p => {
        if (p.ok) setPosSecours({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy })
      }).catch(() => {})
    }
  }

  const texteSmsSecours = () => {
    const qui = [moi?.first_name, moi?.last_name].filter(Boolean).join(' ') || moi?.username || ''
    const ou = posSecours ? `Position : https://maps.google.com/?q=${posSecours.lat.toFixed(6)},${posSecours.lng.toFixed(6)} (+/-${Math.round(posSecours.precision)} m)`
      : 'Position GPS inconnue.'
    return `SOS SiteLife - ${qui} demande de l'aide d'urgence. ${ou}`
  }
  // iPhone : sms:numero&body=… ; Android : sms:numero?body=…
  const lienSms = () => `sms:${telSecu}${/iPhone|iPad/i.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(texteSmsSecours())}`

  const commencer = e => {
    e.preventDefault()
    if (etat === 'envoi') return
    setEtat('appui'); vibrer('leger'); debloquerVoix(); debut.current = Date.now()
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
      <div style={{ order: -2 }}>
        <h1 style={{ margin: 0, fontSize: 24, color: '#0f172a' }}>SOS</h1>
        <p style={{ margin: '4px 0 0', color: '#475569', fontSize: 14 }}>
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
            ? `✅ Pris en charge${dernier.pris_en_charge_par ? ` par ${dernier.pris_en_charge_par}` : ''}. Restez joignable.`
            : '✅ Alerte envoyée. Les secours sont prévenus.')}
          {etat === 'erreur' && 'Échec de l\'envoi (pas de réseau ?). Prévenez la sécurité directement :'}
          {etat === 'erreur' && telSecu && (
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginTop: 10 }}>
              <a href={`tel:${telSecu}`} style={{ ...lien(ROUGE, true), minHeight: 48, fontSize: 15 }}>📞 Appeler la sécurité</a>
              <a href={lienSms()} style={{ ...lien(ROUGE, false), minHeight: 48, fontSize: 15 }}>💬 SMS avec ma position</a>
            </div>
          )}
          {etat === 'erreur' && !telSecu && <div style={{ fontWeight: 500, fontSize: 13, color: '#64748b', marginTop: 4 }}>Numéro de la sécurité non renseigné (Paramétrage).</div>}
          {gps && <div style={{ fontWeight: 500, color: '#64748b', fontSize: 13, marginTop: 4 }}>{gps}</div>}
          {dernier?.secours && dernier.statut !== 'clos' && (
            <div style={{ marginTop: 10, background: '#eff6ff', border: '1.5px solid #93c5fd', borderRadius: 14, padding: '10px 14px', color: '#1e3a8a', fontWeight: 800 }}>
              🚑 Les secours arrivent{dernier.secours.nom ? ` : ${dernier.secours.nom}` : ''}
              {dernier.secours.distance_m != null && <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 2 }}>
                à {texteDistance(dernier.secours.distance_m)} · {texteDuree(dernier.secours.distance_m)}
              </div>}
            </div>
          )}
          {etat !== 'erreur' && telSecu && (
            <div style={{ marginTop: 8 }}><a href={`tel:${telSecu}`} style={{ color: '#0f2a5c', fontSize: 13.5, fontWeight: 700 }}>📞 Appeler la sécurité ({telSecu})</a></div>
          )}
          {suiviActif && <div style={{ fontWeight: 500, color: '#64748b', fontSize: 12.5, marginTop: 4 }}>
            Les secours voient votre position en direct sur leur carte. Gardez cette page ouverte jusqu&apos;à leur arrivée.
          </div>}
        </div>
      </div>

      {!liste.peut_traiter && dernier?.secours && dernier.statut !== 'clos' && dernier.latitude != null && (
        <Suspense fallback={<div style={{ height: 260 }} />}>
          <CarteSOS zone={null} alertes={[dernier]} secours={[dernier.secours]} hauteur={260} />
        </Suspense>
      )}

      {liste.peut_traiter && (
        // Secours : quand une alerte est en cours, la carte passe AVANT le bouton SOS
        <section style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, overflow: 'hidden', order: enCours.length ? -1 : 0 }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid #f1f5f9', fontWeight: 800, color: '#0f172a' }}>
            Alertes SOS {enCours.length > 0 && <span style={{ marginLeft: 6, background: ROUGE, color: '#fff', borderRadius: 99, padding: '1px 9px', fontSize: 12 }}>{enCours.length} en cours</span>}
          </div>
          <div ref={zoneCarte} style={{ padding: 10, borderBottom: '1px solid #f1f5f9' }}>
            <Suspense fallback={<div style={{ height: 360, display: 'grid', placeItems: 'center', color: '#94a3b8', fontSize: 13 }}>⏳ Chargement de la carte…</div>}>
              <CarteSOS key={liste.vue} vue={liste.vue} sites={liste.sites} zone={liste.zone_camp} alertes={liste.alertes} focusId={focusId} onChoisir={setFocusId} />
            </Suspense>
          </div>
          {liste.alertes.length === 0 && <div style={{ padding: 16, color: '#64748b', fontSize: 14 }}>Aucune alerte.</div>}
          {liste.alertes.map(a => {
            const [lib, fond, coul] = STATUTS[a.statut] || STATUTS.ouvert
            const camp = a.statut !== 'clos' && etiquetteCamp(a)
            return (
              <div key={a.id} style={{ padding: '12px 16px', borderBottom: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column', gap: 6,
                background: focusId === a.id ? '#fef2f2' : 'transparent' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <b style={{ color: '#0f172a' }}>{a.nom}</b>
                  <span style={{ fontSize: 12, fontWeight: 700, background: fond, color: coul, borderRadius: 99, padding: '2px 10px' }}>{lib}</span>
                </div>
                <div style={{ fontSize: 13, color: '#475569' }}>
                  {heure(a.date_creation)}{a.chambre && ` · chambre ${a.chambre}`}{a.pris_en_charge_par && ` · ${a.pris_en_charge_par}`}
                </div>
                {a.logement && <div style={{ fontSize: 13, color: '#7a4a00' }}>Pas de position GPS. Loge : <b>{a.logement.nom}</b>{a.logement.latitude != null && <> <a href={`https://maps.google.com/?q=${a.logement.latitude},${a.logement.longitude}`} style={{ color: '#0f2a5c', fontWeight: 700 }}>voir l'endroit</a></>}</div>}
                {camp && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 800, background: camp.fond, color: camp.coul, borderRadius: 99, padding: '2px 10px' }}>{camp.txt}</span>
                  {a.date_position && <span style={{ fontSize: 12, color: '#64748b' }}>position {depuis(a.date_position)}{a.precision_m ? ` · ±${Math.round(a.precision_m)} m` : ''}</span>}
                </div>}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {a.telephone && <a href={`tel:${a.telephone}`} style={lien('#0f2a5c')}>📞 {a.telephone}</a>}
                  {a.carte && a.statut !== 'clos' && <button style={lien('#0f2a5c')}
                    onClick={() => { setFocusId(null); setTimeout(() => setFocusId(a.id), 0); zoneCarte.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}>📍 Voir sur la carte</button>}
                  {a.carte && a.statut !== 'clos' && <button onClick={() => { debloquerVoix(); setGuideId(a.id) }} style={lien('#0f2a5c', true)}>🧭 Me guider</button>}
                  {a.statut === 'ouvert' && <button onClick={() => traiter(a.id, 'prendre')} style={lien(ROUGE, true)}>Je m&apos;en occupe</button>}
                  {a.statut === 'pris_en_charge' && <button onClick={() => traiter(a.id, 'clore')} style={lien('#166534', true)}>Clore</button>}
                </div>
              </div>
            )
          })}
        </section>
      )}

      {guideId && (
        <Suspense fallback={<div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: '#0b1628', display: 'grid', placeItems: 'center', color: '#fff' }}>⏳ Chargement du guidage…</div>}>
          <GuidageSOS alerte={liste.alertes.find(a => a.id === guideId)} onFermer={() => setGuideId(null)} onTraiter={traiter} />
        </Suspense>
      )}
    </div>
  )
}
