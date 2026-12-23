import { describe, it, expect } from 'vitest'
import { ajouterJours, aFaire, previsions, suiteDepart } from './occupationGH'

const J = '2026-12-23'
const R = [
  { id: 1, occupant: 'A', statut: 'en_cours', date_arrivee: '2026-12-10', date_depart: '2026-12-25' },
  { id: 2, occupant: 'B', statut: 'en_cours', date_arrivee: '2026-12-10', date_depart: null },
  { id: 3, occupant: 'C', statut: 'en_cours', date_arrivee: '2026-12-01', date_depart: '2026-12-20' },   // encore là
  { id: 4, occupant: 'D', statut: 'prevue', date_arrivee: '2026-12-25', date_depart: '2026-12-26' },
]
describe('occupation de la Guest House', () => {
  it('passe les mois et les années', () => { expect(ajouterJours('2026-12-31', 1)).toBe('2027-01-01') })
  it('compte les nuits, le jour du départ n\'est plus occupé', () => {
    const p = previsions(R, J, 4)
    expect(p.map(x => x.loges)).toEqual([3, 3, 3, 2])
    expect(p[2].arrivees.map(r => r.occupant)).toEqual(['D'])
    expect(p[2].departs.map(r => r.occupant)).toEqual(['A'])
  })
  it('classe l\'urgent en premier', () => {
    const t = { a_preparer: [{ id: 5, date_arrivee: '2026-12-25', occupant_nom: 'D', piece_code: 'A1-1' }],
      demandes_hebergement: [{ id: 6, nom: 'E', date_debut: '2026-12-24', attribuee: false }, { id: 7, nom: 'F', date_debut: '2026-12-23', attribuee: true }],
      nouvelles_demandes: [{ id: 8, type_demande: 'voyage', nom: 'G', date_debut: null }, { id: 6, type_demande: 'reservation_residence', nom: 'E' }] }
    expect(aFaire(t, R, J).map(x => `${x.genre}:${x.nom}`)).toEqual(['depart:C', 'loger:E', 'bientot:A', 'preparer:D', 'voyage:G'])
    // Transit : sans date de départ, c'est à renseigner ; avec, l'heure et la direction s'affichent
    expect(aFaire({}, [{ ...R[1], type_resident: 'transitoire' }], J).map(x => x.genre)).toEqual(['sansdate'])
    expect([suiteDepart({ heure_depart: '14:30', vers: 'aeroport' }), suiteDepart({ vers: 'camp' }), suiteDepart({})]).toEqual(['14:30 → Aéroport', '→ Camp', ''])
    // le 25 : A part, D arrive ; jamais une arrivée ET un départ pour la même personne
    expect(aFaire({ a_preparer: t.a_preparer }, R, '2026-12-25').map(x => `${x.genre}:${x.nom}:${x.retard ?? ''}`)).toEqual(['depart:C:true', 'depart:A:false', 'arrivee:D:false', 'preparer:D:'])
    expect(aFaire(null, R, '2026-12-28').map(x => `${x.genre}:${x.nom}`)).toEqual(['depart:C', 'depart:A', 'depart:D'])
    // Une demande changée se décide aujourd'hui, même si l'arrivée est lointaine
    expect(aFaire({ ...t, ecarts: [{ sejour: 1, nom: 'Z', lieu: 'A1', date: '2027-02-01' }] }, R, J).slice(0, 2).map(x => x.genre)).toEqual(['depart', 'ecart'])
    expect(aFaire(null, [], J)).toEqual([])
  })
})
