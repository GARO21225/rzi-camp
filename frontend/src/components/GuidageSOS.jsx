// Guidage SOS DANS l'appli (07/12/2026) : le secouriste est conduit jusqu'à la personne en SOS sans
// quitter SiteLife. Sa position GPS en direct + celle de la victime (rafraîchie par la page Sos toutes
// les 5 s), tracé par les chemins du camp (même moteur que la Carte SIG : /api/chemins-circulation/itineraire/),
// sinon ligne droite. Distance restante, temps estimé, direction, vibrations à 100 m / 50 m / sur place,
// annonces vocales (début, 500 / 200 / 100 / 50 m, sur place — utils/voix.js, bouton 🔊/🔇).
// La position du secouriste est envoyée au serveur (~10 s) : la victime voit « Les secours arrivent ».
// Chargé à part (lazy) avec Leaflet.
import React, { useEffect, useRef, useState } from 'react'
import { MapContainer, TileLayer, Marker, Polyline, Circle, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { sos as sosAPI, cheminsCirculation as cheminAPI } from '../api'
import MapSafe, { coordValide } from './MapSafe'
import { vibrer } from '../utils/natif'
import { distanceM, longueurTrace, capDeg, direction, pointVise, texteDistance, texteDuree, seuilFranchi, DISTANCE_ARRIVEE_M, annonceGuidage, distanceParlee } from '../utils/guidageSos'
import { parler, taire, voixActivee, activerVoix } from '../utils/voix'

const NAVY = '#0f2a5c'
const ROUGE = '#dc2626'
const ENVOI_POSITION_MS = 10000
const RECALCUL_MS = 8000

const iconeVictime = L.divIcon({
  className: '', iconSize: [38, 38], iconAnchor: [19, 19],
  html: `<div style="position:relative;width:38px;height:38px">
    <span style="position:absolute;inset:0;border-radius:50%;background:${ROUGE};animation:rzcSosPulse 1.4s ease-out infinite"></span>
    <span style="position:absolute;inset:6px;border-radius:50%;background:${ROUGE};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);display:grid;place-items:center;color:#fff;font:900 9px sans-serif">SOS</span>
  </div>`,
})
const iconeMoi = L.divIcon({
  className: '', iconSize: [24, 24], iconAnchor: [12, 12],
  html: '<span style="display:block;width:24px;height:24px;border-radius:50%;background:#2563eb;border:4px solid #fff;box-shadow:0 0 0 6px rgba(37,99,235,.25),0 2px 6px rgba(0,0,0,.4)"></span>',
})

if (typeof document !== 'undefined' && !document.getElementById('rzc-sos-pulse')) {
  const st = document.createElement('style')
  st.id = 'rzc-sos-pulse'
  st.textContent = '@keyframes rzcSosPulse{0%{transform:scale(.6);opacity:.9}100%{transform:scale(2.2);opacity:0}}'
  document.head.appendChild(st)
}

/** Cadre la carte sur les deux personnes ; ensuite seulement sur demande (sinon impossible de la déplacer). */
function Cadrage({ moi, cible, demande }) {
  const map = useMap()
  const fait = useRef(false)
  useEffect(() => {
    if (!coordValide(cible)) return
    if (fait.current && !demande) return
    const pts = [cible, ...(coordValide(moi) ? [moi] : [])]
    try {
      if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 18 })
      else map.setView(cible, 17)
      if (pts.length > 1) fait.current = true
    } catch { /* carte pas encore prête */ }
  }, [moi, cible, demande]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

export default function GuidageSOS({ alerte, onFermer, onTraiter }) {
  const cible = alerte && coordValide([alerte.latitude, alerte.longitude]) ? [alerte.latitude, alerte.longitude] : null
  const [moi, setMoi] = useState(null)
  const [precision, setPrecision] = useState(null)
  const [gpsErreur, setGpsErreur] = useState('')
  const [trace, setTrace] = useState(null)          // [[lat, lng], …]
  const [source, setSource] = useState('')         // 'chemins' | 'droite'
  const [recadrer, setRecadrer] = useState(0)
  const [fond, setFond] = useState('satellite')
  const [surPlace, setSurPlace] = useState(false)
  const [voix, setVoix] = useState(voixActivee())
  const voixAvant = useRef(null)
  const voixArrivee = useRef(false)
  const calcul = useRef({ t: 0, depuis: null, vers: null, enCours: false })
  const envoi = useRef(0)
  const distAvant = useRef(null)

  // Ma position en direct
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setGpsErreur('GPS non disponible sur cet appareil.'); return undefined }
    const id = navigator.geolocation.watchPosition(
      p => { setMoi([p.coords.latitude, p.coords.longitude]); setPrecision(p.coords.accuracy); setGpsErreur('') },
      () => setGpsErreur('Position introuvable : activez la localisation (GPS) du téléphone.'),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [])

  // Envoi de ma position au serveur (~10 s) : la personne en SOS voit « Les secours arrivent »
  useEffect(() => {
    if (!moi || !alerte || alerte.statut === 'clos') return
    if (Date.now() - envoi.current < ENVOI_POSITION_MS) return
    envoi.current = Date.now()
    sosAPI.positionSecours(alerte.id, { latitude: moi[0], longitude: moi[1], precision }).catch(() => {})
  }, [moi]) // eslint-disable-line react-hooks/exhaustive-deps

  // Tracé : par les chemins du camp, recalculé quand l'un des deux a bougé (au plus toutes les 8 s)
  useEffect(() => {
    if (!moi || !cible) return
    const c = calcul.current
    const bouge = !c.depuis || distanceM(c.depuis, moi) > 15 || distanceM(c.vers, cible) > 10
    if (!bouge || c.enCours || Date.now() - c.t < RECALCUL_MS) return
    c.enCours = true; c.t = Date.now(); c.depuis = moi; c.vers = cible
    cheminAPI.itineraire(moi, cible)
      .then(r => {
        if (r.data?.trouve && r.data.points?.length > 1) { setTrace(r.data.points); setSource('chemins') }
        else { setTrace([moi, cible]); setSource('droite') }
      })
      .catch(() => { setTrace([moi, cible]); setSource('droite') })
      .finally(() => { c.enCours = false })
  }, [moi, cible]) // eslint-disable-line react-hooks/exhaustive-deps

  // Le tracé affiché part toujours de ma position actuelle
  const traceAffiche = moi && cible ? (source === 'chemins' && trace ? [moi, ...trace.slice(1)] : [moi, cible]) : null
  const distDirecte = moi && cible ? distanceM(moi, cible) : null
  const reste = traceAffiche ? (source === 'chemins' ? longueurTrace(traceAffiche) : distDirecte) : null
  const vise = moi && traceAffiche ? pointVise(moi, traceAffiche) : null
  const cap = moi && vise ? capDeg(moi, vise) : null

  // Vibrations : 100 m, 50 m, puis sur place
  useEffect(() => {
    if (distDirecte == null) return
    const seuil = seuilFranchi(distAvant.current, distDirecte)
    if (seuil) vibrer('leger')
    const arrive = distDirecte <= Math.max(DISTANCE_ARRIVEE_M, Math.min(precision || 0, 40))
    if (arrive && !surPlace) { setSurPlace(true); vibrer('succes') }
    if (!arrive && surPlace && distDirecte > 40) setSurPlace(false)
    distAvant.current = distDirecte
  }, [distDirecte]) // eslint-disable-line react-hooks/exhaustive-deps

  // Annonces vocales : distance PAR LE TRACÉ (une fois le tracé calculé), seuils franchis, arrivée
  const nomParle = (alerte?.nom || '').toLowerCase().replace(/(^|[\s-])\S/g, c => c.toUpperCase())
  useEffect(() => {
    if (!source || reste == null || alerte?.statut === 'clos') return
    const phrase = annonceGuidage({ avant: voixAvant.current, apres: reste, cap, nom: nomParle, arrive: surPlace, dejaArrive: voixArrivee.current })
    if (phrase) parler(phrase)
    if (surPlace) voixArrivee.current = true
    voixAvant.current = reste
  }, [source, Math.round(reste || 0) , surPlace]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { taire() }, [])
  const basculerVoix = () => {
    const oui = !voix
    activerVoix(oui); setVoix(oui)
    if (oui) parler(reste != null ? `Voix activée. ${distanceParlee(reste)}.` : 'Voix activée.')
    else taire()
  }

  const loin = reste != null && reste > 2000
  const bouton = (c, plein) => ({ minHeight: 46, padding: '0 16px', borderRadius: 12, fontSize: 14.5, fontWeight: 800, cursor: 'pointer',
    border: plein ? 'none' : `1.5px solid ${c}`, background: plein ? c : '#fff', color: plein ? '#fff' : c,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none', flex: 1 })

  return (
    <div role="dialog" aria-label={`Guidage vers ${alerte?.nom || 'la personne en SOS'}`}
      style={{ position: 'fixed', inset: 0, zIndex: 3000, background: '#0b1628', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* En-tête */}
      {/* width 100 % + alignSelf : index.css centre les enfants des fenêtres plein écran sur mobile (largeur nulle sinon) */}
      <div style={{ width: '100%', alignSelf: 'stretch', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: NAVY, color: '#fff' }}>
        <button onClick={onFermer} aria-label="Fermer le guidage"
          style={{ width: 44, height: 44, borderRadius: 12, border: 'none', background: 'rgba(255,255,255,.14)', color: '#fff', fontSize: 18, cursor: 'pointer', flexShrink: 0 }}>✕</button>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.2, color: '#fca5a5', textTransform: 'uppercase' }}>🧭 Guidage SOS</div>
          <div style={{ fontWeight: 800, fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {alerte?.nom}{alerte?.chambre ? ` · ch. ${alerte.chambre}` : ''}
          </div>
        </div>
        <button onClick={basculerVoix} aria-label={voix ? 'Couper les annonces vocales' : 'Activer les annonces vocales'} aria-pressed={voix}
          style={{ width: 44, height: 44, borderRadius: 12, border: 'none', background: 'rgba(255,255,255,.14)', color: '#fff', fontSize: 18, cursor: 'pointer', flexShrink: 0 }}>{voix ? '🔊' : '🔇'}</button>
        {alerte?.telephone && <a href={`tel:${alerte.telephone}`} aria-label={`Appeler ${alerte.nom}`}
          style={{ width: 44, height: 44, borderRadius: 12, background: '#16a34a', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 18, textDecoration: 'none', flexShrink: 0 }}>📞</a>}
      </div>

      {/* Carte */}
      <div style={{ position: 'relative', flex: 1, minHeight: 0, width: '100%', alignSelf: 'stretch' }}>
        <MapSafe libelle="La carte de guidage">
          <MapContainer center={cible || [8.111, -6.822]} zoom={17} style={{ height: '100%', width: '100%' }} zoomControl={false}>
            <TileLayer url={fond === 'plan' ? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
              : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'} attribution="" />
            {traceAffiche && <Polyline positions={traceAffiche}
              pathOptions={{ color: source === 'chemins' ? '#22c55e' : '#f59e0b', weight: 6, opacity: .9, dashArray: source === 'chemins' ? null : '10 10' }} />}
            {cible && alerte?.precision_m > 0 && <Circle center={cible} radius={alerte.precision_m} pathOptions={{ color: ROUGE, weight: 1, fillOpacity: .12 }} />}
            {cible && <Marker position={cible} icon={iconeVictime} />}
            {moi && <Marker position={moi} icon={iconeMoi} />}
            <Cadrage moi={moi} cible={cible} demande={recadrer} />
          </MapContainer>
        </MapSafe>
        <div style={{ position: 'absolute', top: 10, right: 10, zIndex: 500, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <button onClick={() => setRecadrer(n => n + 1)} aria-label="Recentrer sur nous deux"
            style={{ width: 44, height: 44, borderRadius: 10, border: 'none', background: 'rgba(255,255,255,.95)', fontSize: 18, cursor: 'pointer', boxShadow: '0 1px 4px rgba(0,0,0,.3)' }}>🎯</button>
          <button onClick={() => setFond(f => f === 'plan' ? 'satellite' : 'plan')} aria-label="Changer le fond de carte"
            style={{ width: 44, height: 44, borderRadius: 10, border: 'none', background: 'rgba(255,255,255,.95)', fontSize: 18, cursor: 'pointer', boxShadow: '0 1px 4px rgba(0,0,0,.3)' }}>{fond === 'plan' ? '🛰️' : '🗺️'}</button>
        </div>
        {source === 'droite' && !surPlace && (
          <div style={{ position: 'absolute', left: 10, top: 10, zIndex: 500, maxWidth: '70%', background: 'rgba(255,251,235,.95)', color: '#92400e',
            borderRadius: 10, padding: '6px 10px', fontSize: 12, fontWeight: 700 }}>⚠️ Pas de chemin tracé ici : direction à vol d&apos;oiseau</div>
        )}
      </div>

      {/* Panneau du bas */}
      <div style={{ width: '100%', alignSelf: 'stretch', boxSizing: 'border-box', background: '#fff', borderRadius: '18px 18px 0 0', marginTop: -16, position: 'relative', zIndex: 600,
        padding: '16px 16px calc(14px + var(--zone-bas, 0px))', boxShadow: '0 -8px 24px rgba(0,0,0,.25)' }}>
        {alerte?.statut === 'clos' ? (
          <div style={{ fontWeight: 800, color: '#166534', fontSize: 16, textAlign: 'center', padding: '6px 0 12px' }}>✅ Ce SOS est clos.</div>
        ) : !cible ? (
          <div style={{ fontWeight: 700, color: '#475569', fontSize: 14.5, padding: '6px 0 12px' }}>📍 Position de la personne pas encore reçue. Appelez-la.</div>
        ) : surPlace ? (
          <div style={{ textAlign: 'center', padding: '4px 0 12px' }}>
            <div style={{ fontSize: 22, fontWeight: 900, color: '#166534' }}>📍 Vous êtes sur place</div>
            <div style={{ fontSize: 13.5, color: '#475569', marginTop: 4 }}>{alerte.nom} est à moins de {Math.round(Math.max(distDirecte || 0, 5))} m.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, paddingBottom: 12 }}>
            <div aria-hidden="true" style={{ width: 58, height: 58, borderRadius: '50%', background: NAVY, display: 'grid', placeItems: 'center', flexShrink: 0, position: 'relative' }}>
              <span style={{ position: 'absolute', top: 2, fontSize: 9, fontWeight: 800, color: '#93c5fd' }}>N</span>
              <span style={{ display: 'block', fontSize: 26, color: '#fbbf24', transform: `rotate(${cap ?? 0}deg)`, transition: 'transform .4s ease-out' }}>⬆</span>
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 30, fontWeight: 900, color: '#0f172a', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
                {moi ? texteDistance(reste) : '…'}
              </div>
              <div style={{ fontSize: 13.5, color: '#475569', marginTop: 4 }}>
                {moi ? <>{texteDuree(reste)}{cap != null && <> · vers {direction(cap)}</>}{source === 'chemins' && ' · par les chemins du camp'}</>
                  : (gpsErreur || 'Recherche de votre position…')}
              </div>
            </div>
          </div>
        )}
        {loin && alerte?.carte && (
          <div style={{ fontSize: 12.5, color: '#92400e', background: '#fffbeb', borderRadius: 10, padding: '6px 10px', marginBottom: 10 }}>
            Trajet long (hors camp) : Google Maps donne le trajet par la route.
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {alerte?.statut === 'ouvert' && <button onClick={() => onTraiter(alerte.id, 'prendre')} style={bouton(ROUGE, true)}>Je m&apos;en occupe</button>}
          {alerte?.statut === 'pris_en_charge' && surPlace && <button onClick={() => onTraiter(alerte.id, 'clore')} style={bouton('#166534', true)}>Clore le SOS</button>}
          {alerte?.carte && alerte.statut !== 'clos' && <a href={alerte.carte} target="_blank" rel="noopener noreferrer" style={bouton(NAVY, false)}>🗺️ Google Maps</a>}
        </div>
      </div>
    </div>
  )
}
