import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import { espaceDe, espaceDeLaPage, enteteEspace, installerEspaceFetch, CLE_ESPACE, DELAI_LECTURE } from './espace'

const SA = { is_staff: true, is_superuser: true, profile: { role: 'admin', super_admin: true } }
const AC = { is_staff: true, profile: { role: 'admin_camp', super_admin: false } }
const GH = { is_staff: false, profile: { role: 'admin_guesthouse', super_admin: false } }

describe('espace Camp / Guest House', () => {
  // tests/setup.js remplace localStorage par des fonctions vides : vraie mémoire ici
  let m = {}
  beforeEach(() => { m = {}; vi.stubGlobal('localStorage', { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v) } }) })
  afterAll(() => vi.unstubAllGlobals())
  it('seul le Super Admin peut changer d\'espace', () => {
    expect(espaceDe(SA, 'guesthouse')).toBe('guesthouse')
    expect(espaceDe(SA, 'camp')).toBe('camp')
    expect(espaceDe(AC, 'guesthouse')).toBe('camp')
    expect(espaceDe(GH, 'camp')).toBe('guesthouse')
    expect(espaceDe({ profile: { role: 'agent' } }, 'guesthouse')).toBe('camp')
  })
  it('une page propre à un espace y emmène', () => {
    expect(espaceDeLaPage('/warehouse', 'camp', true, true)).toBe('guesthouse')
    expect(espaceDeLaPage('/restauration', 'guesthouse', true, false)).toBe('camp')
    expect(espaceDeLaPage('/maintenance', 'guesthouse', true, true)).toBe(null)
    expect(espaceDeLaPage('/mon-compte', 'camp', true, true)).toBe(null)
  })
  it('l\'en-tête ne part que pour le Super Admin et vers notre API', () => {
    localStorage.setItem(CLE_ESPACE, 'guesthouse')
    localStorage.setItem('rzc_user', JSON.stringify(AC)); expect(enteteEspace()).toEqual({})
    localStorage.setItem('rzc_user', JSON.stringify(SA)); expect(enteteEspace()).toEqual({ 'X-Espace': 'guesthouse' })
    const faux = vi.fn(); const avant = window.fetch; window.fetch = faux
    installerEspaceFetch('https://srv')
    const h = { headers: { Authorization: 'Bearer x' } }
    window.fetch('https://srv/api/incidents/', h); window.fetch('https://ailleurs.example/api/x', h); window.fetch('/logo.png')
    expect(faux.mock.calls.map(c => c[1]?.headers?.['X-Espace'])).toEqual(['guesthouse', undefined, undefined])
    window.fetch = avant
  })
  it('session expirée : renouvelle le jeton une fois et renvoie la demande', async () => {
    const avant = window.fetch, faux = vi.fn((_, o) => Promise.resolve({ status: o.headers.Authorization === 'Bearer neuf' ? 200 : 401 }))
    window.fetch = faux; const renouveler = vi.fn(() => Promise.resolve('neuf')); installerEspaceFetch('https://srv', renouveler)
    const h = { Authorization: 'Bearer vieux' }
    expect((await window.fetch('https://srv/api/voyages/', { headers: h })).status).toBe(200)
    expect((await window.fetch('https://srv/api/voyages/', { method: 'POST', headers: h, body: 'x' })).status).toBe(200)
    expect(faux.mock.calls[3][1].body).toBe('x')
    renouveler.mockImplementation(() => Promise.reject(new Error('non')))
    expect((await window.fetch('https://srv/api/voyages/', { headers: h })).status).toBe(401)
    expect(faux).toHaveBeenCalledTimes(5)
    window.fetch = avant
  })
  it('abandonne une lecture sans réponse, jamais un envoi', async () => {
    vi.useFakeTimers()
    const avant = window.fetch, muet = vi.fn((_, o) => new Promise((ok, non) => o.signal?.addEventListener('abort', () => non(new Error('abandon')))))
    window.fetch = muet; installerEspaceFetch('https://srv')
    const h = { Authorization: 'Bearer x' }, lecture = window.fetch('https://srv/api/voyages/', { headers: h }).catch(e => e.message)
    window.fetch('https://srv/api/voyages/', { method: 'POST', headers: h })
    expect(muet.mock.calls[1][1].signal).toBeUndefined()
    vi.advanceTimersByTime(DELAI_LECTURE)
    expect(await lecture).toBe('abandon')
    window.fetch = avant; vi.useRealTimers()
  })
})
