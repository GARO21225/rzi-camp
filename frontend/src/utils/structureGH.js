// Construire la Guest House : étages, appartements, pièces (24/12/2026). Calculs seuls, testés.

/** Codes proposés pour n appartements d'un étage : la suite de ceux de l'étage (A12 → A13), sinon A01, A11, A21…
 *  Une simple proposition, modifiable. pris : tous les codes existants, tous bâtiments confondus. */
export function proposerCodes(numero, deLEtage, pris, n) {
  const occupes = new Set(pris.map(c => c.toUpperCase())), codes = []
  const derniers = deLEtage.map(c => /^(.*?)(\d+)$/.exec(c)).filter(Boolean).sort((a, b) => Number(a[2]) - Number(b[2]))
  const d = derniers[derniers.length - 1]
  const prefixe = d ? d[1] : numero < 0 ? `S${-numero}` : 'A'
  let i = d ? Number(d[2]) + 1 : numero < 0 ? 1 : numero * 10 + 1
  const chiffres = d ? d[2].length : 2
  while (codes.length < n) {
    const c = `${prefixe}${String(i).padStart(chiffres, '0')}`
    if (!occupes.has(c.toUpperCase())) codes.push(c)
    i += 1
  }
  return codes
}

/** « 2 chambres, 1 salon » à partir des pièces, dans l'ordre des types. */
export function resumePieces(pieces, types) {
  const nb = {}
  pieces.forEach(p => { nb[p.type_piece] = (nb[p.type_piece] || 0) + 1 })
  return texteCompte(nb, types)
}
export function texteCompte(nb, types) {
  return types.filter(t => nb[t.id] > 0).map(t => `${nb[t.id]} ${pluriel(t.label.toLowerCase(), nb[t.id])}`).join(', ')
}
// « salles de bains », « bureaux » : seul le premier mot prend la marque du pluriel
export const pluriel = (mot, n) => (n < 2 ? mot : mot.replace(/^\S+/, m => (/[sxz]$/.test(m) ? m : /(eau|au|eu)$/.test(m) ? `${m}x` : `${m}s`)))

/** Composition du dernier appartement saisi : point de départ proposé pour le suivant. */
export function dernierModele(appartements, pieces) {
  const a = [...appartements].filter(x => x.actif).sort((x, y) => y.id - x.id).find(x => pieces.some(p => p.appartement === x.id && p.actif))
  const nb = {}
  if (a) pieces.filter(p => p.appartement === a.id && p.actif).forEach(p => { nb[p.type_piece] = (nb[p.type_piece] || 0) + 1 })
  return { code: a?.code || '', nb }
}
