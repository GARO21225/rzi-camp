// Paramétrage → Guest House · Administration : hôtels proposés quand on ne loge pas à la Guest House (ajouter, modifier, supprimer).
import React, { useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { confirmDialog, toast } from '../../toast'
import { Placer } from './GuestHouses'
import { Badge, Btn, Champ, messageErreur, STYLE_GH } from './ui'

const VIDE = { nom: '', adresse: '', telephone: '' }

export default function Hotels() {
  const [l, setL] = useState(null), [f, setF] = useState(null), [occupe, setOccupe] = useState(false), [placer, setPlacer] = useState(null)
  const charger = () => guesthouseAPI.hotels.liste.list().then(r => setL(r.data)).catch(e => { setL([]); toast.error(messageErreur(e)) })
  useEffect(() => { charger() }, [])
  const agir = async (appel, message) => { setOccupe(true); try { await appel(); toast.success(message); setF(null); await charger() } catch (e) { toast.error(messageErreur(e)) } finally { setOccupe(false) } }
  const supprimer = async h => { if (await confirmDialog(`Supprimer « ${h.nom} » de la liste ? Les séjours déjà enregistrés gardent le nom de l'hôtel.`)) agir(() => guesthouseAPI.hotels.liste.delete(h.id), 'Hôtel supprimé de la liste.') }
  return (
    <section className="ghx" aria-labelledby="gh-hotels" style={{ padding: 0, margin: '0 0 16px', maxWidth: 'none' }}><style>{STYLE_GH}</style>
      <div className="ghx-carte">
        <div className="ghx-tete"><div style={{ flex: '1 1 220px' }}><h2 id="gh-hotels">Hôtels</h2><div className="ghx-doux">Proposés quand une personne ne dort pas à la Guest House. Leur position guide le chauffeur et le retour depuis « Sorties en ville ».</div></div>{!f && <Btn ico="plus" onClick={() => setF(VIDE)}>Ajouter un hôtel</Btn>}</div>
        {f && <form onSubmit={e => { e.preventDefault(); agir(() => (f.id ? guesthouseAPI.hotels.liste.update(f.id, f) : guesthouseAPI.hotels.liste.create(f)), f.id ? 'Hôtel modifié.' : 'Hôtel ajouté. Placez-le maintenant sur la carte.') }} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 10, alignItems: 'end', padding: '14px 0' }}>
          {[['nom', "Nom de l'hôtel"], ['adresse', 'Adresse ou quartier'], ['telephone', 'Téléphone']].map(([k, t]) => <Champ key={k} label={t}><input className="ghx-in" autoFocus={k === 'nom'} type={k === 'telephone' ? 'tel' : 'text'} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></Champ>)}
          <div className="ghx-actions"><button type="submit" className="ghx-btn" data-genre="plein" disabled={occupe || !f.nom.trim()}>Enregistrer</button><Btn onClick={() => setF(null)}>Annuler</Btn></div></form>}
        {!l ? <div role="status" className="ghx-doux" style={{ marginTop: 10 }}>Chargement…</div> : !l.length ? !f && <p style={{ margin: '12px 0 0' }}>Aucun hôtel dans la liste. Ajoutez ceux où vous logez habituellement les expatriés.</p> : (
          <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }}>{l.map(h => (
            <li key={h.id} className="ghx-tete" style={{ padding: '10px 0', borderTop: '1px solid #eceff6' }}><div style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{h.nom}</b><div className="ghx-doux">{[h.adresse, h.telephone].filter(Boolean).join(', ') || 'Adresse et téléphone à compléter'}</div><div style={{ marginTop: 5 }}>{h.latitude != null ? <Badge ton="vert">Placé sur la carte</Badge> : <Badge ton="ambre">Pas encore placé</Badge>}</div></div>
              <div className="ghx-actions"><Btn petit genre={h.latitude == null ? 'plein' : undefined} onClick={() => setPlacer(h)}>{h.latitude == null ? 'Placer sur la carte' : 'Déplacer'}</Btn><Btn petit onClick={() => setF(h)} aria-label={`Modifier ${h.nom}`}>Modifier</Btn><Btn petit genre="danger" disabled={occupe} onClick={() => supprimer(h)} aria-label={`Supprimer ${h.nom}`}>Supprimer</Btn></div></li>))}</ul>)}
      </div>
      {placer && <Placer b={placer} envoyer={(h, d) => guesthouseAPI.hotels.liste.update(h.id, d)} onClose={() => setPlacer(null)} onFait={() => { setPlacer(null); charger() }} />}
    </section>
  )
}
