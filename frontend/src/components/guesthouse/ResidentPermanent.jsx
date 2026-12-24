// Droit d'un résident permanent sur sa chambre (24/12/2026, Edgar : « même règle que le camp ») : qui, depuis quand, son retour, et les deux
// décisions de l'Admin Guest House. Règles au serveur : guesthouse/residents_permanents.py.
import React, { useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast, confirmDialog } from '../../toast'
import { Btn, C, Champ, Fenetre, messageErreur, STYLE_GH } from './ui'

const jour = d => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

export default function ResidentPermanent({ droit: r, chambre, onFait }) {
  const [chambres, setChambres] = useState(null), [piece, setPiece] = useState(''), [occupe, setOccupe] = useState(false)
  const agir = async (d, message) => { setOccupe(true); try { await guesthouseAPI.residentPermanent(r.id, d); toast.success(message); setChambres(null); onFait() } catch (e) { toast.error(messageErreur(e)) } finally { setOccupe(false) } }
  const changer = () => guesthouseAPI.residences().then(x => { setPiece(''); setChambres(x.data.chambres.filter(c => c.code !== chambre && !c.titulaire && !['maintenance', 'hors_service'].includes(c.etat))) }).catch(e => toast.error(messageErreur(e)))
  const finir = async () => { if (await confirmDialog(`Mettre fin au droit de ${r.nom} sur la chambre ${chambre} ? Elle ne lui sera plus rendue à son retour. Son séjour en cours ne change pas.`)) agir({ action: 'fin' }, `La chambre ${chambre} n'est plus réservée à ${r.nom}.`) }
  return (
    <div className="ghx" style={{ padding: 0, margin: 0 }}><style>{STYLE_GH}</style>
      <div style={{ fontSize: 13.5, color: C.texte, lineHeight: 1.5 }}><b style={{ color: C.encre, overflowWrap: 'anywhere' }}>{r.nom}</b>, depuis le {jour(r.depuis)}. {r.present ? 'Présent.' : r.retour ? `Absent, retour le ${jour(r.retour)}.` : 'Absent, retour non précisé.'}</div>
      <div className="ghx-doux" style={{ margin: '4px 0 8px' }}>Sa chambre lui est rendue à son retour, si elle est libre.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Btn petit disabled={occupe} onClick={changer}>Changer de chambre</Btn><Btn petit genre="danger" disabled={occupe} onClick={finir}>Mettre fin</Btn></div>
      {chambres && <Fenetre titre={`Nouvelle chambre de ${r.nom}`} sous={`Actuellement ${chambre}`} onClose={() => setChambres(null)} largeur={440}
        pied={<><Btn genre="plein" disabled={occupe || !piece} onClick={() => agir({ action: 'changer', piece }, `Chambre de ${r.nom} changée.`)} style={{ flex: 1 }}>Changer de chambre</Btn><Btn onClick={() => setChambres(null)}>Annuler</Btn></>}>
        <Champ label="Chambre"><select className="ghx-in" value={piece} onChange={e => setPiece(e.target.value)}><option value="">Choisir…</option>{chambres.map(c => <option key={c.id} value={c.id}>{c.code}, {c.niveau}{c.occupant ? `, occupée par ${c.occupant}` : ''}</option>)}</select></Champ>
        <p className="ghx-doux" style={{ margin: '10px 0 0' }}>{r.present ? 'Son séjour en cours ne bouge pas : attribuez-lui ensuite la nouvelle chambre pour le déplacer.' : 'La nouvelle chambre lui sera rendue à son retour.'}</p>
      </Fenetre>}
    </div>
  )
}
