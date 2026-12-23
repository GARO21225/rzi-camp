// Calculs de l'entrepôt Guest House (23/12/2026) : uniquement à partir des mouvements et prix saisis.
/** Disponible = stock compté + pièces suivies à l'unité (linge, équipements…) présentes en magasin, sans ce qui est périmé ou isolé. */
export const disponible = a => a.stock - (a.inutilisable || 0) + (a.suivis?.disponibles || 0)
export const etatArticle = a => (!a.actif ? 'retire' : disponible(a) <= 0 ? 'epuise' : a.stock_bas ? 'bas' : 'ok')
/** Sous le seuil (ou épuisé), même en comptant ce qui est déjà en commande. */
export const aCommander = articles => articles.filter(a => ['epuise', 'bas'].includes(etatArticle(a)) && !(a.en_commande > 0 && disponible(a) + a.en_commande > (a.seuil_alerte || 0)))
/** Quantité pour atteindre le stock cible SAISI dans la fiche ; null si aucune cible : on ne propose rien. */
export const pourCible = a => { const n = arrondi((a.stock_cible || 0) - disponible(a) - (a.en_commande || 0)); return a.stock_cible > 0 && n > 0 ? (a.fractionnable ? n : Math.ceil(n)) : null }
/** Montant d'une ligne de commande : quantité × prix saisis, ou null. */
export const montantLigne = (q, prix) => { const n = enNombre(q), p = enNombre(prix); return n > 0 && p > 0 ? Math.round(n * p * 100) / 100 : null }

/** « 49 rouleaux », « 1 rouleau », « 3 kg » : pluriel des unités écrites en toutes lettres. */
export const unite = (n, u) => (Math.abs(n) < 2 || !u || u.length <= 3 || /[^a-zà-ÿ]/i.test(u) || /[sxz]$/i.test(u) ? u || '' : /eau$/i.test(u) ? `${u}x` : `${u}s`)

/** Ligne d'une réception en cours de saisie : ce qui entre, ce qui reste attendu, ou l'erreur à montrer. Mêmes règles que le serveur. */
export function controleReception(ligne, s) {
  const recue = String(s.recue).trim() === '' ? 0 : enNombre(s.recue), refusee = String(s.refusee).trim() === '' ? 0 : enNombre(s.refusee)
  if (recue === null || refusee === null || (!ligne.fractionnable && !(Number.isInteger(recue) && Number.isInteger(refusee)))) return { erreur: ligne.fractionnable ? 'Quantité invalide.' : 'Indiquez un nombre entier.' }
  if (refusee > recue) return { erreur: 'La quantité refusée dépasse la quantité arrivée.' }
  const acceptee = arrondi(recue - refusee), trop = Math.max(0, arrondi(acceptee - ligne.reste))
  const erreur = refusee > 0 && !s.motif_refus.trim() ? 'Indiquez pourquoi une partie est refusée.' : trop > 0 && !s.raison_ecart.trim() ? 'Expliquez pourquoi vous gardez plus que prévu, ou refusez ce qui est en trop.' : ''
  return { recue, refusee, acceptee, trop, reste: Math.max(0, arrondi(ligne.reste - acceptee)), erreur }
}

/** Valeur au coût moyen pondéré (calculé par le serveur) ; les articles sans aucun prix sont comptés à part, jamais estimés. */
export function valeurStock(articles) {
  const l = articles.filter(a => a.actif && a.stock > 0)
  return { total: l.reduce((n, a) => n + (a.valeur ?? 0), 0), sansPrix: l.filter(a => a.valeur == null).length }
}

/** Jours de stock restants au rythme des sorties des 30 derniers jours (null si aucune sortie). */
export const autonomie = a => (a.sorties_30j > 0 && a.stock > 0 ? Math.floor(a.stock / (a.sorties_30j / 30)) : null)

const arrondi = n => Math.round(n * 1000) / 1000
/** « 2,5 » ou « 2.5 » → 2.5 (3 décimales au plus), null si illisible ou négatif. */
export function enNombre(v) {
  const t = String(v ?? '').replace(/\s/g, '').replace(',', '.')
  return /^\d+(\.\d{1,3})?$/.test(t) ? Number(t) : null
}

/** Clé d'une saisie : la même saisie envoyée deux fois n'est comptée qu'une fois par le serveur. */
export const nouvelleCle = () => `${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint32Array(3)), x => x.toString(36)).join('')}`

/** « 10 » cartons de 24 → 240, ou null si la saisie est impossible (même règle que le serveur). */
export function convertir(article, conditionnement, nb) {
  const n = enNombre(nb)
  if (!article || !conditionnement || !n) return null
  const brut = n * conditionnement.quantite, q = arrondi(brut)
  return Math.abs(brut - q) < 1e-9 && (article.fractionnable || Number.isInteger(q)) ? q : null
}

/** 250 bouteilles, cartons de 24 → « 10 cartons + 10 bouteilles » ; vide si moins d'un conditionnement. */
export function enConditionnement(quantite, article) {
  const c = [...(article.conditionnements || [])].sort((a, b) => b.quantite - a.quantite).find(x => x.quantite <= quantite)
  if (!c) return ''
  const n = Math.floor(arrondi(quantite / c.quantite)), r = arrondi(quantite - n * c.quantite), fr = x => x.toLocaleString('fr-FR')
  return `${fr(n)} ${unite(n, c.nom)}${r ? ` + ${fr(r)} ${unite(r, article.unite)}` : ''}`
}

/** Quantité de l'article dans un emplacement. */
export const dans = (article, emplacement) => article?.emplacements?.find(e => e.id === Number(emplacement))?.quantite || 0

/** Quantité saisie acceptable pour cet article (0 seulement pour un comptage), même règle que le serveur. */
export function quantiteValable(article, genre, quantite) {
  const q = enNombre(quantite)
  return !!article && q !== null && (article.fractionnable || Number.isInteger(q)) && (q > 0 || genre === 'correction')
}

/** Stock après un mouvement en cours de saisie, ou null si la saisie est impossible (même règle que le serveur). */
export function stockApres(article, type, quantite) {
  if (!article || String(quantite).trim() === '') return null
  const q = enNombre(quantite)
  if (q === null || (!article.fractionnable && !Number.isInteger(q)) || (q === 0 && type !== 'correction')) return null
  if (type === 'correction') return q
  const n = arrondi(type === 'entree' ? article.stock + q : article.stock - q)
  return n < 0 ? null : n
}

/** Points [temps, stock] d'un article, du plus ancien au plus récent, prolongés jusqu'à maintenant. */
export function courbeStock(mouvements, maintenant = Date.now()) {
  const l = [...mouvements].sort((a, b) => new Date(a.date) - new Date(b.date) || a.id - b.id)
  if (!l.length) return []
  const p = [[+new Date(l[0].date), l[0].stock_avant], ...l.map(m => [+new Date(m.date), m.stock_apres])]
  return [...p, [maintenant, p[p.length - 1][1]]]
}
