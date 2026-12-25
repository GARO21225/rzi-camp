// Recherche dans une liste de lieux groupés, sans tenir compte des accents, des majuscules ni de l'ordre des mots.
export const simple = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export function filtrerLieux(groupes, texte) {
  const mots = simple(texte).split(/\s+/).filter(Boolean)
  if (!mots.length) return groupes.filter(g => g.lieux.length)
  const debut = l => simple(l.nom).startsWith(simple(texte).trim())      // ce qui commence par le texte d'abord
  return groupes.map(g => ({ ...g, lieux: g.lieux.filter(l => { const t = simple(`${g.groupe} ${l.nom} ${l.detail || ''} ${l.cherche || ''}`); return mots.every(m => t.includes(m)) }).sort((a, b) => debut(b) - debut(a)) })).filter(g => g.lieux.length)
}

/** Les fiches du personnel en liste déroulante : expatriés d'abord. Valeur « #12 » = fiche 12 (un nom écrit à la main ne commence pas par #). */
export function groupesPersonnes(personnes) {
  const lieux = l => l.map(p => ({ valeur: `#${p.id}`, nom: `${p.prenom || ''} ${p.nom || ''}`.trim(), detail: p.societe || '', id: p.id }))
  return [{ groupe: 'Expatriés', lieux: lieux(personnes.filter(p => p.est_expatrie)) }, { groupe: 'Autres personnes', lieux: lieux(personnes.filter(p => !p.est_expatrie)) }]
}
/** Coupe une liste groupée aux n premières lignes. */
export function couper(groupes, n) {
  const r = []
  for (const g of groupes) { if (n <= 0) break; r.push({ ...g, lieux: g.lieux.slice(0, n) }); n -= g.lieux.length }
  return r
}
