// Parcours d'une personne : pays → aéroport → Guest House → camp → Guest House → aéroport → pays (23/12/2026).
// Les étapes et leur état viennent du serveur (guesthouse/transferts.py) ; ici, seulement les mots et l'ordre d'affichage.
export const ETAPES = {
  vol_arrivee: ['Vol aller', 'avion'], transfert_arrivee: ['Aéroport → Guest House', 'voiture'], guest_arrivee: ['Guest House', 'lit'],
  vers_camp: ['Route vers le camp', 'voiture'], camp: ['Camp', 'camp'], depuis_camp: ['Retour du camp', 'voiture'],
  guest_depart: ['Guest House', 'lit'], transfert_depart: ['Guest House → Aéroport', 'voiture'], vol_depart: ['Vol retour', 'avion'],
}
export const ETATS_ETAPE = { fait: 'Fait', en_cours: 'En cours', prevu: 'Prévu', a_organiser: 'À organiser', vide: 'Non prévu' }
export const ACTIONS_ETAPE = { billet: 'Billet à renseigner', transfert: 'Organiser le transfert', voyage: 'Prévoir le trajet', chambre: 'Prévoir une chambre', hotel: "Indiquer l'hôtel", preciser: "Préciser d'où il vient et où il va" }
/** Nom de l'étape ; à l'hôtel, « Guest House » devient « Hôtel ». */
export const nomEtape = (cle, hotel) => (hotel ? ETAPES[cle][0].replace('Guest House', 'Hôtel') : ETAPES[cle][0])
export const jourCourt = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '')
/** « 24 déc. à 14:30 », « 24 déc. au 26 déc. » ou ''. */
export const quandEtape = e => (!e.date ? '' : e.fin && e.fin !== e.date ? `${jourCourt(e.date)} au ${jourCourt(e.fin)}` : `${jourCourt(e.date)}${e.heure ? ` à ${e.heure}` : ''}`)
/** Où en est la personne : l'étape en cours, sinon la première pas encore faite. */
export const etapeActuelle = etapes => etapes.find(e => e.etat === 'en_cours') || etapes.find(e => e.etat === 'prevu' || e.etat === 'a_organiser') || etapes[etapes.length - 1]
/** Résumé sur téléphone : l'étape actuelle, la suivante, et tout ce qui reste à régler. */
export function resumeEtapes(etapes) {
  const i = etapes.indexOf(etapeActuelle(etapes)), suite = etapes.slice(i + 1).find(e => e.etat !== 'vide')
  return etapes.filter((e, k) => k === i || e === suite || e.action)
}
/** La jauge, comme celle d'un incident : `position` = dernière étape atteinte, `courante` = étape en cours ou prochaine. */
export function avancement(etapes) {
  const position = etapes.reduce((m, e, i) => (['fait', 'en_cours'].includes(e.etat) ? i : m), -1)
  const a = etapeActuelle(etapes), courante = etapes.indexOf(a), n = etapes.length
  const nom = a ? nomEtape(a.cle, a.hotel) : ''
  if (!a || a.etat === 'fait' || a.etat === 'vide') return { position, courante: -1, texte: position >= 0 ? 'Parcours terminé' : '' }
  return { position, courante, texte: a.etat === 'en_cours' ? `Étape ${courante + 1} sur ${n}, en cours : ${nom}` : `Prochaine étape, ${courante + 1} sur ${n} : ${nom}` }
}
/** Une étape dépassée sans rien d'enregistré n'est pas « non prévue » : la personne est déjà plus loin. */
export const etatEtape = (e, i, position) => (e.etat === 'vide' && i < position ? 'Non enregistré' : e.etat === 'a_organiser' && e.action === 'billet' ? 'À renseigner' : ETATS_ETAPE[e.etat])
