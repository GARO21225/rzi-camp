// Navigation en ville, plein écran, comme dans REZI (23/12/2026) : la voiture avance sur le tracé avec le GPS réel,
// prochaine manœuvre, distance et durée restantes, heure d'arrivée, liste des étapes, recalcul si l'on quitte la route,
// voix en français ou en anglais. Rien n'est simulé : sans GPS, l'écran le dit et attend.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { trouverItineraire } from '../utils/itineraire'
import { getLangue } from '../i18n'
import MapSafe from './MapSafe'
import { capDeg, distanceM } from '../utils/guidageSos'
import { avancement, phrase, phraseDite, placerEtapes, prochaine, texteKm, texteMin } from '../utils/sorties'
import { activerVoix, parler, taire, voixActivee } from '../utils/voix'

export const TUILES_RUES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
const ARRIVE_M = 40, ECART_M = 60

const voiture = cap => L.divIcon({ className: '', iconSize: [46, 46], iconAnchor: [23, 23], html: `<svg width="46" height="46" viewBox="0 0 46 46" style="transform:rotate(${Math.round(cap)}deg);filter:drop-shadow(0 3px 6px rgba(10,16,45,.45))"><circle cx="23" cy="23" r="21" fill="#fff"/><path d="M23 5.5l5 6.5H18z" fill="#f2b01e"/><rect x="15" y="13" width="16" height="25" rx="5.5" fill="#33408b"/><path d="M17.5 19.5q5.5-3 11 0l-1.2 4h-8.6z" fill="#cfe0ff"/><path d="M18.4 33.5h9.2l.8 1.6H17.6z" fill="#9fb2ea"/></svg>` })
export const pointArrivee = guest => L.divIcon({ className: '', iconSize: [40, 48], iconAnchor: [20, 46], html: `<svg width="40" height="48" viewBox="0 0 40 48" style="filter:drop-shadow(0 3px 5px rgba(10,16,45,.4))"><path d="M20 47C20 47 37 29 37 18A17 17 0 1 0 3 18C3 29 20 47 20 47Z" fill="${guest ? '#33408b' : '#d9581c'}" stroke="#fff" stroke-width="2.5"/>${guest ? '<path d="M11.5 19L20 11.5L28.5 19M14 17.5V25.5H26V17.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' : '<circle cx="20" cy="18" r="6" fill="#fff"/>'}</svg>` })

const FLECHES = { left: -90, 'sharp left': -135, 'slight left': -40, right: 90, 'sharp right': 135, 'slight right': 40, uturn: 180 }
function Fleche({ etape, taille = 44 }) {
  if (etape?.genre === 'arrive') return <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 21V4h11l-2.5 4L17 12H6" /></svg>
  if (etape?.genre === 'roundabout' || etape?.genre === 'rotary') return <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 22v-5M12 17a5 5 0 1 1 4.6-3M20 10l-3 4.4-4.2-2.6" /></svg>
  return <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: `rotate(${FLECHES[etape?.sens] || 0}deg)` }}><path d="M12 20V5M6 11l6-6 6 6" /></svg>
}

function Suivre({ moi, actif, onManuel }) {
  const map = useMap()
  useEffect(() => { if (moi && actif) map.setView(moi, Math.max(map.getZoom(), 16), { animate: true }) }, [moi, actif, map])
  useEffect(() => { map.on('dragstart', onManuel); return () => map.off('dragstart', onManuel) }, [map, onManuel])
  return null
}

const STYLE = `
.nv { position: fixed; inset: 0; z-index: 2500; background: #dfe3f0; display: flex; flex-direction: column; font-family: 'IBM Plex Sans', sans-serif; color: #141b33; }
.nv-haut { background: #33408b; color: #fff; padding: calc(14px + var(--zone-haut, 0px)) 16px 14px; display: flex; align-items: center; gap: 14px; border-bottom: 3px solid #f2b01e; }
.nv-carte { flex: 1; min-height: 0; position: relative; }
.nv-bas { background: #fff; padding: 12px 16px calc(12px + var(--zone-bas, 0px)); box-shadow: 0 -4px 18px rgba(20,27,51,.14); }
.nv-btn { min-height: 46px; padding: 0 16px; border-radius: 10px; border: 1px solid #dfe3ee; background: #fff; color: #141b33; font: 600 14px 'IBM Plex Sans', sans-serif; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; text-decoration: none; transition: background-color .15s ease-out; }
.nv-btn[data-plein] { background: #33408b; border-color: #33408b; color: #fff; } .nv-btn[data-stop] { color: #b3261e; }
.nv-btn:focus-visible { outline: 3px solid #f2b01e; outline-offset: 2px; }
.nv-jauge { height: 5px; border-radius: 3px; background: #e6e9f3; overflow: hidden; margin: 10px 0; } .nv-jauge i { display: block; height: 100%; background: #33408b; transform-origin: left; transition: transform .5s ease-out; }
.nv-etapes { list-style: none; margin: 10px 0 0; padding: 0; max-height: 32vh; overflow-y: auto; }
.nv-etapes li { display: flex; gap: 12px; align-items: center; padding: 9px 2px; border-top: 1px solid #eceff6; font-size: 14.5px; }
@media (hover: hover) and (pointer: fine) { .nv-btn:hover { background: #f5f7fc; } .nv-btn[data-plein]:hover { background: #28336f; } }
@media (prefers-reduced-motion: reduce) { .nv * { transition: none !important; } }
`

export default function NavigationSortie({ depart, dest, routeInitiale, yango, onRentrer, onFermer }) {
  const [moi, setMoi] = useState(depart || null), [cap, setCap] = useState(0), [gps, setGps] = useState(depart ? '' : 'attente')
  const [route, setRoute] = useState(null), [suivi, setSuivi] = useState(true), [liste, setListe] = useState(false), [voix, setVoix] = useState(voixActivee()), [calcul, setCalcul] = useState(false), [panne, setPanne] = useState(false)
  const but = useRef([dest.latitude, dest.longitude]), hors = useRef(0), plusPres = useRef(Infinity), dernier = useRef(0), dits = useRef(new Set()), prec = useRef(depart)
  const langue = getLangue(), dire = useCallback(t => parler(t, langue === 'en' ? 'en-US' : 'fr-FR'), [langue])

  const poser = useCallback(r => { dits.current = new Set(); plusPres.current = Infinity; setRoute({ ...r, etapes: placerEtapes(r.etapes, r.trace) }) }, [])
  const calculer = useCallback(async de => {
    dernier.current = Date.now(); setCalcul(true)
    try { poser(await trouverItineraire(de, but.current)); setPanne(false) } catch { setPanne(true) }   // jamais de ligne droite : on réessaie
    setCalcul(false)
  }, [poser])
  useEffect(() => { if (routeInitiale) poser(routeInitiale) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!navigator.geolocation) { setGps('refuse'); return undefined }
    const id = navigator.geolocation.watchPosition(p => {
      const n = [p.coords.latitude, p.coords.longitude]
      if (Number.isFinite(p.coords.heading) && p.coords.speed > 1) setCap(p.coords.heading)
      else if (prec.current && distanceM(prec.current, n) > 8) setCap(capDeg(prec.current, n))
      if (!prec.current || distanceM(prec.current, n) > 4) { prec.current = n; setMoi(n) }
      setGps('')
    }, e => setGps(e.code === 1 ? 'refuse' : 'faible'), { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 })
    let verrou = null
    navigator.wakeLock?.request('screen').then(v => { verrou = v }).catch(() => {})   // l'écran reste allumé pendant le trajet
    return () => { navigator.geolocation.clearWatch(id); verrou?.release?.().catch(() => {}); taire() }
  }, [])

  // Pas encore de route : nouvel essai toutes les 10 s, même à l'arrêt
  useEffect(() => {
    if (route || !panne) return undefined
    const t = setInterval(() => prec.current && calculer(prec.current), 10000)
    return () => clearInterval(t)
  }, [route, panne, calculer])
  const av = moi && route ? avancement(moi, route.trace) : null
  const versBut = moi ? distanceM(moi, but.current) : null
  const arrive = versBut != null && versBut < ARRIVE_M
  const reste = av ? av.reste : null, suite = av && !arrive ? prochaine(route.etapes, av.reste) : null

  // Itinéraire manquant, ou route quittée (deux positions de suite) : on recalcule, au plus toutes les 10 s
  useEffect(() => {
    if (!moi || arrive || calcul || Date.now() - dernier.current < 10000) return
    if (!route) { calculer(moi); return }
    // Départ d'un parking loin de la rue : ce n'est pas « quitter la route » tant qu'on ne s'en éloigne pas
    if (av) plusPres.current = Math.min(plusPres.current, av.ecart)
    hors.current = av && av.ecart > plusPres.current + ECART_M ? hors.current + 1 : 0
    if (hors.current >= 2) { hors.current = 0; calculer(moi) }
  }, [moi])   // eslint-disable-line react-hooks/exhaustive-deps

  // Voix : manœuvre annoncée à 300 m puis à 60 m, et l'arrivée
  const cle = arrive ? 'arrivee' : suite ? `${route.etapes.indexOf(suite.etape)}-${suite.dans < 60 ? 60 : suite.dans < 300 ? 300 : 'loin'}` : null
  useEffect(() => {
    if (!cle || dits.current.has(cle)) return
    const premiere = !dits.current.size
    dits.current.add(cle)
    if (arrive) dire(phrase({ genre: 'arrive' }, langue))
    else if (premiere || !cle.endsWith('loin')) dire(phraseDite(suite.etape, suite.dans, langue))
  }, [cle])   // eslint-disable-line react-hooks/exhaustive-deps

  const duree = route?.duree_s && av ? route.duree_s * (av.reste / Math.max(1, route.distance_m)) : null
  const heure = duree != null ? new Date(Date.now() + duree * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : null
  const avance = av ? Math.max(0, Math.min(1, 1 - av.reste / Math.max(1, route.distance_m))) : 0
  const message = gps === 'refuse' ? 'Localisation refusée. Autorisez-la dans les réglages du téléphone pour être guidé.' : gps === 'faible' ? 'Signal GPS faible. Le guidage reprendra dès que votre position sera connue.' : gps === 'attente' ? 'Recherche de votre position…' : ''

  return createPortal(
    <div className="nv" role="dialog" aria-modal="true" aria-label="Navigation">
      <style>{STYLE}</style>
      <div className="nv-haut">
        {arrive ? <Fleche etape={{ genre: 'arrive' }} /> : suite ? <Fleche etape={suite.etape} /> : <Fleche etape={{}} />}
        <div style={{ flex: 1, minWidth: 0 }} aria-live="polite">
          {arrive ? <><b style={{ fontSize: 21 }}>Vous êtes arrivé</b><div>{dest.nom}</div></>
            : suite ? <><div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.15 }}>{texteKm(suite.dans)}</div><div style={{ fontSize: 16, overflowWrap: 'anywhere' }}>{phrase(suite.etape, langue)}</div></>
              : panne && !route ? <><b style={{ fontSize: 17 }}>Itinéraire indisponible</b><div>Nouvel essai dans quelques secondes…</div></>
                : <b style={{ fontSize: 17 }}>Calcul de l'itinéraire…</b>}
        </div>
        <button type="button" aria-pressed={voix} aria-label={voix ? 'Couper la voix' : 'Activer la voix'} onClick={() => { activerVoix(!voix); setVoix(!voix); if (voix) taire() }}
          style={{ width: 46, height: 46, borderRadius: 10, border: '1px solid rgba(255,255,255,.35)', background: 'transparent', color: '#fff', cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" />{voix ? <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" /> : <path d="M16 9.5l5 5M21 9.5l-5 5" />}</svg></button>
      </div>
      <div className="nv-carte">
        <MapSafe libelle="La carte">
          <MapContainer center={moi || but.current} zoom={16} zoomControl={false} style={{ height: '100%', width: '100%' }}>
            <TileLayer url={TUILES_RUES} maxZoom={19} attribution="Esri, © OpenStreetMap" />
            {route && <><Polyline positions={route.trace} pathOptions={{ color: '#fff', weight: 11, opacity: .9 }} /><Polyline positions={route.trace} pathOptions={{ color: '#33408b', weight: 6.5}} /></>}
            <Marker title={dest.nom} position={but.current} icon={pointArrivee(dest.guest)} />
            {moi && <Marker title="Ma position" position={moi} icon={voiture(cap)} zIndexOffset={1000} />}
            <Suivre moi={moi} actif={suivi} onManuel={() => setSuivi(false)} />
          </MapContainer>
        </MapSafe>
        {(message || calcul) && <div role="status" style={{ position: 'absolute', zIndex: 600, top: 12, left: 12, right: 12, background: '#fff', borderRadius: 10, padding: '10px 14px', fontSize: 14, boxShadow: '0 3px 14px rgba(20,27,51,.2)' }}>{message || 'Recalcul de l\'itinéraire…'}</div>}
        {!suivi && <button type="button" className="nv-btn" onClick={() => setSuivi(true)} style={{ position: 'absolute', zIndex: 600, right: 12, bottom: 14, boxShadow: '0 3px 14px rgba(20,27,51,.25)' }}>Recentrer</button>}
      </div>
      <div className="nv-bas">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px 18px', flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' }}>
          {duree != null && <b style={{ fontSize: 22 }}>{texteMin(duree)}</b>}
          <span style={{ fontSize: 16 }}>{texteKm(reste)}</span>
          {heure && <span style={{ color: '#5a6480' }}><span>Arrivée</span> {heure}</span>}
          <span style={{ flex: 1, textAlign: 'right', color: '#5a6480', minWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{dest.nom}</span>
        </div>
        <div className="nv-jauge" aria-hidden="true"><i style={{ transform: `scaleX(${arrive ? 1 : avance})` }} /></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {arrive && !dest.guest && onRentrer && <button type="button" className="nv-btn" data-plein style={{ flex: '1 1 200px' }} onClick={() => onRentrer(moi)}>Rentrer à la Guest House</button>}
          {!arrive && route?.etapes.length > 0 && <button type="button" className="nv-btn" aria-expanded={liste} onClick={() => setListe(v => !v)} style={{ flex: 1 }}>Étapes</button>}
          {!arrive && <a className="nv-btn" style={{ flex: 1 }} {...yango(moi)}>Yango</a>}
          <button type="button" className="nv-btn" data-stop style={{ flex: 1 }} onClick={onFermer}>{arrive ? 'Terminer' : 'Arrêter'}</button>
        </div>
        {liste && !arrive && av && <ol className="nv-etapes">{route.etapes.filter(e => e.reste <= av.reste).map((e, i) => <li key={i}><Fleche etape={e} taille={22} /><span style={{ flex: 1 }}>{phrase(e, langue)}</span><span style={{ color: '#5a6480' }}>{texteKm(av.reste - e.reste)}</span></li>)}</ol>}
      </div>
    </div>, document.body)
}
