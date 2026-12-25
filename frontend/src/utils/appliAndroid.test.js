import { describe, it, expect, beforeEach, vi } from 'vitest'
const natif = vi.hoisted(() => ({ infos: () => Promise.resolve({}) }))
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ infos: () => natif.infos() }) }))
let proposerNouvelleAppli, estNavigateurAndroid, URL_APK_ANDROID

describe('appliAndroid', () => {
  beforeEach(async () => {
    localStorage.clear(); delete window.Capacitor; vi.restoreAllMocks(); vi.resetModules()
    ;({ proposerNouvelleAppli, estNavigateurAndroid, URL_APK_ANDROID } = await import('./appliAndroid'))
  })

  it('ne propose rien hors appli Android', async () => {
    const c = vi.spyOn(window, 'confirm')
    expect(await proposerNouvelleAppli()).toBe(false)
    expect(c).not.toHaveBeenCalled()
  })

  it('propose au plus une fois par jour dans l\'appli Android', async () => {
    window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true }
    const c = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await proposerNouvelleAppli(); await proposerNouvelleAppli()
    expect(c).toHaveBeenCalledTimes(1)
    expect(estNavigateurAndroid()).toBe(false)
  })

  it('version Play Store : jamais une APK venue d\'ailleurs', async () => {
    window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true }
    natif.infos = () => Promise.resolve({ magasin: 'play' })
    const c = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await proposerNouvelleAppli()
    expect(c.mock.calls[0][0]).toMatch(/Play Store/)
    expect(c.mock.calls[0][0]).not.toMatch(/par-dessus/)
    natif.infos = () => Promise.reject(new Error('ancienne APK'))
  })

  it('lien fixe vers la dernière APK', () => {
    expect(URL_APK_ANDROID).toMatch(/\/telecharger\/android$/)
    expect(URL_APK_ANDROID).not.toMatch(/github/i)
  })
})
