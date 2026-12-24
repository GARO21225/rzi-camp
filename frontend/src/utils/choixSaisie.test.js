import { describe, it, expect } from 'vitest'
import { filtrerLieux } from './choixSaisie'

const G = [{ groupe: 'Chambres', lieux: [{ valeur: 'A11-1', nom: 'A11-1' }, { valeur: 'A12-1', nom: 'A12-1 Suite' }] }, { groupe: 'Bureaux et autres pièces', lieux: [{ valeur: 'A11-B', nom: 'A11-B Bureau' }] }, { groupe: 'Vide', lieux: [] }]
const noms = t => filtrerLieux(G, t).flatMap(g => g.lieux.map(l => l.valeur))
describe('filtrerLieux', () => {
  it('sans texte : tout, sans groupe vide', () => { expect(filtrerLieux(G, '').map(g => g.groupe)).toEqual(['Chambres', 'Bureaux et autres pièces']) })
  it('accents, majuscules, ordre des mots et nom du groupe', () => {
    expect(noms('a11')).toEqual(['A11-1', 'A11-B'])
    expect(noms('SUITE a12')).toEqual(['A12-1'])
    expect(noms('piece')).toEqual(['A11-B'])
    expect(noms('cuisine')).toEqual([])
  })
})
