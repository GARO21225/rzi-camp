import { describe, expect, it } from 'vitest'
import { filtrerLignes, lignesDuCode, parLieu, signe } from '../src/utils/inventaire'

const L = [{ id: 1, code: 'GH-00001', nom: 'Thé vert', ou: 'Magasin', comptee: null }, { id: 2, code: 'GH-00001', nom: 'Thé vert', ou: 'Cuisine', comptee: 3, ecart: -2 }, { id: 3, code: 'MB-00004', nom: 'Lit', ou: 'Magasin', comptee: 1, ecart: 0 }]
describe('inventaire', () => {
  it('retrouve toutes les lignes d\'une étiquette, sans tenir compte des majuscules', () => {
    expect(lignesDuCode(L, ' gh-00001 ').map(l => l.id)).toEqual([1, 2])
    expect(lignesDuCode(L, '')).toEqual([])
  })
  it('sépare ce qui reste, les écarts, et cherche sans accents', () => {
    expect(filtrerLignes(L, 'reste', '').map(l => l.id)).toEqual([1])
    expect(filtrerLignes(L, 'ecarts', '').map(l => l.id)).toEqual([2])
    expect(filtrerLignes(L, 'tout', 'the cuis').map(l => l.id)).toEqual([2])
  })
  it('regroupe par lieu et signe les écarts', () => {
    expect(parLieu(L).map(([k, l]) => [k, l.length])).toEqual([['Magasin', 2], ['Cuisine', 1]])
    expect([signe(2), signe(-3)]).toEqual(['+2', '−3'])
  })
})
