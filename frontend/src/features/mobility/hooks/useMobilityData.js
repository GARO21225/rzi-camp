import { useSurPulse } from '../../../hooks/useSurPulse'
// État + rafraîchissement des données du Centre de Mobilité (30 s, uniquement onglet visible).
import { useState, useEffect, useCallback } from 'react'
import { chargerCentreMobilite, toutEnEchec } from '../services/mobilityApi'

const VIDE = {
  voyages: [], stats: {}, personnel: [], rotations: [], rappels: [], flotte: [],
  retoursAnticipes: [], demandesAOrganiser: [], itineraires: [], demandesVoyageEnAttente: [],
}

export function useMobilityData(intervalMs = 60000) {
  const [data, setData] = useState(VIDE)
  const [loading, setLoading] = useState(true)
  const [echecs, setEchecs] = useState([])   // ressources non chargées (réponse partielle)

  const load = useCallback(async (silencieux) => {
    if (silencieux !== true) setLoading(true)
    try {
      const { donnees, echecs: e } = await chargerCentreMobilite()
      // Une ressource en échec garde sa dernière valeur connue (pas d'écran vidé par un raté réseau).
      setData(prev => ({ ...prev, ...donnees }))
      setEchecs(e)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])
  // Serveur muet : on n'attend pas la minute suivante
  useEffect(() => { if (!toutEnEchec(echecs)) return; const t = setTimeout(() => load(true), 6000); return () => clearTimeout(t) }, [echecs, load])
  useSurPulse(['demandes', 'notifs'], () => load(true))
  useEffect(() => {
    const iv = setInterval(() => { if (!document.hidden) load() }, intervalMs)
    return () => clearInterval(iv)
  }, [load, intervalMs])

  return { ...data, loading, echecs, load }
}
