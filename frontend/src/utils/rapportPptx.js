// PowerPoint du rapport d'un événement (22/12/2026, demande d'Edgar) : 2 diapos MAXIMUM, dessinées par
// utils/diaposRapport.js et posées en pleine page. pptxgenjs n'est chargé qu'au clic.
import { evenements as evtAPI } from '../api'
import { dessinerDiapos } from './diaposRapport'

/** Affiche de l'événement, téléchargée en blob (sinon le canvas serait « contaminé » et illisible). */
async function chargerAffiche(url) {
  if (!url) return null
  try {
    const { data } = await evtAPI.image(url)
    const src = URL.createObjectURL(data), img = new Image()
    try { img.src = src; await img.decode(); return img } finally { setTimeout(() => URL.revokeObjectURL(src), 30000) }
  } catch (e) { console.warn('Affiche non chargée : décor par défaut', e); return null }
}

export async function creerRapportPptx(r) {
  const [{ default: PptxGenJS }, affiche] = await Promise.all([import('pptxgenjs'), chargerAffiche(r.evenement.image_url)])
  const pres = new PptxGenJS()
  pres.layout = 'LAYOUT_WIDE'
  pres.title = `Rapport — ${r.evenement.titre}`
  for (const { image, texte } of await dessinerDiapos(r, affiche)) {
    const s = pres.addSlide()
    s.addImage({ data: image, x: 0, y: 0, w: 13.333, h: 7.5, altText: texte })
    s.addNotes(texte)
  }
  return pres.write({ outputType: 'blob' })
}

/** Crée le fichier et le télécharge (dans l'appli installée : menu « Partager », cf. fichiersNatifs). */
export async function telechargerRapportPptx(r) {
  const blob = await creerRapportPptx(r)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `Rapport - ${r.evenement.titre.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${String(r.evenement.date_debut).slice(0, 10)}.pptx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
