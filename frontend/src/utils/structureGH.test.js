import { describe, it, expect } from 'vitest'
import { dernierModele, pluriel, proposerCodes, resumePieces } from './structureGH'

const types = [{ id: 1, label: 'Salon' }, { id: 2, label: 'Chambre' }, { id: 3, label: 'Salle de bains' }, { id: 4, label: 'Bureau' }]
describe('construire la Guest House', () => {
  it('propose des codes libres, à la suite de ceux de l\'étage', () => {
    expect(proposerCodes(0, [], [], 2)).toEqual(['A01', 'A02'])
    expect(proposerCodes(2, [], ['A21'], 2)).toEqual(['A22', 'A23'])
    expect(proposerCodes(1, ['F9', 'F10'], ['F9', 'F10', 'f11'], 1)).toEqual(['F12'])
    expect(proposerCodes(1, ['Villa'], ['Villa'], 1)).toEqual(['A11'])
    expect(proposerCodes(-1, [], [], 1)).toEqual(['S101'])
  })
  it('résume les pièces en français', () => {
    expect(resumePieces([{ type_piece: 2 }, { type_piece: 1 }, { type_piece: 2 }, { type_piece: 3 }, { type_piece: 3 }, { type_piece: 4 }, { type_piece: 4 }], types)).toBe('1 salon, 2 chambres, 2 salles de bains, 2 bureaux')
    expect(pluriel('chambre', 1)).toBe('chambre')
  })
  it('reprend la composition du dernier appartement', () => {
    const apts = [{ id: 1, code: 'A1', actif: true }, { id: 2, code: 'A2', actif: true }, { id: 3, code: 'A3', actif: true }]
    const p = [{ appartement: 1, type_piece: 1, actif: true }, { appartement: 2, type_piece: 2, actif: true }, { appartement: 2, type_piece: 2, actif: true }, { appartement: 2, type_piece: 1, actif: false }]
    expect(dernierModele(apts, p)).toEqual({ code: 'A2', nb: { 2: 2 } })
    expect(dernierModele([], [])).toEqual({ code: '', nb: {} })
  })
})
