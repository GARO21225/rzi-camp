// Libellés de la carte SOS (sans Leaflet : utilisables par l'écran SOS sans charger la carte)
export function etiquetteCamp(a) {
  if (a.au_camp === true) return { txt: '🏕️ Au camp', fond: '#dcfce7', coul: '#166534' }
  if (a.au_camp === false) {
    const d = a.distance_camp_m || 0
    return { txt: `⚠️ Hors camp · ${d >= 1000 ? `${(d / 1000).toFixed(1).replace('.', ',')} km` : `${d} m`}`, fond: '#ffedd5', coul: '#9a3412' }
  }
  return a.latitude == null ? { txt: '📍 Position inconnue', fond: '#f1f5f9', coul: '#475569' } : null
}

export function depuis(iso, maintenant = Date.now()) {
  if (!iso) return ''
  const s = Math.max(0, Math.round((maintenant - new Date(iso).getTime()) / 1000))
  return s < 60 ? `il y a ${s} s` : s < 3600 ? `il y a ${Math.round(s / 60)} min` : `il y a ${Math.round(s / 3600)} h`
}
