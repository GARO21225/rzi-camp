import { describe, it, expect } from 'vitest'
import { cheminDepuisLien, estNatif } from './natif'

describe('natif', () => {
  it('liens sitelife:// des raccourcis de l\'icône', () => {
    expect(cheminDepuisLien('sitelife://sos')).toBe('/sos')
    expect(cheminDepuisLien('sitelife://mon-compte')).toBe('/mon-compte')
    expect(cheminDepuisLien('sitelife://voyages/12')).toBe('/voyages/12')
    expect(cheminDepuisLien('https://app.roxgold-sitelife.com/plaintes?id=3')).toBe('/plaintes?id=3')
    expect(cheminDepuisLien('https://exemple.com/x')).toBeNull()
    expect(cheminDepuisLien('n importe quoi')).toBeNull()
  })

  it('hors appli installée : rien de natif', () => {
    expect(estNatif()).toBe(false)
  })
})
