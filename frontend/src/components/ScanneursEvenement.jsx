// Choix des personnes qui scannent un évènement (22/12/2026, demande d'Edgar) — admins seulement.
// Elles voient le bouton « Scanner » de CET évènement et rien d'autre ; elles sont prévenues.
import React, { useEffect, useMemo, useState } from 'react'
import { evenements as evtAPI } from '../api'
import { toast } from '../toast'

export default function ScanneursEvenement({ evt, onFermer, onChange }) {
  const [candidats, setCandidats] = useState(null)
  const [avant, setAvant] = useState([])
  const [choisis, setChoisis] = useState([])
  const [cherche, setCherche] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    evtAPI.scanneurs(evt.id).then(r => {
      setCandidats(r.data.candidats); setAvant(r.data.scanneurs); setChoisis(r.data.scanneurs)
    }).catch(e => setErreur(e.response?.data?.error || 'Chargement impossible. Fermez puis réessayez.'))
  }, [evt.id])
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onFermer()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onFermer])

  const ids = useMemo(() => new Set(choisis.map(c => c.id)), [choisis])
  const filtres = useMemo(() => {
    const q = cherche.trim().toLowerCase()
    return (candidats || []).filter(c => !q || `${c.nom} ${c.societe}`.toLowerCase().includes(q))
  }, [candidats, cherche])
  const basculer = (c) => setChoisis(l => ids.has(c.id) ? l.filter(x => x.id !== c.id) : [...l, c])
  const change = avant.length !== choisis.length || avant.some(a => !ids.has(a.id))

  const enregistrer = async () => {
    setOccupe(true)
    try {
      const r = await evtAPI.definirScanneurs(evt.id, choisis.map(c => c.id))
      const n = r.data.scanneurs.length
      toast.success(n ? `${n} personne${n > 1 ? 's' : ''} pour scanner${r.data.prevenus ? ` · ${r.data.prevenus} prévenue${r.data.prevenus > 1 ? 's' : ''}` : ''}` : 'Seuls les admins scannent')
      onChange?.(); onFermer()
    } catch (e) { toast.error(e.response?.data?.error || 'Enregistrement impossible'); setOccupe(false) }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={`Qui scanne — ${evt.titre}`} onClick={e => e.target === e.currentTarget && onFermer()}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 16 }}>
      <div style={{ background: '#fff', borderRadius: 16, maxWidth: 480, width: '100%', overflow: 'hidden' }}>
        <div style={{ padding: '12px 12px 12px 18px', background: '#0f2a5c', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Qui scanne ?</div>
            <div style={{ fontSize: 12, color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{evt.titre}</div>
          </div>
          <button onClick={onFermer} aria-label="Fermer" style={{ background: 'rgba(255,255,255,.2)', border: 'none', color: '#fff', borderRadius: 8, cursor: 'pointer', width: 44, height: 44, fontSize: 16, flexShrink: 0 }}>✕</button>
        </div>
        <div style={{ padding: 16 }}>
          <p style={{ margin: '0 0 12px', fontSize: 13, color: '#475569', lineHeight: 1.5 }}>Les admins scannent toujours. Les personnes choisies reçoivent une notification et voient le bouton « Scanner » de cet évènement, rien de plus.</p>
          {erreur ? <div role="alert" style={{ color: '#b91c1c', fontSize: 13, padding: '16px 0' }}>{erreur}</div> : !candidats ? <div style={{ padding: 24, textAlign: 'center', color: '#475569', fontSize: 13 }}>Chargement…</div> : (
            <>
              {choisis.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10, maxHeight: 132, overflowY: 'auto' }}>
                  {choisis.map(c => (
                    <button key={c.id} onClick={() => basculer(c)} aria-label={`Retirer ${c.nom}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 36, padding: '0 12px', borderRadius: 99, border: '1px solid #bfdbfe', background: '#eff6ff', color: '#1e3a8a', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>
                      {c.nom} <span aria-hidden="true">✕</span>
                    </button>
                  ))}
                </div>
              )}
              <input value={cherche} onChange={e => setCherche(e.target.value)} placeholder="Chercher un nom ou une société" aria-label="Chercher une personne"
                style={{ width: '100%', boxSizing: 'border-box', minHeight: 44, border: '1px solid #cbd5e1', borderRadius: 10, padding: '0 12px', fontSize: 16 }} />
              <div style={{ maxHeight: 280, overflowY: 'auto', marginTop: 8, border: '1px solid #e2e8f0', borderRadius: 10 }}>
                {filtres.length === 0 ? <div style={{ padding: 18, textAlign: 'center', fontSize: 13, color: '#475569' }}>{candidats.length ? 'Personne à ce nom. Il faut un compte actif dans l’application.' : 'Aucun compte actif à désigner.'}</div>
                  : filtres.slice(0, 80).map(c => (
                    <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 46, padding: '4px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9', background: ids.has(c.id) ? '#eff6ff' : '#fff' }}>
                      <input type="checkbox" checked={ids.has(c.id)} onChange={() => basculer(c)} style={{ width: 20, height: 20, flexShrink: 0, accentColor: '#1e3a8a' }} />
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.nom}</span>
                        {c.societe && <span style={{ display: 'block', fontSize: 11.5, color: '#475569' }}>{c.societe}</span>}
                      </span>
                    </label>
                  ))}
                {filtres.length > 80 && <div style={{ padding: 10, fontSize: 12, color: '#475569', textAlign: 'center' }}>{filtres.length - 80} autres : précisez le nom.</div>}
              </div>
              <button onClick={enregistrer} disabled={!change || occupe} aria-busy={occupe}
                style={{ width: '100%', minHeight: 46, marginTop: 14, border: 'none', borderRadius: 10, background: change ? '#1e3a8a' : '#e2e8f0', color: change ? '#fff' : '#475569', fontWeight: 700, fontSize: 14, cursor: change ? 'pointer' : 'default' }}>
                {occupe ? 'Enregistrement…' : `Enregistrer (${choisis.length})`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
