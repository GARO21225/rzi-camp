// Liste déroulante où l'on peut aussi écrire (24/12/2026, Edgar : « les chambres, bureau etc. : liste déroulante et/ou saisie »).
// groupes = [{ groupe, lieux: [{ valeur, nom, detail? }] }]. onChange(valeur, lieu) : lieu seulement si la ligne est choisie dans la liste. `libre` : ce qui est écrit est gardé tel quel ; sinon écrire ne fait que chercher dans la liste.
import React, { useId, useRef, useState } from 'react'
import { couper, filtrerLieux } from '../../utils/choixSaisie'
import { C, Ico } from './ui'

const PAS = 60

export default function ChoixSaisie({ label, groupes, valeur, onChange, libre = false, placeholder = 'Choisir ou écrire…', vide = 'Aucun lieu à ce nom.', maxLength = 80, focus, texteLibre }) {
  const id = useId(), champ = useRef(null), [ouvert, setOuvert] = useState(false), [ecrit, setEcrit] = useState(null), [i, setI] = useState(-1), [n0, setN0] = useState(PAS)
  const choisi = groupes.flatMap(g => g.lieux).find(l => l.valeur === valeur)
  const texte = ecrit ?? (texteLibre ?? (libre ? valeur || '' : choisi?.nom || ''))
  const tous = filtrerLieux(groupes, ecrit ?? ''), total = tous.reduce((s, g) => s + g.lieux.length, 0), vus = couper(tous, n0)      // la suite s'ajoute en défilant
  const plat = vus.flatMap(g => g.lieux), montrer = ouvert && plat.length > 0
  const fermer = () => { setOuvert(false); setEcrit(null); setI(-1); setN0(PAS) }
  const prendre = l => { onChange(l.valeur, l); fermer(); champ.current?.focus() }
  const ecrire = t => { setEcrit(t); setOuvert(true); setI(-1); setN0(PAS); if (libre || !t) onChange(t) }
  const aller = n => { setOuvert(true); setI(n); if (n >= n0 - 3) setN0(n0 + PAS); requestAnimationFrame(() => document.getElementById(`${id}-${n}`)?.scrollIntoView({ block: 'nearest' })) }
  const touche = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (plat.length) aller(e.key === 'ArrowDown' ? (i + 1) % plat.length : (i <= 0 ? plat.length : i) - 1) }
    else if (e.key === 'Enter' && ouvert) { const l = plat[i] || (!libre && plat.length === 1 ? plat[0] : null); if (l) { e.preventDefault(); prendre(l) } else if (libre) fermer() }
    else if (e.key === 'Escape' && ouvert) { e.stopPropagation(); fermer() }
  }
  let n = -1
  return (
    <div style={{ minWidth: 0 }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) fermer() }}>
      <label className="ghx-champ" htmlFor={id}>{label}</label>
      <div style={{ position: 'relative', marginTop: 5 }}>
        <input ref={champ} id={id} className="ghx-in" role="combobox" autoComplete="off" aria-expanded={montrer} aria-controls={montrer ? `${id}-l` : undefined} aria-autocomplete="list" aria-activedescendant={montrer && i >= 0 ? `${id}-${i}` : undefined}
          data-focus={focus || undefined} maxLength={maxLength} placeholder={placeholder} value={texte} onChange={e => ecrire(e.target.value)} onClick={() => setOuvert(true)} onKeyDown={touche} style={{ paddingRight: 46 }} />
        <button type="button" tabIndex={-1} aria-label={montrer ? 'Fermer la liste' : 'Ouvrir la liste'} onClick={() => { if (montrer) fermer(); else { setOuvert(true); champ.current?.focus() } }}
          style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 42, border: 0, background: 'none', color: C.texte, cursor: 'pointer', display: 'grid', placeItems: 'center' }}><span style={{ display: 'grid', transform: `rotate(${montrer ? -90 : 90}deg)` }}><Ico n="chevron" /></span></button>
      </div>
      {montrer && <div id={`${id}-l`} role="listbox" aria-label={label} tabIndex={-1} onScroll={e => { const x = e.currentTarget; if (n0 < total && x.scrollHeight - x.scrollTop - x.clientHeight < 200) setN0(n0 + PAS) }} style={{ marginTop: 6, border: `1px solid ${C.filet}`, borderRadius: 9, maxHeight: 260, overflowY: 'auto', overscrollBehavior: 'contain', background: '#fff' }}>
        {vus.map((g, k) => <div key={g.groupe} role="group" aria-labelledby={`${id}-g${k}`}>
          <div id={`${id}-g${k}`} style={{ padding: '9px 12px 4px', fontSize: 12.5, fontWeight: 600, color: C.texte }}>{g.groupe}</div>
          {g.lieux.map(l => { n += 1; const moi = n; return (
            <div key={l.valeur} id={`${id}-${moi}`} role="option" aria-selected={l.valeur === valeur} onMouseDown={e => e.preventDefault()} onClick={() => prendre(l)} onPointerMove={() => i !== moi && setI(moi)}
              style={{ minHeight: 40, padding: '9px 12px', cursor: 'pointer', overflowWrap: 'anywhere', color: C.encre, fontWeight: l.valeur === valeur ? 600 : 400, background: moi === i ? C.marqueClair : undefined }}>{l.nom}{l.detail && <span className="ghx-doux" style={{ fontWeight: 400 }}>, {l.detail}</span>}</div>) })}
        </div>)}
      </div>}
      {ouvert && !plat.length && !libre && <div role="status" className="ghx-doux" style={{ marginTop: 6 }}>{vide}</div>}
    </div>
  )
}
