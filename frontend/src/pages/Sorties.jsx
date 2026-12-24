// Sorties en ville (23/12/2026, Edgar : « fais comme pour REZI ») : la carte d'abord, une recherche (lieux et quartiers),
// distance et durée, itinéraire et navigation dans l'appli, Yango, et « Rentrer à la Guest House » d'où que l'on soit.
// Lieux réels (Overture Maps, OpenStreetMap ou ajoutés par l'Admin Guest House), serveur : guesthouse/sorties.py.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { guesthouseAPI } from '../api'
import { confirmDialog, toast } from '../toast'
import MapSafe from '../components/MapSafe'
import PointsLieux from '../components/PointsLieux'
import NavigationSortie, { pointArrivee, TUILES_RUES } from '../components/NavigationSortie'
import { Btn, C, Champ as ChampForm, Fenetre, Ico, messageErreur, STYLE_GH, useEtroit } from '../components/guesthouse/ui'
import { trouverItineraire } from '../utils/itineraire'
import { getLangue } from '../i18n'
import { Categories, Champ, EcranRecherche, IcoLieu, LigneLieu, STYLE_RECHERCHE } from '../components/RechercheSortie'
import { demanderPosition, messageErreur as erreurGps, messageLocalisationRefusee, verifierEnvironnement } from '../utils/gps'
import { distanceM } from '../utils/guidageSos'
import { autresApplis, lienWhatsApp, lienYango, lienYangoDirect, texteKm, texteMin, trier, YANGO } from '../utils/sorties'
import { debloquerVoix } from '../utils/voix'
import { mettreAJourLieux } from '../utils/lieuxOsm'

const S = guesthouseAPI.sorties
const CLE_MAISONS = 'rzc_guest_houses', CLE_MAISON = 'rzc_ma_guest_house', CLE_YANGO = 'rzc_yango_vu', CLE_RECENTS = 'rzc_sorties_recentes'
const lire = k => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
const ecrire = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* stockage indisponible */ } }
const natif = () => !!window.Capacitor?.isNativePlatform?.()
// Appli installée : un lien normal vers un autre site s'ouvre dehors tout seul ; « _blank » n'y ferait rien
const dehors = href => (natif() ? { href } : { href, target: '_blank', rel: 'noopener noreferrer' })
const iconeMoi = L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: '<span style="display:block;width:22px;height:22px;border-radius:50%;background:#1f5fae;border:4px solid #fff;box-shadow:0 0 0 7px rgba(31,95,174,.22),0 2px 6px rgba(0,0,0,.35)"></span>' })

const STYLE = `
.so { display: grid; grid-template-columns: 400px minmax(0, 1fr); height: calc(100dvh - 59px); background: #fff; }
.so.ghx { padding: 0; max-width: none; margin: 0; }
.so-liste { overflow-y: auto; border-right: 1px solid ${C.filet}; display: flex; flex-direction: column; min-height: 0; }
.so-tete { position: sticky; top: 0; z-index: 5; background: #fff; padding: 16px 16px 10px; border-bottom: 1px solid ${C.filet}; }
.so-carte { position: relative; min-height: 0; }
.so-rentrer { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 54px; padding: 8px 16px; border: 0; border-radius: 11px; background: ${C.marque}; color: #fff; font: 700 15.5px 'IBM Plex Sans', sans-serif; cursor: pointer; text-align: left; transition: background-color .15s ease-out, transform .12s ease-out; }
.so-rentrer:active { transform: scale(.985); } .so-rentrer:disabled { opacity: .55; cursor: not-allowed; }
.so-yango { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; padding: 0 16px; border-radius: 10px; background: #ffdd00; color: #1c1a16; font-weight: 700; text-decoration: none; }
.so-vu { position: absolute; z-index: 610; left: 12px; right: 12px; bottom: 22px; max-width: 430px; margin: 0 auto; background: #fff; border-radius: 14px; padding: 14px; box-shadow: 0 8px 28px rgba(20,27,51,.3); max-height: 70%; overflow-y: auto; }
.so-fiche { padding: 16px; border-bottom: 1px solid ${C.filet}; background: ${C.fond}; }
@media (hover: hover) and (pointer: fine) { .so-rentrer:not(:disabled):hover { background: #28336f; } }
@media (max-width: 1099px) { .so { grid-template-columns: 340px minmax(0, 1fr); } }
@media (max-width: 899px) {
  .so { display: flex; flex-direction: column; height: auto; }
  .so-carte { order: -1; height: 46dvh; min-height: 280px; flex-shrink: 0; }
  .so-liste { overflow: visible; border-right: 0; }
  .so-tete { position: static; }
}
`

// Au doigt on touche rarement un point de 6 pixels au pixel près : le lieu le plus proche à moins de 24 pixels est celui qu'on voulait
function Vue({ cadre, sel, onPoint, lieux, onRegarder }) {
  const map = useMap(), attente = useRef(null)
  useEffect(() => () => clearTimeout(attente.current), [])
  useEffect(() => { if (cadre?.length > 1) map.fitBounds(L.latLngBounds(cadre), { padding: [46, 46], maxZoom: 17 }); else if (cadre?.length) map.setView(cadre[0], 14) }, [cadre, map])
  useEffect(() => { if (sel && !map.getBounds().contains(sel)) map.panTo(sel) }, [sel, map])
  useMapEvents({ moveend: () => { clearTimeout(attente.current); attente.current = setTimeout(() => { const c = map.getCenter(); if (map.getZoom() >= 9) onRegarder([c.lat, c.lng]) }, 500) }, click: e => {
    let pres = null, d = 24
    for (const l of lieux) { const x = map.latLngToContainerPoint([l.latitude, l.longitude]).distanceTo(e.containerPoint); if (x < d) { d = x; pres = l } }
    onPoint(pres, [+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)])
  } })
  return null
}

export default function Sorties() {
  const naviguer = useNavigate(), etroit = useEtroit(899)
  const [data, setData] = useState(null), [erreur, setErreur] = useState('')
  const [moi, setMoi] = useState(null), [cherche, setCherche] = useState(false)
  const [gps, setGps] = useState(''), [centre, setCentre] = useState(null)   // raison de l'échec ; carte à centrer sur moi
  const [filtre, setFiltre] = useState({ q: '', cat: '' }), [max, setMax] = useState(40)
  const [dest, setDest] = useState(null), [route, setRoute] = useState(null), [nav, setNav] = useState(null)
  const [proches, setProches] = useState({ lieux: [], etat: '' }), [zone, setZone] = useState('moi')   // lieux autour de moi ; liste autour de « moi » ou de la « guest »
  const [edition, setEdition] = useState(null), [maj, setMaj] = useState(false), [yangoVu, setYangoVu] = useState(() => !!lire(CLE_YANGO))
  const haut = useRef(null), champ = useRef(null), liste = useRef(null)
  const [panneRoute, setPanneRoute] = useState(false)
  const [vu, setVu] = useState(null), [ouvreYango, setOuvreYango] = useState(false), [repliYango, setRepliYango] = useState('')   // lieu consulté sur la carte (sans calculer de trajet)
  const [ecran, setEcran] = useState(false), [recents, setRecents] = useState(() => lire(CLE_RECENTS) || [])   // derniers lieux choisis, sur ce téléphone seulement

  const charger = useCallback(() => S.list().then(r => {
    setData(r.data); setErreur('')
    if (r.data.guest_houses?.length) ecrire(CLE_MAISONS, r.data.guest_houses)   // pour pouvoir rentrer même sans réseau
  }).catch(e => { setErreur(e?.response ? messageErreur(e) : 'Pas de réseau : la liste des lieux est indisponible, mais vous pouvez rentrer à la Guest House.'); setData(d => d || { guest_houses: e?.response ? [] : lire(CLE_MAISONS) || [], categories: [], lieux: [] }) }), [])
  // La position est demandée dès l'ouverture. En cas d'échec, la raison et la marche à suivre RESTENT affichées.
  const localiser = useCallback(async (centrer = false) => {
    setCherche(true)
    const r = await demanderPosition({ timeout: 12000, maximumAge: 15000 })
    setCherche(false)
    if (!r.ok) { setGps(r.code === 'non_securise' || r.code === 'absent' ? verifierEnvironnement()?.message : r.code === 'refuse' ? messageLocalisationRefusee() : erreurGps(r.code)); return null }
    const p = [r.coords.latitude, r.coords.longitude]
    setGps(''); setMoi(p)
    if (centrer) setCentre([p])
    return p
  }, [])
  useEffect(() => {
    charger(); localiser()
  }, [charger, localiser])

  // Plusieurs Guest Houses possibles : celle où la personne loge, sinon celle qu'elle a choisie, sinon la seule. Jamais devinée.
  const [maisonId, setMaisonId] = useState(() => lire(CLE_MAISON))
  const maisons = data?.guest_houses || [], g = maisons.find(m => m.id === maisonId) || maisons.find(m => m.mienne) || (maisons.length === 1 ? maisons[0] : null)
  const choisirMaison = m => { setMaisonId(m.id); ecrire(CLE_MAISON, m.id); setDest(null); setRoute(null) }
  const guest = useMemo(() => (g ? [g.latitude, g.longitude] : null), [g])
  // Tout part de la personne. La Guest House ne sert que pour « Rentrer », et pour préparer une sortie depuis elle quand on est loin
  const loin = !!(moi && guest && distanceM(moi, guest) > 25000), prepare = loin && zone === 'guest'
  const base = prepare || !moi ? guest : moi
  const autour = useCallback(async p => {
    setProches(x => ({ ...x, etat: 'recherche' }))
    for (let i = 0; i < 5; i++) {
      try {
        const r = (await S.autour(p)).data
        setProches({ lieux: r.lieux, etat: r.etat === 'en_cours' ? 'recherche' : r.etat })
        if (r.etat !== 'en_cours') return
      } catch { setProches(x => ({ ...x, etat: 'panne' })); return }
      await new Promise(f => setTimeout(f, 6000))
    }
    setProches(x => ({ ...x, etat: 'panne' }))
  }, [])
  const zoneMoi = moi && data ? moi.map(x => x.toFixed(1)).join() : ''
  useEffect(() => { if (zoneMoi) autour(moi) }, [zoneMoi])   // eslint-disable-line react-hooks/exhaustive-deps
  const recharger = () => { charger(); if (zoneMoi) autour(moi) }
  // Recherche dans tout le pays, en plus des lieux déjà affichés : depuis le camp, « Cocody » doit être trouvé
  const [trouves, setTrouves] = useState({ q: '', lieux: [] }), mot = filtre.q.trim()
  useEffect(() => {
    if (mot.length < 2) return
    let vivant = true
    const t = setTimeout(() => S.chercher(mot, base).then(r => vivant && setTrouves({ q: mot, lieux: r.data.lieux })).catch(() => vivant && setTrouves({ q: mot, lieux: [] })), 300)
    return () => { vivant = false; clearTimeout(t) }
  }, [mot])   // eslint-disable-line react-hooks/exhaustive-deps
  const attend = mot.length >= 2 && trouves.q !== mot
  const tous = useMemo(() => [...new Map([...(mot ? trouves.lieux : []), ...proches.lieux, ...(data?.lieux || [])].map(l => [l.id, l])).values()], [data, proches, trouves, mot])
  const ids = useMemo(() => new Set(proches.lieux.map(l => l.id)), [proches])
  const lieux = useMemo(() => trier(loin && !mot ? tous.filter(l => (!prepare && ids.has(l.id)) || distanceM(base, [l.latitude, l.longitude]) < 40000) : tous, filtre, base, guest, maisons, trouves.q === mot ? trouves.lieux : []), [tous, trouves, mot, filtre, base, guest, loin, prepare, ids, data])   // eslint-disable-line react-hooks/exhaustive-deps
  const categories = [['', 'Tout'], ...(tous.some(l => l.recommande) ? [['recommande', 'Recommandés']] : []), ...(data?.categories || []).filter(c => c.code !== 'quartier' && tous.some(l => l.categorie === c.code)).map(c => [c.code, c.libelle])]
  const eloignes = !mot && !!moi && !prepare && lieux.length > 0 && !lieux.some(l => l.droit < 20000)
  const vide = attend ? 'Recherche…' : proches.etat === 'recherche' && !prepare ? 'Recherche des lieux autour de vous…' : filtre.q || filtre.cat ? 'Aucun lieu trouvé. Essayez un autre mot, ou touchez la carte.' : "Aucun lieu connu ici. Touchez la carte à l'endroit où vous allez."
  const libelle = c => data?.categories.find(x => x.code === c)?.libelle || ''
  const cadre = useMemo(() => centre || (route ? route.trace : base ? [base] : null), [centre, route, base])

  const choisir = useCallback(async (d, partir = false) => {
    setVu(null); setRepliYango(''); setDest(d); setRoute(null); setCentre(null); setEcran(false); setPanneRoute(false)
    if (d.id) setRecents(x => { const l = [d.id, ...x.filter(i => i !== d.id)].slice(0, 5); ecrire(CLE_RECENTS, l); return l })
    if (etroit) haut.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); else liste.current?.scrollTo({ top: 0, behavior: 'smooth' })
    let de = prepare && !d.guest ? guest : moi
    if (partir || d.guest) de = (await localiser()) || moi
    de = de || (d.guest ? null : guest)
    if (!de) return null
    try {
      const r = await trouverItineraire(de, [d.latitude, d.longitude])
      setRoute({ ...r, depuisGuest: de === guest }); return { r, de }
    } catch { setPanneRoute(true); return { r: null, de } }
  }, [moi, guest, prepare, localiser, etroit])
  // Toucher un lieu (carte, liste, recherche) ouvre sa fiche ; SEUL « Y aller » calcule un trajet (Edgar, 23/12/2026)
  const consulter = l => { setVu(l); setRepliYango(''); setEcran(false); setCentre([[l.latitude, l.longitude]]); if (etroit) haut.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
  // Carte : TOUS les lieux connus, là où l'on regarde (la liste, elle, reste triée depuis la personne). Déplacer la carte charge la zone affichée
  const [ailleurs, setAilleurs] = useState([]), zones = useRef([])
  const surCarte = useMemo(() => [...new Map([...ailleurs, ...tous].map(l => [l.id, l])).values()], [ailleurs, tous])
  const points = useMemo(() => trier(surCarte, filtre, base, guest, maisons, trouves.q === mot ? trouves.lieux : []).filter(l => l.categorie !== 'quartier'), [surCarte, trouves, mot, filtre, base, guest, data])   // eslint-disable-line react-hooks/exhaustive-deps
  const regarder = useCallback(p => {
    const connus = [...zones.current, ...(moi ? [moi] : []), ...maisons.map(m => [m.latitude, m.longitude])]
    if (connus.some(c => distanceM(c, p) < 9000)) return
    zones.current.push(p)
    S.autour(p.map(x => +x.toFixed(2))).then(r => setAilleurs(x => [...x, ...r.data.lieux])).catch(() => { zones.current = zones.current.filter(c => c !== p) })
  }, [moi, data])   // eslint-disable-line react-hooks/exhaustive-deps
  const rentrer = depuis => { if (depuis) setMoi(depuis); setNav(null); choisir({ guest: true, nom: g.nom, latitude: g.latitude, longitude: g.longitude }) }
  const demarrer = async () => {
    debloquerVoix()   // l'iPhone n'autorise la voix qu'après un geste
    const p = await localiser()
    setNav({ depart: p, route: p && moi && route && !route.depuisGuest && distanceM(p, moi) < 60 ? route : null })
  }
  const actualiser = async () => {
    setMaj(true)
    try {
      const r = await mettreAJourLieux(S)
      if (r.lieux) toast.success(`${r.lieux} lieux lus autour de la Guest House.`)
      else if (r.muettes.length) toast.warning(`OpenStreetMap ne répond pas en ce moment, ni à notre serveur ni à ce téléphone. Les ${data.lieux.length} lieux déjà connus restent disponibles, et un nouvel essai se fait tout seul chaque heure.`, 12000)
      else toast.success('Aucun nouveau lieu.')
      await charger()
    } catch (e) { toast.error(messageErreur(e)) }
    setMaj(false)
  }
  const masquer = async l => {
    if (!(await confirmDialog(`Retirer « ${l.nom} » de la liste des résidents ?`))) return
    try { await S.delete(l.id); setDest(null); setRoute(null); recharger() } catch (e) { toast.error(messageErreur(e)) }
  }
  const yango = (de, vers = dest) => {
    const url = lienYango(de || (prepare && !vers.guest ? null : moi), [vers.latitude, vers.longitude]), direct = lienYangoDirect(url, navigator.userAgent, natif())
    return { ...(direct === url ? dehors(url) : { href: direct }), onClick: () => {
      setOuvreYango(true); setRepliYango('')
      // Toujours sur cette page après 3 s : l'application n'est sans doute pas installée, on propose le lien habituel
      setTimeout(() => { setOuvreYango(false); if (direct.startsWith('yandexyango') && document.visibilityState === 'visible') setRepliYango(url) }, 3000)
    } }
  }
  // La connexion au service de Yango est préparée dès qu'un lieu est affiché : le lien s'ouvre plus vite
  const pretYango = !!(dest || vu)
  useEffect(() => { if (!pretYango || document.querySelector('link[data-yango]')) return; const l = Object.assign(document.createElement('link'), { rel: 'preconnect', href: 'https://yango.go.link' }); l.dataset.yango = '1'; document.head.appendChild(l) }, [pretYango])
  const magasin = /iphone|ipad|ipod/i.test(navigator.userAgent) ? [['App Store', YANGO.ios]] : /android/i.test(navigator.userAgent) ? [['Google Play', YANGO.android]] : [['Android', YANGO.android], ['iPhone', YANGO.ios]]

  if (!data) return <div role="status" style={{ padding: 32, color: C.doux }}>Chargement…</div>
  return (
    <div className="ghx so">
      <style>{STYLE_GH + STYLE_RECHERCHE + STYLE}</style>
      <section className="so-liste" aria-label="Lieux" ref={liste}>
        <div style={{ padding: 16, display: 'grid', gap: 10, borderBottom: `1px solid ${C.filet}` }}>
          <h1 className={etroit ? 'lecteur-ecran' : undefined}>Sorties en ville</h1>
          {erreur && <div role="alert" style={{ background: C.ambreClair, color: C.ambre, borderRadius: 9, padding: '10px 12px', fontSize: 14 }}>{erreur}</div>}
          {g ? <button type="button" className="so-rentrer" onClick={() => rentrer()} disabled={cherche}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#f2b01e" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 11.5L12 4l8.5 7.5M6 9.8V20h12V9.8M10 20v-5.5h4V20" /></svg>
            <span style={{ flex: 1, minWidth: 0 }}><span>{g.hotel ? 'Rentrer à mon hôtel' : 'Rentrer à la Guest House'}</span>{maisons.length > 1 && <span style={{ display: 'block', fontWeight: 500, fontSize: 13.5, overflowWrap: 'anywhere' }}>{g.nom}</span>}</span>{moi && <span className="ghx-num" style={{ fontWeight: 500, fontSize: 14 }}>{texteKm(distanceM(moi, guest))}</span>}</button>
            : !erreur && data.admin && !maisons.length && <div className="ghx-doux" style={{ display: 'flex', gap: '4px 10px', alignItems: 'center', flexWrap: 'wrap' }}><span style={{ flex: '1 1 180px' }}>Pour ajouter le bouton « Rentrer à la Guest House », placez-la sur la carte.</span><Btn petit onClick={() => naviguer('/parametrage?onglet=gh-admin')}>Placer</Btn></div>}
          {maisons.length > 1 && <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 600, color: C.texte }}>{g ? 'Ma Guest House' : 'Dans quelle Guest House logez-vous ?'}
            <select className="ghx-in" value={g?.id || ''} onChange={e => choisirMaison(maisons.find(m => m.id === Number(e.target.value)))}>{!g && <option value="">Choisir…</option>}{maisons.map(m => <option key={m.id} value={m.id}>{m.nom}</option>)}</select></label>}
          {moi && !dest && <a className="ghx-btn" {...dehors(lienWhatsApp([getLangue() === 'en' ? 'My location:' : 'Ma position :'], moi))} style={{ minHeight: 44, color: '#0b7a3b' }}>Envoyer ma position sur WhatsApp</a>}
          <div aria-live="polite">{cherche && !moi ? <div className="ghx-doux">Recherche de votre position…</div>
            : gps ? <div style={{ background: C.ambreClair, borderRadius: 10, padding: '11px 14px', color: C.texte, fontSize: 14 }}><b style={{ color: C.ambre, display: 'block' }}>Votre position n'est pas connue</b><span>{gps}</span>
              <div style={{ marginTop: 9 }}><Btn petit onClick={() => localiser(true)} disabled={cherche}>Réessayer</Btn></div></div>
              : loin ? <div role="group" aria-label="Lieux affichés" style={{ display: 'flex', gap: 6 }}>{[['moi', 'Autour de moi'], ['guest', 'Autour de la Guest House']].map(([k, l]) => <Btn key={k} petit aria-pressed={zone === k} onClick={() => { setZone(k); setCentre(null); setDest(null); setRoute(null) }} style={{ flex: 1, padding: '0 8px' }}>{l}</Btn>)}</div> : null}</div>
        </div>

        {dest && (
          <div className="so-fiche" aria-live="polite">
            <div style={{ display: 'flex', gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}><h2 style={{ fontSize: 18, overflowWrap: 'anywhere' }}>{dest.nom}</h2>
                <div className="ghx-doux" style={{ marginTop: 2 }}>{dest.guest ? 'Votre résidence' : dest.id ? [libelle(dest.categorie), dest.adresse].filter(Boolean).join(' · ') : 'Endroit choisi sur la carte'}</div></div>
              <button type="button" className="ghx-btn" data-petit aria-label="Fermer" onClick={() => { setDest(null); setRoute(null) }} style={{ width: 40, padding: 0 }}><Ico n="fermer" /></button>
            </div>
            {dest.note && <p style={{ margin: '8px 0 0', color: C.texte }}>« {dest.note} »</p>}
            <div className="ghx-num" style={{ margin: '12px 0', display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
              {route ? <><b style={{ fontSize: 24 }}>{texteKm(route.distance_m)}</b>{route.duree_s != null && <b style={{ fontSize: 18 }}>{texteMin(route.duree_s)}</b>}
                <span className="ghx-doux">en voiture, hors trafic</span>
                <span className="ghx-doux">{route.depuisGuest ? 'depuis la Guest House' : 'depuis votre position'}</span></>
                : panneRoute ? <span style={{ color: C.texte }}><span>L'itinéraire n'a pas pu être calculé. Vérifiez votre connexion.</span> <Btn petit onClick={() => choisir(dest)}>Réessayer</Btn></span> : <span className="ghx-doux">{cherche ? 'Recherche de votre position…' : !moi && (dest.guest || !guest) ? 'Autorisez la localisation pour connaître le chemin.' : "Calcul de l'itinéraire…"}</span>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <Btn genre="plein" onClick={demarrer} disabled={cherche} style={{ minHeight: 48 }}>Démarrer</Btn>
              <a className="so-yango" {...yango()}>{ouvreYango ? 'Ouverture de Yango…' : 'Commander un Yango'}</a>
            </div>
            <div style={{ display: 'flex', gap: '4px 14px', flexWrap: 'wrap', marginTop: 10, fontSize: 13.5 }}>
              <a {...dehors(lienWhatsApp([dest.id || dest.guest ? dest.nom : '', dest.adresse], [dest.latitude, dest.longitude]))} style={{ color: '#0b7a3b', fontWeight: 600, padding: '8px 0' }}>Envoyer sur WhatsApp</a>
              {dest.telephone && <a href={`tel:${dest.telephone.split(';')[0].replace(/[^+\d]/g, '')}`} style={{ color: C.marque, fontWeight: 600, padding: '8px 0' }}>Appeler</a>}
              {autresApplis(moi, [dest.latitude, dest.longitude]).map(([n, u]) => <a key={n} {...dehors(u)} style={{ color: C.marque, padding: '8px 0' }}>{n}</a>)}
              {data.admin && dest.id && <><button type="button" className="ghx-btn" data-petit data-genre="lien" onClick={() => setEdition(dest)}>Modifier</button><button type="button" className="ghx-btn" data-petit data-genre="lien" style={{ color: C.rouge }} onClick={() => masquer(dest)}>Retirer</button></>}
              {data.admin && !dest.id && !dest.guest && <button type="button" className="ghx-btn" data-petit data-genre="lien" onClick={() => setEdition({ ...dest, nom: '', categorie: 'restaurant' })}>Ajouter ce lieu à la liste</button>}
            </div>
            {repliYango && <a className="ghx-btn" {...dehors(repliYango)} style={{ marginTop: 8, minHeight: 44 }}>Yango ne s'est pas ouvert ? Passer par le site</a>}
            <div style={{ marginTop: 6, fontSize: 13.5, color: C.texte }}><span>Yango n'est pas installé ?</span> {magasin.map(([n, u]) => <a key={n} {...dehors(u)} style={{ color: C.marque, fontWeight: 600, marginLeft: 8, padding: '6px 0', display: 'inline-block' }}>{n}</a>)}</div>
            {dest.horaires && <div className="ghx-doux" style={{ marginTop: 6 }}><span>Horaires publiés</span> : {dest.horaires}</div>}
          </div>
        )}

        <div className="so-tete">
          {!etroit && <Champ ref={champ} q={filtre.q} onQ={q => { setFiltre({ ...filtre, q }); setMax(40) }} />}
          <Categories liste={categories} cat={filtre.cat} onCat={cat => { setFiltre({ ...filtre, cat }); setMax(40) }} />
        </div>
        {!yangoVu && !dest && <div style={{ padding: '12px 16px', borderBottom: `1px solid ${C.filet}`, display: 'flex', gap: '8px 12px', alignItems: 'center', flexWrap: 'wrap', background: '#fffbe6' }}>
          <div style={{ flex: '1 1 200px', fontSize: 14 }}><b>Installez Yango avant votre première sortie.</b><div style={{ color: C.texte }}>L'application permet de commander une course en ville.</div></div>
          {magasin.map(([n, u]) => <a key={n} className="so-yango" style={{ minHeight: 44, fontSize: 14 }} {...dehors(u)}>{n}</a>)}
          <button type="button" className="ghx-btn" data-petit onClick={() => { ecrire(CLE_YANGO, 1); setYangoVu(true) }}>C'est fait</button></div>}

        {eloignes && <div style={{ padding: '14px 16px', color: C.texte }}>Aucun lieu connu à moins de 20 km. Voici les plus proches.</div>}
        {lieux.slice(0, max).map(l => <LigneLieu key={l.id} l={l} q={filtre.q} libelle={libelle} actif={(vu || dest)?.id === l.id} onClick={() => consulter(l)} />)}
        {proches.etat === 'recherche' && !prepare && <div role="status" style={{ padding: '20px 16px', textAlign: 'center', color: C.doux }}>Recherche des lieux autour de vous…</div>}
        {proches.etat === 'panne' && !prepare && !lieux.length && <div style={{ padding: '20px 16px', textAlign: 'center', color: C.texte }}><div style={{ marginBottom: 10 }}>La liste des lieux n'a pas pu être chargée. Vous pouvez toucher la carte à l'endroit où vous allez.</div><Btn petit onClick={() => autour(moi)}>Réessayer</Btn></div>}
        {!lieux.length && !['recherche', 'panne'].includes(proches.etat) && (moi || g || mot) && <div style={{ padding: 28, textAlign: 'center', color: C.doux }}>{vide}</div>}
        {lieux.length > max && <div style={{ padding: 16, textAlign: 'center' }}><Btn onClick={() => setMax(m => m + 40)}>Voir plus de lieux</Btn></div>}
        <div className="ghx-doux" style={{ padding: '14px 16px 24px', fontSize: 12.5, marginTop: 'auto' }}>
          {data.admin && g && <div style={{ marginBottom: 10 }}><Btn petit onClick={actualiser} disabled={maj}>{maj ? 'Mise à jour en cours…' : 'Mettre à jour les lieux'}</Btn></div>}
          <span>Lieux et itinéraires : Overture Maps, © contributeurs OpenStreetMap, OSRM. Vérifiez les horaires avant de vous déplacer.</span></div>
      </section>

      <section className="so-carte" aria-label="Carte" ref={haut}>
        <MapSafe libelle="La carte des sorties">
          <MapContainer center={base || [5.354, -4.002]} zoom={13} zoomControl={!etroit} preferCanvas style={{ height: '100%', width: '100%' }}>
            <TileLayer url={TUILES_RUES} maxZoom={19} attribution="Esri, © OpenStreetMap" />
            <PointsLieux lieux={points} vu={vu?.id} onVoir={setVu} />
            {route && <><Polyline positions={route.trace} pathOptions={{ color: '#fff', weight: 9, opacity: .9 }} /><Polyline positions={route.trace} pathOptions={{ color: '#33408b', weight: 5}} /></>}
            {maisons.map(m => <Marker key={`m${m.id}`} title={m.nom} position={[m.latitude, m.longitude]} icon={pointArrivee(true)} opacity={!g || m.id === g.id ? 1 : .55} eventHandlers={{ click: () => setVu({ guest: true, nom: m.nom, latitude: m.latitude, longitude: m.longitude }) }}><Tooltip direction="top" offset={[0, -42]}>{m.nom}</Tooltip></Marker>)}
            {dest && !dest.guest && <Marker position={[dest.latitude, dest.longitude]} title={dest.nom} icon={pointArrivee(false)} />}
            {moi && <Marker position={moi} icon={iconeMoi} title="Ma position" />}
            <Vue cadre={cadre} sel={dest && !route ? [dest.latitude, dest.longitude] : null} lieux={points} onRegarder={regarder} onPoint={(l, p) => setVu(l || (vu ? null : { nom: 'Point sur la carte', latitude: p[0], longitude: p[1] }))} />
            {vu && !vu.id && !vu.guest && <CircleMarker center={[vu.latitude, vu.longitude]} radius={9} pathOptions={{ color: '#fff', weight: 2, fillColor: '#33408b', fillOpacity: 1 }} />}
          </MapContainer>
        </MapSafe>
        {etroit && <button type="button" className="rs-barre rs-flotte" onClick={() => setEcran(true)}><span style={{ color: C.marque, display: 'flex' }}><IcoLieu n="chercher" t={21} /></span><span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: dest || filtre.q ? C.encre : C.doux }}>{dest?.nom || filtre.q || 'Où allez-vous ?'}</span></button>}
        {vu && <div role="dialog" aria-label={vu.nom} className="so-vu">
          <div style={{ display: 'flex', gap: 10 }}><div style={{ flex: 1, minWidth: 0 }}><h2 style={{ fontSize: 16.5, overflowWrap: 'anywhere' }}>{vu.nom}</h2><div className="ghx-doux" style={{ overflowWrap: 'anywhere' }}>{vu.guest ? 'Guest House' : vu.id ? [libelle(vu.categorie), vu.adresse].filter(Boolean).join(' · ') : 'Endroit choisi sur la carte'}</div></div>
            <button type="button" className="ghx-btn" data-petit aria-label="Fermer" onClick={() => setVu(null)} style={{ width: 40, padding: 0, flexShrink: 0 }}><Ico n="fermer" /></button></div>
          {vu.note && <div style={{ color: C.texte, marginTop: 6 }}>« {vu.note} »</div>}
          <div style={{ display: 'flex', gap: '2px 14px', flexWrap: 'wrap', marginTop: 6, fontSize: 13.5, color: C.texte }}>{base && <span className="ghx-num"><b>{texteKm(distanceM(base, [vu.latitude, vu.longitude]))}</b> <span>à vol d'oiseau</span></span>}{vu.horaires && <span><span>Horaires publiés</span> : {vu.horaires}</span>}</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}><Btn genre="plein" onClick={() => choisir(vu)} style={{ flex: '1 1 110px', minHeight: 44 }}>Y aller</Btn><a className="so-yango" style={{ flex: '1 1 90px', minHeight: 44 }} {...yango(null, vu)}>{ouvreYango ? 'Ouverture…' : 'Yango'}</a>{vu.telephone && <a className="ghx-btn" style={{ minHeight: 44 }} href={`tel:${vu.telephone.split(';')[0].replace(/[^+\d]/g, '')}`}>Appeler</a>}</div>
          {repliYango && <a className="ghx-btn" {...dehors(repliYango)} style={{ marginTop: 8, minHeight: 44, width: '100%' }}>Yango ne s'est pas ouvert ? Passer par le site</a>}
        </div>}
        {!vu && <button type="button" className="ghx-btn" onClick={() => localiser(true)} disabled={cherche} style={{ position: 'absolute', zIndex: 600, right: 12, bottom: 22, boxShadow: '0 3px 12px rgba(20,27,51,.22)' }}>{cherche ? 'Recherche…' : 'Ma position'}</button>}
      </section>

      {nav && dest && <NavigationSortie key={`${dest.latitude},${dest.longitude}`} depart={nav.depart} dest={dest} routeInitiale={nav.route} yango={yango} onRentrer={g ? rentrer : null} onFermer={() => setNav(null)} />}
      {ecran && <EcranRecherche {...{ filtre, setFiltre, categories, lieux, libelle, vide, eloignes }} recents={recents.map(i => surCarte.find(l => l.id === i && l.actif)).filter(Boolean)} onChoisir={consulter} onFermer={() => setEcran(false)} />}
      {edition && <Edition initial={edition} categories={data.categories.filter(c => c.code !== 'quartier')} onClose={() => setEdition(null)} onFait={l => { setEdition(null); setDest(l); recharger() }} />}
    </div>
  )
}

function Edition({ initial, categories, onClose, onFait }) {
  const [f, setF] = useState({ adresse: '', telephone: '', horaires: '', note: '', recommande: false, ...initial }), [occupe, setOccupe] = useState(false)
  const maj = k => e => setF({ ...f, [k]: e.target.value })
  const enregistrer = async () => {
    setOccupe(true)
    const d = Object.fromEntries(['nom', 'categorie', 'latitude', 'longitude', 'adresse', 'telephone', 'horaires', 'note', 'recommande'].map(k => [k, f[k]]))
    try { const r = f.id ? await S.update(f.id, d) : await S.create(d); toast.success('Lieu enregistré.'); onFait(r.data) } catch (e) { toast.error(messageErreur(e)); setOccupe(false) }
  }
  return (
    <Fenetre titre={f.id ? 'Modifier le lieu' : 'Ajouter un lieu'} onClose={onClose} pied={<Btn genre="plein" disabled={occupe || !f.nom.trim()} onClick={enregistrer} style={{ flex: 1 }}>Enregistrer</Btn>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <ChampForm label="Nom"><input data-focus className="ghx-in" value={f.nom} onChange={maj('nom')} /></ChampForm>
        <ChampForm label="Catégorie"><select className="ghx-in" value={f.categorie} onChange={maj('categorie')}>{categories.map(c => <option key={c.code} value={c.code}>{c.libelle}</option>)}</select></ChampForm>
        <ChampForm label="Adresse (facultatif)"><input className="ghx-in" value={f.adresse} onChange={maj('adresse')} /></ChampForm>
        <ChampForm label="Téléphone (facultatif)"><input type="tel" className="ghx-in" value={f.telephone} onChange={maj('telephone')} /></ChampForm>
        <ChampForm label="Horaires (facultatif)"><input className="ghx-in" value={f.horaires} onChange={maj('horaires')} /></ChampForm>
        <ChampForm label="Conseil aux résidents (facultatif)"><textarea className="ghx-in" rows={2} maxLength={250} value={f.note} onChange={maj('note')} /></ChampForm>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44 }}><input type="checkbox" checked={f.recommande} onChange={e => setF({ ...f, recommande: e.target.checked })} style={{ width: 18, height: 18, accentColor: C.marque }} />Recommandé par la Guest House</label>
      </div>
    </Fenetre>
  )
}
