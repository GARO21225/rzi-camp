// Maquette de la Guest House (23/12/2026, Edgar : « ultra réaliste, comme avec Blender ») : images calculées par Blender
// (outils/blender-guest-house) servant de DÉCOR, données réelles posées dessus en direct. Renommer « F4 » en « F3 »,
// loger quelqu'un, ajouter un étage ou une chambre change la maquette sans refaire d'image : l'immeuble existe de 1 à
// 7 niveaux et l'appartement de 1 à 4 chambres. Les images sont illustratives et le disent toujours à l'écran.
import React, { useEffect, useMemo, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { etatChambre, jourLocal, occupantDuJour } from '../../utils/occupationGH'
import { Btn, C, Ico, STYLE_GH } from './ui'
import positions from '../../assets/guesthouse/positions.json'

const IMAGES = import.meta.glob('../../assets/guesthouse/*.webp', { eager: true, query: '?url', import: 'default' })
const image = nom => IMAGES[`../../assets/guesthouse/${nom}.webp`]
const MAX_NIVEAUX = 7, MAX_CHAMBRES = 4

const ETATS = {
  occupe: ['Occupée', C.marque], verifier: ['Départ dépassé', C.rouge], reserve: ['Réservée', '#c67a00'],
  disponible: ['Libre', C.vert], indisponible: ['Indisponible', '#6b7490'],
}
const messageErreur = e => { const d = e?.response?.data; const v = d?.error || d?.code || d?.nom || d?.detail; return (Array.isArray(v) ? v[0] : v) || 'Enregistrement impossible. Réessayez.' }

const STYLE = `
.mq { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; }
.mq-scene { position: relative; border-radius: 12px; overflow: hidden; background: #dfe3f0; aspect-ratio: 1600 / 1000; }
.mq-immeuble { container-type: inline-size; }
.mq-plan { background: linear-gradient(180deg, #eef1f8, #dfe4f1); aspect-ratio: 1400 / 960; }
.mq-cadre { position: absolute; inset: 0; }
.mq-cadre img { width: 100%; height: 100%; display: block; }
.mq-cadre svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.mq-zone { fill: transparent; stroke: transparent; stroke-width: 2.5; vector-effect: non-scaling-stroke; cursor: pointer; transition: fill .15s ease-out, stroke .15s ease-out; }
.mq-zone[data-vif] { fill: rgba(242,176,30,.24); stroke: #f2b01e; }
.mq-puce { position: absolute; border: 0; font: 600 13px/1.25 'IBM Plex Sans', sans-serif; cursor: pointer; background: rgba(255,255,255,.96); color: ${C.encre}; border-radius: 8px; padding: 6px 10px; text-align: left; white-space: nowrap; box-shadow: 0 2px 10px rgba(12,18,45,.28); transition: background-color .15s ease-out; }
.mq-puce small { display: block; font-size: 12px; font-weight: 500; color: ${C.texte}; }
.mq-niv { transform: translate(-100%, -50%) !important; }
.mq-ch { transform: translate(-50%, -50%) !important; border-left: 4px solid var(--e); max-width: 23%; }
.mq-ch b { color: var(--e); } .mq-ch small { overflow: hidden; text-overflow: ellipsis; }
.mq-puce[data-vif] { background: #fff3d1; }
.mq-illus { position: absolute; right: 10px; bottom: 10px; background: rgba(12,18,45,.74); color: #fff; font-size: 12px; font-weight: 500; padding: 4px 9px; border-radius: 6px; pointer-events: none; }
.mq-apts { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 14px; }
.mq-apt { border: 1px solid ${C.filet}; border-radius: 12px; background: #fff; padding: 0; overflow: hidden; text-align: left; font: inherit; color: inherit; cursor: pointer; transition: border-color .15s ease-out, box-shadow .15s ease-out; }
.mq-apt .mq-plan { border-radius: 0; display: block; }
.mq-point { position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%; border: 3px solid #fff; box-shadow: 0 1px 5px rgba(12,18,45,.5); }
.mq-liste { list-style: none; margin: 0; padding: 0; }
.mq-ligne { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid ${C.filet}; }
.mq-ligne:last-child { border-bottom: 0; }
.mq-carre { width: 12px; height: 12px; border-radius: 3px; flex-shrink: 0; }
.mq-etage { width: 100%; border: 1px solid ${C.filet}; border-radius: 9px; background: #fff; font: inherit; color: ${C.encre}; padding: 9px 11px; min-height: 44px; margin-bottom: 7px; cursor: pointer; text-align: left; display: flex; align-items: center; gap: 10px; transition: background-color .15s ease-out, border-color .15s ease-out; }
.mq-etage[aria-current] { background: ${C.marqueClair}; border-color: ${C.marque}; }
.mq-fil { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-bottom: 12px; }
.mq-renom { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
@media (hover: hover) and (pointer: fine) { .mq-puce:hover { background: #fff3d1; } .mq-etage:hover { background: ${C.fond}; } .mq-apt:hover { border-color: ${C.marque}; box-shadow: 0 6px 20px rgba(20,27,51,.12); } }
@container (max-width: 760px) { .mq-niv { transform: translate(-72%, -50%) !important; min-height: 26px !important; padding: 3px 8px; font-size: 12px; } .mq-niv small { display: inline; margin-left: 5px; } .mq-niv i { display: none; } }
/* Situation à côté de la maquette, même hauteur ; états et niveaux dessous (Edgar, 24/12/2026) */
.mq[data-cote] { grid-template-columns: minmax(0, 5fr) minmax(0, 4fr); align-items: stretch; }
.mq[data-cote] .mq-apts { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
.mq[data-cote] > aside { grid-column: 1 / -1; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); align-items: start; }
.mq[data-cote] .mq-etages { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; margin-bottom: 10px; } .mq[data-cote] .mq-etage { margin: 0; }
@media (max-width: 1099px) { .mq { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 767px) {
  .mq-immeuble { aspect-ratio: 1 / 1; } .mq-immeuble .mq-cadre { inset: 0 auto 0 -26%; width: 160%; }
  .mq-niv { transform: translate(-22%, -50%) !important;  }
  .mq-plan .mq-cadre { inset: -9% auto auto -9%; width: 118%; height: 118%; } .mq-apt .mq-plan .mq-cadre { inset: 0; width: 100%; height: 100%; }
  .mq-ch { padding: 2px 6px; font-size: 12px; max-width: 20%; } .mq-ch small { font-size: 11.5px; }
}
@media (prefers-reduced-motion: reduce) { .mq * { transition: none !important; } }
`

/** Nom modifiable sur place : un crayon, un champ, Entrée enregistre et Échap annule. */
function Renommer({ valeur, libelle, onValider, obligatoire = true }) {
  const [v, setV] = useState(null), [attente, setAttente] = useState(false)
  const valider = async e => {
    e.preventDefault()
    const n = v.trim()
    if (n === valeur || (!n && obligatoire)) { setV(null); return }
    setAttente(true)
    try { await onValider(n); setV(null) } catch (err) { toast.error(messageErreur(err)) } finally { setAttente(false) }
  }
  if (v === null) return <button type="button" className="ghx-btn" data-petit data-genre="lien" onClick={() => setV(valeur)} aria-label={`Renommer ${libelle}`}><Ico n="crayon" t={15} />Renommer</button>
  return (
    <form className="mq-renom" onSubmit={valider} onKeyDown={e => e.key === 'Escape' && setV(null)}>
      <input className="ghx-in" style={{ width: 130 }} autoFocus maxLength={20} value={v} onChange={e => setV(e.target.value)} aria-label={`Nouveau nom de ${libelle}`} />
      <button type="submit" className="ghx-btn" data-genre="plein" data-petit disabled={attente}>Enregistrer</button>
      <button type="button" className="ghx-btn" data-petit onClick={() => setV(null)}>Annuler</button>
    </form>
  )
}

const chambresDe = a => a.pieces.filter(p => p.est_chambre)
const compter = (chambres, jour) => ({ total: chambres.length, occ: chambres.filter(p => ['occupe', 'verifier'].includes(etatChambre(p, jour))).length })
const points = l => l.map(([x, y]) => `${x * 100},${y * 100}`).join(' ')
const pc = v => `${v * 100}%`
const Illustration = () => <span className="mq-illus">Image d'illustration</span>

function qui(p, jour) {
  const e = etatChambre(p, jour)
  return occupantDuJour(p, jour)?.occupant_nom || (e === 'reserve' && p.occupants?.[0]?.occupant_nom) || ETATS[e][0]
}

function Plan({ apt, jour, vif, onVif, onChambre }) {
  const chambres = chambresDe(apt), n = Math.min(MAX_CHAMBRES, chambres.length), src = image(`appartement-${n}`), pos = positions.appartement[n] || []
  if (!n || !src) return <div className="mq-scene mq-plan" style={{ display: 'grid', placeItems: 'center', color: C.doux, fontSize: 14, padding: 16, textAlign: 'center' }}>Aucune chambre enregistrée dans cet appartement</div>
  return (
    <div className="mq-scene mq-plan">
      <div className="mq-cadre">
        <img src={src} alt={`Appartement meublé de ${n} chambre${n > 1 ? 's' : ''}, vu de dessus`} />
        {onChambre && (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {pos.map((z, i) => <polygon key={chambres[i].id} className="mq-zone" points={points(z.p)} data-vif={vif === chambres[i].id || undefined}
              onPointerEnter={() => onVif(chambres[i].id)} onPointerLeave={() => onVif(null)} onClick={() => onChambre(chambres[i].id)} />)}
          </svg>
        )}
        {pos.map((z, i) => {
          const p = chambres[i], e = etatChambre(p, jour), style = { left: pc(z.c[0]), top: pc(z.c[1]), '--e': ETATS[e][1] }
          return onChambre ? (
            <button key={p.id} type="button" className="mq-puce mq-ch" style={style} data-vif={vif === p.id || undefined} title={`${p.code} · ${qui(p, jour)}`} aria-label={`Chambre ${p.code}, ${ETATS[e][0]}, ${qui(p, jour)}`}
              onPointerEnter={() => onVif(p.id)} onPointerLeave={() => onVif(null)} onClick={() => onChambre(p.id)}><b>{p.code}</b><small>{qui(p, jour)}</small></button>
          ) : <span key={p.id} className="mq-point" style={{ ...style, background: ETATS[e][1] }} />
        })}
      </div>
      {onChambre && <Illustration />}
    </div>
  )
}

export default function MaquetteGuestHouse({ maquette, entree, onFiche, onMaj, onAdmin, cote }) {
  const [niveauId, setNiveauId] = useState(null), [aptId, setAptId] = useState(null), [vif, setVif] = useState(null)
  const jour = jourLocal()
  const niveaux = useMemo(() => [...(maquette?.niveaux || [])].sort((a, b) => a.numero - b.numero), [maquette])
  useEffect(() => {
    if (!entree) return
    setNiveauId(niveaux.find(n => n.appartements.some(a => a.id === entree.id))?.id ?? null); setAptId(entree.id)
  }, [entree])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!niveaux.length) return <div className="ghx" style={{ padding: 0 }}><style>{STYLE_GH}</style><div className="ghx-carte">Aucun niveau enregistré.<div style={{ marginTop: 12 }}><Btn genre="plein" onClick={onAdmin}>Ajouter les niveaux</Btn></div></div></div>

  const niveau = niveaux.find(n => n.id === niveauId), apt = niveau?.appartements.find(a => a.id === aptId)
  const ouvrir = (n, a = null) => { setNiveauId(n); setAptId(a); setVif(null) }
  const toutes = l => l.flatMap(n => n.appartements.flatMap(chambresDe))
  const visibles = apt ? chambresDe(apt) : niveau ? toutes([niveau]) : toutes(niveaux)
  const n = Math.min(MAX_NIVEAUX, niveaux.length), zones = positions.immeuble[n] || []
  const renommer = (api, id, champ, ok) => async v => { const r = await api.update(id, { [champ]: v }); toast.success(ok(r.data[champ] || v)); await onMaj?.() }

  return (
    <div className="ghx" style={{ padding: 0, maxWidth: 'none' }}>
      <style>{STYLE_GH + STYLE}</style>
      <div className="mq" data-cote={cote ? '' : undefined}>
        <section className="ghx-carte" aria-label="Maquette">
          <nav className="mq-fil" aria-label="Emplacement">
            <button type="button" className="ghx-btn" data-petit aria-pressed={!niveau} onClick={() => ouvrir(null)}>Immeuble</button>
            {niveau && <><Ico n="chevron" t={14} /><button type="button" className="ghx-btn" data-petit aria-pressed={!apt} onClick={() => ouvrir(niveau.id)}>{niveau.nom}</button></>}
            {apt && <><Ico n="chevron" t={14} /><button type="button" className="ghx-btn" data-petit aria-pressed>{apt.code}</button></>}
            {(apt || niveau) && <span style={{ marginLeft: 'auto' }} key={apt ? `a${apt.id}` : `n${niveau.id}`}>{apt
              ? <Renommer valeur={apt.code} libelle={`l'appartement ${apt.code}`} onValider={renommer(guesthouseAPI.appartements, apt.id, 'code', v => `Appartement renommé ${v}. Ses chambres et son historique suivent.`)} />
              : <Renommer valeur={niveau.nom} libelle={niveau.nom} onValider={renommer(guesthouseAPI.niveaux, niveau.id, 'nom', v => `Niveau renommé ${v}.`)} />}</span>}
          </nav>

          {!niveau && (
            <div className="mq-scene mq-immeuble">
              <div className="mq-cadre">
                <img src={image(`immeuble-${n}`)} alt={`Immeuble de ${n} niveau${n > 1 ? 'x' : ''} au crépuscule`} />
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  {zones.map((z, i) => <polygon key={niveaux[i].id} className="mq-zone" points={points(z)} data-vif={vif === niveaux[i].id || undefined}
                    onPointerEnter={() => setVif(niveaux[i].id)} onPointerLeave={() => setVif(null)} onClick={() => ouvrir(niveaux[i].id)} />)}
                </svg>
                {zones.map((z, i) => {
                  const x = niveaux[i], { occ, total } = compter(toutes([x]), jour)
                  return <button key={x.id} type="button" className="mq-puce mq-niv" style={{ left: pc(z[0][0] - 0.025), top: pc((z[0][1] + z[5][1]) / 2) }} data-vif={vif === x.id || undefined}
                    onPointerEnter={() => setVif(x.id)} onPointerLeave={() => setVif(null)} onClick={() => ouvrir(x.id)} aria-label={`Ouvrir ${x.nom}, ${occ} chambres occupées sur ${total}`}>
                    {x.nom}<small className="ghx-num">{occ} / {total}<i style={{ fontStyle: 'normal' }}> occupées</i></small></button>
                })}
              </div>
              <Illustration />
            </div>
          )}

          {niveau && !apt && (niveau.appartements.length ? (
            <div className="mq-apts">
              {niveau.appartements.map(a => {
                const { occ, total } = compter(chambresDe(a), jour)
                return (
                  <button key={a.id} type="button" className="mq-apt" onClick={() => ouvrir(niveau.id, a.id)} aria-label={`Ouvrir l'appartement ${a.code}, ${occ} chambres occupées sur ${total}`}>
                    <Plan apt={a} jour={jour} />
                    <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '11px 14px' }}><b style={{ fontSize: 15, flex: 1 }}>{a.code}</b><span className="ghx-doux ghx-num">{occ} / {total} occupées</span></span>
                  </button>)
              })}
            </div>
          ) : <div className="ghx-doux" style={{ padding: 24, textAlign: 'center' }}>Aucun appartement sur ce niveau.<div style={{ marginTop: 10 }}><Btn onClick={onAdmin}>Ajouter un appartement</Btn></div></div>)}

          {apt && <Plan apt={apt} jour={jour} vif={vif} onVif={setVif} onChambre={id => onFiche('piece', id)} />}
          <p className="ghx-doux" style={{ margin: '12px 0 0' }}>Les images sont données à titre illustratif : façade, meubles et disposition ne sont pas le relevé du bâtiment. Les noms, les occupants et les états sont ceux enregistrés.</p>
        </section>

        {cote}
        <aside style={{ display: 'grid', gap: 16, minWidth: 0 }}>
          <section className="ghx-carte" aria-labelledby="mq-etats">
            <h2 id="mq-etats" style={{ marginBottom: 6 }}>{apt ? `Chambres de ${apt.code}` : niveau ? niveau.nom : 'Toutes les chambres'}</h2>
            {apt ? (
              <ul className="mq-liste">
                {visibles.map(p => (
                  <li key={p.id} className="mq-ligne" style={{ flexWrap: 'wrap' }} onPointerEnter={() => setVif(p.id)} onPointerLeave={() => setVif(null)}>
                    <span className="mq-carre" style={{ background: ETATS[etatChambre(p, jour)][1] }} />
                    <span style={{ flex: 1, minWidth: 90 }}><b>{p.code}</b><span className="ghx-doux" style={{ display: 'block', overflowWrap: 'anywhere' }}>{qui(p, jour)}</span></span>
                    <Renommer valeur={p.code} libelle={`la chambre ${p.code}`} onValider={renommer(guesthouseAPI.pieces, p.id, 'code', v => `Chambre renommée ${v}.`)} />
                  </li>))}
                {!visibles.length && <li className="ghx-doux">Aucune chambre.</li>}
              </ul>
            ) : (
              <ul className="mq-liste">
                {Object.entries(ETATS).map(([k, [l, c]]) => {
                  const nb = visibles.filter(p => etatChambre(p, jour) === k).length
                  return <li key={k} className="mq-ligne"><span className="mq-carre" style={{ background: c }} /><span style={{ flex: 1 }}>{l}</span><b className="ghx-num">{nb}</b></li>
                })}
              </ul>
            )}
            {apt && <Btn petit onClick={() => onFiche('appartement', apt.id)} style={{ marginTop: 10 }}>Fiche de l'appartement</Btn>}
          </section>
          <section className="ghx-carte" aria-labelledby="mq-niveaux">
            <h2 id="mq-niveaux" style={{ marginBottom: 10 }}>Niveaux</h2>
            <div className="mq-etages">{[...niveaux].reverse().map(x => {
              const { occ, total } = compter(toutes([x]), jour)
              return <button key={x.id} type="button" className="mq-etage" aria-current={x.id === niveauId || undefined} onClick={() => ouvrir(x.id)} onPointerEnter={() => !niveau && setVif(x.id)} onPointerLeave={() => !niveau && setVif(null)}>
                <b style={{ flex: 1 }}>{x.nom}</b><span className="ghx-doux ghx-num">{occ} / {total}</span></button>
            })}</div>
            <Btn petit onClick={onAdmin}>Ajouter ou retirer des espaces</Btn>
          </section>
        </aside>
      </div>
    </div>
  )
}
