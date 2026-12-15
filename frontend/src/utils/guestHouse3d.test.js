import { describe, expect, it } from 'vitest'
import { aimanter, chevauche, disposerNiveau, disposerPieces, rectangleValide } from './guestHouse3d'

describe('disposerNiveau', () => {
  it('respecte la géométrie saisie et range les autres appartements à la suite', () => {
    const n = { appartements: [
      { id: 1, geometrie: { x: 0, y: 0, largeur: 10, profondeur: 7 } },
      { id: 2, geometrie: null },
    ] }
    const d = disposerNiveau(n)
    expect(d.appartements[0]).toMatchObject({ x: 0, z: 0, l: 10, p: 7, auto: false })
    expect(d.appartements[1].auto).toBe(true)
    expect(d.appartements[1].x).toBeGreaterThan(10)
    expect(d.auto).toBe(true)
  })
  it('niveau vide', () => {
    expect(disposerNiveau({ appartements: [] })).toMatchObject({ largeur: 0, profondeur: 0, auto: false })
  })
})

describe('disposerPieces', () => {
  it('grille automatique dans l\'emprise de l\'appartement', () => {
    const r = disposerPieces({ pieces: [{ id: 1 }, { id: 2 }, { id: 3 }] }, 8, 6)
    expect(r).toHaveLength(3)
    r.forEach(x => { expect(x.x + x.l).toBeLessThanOrEqual(8.0001); expect(x.z + x.p).toBeLessThanOrEqual(6.0001) })
  })
})

describe('outils de l\'éditeur', () => {
  it('aimante, valide, détecte les chevauchements', () => {
    expect(aimanter(1.13)).toBe(1.25)
    expect(rectangleValide({ x: 0, y: 0, largeur: 5, profondeur: 4 })).toBe(true)
    expect(rectangleValide({ x: 0, y: 0, largeur: -1, profondeur: 4 })).toBe(false)
    expect(chevauche({ x: 0, y: 0, largeur: 5, profondeur: 5 }, { x: 4, y: 4, largeur: 2, profondeur: 2 })).toBe(true)
    expect(chevauche({ x: 0, y: 0, largeur: 5, profondeur: 5 }, { x: 5, y: 0, largeur: 2, profondeur: 2 })).toBe(false)
  })
})
