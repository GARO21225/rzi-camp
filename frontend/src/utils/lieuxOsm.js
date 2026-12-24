// Bouton « Mettre à jour les lieux » (24/12/2026) : OpenStreetMap refuse souvent notre serveur, rarement un téléphone. Quand le
// serveur est refusé, ce téléphone pose la même question (la position de la Guest House, rien d'autre) et rend la réponse.

/** Interroge les serveurs l'un après l'autre. Tous muets : null. */
export async function lireOpenStreetMap({ serveurs, requete }, delaiMs = 45000) {
  for (const s of serveurs) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), delaiMs)
    try {
      const r = await fetch(s, { method: 'POST', body: new URLSearchParams({ data: requete }), signal: stop.signal })
      if (!r.ok) continue
      const d = await r.json()
      if (Array.isArray(d.elements) && d.elements.length) return { remark: d.remark, elements: d.elements }
    } catch { /* serveur suivant */ } finally { clearTimeout(t) }
  }
  return null
}

/** Mise à jour complète : { lieux, muettes } (Guest Houses pour lesquelles personne n'a répondu). */
export async function mettreAJourLieux(api) {
  const { lieux, a_lire: aLire = [] } = (await api.actualiser()).data
  let total = lieux
  const muettes = []
  for (const m of aLire) {
    const reponse = await lireOpenStreetMap(m)
    if (reponse) total += (await api.recevoir({ maison: m.maison, reponse })).data.lieux
    else muettes.push(m.nom)
  }
  return { lieux: total, muettes }
}
