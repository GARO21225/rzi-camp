import { describe, it, expect } from 'vitest'
import { messagesRapport, sansEmoji } from './messagesRapport'

const vide = {
  evenement: { statut: 'termine' }, diffusion: { notifies: 0, lus: 0, taux_lecture: 0 },
  participation: { presence_mesuree: false, qr_personnels: 0, presents: 0, absents: 0, taux_presence: 0, participants: 0 },
  tickets: { imprimes: 0, utilises: 0 }, par_societe: [], par_departement: [], arrivees: [], pic_arrivees: null,
  boissons: { total: { boissons_prevues: 0, boissons_servies: 0, boissons_restantes: 0, taux: 0 }, par_agent: [], par_categorie: [] },
}

describe('messages du PowerPoint', () => {
  it('sans donnée : aucun bloc inventé, jamais « 0 % de présence »', () => {
    const m = messagesRapport(vide)
    expect(m.participation).toContain('non mesurée')
    for (const k of ['affluence', 'boissons', 'service', 'tickets']) expect(m[k]).toBeNull()
  })
  it('événement annulé', () => {
    expect(messagesRapport({ ...vide, evenement: { statut: 'annule' }, diffusion: { notifies: 1, lus: 0, taux_lecture: 0 } }).participation).toBe('Événement annulé : 1 personne notifiée')
  })
  it('affluence : créneau où la moitié est atteinte, avec le jour si plusieurs jours', () => {
    const arrivees = [{ jour: '18/12', heure: '18:00', arrivees: 2, cumul: 2 }, { jour: '18/12', heure: '18:15', arrivees: 6, cumul: 8 }, { jour: '19/12', heure: '09:00', arrivees: 2, cumul: 10 }]
    expect(messagesRapport({ ...vide, arrivees, pic_arrivees: arrivees[1] }).affluence).toBe('À 18/12 18:30, la moitié des participants était là')
  })
  it('participation : invités et tickets', () => {
    const p = { presence_mesuree: true, participants: 286, attendus: 500, taux_presence: 57 }
    expect(messagesRapport({ ...vide, participation: p }).participation).toBe('286 personnes présentes sur 500 attendues, soit 57 %')
  })
  it('accords et emojis', () => {
    const m = messagesRapport({ ...vide, tickets: { imprimes: 2, utilises: 1, jamais_utilises: 1, part_participants: 100 } })
    expect(m.tickets).toBe('1 ticket présenté sur 2 imprimés : 1 jamais utilisé')
    expect(sansEmoji('🍺🥤 Alcool + Sucrerie')).toBe('Alcool + Sucrerie')
  })
})
