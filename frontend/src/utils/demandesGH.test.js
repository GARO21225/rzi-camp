import { describe, expect, it } from 'vitest'
import { aTraiter, compter, filtrer } from './demandesGH'

const d = (id, nom, x) => ({ id, nom, statut: 'en_attente', type_demande: 'voyage', creee: `2026-12-0${id}T08:00:00Z`, ...x })
const L = [
  d(1, 'Zoé Martin', { debut: '2026-12-30', site: 'Site A', destination: 'Abidjan' }),
  d(2, 'Éric Benoît', { statut: 'validee', debut: '2026-12-20', logement: { genre: 'a_loger', debut: '2026-12-26' } }),
  d(3, 'Ana Lopez', { statut: 'rejetee', debut: '2026-12-01' }),
  d(4, 'Bob', { statut: 'validee', type_demande: 'reservation_residence', ecart: true }),
]
const ids = (f, sa = false) => filtrer(L, f, sa, '2026-12-23').map(x => x.id)

describe('demandes Guest House', () => {
  it('cherche sans accent, tous les mots', () => {
    expect(ids({ q: 'eric benoit' })).toEqual([2])
    expect(ids({ q: 'martin abidjan' })).toEqual([1])
    expect(ids({ q: 'martin camp' })).toEqual([])
  })
  it('à traiter : un voyage en attente ne concerne que le Super Admin', () => {
    expect(ids({ etat: 'traiter' })).toEqual([4, 2])
    expect(ids({ etat: 'traiter' }, true)).toEqual([4, 2, 1])
    expect(aTraiter(L[0], false)).toBeFalsy()
    expect(aTraiter({ statut: 'acceptee' }, true)).toBe(true)      // proposition acceptée : reste à valider
    expect(aTraiter({ statut: 'proposition' }, true)).toBe(false)
  })
  it('filtre par type et par site', () => {
    expect(ids({ type: 'reservation_residence' })).toEqual([4])
    expect(ids({ site: 'Site A' })).toEqual([1])
  })
  it('date : à venir la plus proche, puis passées, puis sans date ; ne modifie pas la liste reçue', () => {
    expect(ids({ tri: 'date' })).toEqual([2, 1, 3, 4])
    expect(ids({ tri: 'nom' })).toEqual([3, 4, 2, 1])
    expect(L.map(x => x.id)).toEqual([1, 2, 3, 4])
  })
  it('compte chaque état', () => expect(compter(L, false)).toEqual({ traiter: 2, ouvertes: 1, validees: 2, closes: 1, '': 4 }))
})
