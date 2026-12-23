// Un bouton qui appelle une fonction absente d'api/index.js ne plante ni à la construction ni à l'ouverture de la page, seulement au clic
// (« Reprendre » une plainte, trouvé le 24/12/2026). Chaque appel « xxxAPI.fonction( » du code doit exister.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import * as api from '../src/api'

const fichiers = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? fichiers(join(d, e.name)) : /\.jsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(d, e.name)] : []))
const SRC = resolve(__dirname, '../src')

describe("appels à l'API", () => {
  it('toute fonction appelée existe', () => {
    const absentes = []
    for (const f of fichiers(SRC)) {
      const s = readFileSync(f, 'utf8')
      for (const m of s.matchAll(/import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g)) {
        if (resolve(dirname(f), m[2]) !== join(SRC, 'api') && resolve(dirname(f), m[2]) !== join(SRC, 'api/index')) continue
        for (const mot of m[1].split(',').map(x => x.trim()).filter(Boolean)) {
          const [nom, alias] = mot.split(/\s+as\s+/), objet = api[nom]
          if (objet === undefined) { absentes.push(`${f.slice(SRC.length + 1)} : import ${nom}`); continue }
          if (typeof objet !== 'object') continue
          for (const c of s.matchAll(new RegExp(`(?<![\\w.$])${alias || nom}((?:\\.\\w+)+)\\s*\\(`, 'g'))) {
            let o = objet, ok = true
            for (const p of c[1].slice(1).split('.')) { if (o == null || typeof o === 'function') { ok = typeof o === 'function'; break } if (!(p in o)) { ok = false; break } o = o[p] }
            if (!ok) absentes.push(`${f.slice(SRC.length + 1)}:${s.slice(0, c.index).split('\n').length} ${nom}${c[1]}`)
          }
        }
      }
    }
    expect(absentes).toEqual([])
  })
  it("actions choisies par leur nom (actionAdmin(id, 'demarrer')) : elles existent aussi", () => {
    const s = readFileSync(join(SRC, 'pages/Plaintes.jsx'), 'utf8')
    const noms = [...s.matchAll(/actionAdmin\([^,]+,\s*'(\w+)'/g)].map(m => m[1])
    expect(noms.length).toBeGreaterThan(5)
    expect(noms.filter(n => typeof api.plaintes[n] !== 'function')).toEqual([])
  })
})
