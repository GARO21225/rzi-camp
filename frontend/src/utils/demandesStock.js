// Avancement d'une demande de sortie : où elle en est, qui doit agir, quand le stock baisse (25/12/2026, Edgar :
// « on dit validation, je ne vois rien »). Les noms viennent du serveur (demandes_stock.attend).
const noms = l => (l.length > 1 ? `${l.slice(0, -1).join(', ')} ou ${l[l.length - 1]}` : l[0])

/** [{ nom, etat: 'fait' | 'en_cours' | 'vide' }] ; vide si la demande est rejetée ou annulée. */
export function etapesSortie(d) {
  const n = { brouillon: 0, en_attente: 1, validee: 2, en_preparation: 2, partielle: 2, delivree: d.recue_le ? 4 : 3 }[d.statut]
  if (n === undefined) return []
  return ['Demande', 'Validation', 'Remise', 'Réception'].map((nom, i) => ({ nom, etat: i < n ? 'fait' : i === n ? 'en_cours' : 'vide' }))
}

/** « En attente de validation par Awa Koné ou un Super Admin. » ; '' si personne n'est attendu. */
export function quiDoitAgir(attend) {
  if (!attend) return ''
  const qui = [...attend.par, ...(attend.super_admin ? ['un Super Admin'] : [])]
  const verbe = attend.etape === 'validation' ? 'valider cette demande' : 'remettre les articles'
  if (!qui.length) return `Personne d'autre que vous ne peut ${verbe}. Le Super Admin doit donner cette fonction à une autre personne : Paramétrage, Guest House · Warehouse.`
  return attend.etape === 'validation' ? `En attente de validation par ${noms(qui)}.` : `Les articles doivent être remis par ${noms(qui)}.`
}

/** Effet sur le stock, en clair. */
export function effetStock(d) {
  if (d.genre !== 'sortie' || ['rejetee', 'annulee'].includes(d.statut)) return ''
  if (d.statut === 'delivree') return 'Le stock a été déduit à la remise.'
  if (d.statut === 'partielle') return 'Le stock est déduit de ce qui a été remis. Le reste le sera à sa remise.'
  return "Le stock n'a pas encore baissé : il sera déduit tout seul quand les articles seront remis."
}
