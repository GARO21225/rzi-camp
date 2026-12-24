// Centre de Mobilité vu par la Guest House (24/12/2026, Edgar) : pour chaque trajet, le nombre de passagers, et les informations des
// seules personnes qui passent par la Guest House : chambre, vol à prendre, suite du voyage. Les convois sont gérés par le camp ;
// billets et transferts se complètent dans « Parcours ». Serveur : guesthouse/mobilite.py.
import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI } from '../api'
import { Badge, Btn, C, Ico, messageErreur, STYLE_GH, useTranche } from '../components/guesthouse/ui'
import { nombrePersonnes, texteSejour, texteVol } from '../utils/mobiliteGH'

const jour = (d, long) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' })
const STATUT = { planifie: ['bleu', 'Prévu'], en_voyage: ['ambre', 'En route'], retour: ['vert', 'Terminé'] }
const STYLE = `
.mg-trajet { padding: 0; overflow: hidden; margin-bottom: 14px; }
.mg-trajet > header { display: flex; align-items: center; gap: 10px 18px; flex-wrap: wrap; padding: 14px 18px; background: ${C.fond}; border-bottom: 1px solid ${C.filet}; }
.mg-pers { display: grid; grid-template-columns: minmax(170px, 1fr) minmax(180px, 1.1fr) minmax(220px, 1.4fr); gap: 8px 20px; padding: 14px 18px; }
.mg-pers + .mg-pers { border-top: 1px solid #eceff6; }
.mg-lab { font-size: 12.5px; color: ${C.doux}; margin-bottom: 2px; }
@media (max-width: 1023px) { .mg-pers { grid-template-columns: 1fr 1fr; } .mg-pers > :first-child { grid-column: 1 / -1; } }
.mg-nb { text-align: right; }
@media (max-width: 599px) { .mg-nb { text-align: left; flex: 1; } .mg-pers { grid-template-columns: 1fr; } .mg-trajet > header, .mg-pers { padding: 12px 14px; } }
`

function Vols({ s, onCompleter }) {
  const vols = s ? [['vol_arrivee', 'Arrive par avion'], ['vol_depart', 'Doit prendre un vol']].filter(([k]) => s[k]) : []
  if (!s) return <span style={{ color: C.texte }}>Non précisé</span>
  if (!vols.length) return <span style={{ color: C.texte }}>{s.provenance && s.vers ? 'Pas de vol' : 'Pas de vol indiqué'}</span>
  return vols.map(([k, l]) => <div key={k} style={{ marginBottom: 4 }}><b style={{ fontWeight: 600 }}>{l}</b><div style={{ color: C.texte }}>{texteVol(s[k], k === 'vol_depart')}</div>
    {!s[k].complet && s.id && <Btn petit onClick={onCompleter} style={{ marginTop: 4 }}>Compléter le billet</Btn>}</div>)
}

function Trajet({ t, aujourdhui, aller }) {
  const [ton, lib] = STATUT[t.statut] || STATUT.planifie, n = t.personnes.length
  return (
    <article className="ghx-carte mg-trajet" aria-label={`${t.origine} vers ${t.destination}, ${jour(t.date, true)}`}>
      <header>
        <div className="ghx-num" style={{ flex: '0 0 auto', minWidth: 92 }}><b style={{ fontSize: 15.5 }}>{t.date === aujourdhui ? "Aujourd'hui" : jour(t.date)}</b><div className="ghx-doux">{t.heure || 'Heure à préciser'}</div></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><h2 style={{ overflowWrap: 'anywhere' }}>{t.origine || 'Départ non précisé'} vers {t.destination || 'destination non précisée'}</h2>
          <div className="ghx-doux" style={{ overflowWrap: 'anywhere' }}>{[t.convoi ? 'Convoi du camp' : 'Hors convoi', t.vehicule, t.conducteur && `chauffeur ${t.conducteur}`].filter(Boolean).join(', ')}</div></div>
        <div className="mg-nb"><b className="ghx-num" style={{ fontSize: 15.5 }}>{nombrePersonnes(t.nb_passagers, 'passager')}</b><div className="ghx-doux">{n === t.nb_passagers ? (n > 1 ? 'tous pour la Guest House' : 'pour la Guest House') : `dont ${n} pour la Guest House`}</div></div>
        <Badge ton={ton}>{lib}</Badge>
      </header>
      {t.personnes.map(p => (
        <div key={p.voyage} className="mg-pers">
          <div style={{ minWidth: 0 }}><button type="button" onClick={() => aller(`/expatries/${p.personnel}`)} style={{ border: 0, background: 'none', padding: '4px 0', font: 'inherit', fontWeight: 700, fontSize: 14.5, color: C.marque, textAlign: 'left', textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer', overflowWrap: 'anywhere' }}>{p.nom}</button>
            <div className="ghx-doux">{p.societe}</div>{p.telephone && <a href={`tel:${p.telephone}`} style={{ color: C.marque, display: 'inline-block', padding: '4px 0' }}>{p.telephone}</a>}
            {(p.origine !== t.origine || p.destination !== t.destination) && <div className="ghx-doux">{p.origine} vers {p.destination}</div>}{p.a_valider && <div style={{ marginTop: 4 }}><Badge ton="ambre">Voyage à valider</Badge></div>}</div>
          <div style={{ minWidth: 0 }}><div className="mg-lab">Guest House</div><div style={{ color: C.encre, overflowWrap: 'anywhere' }}>{texteSejour(p.sejour, jour)}</div>{p.sejour?.statut === 'a_prevoir' && <Btn petit onClick={() => aller('/demandes')} style={{ marginTop: 4 }}>Prévoir une chambre</Btn>}</div>
          <div style={{ minWidth: 0 }}><div className="mg-lab">Vol</div><Vols s={p.sejour} onCompleter={() => aller('/parcours')} /></div>
        </div>))}
    </article>
  )
}

export default function MobiliteGuestHouse() {
  const aller = useNavigate(), [passes, setPasses] = useState(false), [d, setD] = useState(null), [erreur, setErreur] = useState('')
  const charger = useCallback(() => guesthouseAPI.mobilite(passes).then(r => { setD(r.data); setErreur('') }).catch(e => setErreur(messageErreur(e))), [passes])
  useEffect(() => { setD(null); charger(); const i = setInterval(() => { if (!document.hidden) charger() }, 60000); return () => clearInterval(i) }, [charger])
  const trajets = d?.trajets || [], [vus, suite] = useTranche(trajets, String(passes), 20)
  const personnes = trajets.flatMap(t => t.personnes), aCompleter = personnes.filter(p => ['vol_arrivee', 'vol_depart'].some(k => p.sejour?.[k] && !p.sejour[k].complet)).length
  return (
    <div className="ghx"><style>{STYLE_GH + STYLE}</style>
      <header className="ghx-tete" style={{ marginBottom: 18 }}><div style={{ flex: '1 1 280px' }}><h1>Centre de Mobilité</h1><div className="ghx-doux" style={{ marginTop: 3 }}>Les trajets des personnes qui passent par la Guest House</div></div>
        <div className="ghx-actions" role="group" aria-label="Période"><Btn aria-pressed={!passes} onClick={() => setPasses(false)}>En cours et à venir</Btn><Btn aria-pressed={passes} onClick={() => setPasses(true)}>Terminés</Btn></div></header>
      {erreur && <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf', marginBottom: 14 }}><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>{erreur}</span><Btn petit onClick={charger}>Réessayer</Btn></div>}
      {!d ? !erreur && <div role="status" className="ghx-doux">Chargement…</div> : !trajets.length ? <div className="ghx-carte" style={{ color: C.texte }}>{passes ? 'Aucun trajet terminé ces 90 derniers jours.' : 'Aucun trajet prévu pour une personne qui passe par la Guest House. Un trajet apparaît ici dès que la personne a une chambre réservée à ces dates, ou un passage par la Guest House dans sa demande.'}</div> : <>
        <p style={{ margin: '0 0 14px', color: C.texte }}><b className="ghx-num">{nombrePersonnes(trajets.length, 'trajet')}</b>, <b className="ghx-num">{nombrePersonnes(new Set(personnes.map(p => p.personnel)).size, 'personne')}</b> pour la Guest House{!passes && aCompleter > 0 && <>, <span style={{ color: C.ambre, fontWeight: 600 }}><Ico n="alerte" t={14} /> {nombrePersonnes(aCompleter, 'billet')} à compléter</span></>}.</p>
        {vus.map(t => <Trajet key={t.cle} t={t} aujourdhui={d.date} aller={aller} />)}{suite}</>}
    </div>
  )
}
