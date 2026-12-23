// Paramétrage → « 🏨 Guest House · Administration » : délais et rappels (serveur : guesthouse/reglages.py, qui donne libellés et bornes).
import React, { useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { Btn, C, messageErreur, STYLE_GH } from './ui'

const R = guesthouseAPI.reglages
export default function Reglages() {
  const [l, setL] = useState(null), [f, setF] = useState({}), [occupe, setOccupe] = useState(false)
  useEffect(() => { R.get().then(r => setL(r.data)).catch(e => { setL([]); toast.error(messageErreur(e)) }) }, [])
  const valeur = x => f[x.cle] ?? String(x.valeur), bon = x => /^\d+$/.test(valeur(x)) && Number(valeur(x)) >= x.min && Number(valeur(x)) <= x.max
  const change = (l || []).filter(x => valeur(x) !== String(x.valeur))
  const envoyer = async d => { setOccupe(true); try { const r = await R.poser(d); setL(r.data); setF({}); toast.success('Réglages enregistrés.') } catch (e) { toast.error(messageErreur(e)) } setOccupe(false) }
  return (
    <div className="ghx" style={{ padding: 0, margin: '14px 0 0', maxWidth: 900 }}><style>{STYLE_GH}</style>
      <form className="ghx-carte" onSubmit={e => { e.preventDefault(); envoyer(Object.fromEntries(change.map(x => [x.cle, valeur(x)]))) }}>
        <h2>Délais et rappels</h2>
        {!l ? <div role="status" className="ghx-doux" style={{ marginTop: 8 }}>Chargement…</div> : l.map((x, i) => (
          <label key={x.cle} style={{ display: 'flex', gap: '6px 14px', flexWrap: 'wrap', alignItems: 'center', padding: '11px 0', borderTop: i ? '1px solid #eceff6' : 0 }}>
            <span style={{ flex: '1 1 220px', minWidth: 0 }}><b style={{ fontWeight: 600 }}>{x.libelle}</b><span className="ghx-doux" style={{ display: 'block' }}>{x.aide}</span></span>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input className="ghx-in ghx-num" style={{ width: 74, textAlign: 'right' }} inputMode="numeric" value={valeur(x)} aria-invalid={!bon(x) || undefined} onChange={e => setF({ ...f, [x.cle]: e.target.value.trim() })} /><span style={{ minWidth: 38 }}>{x.unite}</span></span>
            {!bon(x) && <span style={{ flexBasis: '100%', color: C.rouge, fontSize: 13 }}>Entre {x.min} et {x.max}.</span>}</label>))}
        {l?.length > 0 && <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}><Btn type="submit" genre="plein" disabled={occupe || !change.length || !change.every(bon)}>Enregistrer</Btn>{l.some(x => x.valeur !== x.defaut) && <Btn disabled={occupe} onClick={() => envoyer(Object.fromEntries(l.map(x => [x.cle, null])))}>Remettre les valeurs de départ</Btn>}</div>}
      </form></div>
  )
}
