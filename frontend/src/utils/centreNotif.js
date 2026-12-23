// Centre de notifications : mise en mots et regroupement par jour (testé). Les données viennent du serveur (evenements/centre.py).
/** « 🏨 Guest House · Warehouse · Demande à valider » → « Demande à valider » : le module est déjà écrit à côté. */
export function titreCourt(titre) {
  const sans = (titre || '').replace(/^(?:\p{Extended_Pictographic}|\u200d|\ufe0f|\s)+/u, '')
  const t = sans.replace(/^Guest House · (Warehouse · )?/, '').replace(/^(?:\p{Extended_Pictographic}|\u200d|\ufe0f|\s)+/u, '')
  return t ? t[0].toUpperCase() + t.slice(1) : 'Notification'
}
const cleJour = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
export function nomJour(date, maintenant = new Date()) {
  const hier = new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate() - 1)
  if (cleJour(date) === cleJour(maintenant)) return "Aujourd'hui"
  if (cleJour(date) === cleJour(hier)) return 'Hier'
  const t = date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...(date.getFullYear() !== maintenant.getFullYear() ? { year: 'numeric' } : {}) })
  return t[0].toUpperCase() + t.slice(1)
}
/** [{ jour, lignes }] dans l'ordre reçu (la plus récente d'abord). */
export function parJour(liste, maintenant) {
  const out = []
  for (const n of liste) {
    const jour = nomJour(new Date(n.date), maintenant)
    if (out.at(-1)?.jour !== jour) out.push({ jour, lignes: [] })
    out.at(-1).lignes.push(n)
  }
  return out
}
/** Chemin interne seulement : jamais « //site ». */
export const pageDe = lien => (/^\/(?![\\/])/.test(lien || '') ? lien : '/accueil')
