import { describe, expect, it } from 'vitest'
import { nomJour, pageDe, parJour, titreCourt } from './centreNotif'
describe('centre de notifications', () => {
  it('écrit un titre sans emoji ni module répété', () => {
    expect(titreCourt('🏨 Guest House · Warehouse · Demande à valider : DS-000003')).toBe('Demande à valider : DS-000003')
    expect(titreCourt('🏨 Guest House · ⚠️ demande de voyage modifiée — Awa')).toBe('Demande de voyage modifiée — Awa')
    expect(titreCourt('🔧 Tâche assignée — incident #3')).toBe('Tâche assignée — incident #3')
    expect(titreCourt('📅 2026, réunion')).toBe('2026, réunion')
    expect(titreCourt('🎉')).toBe('Notification')
  })
  it('regroupe par jour', () => {
    const m = new Date(2026, 11, 23, 10)
    expect(parJour([{ date: '2026-12-23T08:00:00' }, { date: '2026-12-23T01:00:00' }, { date: '2026-12-22T23:00:00' }, { date: '2025-12-22T23:00:00' }], m).map(g => [g.jour, g.lignes.length]))
      .toEqual([["Aujourd'hui", 2], ['Hier', 1], ['Lundi 22 décembre 2025', 1]])
    expect(nomJour(new Date(2026, 11, 20), m)).toBe('Dimanche 20 décembre')
  })
  it("n'ouvre qu'une page de l'application", () => {
    expect(['/demandes?demande=3', '//site.com', '/\\site.com', 'https://x', ''].map(pageDe)).toEqual(['/demandes?demande=3', '/accueil', '/accueil', '/accueil', '/accueil'])
  })
})
