import { describe, it, expect } from 'vitest'
import { planchesTickets } from './ticketsPapier'

describe('tickets papier : nombre de boissons imprimé', () => {
  it('affiche le nombre de boissons quand il y en a plusieurs', () => {
    const html = planchesTickets([{ numero: 1, categorie: 'alcool', qr: '', boissons: 3 }], { titre: 'Soirée' })
    expect(html).toContain('3 BOISSONS')
  })
  it('garde « usage unique » pour une seule boisson', () => {
    const html = planchesTickets([{ numero: 2, categorie: 'sucrerie', qr: '' }], { titre: 'Soirée' })
    expect(html).toContain('Usage unique')
    expect(html).not.toContain('BOISSONS')
  })
})
