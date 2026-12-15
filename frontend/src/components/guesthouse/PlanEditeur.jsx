// MODÉLISATION géométrique (séparée de l'administration métier) : plan 2D d'un niveau (appartements)
// ou d'un appartement (pièces). Glisser pour déplacer, poignée du coin pour redimensionner (aimant 25 cm),
// saisie numérique exacte, lien avec l'objet du modèle 3D importé (ref_modele_3d).
// Enregistre par PATCH …/geometrie/ uniquement — ne touche à aucune donnée métier.
import React, { useMemo, useRef, useState } from 'react'
import { aimanter, chevauche, rectangleValide } from '../../utils/guestHouse3d'
import { toast } from '../../toast'

const inp = { padding: '7px 9px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, width: '100%', boxSizing: 'border-box' }

export default function PlanEditeur({ titre, elements, cadre, onEnregistrer }) {
  const [geo, setGeo] = useState(() => Object.fromEntries(elements.map(e => [e.id, e.geometrie || null])))
  const [refs, setRefs] = useState(() => Object.fromEntries(elements.map(e => [e.id, e.ref_modele_3d || ''])))
  const [sel, setSel] = useState(elements[0]?.id ?? null)
  const [enCours, setEnCours] = useState(false)
  const svg = useRef(null)
  const glisse = useRef(null)

  const L = Math.max(cadre?.largeur || 0, 12, ...Object.values(geo).filter(Boolean).map(g => g.x + g.largeur + 1))
  const P = Math.max(cadre?.profondeur || 0, 8, ...Object.values(geo).filter(Boolean).map(g => g.y + g.profondeur + 1))
  const modifies = elements.filter(e => JSON.stringify(e.geometrie || null) !== JSON.stringify(geo[e.id]) || (e.ref_modele_3d || '') !== refs[e.id])
  const conflits = useMemo(() => {
    const ids = new Set(); const liste = elements.filter(e => geo[e.id])
    liste.forEach((a, i) => liste.slice(i + 1).forEach(b => { if (chevauche(geo[a.id], geo[b.id])) { ids.add(a.id); ids.add(b.id) } }))
    return ids
  }, [geo, elements])

  const point = e => {
    const r = svg.current.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width * L, y: (e.clientY - r.top) / r.height * P }
  }
  const debut = (e, id, poignee) => {
    e.stopPropagation(); e.currentTarget.setPointerCapture?.(e.pointerId)
    setSel(id)
    glisse.current = { id, poignee, depart: point(e), g: { ...geo[id] } }
  }
  const bouge = e => {
    const d = glisse.current; if (!d) return
    const p = point(e), dx = p.x - d.depart.x, dy = p.y - d.depart.y
    const g = d.poignee
      ? { ...d.g, largeur: Math.max(0.5, aimanter(d.g.largeur + dx)), profondeur: Math.max(0.5, aimanter(d.g.profondeur + dy)) }
      : { ...d.g, x: Math.max(0, aimanter(d.g.x + dx)), y: Math.max(0, aimanter(d.g.y + dy)) }
    setGeo(s => ({ ...s, [d.id]: g }))
  }
  const fin = () => { glisse.current = null }

  const placer = id => {
    const occupes = Object.values(geo).filter(Boolean)
    const x = occupes.length ? Math.max(...occupes.map(g => g.x + g.largeur)) + 0.5 : 0
    setGeo(s => ({ ...s, [id]: { x: aimanter(x), y: 0, largeur: 6, profondeur: 5 } })); setSel(id)
  }
  const champ = (k, v) => setGeo(s => ({ ...s, [sel]: { ...(s[sel] || { x: 0, y: 0, largeur: 6, profondeur: 5 }), [k]: v === '' ? '' : Number(v) } }))

  const enregistrer = async () => {
    const invalides = modifies.filter(e => geo[e.id] && !rectangleValide(geo[e.id]))
    if (invalides.length) { toast.error(`Dimensions invalides : ${invalides.map(e => e.code).join(', ')}`); return }
    setEnCours(true)
    try { for (const e of modifies) await onEnregistrer(e.id, { geometrie: geo[e.id], ref_modele_3d: refs[e.id] }) }
    finally { setEnCours(false) }
  }

  const courant = elements.find(e => e.id === sel)
  const g = sel != null ? geo[sel] : null
  const echelle = 100 / L

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <b style={{ fontSize: 14, color: '#0f172a' }}>{titre}</b>
        <span style={{ fontSize: 12, color: '#64748b' }}>{L.toFixed(1)} × {P.toFixed(1)} m · aimant 25 cm</span>
        {conflits.size > 0 && <span style={{ fontSize: 12, color: '#b45309', background: '#fef3c7', padding: '2px 8px', borderRadius: 99 }}>⚠️ {conflits.size} espaces se chevauchent</span>}
        <button type="button" disabled={!modifies.length || enCours} onClick={enregistrer}
          style={{ marginLeft: 'auto', padding: '8px 14px', borderRadius: 9, border: 'none', fontWeight: 700, cursor: modifies.length ? 'pointer' : 'default',
            background: modifies.length ? '#1e3a8a' : '#cbd5e1', color: '#fff', transition: 'background-color .15s ease-out' }}>
          {enCours ? 'Enregistrement…' : `💾 Enregistrer la géométrie${modifies.length ? ` (${modifies.length})` : ''}`}
        </button>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <svg ref={svg} viewBox={`0 0 ${L} ${P}`} onPointerMove={bouge} onPointerUp={fin} onPointerLeave={fin}
            style={{ width: '100%', aspectRatio: `${L} / ${P}`, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, touchAction: 'none', display: 'block' }}>
            <defs>
              <pattern id="gh-grille" width="1" height="1" patternUnits="userSpaceOnUse">
                <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#e2e8f0" strokeWidth={0.03} />
              </pattern>
            </defs>
            <rect x={0} y={0} width={L} height={P} fill="url(#gh-grille)" />
            {cadre?.largeur > 0 && <rect x={0} y={0} width={cadre.largeur} height={cadre.profondeur} fill="none" stroke="#94a3b8" strokeWidth={0.08} strokeDasharray="0.3 0.2" />}
            {elements.map(e => {
              const r = geo[e.id]; if (!r || !rectangleValide(r)) return null
              const actif = e.id === sel
              return (
                <g key={e.id}>
                  <rect x={r.x} y={r.y} width={r.largeur} height={r.profondeur} rx={0.15}
                    fill={e.couleur || '#93c5fd'} fillOpacity={actif ? 0.75 : 0.5}
                    stroke={conflits.has(e.id) ? '#dc2626' : actif ? '#1e3a8a' : '#475569'} strokeWidth={actif ? 0.12 : 0.06}
                    style={{ cursor: 'move' }} onPointerDown={ev => debut(ev, e.id, false)} />
                  <text x={r.x + r.largeur / 2} y={r.y + r.profondeur / 2} textAnchor="middle" dominantBaseline="middle"
                    style={{ fontSize: Math.min(0.9, r.largeur / 5), fontWeight: 700, fill: '#0f172a', pointerEvents: 'none' }}>{e.code}</text>
                  {actif && <rect x={r.x + r.largeur - 0.45} y={r.y + r.profondeur - 0.45} width={0.6} height={0.6} rx={0.1}
                    fill="#1e3a8a" style={{ cursor: 'nwse-resize' }} onPointerDown={ev => debut(ev, e.id, true)} aria-label="Redimensionner" />}
                </g>
              )
            })}
          </svg>
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>Échelle : 1 m ≈ {echelle.toFixed(1)} % de la largeur. Les cotes saisies à droite sont exactes.</div>
        </div>
        <div style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <select value={sel ?? ''} onChange={e => setSel(Number(e.target.value))} style={inp} aria-label="Espace à modéliser">
            {elements.map(e => <option key={e.id} value={e.id}>{e.code}{e.label ? ` — ${e.label}` : ''}{geo[e.id] ? '' : ' (non placé)'}</option>)}
          </select>
          {courant && !g && (
            <button type="button" onClick={() => placer(courant.id)} style={{ ...inp, background: '#eff6ff', borderColor: '#93c5fd', cursor: 'pointer', fontWeight: 600 }}>📍 Placer {courant.code} sur le plan</button>
          )}
          {courant && g && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {[['x', 'X (m)'], ['y', 'Y (m)'], ['largeur', 'Largeur (m)'], ['profondeur', 'Profondeur (m)']].map(([k, l]) => (
                <label key={k} style={{ fontSize: 12, color: '#475569' }}>{l}
                  <input type="number" step="0.05" value={g[k]} onChange={e => champ(k, e.target.value)} style={inp} />
                </label>
              ))}
            </div>
          )}
          {courant && (
            <label style={{ fontSize: 12, color: '#475569' }}>Objet du modèle 3D (nom glTF ou GlobalId IFC)
              <input value={refs[courant.id] || ''} onChange={e => setRefs(s => ({ ...s, [courant.id]: e.target.value }))} style={inp} placeholder="ex. A201 ou 2O2Fr$t4X7Zf8NOew3FLOH" />
            </label>
          )}
          {courant && g && (
            <button type="button" onClick={() => setGeo(s => ({ ...s, [courant.id]: null }))}
              style={{ ...inp, background: '#fff', cursor: 'pointer', color: '#b91c1c' }}>Retirer du plan (géométrie vide)</button>
          )}
        </div>
      </div>
    </div>
  )
}
