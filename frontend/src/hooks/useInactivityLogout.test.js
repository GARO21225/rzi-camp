import { describe, it, expect, vi, afterEach } from 'vitest'
import { inactifDepuisTropLongtemps } from './useInactivityLogout'

describe('inactivité mesurée même appli fermée', () => {
  afterEach(() => vi.restoreAllMocks())
  it('plus de 15 min depuis la dernière activité enregistrée -> inactif', () => {
    const t = 1_000_000_000
    vi.spyOn(window.localStorage, 'getItem').mockReturnValue(String(t))
    expect(inactifDepuisTropLongtemps(t + 16 * 60 * 1000)).toBe(true)
    expect(inactifDepuisTropLongtemps(t + 5 * 60 * 1000)).toBe(false)
  })
  it('aucune activité enregistrée (nouvelle connexion) -> pas inactif', () => {
    vi.spyOn(window.localStorage, 'getItem').mockReturnValue(null)
    expect(inactifDepuisTropLongtemps()).toBe(false)
  })
})
