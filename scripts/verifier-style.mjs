// Hook de Claude Code après chaque modification de fichier (.claude/settings.json) : refuse, sur les lignes AJOUTÉES d'un écran, ce qui
// donne un air « généré » ou ralentit l'application (règles : frontend/tests/style.mjs). Code 2 = Claude reçoit la liste et corrige.
// À la main : node scripts/verifier-style.mjs [fichier]
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { defauts, REGLES, REGLES_AJOUT } from '../frontend/tests/style.mjs'

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let vise = process.argv[2] || ''
if (!vise && !process.stdin.isTTY) try { vise = JSON.parse(fs.readFileSync(0, 'utf8')).tool_input?.file_path || '' } catch { /* pas d'entrée : tout le travail en cours */ }
const rel = vise ? path.relative(racine, path.resolve(vise)) : 'frontend/src'
if (!rel.startsWith('frontend/src') || (vise && !/\.(jsx?|css)$/.test(rel)) || /\.test\./.test(rel)) process.exit(0)
const git = (...a) => execFileSync('git', ['-C', racine, ...a], { encoding: 'utf8', maxBuffer: 5e7 })
const lignes = []
let fichier = '', n = 0
for (const l of git('diff', '-U0', 'HEAD', '--', rel).split('\n')) {
  if (l.startsWith('+++ ')) fichier = l.slice(6)
  else if (l.startsWith('@@')) n = Number(l.match(/\+(\d+)/)[1])
  else if (l.startsWith('+')) lignes.push({ ou: `${fichier}:${n++}`, l: l.slice(1) })
}
for (const f of git('ls-files', '--others', '--exclude-standard', '--', rel).split('\n').filter(f => /\.(jsx?|css)$/.test(f)))
  fs.readFileSync(path.join(racine, f), 'utf8').split('\n').forEach((l, i) => lignes.push({ ou: `${f}:${i + 1}`, l }))
const trouves = defauts(lignes.filter(x => !/\.test\.|assets\/polices|\.json/.test(x.ou)), [...REGLES, ...REGLES_AJOUT])
if (trouves.length) { console.error(`Style à corriger (${trouves.length}) :\n${trouves.slice(0, 15).join('\n')}`); process.exit(2) }
