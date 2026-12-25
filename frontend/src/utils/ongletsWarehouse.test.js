import { describe, expect, it } from 'vitest'
import { groupeDe, groupesWarehouse } from './ongletsWarehouse'
describe('sections du warehouse', () => {
  const tous = groupesWarehouse(new Set(['consulter', 'demander', 'gerer']), { commander: 3 })
  it('garde tous les écrans dans 7 sections', () => {
    expect(tous.map(g => g.libelle)).toEqual(['Stock', 'Demandes', 'Achats', 'Chambres', 'Objets et lots', 'Historique', 'Inventaire et suivi'])
    expect(tous.flatMap(g => g.vues.map(v => v[0])).sort()).toEqual(['achats', 'chambres', 'commander', 'demandes', 'import', 'inventaires', 'lots', 'mouvements', 'objets', 'rangement', 'stock', 'synthese'])
  })
  it("ne montre à l'assistant que ses écrans", () => {
    expect(groupesWarehouse(new Set(['demander'])).flatMap(g => g.vues.map(v => v[0]))).toEqual(['stock', 'demandes', 'achats', 'inventaires'])
  })
  it('démarrage terminé : plus d’import, le reste ne change pas', () => {
    const vues = groupesWarehouse(new Set(['consulter', 'demander', 'gerer']), {}, true).flatMap(g => g.vues.map(v => v[0]))
    expect(vues).not.toContain('import'); expect(vues).toHaveLength(11)
  })
  it('retrouve la section d’un écran', () => { expect(groupeDe(tous, 'lots').code).toBe('objets'); expect(groupeDe(tous, 'inconnu').code).toBe('stock') })
})
