// Visite 3D à hauteur d'homme : entrées, déplacement, regard, sol, point de départ.
import { describe, it, expect } from 'vitest'
import { MARCHE_MAX, TANGAGE_MAX, VITESSE, departAppartement, deplacementVoulu, lireEntrees, regarder, solAcceptable } from './visite'

describe('Visite 3D', () => {
  it('clavier AZERTY (Z Q S D), QWERTY (W A S D) et flèches', () => {
    expect(lireEntrees(new Set(['z']))).toMatchObject({ avant: 1, cote: 0 })
    expect(lireEntrees(new Set(['w']))).toMatchObject({ avant: 1 })
    expect(lireEntrees(new Set(['q']))).toMatchObject({ cote: -1 })
    expect(lireEntrees(new Set(['a']))).toMatchObject({ cote: -1 })
    expect(lireEntrees(new Set(['arrowdown']))).toMatchObject({ avant: -1 })
    expect(lireEntrees(new Set(['arrowleft']))).toMatchObject({ tourne: 1 })
    expect(lireEntrees(new Set(['shift', 'z'])).rapide).toBe(true)
  })

  it('diagonale et joystick plafonnés à 1, petite zone morte au centre', () => {
    const e = lireEntrees(new Set(['z', 'd']))
    expect(Math.hypot(e.avant, e.cote)).toBeCloseTo(1)
    expect(lireEntrees(new Set(), { x: 0.05, y: -0.05 })).toMatchObject({ avant: 0, cote: 0 })
    expect(lireEntrees(new Set(), { x: 0, y: -1 })).toMatchObject({ avant: 1 })   // joystick vers le haut = avancer
  })

  it('avancer suit le regard (lacet 0 = vers -z, π = vers +z)', () => {
    const d0 = deplacementVoulu({ avant: 1, cote: 0 }, 0, 1)
    expect(d0.z).toBeCloseTo(-VITESSE); expect(d0.x).toBeCloseTo(0)
    const dpi = deplacementVoulu({ avant: 1, cote: 0 }, Math.PI, 1)
    expect(dpi.z).toBeCloseTo(VITESSE)
    const droite = deplacementVoulu({ avant: 0, cote: 1 }, 0, 1)
    expect(droite.x).toBeCloseTo(VITESSE)
  })

  it('regard vertical limité', () => {
    expect(regarder(0, 0, 0, -10000).tangage).toBe(TANGAGE_MAX)
    expect(regarder(0, 0, 0, 10000).tangage).toBe(-TANGAGE_MAX)
  })

  it('sol : marche franchissable, pas de vide, pas de chute du balcon', () => {
    expect(solAcceptable(0, 0)).toBe(true)
    expect(solAcceptable(0, MARCHE_MAX - 0.01)).toBe(true)
    expect(solAcceptable(0, 0.75)).toBe(false)     // table / lit : on ne monte pas dessus
    expect(solAcceptable(3, -0.3)).toBe(false)     // bord d'un balcon
    expect(solAcceptable(0, null)).toBe(false)     // rien sous les pieds
  })

  it("départ juste après la porte d'entrée, regard vers l'intérieur", () => {
    const d = departAppartement(30, 14, { x: 2, z: 0, l: 8, p: 6 })
    expect(d).toEqual({ x: -15 + 2 + 4, z: -7 + 0 + 1.1, lacet: Math.PI })
  })
})
