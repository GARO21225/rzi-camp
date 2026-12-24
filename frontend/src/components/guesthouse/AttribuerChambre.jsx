// Attribuer une chambre à une personne depuis Résidences ou la fiche de la chambre (24/12/2026, Edgar : « on assigne comment à un
// agent ? »). La chambre est déjà choisie ; toutes les règles (chambre libre sur ces dates, un seul séjour en cours) sont au serveur.
import React, { useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { TYPES_RESIDENT } from '../../pages/GuestHouse'
import { VERS, jourLocal } from '../../utils/occupationGH'
import { avecAccord } from './Sejour'
import { Btn, C, Champ, Fenetre, messageErreur, STYLE_GH } from './ui'

const DEUX = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }
const direction = (valeur, onChange) => <select className="ghx-in" value={valeur} onChange={onChange}><option value="">Non précisé</option>{VERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>

/** chambre = { id, code, appartement_code, prochain?, prochaine_arrivee? } */
export default function AttribuerChambre({ chambre, onClose, onFait }) {
  const aujourdhui = jourLocal()
  const [f, setF] = useState({ personnel: null, occupant_nom: '', date_arrivee: aujourdhui, date_depart: '', type_resident: '', provenance: '', vers: '', heure_depart: '', presente: false })
  const [l, setL] = useState(null), [occupe, setOccupe] = useState(false), [erreur, setErreur] = useState('')
  const maj = k => e => { setErreur(''); setF({ ...f, [k]: e.target.value }) }
  const q = f.occupant_nom.trim(), arrive = f.presente && f.date_arrivee <= aujourdhui
  useEffect(() => {
    if (f.personnel || q.length < 2) { setL(null); return }
    let vivant = true
    const t = setTimeout(async () => {      // « Awa Koné » : le serveur cherche dans le nom OU le prénom, donc mot par mot
      const mots = q.toLowerCase().split(/\s+/).filter(m => m.length > 1).slice(0, 3)
      try {
        const x = (await Promise.all(mots.map(m => guesthouseAPI.personnes(m)))).flatMap(r => r.data), note = p => mots.filter(m => `${p.prenom} ${p.nom} ${p.societe || ''}`.toLowerCase().includes(m)).length
        if (vivant) setL([...new Map(x.map(p => [p.id, p])).values()].sort((a, b) => note(b) - note(a)).slice(0, 8))
      } catch (e) { if (vivant) { setL(null); setErreur(messageErreur(e)) } }
    }, 300)
    return () => { vivant = false; clearTimeout(t) }
  }, [q, f.personnel])
  const enregistrer = async () => {
    setOccupe(true); setErreur('')
    const { presente, ...d } = f      // eslint-disable-line no-unused-vars
    try {
      const r = await avecAccord(accord => guesthouseAPI.occupations.create({ ...d, piece: chambre.id, occupant_nom: q, date_depart: f.date_depart || null, heure_depart: f.heure_depart || null, statut: arrive ? 'en_cours' : 'prevue', ...accord }))
      if (!r) { setOccupe(false); return }
      toast.success(`Chambre ${chambre.code} attribuée à ${q}.`); onFait()
    } catch (e) { setErreur(messageErreur(e)); setOccupe(false) }
  }
  const manque = f.type_resident === 'transitoire' && !f.date_depart
  return (
    <><style>{STYLE_GH}</style>
      <Fenetre titre={`Attribuer la chambre ${chambre.code}`} sous={chambre.appartement_code ? `Appartement ${chambre.appartement_code}` : undefined} onClose={onClose}
        pied={<><Btn genre="plein" disabled={occupe || q.length < 2 || !f.date_arrivee || manque} onClick={enregistrer} style={{ flex: 1 }}>Attribuer la chambre</Btn><Btn onClick={onClose}>Annuler</Btn></>}>
        <div style={{ display: 'grid', gap: 12 }}>
          {chambre.prochain && <div style={{ background: C.ambreClair, color: C.ambre, borderRadius: 9, padding: '9px 12px', fontWeight: 600, fontSize: 13.5 }}>
            Réservée à {chambre.prochain}{chambre.prochaine_arrivee ? ` à partir du ${new Date(`${chambre.prochaine_arrivee}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : ''} : le départ doit avoir lieu avant.</div>}
          {chambre.titulaire && !chambre.titulaire.present && chambre.titulaire.personnel !== f.personnel && <div style={{ background: C.marqueClair, color: C.encre, borderRadius: 9, padding: '9px 12px', fontSize: 13.5 }}>
            Chambre de {chambre.titulaire.nom}, résident permanent{chambre.titulaire.retour ? `, de retour le ${new Date(`${chambre.titulaire.retour}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : ', sans date de retour connue'}.</div>}
          <div>
            <Champ label="Personne"><input data-focus className="ghx-in" autoComplete="off" placeholder="Nom, prénom ou société" value={f.occupant_nom} onChange={e => { setErreur(''); setF({ ...f, occupant_nom: e.target.value, personnel: null }) }} /></Champ>
            {l?.length > 0 && <ul aria-label="Fiches trouvées" style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, border: `1px solid ${C.filet}`, borderRadius: 9, maxHeight: 230, overflowY: 'auto' }}>{l.map(p => (
              <li key={p.id}><button type="button" className="ghx-ligne-l" onClick={() => setF({ ...f, personnel: p.id, occupant_nom: `${p.prenom} ${p.nom}`.trim() })}
                style={{ display: 'block', width: '100%', minHeight: 44, textAlign: 'left', border: 0, background: 'none', padding: '9px 12px', font: 'inherit', color: C.encre, cursor: 'pointer', overflowWrap: 'anywhere' }}>
                <b style={{ fontWeight: 600 }}>{p.prenom} {p.nom}</b> <span className="ghx-doux">{[p.societe, p.est_expatrie && 'expatrié'].filter(Boolean).join(', ')}</span></button></li>))}</ul>}
            <div role="status" style={{ marginTop: 6, fontSize: 13, color: f.personnel ? C.vert : C.texte }}>{f.personnel ? 'Fiche reliée : la personne suivra son séjour dans l\'application.'
              : l && (l.length ? "Choisissez sa fiche. Un nom seul est accepté, mais n'ouvre pas d'accès à l'application." : "Aucune fiche à ce nom. Vous pouvez garder ce nom ; il n'ouvre pas d'accès à l'application.")}</div>
          </div>
          <div style={DEUX}>
            <Champ label="Arrivée"><input type="date" className="ghx-in" value={f.date_arrivee} onChange={maj('date_arrivee')} /></Champ>
            <Champ label={f.type_resident === 'transitoire' ? 'Départ (obligatoire)' : 'Départ (facultatif)'}><input type="date" className="ghx-in" min={f.date_arrivee} value={f.date_depart} onChange={maj('date_depart')} /></Champ>
            <Champ label="Type de résident (facultatif)"><select className="ghx-in" value={f.type_resident} onChange={maj('type_resident')}><option value="">Non précisé</option>{TYPES_RESIDENT.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Champ>
            <Champ label="Arrive de (facultatif)">{direction(f.provenance, maj('provenance'))}</Champ>
            <Champ label="Repart vers (facultatif)">{direction(f.vers, maj('vers'))}</Champ>
            <Champ label="Heure de départ (facultatif)"><input type="time" className="ghx-in" value={f.heure_depart} onChange={maj('heure_depart')} /></Champ>
          </div>
          {f.date_arrivee && f.date_arrivee <= aujourdhui && <label style={{ display: 'flex', gap: 9, alignItems: 'center', minHeight: 44, color: C.texte, cursor: 'pointer' }}>
            <input type="checkbox" checked={f.presente} onChange={e => setF({ ...f, presente: e.target.checked })} style={{ accentColor: C.marque, width: 18, height: 18, flex: '0 0 auto' }} />
            <span>La personne est déjà dans la chambre{arrive && f.personnel ? '. Sa chambre au camp, si elle en a une, sera libérée.' : ''}</span></label>}
          {!arrive && <div className="ghx-doux">Avec un voyage validé, l'arrivée et le départ s'enregistrent tout seuls, comme au camp. Sinon, touchez « Arrivé ».</div>}
          {erreur && <div role="alert" style={{ background: C.rougeClair, color: C.rouge, borderRadius: 9, padding: '9px 12px', fontWeight: 600, fontSize: 13.5 }}>{erreur}</div>}
        </div>
      </Fenetre></>
  )
}
