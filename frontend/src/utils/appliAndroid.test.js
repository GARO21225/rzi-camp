import { describe, it, expect, beforeEach, vi } from 'vitest'
import { proposerNouvelleAppli, estNavigateurAndroid, URL_APK_ANDROID } from './appliAndroid'

describe('appliAndroid', () => {
  beforeEach(() => { localStorage.clear(); delete window.Capacitor; vi.restoreAllMocks() })

  it('ne propose rien hors appli Android', () => {
    const c = vi.spyOn(window, 'confirm')
    expect(proposerNouvelleAppli()).toBe(false)
    expect(c).not.toHaveBeenCalled()
  })

  it('propose au plus une fois par jour dans l\'appli Android', () => {
    window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true }
    const c = vi.spyOn(window, 'confirm').mockReturnValue(false)
    proposerNouvelleAppli(); proposerNouvelleAppli()
    expect(c).toHaveBeenCalledTimes(1)
    expect(estNavigateurAndroid()).toBe(false)
  })

  it('lien fixe vers la dernière APK', () => {
    expect(URL_APK_ANDROID).toMatch(/\/telecharger\/android$/)
    expect(URL_APK_ANDROID).not.toMatch(/github/i)
  })
})
