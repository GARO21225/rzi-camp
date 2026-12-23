import { describe, expect, it } from 'vitest'
import { avancement, etapeActuelle, etatEtape, quandEtape, resumeEtapes } from './parcours'
const E = (cle, etat, action = '') => ({ cle, etat, action })
describe('parcours', () => {
  const l = [E('vol_arrivee', 'fait'), E('transfert_arrivee', 'fait'), E('guest_arrivee', 'en_cours'), E('vers_camp', 'vide'), E('camp', 'prevu'), E('depuis_camp', 'prevu'), E('transfert_depart', 'a_organiser', 'transfert')]
  it("montre l'étape en cours, la suivante et ce qui reste à régler", () => {
    expect(etapeActuelle(l).cle).toBe('guest_arrivee')
    expect(resumeEtapes(l).map(e => e.cle)).toEqual(['guest_arrivee', 'camp', 'transfert_depart'])
    expect(etapeActuelle([E('a', 'fait'), E('b', 'vide'), E('c', 'prevu')]).cle).toBe('c')
  })
  it("dit où en est la personne, comme la jauge d'un incident", () => {
    expect(avancement(l)).toEqual({ position: 2, courante: 2, texte: 'Étape 3 sur 7, en cours : Guest House' })
    expect(avancement([E('vol_arrivee', 'a_organiser', 'billet'), E('camp', 'prevu')])).toEqual({ position: -1, courante: 0, texte: 'Prochaine étape, 1 sur 2 : Vol aller' })
    expect(avancement([E('vol_arrivee', 'fait'), E('camp', 'fait')])).toEqual({ position: 1, courante: -1, texte: 'Parcours terminé' })
    expect(etatEtape(E('vol_arrivee', 'vide'), 0, 2)).toBe('Non enregistré')
    expect(etatEtape(E('vol_depart', 'vide'), 6, 2)).toBe('Non prévu')
  })
  it('écrit la date', () => {
    expect(quandEtape({ date: '2026-12-24', heure: '14:30' })).toBe('24 déc. à 14:30')
    expect(quandEtape({ date: '2026-12-24', fin: '2026-12-26' })).toBe('24 déc. au 26 déc.')
    expect(quandEtape({ date: null })).toBe('')
  })
})
