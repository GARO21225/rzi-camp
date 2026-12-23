import { describe, expect, it } from 'vitest'
import { compterLots, repartirLots, texteJours } from './lots'
describe('lots', () => {
  it('répartit dans l’ordre de péremption, sans dépasser un lot', () => {
    const l = [{ quantite: 10 }, { quantite: 2.5 }, { quantite: 4 }]
    expect(repartirLots(l, 12)).toEqual({ 0: 10, 1: 2, 2: 0 })
    expect(repartirLots(l, 50)).toEqual({ 0: 10, 1: 2.5, 2: 4 })
    expect(repartirLots(l, null)).toEqual({ 0: 0, 1: 0, 2: 0 })
  })
  it('dit les jours en clair', () => { expect([-3, -1, 0, 1, 9].map(texteJours)).toEqual(['périmé depuis 3 jours', 'périmé depuis hier', "dernier jour aujourd'hui", 'demain', 'dans 9 jours']) })
  it('compte par état, les plus graves d’abord', () => { expect(compterLots([{ etat: 'bon' }, { etat: 'perime' }, { etat: 'bon' }])).toEqual([['perime', 1], ['bon', 2]]) })
})
