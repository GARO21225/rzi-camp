// Recherche dans une liste de lieux groupés, sans tenir compte des accents, des majuscules ni de l'ordre des mots.
const simple = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export function filtrerLieux(groupes, texte) {
  const mots = simple(texte).split(/\s+/).filter(Boolean)
  if (!mots.length) return groupes.filter(g => g.lieux.length)
  return groupes.map(g => ({ ...g, lieux: g.lieux.filter(l => { const t = simple(`${g.groupe} ${l.nom}`); return mots.every(m => t.includes(m)) }) })).filter(g => g.lieux.length)
}
