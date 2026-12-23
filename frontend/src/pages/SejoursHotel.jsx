// Séjours à l'hôtel (23/12/2026, Edgar : « l'admin du camp doit communiquer le nom de l'hôtel et le numéro de la chambre »).
// Tous les administrateurs, camp et Guest House : qui dort où, quelle chambre. La personne est prévenue de chaque changement.
import React, { useCallback, useEffect, useState } from 'react'
import { guesthouseAPI } from '../api'
import Hotels from '../components/guesthouse/Hotels'
import { FenetreHotel } from '../components/guesthouse/Parcours'
import { Badge, Btn, C, STYLE_GH, useTranche } from '../components/guesthouse/ui'
import { jourCourt } from '../utils/parcours'

export default function SejoursHotel() {
  const [d, setD] = useState(null), [panne, setPanne] = useState(false), [ouvert, setOuvert] = useState(null)
  const charger = useCallback(() => guesthouseAPI.hotels.sejours().then(r => { setD(r.data); setPanne(false) }).catch(() => setPanne(true)), [])
  useEffect(() => { charger() }, [charger])
  const [vus, suite] = useTranche(d?.sejours || [])
  return (
    <div className="ghx"><style>{STYLE_GH}</style>
      <header className="ghx-tete" style={{ marginBottom: 18 }}><div style={{ flex: '1 1 260px' }}><h1>Séjours à l'hôtel</h1><div className="ghx-doux" style={{ marginTop: 3 }}>La personne reçoit le nom de l'hôtel et son numéro de chambre</div></div>
        <Btn genre="plein" ico="lit" onClick={() => setOuvert({})}>Loger à l'hôtel</Btn></header>
      <section className="ghx-carte" aria-label="Personnes à l'hôtel" style={{ marginBottom: 16 }}>
        {panne ? <div role="alert" className="ghx-tete"><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>La liste n'a pas pu être chargée.</span><Btn petit onClick={charger}>Réessayer</Btn></div>
          : !d ? <div role="status" className="ghx-doux">Chargement…</div> : !d.sejours.length ? <p style={{ margin: 0, color: C.texte }}>Personne à l'hôtel pour le moment.</p> : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{vus.map((x, i) => (
              <li key={x.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 18px', padding: '12px 0', borderTop: i ? '1px solid #eceff6' : 0 }}>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}><div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{x.nom}</div><div className="ghx-doux">{[x.societe, x.telephone].filter(Boolean).join(', ')}</div></div>
                <div style={{ flex: '1 1 210px', minWidth: 0, overflowWrap: 'anywhere' }}><div style={{ fontWeight: 600 }}>{x.hotel_nom || 'Hôtel à préciser'}</div><div className="ghx-doux">{[x.hotel_adresse, x.hotel_tel].filter(Boolean).join(', ')}</div></div>
                <div style={{ flex: '0 1 130px' }}>{x.hotel_chambre ? <b className="ghx-num">Chambre {x.hotel_chambre}</b> : <Badge ton="ambre">Chambre à donner</Badge>}</div>
                <div className="ghx-num" style={{ flex: '0 1 150px', color: C.texte }}>{jourCourt(x.date_arrivee)} au {jourCourt(x.date_depart) || '?'}<div className="ghx-doux">{x.en_cours ? 'Sur place' : 'À venir'}</div></div>
                <Btn petit genre={x.hotel_chambre && x.hotel_nom ? undefined : 'plein'} onClick={() => setOuvert({ id: x.id })}>{x.hotel_chambre && x.hotel_nom ? 'Modifier' : 'Compléter'}</Btn>
              </li>))}</ul>)}
        {suite}
      </section>
      <Hotels />
      {ouvert && <FenetreHotel id={ouvert.id} admin onClose={() => setOuvert(null)} onFait={() => { setOuvert(null); charger() }} />}
    </div>
  )
}
