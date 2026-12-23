import { describe, it, expect } from 'vitest'
import { aCommander, autonomie, controleReception, convertir, courbeStock, dans, enConditionnement, etatArticle, montantLigne, pourCible, quantiteValable, stockApres, unite, valeurStock } from './entrepot'

const A = [
  { id: 1, actif: true, stock: 0, stock_bas: true, dernier_prix: 500, sorties_30j: 9 },
  { id: 2, actif: true, stock: 4, stock_bas: true, dernier_prix: 1000, sorties_30j: 12 },
  { id: 3, actif: true, stock: 10, stock_bas: false, dernier_prix: null, sorties_30j: 0 },
  { id: 4, actif: false, stock: 7, stock_bas: false, dernier_prix: 100, sorties_30j: 0 },
]
describe('entrepôt', () => {
  it('états et liste à commander', () => {
    expect(A.map(etatArticle)).toEqual(['epuise', 'bas', 'ok', 'retire'])
    expect(aCommander(A).map(a => a.id)).toEqual([1, 2])
  })
  it('accorde les unités', () => { expect([unite(1, 'rouleau'), unite(49, 'rouleau'), unite(6, 'pièce'), unite(3, 'kg'), unite(4, 'colis'), unite(5, 'sac 25 kg')]).toEqual(['rouleau', 'rouleaux', 'pièces', 'kg', 'colis', 'sac 25 kg']) })
  it('valeur au coût moyen du serveur, sans prix signalé, retirés exclus', () => { expect(valeurStock(A.map(a => ({ ...a, valeur: a.dernier_prix == null ? null : a.dernier_prix * a.stock })))).toEqual({ total: 4000, sansPrix: 1 }) })
  it('réception : ce qui entre, ce qui reste, et les explications obligatoires', () => {
    const l = { reste: 48 }, s = (recue, refusee = '', motif_refus = '', raison_ecart = '') => controleReception(l, { recue, refusee, motif_refus, raison_ecart })
    expect(s('')).toMatchObject({ recue: 0, erreur: '' })
    expect(s('40')).toMatchObject({ acceptee: 40, reste: 8, trop: 0, erreur: '' })
    expect(s('48', '8').erreur).toMatch(/pourquoi/)
    expect(s('48', '8', 'cassés')).toMatchObject({ acceptee: 40, reste: 8, erreur: '' })
    expect(s('50').erreur).toMatch(/plus que prévu/)
    expect(s('50', '', '', '2 offerts')).toMatchObject({ acceptee: 50, trop: 2, reste: 0, erreur: '' })
    expect([s('2', '3').erreur, s('1,5').erreur, s('x').erreur].every(Boolean)).toBe(true)
  })
  it('autonomie au rythme des sorties', () => { expect(A.map(autonomie)).toEqual([null, 10, null, null]) })
  it('quantité demandée : entière sauf article pesé, zéro seulement pour un comptage', () => {
    const pese = { fractionnable: true }
    expect([quantiteValable(A[0], 'sortie', '2'), quantiteValable(pese, 'sortie', '2,5'), quantiteValable(A[0], 'correction', '0')]).toEqual([true, true, true])
    expect([quantiteValable(A[0], 'sortie', '0'), quantiteValable(A[0], 'sortie', '1,5'), quantiteValable(null, 'sortie', '1'), quantiteValable(A[0], 'correction', '')]).toEqual([false, false, false, false])
  })
  it('cartons et bouteilles', () => {
    const carton = { nom: 'carton', quantite: 24 }, eau = { unite: 'bouteille', conditionnements: [carton], emplacements: [{ id: 2, quantite: 7 }] }
    expect([convertir(eau, carton, '10'), convertir(eau, carton, '0,5'), convertir(eau, carton, '0,1'), convertir(eau, carton, ''), convertir(eau, null, '2')]).toEqual([240, 12, null, null, null])
    expect([enConditionnement(250, eau), enConditionnement(24, eau), enConditionnement(23, eau)]).toEqual(['10 cartons + 10 bouteilles', '1 carton', ''])
    expect([dans(eau, '2'), dans(eau, 1), dans(null, 1)]).toEqual([7, 0, 0])
  })
  it('stock après : mêmes refus que le serveur', () => {
    expect([stockApres(A[1], 'entree', '6'), stockApres(A[1], 'sortie', 4), stockApres(A[1], 'correction', 0)]).toEqual([10, 0, 0])
    expect([stockApres(A[1], 'sortie', 5), stockApres(A[1], 'entree', 0), stockApres(A[1], 'entree', '1.5'), stockApres(A[1], 'sortie', ''), stockApres(null, 'entree', 1)]).toEqual([null, null, null, null, null])
    const riz = { stock: 0.3, fractionnable: true }
    expect([stockApres(riz, 'entree', '0,1'), stockApres(riz, 'sortie', '0.1'), stockApres(riz, 'sortie', '0.4'), stockApres(riz, 'entree', '1.2345')]).toEqual([0.4, 0.2, null, null])
  })
  it('courbe dans l\'ordre du temps', () => {
    const p = courbeStock([{ id: 2, date: '2026-12-02T00:00:00Z', stock_avant: 5, stock_apres: 3 }, { id: 1, date: '2026-12-01T00:00:00Z', stock_avant: 0, stock_apres: 5 }], +new Date('2026-12-03T00:00:00Z'))
    expect(p.map(x => x[1])).toEqual([0, 5, 3, 3]); expect(courbeStock([])).toEqual([])
  })
})

describe('achats (lot 2a)', () => {
  const a = { actif: true, stock: 2, stock_bas: true, seuil_alerte: 5 }
  it("ne signale plus un article dont la commande suffit", () => {
    expect(aCommander([a]).length).toBe(1)
    expect(aCommander([{ ...a, en_commande: 3 }]).length).toBe(1)
    expect(aCommander([{ ...a, en_commande: 10 }]).length).toBe(0)
  })
  it('ne propose une quantité que si une cible est saisie', () => {
    expect(pourCible(a)).toBe(null)
    expect(pourCible({ ...a, stock_cible: 20, en_commande: 5 })).toBe(13)
    expect(pourCible({ ...a, stock_cible: 2 })).toBe(null)
    expect(montantLigne('2,5', '1000')).toBe(2500)
    expect(montantLigne('2', '')).toBe(null)
  })
})
