// Arrivée et départ d'un résident de la Guest House (23/12/2026) : tableau de bord, fiche d'une chambre et Paramétrage
// ouvrent la même fenêtre. La chambre reste occupée tant que « Parti » n'est pas confirmé (serveur : guesthouse/sejours.py).
import React, { useEffect, useMemo, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast, confirmDialog } from '../../toast'
import { Btn, C, Champ, Fenetre, messageErreur, STYLE_GH } from './ui'
import ChoixSaisie from './ChoixSaisie'
import { groupesDestinations } from '../../utils/destinations'
import { ajouterJours, jourLocal } from '../../utils/occupationGH'

const O = guesthouseAPI.occupations
const fr = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : 'sans date')
/** Règles du camp à confirmer (réponses 409) : la personne occupe déjà une autre chambre, ou la chambre est celle d'un résident permanent
 *  absent. On demande, puis `appel` repart avec l'accord ({ reaffectation, ignorer_conflit_residence }). null = refusé. */
export async function avecAccord(appel) {
  let accord = {}
  for (;;) {
    try { return await appel(accord) } catch (e) {
      const d = e.response?.status === 409 ? e.response.data : null
      if (d?.reaffectation_requise && !accord.reaffectation) {
        if (!await confirmDialog(`${d.error} La déplacer dans la nouvelle chambre ? La chambre ${d.ancienne_chambre} sera libérée.`)) return null
        accord = { ...accord, reaffectation: true }
      } else if (d?.conflit_residence_principale && !accord.ignorer_conflit_residence) {
        if (!await confirmDialog(`${d.error} Attribuer quand même ?`)) return null
        accord = { ...accord, ignorer_conflit_residence: true }
      } else throw e
    }
  }
}
export const TYPE_COURT = { transitoire: 'Transitoire', semi_resident: 'Semi-résident', permanent: 'Permanent', '': 'Non précisé' }

const VERS = [['camp', 'Au camp'], ['aeroport', "À l'aéroport, pour un vol"], ['autre', 'Ailleurs'], ['', 'Je ne sais pas encore']]
/** Où part la personne ? Comme « Il part » au camp : la réponse ouvre son voyage (serveur : guesthouse/departs.py). */
function OuPart({ id, s, setS, prevu, inconnu }) {
  const v = prevu?.voyage, lieux = useMemo(() => groupesDestinations(s.vers === 'aeroport'), [s.vers])
  return (
    <fieldset style={{ border: 0, margin: '14px 0 0', padding: 0 }}>
      <legend className="ghx-champ" style={{ marginBottom: 2 }}>Où va cette personne ?</legend>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))' }}>{VERS.filter(([k]) => k || inconnu).map(([k, l]) => (
        <label key={k || 'non'} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, cursor: 'pointer' }}>
          <input type="radio" name={`vers-${id}`} checked={s.vers === k} onChange={() => setS({ ...s, vers: k })} style={{ width: 18, height: 18, accentColor: C.marque }} />{l}</label>))}</div>
      {['aeroport', 'autre'].includes(s.vers) && <div style={{ display: 'grid', gap: 10, marginTop: 6 }}>
        <ChoixSaisie label="Destination (ville ou pays)" libre maxLength={150} groupes={lieux} valeur={s.destination} onChange={destination => setS({ ...s, destination })} />
        {s.vers === 'aeroport' && <Champ label="Numéro du vol (facultatif)"><input className="ghx-in" maxLength={30} value={s.vol} onChange={e => setS({ ...s, vol: e.target.value })} /></Champ>}</div>}
      <p className="ghx-doux" style={{ margin: '10px 0 0' }}>{s.vers === '' ? 'La chambre est libérée. La destination restera à préciser dans « À faire ».'
        : s.vers && v && (s.vers === 'camp') === /camp/i.test(v.destination) ? `Son voyage vers ${v.destination} est déjà prévu : il sera utilisé.`
          : prevu && !prevu.avec_fiche ? "Nom sans fiche du personnel : la destination est notée, sans voyage."
            : /abidjan/i.test(s.destination) && s.vers !== 'camp' ? 'Reste à Abidjan : aucun voyage à ouvrir.' : s.vers != null ? 'Son voyage est ouvert dans le Centre de Mobilité.' : ''}</p>
    </fieldset>
  )
}
const suitePrete = s => s.vers === '' || s.vers === 'camp' || (!!s.vers && s.destination.trim().length > 1)

/** sejour : { id, occupant_nom | occupant, date_arrivee, date_depart, statut, piece_code | chambre } ; genre : 'arrivee' | 'depart' | 'destination' (déjà parti, on ne savait pas où) */
export function FenetreSejour({ sejour: s, genre, onClose, onFait }) {
  const aujourdhui = jourLocal(), nom = s.occupant_nom || s.occupant || 'Cette personne', chambre = s.piece_code || s.chambre || ''
  const [choix, setChoix] = useState({ arrivee: 'arriver', destination: 'preciser' }[genre] || 'partir')
  const [date, setDate] = useState(genre === 'arrivee' && s.date_arrivee < aujourdhui ? s.date_arrivee : aujourdhui)
  const [fin, setFin] = useState(s.date_depart && s.date_depart > aujourdhui ? s.date_depart : ajouterJours(aujourdhui, 1))
  const [occupe, setOccupe] = useState(false)
  const [suite, setSuite] = useState({ vers: null, destination: '', vol: '' }), [prevu, setPrevu] = useState(null)
  useEffect(() => {
    if (genre === 'arrivee') return
    O.suite(s.id).then(r => { setPrevu(r.data); setSuite(x => (x.vers === null ? { vers: r.data.vers || null, destination: r.data.destination, vol: r.data.vol } : x)) }).catch(() => {})
  }, [s.id, genre])
  const options = genre === 'destination' ? [] : genre === 'arrivee'
    ? [['arriver', 'Est arrivé'], ['absent', 'Ne viendra pas']]
    : [['partir', 'Est parti'], ['prolonger', 'Reste plus longtemps'], ...(s.statut === 'prevue' ? [['absent', "N'est jamais venu"]] : [])]
  const faire = {
    arriver: [() => avecAccord(a => O.arriver(s.id, date, a.reaffectation)), `Arrivée de ${nom} enregistrée.`, "Confirmer l'arrivée"],
    preciser: [() => O.preciser(s.id, suite), `Destination de ${nom} enregistrée.`, 'Enregistrer la destination'],
    partir: [() => O.partir(s.id, { date, ...suite }), `Départ de ${nom} enregistré${chambre ? `, la chambre ${chambre} est libre` : ''}.`, 'Confirmer le départ'],
    prolonger: [() => O.update(s.id, { date_depart: fin }), `Départ de ${nom} reporté au ${fr(fin)}.`, 'Enregistrer la nouvelle date'],
    absent: [() => O.delete(s.id), `Séjour de ${nom} annulé.`, 'Annuler le séjour'],
  }[choix]
  const valider = async () => {
    setOccupe(true)
    try { const r = await faire[0](); if (!r) { setOccupe(false); return } toast.success(faire[1]); if (r.data?.camp_libere?.length) toast.info(`Sa chambre au camp (${r.data.camp_libere.join(', ')}) est libérée.`); if (r.data?.voyage) toast.info(`Voyage vers ${r.data.voyage.destination} dans le Centre de Mobilité.`); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <div className="ghx" style={{ padding: 0 }}><style>{STYLE_GH}</style>
      <Fenetre titre={nom} sous={`${chambre ? `Chambre ${chambre} · ` : ''}prévu du ${fr(s.date_arrivee)} au ${s.date_depart ? fr(s.date_depart) : '?'}`} onClose={onClose} largeur={440}
        pied={<><Btn genre={choix === 'absent' ? 'danger' : 'plein'} disabled={occupe || (choix === 'prolonger' ? !fin : !date) || (['partir', 'preciser'].includes(choix) && !suitePrete(suite))} onClick={valider} style={{ flex: 1 }}>{faire[2]}</Btn><Btn onClick={onClose}>Fermer</Btn></>}>
        {options.length > 0 && <fieldset style={{ border: 0, margin: '0 0 12px', padding: 0, display: 'grid', gap: 2 }}>
          <legend className="ghx-champ" style={{ marginBottom: 2 }}>Cette personne</legend>
          {options.map(([k, l]) => (
            <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, cursor: 'pointer' }}>
              <input type="radio" name={`sejour-${s.id}`} checked={choix === k} onChange={() => setChoix(k)} style={{ width: 18, height: 18, accentColor: C.marque }} />{l}</label>))}
        </fieldset>}
        {(choix === 'arriver' || choix === 'partir') && <Champ label={choix === 'arriver' ? "Date réelle d'arrivée" : 'Date réelle de départ'}>
          <input type="date" className="ghx-in" value={date} max={aujourdhui} min={choix === 'partir' ? s.date_arrivee : undefined} onChange={e => setDate(e.target.value)} /></Champ>}
        {choix === 'prolonger' && <Champ label="Nouvelle date de départ"><input type="date" className="ghx-in" value={fin} min={aujourdhui} onChange={e => setFin(e.target.value)} /></Champ>}
        {['partir', 'preciser'].includes(choix) && <OuPart id={s.id} s={suite} setS={setSuite} prevu={prevu} inconnu={choix === 'partir'} />}
        <p className="ghx-doux" style={{ margin: '10px 0 0' }}>{{ arriver: 'La chambre est occupée à partir de cette date.', partir: "La chambre redevient libre et le séjour passe dans l'historique.",
          prolonger: 'Refusé si la chambre est déjà réservée pour quelqu\'un d\'autre à ces dates.', absent: "La chambre redevient libre. Le séjour annulé reste dans l'historique." }[choix]}</p>
      </Fenetre>
    </div>
  )
}

/** Boutons d'un séjour ouvert : « Arrivé » s'il est attendu, « Départ » s'il est commencé. */
export function BoutonsSejour({ sejour, onFait }) {
  const [genre, setGenre] = useState(null)
  if (!['prevue', 'en_cours'].includes(sejour.statut)) return null
  return (
    <span className="ghx" style={{ padding: 0, margin: 0, display: 'inline-flex', gap: 6 }}><style>{STYLE_GH}</style>
      {sejour.statut === 'prevue' && <Btn petit genre="plein" onClick={() => setGenre('arrivee')}>Arrivé</Btn>}
      {sejour.date_arrivee <= jourLocal() && <Btn petit onClick={() => setGenre('depart')}>Départ</Btn>}
      {genre && <FenetreSejour sejour={sejour} genre={genre} onClose={() => setGenre(null)} onFait={() => { setGenre(null); onFait?.() }} />}
    </span>
  )
}
