import { describe, expect, it } from 'vitest'
import { barre, joursDe, libresParNuit, moisDe } from './planning'
const S = (date_arrivee, fin, x = {}) => ({ piece: 1, date_arrivee, fin, retard: '', ...x })
describe('planning des chambres', () => {
  const du = '2026-12-30'
  it('place un séjour, sans chevaucher le suivant', () => {
    expect(barre(S('2026-12-31', '2027-01-02'), du, 14)).toEqual({ debut: 1.5, fin: 3.5, avant: false, apres: false })
    expect(barre(S('2027-01-02', '2027-01-03'), du, 14).debut).toBe(3.5)
  })
  it('coupe ce qui dépasse et montre un départ inconnu ou dépassé', () => {
    expect(barre(S('2026-12-01', null), du, 14)).toEqual({ debut: 0, fin: 14, avant: true, apres: true })
    expect(barre(S('2026-12-01', '2026-12-30', { retard: 'depart' }), du, 14).fin).toBe(1)
    expect(barre(S('2026-12-01', '2026-12-20'), du, 14)).toBe(null)
    expect(barre(S('2027-01-01', '2027-01-01'), du, 14)).toMatchObject({ debut: 2.5, fin: 3 })
  })
  it('compte les chambres libres chaque nuit', () => {
    const ch = [{ id: 1 }, { id: 2 }, { id: 3, indisponible: true }]
    expect(libresParNuit(ch, [S('2026-12-31', '2027-01-02'), S('2026-12-01', '2026-12-30', { piece: 2, retard: 'depart' })], joursDe(du, 5))).toEqual([1, 1, 1, 2, 2])
  })
  it('nomme les mois', () => { expect(moisDe(joursDe(du, 4))).toEqual([{ mois: 'Décembre 2026', nb: 2 }, { mois: 'Janvier 2027', nb: 2 }]) })
})
