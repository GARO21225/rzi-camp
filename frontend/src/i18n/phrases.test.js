import { describe, expect, it } from 'vitest'
import { phrases, traduirePhrase } from './index'
import en from './en.json'

const L = phrases(Object.entries(en)), t = x => traduirePhrase(x, L, m => en[m] ?? m)
describe('traduction des phrases à trous', () => {
  it('garde les noms et les nombres', () => {
    expect(t('Les articles doivent être remis par Awa Koné.')).toBe('The items must be handed over by Awa Koné.')
    expect(t('« Savon » : il ne reste que 3 à délivrer.')).toBe('“Savon”: only 3 left to hand over.')
    expect(t('Chambre A11-1 → A12-2.')).toBe('Room A11-1 → A12-2.')
  })
  it('pluriel français', () => {
    expect(t('2 demandés, 5 disponibles')).toBe('2 requested, 5 available')
    expect(t('12 objets')).toBe('12 objects')
  })
  it("ne touche pas un texte inconnu", () => { expect(t('Bonjour Awa')).toBeNull(); expect(t('À commander : DA-000001')).toBeNull() })
  it('chaque phrase anglaise utilise des trous qui existent', () => {
    for (const [fr, a] of Object.entries(en)) {
      if (!fr.includes('§') || !a) continue
      const n = fr.split('§').length - 1
      expect((a.match(/§/g) || []).length, fr).toBeLessThanOrEqual(n)
      for (const [, k] of a.matchAll(/§(\d)/g)) expect(Number(k), fr).toBeLessThanOrEqual(n)
    }
  })
})
