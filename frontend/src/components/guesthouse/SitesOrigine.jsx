// Paramétrage → Guest House · Administration : sites d'où viennent les personnes (étape 6). Vide au départ, rien n'est proposé d'office.
import React, { useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { confirmDialog, toast } from '../../toast'
import { Btn, Champ, messageErreur, STYLE_GH } from './ui'

export default function SitesOrigine() {
  const [l, setL] = useState(null), [f, setF] = useState(null), [occupe, setOccupe] = useState(false)
  const charger = () => guesthouseAPI.sites.list().then(r => setL(r.data)).catch(e => { setL([]); toast.error(messageErreur(e)) })
  useEffect(() => { charger() }, [])
  const agir = async (appel, message) => { setOccupe(true); try { await appel(); toast.success(message); setF(null); await charger() } catch (e) { toast.error(messageErreur(e)) } finally { setOccupe(false) } }
  const supprimer = async s => { if (await confirmDialog(`Supprimer « ${s.nom} » de la liste ?`)) agir(() => guesthouseAPI.sites.delete(s.id), 'Site supprimé de la liste.') }
  return (
    <section className="ghx" aria-labelledby="gh-sites" style={{ padding: 0, margin: '0 0 16px', maxWidth: 'none' }}><style>{STYLE_GH}</style>
      <div className="ghx-carte">
        <div className="ghx-tete"><div style={{ flex: '1 1 220px' }}><h2 id="gh-sites">Sites d'origine</h2><div className="ghx-doux">D'où viennent les personnes. Une fois la liste remplie, le site se choisit sur chaque fiche de « Personnel ».</div></div>{!f && <Btn ico="plus" onClick={() => setF({ nom: '' })}>Ajouter un site</Btn>}</div>
        {f && <form onSubmit={e => { e.preventDefault(); agir(() => (f.id ? guesthouseAPI.sites.update(f.id, { nom: f.nom }) : guesthouseAPI.sites.create({ nom: f.nom })), f.id ? 'Site renommé.' : 'Site ajouté.') }} style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 12 }}>
          <Champ label={f.id ? 'Nouveau nom' : 'Nom du site'} style={{ flex: '1 1 220px', maxWidth: 420 }}><input className="ghx-in" autoFocus maxLength={120} value={f.nom} onChange={e => setF({ ...f, nom: e.target.value })} /></Champ>
          <div className="ghx-actions"><button type="submit" className="ghx-btn" data-genre="plein" disabled={occupe || !f.nom.trim()}>Enregistrer</button><Btn onClick={() => setF(null)}>Annuler</Btn></div></form>}
        {!l ? <div role="status" className="ghx-doux" style={{ marginTop: 10 }}>Chargement…</div> : !l.length ? !f && <p style={{ margin: '12px 0 0' }}>Aucun site dans la liste.</p> : (
          <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }}>{l.map(s => (
            <li key={s.id} className="ghx-tete" style={{ padding: '10px 0', borderTop: '1px solid #eceff6' }}><div style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}><b style={{ fontWeight: 600 }}>{s.nom}</b><div className="ghx-doux">{s.personnes ? `${s.personnes} personne${s.personnes > 1 ? 's' : ''}` : 'Personne pour le moment'}</div></div>
              <div className="ghx-actions"><Btn petit onClick={() => setF({ id: s.id, nom: s.nom })} aria-label={`Renommer ${s.nom}`}>Renommer</Btn>{!s.personnes && <Btn petit genre="danger" disabled={occupe} onClick={() => supprimer(s)} aria-label={`Supprimer ${s.nom}`}>Supprimer</Btn>}</div></li>))}</ul>)}
      </div>
    </section>
  )
}
