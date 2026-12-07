import { describe, it, expect } from 'vitest'
import { distanceM, longueurTrace, capDeg, direction, pointVise, texteDistance, texteDuree, seuilFranchi } from './guidageSos'

describe('guidage SOS', () => {
  const camp = [8.111, -6.822]
  it('distance et longueur de tracé', () => {
    const d = distanceM(camp, [8.112, -6.822])
    expect(d).toBeGreaterThan(105); expect(d).toBeLessThan(117)
    expect(longueurTrace([camp, [8.112, -6.822], [8.113, -6.822]])).toBeCloseTo(2 * d, 0)
    expect(longueurTrace([camp])).toBe(0)
  })
  it('direction lisible', () => {
    expect(direction(capDeg(camp, [8.112, -6.822]))).toBe('le nord')
    expect(direction(capDeg(camp, [8.111, -6.821]))).toBe("l'est")
    expect(direction(capDeg(camp, [8.110, -6.823]))).toBe('le sud-ouest')
  })
  it('point visé = premier point à plus de 12 m', () => {
    const t = [camp, [8.11105, -6.822], [8.112, -6.822]]
    expect(pointVise(camp, t)).toEqual([8.112, -6.822])
  })
  it('textes', () => {
    expect(texteDistance(123)).toBe('125 m')
    expect(texteDistance(2340)).toBe('2,3 km')
    expect(texteDuree(140)).toBe('~2 min à pied')
    expect(texteDuree(11000)).toBe('~17 min en véhicule')
  })
  it('vibration une seule fois par seuil', () => {
    expect(seuilFranchi(120, 95)).toBe(100)
    expect(seuilFranchi(95, 90)).toBe(null)
    expect(seuilFranchi(60, 40)).toBe(50)
    expect(seuilFranchi(null, 40)).toBe(null)
  })
})
