// Phrases du Centre de Mobilité de la Guest House (24/12/2026). Une information absente est dite absente, jamais devinée.
export const nombrePersonnes = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`
const enJour = d => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })

export function texteVol(v, embarquement) {
  if (!v.numero && !v.date) return 'Numéro et date du vol à renseigner'
  const quand = v.date ? `le ${enJour(v.date)}${v.heure ? ` à ${v.heure}` : ''}` : 'date à renseigner'
  return `${v.numero ? `Vol ${v.numero}` : 'Numéro à renseigner'}, ${embarquement ? 'embarquement ' : ''}${quand}`
}

const VERS = { aeroport: "l'aéroport", camp: 'le camp' }
export function texteSejour(s, jour) {
  if (!s) return 'Séjour non précisé'
  const lieu = s.statut === 'a_prevoir' ? 'Chambre à prévoir' : s.lieu.charAt(0).toUpperCase() + s.lieu.slice(1)
  const dates = s.depart ? `du ${jour(s.arrivee)} au ${jour(s.depart)}` : `à partir du ${jour(s.arrivee)}, départ à préciser`
  return `${lieu}, ${dates}${VERS[s.vers] ? `, puis ${VERS[s.vers]}` : ''}${s.heure_depart ? ` à ${s.heure_depart}` : ''}`
}
