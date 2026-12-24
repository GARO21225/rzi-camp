// Un voyage change (étape 2 du plan, 23/12/2026) : traiter l'écart avec la chambre réservée, et relire toute l'histoire
// d'une demande. Règles et calculs : backend guesthouse/suivi.py ; ici, seulement l'affichage et le choix de l'Admin.
import React, { useCallback, useEffect, useState } from 'react'
import { demandes as demandesAPI, guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { avecAccord } from './Sejour'
import { Badge, Btn, C, Champ, Fenetre, messageErreur, STYLE_GH } from './ui'

const quand = d => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const Avant = ({ children }) => <span style={{ color: C.doux, textDecoration: 'line-through' }}>{children}</span>

/** Contenu commun : ce que dit la chambre, ce que demande la personne, et les choix possibles. */
export function ChoixEcart({ ecart: e, onFait }) {
  const [occupe, setOccupe] = useState(false), [libres, setLibres] = useState(null), [piece, setPiece] = useState('')
  const appliquable = e.changements.length > 0
  const agir = async (action, d, message) => {
    setOccupe(true)
    try {
      if (await avecAccord(accord => guesthouseAPI.suivreDemande(e.sejour, { action, ...d, ...accord })) === null) { setOccupe(false); return }
      toast.success(message); onFait()
    } catch (err) {
      if (err?.response?.data?.chambre_prise) {
        try {
          const du = e.appliquer.date_arrivee || e.date, au = e.appliquer.date_depart || du
          setLibres((await guesthouseAPI.chambresLibres(du, au)).data.chambres || [])
        } catch { toast.error(messageErreur(err)) }
      } else toast.error(messageErreur(err))
      setOccupe(false)
    }
  }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {e.plus_besoin ? <div>La demande ne prévoit plus de logement à la Guest House, mais la réservation existe toujours.</div> : <>
        {appliquable && <div><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead><tr style={{ textAlign: 'left', color: C.doux }}><th style={{ fontWeight: 600, padding: '4px 8px 4px 0' }}><span className="lecteur-ecran">Information</span></th><th style={{ fontWeight: 600, padding: '4px 8px' }}>Réservé</th><th style={{ fontWeight: 600, padding: '4px 0 4px 8px' }}>Demandé</th></tr></thead>
          <tbody>{e.changements.map(c => <tr key={c.champ} style={{ borderTop: `1px solid ${C.filet}` }}><th scope="row" style={{ textAlign: 'left', fontWeight: 500, padding: '8px 8px 8px 0' }}>{c.libelle}</th>
            <td className="ghx-num" style={{ padding: 8 }}><Avant>{c.chambre}</Avant></td><td className="ghx-num" style={{ padding: '8px 0 8px 8px', fontWeight: 700 }}>{c.demande}</td></tr>)}</tbody></table></div>}
        {e.voyage && <div style={{ background: C.ambreClair, color: C.ambre, borderRadius: 9, padding: '9px 12px', fontSize: 14 }}><b>{e.voyage}.</b> Vérifiez que les dates de la chambre conviennent toujours.</div>}
      </>}
      {libres && (libres.length ? <Champ label={`La chambre ${e.lieu} est prise sur ces dates. ${libres.length} libre${libres.length > 1 ? 's' : ''} :`}>
        <select className="ghx-in" value={piece} onChange={x => setPiece(x.target.value)}><option value="">Choisir une chambre…</option>{libres.map(c => <option key={c.id} value={c.id}>{c.code} · {c.appartement_code} · {c.niveau}{c.titulaire ? ` · chambre de ${c.titulaire}` : ''}</option>)}</select></Champ>
        : <div role="alert" style={{ background: C.ambreClair, color: C.ambre, borderRadius: 9, padding: '9px 12px', fontWeight: 600, fontSize: 14 }}>La Guest House est complète sur les nouvelles dates. Rien n'a changé : gardez la réservation, ou logez la personne à l'hôtel depuis « Parcours ».</div>)}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {e.plus_besoin && <Btn genre="danger" disabled={occupe} onClick={() => agir('annuler', {}, 'Réservation annulée, la chambre est libérée.')}>Annuler la réservation</Btn>}
        {appliquable && !(libres && !libres.length) && <Btn genre="plein" disabled={occupe || (libres && !piece)} onClick={() => agir('appliquer', piece ? { piece } : {}, 'Réservation mise à jour, le résident est prévenu.')}>{libres ? 'Changer de chambre et de dates' : 'Appliquer les nouvelles dates'}</Btn>}
        <Btn disabled={occupe} onClick={() => agir('garder', {}, 'Réservation gardée telle quelle.')}>Garder la réservation</Btn>
      </div>
    </div>
  )
}

export const FenetreEcart = ({ ecart: e, onClose, onFait }) => (
  <Fenetre titre={e.nom} sous={`${e.hotel ? '' : 'Chambre '}${e.lieu}, réservation à vérifier`} onClose={onClose}><ChoixEcart ecart={e} onFait={onFait} /></Fenetre>
)

const GENRE = { demande: ['marque', 'Demande'], voyage: ['bleu', 'Voyage'], sejour: ['ambre', 'Logement'] }

/** Le contenu seul : dans sa propre fenêtre, ou au bas du détail d'une demande. */
export function CorpsHistorique({ demande: d, onChange }) {
  const [x, setX] = useState(null), [panne, setPanne] = useState(false)
  const charger = useCallback(() => { setPanne(false); demandesAPI.historique(d.id).then(r => setX(r.data)).catch(() => setPanne(true)) }, [d.id])
  useEffect(() => { charger() }, [charger])
  return (
    <>
          {panne ? <div role="alert">L'historique n'a pas pu être chargé. <Btn petit onClick={charger}>Réessayer</Btn></div> : !x ? <div role="status" className="ghx-doux">Chargement…</div> : <>
            {x.ecart && <section style={{ border: '1px solid #e3c48b', borderRadius: 12, padding: 14, marginBottom: 20 }}><h3 style={{ margin: '0 0 10px', fontSize: 15 }}>{x.ecart.hotel ? '' : 'Chambre '}{x.ecart.lieu} : la réservation ne suit plus la demande</h3>
              <ChoixEcart ecart={x.ecart} onFait={() => { charger(); onChange?.() }} /></section>}
            <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>{x.lignes.map((l, i) => { const [ton, nom] = GENRE[l.genre]; return (
              <li key={i} style={{ padding: '14px 0', borderTop: i ? `1px solid ${C.filet}` : 0 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}><Badge ton={ton}>{nom}</Badge><b>{l.titre || 'Modification'}</b></div>
                <div className="ghx-doux" style={{ marginBottom: 6 }}>{quand(l.date)}, par {l.par}</div>
                {l.valeurs && <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(0, auto) minmax(0, 1fr)', gap: '3px 14px', fontSize: 14 }}>{l.valeurs.map(v => <React.Fragment key={v.champ}><dt style={{ color: C.doux }}>{v.champ}</dt><dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{v.valeur}</dd></React.Fragment>)}</dl>}
                {l.changements && <ul style={{ margin: 0, padding: 0, listStyle: 'none', fontSize: 14, display: 'grid', gap: 3 }}>{l.changements.map(c => <li key={c.champ} style={{ overflowWrap: 'anywhere' }}>{c.champ} : <Avant>{c.avant}</Avant> <span aria-label="devient">→</span> <b>{c.apres}</b></li>)}</ul>}
                {l.prevenus?.length > 0 && <div className="ghx-doux" style={{ marginTop: 6 }}>Prévenus : {l.prevenus.map(p => `${p.nom}${p.lu ? ' (lu)' : ''}`).join(', ')}</div>}
              </li>) })}</ol></>}
    </>
  )
}

export default function HistoriqueDemande({ demande: d, onClose, onChange }) {
  return (
    <><style>{STYLE_GH}</style>
      <Fenetre panneau largeur={560} titre={`Historique, ${d.type_label || 'demande'}`} sous={d.demandeur_nom} onClose={onClose}>
        <div className="ghx" style={{ padding: 0, background: 'none' }}><CorpsHistorique demande={d} onChange={onChange} /></div>
      </Fenetre></>
  )
}
