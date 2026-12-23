// Planning des chambres (étape 4 du plan, 23/12/2026) : chambres en lignes, jours en colonnes, sur 2 à 12 semaines.
// Toucher un séjour ouvre son détail, toucher une chambre ouvre sa fiche. Rien n'est calculé hors des séjours enregistrés.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { guesthouseAPI } from '../api'
import FicheEspace from '../components/guesthouse/FicheEspace'
import { BoutonsSejour, TYPE_COURT } from '../components/guesthouse/Sejour'
import { Badge, Btn, C, Fenetre, STYLE_GH, useEtroit } from '../components/guesthouse/ui'
import { ajouterJours, jourLocal } from '../utils/occupationGH'
import { barre, joursDe, libresParNuit, moisDe, priseLaNuit } from '../utils/planning'

const fr = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'non renseigné')
const TON = { terminee: ['#e6e9f1', '#4a5268', '#c9cfde', 'Terminé'], prevue: [C.ambreClair, C.ambre, '#e3c48b', 'Réservé'], en_cours: [C.marque, '#fff', C.marque, 'Présent'], retard: [C.rougeClair, C.rouge, '#e2a49e', 'À confirmer'] }
const ton = s => TON[s.retard ? 'retard' : s.statut] || TON.prevue
const DUREES = [[14, '2 semaines'], [28, '4 semaines'], [56, '8 semaines'], [84, '12 semaines']]

const STYLE = `
.pl-cadre { overflow: auto; max-height: max(380px, calc(100dvh - 300px)); border: 1px solid ${C.filet}; border-radius: 12px; background: #fff; overscroll-behavior-x: contain; }
.pl { border-collapse: separate; border-spacing: 0; table-layout: fixed; min-width: 100%; }
.pl th, .pl > tbody > tr > td, .pl > thead > tr > td, .pl > tfoot > tr > td { padding: 0; border-bottom: 1px solid #eceff6; }
.pl-ch { position: sticky; left: 0; z-index: 2; background: #fff; border-right: 1px solid ${C.filet}; text-align: left; font-weight: 600; }
.pl thead th, .pl thead td { position: sticky; top: 0; z-index: 3; background: #fff; }
.pl thead .pl-ch { z-index: 4; }
.pl tfoot th, .pl tfoot td { position: sticky; bottom: 0; z-index: 3; background: ${C.fond}; border-top: 1px solid ${C.filet}; }
.pl tfoot .pl-ch { z-index: 4; }
.pl-niv th { background: ${C.fond}; font-size: 12.5px; font-weight: 600; color: ${C.doux}; text-align: left; }
.pl-niv span { position: sticky; left: 0; display: inline-block; padding: 6px 12px; }
.pl-code { width: 100%; min-height: 42px; padding: 0 12px; border: 0; background: transparent; font: inherit; font-size: 13.5px; font-weight: 600; color: ${C.marque}; text-align: left; cursor: pointer; }
.pl-zone { position: relative; height: 42px; }
.pl-bar { position: absolute; top: 5px; height: 32px; border: 1px solid; padding: 0 8px; font: inherit; font-size: 12.5px; font-weight: 600; text-align: left; cursor: pointer; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pl-bar:focus-visible { z-index: 1; outline-offset: 1px; }
.pl-j { display: grid; }
.pl-j span { text-align: center; font-size: 12px; line-height: 1.25; padding: 4px 0; }
.pl-mois { display: grid; border-bottom: 1px solid #eceff6; }
.pl-mois span { font-size: 12.5px; font-weight: 600; padding: 5px 8px; border-left: 1px solid ${C.filet}; white-space: nowrap; overflow: hidden; }
@media (pointer: coarse) { .pl-code, .pl-zone { min-height: 46px; height: 46px; } .pl-bar { height: 36px; } }
`

export default function Planning() {
  const naviguer = useNavigate(), etroit = useEtroit(767), aujourdhui = jourLocal()
  const [du, setDu] = useState(() => ajouterJours(jourLocal(), -2)), [nb, setNb] = useState(() => (window.innerWidth < 768 ? 14 : 28))
  const [d, setD] = useState(null), [panne, setPanne] = useState(false)
  const [niveau, setNiveau] = useState(''), [q, setQ] = useState(''), [libresSeules, setLibresSeules] = useState(false)
  const [choisi, setChoisi] = useState(null), [fiche, setFiche] = useState(null)
  const charger = useCallback(() => guesthouseAPI.planning({ du, jours: nb }).then(r => { setD(r.data); setPanne(false) }).catch(() => setPanne(true)), [du, nb])
  useEffect(() => { charger(); const i = setInterval(() => { if (!document.hidden) charger() }, 60000); return () => clearInterval(i) }, [charger])

  const jours = useMemo(() => joursDe(du, nb), [du, nb])
  const lj = etroit ? 38 : nb <= 28 ? 36 : 26, lc = etroit ? 82 : 104
  const parPiece = useMemo(() => { const m = {}; for (const s of d?.sejours || []) (m[s.piece] ||= []).push(s); return m }, [d])
  const niveaux = useMemo(() => [...new Map((d?.chambres || []).map(c => [c.niveau_id, c.niveau])).entries()], [d])
  const cherche = q.trim().toLowerCase()
  const vues = (d?.chambres || []).filter(c => (!niveau || String(c.niveau_id) === niveau)
    && (!libresSeules || (!c.indisponible && !jours.some(j => (parPiece[c.id] || []).some(s => priseLaNuit(s, j)))))
    && (!cherche || `${c.code} ${(parPiece[c.id] || []).map(s => `${s.nom} ${s.societe}`).join(' ')}`.toLowerCase().includes(cherche)))
  const libres = useMemo(() => libresParNuit(d?.chambres || [], d?.sejours || [], jours), [d, jours])
  const iAuj = jours.indexOf(aujourdhui)
  // Jours, week-ends et colonne d'aujourd'hui dessinés en fond : aucune case à créer pour chaque chambre et chaque jour
  const fond = { backgroundImage: [iAuj >= 0 && `linear-gradient(90deg, transparent ${iAuj * lj}px, rgba(242,176,30,.2) ${iAuj * lj}px ${(iAuj + 1) * lj}px, transparent ${(iAuj + 1) * lj}px)`,
    ...jours.map((j, i) => ([0, 6].includes(new Date(`${j}T12:00:00`).getDay()) ? `linear-gradient(90deg, transparent ${i * lj}px, #f4f6fb ${i * lj}px ${(i + 1) * lj}px, transparent ${(i + 1) * lj}px)` : null)),
    `repeating-linear-gradient(90deg, transparent 0 ${lj - 1}px, #eceff6 ${lj - 1}px ${lj}px)`].filter(Boolean).join(', ') }
  const colonnes = { display: 'grid', gridTemplateColumns: `repeat(${nb}, ${lj}px)`, width: nb * lj }
  const fait = () => { setChoisi(null); charger() }

  return (
    <div className="ghx"><style>{STYLE_GH + STYLE}</style>
      <header className="ghx-tete" style={{ marginBottom: 14 }}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><h1>Planning des chambres</h1><div className="ghx-doux" style={{ marginTop: 3 }}>Du {fr(du)} au {fr(jours.at(-1))}</div></div>
        <div className="ghx-actions"><Btn aria-label="Période précédente" onClick={() => setDu(x => ajouterJours(x, -nb))}>←</Btn><Btn onClick={() => setDu(ajouterJours(aujourdhui, -2))}>Aujourd'hui</Btn><Btn aria-label="Période suivante" onClick={() => setDu(x => ajouterJours(x, nb))}>→</Btn></div>
      </header>
      <div className="ghx-tete" style={{ marginBottom: 12, gap: 8 }}>
        <select className="ghx-in" aria-label="Durée affichée" value={nb} onChange={e => setNb(Number(e.target.value))} style={{ width: 'auto', flex: '1 1 130px', maxWidth: 190 }}>{DUREES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input type="date" className="ghx-in" aria-label="Commencer le" value={du} onChange={e => e.target.value && setDu(e.target.value)} style={{ width: 'auto', flex: '1 1 130px', maxWidth: 190 }} />
        {niveaux.length > 1 && <select className="ghx-in" aria-label="Étage" value={niveau} onChange={e => setNiveau(e.target.value)} style={{ width: 'auto', flex: '1 1 130px', maxWidth: 190 }}><option value="">Tous les étages</option>{niveaux.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        <Btn aria-pressed={libresSeules} onClick={() => setLibresSeules(v => !v)}>Libres toute la période</Btn>
        <input className="ghx-in" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Nom, société ou chambre" aria-label="Chercher" style={{ flex: '1 1 180px' }} />
      </div>
      {panne && <div role="alert" className="ghx-carte ghx-tete" style={{ background: C.rougeClair, borderColor: '#f0c4bf', marginBottom: 12 }}><span style={{ flex: 1, color: C.rouge, fontWeight: 600 }}>Le planning n'a pas pu être chargé.</span><Btn petit onClick={charger}>Réessayer</Btn></div>}
      {!d ? !panne && <div role="status" className="ghx-doux">Chargement…</div> : !d.chambres.length ? <div className="ghx-carte">Aucune chambre enregistrée. Ajoutez-les dans Paramétrage, Guest House · Administration.</div>
        : !vues.length ? <div className="ghx-carte">{libresSeules ? 'Aucune chambre n\'est libre sur toute la période. Réduisez la durée affichée.' : 'Aucune chambre ne correspond.'}</div> : <>
          <div className="pl-cadre" role="region" aria-label="Planning, défile dans les deux sens" tabIndex={0}>
            <table className="pl" style={{ width: lc + nb * lj }}>
              <thead><tr><th className="pl-ch" scope="col" style={{ width: lc, padding: '0 12px', fontSize: 13 }}>Chambre</th><td aria-hidden="true" style={{ width: nb * lj }}>
                <div className="pl-mois" style={{ gridTemplateColumns: moisDe(jours).map(m => `${m.nb * lj}px`).join(' ') }}>{moisDe(jours).map(m => <span key={m.mois}>{m.mois}</span>)}</div>
                <div className="pl-j" style={colonnes}>{jours.map(j => { const x = new Date(`${j}T12:00:00`); return <span key={j} style={{ color: [0, 6].includes(x.getDay()) ? '#646e89' : C.encre, fontWeight: j === aujourdhui ? 700 : 500, background: j === aujourdhui ? 'rgba(242,176,30,.3)' : undefined }}>{x.toLocaleDateString('fr-FR', { weekday: 'narrow' })}<br />{x.getDate()}</span> })}</div></td></tr></thead>
              <tbody>{vues.map((c, i) => (
                <React.Fragment key={c.id}>
                  {c.niveau_id !== vues[i - 1]?.niveau_id && <tr className="pl-niv"><th colSpan={2} scope="colgroup"><span>{c.niveau}</span></th></tr>}
                  <tr><th className="pl-ch" scope="row"><button type="button" className="pl-code" onClick={() => setFiche({ type: 'piece', id: c.id })} aria-label={`Chambre ${c.code}${c.indisponible ? ', indisponible aujourd\'hui' : ''}`}>{c.code}{c.indisponible && <span style={{ display: 'block', fontSize: 11.5, fontWeight: 500, color: C.rouge }}>Indisponible</span>}</button></th>
                    <td><div className="pl-zone" style={fond}>{(parPiece[c.id] || []).map(s => {
                      const b = barre(s, du, nb); if (!b) return null
                      const [f, t, bd, etat] = ton(s)
                      return <button key={s.id} type="button" className="pl-bar" onClick={() => setChoisi({ ...s, chambre: c.code })} title={`${s.nom} : ${fr(s.date_arrivee)} au ${fr(s.date_depart)}`}
                        aria-label={`${s.nom || 'Sans nom'}, chambre ${c.code}, ${etat}, du ${fr(s.date_arrivee)} au ${s.date_depart ? fr(s.date_depart) : 'départ non renseigné'}`}
                        style={{ left: b.debut * lj + 1, width: (b.fin - b.debut) * lj - 2, background: f, color: t, borderColor: bd, borderRadius: `${b.avant ? 0 : 7}px ${b.apres ? 0 : 7}px ${b.apres ? 0 : 7}px ${b.avant ? 0 : 7}px` }}>{s.nom || 'Sans nom'}</button>
                    })}</div></td></tr>
                </React.Fragment>))}</tbody>
              <tfoot><tr><th className="pl-ch" scope="row" style={{ padding: '0 12px', fontSize: 12.5, background: C.fond }}>Libres</th><td><div className="pl-j ghx-num" style={colonnes}>{libres.map((n, i) => <span key={jours[i]} aria-label={`${n} chambres libres la nuit du ${fr(jours[i])}`} role="img" style={{ fontWeight: 700, padding: '9px 0', color: n ? C.vert : C.rouge }}>{n}</span>)}</div></td></tr></tfoot>
            </table>
          </div>
          <div style={{ display: 'flex', gap: '6px 16px', flexWrap: 'wrap', marginTop: 10, fontSize: 13, color: C.texte }}>{Object.values(TON).map(([f, , bd, l]) => <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><i style={{ width: 18, height: 12, borderRadius: 3, background: f, border: `1px solid ${bd}` }} />{l}</span>)}
            <span className="ghx-doux">« À confirmer » : la date est passée sans arrivée ou départ confirmé.</span></div>
        </>}
      {choisi && <Fenetre titre={choisi.nom || 'Sans nom'} sous={`Chambre ${choisi.chambre}`} onClose={() => setChoisi(null)}
        pied={<>{choisi.personnel && <Btn genre="plein" onClick={() => naviguer(`/expatries/${choisi.personnel}`)}>Ouvrir sa fiche</Btn>}<Btn onClick={() => { setFiche({ type: 'piece', id: choisi.piece }); setChoisi(null) }}>Voir la chambre</Btn></>}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}><Badge ton={choisi.retard ? 'rouge' : choisi.statut === 'en_cours' ? 'marque' : choisi.statut === 'prevue' ? 'ambre' : 'gris'}>{ton(choisi)[3]}</Badge>{choisi.type_resident && <Badge>{TYPE_COURT[choisi.type_resident]}</Badge>}{choisi.statut === 'prevue' && choisi.preparee && <Badge ton="vert" ico="coche">Chambre prête</Badge>}</div>
        <dl style={{ margin: '0 0 14px', display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr)', gap: '5px 16px' }}>{[['Arrivée', fr(choisi.date_arrivee)], ['Départ', fr(choisi.date_depart)], choisi.societe && ['Société', choisi.societe]].filter(Boolean).map(([k, v]) => <React.Fragment key={k}><dt style={{ color: C.doux }}>{k}</dt><dd style={{ margin: 0, fontWeight: 600 }}>{v}</dd></React.Fragment>)}</dl>
        <BoutonsSejour sejour={choisi} onFait={fait} />
      </Fenetre>}
      {fiche && <FicheEspace type={fiche.type} id={fiche.id} onClose={() => setFiche(null)} onOuvrir={(type, id) => setFiche({ type, id })} onChange={charger} onEntrer={() => { setFiche(null); naviguer('/guesthouse') }} />}
    </div>
  )
}
