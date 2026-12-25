// Application bilingue français / anglais.
//
// Le français reste la langue du code. En anglais, un traducteur parcourt
// le texte AFFICHÉ (nœuds texte, placeholder, title, aria-label) et le
// remplace grâce au dictionnaire en.json (clé = texte français exact).
// Ainsi toutes les pages, toasts et fenêtres sont couverts sans réécrire
// chaque composant ; React continue de gérer le DOM (on ne remplace jamais
// un nœud, on change seulement sa valeur, et on garde l'original pour
// revenir au français). Un texte absent du dictionnaire reste en français.
//
// Nouveau texte dans le code : l'ajouter à en.json (même clé que le texte
// français affiché), ou utiliser t('…') pour un texte construit en JS.

const CLE = 'rzc_lang'
const ATTRS = ['placeholder', 'title', 'aria-label']
const IGNORER = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT'])
const norm = (s) => s.replace(/\s+/g, ' ').trim()

// Dictionnaire chargé à la demande (chunk séparé) : un utilisateur en
// français ne télécharge jamais les ~3 700 traductions.
const D = new Map()

// Phrases à trous (25/12/2026, Guest House) : « Les articles doivent être remis par §. ». § = un nom, un nombre, une date ;
// en anglais § reprend le trou suivant, §2 le deuxième. Les plus précises d'abord. `repere` : le plus long morceau fixe,
// cherché avant l'expression régulière (des centaines de phrases, un texte affiché n'en concerne qu'une).
let PHRASES = []
const MEMOIRE = new Map()
export function phrases(entrees) {
  return entrees.filter(([fr, en]) => en && fr.includes('§')).map(([fr, en]) => {
    const fixes = norm(fr).split('§'), poids = fixes.join('').length
    return { en, poids, repere: fixes.reduce((a, b) => (b.trim().length > a.length ? b.trim() : a), ''),
      // Trou collé à un mot (« objet§ ») : un « s », ou la suite de la phrase ; jamais d'autres lettres (« commande§ » ≠ « commander »)
      re: new RegExp(`^${fixes.map((x, i) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (i === fixes.length - 1 ? '' : /[a-zà-ÿ]$/i.test(x) ? '([sx]?(?![a-zà-ÿ])[^\\n]*?)' : '([^\\n]*?)')).join('')}$`) }
  }).sort((a, b) => b.poids - a.poids)
}
export function traduirePhrase(n, liste, mot = x => x) {
  for (const p of liste) {
    if (!n.includes(p.repere)) continue
    const m = p.re.exec(n)
    if (!m) continue
    let i = 0
    return p.en.replace(/§(\d?)/g, (_, k) => { const x = m[k ? Number(k) : ++i] || ''; return x ? x.replace(x.trim(), () => mot(x.trim())) : '' })
  }
  return null
}
let chargement = null
function chargerDico() {
  if (!chargement) chargement = import('./en.json').then((m) => {
    const entrees = Object.entries(m.default || m)
    for (const [fr, en] of entrees) if (en && !fr.includes('§')) D.set(norm(fr), en)
    PHRASES = phrases(entrees)
    MEMOIRE.clear()
    // Variantes sans ponctuation de bord (« Passer le quiz ( » → « Passer le quiz ») :
    // permet de traduire les morceaux d'un texte construit avec un nombre.
    const bord = /^[\s(:·—–\-"«»,.]+|[\s(:·—–\-"«»,.)]+$/g
    for (const [fr, en] of entrees) {
      if (fr.includes('§')) continue
      const f = norm(fr).replace(bord, ''), e = (en || '').replace(bord, '')
      if (f && e && f.length > 2 && !D.has(f)) D.set(f, e)
    }
  }).catch(() => { chargement = null })
  return chargement
}

let langue = 'fr'
try { langue = localStorage.getItem(CLE) === 'en' ? 'en' : 'fr' } catch { /* ignore */ }

export const getLangue = () => langue

/** Résolue quand la langue choisie est prête à l'affichage (dictionnaire chargé en anglais). */
export const i18nPret = () => (langue === 'en' ? chargerDico().then(() => {}, () => {}) : Promise.resolve())

/** Traduction d'un texte construit en JS (même dictionnaire). */
export function t(fr) {
  if (langue !== 'en' || fr == null) return fr
  return traduireTexte(String(fr)) ?? fr
}

// Texte complet, puis morceaux autour des nombres et séparateurs usuels
// (« 3 convoi(s) actif(s) », « Convoi R-A1 · Planifié », « Total : 12 »).
const SEP = /(\s*(?:\d[\d\s.,:/h]*|·|—|–|\||:|\/|\(|\)|→|«|»|\+)\s*)/
const NOMS_JOURS = { lundi: 'Monday', mardi: 'Tuesday', mercredi: 'Wednesday', jeudi: 'Thursday', vendredi: 'Friday', samedi: 'Saturday', dimanche: 'Sunday' }
const jours = (s) => s.replace(/\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/g, (j) => NOMS_JOURS[j]).replace(/ et /g, ' and ')
const SENS = { Aller: 'Outbound', Retour: 'Return', Return: 'Return', Outbound: 'Outbound' }

// Phrases qui contiennent un nom propre (messages du serveur, par ex. au scan
// du restaurant) : le dictionnaire ne peut pas les connaître mot pour mot.
const MOTIFS = [
  [/^(.+) a déjà pris ce repas aujourd'hui$/, '$1 has already had this meal today'],
  [/^Personnel non trouvé: \[(.*)\]$/, 'Staff member not found: [$1]'],
  [/^Chambre (\S+)$/, 'Room $1'],
  [/^chambre (.+)$/, 'room $1'],
  [/^Médecins (.+)$/, 'Doctors $1'],
  [/^Infirmiers (.+)$/, 'Nurses $1'],
  [/^Départ prévu le (.+?)( à (.+?))?( · RDV (.+))?$/, (m, d, _a, h, _b, r) => `Departure scheduled on ${d}${h ? ` at ${h}` : ''}${r ? ` · Meeting point ${r}` : ''}`],
  [/^Le bus arrive à (.+) vers (.+)$/, 'The bus reaches $1 around $2'],
  [/^Le bus vient vous chercher à (.+)$/, 'The bus is coming to pick you up at $1'],
  [/^Vous êtes arrivé à (.+)$/, 'You have arrived at $1'],
  // Jours de circulation d'un trajet (utils/itineraires.js et voyages/models.py)
  [/^(?:(Aller|Retour|Return|Outbound) ?: ?)?(?:Ce trajet|Le trajet (.+?)) circule le (.+) uniquement \((?:le )?(.+) est un (.+)\)\.$/,
    (m, sens, trajet, js, date, j) => `${sens ? SENS[sens] + ': ' : ''}${trajet ? `The ${trajet} route` : 'This route'} only runs on ${jours(js)} (${date} is a ${jours(j)}).`],
  // Notifications de décision sur une demande (residences/views.py)
  [/^✅ Votre demande a été validée\.\s*(.*)$/, (m, c) => `✅ Your request has been approved.${c ? ' ' + c : ''}`],
  [/^❌ Votre demande a été rejetée\.\s*Motif ?: ?(.*)$/, '❌ Your request has been rejected. Reason: $1'],
  [/^Retour au camp — planifié automatiquement au départ du (.+)$/, 'Back to camp — planned automatically on departure of $1'],
  // Compteurs avec « (s) » (le découpage du traducteur coupe sur les parenthèses)
  [/^(✅ )?(\d+) appareil\(s\) énergivore\(s\) déclaré\(s\)$/, '$1$2 power-hungry appliance(s) declared'],
  [/^(\d+) appareil\(s\) déclaré\(s\)( → Continuer)?$/, (m, n, c) => `${n} appliance(s) declared${c ? ' → Continue' : ''}`],
]

function traduireTexte(brut) {
  if (MEMOIRE.has(brut)) return MEMOIRE.get(brut)
  const res = calculer(brut)
  if (MEMOIRE.size > 5000) MEMOIRE.clear()
  if (D.size) MEMOIRE.set(brut, res)
  return res
}
// Contenu d'un trou : une valeur connue (« drap », « Étage 2 ») est traduite, un nom propre reste tel quel
const trou = (x) => D.get(x) ?? (x.length > 3 && x.length < 200 ? calculer(x) : null) ?? x

function calculer(brut) {
  const n = norm(brut)
  if (!n) return null
  const direct = D.get(n)
  if (direct) return entourer(brut, direct)
  for (const [re, en] of MOTIFS) if (re.test(n)) return entourer(brut, n.replace(re, en))
  // Message sur plusieurs lignes (notifications) : ligne par ligne
  if (/\S\s*\n\s*\S/.test(brut)) {
    const l = brut.split('\n'), tr = l.map(x => (x.trim() ? calculer(x) : null))
    if (tr.some(Boolean)) return l.map((x, i) => tr[i] ?? x).join('\n')
  }
  if (n.length > 600) return null
  const phrase = traduirePhrase(n, PHRASES, trou)
  if (phrase) return entourer(brut, phrase)
  const morceaux = n.split(SEP)
  if (morceaux.length < 2) return null
  let change = false
  const res = morceaux.map(m => {
    const k = m.trim()
    if (!k || SEP.test(m) && !/[A-Za-zÀ-ÿ]{2}/.test(k)) return m
    const tr = D.get(k)
    if (tr) { change = true; return m.replace(k, tr) }
    return m
  }).join('')
  return change ? entourer(brut, res) : null
}
// Garde les espaces de début/fin du nœud d'origine (« {n} convoi(s) »)
const entourer = (brut, txt) => (brut.match(/^\s*/)[0]) + txt + (brut.match(/\s*$/)[0])

function ignore(el) {
  for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
    if (IGNORER.has(e.tagName) || e.isContentEditable || e.getAttribute('translate') === 'no' || e.classList?.contains('notranslate')) return true
  }
  return false
}

// Mot à double sens : `data-trad="stock"` sur un écran choisit « stock|Entrée » (Stock in) avant « Entrée » (Starter, repas)
const selonContexte = (el, v) => {
  const c = el?.closest?.('[data-trad]')?.getAttribute('data-trad'), tr = c && D.get(`${c}|${norm(v)}`)
  return tr ? entourer(v, tr) : traduireTexte(v)
}

function traiterTexte(node) {
  const rec = node.__rzcI18n
  const val = node.nodeValue
  if (rec && val === rec.a) return              // déjà traduit par nous
  if (!val || !/[A-Za-zÀ-ÿ]/.test(val)) return
  if (ignore(node.parentElement)) return
  const tr = selonContexte(node.parentElement, val)
  if (tr && tr !== val) { node.__rzcI18n = { o: val, a: tr }; node.nodeValue = tr }
  else if (rec) delete node.__rzcI18n
}

function traiterAttributs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (!v) continue
    const rec = el.__rzcI18nA?.[a]
    if (rec && v === rec.a) continue
    const tr = selonContexte(el, v)
    if (tr && tr !== v) {
      el.__rzcI18nA = { ...(el.__rzcI18nA || {}), [a]: { o: v, a: tr } }
      el.setAttribute(a, tr)
    }
  }
}

function parcourir(racine) {
  if (!racine) return
  if (racine.nodeType === 3) return traiterTexte(racine)
  // Zone de saisie (textarea) : jamais son contenu, mais son texte d'aide (placeholder) oui
  if (racine.nodeType === 1 && racine.tagName === 'TEXTAREA') return traiterAttributs(racine)
  if (racine.nodeType !== 1 || ignore(racine)) return
  traiterAttributs(racine)
  const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let n
  while ((n = w.nextNode())) {
    if (n.nodeType === 3) traiterTexte(n)
    else if (!IGNORER.has(n.tagName) || n.tagName === 'TEXTAREA') traiterAttributs(n)
  }
}

function restaurer(racine) {
  const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let n
  while ((n = w.nextNode())) {
    if (n.nodeType === 3 && n.__rzcI18n) {
      if (n.nodeValue === n.__rzcI18n.a) n.nodeValue = n.__rzcI18n.o
      delete n.__rzcI18n
    } else if (n.nodeType === 1 && n.__rzcI18nA) {
      for (const [a, r] of Object.entries(n.__rzcI18nA)) if (n.getAttribute(a) === r.a) n.setAttribute(a, r.o)
      delete n.__rzcI18nA
    }
  }
}

let observateur = null
let titreOrig = null
function traduireTitre() {
  if (langue !== 'en') return
  const tr = traduireTexte(document.title)
  if (tr && tr !== document.title) { titreOrig = document.title; document.title = tr }
}

function demarrer() {
  if (observateur || typeof MutationObserver === 'undefined') return
  observateur = new MutationObserver((muts) => {
    if (langue !== 'en') return
    for (const m of muts) {
      if (m.type === 'characterData') traiterTexte(m.target)
      else if (m.type === 'attributes') traiterAttributs(m.target)
      else m.addedNodes.forEach(parcourir)
    }
  })
  observateur.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
  const titre = document.querySelector('title')
  if (titre) new MutationObserver(traduireTitre).observe(titre, { childList: true, characterData: true, subtree: true })
}

// Dates : toLocaleDateString('fr-FR') → format anglais quand l'anglais est actif
;['toLocaleDateString', 'toLocaleString', 'toLocaleTimeString'].forEach((m) => {
  const orig = Date.prototype[m]
  Date.prototype[m] = function (loc, opts) {
    if (langue === 'en' && (loc == null || /^fr/i.test(String(loc)))) loc = 'en-GB'
    return orig.call(this, loc, opts)
  }
})

/** À appeler une fois au démarrage (main.jsx). */
export function initI18n() {
  document.documentElement.lang = langue
  const lancer = () => {
    demarrer()
    if (langue === 'en') chargerDico().then(() => { if (langue === 'en') { parcourir(document.body); traduireTitre() } })
  }
  if (document.body) lancer(); else document.addEventListener('DOMContentLoaded', lancer)
}

/** Change la langue tout de suite (sans recharger la page). */
export function setLangue(l) {
  l = l === 'en' ? 'en' : 'fr'
  if (l === langue) return
  langue = l
  try { localStorage.setItem(CLE, l) } catch { /* ignore */ }
  document.documentElement.lang = l
  if (l === 'en') chargerDico().then(() => { if (langue === 'en') { parcourir(document.body); traduireTitre() } })
  else { restaurer(document.body); if (titreOrig) document.title = titreOrig }
  window.dispatchEvent(new CustomEvent('rzc-langue', { detail: l }))
}
