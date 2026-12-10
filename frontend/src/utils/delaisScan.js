// Délai minimum entre deux scans du même QR / ticket (10/12/2026) — Evenement.delai_entre_scans, en secondes.
export const DELAIS_SCAN = [
  { v: 0, l: 'Aucun délai' }, { v: 30, l: '30 s' }, { v: 60, l: '1 min' }, { v: 90, l: '1 min 30' },
  { v: 120, l: '2 min' }, { v: 180, l: '3 min' }, { v: 300, l: '5 min' },
]
