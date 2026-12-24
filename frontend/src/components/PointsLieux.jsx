// Les lieux de « Sorties » sur la carte : une pastille par lieu, avec la couleur et le pictogramme de sa catégorie (Edgar,
// 24/12/2026). Dessinées sur le canevas de Leaflet, pas en éléments de page, et seulement dans le cadre visible : fluide sur un téléphone.
// Quand deux pastilles se recouvriraient, la moins utile devient un simple point de couleur ; zoomer la rend entière.
import { useEffect, useRef, useState } from 'react'
import { useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import { COULEURS_LIEU, TRACES } from './RechercheSortie'
import { dansLeCadre, placerPastilles } from '../utils/sorties'

const traces = {}
const Pastille = L.CircleMarker.extend({
  _updatePath() {
    const r = this._renderer, c = r._ctx, { picto, or } = this.options
    if (or && r._drawing && !this._empty()) { c.beginPath(); c.arc(this._point.x, this._point.y, this._radius + 3.5, 0, 7); c.fillStyle = '#f2b01e'; c.fill() }
    r._updateCircle(this)
    if (!picto || !r._drawing || this._empty() || typeof Path2D === 'undefined') return
    const e = (this._radius * 1.24) / 24
    c.save(); c.translate(this._point.x - 12 * e, this._point.y - 12 * e); c.scale(e, e)
    c.strokeStyle = '#fff'; c.lineWidth = 2.1; c.lineCap = c.lineJoin = 'round'
    c.stroke(traces[picto] ||= new Path2D(TRACES[picto] || TRACES.quartier)); c.restore()
  },
})

const lireCadre = map => { const b = map.getBounds().pad(.35); return { zoom: map.getZoom(), s: b.getSouth(), n: b.getNorth(), o: b.getWest(), e: b.getEast() } }

export default function PointsLieux({ lieux: tous, vu, onVoir }) {
  const map = useMap(), [cadre, setCadre] = useState(() => lireCadre(map)), voir = useRef(onVoir)
  voir.current = onVoir
  // Un petit déplacement reste dans la marge déjà dessinée : rien à refaire
  const suivre = () => setCadre(c => { const b = map.getBounds(); return c.zoom === map.getZoom() && b.getSouth() >= c.s && b.getNorth() <= c.n && b.getWest() >= c.o && b.getEast() <= c.e ? c : lireCadre(map) })
  useMapEvents({ moveend: suivre, resize: suivre })
  useEffect(() => {
    const { zoom } = cadre, lieux = dansLeCadre(tous, cadre, 800, vu)
    const r = zoom >= 15 ? 15 : zoom >= 13 ? 13 : 11
    const pts = lieux.map(l => { const p = map.project([l.latitude, l.longitude], zoom); return { id: l.id, x: p.x, y: p.y, avant: l.id === vu ? 2 : l.recommande ? 1 : 0 } })
    const grandes = placerPastilles(pts, r * 1.7), groupe = L.layerGroup()
    // Les points d'abord, puis les pastilles, puis les recommandés, puis le lieu consulté : le plus utile au-dessus
    const rang = l => (l.id === vu ? 3 : !grandes.has(l.id) ? 0 : l.recommande ? 2 : 1)
    ;[...lieux].sort((a, b) => rang(a) - rang(b)).forEach(l => {
      const grande = grandes.has(l.id)
      new Pastille([l.latitude, l.longitude], { radius: l.id === vu ? r + 4 : grande ? r : 5, color: '#fff', weight: grande ? 2 : 1.5, fillColor: COULEURS_LIEU[l.categorie] || '#33408b', fillOpacity: 1,
        picto: grande && l.categorie, or: grande && (l.recommande || l.id === vu), bubblingMouseEvents: false }).bindTooltip(document.createTextNode(l.nom)).on('click', () => voir.current(l)).addTo(groupe)
    })
    groupe.addTo(map)
    return () => { groupe.remove() }
  }, [map, tous, vu, cadre])
  return null
}
