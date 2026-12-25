import { describe, expect, it } from 'vitest'
import { effetStock, etapesSortie, quiDoitAgir } from './demandesStock'

const etats = d => etapesSortie(d).map(e => e.etat)
describe('demande de sortie de stock', () => {
  it('dit où elle en est', () => {
    expect(etats({ statut: 'en_attente' })).toEqual(['fait', 'en_cours', 'vide', 'vide'])
    expect(etats({ statut: 'partielle' })).toEqual(['fait', 'fait', 'en_cours', 'vide'])
    expect(etats({ statut: 'delivree', recue_le: null })[3]).toBe('en_cours')
    expect(etats({ statut: 'delivree', recue_le: '2026-12-25' })).toEqual(Array(4).fill('fait'))
    expect(etats({ statut: 'rejetee' })).toEqual([])
  })
  it('nomme qui doit agir, ou dit que personne ne le peut', () => {
    expect(quiDoitAgir({ etape: 'validation', par: ['Awa', 'Jean'], super_admin: true })).toBe('En attente de validation par Awa, Jean ou un Super Admin.')
    expect(quiDoitAgir({ etape: 'remise', par: ['Awa'], super_admin: false })).toBe('Les articles doivent être remis par Awa.')
    expect(quiDoitAgir({ etape: 'validation', par: [], super_admin: false })).toContain("Personne d'autre que vous")
    expect(quiDoitAgir(null)).toBe('')
  })
  it('dit quand le stock baisse', () => {
    expect(effetStock({ genre: 'sortie', statut: 'validee' })).toContain('pas encore baissé')
    expect(effetStock({ genre: 'sortie', statut: 'delivree' })).toContain('a été déduit')
    expect(effetStock({ genre: 'correction', statut: 'en_attente' })).toBe('')
  })
})
