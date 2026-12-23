// Itinéraire qui SUIT LES ROUTES (Edgar, 23/12/2026 : « pas de lignes droites, comme sur Uber »). Demandé à notre serveur
// (cache, position non transmise ailleurs avec l'adresse du téléphone) ; s'il n'y arrive pas, le téléphone interroge
// directement les mêmes services publics. Aucun ne répond : on le dit, on ne trace JAMAIS une ligne droite.
import { guesthouseAPI } from '../api'

export const OSRM = ['https://router.project-osrm.org', 'https://routing.openstreetmap.de/routed-car']

/** Réponse OSRM → même format que notre serveur (guesthouse/sorties.itineraire). */
export function lireOsrm(rep) {
  const r = rep?.routes?.[0]
  if (!r?.geometry?.coordinates?.length) throw new Error('Aucune route')
  return {
    source: 'route', distance_m: Math.round(r.distance), duree_s: Math.round(r.duration), trace: r.geometry.coordinates.map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)]),
    etapes: r.legs.flatMap(l => l.steps).filter(e => e.maneuver.type !== 'new name').map(e => ({ genre: e.maneuver.type, sens: e.maneuver.modifier || '', sortie: e.maneuver.exit ?? null,
      rue: (e.name || '').trim(), distance_m: Math.round(e.distance), point: [...e.maneuver.location].reverse() })),
  }
}

export async function trouverItineraire(de, vers) {
  try {
    const r = (await guesthouseAPI.sorties.itineraire(de, vers)).data
    if (r.source === 'route' && r.trace?.length > 1) return r
  } catch (e) { if (e?.response?.status === 400) throw e }
  let echec
  for (const s of OSRM) {
    const stop = new AbortController(), fin = setTimeout(() => stop.abort(), 10000)
    try {
      const r = await fetch(`${s}/route/v1/driving/${de[1].toFixed(6)},${de[0].toFixed(6)};${vers[1].toFixed(6)},${vers[0].toFixed(6)}?overview=full&geometries=geojson&steps=true`, { signal: stop.signal })
      return lireOsrm(await r.json())
    } catch (e) { echec = e } finally { clearTimeout(fin) }
  }
  throw echec
}
