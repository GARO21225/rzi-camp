import { describe, it, expect } from 'vitest'
import { messageErreurConnexion } from './Login'

describe('message d\'erreur de connexion', () => {
  it('distingue réseau, serveur et identifiants', () => {
    expect(messageErreurConnexion(new Error('Network Error'))).toMatch(/injoignable/)
    expect(messageErreurConnexion({ response: { status: 502 } })).toMatch(/code 502/)
    expect(messageErreurConnexion({ response: { status: 401, data: { detail: 'Identifiants invalides' } } })).toBe('Identifiants invalides')
    expect(messageErreurConnexion({ response: { status: 400, data: {} } })).toBe('Identifiant ou mot de passe incorrect')
  })
})
