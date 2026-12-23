import { describe, expect, it } from 'vitest'
import { bonDeReception, bonDeSortie, bonPossible } from '../src/utils/bons'

const D = { genre: 'sortie', numero: 'DS-000004', statut: 'partielle', destination: 'A11-1', demandeur: 'Awa', motif_label: 'Utilisation', justification: '',
  etapes: [{ action: 'validee', par: 'Paul', le: '2026-12-20T10:00:00Z' }, { action: 'delivrance', par: 'Luc', le: '2026-12-21T10:00:00Z' }],
  lignes: [{ nom: 'Savon <b>', unite: 'pièce', quantite: 8, validee: 6, delivree: 4, remises: [{ quantite: 4, lot: '', emplacement: 'Réserve' }] }] }
describe('bons à signer', () => {
  it("n'existe que pour une sortie validée", () => {
    expect(['brouillon', 'en_attente', 'validee', 'delivree', 'rejetee', 'annulee'].filter(statut => bonPossible({ ...D, statut }))).toEqual(['validee', 'delivree'])
    expect(bonPossible({ ...D, genre: 'correction' })).toBe(false)
  })
  it('montre ce qui a été remis, sans exécuter un nom piégé', () => {
    const h = bonDeSortie(D)
    expect(h).toContain('Remise partielle'); expect(h).toContain('<b>4 pièces</b>'); expect(h).toContain('Savon &lt;b&gt;'); expect(h).toContain('Reçu par')
    expect(bonDeSortie({ ...D, statut: 'validee', lignes: [{ ...D.lignes[0], delivree: 0, remises: [] }] })).toContain('Bon de préparation')
  })
  it('sépare arrivé, refusé et entré en stock', () => {
    const l = { nom: 'Riz', unite: 'carton', acceptee: 8, refusee: 2, motif_refus: 'Percés' }, r = { numero: 'BR-000001', date: '2026-12-20', par: 'Luc', lignes: [l] }, c = { numero: 'BC-000001', fournisseur_nom: 'CDCI' }
    const h = bonDeReception(c, r)
    expect(h).toContain('10 cartons'); expect(h).toContain('2 cartons'); expect(h).toContain('<b>8 cartons</b>'); expect(h).toContain('refusé : Percés')
    expect(bonDeReception(c, { ...r, lignes: [{ ...l, annulee: true }] })).toContain('Réception annulée')
  })
})
