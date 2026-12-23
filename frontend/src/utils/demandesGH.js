// Demandes de l'espace Guest House : recherche, filtres et tri (testé). Les lignes viennent de guesthouse/demandes_liste.py.
const sansAccent = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export const OUVERTES = ['en_attente', 'proposition', 'acceptee']
export const aLoger = d => d.logement?.genre === 'a_loger'
/** Ce qui attend une décision de CE compte : loger, revoir une chambre, et pour le Super Admin valider un voyage ou un hébergement au camp. */
export const aTraiter = (d, superAdmin) => aLoger(d) || d.ecart || (superAdmin && ['en_attente', 'acceptee'].includes(d.statut))

export const ETATS = [
  ['traiter', 'À traiter', aTraiter],
  ['ouvertes', 'En cours', d => OUVERTES.includes(d.statut)],
  ['validees', 'Validées', d => d.statut === 'validee'],
  ['closes', 'Refusées ou annulées', d => ['rejetee', 'annulee'].includes(d.statut)],
  ['', 'Toutes', () => true],
]
export const TRIS = [['recentes', 'Plus récentes'], ['date', 'Date la plus proche'], ['nom', 'Nom'], ['statut', 'Statut']]

const RANG = { en_attente: 0, proposition: 1, acceptee: 2, validee: 3, rejetee: 4, annulee: 5 }
const parNom = (a, b) => a.nom.localeCompare(b.nom, 'fr')
const recentes = (a, b) => String(b.creee).localeCompare(String(a.creee))
/** Date utile : l'arrivée au logement si elle est connue, sinon la date demandée. */
export const dateUtile = d => d.logement?.debut || d.debut || ''

export function compter(liste, superAdmin) {
  return Object.fromEntries(ETATS.map(([k, , f]) => [k, liste.filter(d => f(d, superAdmin)).length]))
}

/** f = { q, etat, type, site, tri } ; tous les mots cherchés doivent se trouver dans la demande. */
export function filtrer(liste, f, superAdmin, aujourdhui) {
  const mots = sansAccent(f.q).split(/\s+/).filter(Boolean), etat = ETATS.find(([k]) => k === (f.etat || ''))[2]
  const vus = liste.filter(d => {
    if (!etat(d, superAdmin) || (f.type && d.type_demande !== f.type) || (f.site && d.site !== f.site)) return false
    if (!mots.length) return true
    const texte = sansAccent([d.nom, d.societe, d.pays, d.site, d.origine, d.destination, d.motif, d.vol, d.message, d.reponse, d.logement?.libelle, d.type_label, d.statut_label, `n°${d.id}`].join(' '))
    return mots.every(m => texte.includes(m))
  })
  const tri = {
    recentes, nom: (a, b) => parNom(a, b) || recentes(a, b), statut: (a, b) => (RANG[a.statut] ?? 9) - (RANG[b.statut] ?? 9) || recentes(a, b),
    // À venir d'abord, de la plus proche à la plus lointaine ; puis les passées, la plus récente en premier ; sans date à la fin
    date: (a, b) => {
      const x = dateUtile(a), y = dateUtile(b), g = v => (!v ? 2 : v >= aujourdhui ? 0 : 1)
      return g(x) - g(y) || (g(x) === 0 ? x.localeCompare(y) : y.localeCompare(x)) || parNom(a, b)
    },
  }[f.tri] || recentes
  return vus.sort(tri)
}
