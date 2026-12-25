import { describe, it, expect } from 'vitest'
import { groupesDestinations } from './destinations'
import { filtrerLieux } from './choixSaisie'

const g = groupesDestinations(true), premiers = (t, l = g) => filtrerLieux(l, t).map(x => x.lieux[0].valeur)
describe('destinations proposées', () => {
  it('chaque valeur est unique dans son groupe et tient dans le champ', () => {
    for (const x of g) { const v = x.lieux.map(l => l.valeur); expect(v.filter((a, i) => v.indexOf(a) !== i)).toEqual([]); expect(Math.max(...v.map(a => a.length))).toBeLessThanOrEqual(150) }
  })
  it('ville, pays, sans accents, et nom anglais du pays', () => {
    expect(premiers('paris')).toEqual(['Paris (France)'])
    expect(premiers('geneve')).toEqual(['Genève (Suisse)'])
    expect(premiers('germany')[1]).toBe('Allemagne')
    expect(premiers('bouake')).toEqual(['Bouaké'])
  })
  it("ce qui commence par le texte d'abord", () => { expect(premiers('man', groupesDestinations(false))[0]).toBe('Man') })
  it("un vol part à l'étranger, un trajet reste dans le pays", () => { expect([g[0].groupe, groupesDestinations(false)[0].groupe]).toEqual(['Villes du monde', "Côte d'Ivoire"]) })
})
