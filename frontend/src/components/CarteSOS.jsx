// Carte SOS dans l'appli : plan SIG du camp (résidences + périmètre) et position EN DIRECT
// des personnes en SOS (rafraîchie par la page Sos toutes les 5 s), avec « au camp / hors camp ».
// Chargée à part (lazy) : Leaflet n'alourdit pas l'écran SOS des résidents.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, TileLayer, GeoJSON, Polygon, Polyline, Circle, Marker, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { batiments } from '../api'
import MapSafe, { coordValide, trajetValide } from './MapSafe'
import { etiquetteCamp, depuis } from '../utils/sosCarte'
import { pointArrivee } from './NavigationSortie'

const TUILES = {
  plan: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
}
const CENTRE_CAMP = [8.111, -6.822]

if (typeof document !== 'undefined' && !document.getElementById('rzc-sos-pulse')) {
  const st = document.createElement('style')
  st.id = 'rzc-sos-pulse'
  st.textContent = '@keyframes rzcSosPulse{0%{transform:scale(.6);opacity:.9}100%{transform:scale(2.2);opacity:0}}'
  document.head.appendChild(st)
}

const icone = (couleur, actif) => L.divIcon({
  className: '', iconSize: [34, 34], iconAnchor: [17, 17],
  html: `<div style="position:relative;width:34px;height:34px">
    ${actif ? `<span style="position:absolute;inset:0;border-radius:50%;background:${couleur};animation:rzcSosPulse 1.4s ease-out infinite"></span>` : ''}
    <span style="position:absolute;inset:5px;border-radius:50%;background:${couleur};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);display:grid;place-items:center;color:#fff;font:900 10px sans-serif">SOS</span>
  </div>`,
})

const iconeSecours = L.divIcon({
  className: '', iconSize: [30, 30], iconAnchor: [15, 15],
  html: '<span style="display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);font-size:14px">🚑</span>',
})

function Cadrage({ zone, alertes, focus, autres = [], type = 'camp' }) {
  const map = useMap()
  const [fait, setFait] = useState(false)
  const dernierFocus = useRef(null)
  useEffect(() => {
    // Centrer UNE fois par choix (clic) : sinon chaque rafraîchissement (5 s) ramenait la carte
    // et empêchait de la déplacer.
    if (focus && dernierFocus.current !== focus.id && coordValide([focus.latitude, focus.longitude])) {
      dernierFocus.current = focus.id
      map.flyTo([focus.latitude, focus.longitude], Math.max(map.getZoom(), 17), { duration: 0.6 })
      return
    }
    if (!focus) dernierFocus.current = null
    if (fait) return
    // Une alerte loin d'ici (camp vu depuis l'espace Guest House, ou l'inverse) ne dézoome pas toute la carte s'il y en a une ici
    const situees = alertes.filter(a => a.latitude != null), ici = situees.filter(a => (a.site || a.proche)?.type === type)
    const vues = ici.length ? ici : situees
    // Espace Guest House : l'alerte et SA Guest House, pas toutes celles de la ville
    const pts = [...(vues.length && (!ici.length || type === 'guesthouse') ? [] : zone || []), ...vues.map(a => [a.latitude, a.longitude]), ...autres].filter(coordValide)
    if (pts.length) { try { map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 17 }); setFait(true) } catch { /* ignoré */ } }
  }, [zone, alertes, focus]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

// secours : secouristes guidés vers la personne ([{ latitude, longitude, nom }]) — vue de la personne en SOS
export default function CarteSOS({ zone, alertes, focusId, onChoisir, hauteur = 360, secours = [], sites = [], vue = 'camp' }) {
  const guest = vue === 'guesthouse'
  const [geo, setGeo] = useState(null)
  const [fond, setFond] = useState('satellite')
  useEffect(() => { if (!guest) batiments.geojson().then(r => setGeo(r.data)).catch(() => {}) }, [guest])
  const placees = sites.filter(x => coordValide([x.latitude, x.longitude]))
  const poly = useMemo(() => trajetValide(zone?.polygone || []), [zone])
  const visibles = alertes.filter(a => a.statut !== 'clos' && coordValide([a.latitude, a.longitude]))
  const focus = visibles.find(a => a.id === focusId)

  return (
    <div style={{ position: 'relative', height: hauteur, borderRadius: 12, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
      <MapSafe libelle="La carte SOS">
        <MapContainer center={CENTRE_CAMP} zoom={16} style={{ height: '100%', width: '100%' }} zoomControl={false}>
          <TileLayer url={TUILES[fond]} attribution="" />
          {geo?.features?.length > 0 && (
            <GeoJSON data={geo} style={() => ({ color: '#1e3a8a', weight: 1, fillColor: '#93c5fd', fillOpacity: 0.35 })}
              pointToLayer={(f, ll) => L.circleMarker(ll, { radius: 4, color: '#1e3a8a', weight: 1, fillColor: '#93c5fd', fillOpacity: 0.8 })} />
          )}
          {poly.length >= 3 && (
            <Polygon positions={poly} pathOptions={{ color: '#16a34a', weight: 2, dashArray: '6 6', fillOpacity: 0.04 }}>
              <Tooltip sticky>{zone.source === 'cloture' ? 'Clôture du camp (SIG)' : 'Périmètre du camp (SIG)'}</Tooltip>
            </Polygon>
          )}
          {placees.map(x => (
            <React.Fragment key={`gh${x.id}`}>
              {x.emprise.length > 2 ? <Polygon positions={x.emprise} pathOptions={{ color: '#f2b01e', weight: 2, fillColor: '#33408b', fillOpacity: 0.35 }} /> : <Circle center={[x.latitude, x.longitude]} radius={x.rayon_m} pathOptions={{ color: '#f2b01e', weight: 2, dashArray: '6 6', fillOpacity: 0.05 }} />}
              <Marker position={[x.latitude, x.longitude]} icon={pointArrivee(true)} title={x.nom}><Tooltip direction="top" offset={[0, -42]} permanent={guest && !visibles.length}>{x.nom}</Tooltip></Marker>
            </React.Fragment>
          ))}
          {visibles.map(a => {
            const pos = [a.latitude, a.longitude]
            const coul = a.statut === 'ouvert' ? '#dc2626' : '#d97706'
            const et = etiquetteCamp(a)
            return (
              <React.Fragment key={a.id}>
                {trajetValide(a.trajet).length > 1 && (
                  <Polyline positions={trajetValide(a.trajet)} pathOptions={{ color: coul, weight: 3, opacity: 0.7, dashArray: '2 6' }} />
                )}
                {a.precision_m > 0 && <Circle center={pos} radius={a.precision_m} pathOptions={{ color: coul, weight: 1, fillOpacity: 0.12 }} />}
                <Marker position={pos} zIndexOffset={1000} icon={icone(coul, a.statut === 'ouvert')} eventHandlers={{ click: () => onChoisir?.(a.id) }}>
                  <Tooltip direction="top" offset={[0, -16]} permanent={visibles.length <= 3}>
                    <b>{a.nom}</b>{et ? ` · ${et.txt}` : ''}{a.date_position ? ` · ${depuis(a.date_position)}` : ''}
                  </Tooltip>
                </Marker>
              </React.Fragment>
            )
          })}
          {secours.filter(x => coordValide([x.latitude, x.longitude])).map((x, i) => (
            <Marker key={`sec${i}`} position={[x.latitude, x.longitude]} icon={iconeSecours}>
              <Tooltip direction="top" offset={[0, -14]} permanent>🚑 {x.nom || 'Secours'}</Tooltip>
            </Marker>
          ))}
          <Cadrage type={guest ? 'guesthouse' : 'camp'} zone={guest ? placees.flatMap(x => [[x.latitude, x.longitude], ...x.emprise]) : poly} alertes={visibles} focus={focus}
            autres={secours.filter(x => coordValide([x.latitude, x.longitude])).map(x => [x.latitude, x.longitude])} />
        </MapContainer>
      </MapSafe>
      <div style={{ position: 'absolute', bottom: 26, right: 8, zIndex: 500, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {[['satellite', '🛰️'], ['plan', '🗺️']].map(([k, ic]) => (
          <button key={k} onClick={() => setFond(k)} aria-label={k === 'plan' ? 'Fond plan' : 'Fond satellite'}
            style={{ width: 36, height: 36, borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 16,
              background: fond === k ? '#0f2a5c' : 'rgba(255,255,255,.92)', color: fond === k ? '#fff' : '#0F1A2E', boxShadow: '0 1px 4px rgba(0,0,0,.3)' }}>{ic}</button>
        ))}
      </div>
      {visibles.length === 0 && (
        <div style={{ position: 'absolute', left: 8, bottom: 8, zIndex: 500, background: 'rgba(255,255,255,.92)', borderRadius: 8, padding: '5px 10px', fontSize: 12, color: '#475569', fontWeight: 600 }}>
          Aucune personne en SOS localisée
        </div>
      )}
      {guest && !placees.length && (
        <div style={{ position: 'absolute', left: 8, top: 8, zIndex: 500, background: 'rgba(255,255,255,.95)', borderRadius: 8, padding: '6px 10px', fontSize: 12.5, color: '#7a4a00', fontWeight: 600, maxWidth: '80%' }}>
          La Guest House n'est pas encore placée sur la carte : Paramétrage, Guest House · Administration.
        </div>
      )}
      {!guest && zone !== null && !zone?.source && (
        <div style={{ position: 'absolute', left: 8, top: 8, zIndex: 500, background: 'rgba(255,255,255,.92)', borderRadius: 8, padding: '5px 10px', fontSize: 11.5, color: '#92400e', fontWeight: 600, maxWidth: '70%' }}>
          Périmètre du camp inconnu : placez les résidences sur la Carte SIG
        </div>
      )}
    </div>
  )
}
