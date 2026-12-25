// Prévision d'occupation de la Guest House, calculée UNIQUEMENT sur les séjours enregistrés (23/12/2026).
// Dates en « AAAA-MM-JJ » : comparées comme du texte, sans fuseau horaire.
export const ajouterJours = (jour, n) => {
  const d = new Date(`${jour}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Date du jour de l'appareil, « AAAA-MM-JJ ». */
export const jourLocal = (d = new Date()) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

/** Séjour sans date de départ, ou dont la date est passée sans départ confirmé : la personne est encore là. */
export const departInconnu = (r, aujourdhui) => !r.date_depart || r.date_depart < aujourdhui

/** Personne qui dort dans la chambre ce jour (arrivée confirmée, ou date d'arrivée atteinte sans départ confirmé). */
export const occupantDuJour = (piece, jour) => (piece.occupants || []).find(o => o.statut === 'en_cours' || o.date_arrivee <= jour) || null

/** État affiché d'une chambre, le même partout (plan du tableau de bord, vue 3D, taux) : quelqu'un y dort = occupée,
 *  même en panne ; date de départ dépassée = « verifier » (chambre bloquée jusqu'à confirmation). */
export function etatChambre(piece, jour) {
  const o = occupantDuJour(piece, jour)
  if (o) return o.date_depart && o.date_depart < jour ? 'verifier' : 'occupe'
  return ['reserve', 'disponible'].includes(piece.etat_affiche) ? piece.etat_affiche : 'indisponible'
}

/** Pour chaque jour : personnes logées la nuit, arrivées et départs du jour. */
export function previsions(residents, aujourdhui, nbJours) {
  return Array.from({ length: nbJours }, (_, i) => {
    const jour = ajouterJours(aujourdhui, i)
    return {
      jour,
      loges: residents.filter(r => r.date_arrivee <= jour && (departInconnu(r, aujourdhui) || jour < r.date_depart)).length,
      arrivees: residents.filter(r => r.date_arrivee === jour),
      departs: residents.filter(r => r.date_depart === jour),
    }
  })
}

export const VERS = [['aeroport', 'Aéroport'], ['camp', 'Camp'], ['autre', 'Autre']]
/** « 14:30 → Aéroport » : heure et direction du départ, si elles sont connues. */
export const suiteDepart = r => [r.heure_depart, r.vers && `→ ${VERS.find(([k]) => k === r.vers)?.[1] || ''}`].filter(Boolean).join(' ')
const plus = (jour, n) => { const d = new Date(`${jour}T12:00:00`); d.setDate(d.getDate() + n); return jourLocal(d) }
const ORDRE = { ecart: 0, depart: 0, sansdate: 0, destination: 0, transfert: 1, bientot: 1, arrivee: 1, preparer: 2, loger: 3, voyage: 4, stock: 5 }

/** File « À faire » : départs et arrivées à confirmer (prévus aujourd'hui ou avant), puis le reste par date. */
export function aFaire(tableau, residents, aujourdhui, demandesStock = []) {
  const l = [
    // La demande a changé, pas la chambre : à décider avant de préparer pour rien
    ...(tableau?.ecarts || []).map(e => ({ cle: `e${e.sejour}`, genre: 'ecart', retard: true, date: e.date, tri: aujourdhui, nom: e.nom, lieu: e.hotel ? e.lieu : `chambre ${e.lieu}`, ref: e })),
    // Parti sans qu'on sache où : la réponse ouvre son voyage
    ...(tableau?.departs_a_preciser || []).map(r => ({ cle: `o${r.id}`, genre: 'destination', date: r.date_depart, tri: aujourdhui, nom: r.occupant, lieu: r.chambre, ref: r })),
    // Transit : savoir à l'avance quand la personne repart
    ...residents.filter(r => r.type_resident === 'transitoire' && !r.date_depart).map(r => ({ cle: `x${r.id}`, genre: 'sansdate', date: aujourdhui, nom: r.occupant, lieu: r.chambre || r.appartement, ref: r })),
    ...residents.filter(r => r.statut === 'en_cours' && r.date_depart > aujourdhui && r.date_depart <= plus(aujourdhui, 2)).map(r => ({ cle: `b${r.id}`, genre: 'bientot', date: r.date_depart, nom: r.occupant, lieu: r.chambre || r.appartement, ref: r })),
    ...residents.filter(r => r.date_depart && r.date_depart <= aujourdhui).map(r => ({ cle: `d${r.id}`, genre: 'depart', retard: r.date_depart < aujourdhui, date: r.date_depart, nom: r.occupant, lieu: r.chambre || r.appartement, ref: r })),
    ...residents.filter(r => r.statut === 'prevue' && r.date_arrivee <= aujourdhui && !(r.date_depart && r.date_depart <= aujourdhui))
      .map(r => ({ cle: `a${r.id}`, genre: 'arrivee', retard: r.date_arrivee < aujourdhui, date: r.date_arrivee, nom: r.occupant, lieu: r.chambre || r.appartement, ref: r })),
    // Trajets aéroport des 3 jours à venir que personne n'assure encore
    ...residents.flatMap(r => (r.transferts_a_organiser || []).map(s => ({ cle: `t${r.id}${s}`, genre: 'transfert', date: s === 'arrivee' ? r.date_arrivee : r.date_depart, nom: r.occupant, lieu: s === 'arrivee' ? 'Aéroport → Guest House' : 'Guest House → Aéroport', ref: r })))
      .filter(x => x.date && x.date <= plus(aujourdhui, 3)),
    ...(tableau?.a_preparer || []).filter(o => o.date_arrivee >= aujourdhui).map(o => ({ cle: `p${o.id}`, genre: 'preparer', date: o.date_arrivee, nom: o.occupant_nom, lieu: o.piece_code || o.appartement_code, ref: o })),
    ...(tableau?.demandes_hebergement || []).filter(d => !d.attribuee).map(d => ({ cle: `h${d.id}`, genre: 'loger', date: d.date_debut, fin: d.date_fin, nom: d.nom, ref: d })),
    ...(tableau?.nouvelles_demandes || []).filter(d => d.type_demande === 'voyage').map(d => ({ cle: `v${d.id}`, genre: 'voyage', date: d.date_debut, nom: d.nom, lieu: [d.origine, d.destination].filter(Boolean).join(' → '), ref: d })),
    ...demandesStock.filter(d => ['valider', 'delivrer'].some(a => d.actions.includes(a))).map(d => ({ cle: `s${d.id}`, genre: 'stock', date: jourLocal(new Date(d.date)), nom: d.genre === 'correction' ? 'Correction de stock' : d.destination, ref: d })),
  ]
  const rang = x => (x.tri || x.date || '9')
  return l.sort((a, b) => rang(a).localeCompare(rang(b)) || ORDRE[a.genre] - ORDRE[b.genre] || (a.nom || '').localeCompare(b.nom || ''))
}
