import { beforeEach, describe, expect, it, vi } from 'vitest'
const demande = vi.hoisted(() => ({ fn: () => Promise.resolve(true) }))
vi.mock('../toast', () => ({ confirmDialog: (...a) => demande.fn(...a) }))
import { erreurDeModule, recharger } from './nouvelleVersion'

const serveur = (js, ok = true) => { global.fetch = vi.fn(() => Promise.resolve({ ok, text: () => Promise.resolve(`<script type="module" crossorigin src="/assets/${js}"></script>`) })) }
describe('page ouverte pendant une mise à jour', () => {
  beforeEach(() => { sessionStorage.clear(); document.head.innerHTML = '<script type="module" src="/assets/index-AAA.js"></script>'; document.body.innerHTML = ''; demande.fn = vi.fn(() => Promise.resolve(false)) })
  it('nouvelle version : recharge une seule fois', async () => {
    serveur('index-BBB.js'); const aller = vi.fn()
    expect(await recharger(aller)).toBe(true); expect(await recharger(aller)).toBe(false)
    expect(aller).toHaveBeenCalledTimes(1); expect(demande.fn).not.toHaveBeenCalled()
  })
  it('même version, serveur en redémarrage ou réseau coupé : ne recharge pas', async () => {
    const aller = vi.fn()
    serveur('index-AAA.js'); await recharger(aller)
    serveur('index-BBB.js', false); await recharger(aller)
    global.fetch = () => Promise.reject(new Error('réseau')); await recharger(aller)
    expect(aller).not.toHaveBeenCalled()
  })
  it('fenêtre ouverte : demande avant de perdre une saisie', async () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>'; serveur('index-BBB.js'); const aller = vi.fn()
    expect(await recharger(aller)).toBe(false); expect(aller).not.toHaveBeenCalled()
    demande.fn = () => Promise.resolve(true); expect(await recharger(aller)).toBe(true)
  })
  it('reconnaît le message de Firefox, Chrome et Safari', () => {
    for (const m of ['error loading dynamically imported module: https://x/assets/A.js', 'Failed to fetch dynamically imported module: x', 'Importing a module script failed.']) expect(erreurDeModule(new Error(m))).toBe(true)
    expect(erreurDeModule(new Error('Invalid LatLng object'))).toBe(false)
  })
})
