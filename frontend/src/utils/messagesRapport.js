// Messages du PowerPoint d'un événement (22/12/2026, demande d'Edgar : « un PPT téléchargeable avec
// des messages clairs ») : UNE phrase par diapo, calculée depuis le rapport. Uniquement des constats
// chiffrés — aucun jugement (« bon », « faible ») ni conseil inventé. null = donnée absente → pas de diapo.

export const pl = (n, un, plusieurs = `${un}s`) => `${Number(n).toLocaleString('fr-FR')} ${Math.abs(n) > 1 ? plusieurs : un}`
/** Les libellés de l'appli portent un emoji (« 🍺 Alcool ») : retiré dans les diapos. */
export const sansEmoji = (t) => String(t ?? '').replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, '').replace(/\s+/g, ' ').trim()
const pct = (n, d) => d ? Math.round(100 * n / d) : 0

/** Événement sur plusieurs jours : « 18/12 18:30 », sinon « 18:30 ». */
export const libelleHeure = (arrivees) => {
  const plusieurs = new Set(arrivees.map(a => a.jour)).size > 1
  return (a) => plusieurs ? `${a.jour} ${a.heure}` : a.heure
}

export function messagesRapport(r) {
  const { evenement: e, participation: p, diffusion: d, tickets: t, arrivees } = r
  const b = r.boissons.total
  const mesure = p.presence_mesuree && p.qr_personnels > 0
  const m = {}

  m.couverture = e.statut === 'annule'
    ? `Événement annulé${d.notifies ? ` : ${pl(d.notifies, 'personne notifiée', 'personnes notifiées')}` : ''}`
    : mesure ? `${p.presents} invités présents sur ${p.qr_personnels}, soit ${p.taux_presence} %`
      : p.participants ? `${pl(p.participants, 'participant')} avec ticket` : 'Présence non mesurée : aucun QR scanné'

  m.retenir = [
    d.notifies > 0 && `${d.lus} personnes sur ${d.notifies} ont lu la notification (${d.taux_lecture} %).`,
    mesure && `${p.presents} invités sur ${p.qr_personnels} sont venus (${p.taux_presence} %) ; ${pl(p.absents, 'absent')}.`,
    t.imprimes > 0 && `${pl(t.utilises, 'personne est venue', 'personnes sont venues')} avec un ticket papier, soit ${t.part_participants} % des participants.`,
    r.pic_arrivees && `Le plus d'arrivées : ${libelleHeure(arrivees)(r.pic_arrivees)}, avec ${pl(r.pic_arrivees.arrivees, 'arrivée')} en 15 minutes.`,
    b.boissons_prevues > 0 && `${pl(b.boissons_servies, 'boisson servie', 'boissons servies')} sur ${b.boissons_prevues} prévues (${b.taux} %).`,
  ].filter(Boolean)

  const total = arrivees.length ? arrivees[arrivees.length - 1].cumul : 0
  const moitie = arrivees.find(a => a.cumul >= total / 2)
  // Le quart d'heure « 18:30 » couvre 18:30 → 18:45 : le constat vaut à la FIN du créneau.
  m.affluence = !total ? null : arrivees.length === 1
    ? `Toutes les arrivées ont eu lieu dans le quart d'heure de ${libelleHeure(arrivees)(moitie)}`
    : `La moitié des participants étaient arrivés à la fin du créneau de ${libelleHeure(arrivees)(moitie)}`

  const groupe = (lignes, quoi) => {
    const nommes = lignes.filter(l => l.nom !== '—')
    if (!nommes.length || !lignes.some(l => l.presents)) return null
    const [un] = nommes
    if (!un.presents) return null
    const deux = nommes[1]?.presents === un.presents ? nommes[1] : null
    return deux
      ? `${un.nom} et ${deux.nom} : le plus de présents, ${un.presents} chacun`
      : `${un.nom} : ${quoi} avec le plus de présents, ${un.presents} sur ${un.invites} invités (${un.taux} %)`
  }
  m.societes = groupe(r.par_societe, 'la société')
  m.departements = groupe(r.par_departement, 'le département')

  m.boissons = b.boissons_prevues
    ? `${pl(b.boissons_servies, 'boisson servie', 'boissons servies')} sur ${b.boissons_prevues} prévues : ${b.boissons_restantes ? `${b.boissons_restantes} non servie${b.boissons_restantes > 1 ? 's' : ''}` : 'toutes servies'}` : null

  const agents = r.boissons.par_agent
  const servies = agents.reduce((s, a) => s + a.boissons, 0)
  m.service = !servies ? null : agents.length === 1
    ? `${agents[0].agent} a servi toutes les boissons (${servies})`
    : `${agents[0].agent} a servi ${pct(agents[0].boissons, servies)} % des boissons : ${agents[0].boissons} sur ${servies}`

  m.tickets = t.imprimes
    ? `${pl(t.utilises, 'ticket présenté', 'tickets présentés')} sur ${t.imprimes} imprimés : ${t.jamais_utilises ? `${t.jamais_utilises} jamais utilisé${t.jamais_utilises > 1 ? 's' : ''}` : 'tous utilisés'}` : null
  return m
}
