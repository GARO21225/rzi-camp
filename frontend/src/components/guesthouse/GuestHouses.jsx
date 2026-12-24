// Paramétrage → Guest House · Administration : la liste des Guest Houses (23/12/2026, Edgar : « s'il y a plusieurs emplacements ? »,
// « la possibilité de paramétrer les Guest »). Ajouter, renommer, placer sur la carte, retirer. La position sert à « Sorties ».
import React, { useCallback, useEffect, useState } from 'react'
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { guesthouseAPI } from '../../api'
import { confirmDialog, toast } from '../../toast'
import MapSafe from '../MapSafe'
import { pointArrivee, TUILES_RUES } from '../NavigationSortie'
import { demanderPosition, messageErreur as erreurGps, messageLocalisationRefusee } from '../../utils/gps'
import { lireCoordonnees } from '../../utils/sorties'
import { Badge, Btn, C, Champ, Fenetre, messageErreur, STYLE_GH } from './ui'

const B = guesthouseAPI.batiments

function Carte({ point, onPoint }) {
  const map = useMap()
  useEffect(() => { if (point) map.setView(point, Math.max(map.getZoom(), 16)) }, [point, map])
  useMapEvents({ click: e => onPoint([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)]) })
  return null
}

/** Placer un lieu sur la carte. envoyer(b, {latitude, longitude}) : enregistre ailleurs que sur une Guest House (hôtels). */
export function Placer({ b, onClose, onFait, envoyer = (x, d) => B.geometrie(x.id, d) }) {
  const [p, setP] = useState(b.latitude != null ? [b.latitude, b.longitude] : null)
  const [texte, setTexte] = useState(''), [info, setInfo] = useState(''), [occupe, setOccupe] = useState(false)
  const icone = React.useMemo(() => pointArrivee(true), [])
  const ici = async () => {
    setOccupe(true); setInfo('')
    const r = await demanderPosition({ timeout: 20000, secours: 12000 }); setOccupe(false)
    if (!r.ok) return setInfo(r.code === 'refuse' ? messageLocalisationRefusee() : erreurGps(r.code))
    setP([+r.coords.latitude.toFixed(6), +r.coords.longitude.toFixed(6)])
    setInfo(r.coords.accuracy > 60 ? `Position précise à ${Math.round(r.coords.accuracy)} m près : ajustez en touchant la carte.` : 'Position trouvée. Vérifiez-la sur la carte.')
  }
  const coller = t => { setTexte(t); const c = lireCoordonnees(t); if (c) { setP(c); setInfo('') } }
  const enregistrer = async () => {
    setOccupe(true)
    try { await envoyer(b, { latitude: p[0], longitude: p[1] }); toast.success(`${b.nom} : position enregistrée.`); onFait() } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={`Placer ${b.nom}`} sous="Touchez la carte à l'endroit exact." onClose={onClose} largeur={640} pied={<Btn genre="plein" disabled={!p || occupe} onClick={enregistrer} style={{ flex: 1 }}>Enregistrer cette position</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <Btn onClick={ici} disabled={occupe}>{occupe ? 'Un instant…' : 'Je suis sur place : prendre ma position'}</Btn>
        <div style={{ height: 'min(46vh, 340px)', borderRadius: 12, overflow: 'hidden', border: `1px solid ${C.filet}` }}><MapSafe libelle="La carte">
          <MapContainer center={p || [5.354, -4.002]} zoom={p ? 17 : 12} style={{ height: '100%', width: '100%' }}><TileLayer url={TUILES_RUES} maxZoom={19} attribution="Esri, © OpenStreetMap" /><Carte point={p} onPoint={x => { setP(x); setInfo('') }} />{p && <Marker position={p} icon={icone} />}</MapContainer></MapSafe></div>
        {info && <div role="status" style={{ color: C.texte }}>{info}</div>}
        <Champ label="Ou collez ses coordonnées (Google Maps)"><input className="ghx-in" value={texte} onChange={e => coller(e.target.value)} placeholder="5.359952, -3.987654" inputMode="text" /></Champ>
        {p && <div className="ghx-doux ghx-num">{p[0]}, {p[1]}</div>}
      </div>
    </Fenetre>
  )
}

function Fiche({ initial, onClose, onFait }) {
  const [f, setF] = useState(initial), [occupe, setOccupe] = useState(false)
  const maj = k => e => setF({ ...f, [k]: e.target.value })
  const enregistrer = async () => {
    setOccupe(true)
    const n = Number(f.nb_niveaux_prevus) || 1, d = { nom: f.nom.trim(), description: f.description || '', ...(f.id ? {} : { nb_niveaux_prevus: n }) }
    try { const r = f.id ? await B.update(f.id, d) : await B.create({ ...d, code: f.code.trim().toUpperCase() }); if (!f.id) await B.ajouterEtages(r.data.id, { nombre: Math.min(n, 30) }).catch(e => toast.error(messageErreur(e))); toast.success(f.id ? 'Guest House modifiée.' : `${d.nom} ajoutée. Placez-la maintenant sur la carte.`); onFait(r.data, !f.id) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={f.id ? 'Modifier la Guest House' : 'Nouvelle Guest House'} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !f.nom.trim() || !f.code.trim()} onClick={enregistrer} style={{ flex: 1 }}>{f.id ? 'Enregistrer' : 'Ajouter'}</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <Champ label="Nom"><input data-focus className="ghx-in" maxLength={150} value={f.nom} onChange={maj('nom')} placeholder="Guest House Cocody" /></Champ>
        <div style={{ display: 'grid', gridTemplateColumns: f.id ? '1fr' : '1fr 1fr', gap: 12 }}><Champ label="Code court"><input className="ghx-in" maxLength={20} value={f.code} onChange={maj('code')} disabled={!!f.id} placeholder="GH2" /></Champ>
          {!f.id && <Champ label="Étages, rez-de-chaussée compris"><input type="number" min={1} max={30} className="ghx-in" value={f.nb_niveaux_prevus} onChange={maj('nb_niveaux_prevus')} /></Champ>}</div>
        <Champ label="Adresse ou description (facultatif)"><textarea className="ghx-in" rows={2} value={f.description} onChange={maj('description')} /></Champ>
      </div>
    </Fenetre>
  )
}

export default function GuestHouses({ actuel, onChoisir, onMaj }) {
  const [l, setL] = useState(null), [fiche, setFiche] = useState(null), [placer, setPlacer] = useState(null)
  const charger = useCallback(() => B.list({ tous: 1 }).then(r => setL(r.data.results || r.data)).catch(e => { setL([]); toast.error(messageErreur(e)) }), [])
  useEffect(() => { charger() }, [charger])
  const fait = () => { charger(); onMaj() }
  const retirer = async b => {
    if (!(await confirmDialog(`Retirer « ${b.nom} » ? Son historique est conservé et vous pourrez la remettre.`))) return
    try { const r = await B.delete(b.id); toast.success(r.data?.message || 'Guest House supprimée.'); fait() } catch (e) { toast.error(messageErreur(e)) }
  }
  const remettre = async b => { try { await B.update(b.id, { actif: true }); toast.success(`${b.nom} est remise en service.`); fait() } catch (e) { toast.error(messageErreur(e)) } }
  if (!l) return <div role="status">Chargement…</div>
  const actives = l.filter(b => b.actif)
  return (
    <div className="ghx" style={{ padding: 0, margin: '0 0 14px', maxWidth: 'none' }}><style>{STYLE_GH}</style>
      <section className="ghx-carte">
        <div className="ghx-tete"><div style={{ flex: '1 1 220px' }}><h2>Vos Guest Houses</h2><div className="ghx-doux" style={{ marginTop: 2 }}>Leur position sert au SOS, aux transferts et à « Sorties en ville ».</div></div>
          <Btn genre="plein" ico="plus" onClick={() => setFiche({ code: '', nom: '', description: '', nb_niveaux_prevus: 1 })}>Ajouter une Guest House</Btn></div>
        {!l.length && <p style={{ margin: '14px 0 0', color: C.texte }}>Aucune Guest House enregistrée. Ajoutez la première, puis ses appartements et leurs pièces.</p>}
        {l.map(b => (
          <div key={b.id} style={{ display: 'flex', gap: '8px 12px', alignItems: 'center', flexWrap: 'wrap', padding: '13px 0', borderTop: `1px solid ${C.filet}`, marginTop: b === l[0] ? 14 : 0 }}>
            <div style={{ flex: '1 1 210px', minWidth: 0 }}><b style={{ fontSize: 15, overflowWrap: 'anywhere', color: b.actif ? C.encre : C.doux }}>{b.nom}</b> <span className="ghx-doux">{b.code}</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 5 }}>{!b.actif ? <Badge>Retirée</Badge> : b.latitude != null ? <Badge ton="vert">Placée sur la carte</Badge> : <Badge ton="ambre">Pas encore placée</Badge>}{actives.length > 1 && b.id === actuel && <Badge ton="marque">Affichée ci-dessous</Badge>}</div></div>
            {b.actif ? <div className="ghx-actions">{actives.length > 1 && b.id !== actuel && <Btn petit onClick={() => onChoisir(b.id)}>Gérer ses chambres</Btn>}
              <Btn petit genre={b.latitude == null ? 'plein' : undefined} onClick={() => setPlacer(b)}>{b.latitude == null ? 'Placer sur la carte' : 'Déplacer'}</Btn><Btn petit ico="crayon" onClick={() => setFiche(b)}>Modifier</Btn><Btn petit genre="danger" onClick={() => retirer(b)}>Retirer</Btn></div>
              : <Btn petit onClick={() => remettre(b)}>Remettre en service</Btn>}
          </div>))}
      </section>
      {fiche && <Fiche initial={fiche} onClose={() => setFiche(null)} onFait={(b, neuve) => { setFiche(null); fait(); if (neuve) { onChoisir(b.id); setPlacer(b) } }} />}
      {placer && <Placer b={placer} onClose={() => setPlacer(null)} onFait={() => { setPlacer(null); fait() }} />}
    </div>
  )
}
