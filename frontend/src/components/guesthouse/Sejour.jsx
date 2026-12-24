// Arrivée et départ d'un résident de la Guest House (23/12/2026) : tableau de bord, fiche d'une chambre et Paramétrage
// ouvrent la même fenêtre. La chambre reste occupée tant que « Parti » n'est pas confirmé (serveur : guesthouse/sejours.py).
import React, { useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast, confirmDialog } from '../../toast'
import { Btn, C, Champ, Fenetre, messageErreur, STYLE_GH } from './ui'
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

/** sejour : { id, occupant_nom | occupant, date_arrivee, date_depart, statut, piece_code | chambre } ; genre : 'arrivee' | 'depart' */
export function FenetreSejour({ sejour: s, genre, onClose, onFait }) {
  const aujourdhui = jourLocal(), nom = s.occupant_nom || s.occupant || 'Cette personne', chambre = s.piece_code || s.chambre || ''
  const [choix, setChoix] = useState(genre === 'arrivee' ? 'arriver' : 'partir')
  const [date, setDate] = useState(genre === 'arrivee' && s.date_arrivee < aujourdhui ? s.date_arrivee : aujourdhui)
  const [fin, setFin] = useState(s.date_depart && s.date_depart > aujourdhui ? s.date_depart : ajouterJours(aujourdhui, 1))
  const [occupe, setOccupe] = useState(false)
  const options = genre === 'arrivee'
    ? [['arriver', 'Est arrivé'], ['absent', 'Ne viendra pas']]
    : [['partir', 'Est parti'], ['prolonger', 'Reste plus longtemps'], ...(s.statut === 'prevue' ? [['absent', "N'est jamais venu"]] : [])]
  const faire = {
    arriver: [() => avecAccord(a => O.arriver(s.id, date, a.reaffectation)), `Arrivée de ${nom} enregistrée.`, "Confirmer l'arrivée"],
    partir: [() => O.partir(s.id, date), `Départ de ${nom} enregistré${chambre ? `, la chambre ${chambre} est libre` : ''}.`, 'Confirmer le départ'],
    prolonger: [() => O.update(s.id, { date_depart: fin }), `Départ de ${nom} reporté au ${fr(fin)}.`, 'Enregistrer la nouvelle date'],
    absent: [() => O.delete(s.id), `Séjour de ${nom} annulé.`, 'Annuler le séjour'],
  }[choix]
  const valider = async () => {
    setOccupe(true)
    try { const r = await faire[0](); if (!r) { setOccupe(false); return } toast.success(faire[1]); if (r.data?.camp_libere?.length) toast.info(`Sa chambre au camp (${r.data.camp_libere.join(', ')}) est libérée.`); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <div className="ghx" style={{ padding: 0 }}><style>{STYLE_GH}</style>
      <Fenetre titre={nom} sous={`${chambre ? `Chambre ${chambre} · ` : ''}prévu du ${fr(s.date_arrivee)} au ${s.date_depart ? fr(s.date_depart) : '?'}`} onClose={onClose} largeur={440}
        pied={<><Btn genre={choix === 'absent' ? 'danger' : 'plein'} disabled={occupe || (choix === 'prolonger' ? !fin : !date)} onClick={valider} style={{ flex: 1 }}>{faire[2]}</Btn><Btn onClick={onClose}>Fermer</Btn></>}>
        <fieldset style={{ border: 0, margin: '0 0 12px', padding: 0, display: 'grid', gap: 2 }}>
          <legend className="ghx-champ" style={{ marginBottom: 2 }}>Cette personne</legend>
          {options.map(([k, l]) => (
            <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, cursor: 'pointer' }}>
              <input type="radio" name={`sejour-${s.id}`} checked={choix === k} onChange={() => setChoix(k)} style={{ width: 18, height: 18, accentColor: C.marque }} />{l}</label>))}
        </fieldset>
        {(choix === 'arriver' || choix === 'partir') && <Champ label={choix === 'arriver' ? "Date réelle d'arrivée" : 'Date réelle de départ'}>
          <input type="date" className="ghx-in" value={date} max={aujourdhui} min={choix === 'partir' ? s.date_arrivee : undefined} onChange={e => setDate(e.target.value)} /></Champ>}
        {choix === 'prolonger' && <Champ label="Nouvelle date de départ"><input type="date" className="ghx-in" value={fin} min={aujourdhui} onChange={e => setFin(e.target.value)} /></Champ>}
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
