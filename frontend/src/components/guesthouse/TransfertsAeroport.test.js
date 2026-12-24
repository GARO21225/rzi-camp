import { describe, it, expect } from 'vitest'
import { nombreAFaire, tousLesTrajets } from './TransfertsAeroport'

const T = { transferts: [{ sejour: 1, date: '2026-12-28', heure: '10:00', statut: 'a_organiser' }, { sejour: 2, date: null, statut: 'a_organiser' }, { sejour: 3, date: '2026-12-26', heure: '', statut: 'organise' }],
  a_preciser: [{ id: 4, date: '2026-12-27' }], sans_chambre: [{ demande: 5, date: '2026-12-26' }] }
describe('trajets aéroport', () => {
  it('une seule liste, du plus proche au plus lointain, sans date à la fin', () => {
    expect(tousLesTrajets(T).map(x => x.sejour || x.id || x.demande)).toEqual([3, 5, 4, 1, 2])
    expect(tousLesTrajets(null)).toEqual([])
  })
  it('compte ce qui reste à traiter', () => { expect(nombreAFaire(T)).toBe(4); expect(nombreAFaire(null)).toBe(0) })
})
