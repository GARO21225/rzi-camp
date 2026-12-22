// Icônes SVG (trait 2 px, 24×24, style Lucide) du rapport d'événement et de l'analyse comparée.
const TRACES = {
  telecharger: 'M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
  diapo: 'M2 3h20M3 3v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V3M12 16v5M8 21l4-5 4 5M8 12V9M12 12V7M16 12v-2',
  imprimer: 'M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z',
  fermer: 'M18 6 6 18M6 6l12 12',
  rapport: 'M3 3v18h18M8 17v-6M13 17V7M18 17v-4',
  tendance: 'M3 17l6-6 4 4 8-8M14 7h7v7',
}

export function Icone({ nom, taille = 16 }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={TRACES[nom]} />
    </svg>
  )
}
