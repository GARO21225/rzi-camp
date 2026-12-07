import { describe, it, expect } from 'vitest'
import { distanceM, longueurTrace, capDeg, direction, pointVise, texteDistance, texteDuree, seuilFranchi, distanceParlee, annonceGuidage } from './guidageSos'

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
  it('distance dite à voix haute', () => {
    expect(distanceParlee(248)).toBe('250 mètres')
    expect(distanceParlee(47)).toBe('45 mètres')
    expect(distanceParlee(1000)).toBe('1 kilomètre')
    expect(distanceParlee(2340)).toBe('2,3 kilomètres')
  })
  it('annonces vocales du guidage', () => {
    expect(annonceGuidage({ avant: null, apres: 248, cap: 0, nom: 'Kone Awa' })).toBe('Guidage vers Kone Awa. 250 mètres, vers le nord.')
    expect(annonceGuidage({ avant: 230, apres: 190, cap: 45 })).toBe('Plus que 200 mètres, vers le nord-est.')
    expect(annonceGuidage({ avant: 190, apres: 150, cap: 45 })).toBe(null)
    expect(annonceGuidage({ avant: 30, apres: 12, arrive: true, nom: 'Kone Awa' })).toBe('Vous êtes sur place. Kone Awa est tout près.')
    expect(annonceGuidage({ avant: 12, apres: 10, arrive: true, dejaArrive: true })).toBe(null)
  })
})
