// Loger ou refuser une demande d'hébergement (Guest House) : chambres RÉELLEMENT libres sur les dates ; si aucune,
// hôtel ou « se loge par ses propres moyens ». La personne est prévenue par le serveur dans tous les cas.
import React, { useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { Btn, C, Champ, Fenetre, messageErreur } from './ui'
import { avecAccord } from './Sejour'
import { TYPES_RESIDENT } from '../../pages/GuestHouse'

const j = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : '—')

export function FenetreLoger({ demande, onClose, onFait }) {
  const [libres, setLibres] = useState(null)
  const [piece, setPiece] = useState('')
  const [type, setType] = useState(demande.transit ? 'transitoire' : '')
  const [ext, setExt] = useState(null)
  const [occupe, setOccupe] = useState(false), [hotels, setHotels] = useState([])
  useEffect(() => { guesthouseAPI.hotels.proposes().then(r => setHotels(r.data)).catch(() => {}) }, [])
  useEffect(() => {
    let vivant = true
    guesthouseAPI.chambresLibres(demande.date_debut, demande.date_fin || demande.date_debut).then(r => {
      if (!vivant) return
      const l = r.data.chambres || []
      setLibres(l)
      if (!l.length) setExt({ solution: 'hotel', nom_hotel: '', adresse: '', notes: '' })
    }).catch(e => { toast.error(messageErreur(e)); onClose() })
    return () => { vivant = false }
  }, [demande.id])   // eslint-disable-line react-hooks/exhaustive-deps
  const envoyer = async (appel, message) => {
    setOccupe(true)
    try { if (await avecAccord(appel) === null) { setOccupe(false); return } toast.success(message); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  const valider = () => ext
    ? envoyer(() => guesthouseAPI.horsGuestHouse(demande.id, ext), ext.solution === 'hotel' ? "Hébergement à l'hôtel enregistré, la personne est prévenue." : 'Enregistré : la personne se loge par ses propres moyens (prévenue).')
    : envoyer(accord => guesthouseAPI.attribuer(demande.id, { piece, type_resident: type, ...accord }), demande.transit ? 'Chambre attribuée, le voyageur est prévenu.' : 'Chambre attribuée : demande validée, le résident est prévenu.')
  const maj = (k, v) => setExt(x => ({ ...x, [k]: v }))
  return (
    <Fenetre titre={`Loger ${demande.nom}`} sous={`${demande.transit ? 'Passage pendant son voyage · ' : ''}du ${j(demande.date_debut)} au ${j(demande.date_fin)}`} onClose={onClose}
      pied={<><Btn genre="plein" disabled={occupe || libres === null || (!ext && !piece)} onClick={valider} style={{ flex: 1 }}>{ext ? 'Valider cette solution' : 'Attribuer la chambre'}</Btn>
        {libres?.length > 0 && <Btn onClick={() => setExt(ext ? null : { solution: 'hotel', nom_hotel: '', adresse: '', notes: '' })}>{ext ? 'Chambres libres' : 'Autre solution'}</Btn>}</>}>
      {libres === null ? <div role="status" className="ghx-doux">Recherche des chambres libres…</div> : !ext ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <Champ label={`Chambre (${libres.length} libre${libres.length > 1 ? 's' : ''} sur ces dates)`}>
            <select className="ghx-in" value={piece} onChange={e => setPiece(e.target.value)}>
              <option value="">Choisir…</option>
              {libres.map(c => <option key={c.id} value={c.id}>{c.code} · {c.appartement_code} · {c.niveau}{c.titulaire ? ` · chambre de ${c.titulaire}` : ''}</option>)}
            </select></Champ>
          <Champ label="Type de résident (facultatif)">
            <select className="ghx-in" value={type} onChange={e => setType(e.target.value)}>
              <option value="">Non précisé</option>{TYPES_RESIDENT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></Champ>
          <div className="ghx-doux">{demande.transit ? 'Le voyageur est prévenu de sa chambre ; son voyage garde sa propre validation.' : 'La demande est validée en même temps et le résident est prévenu.'}</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ background: C.ambreClair, color: C.ambre, borderRadius: 9, padding: '9px 12px', fontWeight: 600, fontSize: 13.5 }}>
            {libres.length === 0 ? 'La Guest House est complète sur ces dates.' : 'Sans chambre à la Guest House.'}</div>
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 4 }}>
            <legend className="ghx-champ" style={{ marginBottom: 4 }}>Solution</legend>
            {[['hotel', "Hébergé à l'hôtel"], ['autonome', 'Se loge par ses propres moyens']].map(([v, l]) => (
              <label key={v} style={{ display: 'flex', gap: 9, alignItems: 'center', minHeight: 40, cursor: 'pointer' }}>
                <input type="radio" name="sol-gh" checked={ext.solution === v} onChange={() => maj('solution', v)} style={{ accentColor: C.marque, width: 18, height: 18 }} />{l}</label>))}
          </fieldset>
          {ext.solution === 'hotel' && <>
            <Champ label="Nom de l'hôtel (conseillé)"><input className="ghx-in" value={ext.nom_hotel} list="gh-hotels-proposes" onChange={e => { const h = hotels.find(x => x.nom === e.target.value); setExt(x => ({ ...x, nom_hotel: e.target.value, ...(h ? { adresse: h.adresse, telephone: h.telephone } : {}) })) }} /><datalist id="gh-hotels-proposes">{hotels.map(h => <option key={h.id} value={h.nom} />)}</datalist></Champ>
            <Champ label="Adresse ou quartier (facultatif)"><input className="ghx-in" value={ext.adresse} onChange={e => maj('adresse', e.target.value)} /></Champ>
            <Champ label="Numéro de chambre à l'hôtel (facultatif)"><input className="ghx-in" value={ext.chambre_hotel || ''} onChange={e => maj('chambre_hotel', e.target.value)} /></Champ>
            <Champ label="Téléphone de l'hôtel (facultatif)"><input type="tel" className="ghx-in" value={ext.telephone || ''} onChange={e => maj('telephone', e.target.value)} /></Champ></>}
          <Champ label="Message pour la personne (facultatif)"><textarea className="ghx-in" rows={2} value={ext.notes} onChange={e => maj('notes', e.target.value)} /></Champ>
        </div>
      )}
    </Fenetre>
  )
}

export function FenetreRefus({ demande, onClose, onFait }) {
  const [motif, setMotif] = useState('')
  const [occupe, setOccupe] = useState(false)
  const refuser = async () => {
    setOccupe(true)
    try { await guesthouseAPI.refuser(demande.id, motif.trim()); toast.success('Demande refusée, le demandeur est prévenu.'); onFait() }
    catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={`Refuser la demande de ${demande.nom}`} onClose={onClose} largeur={440}
      pied={<><Btn genre="danger" disabled={occupe || !motif.trim()} onClick={refuser} style={{ flex: 1 }}>Refuser la demande</Btn><Btn onClick={onClose}>Annuler</Btn></>}>
      <Champ label="Motif, transmis au demandeur"><textarea className="ghx-in" rows={3} value={motif} onChange={e => setMotif(e.target.value)} /></Champ>
    </Fenetre>
  )
}
