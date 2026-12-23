// Planning des chambres : placement des séjours sur les jours affichés (testé). Dates « AAAA-MM-JJ », sans fuseau horaire.
import { ajouterJours } from './occupationGH'

export const ecartJours = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000)
export const joursDe = (du, nb) => Array.from({ length: nb }, (_, i) => ajouterJours(du, i))

/** Où dessiner un séjour, en jours depuis `du`. On arrive et on repart vers midi : deux séjours qui se suivent ne se chevauchent pas.
 *  Sans date de départ, ou départ dépassé et pas confirmé : la personne est encore là. */
export function barre(s, du, nb) {
  const a = ecartJours(du, s.date_arrivee) + 0.5
  const b = !s.fin ? nb : ecartJours(du, s.fin) + (s.retard === 'depart' ? 1 : 0.5)
  const debut = Math.max(a, 0), fin = Math.min(Math.max(b, a + 0.5), nb)
  return fin <= debut ? null : { debut, fin, avant: a < 0, apres: !s.fin || b > nb }
}
/** La chambre est-elle prise pour la nuit du jour `j` ? */
export const priseLaNuit = (s, j) => s.date_arrivee <= j && (!s.fin || j < s.fin || (s.retard === 'depart' && j === s.fin))

/** Chambres libres chaque nuit. Une chambre indisponible aujourd'hui n'est jamais comptée libre : on ne sait pas jusqu'à quand. */
export function libresParNuit(chambres, sejours, jours) {
  const bonnes = new Set(chambres.filter(c => !c.indisponible).map(c => c.id))
  return jours.map(j => bonnes.size - new Set(sejours.filter(s => bonnes.has(s.piece) && priseLaNuit(s, j)).map(s => s.piece)).size)
}
/** [{ mois, nb }] pour l'en-tête. */
export function moisDe(jours) {
  const out = []
  for (const j of jours) {
    const mois = new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase())
    if (out.at(-1)?.mois === mois) out.at(-1).nb += 1
    else out.push({ mois, nb: 1 })
  }
  return out
}
