import { describe, expect, it } from 'vitest'
import api from '../src/api'

describe('envoi de fichiers', () => {
  it('un formulaire avec fichier part tel quel, pas converti en JSON', async () => {
    let recu
    const f = new FormData(); f.append('fichier', new Blob(['a;b']), 'a.csv')
    await api.post('/x', f, { adapter: async c => { recu = c; return { data: {}, status: 200, headers: {}, config: c } } })
    expect(recu.data).toBeInstanceOf(FormData)
    expect(String(recu.headers.get('Content-Type') || '')).not.toMatch(/json/)
    await api.post('/x', { a: 1 }, { adapter: async c => { recu = c; return { data: {}, status: 200, headers: {}, config: c } } })
    expect([recu.data, String(recu.headers.get('Content-Type'))]).toEqual(['{"a":1}', expect.stringMatching(/json/)])
  })
})
