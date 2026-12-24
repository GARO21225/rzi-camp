import { describe, it, expect } from 'vitest'
import { couper, filtrerLieux, groupesPersonnes } from './choixSaisie'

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
describe('groupesPersonnes', () => {
  const l = groupesPersonnes([{ id: 1, prenom: 'Awa', nom: 'KONÉ', societe: 'Roxgold', est_expatrie: false }, { id: 2, prenom: 'John', nom: 'DOE', societe: 'Fortuna', est_expatrie: true }, { id: 3, prenom: 'Awa', nom: 'KONÉ', est_expatrie: false }])
  const ids = t => filtrerLieux(l, t).flatMap(g => g.lieux.map(x => x.id))
  it('liste entière sans rien écrire, expatriés d\'abord, homonymes distincts', () => { expect(ids('')).toEqual([2, 1, 3]) })
  it('cherche par nom sans accent, dans tout ordre, par société ou « expat »', () => {
    expect(ids('kone awa')).toEqual([1, 3]); expect(ids('fortuna')).toEqual([2]); expect(ids('expat')).toEqual([2])
  })
  it('couper garde les groupes jusqu\'à n lignes', () => { expect(couper(l, 2).map(g => g.lieux.length)).toEqual([1, 1]); expect(couper(l, 1)).toHaveLength(1) })
})
