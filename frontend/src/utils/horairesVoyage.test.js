import { describe, expect, it } from 'vitest'
import { arriveeEstimee } from './horairesVoyage'

describe('arriveeEstimee', () => {
  it('Toronto 18:30 + 12 h → 11:30 le lendemain au camp (même résultat que le serveur)', () => {
    const r = arriveeEstimee('2026-12-20', '18:30', 'America/Toronto', 720)
    expect(r.camp).toEqual({ date: '2026-12-21', heure: '11:30' })
    expect(r.decalageH).toBe(5)
  })
  it('Paris en été (UTC+2)', () => {
    const r = arriveeEstimee('2026-07-01', '10:00', 'Europe/Paris', 360)
    expect(r.camp).toEqual({ date: '2026-07-01', heure: '14:00' })
  })
  it('informations incomplètes ou invalides → rien', () => {
    expect(arriveeEstimee('2026-12-20', '18:30', '', 720)).toBeNull()
    expect(arriveeEstimee('2026-12-20', '', 'Europe/Paris', 720)).toBeNull()
    expect(arriveeEstimee('2026-12-20', '18:30', 'Pas/UnFuseau', 720)).toBeNull()
    expect(arriveeEstimee('2026-12-20', '18:30', 'Europe/Paris', 0)).toBeNull()
  })
})
