// SIG Guest House : bâtiment géolocalisé (point d'origine du repère du modèle + emprise au sol),
// sélection sur la carte → fiche / BIM 3D. Le modèle garde SON repère (mètres locaux) : la carte
// ne stocke que la transformation (origine lat/lon/altitude + rotation), donc pas de décalage
// introduit par une reprojection. Leaflet (déjà utilisé par la Carte SIG) — pas de nouvelle dépendance.
import React, { useEffect, useState } from 'react'
import { MapContainer, TileLayer, GeoJSON, Marker, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import MapSafe from '../MapSafe'

const TUILES = {
  plan: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
}
const CENTRE_CAMP = [8.111, -6.822]   // repère d'affichage seulement (rien n'est enregistré sans action)
const inp = { padding: '7px 9px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, width: '100%', boxSizing: 'border-box' }
const icone = L.divIcon({ className: '', html: '<div style="font-size:26px;line-height:26px;transform:translate(-13px,-24px)">🏨</div>', iconSize: [0, 0] })

function Clic({ actif, onPoint }) {
  useMapEvents({ click: e => { if (actif) onPoint(e.latlng) } })
  return null
}

/** La carte suit la hauteur de la maquette à côté d'elle : Leaflet ne surveille que la fenêtre, pas son cadre. */
function SuivreCadre() {
  const carte = useMap()
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(() => carte.invalidateSize({ pan: false })); o.observe(carte.getContainer())
    return () => o.disconnect()
  }, [carte])
  return null
}

// onEnregistrer présent (Paramétrage → Modélisation) : on règle la position ; absent (jumeau numérique) : la carte seule (Edgar, 24/12/2026)
export default function CarteGuestHouse({ batiment, onEnregistrer, onPlacer, remplir }) {
  const peutModifier = !!onEnregistrer
  const [fond, setFond] = useState('satellite')
  const [placer, setPlacer] = useState(false)
  const [f, setF] = useState(() => ({
    latitude: batiment.latitude ?? '', longitude: batiment.longitude ?? '', altitude_m: batiment.altitude_m ?? '',
    rotation_deg: batiment.rotation_deg ?? 0, largeur_m: batiment.largeur_m ?? '', profondeur_m: batiment.profondeur_m ?? '',
    crs_modele: batiment.crs_modele || 'local-m',
  }))
  const pos = Number.isFinite(Number(batiment.latitude)) && batiment.latitude !== null ? [batiment.latitude, batiment.longitude] : null
  const centre = pos || CENTRE_CAMP

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', ...(remplir ? { flex: 1, minHeight: 0 } : {}) }}>
      <div style={{ flex: remplir ? '1 1 0' : '2 1 420px', minWidth: 0, ...(remplir ? { minHeight: 380 } : { height: 460 }), borderRadius: 14, overflow: 'hidden', border: '1px solid #e2e8f0', position: 'relative' }}>
        <MapSafe libelle="La carte Guest House">
          <MapContainer center={centre} zoom={pos ? 18 : 15} style={{ height: '100%', width: '100%' }}>
            <TileLayer url={TUILES[fond]} attribution="" maxZoom={20} />
            <SuivreCadre />
            <Clic actif={placer} onPoint={ll => { setF(s => ({ ...s, latitude: +ll.lat.toFixed(7), longitude: +ll.lng.toFixed(7) })); setPlacer(false) }} />
            {batiment.emprise_geojson && (
              <GeoJSON key={JSON.stringify(batiment.emprise_geojson)} data={batiment.emprise_geojson}
                style={() => ({ color: '#1e3a8a', weight: 2, fillColor: '#60a5fa', fillOpacity: 0.35 })}
              />
            )}
            {pos && (
              <Marker position={pos} icon={icone}>
                <Tooltip direction="top" offset={[0, -20]}>{batiment.nom}</Tooltip>
              </Marker>
            )}
          </MapContainer>
        </MapSafe>
        <div style={{ position: 'absolute', top: 8, right: 8, zIndex: 500, display: 'flex', gap: 4 }}>
          {['plan', 'satellite'].map(k => (
            <button key={k} type="button" onClick={() => setFond(k)} style={{ padding: '5px 9px', borderRadius: 7, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer',
              background: fond === k ? '#1e3a8a' : 'rgba(255,255,255,.92)', color: fond === k ? '#fff' : '#0f172a' }}>{k === 'plan' ? 'Plan' : 'Satellite'}</button>
          ))}
        </div>
        {!pos && (
          <div style={{ position: 'absolute', left: 8, bottom: 8, right: 8, zIndex: 500, background: 'rgba(255,255,255,.95)', borderRadius: 8, padding: '6px 10px', fontSize: 12, color: '#92400e' }}>
            {batiment.nom} n'est pas encore placée sur la carte.{onPlacer && <> <button type="button" onClick={onPlacer} style={{ border: 0, background: 'none', padding: '4px 6px', color: '#33408b', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}>La placer dans Paramétrage</button></>}
          </div>
        )}
      </div>
      {peutModifier && <div style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <b style={{ fontSize: 14 }}>Position et orientation</b>
        <div style={{ fontSize: 12, color: '#64748b' }}>Coin du bâtiment, orientation et dimensions au sol. La même position sert au SOS, à « Sorties en ville » et aux transferts.</div>
        {peutModifier && (
          <button type="button" onClick={() => setPlacer(p => !p)} style={{ ...inp, cursor: 'pointer', fontWeight: 600, background: placer ? '#fef3c7' : '#eff6ff', borderColor: placer ? '#f59e0b' : '#93c5fd' }}>
            {placer ? '👆 Touchez la carte à l\'emplacement…' : '📌 Placer l\'origine sur la carte'}
          </button>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {[['latitude', 'Latitude'], ['longitude', 'Longitude'], ['altitude_m', 'Altitude RDC (m)'], ['rotation_deg', 'Rotation (°)'],
            ['largeur_m', 'Largeur (m)'], ['profondeur_m', 'Profondeur (m)']].map(([k, l]) => (
            <label key={k} style={{ fontSize: 12, color: '#475569' }}>{l}
              <input type="number" step="any" disabled={!peutModifier} value={f[k]} onChange={e => setF(s => ({ ...s, [k]: e.target.value }))} style={inp} />
            </label>
          ))}
        </div>
        <label style={{ fontSize: 12, color: '#475569' }}>Système de coordonnées du modèle source
          <input disabled={!peutModifier} value={f.crs_modele} onChange={e => setF(s => ({ ...s, crs_modele: e.target.value }))} style={inp} placeholder="local-m, EPSG:32630…" />
        </label>
        {peutModifier && (
          <button type="button" onClick={() => onEnregistrer(f)} style={{ padding: '9px 14px', borderRadius: 9, border: 'none', background: '#1e3a8a', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
            💾 Enregistrer la position
          </button>
        )}
      </div>}
    </div>
  )
}
