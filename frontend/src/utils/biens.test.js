import { describe, expect, it } from 'vitest'
import { ACTIONS, communes, compter, filtrer, PASSE } from './biens'

const b = (id, statut, plus = {}) => ({ id, code: `LG-${id}`, designation: 'Drap brodé', marque: '', modele: '', numero_serie: '', lieu_nom: 'A11-1 Chambre', statut, statut_label: statut, actions: ['affecter', 'manquer'], ...plus })
describe('objets suivis', () => {
  const l = [b(1, 'affecte', { appartement: 3 }), b(2, 'disponible', { actions: ['manquer'] }), b(3, 'affecte', { manquant_depuis: '2026-12-01' })]
  it('compte par statut, un manquant une seule fois', () => { expect(compter(l).map(([k, , n]) => [k, n])).toEqual([['disponible', 1], ['affecte', 1], ['manquant', 1]]) })
  it('cherche sans accents, par lieu et par code', () => {
    expect(filtrer(l, { q: 'brode a11' }).length).toBe(3)
    expect(filtrer(l, { q: 'lg-2' }).map(x => x.id)).toEqual([2])
    expect(filtrer(l, { statut: 'affecte' }).map(x => x.id)).toEqual([1])
    expect(filtrer(l, { statut: 'manquant' }).map(x => x.id)).toEqual([3])
    expect(filtrer(l, { appartement: '3' }).map(x => x.id)).toEqual([1])
  })
  it('ne propose que les actions communes', () => { expect(communes(l)).toEqual(['manquer']); expect(communes([])).toEqual([]) })
  it('chaque action a son texte dans l’historique', () => { expect(Object.keys(ACTIONS).filter(a => a !== 'reformer' && !PASSE[a])).toEqual([]) })
})
