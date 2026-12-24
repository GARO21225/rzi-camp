// Parcours (Admin Guest House, 23/12/2026) : les trajets aéroport à assurer, puis où en est chaque personne sur la boucle
// pays → aéroport → Guest House → camp → Guest House → aéroport → pays (sans le camp pour ceux qui n'y vont pas), avec ce qui manque.
import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI } from '../api'
import { FenetreBillet, FenetreHotel, FenetrePreciser, FenetreTransfert, Fil, STYLE_PARCOURS } from '../components/guesthouse/Parcours'
import TransfertsAeroport from '../components/guesthouse/TransfertsAeroport'
import { Badge, Btn, C, STYLE_GH, useEtroit } from '../components/guesthouse/ui'

const FILTRES = [['tous', 'Tous'], ['a_faire', 'À compléter'], ['transit', 'En transit'], ['resident', 'Résidents']]

export default function Parcours() {
  const navigate = useNavigate(), etroit = useEtroit(1199)
  const [t, setT] = useState(null), [p, setP] = useState(null), [sejours, setSejours] = useState([]), [panne, setPanne] = useState(false)
  const [filtre, setFiltre] = useState('tous'), [q, setQ] = useState(''), [ouvert, setOuvert] = useState(null)
  const charger = useCallback(() => Promise.all([guesthouseAPI.transferts.liste(), guesthouseAPI.parcours(), guesthouseAPI.residents()]).then(([a, b, c]) => { setT(a.data); setP(b.data.parcours); setSejours(c.data.residents); setPanne(false) }).catch(() => setPanne(true)), [])
  useEffect(() => { charger(); const i = setInterval(() => { if (!document.hidden) charger() }, 60000); return () => clearInterval(i) }, [charger])
  const fait = () => { setOuvert(null); charger() }
  const agir = (e, x) => {
    if (e.action === 'billet') setOuvert({ genre: 'billet', e, nom: x.nom })
    else if (e.action === 'transfert') setOuvert({ genre: 'transfert', t: t.transferts.find(y => y.sejour === e.sejour && y.sens === e.sens) })
    else if (e.action === 'hotel' || (e.action === 'preciser' && e.hotel)) setOuvert({ genre: 'hotel', id: e.sejour })
    else if (e.action === 'preciser') setOuvert({ genre: 'preciser', s: sejours.find(s => s.id === e.sejour) })
    else navigate(e.action === 'voyage' ? '/rotations' : '/parametrage?onglet=gh-admin&partie=sejours')
  }
  const cherche = q.trim().toLowerCase()
  const vus = (p || []).filter(x => (filtre === 'tous' || (filtre === 'a_faire' ? x.a_faire : x.genre === filtre)) && (!cherche || `${x.nom} ${x.societe} ${x.pays}`.toLowerCase().includes(cherche)))
  return (
    <div className="ghx"><style>{STYLE_GH + STYLE_PARCOURS}</style>
      <header className="ghx-tete" style={{ marginBottom: 18 }}><div style={{ flex: '1 1 260px' }}><h1>Parcours</h1><div className="ghx-doux" style={{ marginTop: 3 }}>Chaque personne, de l'aéroport à la Guest House, au camp si elle y va, jusqu'à son départ</div></div><Btn genre="plein" ico="lit" onClick={() => setOuvert({ genre: 'hotel' })}>Loger à l'hôtel</Btn></header>
      {panne && <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf', marginBottom: 16 }}><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>Les parcours n'ont pas pu être chargés.</span><Btn petit onClick={charger}>Réessayer</Btn></div>}

      <TransfertsAeroport t={t} panne={panne} charger={charger} style={{ marginBottom: 16 }} />

      <div className="ghx-tete" style={{ margin: '22px 0 12px' }}><h2 style={{ flex: '1 1 160px' }}>Où en est chacun{p && <span className="ghx-doux" style={{ fontWeight: 500 }}> ({vus.length})</span>}</h2>
        <input className="ghx-in" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Nom, société ou pays" aria-label="Chercher une personne" style={{ flex: '1 1 200px', maxWidth: 280 }} />
        <div role="group" aria-label="Filtrer" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{FILTRES.map(([k, l]) => <Btn key={k} petit aria-pressed={filtre === k} onClick={() => setFiltre(k)}>{l}</Btn>)}</div></div>
      {!p ? !panne && <div role="status" className="ghx-doux">Chargement…</div> : !vus.length ? <div className="ghx-carte" style={{ color: C.texte }}>{p.length ? 'Personne ne correspond à cette recherche.' : 'Aucun parcours en cours. Il commence dès qu’un voyage ou un séjour est enregistré.'}</div> : (
        <div style={{ display: 'grid', gap: 12 }}>{vus.map(x => (
          <article key={x.personnel} className="ghx-carte" aria-label={`Parcours de ${x.nom}`}>
            <div className="ghx-tete" style={{ marginBottom: 14 }}><div style={{ flex: 1, minWidth: 0 }}><h3 style={{ margin: 0, fontSize: 15, overflowWrap: 'anywhere' }}><button type="button" className="pc-lien" style={{ fontSize: 15 }} onClick={() => navigate(`/expatries/${x.personnel}`)}>{x.nom}</button></h3><div className="ghx-doux">{[x.societe, x.pays].filter(Boolean).join(', ')}</div></div>
              {x.etapes.filter(e => e.hotel && e.cle.startsWith('guest') && ['prevu', 'en_cours'].includes(e.etat)).map(e => <Btn key={e.cle} petit onClick={() => setOuvert({ genre: 'hotel', id: e.sejour })}>Modifier l'hôtel</Btn>)}
              {x.a_faire > 0 ? <Badge ton="ambre">{x.a_faire} à compléter</Badge> : <Badge ton="vert" ico="coche">Complet</Badge>}</div>
            <Fil etapes={x.etapes} horizontal={!etroit} actions={['billet', 'transfert', 'voyage', 'chambre', 'hotel', 'preciser']} onAction={e => agir(e, x)} />
          </article>))}</div>)}

      {ouvert?.genre === 'hotel' && <FenetreHotel id={ouvert.id} admin onClose={() => setOuvert(null)} onFait={fait} />}
      {ouvert?.genre === 'billet' && <FenetreBillet etape={ouvert.e} nom={ouvert.nom} onClose={() => setOuvert(null)} onFait={fait} />}
      {ouvert?.genre === 'transfert' && ouvert.t && <FenetreTransfert transfert={ouvert.t} donnees={t} onClose={() => setOuvert(null)} onFait={fait} />}
      {ouvert?.genre === 'preciser' && ouvert.s && <FenetrePreciser sejour={ouvert.s} onClose={() => setOuvert(null)} onFait={fait} />}
    </div>
  )
}
