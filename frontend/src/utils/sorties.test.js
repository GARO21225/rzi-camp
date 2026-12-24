import { describe, expect, it } from 'vitest'
import { dansLeCadre, avancement, couper, lienWhatsApp, lienYango, lienYangoDirect, lireCoordonnees, phrase, phraseDite, placerEtapes, prochaine, texteKm, texteMin, trier } from './sorties'

const trace = [[5.35, -3.98], [5.36, -3.98], [5.36, -3.97]]   // 1,1 km au nord puis 1,1 km à l'est
describe('sorties', () => {
  it('lien Yango avec départ et arrivée, ou arrivée seule', () => {
    const p = new URL(lienYango([5.35, -3.98], [5.36, -3.97])).searchParams
    expect([p.get('start-lat'), p.get('start-lon'), p.get('end-lat'), p.get('end-lon'), p.get('lang')]).toEqual(['5.350000', '-3.980000', '5.360000', '-3.970000', 'fr'])
    expect(p.get('adj_fallback')).toMatch(/gfrom=-3.980000,5.350000&gto=-3.970000,5.360000/)
    expect(lienYango(null, [5.36, -3.97])).not.toMatch(/start/)
  })
  it('avancement sur le tracé', () => {
    const d = avancement([5.355, -3.98], trace)
    expect([Math.round(d.ecart), Math.round(d.reste / 100)]).toEqual([0, 17])
    expect(avancement([5.355, -3.979], trace).ecart).toBeGreaterThan(100)
    expect(avancement([5.36, -3.97], trace).reste).toBeLessThan(2)
    expect(avancement(null, trace)).toBeNull()
  })
  it('prochaine manœuvre', () => {
    const e = placerEtapes([{ genre: 'depart', point: trace[0] }, { genre: 'turn', sens: 'right', rue: 'Bd Latrille', point: trace[1] }, { genre: 'arrive', point: trace[2] }], trace)
    const p = prochaine(e, avancement([5.355, -3.98], trace).reste)
    expect([p.etape.sens, Math.round(p.dans / 50) * 50]).toEqual(['right', 550])
    expect(prochaine(e, 500).etape.genre).toBe('arrive')
    expect(phraseDite(p.etape, p.dans)).toMatch(/^Dans 5\d0 mètres, tournez à droite sur Bd Latrille$/)
    expect(phraseDite(p.etape, 1240, 'en')).toBe('In 1.2 kilometres, turn right onto Bd Latrille')
    expect(phraseDite(p.etape, 20)).toBe('Tournez à droite sur Bd Latrille')
  })
  it('phrases des deux langues', () => {
    expect([phrase({ genre: 'roundabout', sortie: 1 }), phrase({ genre: 'roundabout', sortie: 2 }, 'en'), phrase({ genre: 'fork', sens: 'slight left' }), phrase({ genre: 'continue', sens: 'straight' }), phrase({ genre: 'continue', sens: 'uturn' }, 'en')])
      .toEqual(['Au rond-point, prenez la 1re sortie', 'At the roundabout, take the 2nd exit', 'Serrez légèrement à gauche', 'Continuez tout droit', 'Make a U-turn'])
  })
  it('textes', () => { expect([texteKm(83), texteKm(1240), texteKm(15400), texteMin(20), texteMin(4000)]).toEqual(['80 m', '1,2 km', '15 km', '1 min', '1 h 07']) })
  it('tri : recommandés, puis proches ; recherche sans accents ; masqués exclus', () => {
    const l = (id, nom, latitude, x = {}) => ({ id, nom, latitude, longitude: -3.98, actif: true, recommande: false, categorie: 'restaurant', distance_m: 900, ...x })
    const lieux = [l(1, 'Loin', 5.4), l(2, 'Près', 5.351), l(3, 'Conseillé', 5.45, { recommande: true }), l(4, 'Masqué', 5.35, { actif: false }), l(5, 'Marché', 5.36, { categorie: 'marche' })]
    expect(trier(lieux, {}, [5.35, -3.98], [5.35, -3.98]).map(x => x.id)).toEqual([3, 2, 5, 1])
    expect(trier(lieux, { q: 'marche' }, null).map(x => x.id)).toEqual([5])
    expect(trier(lieux, { cat: 'recommande' }, null).map(x => x.id)).toEqual([3])
    expect([trier(lieux, {}, [5.35, -3.98], [5.35, -3.98])[0].parRoute, trier(lieux, {}, [5.39, -3.98], [5.35, -3.98])[0].parRoute]).toEqual([true, false])
  })
  it('partage WhatsApp : texte lisible et lien vers la carte, sans destinataire imposé', () => {
    const u = new URL(lienWhatsApp(['Chez Awa', '', 'Rue J12'], [5.36, -3.97]))
    expect([u.origin + u.pathname, u.searchParams.get('text')]).toEqual(['https://wa.me/', 'Chez Awa\nRue J12\nhttps://www.google.com/maps/search/?api=1&query=5.360000,-3.970000'])
  })
  it('surligne le mot cherché sans tenir compte des accents', () => {
    expect([couper('Le Café Doré', 'cafe'), couper('Chez Awa', ''), couper('Chez Awa', 'zz')]).toEqual([['Le ', 'Café', ' Doré'], ['Chez Awa', '', ''], ['Chez Awa', '', '']])
  })
  it('carte : tout le cadre est servi, même au-delà de la limite', () => {
    const l = Array.from({ length: 3000 }, (_, i) => ({ id: i, latitude: 5.2 + i / 10000, longitude: -4 }))      // triés du plus proche au plus loin
    const c = { s: 5.2, n: 5.6, o: -4.1, e: -3.9 }, vus = dansLeCadre(l, c, 500, 2999)
    expect([vus.length <= 502, vus.filter(x => x.id >= 2000).length > 150, vus.some(x => x.id === 2999)]).toEqual([true, true, true])
    expect(dansLeCadre(l, { ...c, s: 5.49 }).length).toBe(100)
  })
  it('coordonnées collées', () => {
    expect([lireCoordonnees('5.359952, -3.987654'), lireCoordonnees('https://www.google.com/maps/place/X/@5.3,-3.9,17z/data=!3d5.3601!4d-3.9801'), lireCoordonnees('Cocody'), lireCoordonnees('95.1234, 3.1234')]).toEqual([[5.359952, -3.987654], [5.3601, -3.9801], null, null])
  })
  it('recherche : les lieux reconnus par le serveur malgré une faute sont gardés, dans son ordre', () => {
    const l = (id, nom, latitude) => ({ id, nom, adresse: '', note: '', actif: true, recommande: false, categorie: 'supermarche', latitude, longitude: -4 })
    const a = l(1, 'Hypermarché SOCOCE', 5.4), b = l(2, 'Sococe', 5.5), c = l(3, 'Autre', 5.35)
    expect(trier([c, b, a], { q: 'soccoce' }, [5.35, -4], null)).toEqual([])
    expect(trier([c, b, a], { q: 'soccoce' }, [5.35, -4], null, [], [b, a]).map(x => x.id)).toEqual([2, 1])
  })
  it('Yango : ouverture directe sur iPhone et dans Chrome sur Android, lien habituel ailleurs', () => {
    const u = lienYango(null, [5.36, -3.97]), a = 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile'
    expect(lienYangoDirect(u, a)).toMatch(/^intent:\/\/yango\.go\.link\/route\?.*package=com\.yandex\.yango;S\.browser_fallback_url=https%3A/)
    expect([lienYangoDirect(u, 'Windows Chrome/140'), lienYangoDirect(u, a, true)]).toEqual([u, u])
    expect(lienYangoDirect(u, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5)')).toMatch(/^yandexyango:\/\/route\?end-lat=5\.360000&end-lon=-3\.970000/)
  })
})
