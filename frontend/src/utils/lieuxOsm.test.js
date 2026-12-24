import { afterEach, expect, it, vi } from 'vitest'
import { mettreAJourLieux } from './lieuxOsm'

afterEach(() => vi.unstubAllGlobals())
const demande = { maison: 1, nom: 'Riviera', serveurs: ['https://a', 'https://b'], requete: 'q' }
const api = aLire => ({ actualiser: async () => ({ data: { lieux: 0, a_lire: aLire } }), recevoir: vi.fn(async () => ({ data: { lieux: 3 } })) })

it('le téléphone prend le relais, en essayant le serveur suivant', async () => {
  const f = vi.fn().mockRejectedValueOnce(new Error('bloqué')).mockResolvedValueOnce({ ok: true, json: async () => ({ elements: [{ id: 1 }], version: 0.6 }) })
  vi.stubGlobal('fetch', f)
  const a = api([demande])
  expect(await mettreAJourLieux(a)).toEqual({ lieux: 3, muettes: [] })
  expect(f.mock.calls.map(c => c[0])).toEqual(['https://a', 'https://b'])
  expect(a.recevoir).toHaveBeenCalledWith({ maison: 1, reponse: { remark: undefined, elements: [{ id: 1 }] } })
})
it('personne ne répond : on le dit, rien n\'est envoyé', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
  const a = api([demande])
  expect(await mettreAJourLieux(a)).toEqual({ lieux: 0, muettes: ['Riviera'] })
  expect(a.recevoir).not.toHaveBeenCalled()
})
