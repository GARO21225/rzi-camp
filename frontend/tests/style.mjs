// Ce qui donne à l'application un air « généré » ou la ralentit (24/12/2026, Edgar : « pour ne pas qu'on dise que c'est une IA »).
// Une seule liste de règles, utilisée par tests/style.test.js (tout le code) et par scripts/verifier-style.mjs (hook, lignes ajoutées).
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

export const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{23E9}-\u{23FA}\u{231A}\u{231B}]/gu
// Restent en couleur (la couleur est l'information), ou simples caractères de texte
const PERMIS = new Set('🔴🟢🟡🟠🔵🟣🟤⚫⚪🟥🟩🟨🟧🟦🟪⬛⬜★☐☰⛶✎✓✕✗➤')
const plages = [...fs.readFileSync(path.join(SRC, 'assets/polices/icones.css'), 'utf8').match(/unicode-range: ([^;]+)/)[1].matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)].map(m => [parseInt(m[1], 16), parseInt(m[2] || m[1], 16)])
const dansLaPolice = e => plages.some(([a, b]) => e.codePointAt(0) >= a && e.codePointAt(0) <= b)

/** [nom, test(ligne) → vrai si défaut, quoi faire] : aucune occurrence admise. */
export const REGLES = [
  ['icone', l => (l.match(EMOJI) || []).some(e => !PERMIS.has(e) && !dansLaPolice(e)), "signe absent de la police d'icônes, il s'afficherait en emoji coloré : relancer outils/icones/fabriquer.py, ou choisir une icône existante"],
  ['violet', l => /gradient\([^)]*#(7c3aed|8b5cf6|a78bfa|6d28d9|5b21b6|a855f7|6366f1)/i.test(l), 'dégradé violet : utiliser les couleurs Roxgold (#0F2A5C, #33408b, or #C9972B)'],
  ['jargon', l => /\bAI ·|\bIA ·|Powered by|propulsé par l'IA|Flight Board|Flow Map|>LIVE\b|Command Center<|['"`>]\s*[✦✨]/i.test(l), 'étiquette pseudo-technique ou décorative : dire simplement ce que montre le bloc, en français'],
  ['transition', l => /transition:\s*['"`]?\s*all\b/.test(l), 'transition: all : nommer les propriétés (transform, opacity…)'],
  ['mise-en-page', l => /transition:\s*['"`]?[^'"`;]*\b(width|height|top|left|margin|padding)\b/.test(l), 'animation qui recalcule la mise en page : transform, opacity ou clip-path'],
]
/** Seulement sur les lignes AJOUTÉES (hook) : l'existant est toléré, rien de nouveau. */
export const REGLES_AJOUT = [
  ['tiret', l => /['"`>][^'"`<>]*[a-zàâéèêîôûç)] — [a-zàâéèêîôûç(][^'"`<>]*['"`<]/i.test(l), 'tiret long dans un texte affiché : deux phrases, une virgule ou deux-points'],
  ['flou', l => /blur\((9|[1-9]\d)/.test(l), 'flou de plus de 8 px : coûteux sur téléphone'],
]
const estCommentaire = l => /^\s*(\/\/|\/?\*|\{\/\*)/.test(l)
export const defauts = (lignes, regles) => lignes.flatMap(({ ou, l }) => (estCommentaire(l) ? [] : regles.filter(([, t]) => t(l)).map(([nom, , quoi]) => `${ou} [${nom}] ${quoi}\n    ${l.trim().slice(0, 110)}`)))
