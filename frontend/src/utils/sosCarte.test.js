import { describe, it, expect } from 'vitest'
import { etiquetteCamp, depuis } from './sosCarte'

describe('carte SOS', () => {
  it('au camp / hors camp / inconnu', () => {
    expect(etiquetteCamp({ au_camp: true }).txt).toBe('🏕️ Au camp')
    expect(etiquetteCamp({ au_camp: false, distance_camp_m: 2300 }).txt).toBe('⚠️ Hors camp · 2,3 km')
    expect(etiquetteCamp({ au_camp: false, distance_camp_m: 80 }).txt).toBe('⚠️ Hors camp · 80 m')
    expect(etiquetteCamp({ au_camp: false, distance_camp_m: 300000, site: { type: 'guesthouse', nom: 'Riviera' } }).txt).toBe('🏨 Riviera')
    expect(etiquetteCamp({ au_camp: false, distance_camp_m: 300000, proche: { type: 'guesthouse', nom: 'Riviera', distance_m: 2100 } }).txt).toBe('⚠️ Hors Riviera · 2,1 km')
    expect(etiquetteCamp({ au_camp: null, latitude: null }).txt).toBe('📍 Position inconnue')
    expect(etiquetteCamp({ au_camp: null, latitude: 8.1 })).toBeNull()
  })
  it('âge de la position', () => {
    const t = Date.parse('2026-12-02T10:00:00Z')
    expect(depuis('2026-12-02T09:59:48Z', t)).toBe('il y a 12 s')
    expect(depuis('2026-12-02T09:55:00Z', t)).toBe('il y a 5 min')
    expect(depuis(null, t)).toBe('')
  })
})
