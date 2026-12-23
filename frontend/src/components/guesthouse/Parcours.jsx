// Fil du parcours (les étapes d'une personne) et fenêtres pour compléter ce qui manque : billet, transfert, itinéraire.
// Partagé entre la page « Parcours » (Admin Guest House) et l'accueil de la personne (« Mon logement »).
import React, { useEffect, useState } from 'react'
import { guesthouseAPI } from '../../api'
import { toast } from '../../toast'
import { VERS } from '../../utils/occupationGH'
import { ACTIONS_ETAPE, ETAPES, avancement, etatEtape, nomEtape, quandEtape, resumeEtapes } from '../../utils/parcours'
import { Btn, C, Champ, Fenetre, messageErreur } from './ui'

const VERT = '#15803d'
const TRACES = {
  avion: 'M21 15.5v-2l-7.5-4.7V4a1.5 1.5 0 0 0-3 0v4.8L3 13.5v2l7.5-2.3v4.6L8.5 19.4V21l3.5-1 3.5 1v-1.6l-2-1.6v-4.6z', voiture: 'M4 16v-4l2-5h12l2 5v4zM4 12h16M6 16v2.5M18 16v2.5M7.5 14h.01M16.5 14h.01',
  lit: 'M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5', camp: 'M4 20l8-15 8 15zM9.5 20l2.5-5 2.5 5', coche: 'M5 12l5 5L20 7',
}
const Trace = ({ n, t = 17 }) => <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TRACES[n]} /></svg>
// Même langage que la jauge d'un incident (Maintenance) : fait = coche verte, en cours = bleu cerclé d'or, à venir = numéro
const TON = { fait: [VERT, '#fff', VERT], en_cours: [C.marque, '#fff', '#f2b01e'], prevu: ['#fff', C.marque, '#b4bdd6'], a_organiser: [C.ambreClair, C.ambre, '#e3c48b'], vide: ['#f5f7fc', '#8b94ac', C.filet] }

export const STYLE_PARCOURS = `
.pc-fil { list-style: none; margin: 0; padding: 0; display: grid; }
.pc-fil li { position: relative; min-width: 0; }
.pc-rond { width: 34px; height: 34px; border-radius: 50%; border: 1.5px solid; display: grid; place-items: center; flex-shrink: 0; position: relative; z-index: 1; }
.pc-fil[data-sens=h] { grid-auto-flow: column; grid-auto-columns: minmax(0, 200px); }
.pc-fil[data-sens=h] li { padding-right: 8px; }
.pc-fil[data-sens=h] li:not(:last-child)::before { content: ''; position: absolute; left: 34px; right: 0; top: 16px; height: 2px; background: ${C.filet}; }
.pc-fil[data-sens=h] li[data-passe=oui]:not(:last-child)::before { background: ${VERT}; }
.pc-rond[data-courante=oui] { border-width: 2px; border-color: #f2b01e !important; box-shadow: 0 0 0 3px rgba(242,176,30,.25); }
.pc-num { font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; }
.pc-jauge { display: flex; align-items: center; margin: 0 0 14px; padding: 3px; }
.pc-jauge .pc-rond { width: 24px; height: 24px; }
.pc-jauge .pc-num { font-size: 11px; }
.pc-jauge i { flex: 1; height: 2px; background: ${C.filet}; min-width: 3px; }
.pc-jauge i[data-passe=oui] { background: ${VERT}; }
.pc-fil[data-sens=v] li { display: flex; gap: 12px; padding-bottom: 12px; }
.pc-fil[data-sens=v] li:not(:last-child)::before { content: ''; position: absolute; left: 16px; top: 34px; bottom: 0; width: 2px; background: ${C.filet}; }
.pc-fil[data-sens=v] li[data-etat=fait]:not(:last-child)::before { background: ${VERT}; }
.pc-lien { border: 0; background: transparent; padding: 4px 0; font: inherit; font-size: 13px; font-weight: 600; color: ${C.marque}; text-align: left; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; min-height: 28px; }
@media (pointer: coarse) { .pc-lien { min-height: 44px; } }
`

/** horizontal = une ligne d'étapes (grand écran). actions : celles que l'écran sait ouvrir. Sur téléphone, résumé d'abord. */
export function Fil({ etapes, horizontal, actions, onAction, deplie = false }) {
  const [tout, setTout] = useState(deplie)
  const vues = horizontal || tout ? etapes : resumeEtapes(etapes)
  const { position, courante, texte } = avancement(etapes)
  const rond = (e, i, t) => { const [fond, encre, bord] = TON[e.etat]; return (
    <span className="pc-rond" data-courante={i === courante ? 'oui' : undefined} style={{ background: fond, color: encre, borderColor: bord }}>
      {e.etat === 'fait' ? <Trace n="coche" t={t} /> : e.etat === 'en_cours' ? <Trace n={ETAPES[e.cle][1]} t={t} /> : <span className="pc-num">{i + 1}</span>}</span>) }
  return (
    <>
      {texte && <div style={{ fontSize: 13.5, fontWeight: 600, color: C.marque, marginBottom: 10 }}>{texte}</div>}
      {!horizontal && etapes.length > 1 && <div className="pc-jauge" aria-hidden="true">{etapes.map((e, i) => <React.Fragment key={e.cle}>{i > 0 && <i data-passe={i <= position ? 'oui' : undefined} />}{rond(e, i, 13)}</React.Fragment>)}</div>}
      <ol className="pc-fil" data-sens={horizontal ? 'h' : 'v'}>
        {vues.map(e => {
          const i = etapes.indexOf(e), libelle = nomEtape(e.cle, e.hotel), w = quandEtape(e)
          return (
            <li key={e.cle} data-etat={e.etat} data-passe={i < position ? 'oui' : undefined} aria-current={e.etat === 'en_cours' ? 'step' : undefined}>
              {rond(e, i, 17)}
              <div style={{ marginTop: horizontal ? 7 : 0, minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, lineHeight: 1.3, fontWeight: 600, color: e.etat === 'vide' ? C.doux : C.encre }}>{libelle}</div>
                <div style={{ fontSize: 12.5, lineHeight: 1.4, color: e.etat === 'a_organiser' ? C.ambre : e.etat === 'en_cours' ? C.marque : e.etat === 'fait' ? VERT : C.doux, fontWeight: ['en_cours', 'a_organiser'].includes(e.etat) ? 600 : 400 }}><span>{etatEtape(e, i, position)}</span>{w && <span className="ghx-num" style={{ fontWeight: 400, color: C.doux }}> {w}</span>}</div>
                {e.detail && <div style={{ fontSize: 12.5, lineHeight: 1.4, color: C.texte, overflowWrap: 'anywhere' }}>{e.detail}{e.telephone && <>, <a href={`tel:${e.telephone}`} style={{ color: C.marque }}>{e.telephone}</a></>}</div>}
                {actions.includes(e.action) && <button type="button" className="pc-lien" onClick={() => onAction(e)}>{ACTIONS_ETAPE[e.action]}</button>}
              </div>
            </li>)
        })}
      </ol>
      {!horizontal && resumeEtapes(etapes).length < etapes.length && !deplie && <button type="button" className="pc-lien" onClick={() => setTout(v => !v)}>{tout ? 'Réduire' : 'Voir tout le parcours'}</button>}
    </>
  )
}

function useEnvoi(onFait) {
  const [occupe, setOccupe] = useState(false)
  return [occupe, async (appel, message) => {
    setOccupe(true)
    try { const r = await appel(); toast.success(message); if (r.data?.avertissement) toast.warning(r.data.avertissement, 9000); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }]
}

/** Billet d'avion : numéro et date (obligatoires pour le suivi), heure d'embarquement ou d'atterrissage. */
export function FenetreBillet({ etape: e, nom, onClose, onFait }) {
  const aller = e.sens === 'arrivee'
  const [f, setF] = useState({ numero: e.numero_vol || '', date: e.date_vol || '', heure: (aller ? '' : e.heure_vol) || '' }), [occupe, envoyer] = useEnvoi(onFait)
  return (
    <Fenetre titre={aller ? "Billet d'avion, arrivée" : "Billet d'avion, départ"} sous={nom} onClose={onClose} largeur={420}
      pied={<Btn genre="plein" disabled={occupe || !f.numero.trim() || !f.date} onClick={() => envoyer(() => guesthouseAPI.monBillet({ sejour: e.sejour, sens: e.sens, ...f }), 'Billet enregistré.')} style={{ flex: 1 }}>Enregistrer le billet</Btn>}>
      <div style={{ display: 'grid', gap: 14 }}>
        <Champ label="Numéro du vol"><input className="ghx-in" value={f.numero} placeholder="AF 702" autoCapitalize="characters" onChange={x => setF({ ...f, numero: x.target.value.toUpperCase() })} /></Champ>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,3fr) minmax(0,2fr)', gap: 10 }}>
          <Champ label="Date du billet"><input type="date" className="ghx-in" value={f.date} onChange={x => setF({ ...f, date: x.target.value })} /></Champ>
          <Champ label={aller ? 'Atterrissage' : 'Embarquement'}><input type="time" className="ghx-in" value={f.heure} onChange={x => setF({ ...f, heure: x.target.value })} /></Champ></div>
        <div className="ghx-doux">{aller ? "L'heure d'atterrissage sert à venir vous chercher." : "Le chauffeur est prévenu si le vol change."}</div>
      </div>
    </Fenetre>
  )
}

/** Organiser un ou plusieurs trajets aéroport dans la même voiture. */
export function FenetreTransfert({ transfert: t, donnees, onClose, onFait }) {
  const autres = donnees.transferts.filter(x => x.sens === t.sens && x.date === t.date && x.sejour !== t.sejour && x.statut === 'a_organiser')
  const [f, setF] = useState({ moyen: t.moyen || 'vehicule', chauffeur: t.chauffeur || '', chauffeur_nom: t.chauffeur_nom, chauffeur_tel: t.chauffeur_tel, vehicule: t.vehicule, point_rdv: t.point_rdv, heure: t.heure })
  const [avec, setAvec] = useState([]), [libre, setLibre] = useState(!!t.id && !t.chauffeur && t.moyen === 'vehicule'), [occupe, envoyer] = useEnvoi(onFait)
  const [q, setQ] = useState(''), [trouves, setTrouves] = useState([])
  useEffect(() => { if (q.trim().length < 2) { setTrouves([]); return } const m = setTimeout(() => guesthouseAPI.personnes(q.trim()).then(r => setTrouves(r.data.slice(0, 6))).catch(() => setTrouves([])), 250); return () => clearTimeout(m) }, [q])
  const maj = (k, v) => setF(x => ({ ...x, [k]: v })), v = f.moyen === 'vehicule'
  const corps = { ...f, sejours: [t.sejour, ...avec], sens: t.sens, chauffeur: libre ? '' : f.chauffeur, chauffeur_nom: libre ? f.chauffeur_nom : '' }
  const choisi = donnees.chauffeurs.find(c => c.id === f.chauffeur)
  return (
    <Fenetre titre={nomEtape(`transfert_${t.sens}`, t.hotel)} sous={[t.nom, t.hotel && t.maison, quandEtape({ date: t.date }), t.numero_vol && `vol ${t.numero_vol}`, t.sens === 'depart' && t.heure_vol && `embarquement ${t.heure_vol}`].filter(Boolean).join(' · ')} onClose={onClose}
      pied={<><Btn genre="plein" disabled={occupe || (v && !(libre ? f.chauffeur_nom?.trim() : f.chauffeur))} onClick={() => envoyer(() => guesthouseAPI.transferts.organiser(corps), 'Transfert enregistré, les personnes concernées sont prévenues.')} style={{ flex: 1 }}>{t.id ? 'Modifier le transfert' : 'Confirmer le transfert'}</Btn>
        {t.id && <Btn genre="danger" disabled={occupe} onClick={() => envoyer(() => guesthouseAPI.transferts.organiser({ sejours: [t.sejour], sens: t.sens, retirer: true }), 'Transfert retiré, les personnes concernées sont prévenues.')}>Retirer</Btn>}</>}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div role="group" aria-label="Moyen de transport" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{donnees.moyens.map(m => <Btn key={m.code} aria-pressed={f.moyen === m.code} onClick={() => maj('moyen', m.code)}>{m.label}</Btn>)}</div>
        <Champ label={t.sens === 'arrivee' ? "Heure d'arrivée à l'aéroport" : t.hotel ? "Heure de départ de l'hôtel" : 'Heure de départ de la Guest House'}><input type="time" className="ghx-in" value={f.heure} onChange={e => maj('heure', e.target.value)} style={{ maxWidth: 160 }} /></Champ>
        {v && !libre && <div style={{ display: 'grid', gap: 8 }}>
          {donnees.chauffeurs.length > 0 && <Champ label="Chauffeur"><select className="ghx-in" value={f.chauffeur} onChange={e => { const c = donnees.chauffeurs.find(x => String(x.id) === e.target.value); setF(x => ({ ...x, chauffeur: c?.id || '', chauffeur_tel: c?.telephone || '' })) }}>
            <option value="">Choisir…</option>{f.chauffeur && !choisi && <option value={f.chauffeur}>{f.chauffeur_nom}</option>}{donnees.chauffeurs.map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}</select></Champ>}
          <Champ label={donnees.chauffeurs.length ? 'Ou chercher quelqu’un du personnel' : 'Chauffeur (personnel)'}><input className="ghx-in" value={q} placeholder="Nom ou prénom" onChange={e => setQ(e.target.value)} /></Champ>
          {trouves.map(p => <Btn key={p.id} petit onClick={() => { setF(x => ({ ...x, chauffeur: p.id, chauffeur_nom: `${p.prenom} ${p.nom}`, chauffeur_tel: '' })); setQ('') }} style={{ justifyContent: 'flex-start' }}>{p.prenom} {p.nom}</Btn>)}
          {f.chauffeur && !choisi && <div style={{ fontWeight: 600 }}>{f.chauffeur_nom}</div>}
        </div>}
        {v && libre && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}><Champ label="Nom du chauffeur"><input className="ghx-in" value={f.chauffeur_nom} onChange={e => maj('chauffeur_nom', e.target.value)} /></Champ>
          <Champ label="Son téléphone"><input type="tel" className="ghx-in" value={f.chauffeur_tel} onChange={e => maj('chauffeur_tel', e.target.value)} /></Champ></div>}
        {v && <button type="button" className="pc-lien" onClick={() => setLibre(x => !x)} style={{ justifySelf: 'start' }}>{libre ? 'Choisir dans le personnel' : "Le chauffeur n'est pas dans le personnel"}</button>}
        {v && <Champ label="Véhicule"><input className="ghx-in" list="pc-vehicules" value={f.vehicule} placeholder="Modèle et immatriculation" onChange={e => maj('vehicule', e.target.value)} /><datalist id="pc-vehicules">{donnees.vehicules.map(x => <option key={x} value={x} />)}</datalist></Champ>}
        <Champ label="Point de rendez-vous (facultatif)"><input className="ghx-in" value={f.point_rdv} onChange={e => maj('point_rdv', e.target.value)} /></Champ>
        {autres.length > 0 && !t.id && <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="ghx-champ">Même trajet ce jour-là</legend>
          {autres.map(x => <label key={x.sejour} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, cursor: 'pointer' }}><input type="checkbox" checked={avec.includes(x.sejour)} onChange={() => setAvec(l => (l.includes(x.sejour) ? l.filter(i => i !== x.sejour) : [...l, x.sejour]))} style={{ width: 18, height: 18, accentColor: C.marque }} />{x.nom}{x.numero_vol ? `, vol ${x.numero_vol}` : ''}{x.heure ? `, ${x.heure}` : ''}</label>)}
          {avec.length > 0 && <div className="ghx-doux">L'heure et le chauffeur indiqués ici s'appliquent à tous.</div>}</fieldset>}
      </div>
    </Fenetre>
  )
}

/** D'où vient la personne, où elle va ensuite : c'est ce qui relie les étapes entre elles. */
export function FenetrePreciser({ sejour: s, onClose, onFait }) {
  const [f, setF] = useState({ provenance: s.provenance || '', heure_arrivee: s.heure_arrivee || '', vers: s.vers || '', date_depart: s.date_depart || '', heure_depart: s.heure_depart || '' }), [occupe, envoyer] = useEnvoi(onFait)
  const choix = (k, titre) => <div><div className="ghx-champ" style={{ marginBottom: 6 }}>{titre}</div><div role="group" aria-label={titre} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{VERS.map(([c, l]) => <Btn key={c} aria-pressed={f[k] === c} onClick={() => setF({ ...f, [k]: c })}>{l}</Btn>)}</div></div>
  return (
    <Fenetre titre={s.occupant} sous={`Chambre ${s.chambre || s.appartement}`} onClose={onClose} largeur={440}
      pied={<Btn genre="plein" disabled={occupe} onClick={() => envoyer(() => guesthouseAPI.occupations.update(s.id, { ...f, heure_arrivee: f.heure_arrivee || null, date_depart: f.date_depart || null, heure_depart: f.heure_depart || null }), 'Parcours complété.')} style={{ flex: 1 }}>Enregistrer</Btn>}>
      <div style={{ display: 'grid', gap: 16 }}>
        {choix('provenance', 'Arrive de')}
        {choix('vers', 'Repart vers')}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,3fr) minmax(0,2fr)', gap: 10 }}><Champ label="Date de départ"><input type="date" className="ghx-in" value={f.date_depart} onChange={e => setF({ ...f, date_depart: e.target.value })} /></Champ>
          <Champ label="Heure"><input type="time" className="ghx-in" value={f.heure_depart} onChange={e => setF({ ...f, heure_depart: e.target.value })} /></Champ></div>
      </div>
    </Fenetre>
  )
}

/** Dans quel hôtel dort la personne. id : séjour à modifier ; admin : choisit la personne ; sinon la personne l'indique elle-même. */
export function FenetreHotel({ id, admin, onClose, onFait }) {
  const [liste, setListe] = useState([]), [f, setF] = useState(id ? null : { hotel_nom: '', hotel_adresse: '', hotel_tel: '', hotel_chambre: '', date_arrivee: '', date_depart: '', provenance: '', vers: '' })
  const [autre, setAutre] = useState(false), [q, setQ] = useState(''), [trouves, setTrouves] = useState([]), [qui, setQui] = useState(null), [occupe, envoyer] = useEnvoi(onFait)
  useEffect(() => {
    guesthouseAPI.hotels.proposes().then(r => setListe(r.data)).catch(() => {})
    if (id) guesthouseAPI.hotels.lire(id).then(r => setF({ ...r.data, date_depart: r.data.date_depart || '' })).catch(e => { toast.error(messageErreur(e)); onClose() })
  }, [id])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (q.trim().length < 2) { setTrouves([]); return } const m = setTimeout(() => guesthouseAPI.personnes(q.trim()).then(r => setTrouves(r.data.slice(0, 6))).catch(() => setTrouves([])), 250); return () => clearTimeout(m) }, [q])
  const maj = k => e => setF({ ...f, [k]: e.target.value })
  const connu = f && liste.find(h => h.nom === f.hotel_nom), libre = autre || !liste.length || (f?.hotel_nom && !connu)
  const choisir = e => { if (e.target.value === '+') { setAutre(true); setF({ ...f, hotel_nom: '', hotel_adresse: '', hotel_tel: '' }) } else { setAutre(false); const h = liste.find(x => String(x.id) === e.target.value); setF({ ...f, hotel_nom: h?.nom || '', hotel_adresse: h?.adresse || '', hotel_tel: h?.telephone || '' }) } }
  const direction = (k, titre) => <Champ label={titre}><select className="ghx-in" value={f[k]} onChange={maj(k)}><option value="">Non précisé</option>{VERS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select></Champ>
  const DEUX = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }
  const valider = () => envoyer(() => (id ? guesthouseAPI.hotels.modifier(id, f) : guesthouseAPI.hotels.loger({ ...f, personnel: qui?.id })), admin ? 'Hôtel enregistré, la personne est prévenue.' : 'Hôtel enregistré, la Guest House est prévenue.')
  return (
    <Fenetre titre={admin ? "Loger à l'hôtel" : 'Mon hôtel'} sous={f?.occupant && admin ? f.occupant : undefined} onClose={onClose} largeur={460}
      pied={<><Btn genre="plein" disabled={occupe || !f || !f.hotel_nom.trim() || !f.date_arrivee || !f.date_depart || (admin && !id && !qui)} onClick={valider} style={{ flex: 1 }}>{admin ? 'Enregistrer et prévenir' : 'Enregistrer mon hôtel'}</Btn>
        {id && <Btn genre="danger" disabled={occupe} onClick={() => envoyer(() => guesthouseAPI.hotels.annuler(id), "Séjour à l'hôtel annulé.")}>Annuler le séjour</Btn>}</>}>
      {!f ? <div role="status" className="ghx-doux">Chargement…</div> : <div style={{ display: 'grid', gap: 14 }}>
        {admin && !id && (qui ? <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><b style={{ flex: 1 }}>{qui.prenom} {qui.nom}</b><Btn petit onClick={() => setQui(null)}>Changer</Btn></div>
          : <div style={{ display: 'grid', gap: 6 }}><Champ label="Personne"><input className="ghx-in" value={q} placeholder="Nom ou prénom" onChange={e => setQ(e.target.value)} /></Champ>{trouves.map(p => <Btn key={p.id} petit onClick={() => { setQui(p); setQ('') }} style={{ justifyContent: 'flex-start' }}>{p.prenom} {p.nom}{p.societe ? `, ${p.societe}` : ''}</Btn>)}</div>)}
        {liste.length > 0 && <Champ label="Hôtel"><select className="ghx-in" value={libre && (autre || f.hotel_nom) ? '+' : connu?.id || ''} onChange={choisir}><option value="">Choisir…</option>{liste.map(h => <option key={h.id} value={h.id}>{h.nom}</option>)}<option value="+">Autre hôtel</option></select></Champ>}
        {libre && <><Champ label="Nom de l'hôtel"><input className="ghx-in" value={f.hotel_nom} onChange={maj('hotel_nom')} /></Champ>
          <Champ label="Adresse ou quartier"><input className="ghx-in" value={f.hotel_adresse} onChange={maj('hotel_adresse')} /></Champ><Champ label="Téléphone de l'hôtel"><input type="tel" className="ghx-in" value={f.hotel_tel} onChange={maj('hotel_tel')} /></Champ></>}
        {!libre && connu && (connu.adresse || connu.telephone) && <div className="ghx-doux">{[connu.adresse, connu.telephone].filter(Boolean).join(', ')}</div>}
        <Champ label="Numéro de chambre (dès qu'il est connu)"><input className="ghx-in" value={f.hotel_chambre} onChange={maj('hotel_chambre')} style={{ maxWidth: 180 }} /></Champ>
        <div style={DEUX}><Champ label="Arrivée"><input type="date" className="ghx-in" value={f.date_arrivee} onChange={maj('date_arrivee')} /></Champ><Champ label="Départ"><input type="date" className="ghx-in" value={f.date_depart} min={f.date_arrivee} onChange={maj('date_depart')} /></Champ></div>
        <div style={DEUX}>{direction('provenance', 'Arrive de')}{direction('vers', 'Repart vers')}</div>
      </div>}
    </Fenetre>
  )
}
