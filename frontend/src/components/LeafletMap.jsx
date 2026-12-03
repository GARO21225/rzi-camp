import { MapContainer, TileLayer, GeoJSON } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { esc } from '../utils/html'
import iconeMarqueur2x from 'leaflet/dist/images/marker-icon-2x.png'
import iconeMarqueur from 'leaflet/dist/images/marker-icon.png'
import ombreMarqueur from 'leaflet/dist/images/marker-shadow.png'

// Fix Leaflet default icons
delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: iconeMarqueur2x,
  iconUrl: iconeMarqueur,
  shadowUrl: ombreMarqueur,
})

export default function LeafletMap({ geojson, center = [8.111, -6.822], zoom = 16 }) {
  const STATUS_COLOR = {
    'Libre': '#16a34a',
    'Occupé': '#2563eb',
    'Réservé': '#ca8a04',
    'Maintenance': '#dc2626',
  }

  return (
    <MapContainer
      center={center} zoom={zoom}
      style={{ width: '100%', height: '100%' }}
      zoomControl={false}
      attributionControl={false}
    >
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {geojson && (
        <GeoJSON
          data={geojson}
          pointToLayer={(feature, latlng) => {
            const statut = feature.properties?.statut || 'Libre'
            const color  = STATUS_COLOR[statut] || 'var(--rzc-navy)'
            return L.circleMarker(latlng, {
              radius: 9,
              fillColor: color,
              color: '#fff',
              weight: 2,
              fillOpacity: 0.9,
            })
          }}
          onEachFeature={(feature, layer) => {
            const p = feature.properties
            layer.bindPopup(
              `<div style="font-family:system-ui;font-size:13px;min-width:140px">
                <b style="color:#0f172a">${esc(p.residence || p.bloc || 'Résidence')}</b><br>
                <span style="color:#64748b">Statut:</span> <b>${esc(p.statut || '—')}</b><br>
                <span style="color:#64748b">Occupant:</span> ${esc(p.occupant || 'Libre')}
              </div>`
            )
          }}
        />
      )}
    </MapContainer>
  )
}
