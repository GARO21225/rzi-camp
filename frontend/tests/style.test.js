import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import { defauts, REGLES, REGLES_AJOUT, SRC } from './style.mjs'

const fichiers = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? fichiers(path.join(d, e.name)) : /\.(jsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) ? [path.join(d, e.name)] : []))
const lignes = fichiers(SRC).flatMap(p => fs.readFileSync(p, 'utf8').split('\n').map((l, i) => ({ ou: `${path.relative(SRC, p)}:${i + 1}`, l })))
describe("l'application ne doit pas avoir l'air générée, ni ralentir", () => {
  for (const r of REGLES) it(`${r[0]} : aucune occurrence`, () => expect(defauts(lignes, [r])).toEqual([]))
  it('les règles reconnaissent vraiment les défauts', () => {
    const vu = l => defauts([{ ou: 'x', l }], [...REGLES, ...REGLES_AJOUT]).map(x => x.match(/\[(.+?)\]/)[1])
    expect(vu("<b>AI · Conseils</b>")).toEqual(['jargon'])
    expect(vu("background:'linear-gradient(135deg,#1e3a8a,#7c3aed)'")).toEqual(['violet'])
    expect(vu("<p>Chambre libre — prête</p>")).toEqual(['tiret'])
    expect(vu("<i>🦄</i>")).toEqual(['icone'])
    expect(vu("<b>🏠 Accueil</b> <span>🟢</span> {x || '—'}")).toEqual([])
    expect(vu("// AI · commentaire")).toEqual([])
  })
})
