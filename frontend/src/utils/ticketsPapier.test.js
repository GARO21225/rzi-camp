import { describe, it, expect } from 'vitest'
import { planchesTickets, numeroTicket, TICKETS_PAR_PAGE } from './ticketsPapier'

const t = (n, categorie = 'alcool') => ({ numero: n, categorie, qr: 'QQ' })

describe('planches de tickets papier', () => {
  it('15 tickets par page A4, une page de plus au-delà', () => {
    const html = planchesTickets(Array.from({ length: TICKETS_PAR_PAGE + 1 }, (_, i) => t(i + 1)), { titre: 'Barbecue' })
    expect(html.match(/class="pg"/g)).toHaveLength(2)
    expect(html.match(/class="tk"/g)).toHaveLength(16)
  })
  it('catégorie, numéro sur 4 chiffres et QR', () => {
    const html = planchesTickets([t(12, 'sucrerie')], { titre: 'Fête', lieu: 'Mess' })
    expect(html).toContain('SUCRERIE')
    expect(html).toContain('N° 0012')
    expect(html).toContain('data:image/svg+xml;base64,QQ')
    expect(html).toContain('Mess')
    expect(numeroTicket(7)).toBe('0007')
  })
  it('titre échappé', () => {
    const html = planchesTickets([t(1)], { titre: '<img src=x onerror=alert(1)>' })
    expect(html).not.toContain('<img src=x')
  })
  it("QR d'un invité : nom à la place du numéro", () => {
    const html = planchesTickets([{ nom: 'Koné Ibrahim', societe: 'Transport X', categorie: '', qr: 'QQ' }], { titre: 'Fête' })
    expect(html).toContain('Koné Ibrahim')
    expect(html).toContain('Transport X')
    expect(html).toContain('INVITÉ')
    expect(html).not.toContain('N° ')
  })
})
