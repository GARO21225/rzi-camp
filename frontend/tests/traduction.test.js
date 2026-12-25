// Un écran de la Guest House affiche ses textes en anglais (25/12/2026, Edgar : « seuls les boutons des menus sont traduits »).
import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import { parse } from '@babel/parser'

const SRC = path.resolve(__dirname, '../src')
const norm = s => s.replace(/\s+/g, ' ').trim(), bord = /^[\s(:·—–\-"«»,.]+|[\s(:·—–\-"«»,.)]+$/g
const dico = JSON.parse(fs.readFileSync(path.join(SRC, 'i18n/en.json'), 'utf8')), connus = new Set()
for (const k of Object.keys(dico)) { connus.add(norm(k)); connus.add(norm(k).replace(bord, '')) }
const fichiers = [...fs.readdirSync(path.join(SRC, 'components/guesthouse')).filter(f => f.endsWith('.jsx')).map(f => `components/guesthouse/${f}`),
  ...fs.readdirSync(path.join(SRC, 'pages')).filter(f => /(GuestHouse|Planning|Expatries|Parcours|Hotels|Notifications)\.jsx$/.test(f)).map(f => `pages/${f}`)]
const AFFICHES = new Set(['label', 'titre', 'sous', 'placeholder', 'title', 'aria-label', 'alt'])

function manquants(f) {
  const out = [], voir = s => { s = norm(s); if (/[A-Za-zÀ-ÿ]{3}/.test(s) && (/\s/.test(s) || /[À-ÿ]/.test(s)) && !connus.has(s) && !connus.has(s.replace(bord, ''))) out.push(`${f} : ${s}`) }
  const lire = n => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) { n.forEach(lire); return }
    if (n.type === 'JSXText') voir(n.value)
    if (n.type === 'JSXAttribute' && AFFICHES.has(n.name.name) && n.value?.type === 'StringLiteral') voir(n.value.value)
    for (const k in n) if (k !== 'loc') lire(n[k])
  }
  lire(parse(fs.readFileSync(path.join(SRC, f), 'utf8'), { sourceType: 'module', plugins: ['jsx'] }).program)
  return out
}
describe('anglais', () => {
  it('tous les textes des écrans Guest House sont dans i18n/en.json', () => { expect(fichiers.flatMap(manquants)).toEqual([]) })
})
