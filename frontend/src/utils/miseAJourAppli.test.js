import { describe, it, expect, vi, beforeEach } from 'vitest'

const updater = { list: vi.fn(), download: vi.fn(), next: vi.fn(), current: vi.fn(), delete: vi.fn(), notifyAppReady: vi.fn() }
vi.mock('@capgo/capacitor-updater', () => ({ CapacitorUpdater: updater }))
vi.mock('@capacitor/app', () => ({ App: { getInfo: vi.fn(async () => ({ build: '7' })), addListener: vi.fn() } }))

// Version de l'interface embarquée (injectée par vite.config.js en vrai build)
globalThis.__BUNDLE_VERSION__ = '20261201000000'
const charger = async () => { vi.resetModules(); return import('./miseAJourAppli') }
const serveur = (m) => { global.fetch = vi.fn(async () => ({ ok: true, json: async () => m })) }

beforeEach(() => {
  Object.values(updater).forEach(f => f.mockReset())
  updater.list.mockResolvedValue({ bundles: [] })
  updater.download.mockResolvedValue({ id: 'b1', version: '29990101000000' })
  updater.next.mockResolvedValue({})
  updater.current.mockResolvedValue({ bundle: { id: 'builtin' } })
  window.Capacitor = { isNativePlatform: () => true }
})

describe('mise à jour automatique de l\'interface', () => {
  it('télécharge une version plus récente et la prépare pour le prochain démarrage', async () => {
    serveur({ version: '29990101000000', url: '/mobile/bundle-29990101000000.zip', sha256: 'abc', natif_min: 1 })
    const m = await charger()
    await m.verifierMiseAJour('https://serveur')
    expect(updater.download).toHaveBeenCalledWith({ url: 'https://serveur/mobile/bundle-29990101000000.zip', version: '29990101000000', checksum: 'abc' })
    expect(updater.next).toHaveBeenCalledWith({ id: 'b1' })
  })

  it('ne revient jamais à une version plus ancienne', async () => {
    serveur({ version: '20000101000000', url: '/mobile/x.zip', natif_min: 1 })
    const m = await charger()
    await m.verifierMiseAJour('https://serveur')
    expect(updater.download).not.toHaveBeenCalled()
  })

  it('appli native trop ancienne : pas de mise à jour (passer par le Play Store)', async () => {
    serveur({ version: '29990101000000', url: '/mobile/x.zip', natif_min: 50 })
    const m = await charger()
    await m.verifierMiseAJour('https://serveur')
    expect(updater.download).not.toHaveBeenCalled()
  })

  it('dans le navigateur (PWA), ne fait rien', async () => {
    window.Capacitor = undefined
    serveur({ version: '29990101000000', url: '/mobile/x.zip', natif_min: 1 })
    const m = await charger()
    await m.verifierMiseAJour('https://serveur')
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
