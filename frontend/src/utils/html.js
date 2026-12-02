// Texte inséré dans du HTML construit à la main (bulles Leaflet, impressions) : neutralise < > & " '
// pour qu'un nom contenant du code (« <img onerror=…> ») ne s'exécute jamais chez la personne qui l'affiche.
export const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
