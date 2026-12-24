import { expect, it } from 'vitest'
import { texteSejour, texteVol } from './mobiliteGH'

it('dit le vol, ou ce qui manque', () => {
  expect(texteVol({ numero: 'AF 703', date: '2026-12-28', heure: '22:40' }, true)).toBe('Vol AF 703, embarquement le 28 décembre à 22:40')
  expect(texteVol({ numero: '', date: '2026-12-28', heure: '' })).toBe('Numéro à renseigner, le 28 décembre')
  expect(texteVol({ numero: '', date: null, heure: '' }, true)).toBe('Numéro et date du vol à renseigner')
})
it('dit le séjour et la suite', () => {
  const s = { statut: 'prevue', lieu: 'chambre A1-2', arrivee: 'A', depart: 'B', vers: 'aeroport', heure_depart: '17:00' }
  expect(texteSejour(s, d => d)).toBe("Chambre A1-2, du A au B, puis l'aéroport à 17:00")
  expect(texteSejour({ ...s, statut: 'a_prevoir', depart: null, vers: '', heure_depart: '' }, d => d)).toBe('Chambre à prévoir, à partir du A, départ à préciser')
})
