// Accueil : où je dors MAINTENANT (camp ou Guest House, jamais les deux) et ce que je peux signaler ou demander (23/12/2026, Edgar : profil expatrié).
// Affiché aux expatriés et à tout agent qui a un séjour à la Guest House. Données : guesthouse/logement.py (son logement seulement).
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI } from '../api'
import { toast } from '../toast'
import { jourLocal, suiteDepart, VERS } from '../utils/occupationGH'
import { nomEtape, quandEtape } from '../utils/parcours'
import { FenetreBillet, FenetreHotel, Fil, STYLE_PARCOURS } from './guesthouse/Parcours'
import { Btn, C, Champ, Fenetre, messageErreur, STYLE_GH } from './guesthouse/ui'

const jour = d => new Date(`${d}T00:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
const ENCRE = '#141b33', DOUX = '#5a6480', BLEU = '#33408b'
const TRACES = { camp: 'M4 20l8-15 8 15zM9.5 20l2.5-5 2.5 5', maison: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5', voyage: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16', lit: 'M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5', outil: 'M14.5 6.5a4 4 0 0 0 5 5L11 20a2.1 2.1 0 0 1-3-3l8.5-8.5a4 4 0 0 0-2-2z', bulle: 'M4 5h16v11H9l-5 4z' }
const Ico = ({ n, t = 21 }) => <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}><path d={TRACES[n]} /></svg>

/** La personne annonce ou change son départ : l'Admin Guest House est prévenu (transit vers l'aéroport ou le camp). */
function MonDepart({ s, onClose, onFait }) {
  const [f, setF] = useState({ date: s.depart || '', heure: s.heure_depart, vers: s.vers }), [occupe, setOccupe] = useState(false)
  const envoyer = async () => {
    setOccupe(true)
    try { await guesthouseAPI.monDepart({ id: s.id, ...f }); toast.success('Merci, la Guest House est prévenue de votre départ.'); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return createPortal(   // hors de la carte animée : une fenêtre fixe y resterait enfermée
    <div className="ghx" style={{ padding: 0 }}><style>{STYLE_GH}</style>
      <Fenetre titre="Mon départ" sous={`Chambre ${s.chambre || s.appartement}`} onClose={onClose} largeur={420} pied={<Btn genre="plein" disabled={occupe || !f.date} onClick={envoyer} style={{ flex: 1 }}>Prévenir la Guest House</Btn>}>
        <div style={{ display: 'grid', gap: 14 }}>
          <div role="group" aria-label="Je pars vers" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>{VERS.map(([k, l]) => <Btn key={k} aria-pressed={f.vers === k} onClick={() => setF({ ...f, vers: k })} style={{ minHeight: 48, padding: '0 6px' }}>{l}</Btn>)}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: 10 }}><Champ label="Date"><input type="date" className="ghx-in" min={jourLocal()} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Champ>
            <Champ label="Heure"><input type="time" className="ghx-in" value={f.heure} onChange={e => setF({ ...f, heure: e.target.value })} /></Champ></div>
          <div style={{ color: C.texte }}>Si votre départ change, revenez le modifier ici.</div>
        </div>
      </Fenetre></div>, document.body)
}

function Ligne({ ico, titre, chambre, detail, ici, onProbleme }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: ici ? 14 : '12px 0', ...(ici ? { borderRadius: 14, background: '#eceef8', marginBottom: 8 } : { borderTop: '1px solid #eceff6' }) }}>
      <span style={{ width: 44, height: 44, borderRadius: 13, display: 'grid', placeItems: 'center', background: ici ? BLEU : '#f3f4f8', color: ici ? '#fff' : DOUX, flexShrink: 0 }}><Ico n={ico} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>{ici && <div style={{ fontSize: 12.5, fontWeight: 700, color: BLEU }}>Vous êtes ici</div>}
        <div style={{ fontWeight: 700, fontSize: ici ? 19 : 15, color: ENCRE, overflowWrap: 'anywhere' }}>{chambre}</div>
        <div style={{ fontSize: 13, color: DOUX }}><span>{titre}</span>{detail && <>, <span>{detail}</span></>}</div></div>
      {onProbleme && <button type="button" onClick={onProbleme} aria-label={`Signaler une panne dans la chambre ${chambre}`} style={{ minHeight: 44, padding: '0 12px', borderRadius: 11, border: '1px solid #dfe3ee', background: '#fff', color: BLEU, fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Ico n="outil" t={16} />Panne</button>}
    </div>
  )
}

const BOUTON = { flex: '1 1 90px', minHeight: 44, padding: '0 12px', borderRadius: 11, border: '1px solid #dfe3ee', background: '#fff', color: BLEU, font: "600 13px/1.2 'IBM Plex Sans', sans-serif", cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }
const CARTE = { background: '#fff', borderRadius: 18, padding: '14px 16px 16px', border: '1px solid rgba(15,26,46,.06)', boxShadow: '0 6px 18px -10px rgba(6,20,46,.22)' }

/** Chauffeur : les transferts aéroport qu'il assure. « Pris en charge » puis « Déposé » mettent tout le reste à jour. */
function MesCourses({ courses, onFait }) {
  const [occupe, setOccupe] = useState(null)
  const etape = async (c, e) => {
    setOccupe(c.id)
    try { await guesthouseAPI.transferts.etape(c.id, e); toast.success(e === 'fait' ? 'Transfert terminé, merci.' : 'Bonne route.'); await onFait() } catch (x) { toast.error(messageErreur(x)) } finally { setOccupe(null) }
  }
  return (
    <section aria-labelledby="mes-transferts" className="ghx" style={{ ...CARTE, margin: 0, maxWidth: 'none' }}><style>{STYLE_GH}</style>
      <h2 id="mes-transferts" style={{ marginBottom: 4 }}>Mes transferts aéroport</h2>
      {courses.map(c => (
        <div key={c.id} style={{ padding: '12px 0', borderTop: '1px solid #eceff6', display: 'grid', gap: 8 }}>
          <div><div style={{ fontWeight: 700, fontSize: 16, overflowWrap: 'anywhere' }}>{c.nom}</div>
            <div style={{ color: C.texte }}><span>{nomEtape(`transfert_${c.sens}`, c.hotel)}</span>, {quandEtape({ date: c.date, heure: c.heure })}</div>
            <div className="ghx-doux" style={{ overflowWrap: 'anywhere' }}>{[c.numero_vol && `Vol ${c.numero_vol}`, c.sens === 'depart' && c.heure_vol && `embarquement ${c.heure_vol}`, c.maison, c.adresse, c.point_rdv, c.vehicule].filter(Boolean).join(', ')}</div></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{c.telephone && <a className="ghx-btn" href={`tel:${c.telephone}`}>Appeler</a>}{c.position && <a className="ghx-btn" href={`https://www.google.com/maps/dir/?api=1&destination=${c.position.join(',')}`} target="_blank" rel="noreferrer">Itinéraire</a>}
            {c.possible && <Btn genre="plein" disabled={occupe === c.id} onClick={() => etape(c, c.statut === 'en_route' ? 'fait' : 'en_route')} style={{ flex: 1 }}>{c.statut === 'en_route' ? 'Déposé' : 'Pris en charge'}</Btn>}</div>
        </div>))}
    </section>
  )
}

export default function MonLogement({ expatrie, mobilite }) {
  const aller = useNavigate(), [d, setD] = useState(null), [depart, setDepart] = useState(null), [billet, setBillet] = useState(null), [hotel, setHotel] = useState(null)   // hotel : {} = nouveau, {id} = à modifier
  const charger = () => guesthouseAPI.monLogement().then(r => setD(r.data)).catch(() => {})
  useEffect(() => { charger() }, [])
  if (!d) return null
  const courses = d.courses?.length > 0 && <MesCourses courses={d.courses} onFait={charger} />
  if (!expatrie && !d.guest_house.length) return courses || null
  const panne = c => () => aller(`/maintenance?residence=${encodeURIComponent(c)}`)
  const periode = s => <><span>{s.en_cours ? 'Depuis le' : 'À partir du'}</span> {jour(s.arrivee)}{s.depart && <> <span>jusqu'au</span> {jour(s.depart)}</>}</>
  const loge = d.camp?.occupee || d.guest_house.some(s => s.en_cours)
  const actions = [mobilite && ['voyage', 'Signaler un voyage', '/demandes?nouveau=voyage'], ['lit', 'Demander une chambre', '/demandes?nouveau=reservation_residence'], !d.guest_house.some(s => s.hotel) && ['maison', 'Indiquer mon hôtel', 'hotel'], loge && ['bulle', 'Faire une plainte', '/plaintes']].filter(Boolean)
  // Une personne dort à un seul endroit : le lieu actuel d'abord, l'autre (chambre gardée, séjour à venir) ensuite
  const camp = d.camp && <Ligne ico="camp" titre={['Camp', d.camp.bloc].filter(Boolean).join(' · ')} chambre={d.camp.chambre} ici={d.camp.occupee} detail={d.camp.occupee ? '' : 'gardée pendant votre absence'} onProbleme={d.camp.occupee ? panne(d.camp.chambre) : null} />
  return (
    <>{courses}
    <section className="acc-reveal" aria-labelledby="mon-logement" style={{ ...CARTE, animationDelay: '170ms' }}>
      <h2 id="mon-logement" style={{ margin: '0 0 8px', fontSize: 15, color: ENCRE }}>Mon logement</h2>
      {!d.camp && !d.guest_house.length && <p style={{ margin: '0 0 8px', fontSize: 14, color: DOUX }}>Aucune chambre pour le moment</p>}
      {d.camp?.occupee && camp}
      {d.guest_house.map(s => s.hotel ? <React.Fragment key={s.id}><Ligne ico="lit" titre={s.hotel_adresse || 'Hôtel'} chambre={s.hotel_nom ? <>{s.hotel_nom}{s.hotel_chambre && <span style={{ display: 'block', fontSize: 15 }}><span>Chambre</span> {s.hotel_chambre}</span>}</> : 'Hôtel à préciser'} detail={periode(s)} ici={s.en_cours} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>{s.hotel_tel && <a href={`tel:${s.hotel_tel}`} style={BOUTON}>Appeler l'hôtel</a>}
          {s.hotel_nom && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.position ? s.position.join(',') : `${s.hotel_nom} ${s.hotel_adresse}`)}`} target="_blank" rel="noreferrer" style={BOUTON}>Voir sur la carte</a>}<button type="button" onClick={() => setHotel({ id: s.id })} style={BOUTON}>Modifier</button></div></React.Fragment> : <React.Fragment key={s.id}><Ligne ico="maison" titre={s.maison} chambre={s.chambre || s.appartement} detail={periode(s)} ici={s.en_cours} onProbleme={s.en_cours && s.chambre ? panne(s.chambre) : null} />
        <button type="button" onClick={() => setDepart(s)} style={{ width: '100%', minHeight: 48, display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', marginBottom: 10, borderRadius: 12, border: 0, background: s.depart ? '#f3f4f8' : '#fff3d1', color: s.depart ? ENCRE : '#7a4c00', font: "600 14px/1.3 'IBM Plex Sans', sans-serif", textAlign: 'left', cursor: 'pointer' }}><Ico n="voyage" t={19} />
          <span style={{ flex: 1 }}>{s.depart ? <><span>Départ</span> {jour(s.depart)} {suiteDepart(s)}</> : 'Indiquez quand vous repartez'}</span><span style={{ color: BLEU }}>{s.depart ? 'Modifier' : 'Indiquer'}</span></button></React.Fragment>)}
      {d.camp && !d.camp.occupee && camp}
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${actions.length > 3 ? 2 : actions.length}, minmax(0, 1fr))`, gap: 8, marginTop: 6 }}>{actions.map(([i, l, u], k) => (
        <button key={u} type="button" onClick={() => (u === 'hotel' ? setHotel({}) : aller(u))} style={{ minHeight: 74, padding: '10px 6px', borderRadius: 13, border: k ? '1px solid #dfe3ee' : `1px solid ${BLEU}`, background: k ? '#fff' : BLEU, color: k ? ENCRE : '#fff', font: "600 12.5px/1.25 'IBM Plex Sans', sans-serif", cursor: 'pointer', display: 'grid', justifyItems: 'center', alignContent: 'center', gap: 6 }}><span style={{ color: k ? BLEU : '#f2b01e', display: 'flex' }}><Ico n={i} /></span>{l}</button>))}</div>
      {d.parcours && <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #eceff6' }}><style>{STYLE_PARCOURS}</style>
        <h2 style={{ margin: '0 0 12px', fontSize: 15, color: ENCRE }}>Mon parcours</h2><Fil etapes={d.parcours.etapes} actions={['billet', 'hotel']} onAction={e => (e.action === 'hotel' ? setHotel({ id: e.sejour }) : setBillet(e))} /></div>}
      {hotel && createPortal(<div className="ghx" style={{ padding: 0 }}><style>{STYLE_GH}</style><FenetreHotel id={hotel.id} onClose={() => setHotel(null)} onFait={() => { setHotel(null); charger() }} /></div>, document.body)}
      {billet && createPortal(<div className="ghx" style={{ padding: 0 }}><style>{STYLE_GH}</style><FenetreBillet etape={billet} onClose={() => setBillet(null)} onFait={() => { setBillet(null); charger() }} /></div>, document.body)}
      {depart && <MonDepart s={depart} onClose={() => setDepart(null)} onFait={() => { setDepart(null); charger() }} />}
    </section></>
  )
}
