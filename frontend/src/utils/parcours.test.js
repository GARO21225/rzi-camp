import { describe, expect, it } from 'vitest'
import { etapeActuelle, quandEtape, resumeEtapes } from './parcours'
const E = (cle, etat, action = '') => ({ cle, etat, action })
describe('parcours', () => {
  const l = [E('vol_arrivee', 'fait'), E('transfert_arrivee', 'fait'), E('guest_arrivee', 'en_cours'), E('vers_camp', 'vide'), E('camp', 'prevu'), E('depuis_camp', 'prevu'), E('transfert_depart', 'a_organiser', 'transfert')]
  it("montre l'étape en cours, la suivante et ce qui reste à régler", () => {
    expect(etapeActuelle(l).cle).toBe('guest_arrivee')
    expect(resumeEtapes(l).map(e => e.cle)).toEqual(['guest_arrivee', 'camp', 'transfert_depart'])
    expect(etapeActuelle([E('a', 'fait'), E('b', 'vide'), E('c', 'prevu')]).cle).toBe('c')
  })
  it('écrit la date', () => {
    expect(quandEtape({ date: '2026-12-24', heure: '14:30' })).toBe('24 déc. à 14:30')
    expect(quandEtape({ date: '2026-12-24', fin: '2026-12-26' })).toBe('24 déc. au 26 déc.')
    expect(quandEtape({ date: null })).toBe('')
  })
})
