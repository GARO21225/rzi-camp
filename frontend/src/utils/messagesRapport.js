// Messages du PowerPoint d'un événement (22/12/2026, demande d'Edgar : « un PPT téléchargeable avec
// des messages clairs ») : 2 diapos, chaque titre de bloc est une phrase calculée depuis le rapport. Uniquement des constats
// chiffrés — aucun jugement (« bon », « faible ») ni conseil inventé. null = donnée absente → bloc non affiché.

export const pl = (n, un, plusieurs = `${un}s`) => `${Number(n).toLocaleString('fr-FR')} ${Math.abs(n) > 1 ? plusieurs : un}`
/** Les libellés de l'appli portent un emoji (« 🍺 Alcool ») : retiré dans les diapos. */
export const sansEmoji = (t) => String(t ?? '').replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, '').replace(/\s+/g, ' ').trim()
const pct = (n, d) => d ? Math.round(100 * n / d) : 0

/** Événement sur plusieurs jours : « 18/12 18:30 », sinon « 18:30 ». */
export const libelleHeure = (arrivees) => {
  const plusieurs = new Set(arrivees.map(a => a.jour)).size > 1
  return (a) => plusieurs ? `${a.jour} ${a.heure}` : a.heure
}

const plus15 = (h) => { const [a, b] = h.split(':').map(Number); const m = (a * 60 + b + 15) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }

export function messagesRapport(r) {
  const { evenement: e, participation: p, diffusion: d, tickets: t, arrivees } = r
  const b = r.boissons.total
  const mesure = p.presence_mesuree && p.attendus > 0
  const m = {}

  // Diapo 1 : qui est venu.
  m.participation = e.statut === 'annule'
    ? `Événement annulé${d.notifies ? ` : ${pl(d.notifies, 'personne notifiée', 'personnes notifiées')}` : ''}`
    : mesure ? `${pl(p.participants, 'personne présente', 'personnes présentes')} sur ${p.attendus} attendues, soit ${p.taux_presence} %`
      : 'Présence non mesurée : aucun QR ni ticket'

  const total = arrivees.length ? arrivees[arrivees.length - 1].cumul : 0
  const moitie = arrivees.find(a => a.cumul >= total / 2)
  // Le créneau « 18:30 » couvre 18:30 → 18:45 : le constat est vrai à la FIN du créneau, donc 18:45.
  m.affluence = moitie && total ? `À ${libelleHeure(arrivees)({ ...moitie, heure: plus15(moitie.heure) })}, ${arrivees.length === 1 ? 'tout le monde' : 'la moitié des participants'} était là` : null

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
