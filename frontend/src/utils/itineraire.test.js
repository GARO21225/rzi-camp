import { afterEach, describe, expect, it, vi } from 'vitest'
const serveur = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({ guesthouseAPI: { sorties: { itineraire: serveur } } }))
import { trouverItineraire } from './itineraire'

const osrm = { routes: [{ distance: 2500.6, duration: 420, geometry: { coordinates: [[-3.98, 5.35], [-3.975, 5.352], [-3.97, 5.36]] }, legs: [{ steps: [
  { distance: 100, name: 'Rue des Jardins', maneuver: { type: 'depart', location: [-3.98, 5.35] } }, { distance: 5, name: 'X', maneuver: { type: 'new name', location: [-3.98, 5.35] } },
  { distance: 0, name: '', maneuver: { type: 'arrive', location: [-3.97, 5.36] } }] }] }] }
const A = [5.35, -3.98], B = [5.36, -3.97]

describe('itinéraire : toujours par la route, jamais une ligne droite', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('réponse du serveur utilisée telle quelle', async () => {
    serveur.mockResolvedValueOnce({ data: { source: 'route', trace: [A, B] } })
    expect((await trouverItineraire(A, B)).trace).toEqual([A, B])
  })
  it('serveur en échec, ou ancienne réponse « ligne droite » : le téléphone demande la route', async () => {
    const f = vi.fn().mockRejectedValueOnce(new Error('réseau')).mockResolvedValue({ json: async () => osrm }); vi.stubGlobal('fetch', f)
    serveur.mockRejectedValueOnce(new Error('502'))
    const r = await trouverItineraire(A, B)
    expect([r.distance_m, r.trace.length, r.trace[0], r.etapes.map(e => e.genre), f.mock.calls.length]).toEqual([2501, 3, A, ['depart', 'arrive'], 2])
    serveur.mockResolvedValueOnce({ data: { source: 'droite', trace: [A, B] } })
    expect((await trouverItineraire(A, B)).trace.length).toBe(3)
  })
  it('aucun service ne répond : erreur, pas de tracé inventé', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('réseau'))); serveur.mockRejectedValueOnce(new Error('x'))
    await expect(trouverItineraire(A, B)).rejects.toThrow()
  })
})
