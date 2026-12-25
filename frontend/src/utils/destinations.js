// Liste du champ « Destination (ville ou pays) » : villes de Côte d'Ivoire, villes du monde, pays. On peut toujours écrire autre chose.
// `cherche` : autres mots qui trouvent la ligne (nom anglais du pays), jamais affichés.
import { PAYS, VILLES_CI } from '../data/destinations'

export function groupesDestinations(vol) {
  const ci = { groupe: "Côte d'Ivoire", lieux: VILLES_CI.map(v => ({ valeur: v, nom: v })) }
  const monde = [
    { groupe: 'Villes du monde', lieux: PAYS.flatMap(([fr, en, villes]) => villes.map(v => ({ valeur: v === fr ? v : `${v} (${fr})`, nom: v, detail: v === fr ? '' : fr, cherche: en }))).sort((a, b) => a.nom.localeCompare(b.nom, 'fr')) },
    { groupe: 'Pays', lieux: PAYS.map(([fr, en]) => ({ valeur: fr, nom: fr, cherche: en })) },
  ]
  return vol ? [...monde, ci] : [ci, ...monde]
}
