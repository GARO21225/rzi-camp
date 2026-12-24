// Ce que la Guest House ajoute à l'écran « Centre de Mobilité » du camp (24/12/2026, Edgar : « même écran que le camp ») : pour chaque
// personne qui passe par la Guest House, sa chambre, son vol et la suite. Serveur : guesthouse/mobilite.py.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI } from '../../../api'
import { texteSejour, texteVol } from '../../../utils/mobiliteGH'

const jour = d => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

/** { id du voyage: personne } pour les trajets à venir, en cours et terminés (90 jours). Relu quand la liste des voyages change. */
export function useInfosGuestHouse(actif, voyages) {
  const [d, setD] = useState({ infos: {}, erreur: false })
  useEffect(() => {
    if (!actif) return
    let vivant = true
    Promise.all([guesthouseAPI.mobilite(false), guesthouseAPI.mobilite(true)])
      .then(l => vivant && setD({ erreur: false, infos: Object.fromEntries(l.flatMap(r => r.data.trajets).flatMap(t => t.personnes).map(p => [p.voyage, p])) }))
      .catch(() => vivant && setD(x => ({ ...x, erreur: true })))
    return () => { vivant = false }
  }, [actif, voyages])
  return d
}

const lien = { border: '1px solid #b4bdd6', background: '#fff', color: '#33408b', borderRadius: 8, padding: '5px 10px', minHeight: 32, font: 'inherit', fontWeight: 700, cursor: 'pointer' }

export default function InfosGuestHouse({ p, fiche = false }) {
  const aller = useNavigate()
  if (!p) return null
  const s = p.sejour, vols = s ? [['vol_arrivee', 'Arrive par avion'], ['vol_depart', 'Doit prendre un vol']].filter(([k]) => s[k]) : []
  const ouvrir = chemin => e => { e.stopPropagation(); aller(chemin) }
  return (
    <div style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.5, color: '#0F1A2E', overflowWrap: 'anywhere' }}>
      <div><b>Guest House :</b> {texteSejour(s, jour)}</div>
      {vols.map(([k, l]) => <div key={k}><b>{l} :</b> {texteVol(s[k], k === 'vol_depart')}</div>)}
      {fiche && p.telephone && <div><b>Téléphone :</b> <a href={`tel:${p.telephone}`} style={{ color: '#33408b' }}>{p.telephone}</a></div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
        {s?.statut === 'a_prevoir' && <button type="button" style={lien} onClick={ouvrir('/demandes')}>Prévoir une chambre</button>}
        {s?.id && vols.some(([k]) => !s[k].complet) && <button type="button" style={lien} onClick={ouvrir('/parcours')}>Compléter le billet</button>}
        {fiche && p.personnel && <button type="button" style={lien} onClick={ouvrir(`/expatries/${p.personnel}`)}>Voir sa fiche</button>}
      </div>
    </div>
  )
}
