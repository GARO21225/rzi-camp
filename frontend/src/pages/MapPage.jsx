
import MapSafe from '../components/MapSafe'
import React, { useEffect, useState, useCallback, useRef } from 'react'
import { MapContainer, TileLayer, GeoJSON, useMap, Marker, Polyline, Polygon, Tooltip, Popup, Circle, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { esc } from '../utils/html'
import { batiments, pointsInteret as poiAPI, cheminsCirculation as cheminAPI, parametres as paramAPI, guesthouseAPI } from '../api'
import { useNavigate } from 'react-router-dom'
import { accesGuestHouse } from '../constants/roleNav'
import { useStore } from '../store'
import { toast, confirmDialog } from '../toast'
import { useIsMobile } from '../hooks/useIsMobile'
import { API_BASE } from '../api'
import iconeMarqueur2x from 'leaflet/dist/images/marker-icon-2x.png'
import iconeMarqueur from 'leaflet/dist/images/marker-icon.png'
import ombreMarqueur from 'leaflet/dist/images/marker-shadow.png'

delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl:iconeMarqueur2x,
  iconUrl:iconeMarqueur,
  shadowUrl:ombreMarqueur
})

const TILES = [
  { id:'osm',   label:'🗺️ OSM',      url:'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png' },
  { id:'light', label:'☀️ Clair',     url:'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png' },
  { id:'dark',  label:'🌑 Sombre',    url:'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', filtreCSS:'invert(1) hue-rotate(180deg) brightness(0.95) contrast(0.9)' },
  { id:'sat', label:'🛰️ Satellite', url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' },
]

const sColor = s => ({ Libre:'var(--rzc-green)', 'Occupé':'var(--rzc-red)', 'Réservé':'var(--rzc-blue)', Maintenance:'var(--rzc-ore-gold)' }[s]||'#888')

// ── Points d'intérêt : icône + couleur par catégorie ──
const POI_STYLE = {
  restaurant:       { icon:'🍽️', color:'#ea580c' },
  bar:              { icon:'🍺', color:'#d97706' },
  sport:            { icon:'🏋️', color:'#16a34a' },
  terrain_sport:    { icon:'🏟️', color:'#15803d' },
  rampe:            { icon:'🚁', color:'#0ea5e9' },
  securite:         { icon:'🛡️', color:'#dc2626' },
  guerite:          { icon:'💂', color:'#b91c1c' },
  infirmerie:       { icon:'⚕️', color:'#e11d48' },
  parking:          { icon:'🅿️', color:'#475569' },
  bureau:           { icon:'🏢', color:'#0f2a5c' },
  communautaire:    { icon:'🏢', color:'#1e40af' },
  accueil:          { icon:'🛎️', color:'#0369a1' },
  reunion:          { icon:'🗣️', color:'#7c3aed' },
  serveur:          { icon:'🖥️', color:'#334155' },
  ats:              { icon:'🏢', color:'#1e3a8a' },
  toilette:         { icon:'🚽', color:'#0891b2' },
  toilette_commune: { icon:'🚻', color:'#0e7490' },
  loisirs:          { icon:'🎮', color:'#7c3aed' },
  autre:            { icon:'📍', color:'#64748b' },
}
const POI_CATEGORIES = [
  ['restaurant','🍽️ Restaurant'],['bar','🍺 Bar & Boutique'],['sport','🏋️ Salle de sport'],
  ['terrain_sport','🏟️ Terrain de sport'],['rampe','🚁 Rampe / Héliport'],['securite','🛡️ Sécurité'],
  ['guerite','💂 Guérite'],['infirmerie','⚕️ Infirmerie'],['parking','🅿️ Parking'],
  ['bureau','🏢 Bureau / Administration'],['communautaire','🏢 Bureau communautaire'],
  ['accueil',"🛎️ Bureau d'accueil"],['reunion','🗣️ Salle de réunion'],['serveur','🖥️ Salle serveur'],
  ['ats','🏢 Bureau ATS'],['toilette','🚽 Toilette'],['toilette_commune','🚻 Toilette commune'],
  ['loisirs','🎮 Loisirs'],['autre','📍 Autre'],
]

// ── Réseau de circulation piéton : style par type ──
const CHEMIN_STYLE = {
  rampe:      { color:'#0ea5e9', dash:null,      label:'🛤️ Rampe' },
  galerie:    { color:'#7c3aed', dash:'10,6',    label:'🏛️ Galerie couverte' },
  dallette:   { color:'#64748b', dash:'2,6',     label:'🧱 Dallettes' },
  escalier:   { color:'#1f2937', dash:'3,5',     label:'🪜 Escalier' },
  chemin:     { color:'#c084fc', dash:null,      label:'🚶 Chemin (foot-path)' },
  passerelle: { color:'#0891b2', dash:'8,4',     label:'🌉 Passerelle' },
  voirie:     { color:'#78716c', dash:null,      label:'🛣️ Voirie' },
  talus:      { color:'#92400e', dash:'3,3',     label:'⛰️ Talus en pierre' },
  cloture:    { color:'#ea580c', dash:null,      label:'🚧 Clôture (délimitation)' },
  autre:      { color:'#94a3b8', dash:'6,4',     label:'➰ Autre' },
}
const CHEMIN_TYPES = [
  ['rampe','🛤️ Rampe'],['galerie','🏛️ Galerie couverte'],['dallette','🧱 Dallettes / passerelle'],
  ['escalier','🪜 Escalier'],['chemin','🚶 Chemin praticable'],['passerelle','🌉 Passerelle'],
  ['voirie','🛣️ Voirie'],['talus','⛰️ Talus en pierre'],['cloture','🚧 Clôture'],['autre','➰ Autre'],
]

// ── Regroupement en 4 couches SIG (affichage/masquage) — miroir du
// regroupement fait côté backend (residences/sig_classification.py) ;
// une simple table d'affichage, aucune règle de classification ici.
const COUCHE_SIG = {
  // Infrastructures (PointInteret)
  restaurant:'infrastructures', bar:'infrastructures', sport:'infrastructures', terrain_sport:'infrastructures',
  securite:'infrastructures', guerite:'infrastructures', infirmerie:'infrastructures', parking:'infrastructures',
  bureau:'infrastructures', communautaire:'infrastructures', accueil:'infrastructures', reunion:'infrastructures',
  serveur:'infrastructures', ats:'infrastructures', toilette:'infrastructures', toilette_commune:'infrastructures',
  loisirs:'infrastructures', autre:'autre_sig',
  // Circulation / Aménagements (CheminCirculation)
  rampe:'circulation', galerie:'circulation', dallette:'circulation', escalier:'circulation',
  chemin:'circulation', passerelle:'circulation', voirie:'circulation',
  // Relief / Terrain & Sécurité / Délimitation (CheminCirculation)
  talus:'relief', cloture:'securite_delim',
}
const COUCHES_TOGGLE = [
  ['residences','🏠 Résidences'],['infrastructures','🏢 Infrastructures'],
  ['circulation','🚶 Circulation / Aménagements'],['relief','⛰️ Relief / Terrain'],
  ['securite_delim','🚧 Sécurité / Délimitation'],
]
const GROUPE_LABEL = {
  infrastructures:'Infrastructures', circulation:'Circulation / Aménagements',
  relief:'Relief / Terrain', securite_delim:'Sécurité / Délimitation', autre_sig:'Autre SIG (non classifié)',
}

function calcDist(a,b){return L.latLng(a).distanceTo(L.latLng(b))}
function distStr(d){return d>1000?`${(d/1000).toFixed(2)} km`:`${Math.round(d)} m`}
function calcBearing(p1,p2){
  const [la1,lo1]=[p1[0]*Math.PI/180,p1[1]*Math.PI/180]
  const [la2,lo2]=[p2[0]*Math.PI/180,p2[1]*Math.PI/180]
  const y=Math.sin(lo2-lo1)*Math.cos(la2)
  const x=Math.cos(la1)*Math.sin(la2)-Math.sin(la1)*Math.cos(la2)*Math.cos(lo2-lo1)
  const b=(Math.atan2(y,x)*180/Math.PI+360)%360
  return ['Nord','Nord-Est','Est','Sud-Est','Sud','Sud-Ouest','Ouest','Nord-Ouest'][Math.round(b/45)%8]
}

function centroidPositions(positions){
  let lat=0, lng=0
  for (const p of positions) { lat += p[0]; lng += p[1] }
  return [lat/positions.length, lng/positions.length]
}
// ── Talus (relief en pierre) : la source SIG ne donne qu'une polyligne
// nue - l'utilisateur demande explicitement de la "hachurer" pour que ça
// se lise comme un talus en pierre (rip-rap), pas comme un chemin. On
// calcule des petits traits perpendiculaires réguliers le long du tracé
// (même principe que l'effet "marches" des escaliers plus bas : un
// rendu géométrique dérivé des points existants, aucune donnée
// inventée).
function genererHachures(points, espacementM=6, longueurM=3.4){
  if (!points || points.length < 2) return []
  const segments = []
  const degParM = 1 / 111320
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i+1]
    const distSeg = calcDist(a, b)
    if (distSeg < 0.5) continue
    const nb = Math.max(1, Math.round(distSeg / espacementM))
    const dLat = b[0]-a[0], dLng = b[1]-a[1]
    const norme = Math.sqrt(dLat*dLat + dLng*dLng) || 1
    const px = -dLng/norme, py = dLat/norme
    const demiLong = longueurM * degParM / 2
    for (let k = 0; k <= nb; k++) {
      const t = k / nb
      const lat = a[0] + dLat*t, lng = a[1] + dLng*t
      segments.push([[lat+py*demiLong, lng+px*demiLong], [lat-py*demiLong, lng-px*demiLong]])
    }
  }
  return segments
}

function MapClickCapture({ active, onPick }) {
  useMapEvents({
    click(e) { if (active) onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) }
  })
  return null
}

function FitBounds({geojson}){
  const map=useMap()
  useEffect(()=>{if(geojson?.features?.length)try{map.fitBounds(L.geoJSON(geojson).getBounds(),{padding:[20,20]})}catch(e){}}, [geojson])
  return null
}

function NavLayer({userPos, route, target, targetName, departNom}){
  const map=useMap()
  useEffect(()=>{
    if(userPos&&target){
      map.fitBounds(L.latLngBounds([userPos,target]),{padding:[60,60]})
    }
  },[target])

  if(!userPos||!target) return null
  const d=calcDist(userPos,target), bear=calcBearing(userPos,target)

  const meIcon=L.divIcon({
    html:`<div style="width:18px;height:18px;background:#2563eb;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 3px rgba(37,99,235,.4)"></div>`,
    className:'',iconSize:[18,18],iconAnchor:[9,9]
  })
  const destIcon=L.divIcon({
    html:`<div style="background:#dc2626;color:#fff;border-radius:10px 10px 10px 2px;padding:4px 8px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.3)">📍 ${targetName}</div>`,
    className:'',iconAnchor:[0,28]
  })

  return (
    <>
      <Marker position={userPos} icon={meIcon}><Popup><b>{departNom?`🚩 Départ : ${departNom}`:'📍 Vous êtes ici'}</b><br/><span style={{fontSize:'12px'}}>→ {targetName}<br/>📏 {distStr(d)} · 🧭 {bear}</span></Popup></Marker>
      <Marker position={target} icon={destIcon}><Popup>
        <b style={{color:'#dc2626'}}>📍 {targetName}</b><br/>
        <span style={{fontSize:'12px'}}>📏 {distStr(d)}<br/>🧭 Direction {bear}</span><br/>
        <a href={`https://www.google.com/maps/dir/?api=1&origin=${userPos[0]},${userPos[1]}&destination=${target[0]},${target[1]}`}
          target="_blank" rel="noreferrer"
          style={{display:'inline-block',marginTop:6,background:'#4285f4',color:'var(--rzc-white)',padding:'5px 12px',borderRadius:6,textDecoration:'none',fontSize:12,fontWeight:600}}>
          📍 Ouvrir dans Google Maps
        </a>
      </Popup></Marker>
      {/* Route line with animated appearance */}
      <Polyline positions={route||[userPos,target]} color="#f0a500" weight={5} dashArray="14,8" opacity={0.9}/>
      {/* Animated direction indicator at midpoint */}
      {route&&route.map((pt,i)=>i>0&&i%3===0&&<Circle key={i} center={pt} radius={4} color="#f0a500" fillOpacity={0.5}/>)}
      <Circle center={userPos} radius={20} color="#2563eb" fillOpacity={0.15} weight={2}/>
    </>
  )
}

export default function MapPage() {
  const isMobile = useIsMobile()
  const [legendOpenMobile, setLegendOpenMobile] = useState(false)
  const [tilePickerOpenMobile, setTilePickerOpenMobile] = useState(false)
  const [geojson,setGeojson]=useState(null)
  const [geoKey,setGeoKey]=useState(0)
  const [stats,setStats]=useState(null)
  const [dbBats,setDbBats]=useState([])   // bâtiments depuis la DB
  const [filterStatut,setFilterStatut]=useState('')
  const [filterEtage,setFilterEtage]=useState('')   // '' = tous les étages
  const [showImport,  setShowImport]  = useState(false)
  const [editBat,     setEditBat]     = useState(null)
  const [importLayer, setImportLayer] = useState('residence')
  const [importMsg,   setImportMsg]   = useState(null)
  const [filterBloc,setFilterBloc]=useState('')
  const [filterRes,setFilterRes]=useState('')
  const [tileId,setTileId]=useState('osm')
  const [navMode,setNavMode]=useState(false)
  const [userPos,setUserPos]=useState(null)
  const [target,setTarget]=useState(null)
  const [targetName,setTargetName]=useState('')
  // Départ choisi sur la carte (« Partir d'ici ») : remplace le GPS quand on prépare un trajet depuis un bureau/chambre
  const [departManuel,setDepartManuel]=useState(null)
  const [departNom,setDepartNom]=useState('')
  const [routeSource,setRouteSource]=useState('')   // 'chemins' | 'osrm' | 'droite'
  const [renamePoi,setRenamePoi]=useState(null)     // {id, nom} : renommage d'une infrastructure
  const [route,setRoute]=useState(null)
  const [gpsLoading,setGpsLoading]=useState(false)
  const [gpsErr,setGpsErr]=useState('')
  const [routeLoading,setRouteLoading]=useState(false)
  const watchId=useRef(null)
  const { user } = useStore()
  // Carte SIG : demande explicite - a part le superuser, personne
  // (meme un autre admin is_staff) ne doit pouvoir creer/modifier/
  // supprimer un point/chemin. Renomme en isSuperuser pour ne pas
  // induire en erreur (ce n'est PLUS 'is_staff OU is_superuser').
  const isSuperuser = !!user?.is_superuser

  // ── Points d'intérêt ──
  const [pois, setPois] = useState([])
  const [addingPoi, setAddingPoi] = useState(false)   // mode "clic sur la carte pour placer"
  const [poiDraft, setPoiDraft] = useState(null)       // {lat,lng} en attente de formulaire
  const [poiForm, setPoiForm] = useState({ nom:'', categorie:'autre', description:'' })

  const loadPois = useCallback(() => {
    poiAPI.list().then(r => setPois(r.data.results || r.data || [])).catch(() => setPois([]))
  }, [])
  useEffect(() => { loadPois() }, [loadPois])

  // Icônes des catégories de POI personnalisables depuis Paramétrage ->
  // "Carte SIG — Icônes des points d'intérêt" (clés icone_poi_<categorie>),
  // sans redéploiement. {} tant que la liste n'a pas encore répondu -> les
  // icônes par défaut de POI_STYLE restent utilisées (voir iconePoi()).
  const [iconesPoiPerso, setIconesPoiPerso] = useState({})
  useEffect(() => {
    paramAPI.list().then(r => {
      const items = r.data.results || r.data || []
      const map = {}
      for (const p of items) {
        if (p.cle?.startsWith('icone_poi_') && p.valeur) map[p.cle.slice('icone_poi_'.length)] = p.valeur
      }
      setIconesPoiPerso(map)
    }).catch(() => setIconesPoiPerso({}))
  }, [])
  const iconePoi = categorie => iconesPoiPerso[categorie] || (POI_STYLE[categorie] || POI_STYLE.autre).icon

  // ── Réseau de circulation piéton (tracé admin) ──
  // Couches SIG affichables/masquables indépendamment (résidences,
  // infrastructures, circulation, relief, sécurité — section 15 du prompt).
  const [couchesActives, setCouchesActives] = useState({
    residences:true, infrastructures:true, circulation:true, relief:true, securite_delim:true,
  })
  const toggleCouche = c => setCouchesActives(v => ({...v, [c]: !v[c]}))

  // Guest House (15/12/2026) : bâtiment géoréférencé visible sur la carte générale pour qui a accès au
  // module (Super Admin, Admin Guest House) ; clic → module Guest House (BIM 3D, fiches).
  const navigate = useNavigate()
  const [ghBatiments, setGhBatiments] = useState([])
  useEffect(() => {
    if (!accesGuestHouse(user)) return
    guesthouseAPI.batiments.list().then(r => setGhBatiments((r.data.results || r.data || []).filter(b => b.latitude != null && b.longitude != null))).catch(() => setGhBatiments([]))
  }, [user])

  const [chemins, setChemins] = useState([])
  const [drawingChemin, setDrawingChemin] = useState(false)
  const [gererCheminsOuvert, setGererCheminsOuvert] = useState(false)
  const [cheminPoints, setCheminPoints] = useState([])
  const [cheminForm, setCheminForm] = useState({ nom:'', type_chemin:'chemin' })

  const loadChemins = useCallback(() => {
    cheminAPI.list().then(r => setChemins(r.data.results || r.data || [])).catch(() => setChemins([]))
  }, [])
  useEffect(() => { loadChemins() }, [loadChemins])

  const finirTraceChemin = async () => {
    if (cheminPoints.length < 2) { toast.success('Tracez au moins 2 points.'); return }
    try {
      await cheminAPI.create({ nom: cheminForm.nom, type_chemin: cheminForm.type_chemin, points: cheminPoints })
      setCheminPoints([]); setDrawingChemin(false); setCheminForm({ nom:'', type_chemin:'chemin' })
      loadChemins()
    } catch { toast.error("Erreur lors de l'enregistrement du chemin") }
  }

  const supprimerChemin = async (id) => {
    if (!await confirmDialog('Supprimer ce chemin ?')) return
    try { await cheminAPI.delete(id); loadChemins() } catch { toast.error('Erreur suppression') }
  }

  const savePoi = async () => {
    if (!poiDraft || !poiForm.nom.trim()) return
    try {
      await poiAPI.create({ nom: poiForm.nom.trim(), categorie: poiForm.categorie,
        description: poiForm.description, latitude: poiDraft.lat, longitude: poiDraft.lng })
      setPoiDraft(null); setAddingPoi(false); setPoiForm({ nom:'', categorie:'autre', description:'' })
      loadPois()
    } catch { toast.error("Erreur lors de l'enregistrement du point d'intérêt") }
  }

  const enregistrerRenommage = async () => {
    const nom = (renamePoi?.nom || '').trim()
    if (!nom) { toast.error('Le nom ne peut pas être vide.'); return }
    try { await poiAPI.update(renamePoi.id, { nom }); setRenamePoi(null); loadPois(); toast.success('Infrastructure renommée') }
    catch { toast.error('Erreur lors du renommage') }
  }

  const deletePoi = async (id) => {
    if (!await confirmDialog('Supprimer ce point d\'intérêt ?')) return
    try { await poiAPI.delete(id); loadPois() } catch { toast.error('Erreur suppression') }
  }

  const tile=TILES.find(t=>t.id===tileId)||TILES[0]

  // Résidences à étages : même emprise au sol pour chaque niveau -> on filtre
  // par étage pour les afficher séparément (0 = rez-de-chaussée).
  const etagesDispo=[...new Set((geojson?.features||[]).map(f=>f.properties?.etage??0))].sort((a,b)=>a-b)
  const libEtage=e=>e===0?'RDC':`Étage ${e}`
  // Leaflet plante (« t is undefined ») sur une géométrie vide/invalide : on ne garde que les entités valides
  // (imports GIS locaux anciens ou corrompus, lignes CSV sans coordonnées...).
  const coordOk = (c) => Array.isArray(c) && (typeof c[0] === 'number' ? Number.isFinite(c[0]) && Number.isFinite(c[1]) : c.length > 0 && c.every(coordOk))
  const geoValide = (g) => g && Array.isArray(g.features) ? { ...g, features: g.features.filter(f => f && f.geometry && f.geometry.type === 'GeometryCollection' ? Array.isArray(f.geometry.geometries) : f && f.geometry && coordOk(f.geometry.coordinates)) } : g
  const geojsonOk = geoValide(geojson)
  const geojsonVue=geojsonOk&&filterEtage!==''
    ?{...geojsonOk,features:geojsonOk.features.filter(f=>(f.properties?.etage??0)===Number(filterEtage))}
    :geojsonOk

  const load=useCallback(()=>{
    const p={}
    if(filterStatut)p.statut=filterStatut
    if(filterBloc)p.bloc=filterBloc
    if(filterRes)p.residence=filterRes
    batiments.geojson(p).then(r=>{setGeojson(r.data);setGeoKey(k=>k+1)})
    batiments.stats().then(r=>setStats(r.data))
  },[filterStatut,filterBloc,filterRes])

  // Handlers globaux pour les popups Leaflet (Leaflet crée des innerHTML)
  // Restaurer les imports GIS sauvegardés
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('rzi_gis_imports') || '[]')
      if (stored.length > 0) {
        const allFeatures = stored.flatMap(s => s.features || [])
        if (allFeatures.length > 0) {
          setGeojson(prev => ({
            type: 'FeatureCollection',
            features: [...(prev?.features||[]), ...allFeatures]
          }))
          setGeoKey(k => k+1)
        }
      }
    } catch(e) {}
  }, [])

  useEffect(() => {
    const BASE = API_BASE
    const token = localStorage.getItem('access_token') || ''
    window._mapEdit = (id, residence, statut) => setEditBat({id, residence, statut})
    window._mapDelete = async (id, residence) => {
      if (!await confirmDialog('Supprimer ' + residence + ' ?')) return
      await fetch(`${BASE}/api/batiments/${id}/`, {
        method:'DELETE', headers:{'Authorization':`Bearer ${token}`}
      }).catch(()=>{})
      window.location.reload()
    }
    return () => { delete window._mapEdit; delete window._mapDelete }
  }, [])

  useEffect(()=>{load()},[load])

  // Le bouton "🧭 Naviguer ici" des popups (résidences et points d'intérêt)
  // envoie cet évènement — jusqu'ici personne ne l'écoutait, le bouton ne
  // faisait rien. Il active désormais la navigation directement, sans avoir
  // à activer le mode Navigation au préalable.
  useEffect(() => {
    const onNavRequest = (e) => {
      const { lat, lng, name } = e.detail || {}
      if (lat == null || lng == null) return
      if (!navMode) { setNavMode(true); if (!departManuel) startGPS() }
      setTarget([lat, lng]); setTargetName(name || '')
    }
    const onDepartRequest = (e) => {
      const { lat, lng, name } = e.detail || {}
      if (lat == null || lng == null) return
      if (!navMode) setNavMode(true)
      setDepartManuel([lat, lng]); setDepartNom(name || '')
    }
    window.addEventListener('nav-request', onNavRequest)
    window.addEventListener('nav-depart', onDepartRequest)
    return () => { window.removeEventListener('nav-request', onNavRequest); window.removeEventListener('nav-depart', onDepartRequest) }
  }, [navMode, departManuel])

  useEffect(() => {
    const o = departManuel || userPos
    if (target && o) getRoute(o, target)
  }, [target, departManuel, userPos && !departManuel])

  const startGPS=()=>{
    setGpsLoading(true);setGpsErr('')
    if(!navigator.geolocation){setGpsErr('GPS non disponible');setGpsLoading(false);setUserPos([8.111,-6.822]);return}
    watchId.current=navigator.geolocation.watchPosition(
      p=>{setUserPos([p.coords.latitude,p.coords.longitude]);setGpsLoading(false)},
      e=>{setGpsErr('GPS indisponible, position approx. du camp');setUserPos([8.111,-6.822]);setGpsLoading(false)},
      {enableHighAccuracy:true,maximumAge:3000,timeout:8000}
    )
  }

  const getRoute=async(from,to)=>{
    setRouteLoading(true)
    try{
      // 1. Priorité au réseau de circulation réel du camp (rampes, galeries,
      // dallettes) — le seul qui reflète le terrain réel ; OSRM public n'a
      // aucune donnée sur un camp minier privé et ne servirait à rien ici.
      try{
        const rc = await cheminAPI.itineraire(from, to)
        if (rc.data?.trouve && rc.data.points?.length) {
          setRoute(rc.data.points); setRouteSource('chemins')
          setRouteLoading(false)
          return
        }
      }catch{}

      // 2. Repli OSRM (chemin praticable en zone urbaine cartographiée — peu
      // probable ici, mais gratuit à tenter)
      const url=`https://router.project-osrm.org/route/v1/foot/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson`
      const r=await fetch(url,{signal:AbortSignal.timeout(5000)})
      const d=await r.json()
      if(d.routes?.[0]?.geometry?.coordinates){
        const pts=d.routes[0].geometry.coordinates.map(c=>[c[1],c[0]])
        setRoute(pts); setRouteSource('osrm')
      } else { setRoute(null); setRouteSource('droite') }
    }catch{
      setRoute(null); setRouteSource('droite') // fallback: ligne droite
    }finally{setRouteLoading(false)}
  }

  const handleNav=(lat,lng,name)=>{
    if(!navMode)return
    setTarget([lat,lng]);setTargetName(name)
    if(origine)getRoute(origine,[lat,lng])
  }

  const toggleNav=()=>{
    if(navMode){
      setNavMode(false);setTarget(null);setTargetName('');setRoute(null);setDepartManuel(null);setDepartNom('');setRouteSource('')
      if(watchId.current){navigator.geolocation?.clearWatch(watchId.current);watchId.current=null}
    }else{
      setNavMode(true);startGPS()
    }
  }

  const ps=stats?.par_statut||{}
  const origine=departManuel||userPos
  const dist=origine&&target?calcDist(origine,target):null
  const bear=origine&&target?calcBearing(origine,target):null
  const routeLong=route&&route.length>1?route.slice(1).reduce((t,pt,i)=>t+calcDist(route[i],pt),0):null
  const dureeMin=routeLong?Math.max(1,Math.round(routeLong/80)):null   // ≈ 80 m/min à pied

  return (
    <div style={{display:'flex',flexDirection:'column',height:'calc(100dvh - 54px)',overflow:'hidden',position:'relative'}}>
      {/* TOOLBAR — desktop uniquement ; sur mobile, une barre flottante
          compacte (recherche + chips statut) est posée directement sur la
          carte, voir plus bas, pour laisser un maximum d'espace à la carte. */}
      {!isMobile && <div style={{background:'var(--rzc-white)',borderBottom:'1px solid var(--border)',display:'flex',alignItems:'center',padding:'0 10px',gap:6,flexShrink:0,flexWrap:'wrap',minHeight:46,zIndex:10}}>
        <select value={filterStatut} onChange={e=>setFilterStatut(e.target.value)}
          style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'4px 8px',borderRadius:6,fontSize:11,outline:'none'}}>
          <option value="">Tous statuts</option>
          {['Libre','Occupé','Réservé','Maintenance'].map(s=><option key={s}>{s}</option>)}
        </select>
        {etagesDispo.length>1&&(
          <select value={filterEtage} onChange={e=>setFilterEtage(e.target.value)} title="Étage"
            style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'4px 8px',borderRadius:6,fontSize:11,outline:'none'}}>
            <option value="">Tous étages</option>
            {etagesDispo.map(e=><option key={e} value={e}>{libEtage(e)}</option>)}
          </select>
        )}
        <input value={filterRes} onChange={e=>setFilterRes(e.target.value)} placeholder="🔍 Résidence..."
          style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'4px 8px',borderRadius:6,fontSize:11,outline:'none',width:110}}/>
        <button onClick={()=>{setFilterStatut('');setFilterRes('')}}
          style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text-dim)',padding:'4px 8px',borderRadius:6,fontSize:11,cursor:'pointer'}}>✕</button>

        {/* Tile buttons */}
        <div style={{display:'flex',gap:2,background:'var(--surface2)',borderRadius:7,padding:2,border:'1px solid var(--border)'}}>
          {TILES.map(t=>(
            <button key={t.id} onClick={()=>setTileId(t.id)}
              style={{padding:'3px 7px',borderRadius:5,border:'none',fontSize:10,cursor:'pointer',transition:'background-color .15s ease-out, color .15s ease-out, border-color .15s ease-out, box-shadow .15s ease-out, opacity .15s ease-out, transform .15s ease-out',
                background:tileId===t.id?'var(--blue)':'transparent',color:tileId===t.id?'var(--rzc-white)':'var(--text-dim)'}}>
              {t.label}
            </button>
          ))}
        </div>

        {/* NAV button */}
        <button onClick={toggleNav}
          style={{padding:'5px 12px',borderRadius:8,border:`2px solid ${navMode?'#f0a500':'var(--border)'}`,
            background:navMode?'rgba(240,165,0,.15)':'var(--surface2)',
            color:navMode?'#d08800':'var(--text-dim)',cursor:'pointer',fontSize:11,fontWeight:700,transition:'background-color .2s ease-out, color .2s ease-out, border-color .2s ease-out, box-shadow .2s ease-out, opacity .2s ease-out, transform .2s ease-out'}}>
          {gpsLoading?'📡 GPS...' : navMode?'🧭 NAV ON':'🧭 Navigation'}
        </button>

        {isSuperuser && (
          <button onClick={()=>{setAddingPoi(a=>!a); setPoiDraft(null)}}
            title="Cliquez ensuite sur la carte pour placer le point"
            style={{padding:'5px 12px',borderRadius:8,border:`2px solid ${addingPoi?'#7c3aed':'var(--border)'}`,
              background:addingPoi?'rgba(124,58,237,.15)':'var(--surface2)',
              color:addingPoi?'#7c3aed':'var(--text-dim)',cursor:'pointer',fontSize:11,fontWeight:700,transition:'background-color .2s ease-out, color .2s ease-out, border-color .2s ease-out, box-shadow .2s ease-out, opacity .2s ease-out, transform .2s ease-out'}}>
            {addingPoi?'📍 Cliquez sur la carte...':'➕ Point d\'intérêt'}
          </button>
        )}

        {isSuperuser && (
          <button onClick={()=>{
            if (drawingChemin) { setDrawingChemin(false); setCheminPoints([]) }
            else { setDrawingChemin(true); setAddingPoi(false); setPoiDraft(null) }
          }}
            title="Cliquez ensuite sur la carte, point par point, pour tracer le chemin"
            style={{padding:'5px 12px',borderRadius:8,border:`2px solid ${drawingChemin?'#0ea5e9':'var(--border)'}`,
              background:drawingChemin?'rgba(14,165,233,.15)':'var(--surface2)',
              color:drawingChemin?'#0ea5e9':'var(--text-dim)',cursor:'pointer',fontSize:11,fontWeight:700,transition:'background-color .2s ease-out, color .2s ease-out, border-color .2s ease-out, box-shadow .2s ease-out, opacity .2s ease-out, transform .2s ease-out'}}>
            {drawingChemin?`🛤️ ${cheminPoints.length} point(s) — cliquez pour continuer`:'🛤️ Tracer un chemin'}
          </button>
        )}

        {isSuperuser && chemins.length > 0 && (
          <button onClick={()=>setGererCheminsOuvert(v=>!v)}
            title="Liste de tous les chemins tracés, avec suppression directe — utile quand cliquer sur un tracé précis sur la carte est difficile"
            style={{padding:'5px 12px',borderRadius:8,border:`2px solid ${gererCheminsOuvert?'#dc2626':'var(--border)'}`,
              background:gererCheminsOuvert?'rgba(220,38,38,.1)':'var(--surface2)',
              color:gererCheminsOuvert?'#dc2626':'var(--text-dim)',cursor:'pointer',fontSize:11,fontWeight:700,transition:'background-color .2s ease-out, color .2s ease-out, border-color .2s ease-out, box-shadow .2s ease-out, opacity .2s ease-out, transform .2s ease-out'}}>
            🗂️ Gérer les chemins ({chemins.length})
          </button>
        )}

        <div style={{marginLeft:'auto',display:'flex',gap:8,fontSize:10,fontFamily:'Icones, monospace'}}>
          {[['Libre','var(--rzc-green)'],['Occupé','var(--rzc-red)'],['Réservé','var(--rzc-blue)']].map(([l,c])=>(
            <span key={l} style={{display:'flex',alignItems:'center',gap:3,color:'var(--text-dim)',cursor:'pointer'}}
              onClick={()=>setFilterStatut(filterStatut===l?'':l)}>
              <span style={{width:7,height:7,borderRadius:'50%',background:c,display:'inline-block'}}/>
              {ps[l]||0}
            </span>
          ))}
        </div>
      </div>}

      {/* NAV INFO BAR */}
      {navMode&&(
        <div style={{background:'linear-gradient(90deg,rgba(240,165,0,.1),rgba(240,165,0,.05))',borderBottom:'1px solid rgba(240,165,0,.25)',padding:'6px 14px',display:'flex',alignItems:'center',gap:12,fontSize:12,flexShrink:0,flexWrap:'wrap'}}>
          <span style={{color:'#d08800',fontWeight:700,flexShrink:0}}>🧭 Mode Navigation</span>
          {gpsErr&&<span style={{color:'#dc2626',fontSize:11}}>⚠️ {gpsErr}</span>}
          {departManuel&&(
            <span style={{background:'rgba(15,42,92,.08)',padding:'2px 10px',borderRadius:20,color:'#0F2A5C',fontWeight:700,flexShrink:0}}>
              🚩 Départ : {departNom||'point choisi'}
              <button onClick={()=>{setDepartManuel(null);setDepartNom('')}} aria-label="Revenir au GPS" style={{marginLeft:6,background:'none',border:'none',cursor:'pointer',color:'#0F2A5C',fontWeight:700}}>✕</button>
            </span>
          )}
          {!target&&!gpsLoading&&<span style={{color:'var(--text-dim)'}}>👆 Cliquez sur une résidence ou un point pour l'itinéraire — « 🚩 Partir d'ici » pour choisir le départ</span>}
          {target&&(
            <>
              <span style={{fontWeight:600,color:'var(--text)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>→ {targetName}</span>
              {dist&&<span style={{background:'rgba(240,165,0,.2)',padding:'2px 10px',borderRadius:20,color:'#d08800',fontWeight:700,flexShrink:0}}>📏 {distStr(dist)}</span>}
              {bear&&<span style={{background:'rgba(37,99,235,.1)',padding:'2px 10px',borderRadius:20,color:'var(--rzc-blue)',fontWeight:700,flexShrink:0}}>🧭 {bear}</span>}
              {!routeLoading&&routeLong&&<span style={{background:routeSource==='chemins'?'rgba(21,128,61,.14)':'rgba(240,165,0,.2)',padding:'2px 10px',borderRadius:20,color:routeSource==='chemins'?'#166534':'#7A5200',fontWeight:700,flexShrink:0}}>
                🚶 {distStr(routeLong)} · ~{dureeMin} min {routeSource==='chemins'?'par les chemins du camp':routeSource==='osrm'?'(voirie publique)':''}
              </span>}
              {!routeLoading&&target&&routeSource==='droite'&&<span style={{color:'#7A5200',fontSize:11,fontWeight:600}}>⚠️ Aucun chemin tracé à proximité — ligne droite</span>}
              {routeLoading&&<span style={{color:'var(--text-dim)',fontSize:11}}>Calcul itinéraire...</span>}
              <a href={`https://www.google.com/maps/dir/?api=1&destination=${target[0]},${target[1]}`}
                target="_blank" rel="noreferrer"
                style={{background:'#4285f4',color:'var(--rzc-white)',padding:'3px 12px',borderRadius:20,textDecoration:'none',fontSize:11,fontWeight:700,flexShrink:0}}>
                Google Maps
              </a>
              <button onClick={()=>{setTarget(null);setTargetName('');setRoute(null)}}
                style={{background:'none',border:'1px solid var(--border)',color:'var(--text-dim)',padding:'2px 8px',borderRadius:6,cursor:'pointer',fontSize:10,flexShrink:0}}>
                ✕ Effacer
              </button>
            </>
          )}
        </div>
      )}

      {/* MAP */}
      <div style={{flex:1,position:'relative',minHeight:0,overflow:'hidden'}}>
        {/* Bouton Import GIS — masqué sur mobile (fonctions superuser peu
            utilisées au tap ; réservées au desktop pour ne pas encombrer
            l'écran, sans rien retirer côté fonctionnel) */}
      {!isMobile && <button onClick={()=>{
        // Export des données de la carte en GeoJSON
        const data = JSON.stringify(geojson || {type:'FeatureCollection',features:[]}, null, 2)
        const blob = new Blob([data], {type:'application/json'})
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `rzi_camp_gis_${new Date().toISOString().slice(0,10)}.geojson`
        a.click()
        URL.revokeObjectURL(url)
      }} title="Exporter les données GIS"
        style={{
          position:'absolute', top:10, right:160, zIndex:1000,
          background:'var(--rzc-white)', border:'none', borderRadius:8,
          padding:'8px 14px', cursor:'pointer', fontSize:12, fontWeight:700,
          color:'#16a34a', boxShadow:'0 2px 8px rgba(0,0,0,.15)',
          display:'flex', alignItems:'center', gap:6
        }}>
        📤 Extraire
      </button>}

      {!isMobile && <button onClick={()=>setShowImport(true)}
        style={{position:'absolute',top:54,right:12,zIndex:500,background:'var(--rzc-navy)',color:'var(--rzc-white)',
          border:'none',padding:'8px 14px',borderRadius:10,cursor:'pointer',fontSize:12,
          fontWeight:700,boxShadow:'0 2px 8px rgba(0,0,0,.2)',display:'flex',alignItems:'center',gap:6}}>
        📥 Importer données
      </button>}

      {/* ── Barre flottante mobile : recherche + chips statut, posées
          directement sur la carte (maquette validée) ── */}
      {isMobile && (
        <div style={{position:'absolute',top:10,left:10,right:10,zIndex:1000,display:'flex',flexDirection:'column',gap:8}}>
          <div style={{background:'#fff',borderRadius:12,boxShadow:'0 2px 10px rgba(15,26,46,.14)',
            display:'flex',alignItems:'center',gap:8,padding:'0 12px',height:42}}>
            <span aria-hidden="true">🔍</span>
            <input value={filterRes} onChange={e=>setFilterRes(e.target.value)}
              placeholder="Résidence, bloc…" aria-label="Rechercher une résidence ou un bloc"
              style={{border:'none',outline:'none',fontSize:13.5,color:'#0F1A2E',width:'100%',
                fontFamily:'inherit',background:'transparent'}}/>
          </div>
          <div style={{display:'flex',gap:8,overflowX:'auto',paddingBottom:2}}>
            {etagesDispo.length>1&&etagesDispo.map(e=>(
              <button key={'e'+e} onClick={()=>setFilterEtage(filterEtage===String(e)?'':String(e))} aria-pressed={filterEtage===String(e)}
                style={{border:'1px solid rgba(15,26,46,.14)',background:filterEtage===String(e)?'#7c3aed':'#fff',color:filterEtage===String(e)?'#fff':'#2D3B52',
                  borderRadius:99,padding:'7px 14px',fontSize:12.5,fontWeight:600,whiteSpace:'nowrap',flexShrink:0,cursor:'pointer'}}>🏢 {libEtage(e)}</button>
            ))}
            {[['','Tous'],['Libre','🟢 Libre'],['Occupé','🔴 Occupé'],['Réservé','🔵 Réservé'],['Maintenance','🟡 Maintenance']].map(([v,l])=>(
              <button key={v||'tous'} onClick={()=>setFilterStatut(v)} aria-pressed={filterStatut===v}
                style={{border:'1px solid rgba(15,26,46,.14)',
                  background: filterStatut===v ? '#0F2A5C' : '#fff',
                  color: filterStatut===v ? '#fff' : '#2D3B52',
                  borderRadius:99,padding:'7px 14px',fontSize:12.5,fontWeight:600,whiteSpace:'nowrap',
                  flexShrink:0,cursor:'pointer'}}>
                {l}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Boutons flottants mobile : fond de carte / couches / navigation ── */}
      {isMobile && (
        <div style={{position:'absolute',right:10,top:110,zIndex:1000,display:'flex',flexDirection:'column',gap:10}}>
          <button onClick={()=>setTilePickerOpenMobile(v=>!v)} aria-label="Changer le fond de carte"
            style={{width:44,height:44,borderRadius:22,background:'#fff',border:'1px solid rgba(15,26,46,.14)',
              boxShadow:'0 4px 12px rgba(15,26,46,.18)',fontSize:18,cursor:'pointer'}}>
            {TILES.find(t=>t.id===tileId)?.label.slice(0,2) || '🗺️'}
          </button>
          {tilePickerOpenMobile && (
            <div style={{position:'absolute',right:50,top:0,background:'#fff',borderRadius:12,
              boxShadow:'0 4px 16px rgba(15,26,46,.2)',padding:6,display:'flex',flexDirection:'column',gap:2,minWidth:120}}>
              {TILES.map(t=>(
                <button key={t.id} onClick={()=>{setTileId(t.id);setTilePickerOpenMobile(false)}}
                  style={{background: tileId===t.id ? 'rgba(15,26,46,.06)' : 'transparent', border:'none',
                    borderRadius:8,padding:'8px 10px',textAlign:'left',fontSize:12.5,fontWeight:600,
                    color:'#2D3B52',cursor:'pointer'}}>
                  {t.label}
                </button>
              ))}
            </div>
          )}
          <button onClick={()=>setLegendOpenMobile(v=>!v)} aria-label="Couches de la carte"
            style={{width:44,height:44,borderRadius:22,background:'#fff',border:'1px solid rgba(15,26,46,.14)',
              boxShadow:'0 4px 12px rgba(15,26,46,.18)',fontSize:18,cursor:'pointer'}}>
            📊
          </button>
          <button onClick={toggleNav} aria-label={navMode ? 'Désactiver la navigation' : 'Activer la navigation'}
            style={{width:44,height:44,borderRadius:22,background: navMode ? '#0F2A5C' : '#fff',
              border:'1px solid rgba(15,26,46,.14)',boxShadow:'0 4px 12px rgba(15,26,46,.18)',fontSize:18,cursor:'pointer'}}>
            {gpsLoading ? '📡' : '🧭'}
          </button>
        </div>
      )}

      <MapSafe><MapContainer center={[8.111,-6.822]} zoom={17}
          style={{width:'100%',height:'100%',zIndex:0}}>
          <TileLayer key={tileId} url={tile.url} attribution="" className={tile.filtreCSS ? 'rzc-tile-sombre' : ''}/>
          {geojson&&couchesActives.residences&&(
            <>
              <FitBounds geojson={geojsonVue}/>
              <GeoJSON key={`${geoKey}-${filterEtage}`} data={geojsonVue}
                style={f=>({color:sColor(f.properties.statut),weight:1.5,fillColor:sColor(f.properties.statut),fillOpacity:.45})}
                // Chambre placée par un simple point GPS (pas de contour SIG) : cercle coloré selon le statut.
                // Sans ça, Leaflet mettait un marqueur, qui n'a pas de setStyle → plantage au survol.
                pointToLayer={(f,ll)=>L.circleMarker(ll,{radius:7,color:sColor(f.properties.statut),weight:1.5,fillColor:sColor(f.properties.statut),fillOpacity:.45})}
                onEachFeature={(f,layer)=>{
                  const p=f.properties
                  layer.bindPopup(`
                    <div style="font-family:sans-serif;min-width:200px">
                      <div style="font-weight:700;color:#1e3a8a;font-size:14px;margin-bottom:8px">🏠 Résidence ${esc(p.residence)}</div>
                      <div style="font-size:12px;line-height:1.9">
                        <span style="color:#64748b">Bloc :</span> <b>${esc(p.bloc)}</b>${p.etage?` · <b>Étage ${esc(p.etage)}</b>`:''}<br/>
                        <span style="color:#64748b">Statut :</span> <b style="color:${sColor(p.statut)}">${esc(p.statut)}</b><br/>
                        ${p.occupant?`<span style="color:#64748b">Occupant :</span> <b>${esc(p.occupant)}</b><br/>`:''}
                      </div>
                      <button onclick="window.dispatchEvent(new CustomEvent('nav-request',{detail:{lat:${p.latitude},lng:${p.longitude},name:${JSON.stringify(String(p.residence||'')).replace(/"/g,'&quot;')}}}))"
                        style="margin-top:8px;width:100%;background:#f0a500;color:#000;border:none;padding:6px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700">
                        🧭 Naviguer ici
                      </button>
                      <button onclick="window.dispatchEvent(new CustomEvent('nav-depart',{detail:{lat:${p.latitude},lng:${p.longitude},name:${JSON.stringify(String(p.residence||'')).replace(/"/g,'&quot;')}}}))"
                        style="margin-top:6px;width:100%;background:#fff;color:#0F2A5C;border:1px solid #0F2A5C;padding:6px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:700">
                        🚩 Partir d'ici
                      </button>
                    </div>
                  `,{maxWidth:240})
                  layer.on('mouseover',function(){this.setStyle?.({fillOpacity:.75,weight:2.5})})
                  layer.on('mouseout',function(){this.setStyle?.({fillOpacity:.45,weight:1.5})})
                  layer.on('click',()=>{
                    if(navMode&&p.latitude&&p.longitude) handleNav(p.latitude,p.longitude,`Résidence ${p.residence}`)
                  })
                }}
              />
            </>
          )}
          <NavLayer userPos={origine} route={route} target={target} targetName={targetName} departNom={departNom}/>

          {/* Points d'intérêt (restaurant, sport, rampe, etc.) */}
          {pois.filter(poi => {
            const groupe = COUCHE_SIG[poi.categorie]
            return groupe === 'autre_sig' || couchesActives[groupe] !== false
          }).map(poi => {
            const st = POI_STYLE[poi.categorie] || POI_STYLE.autre
            const iconeAffichee = iconePoi(poi.categorie)
            const popupContent = (
              <div style={{fontFamily:'Icones, sans-serif',minWidth:180}}>
                <div style={{fontWeight:700,color:st.color,fontSize:14,marginBottom:4}}>{iconeAffichee} {poi.nom}</div>
                <div style={{fontSize:11,color:'#64748b',marginBottom:6}}>{GROUPE_LABEL[COUCHE_SIG[poi.categorie]] || 'Point d\'intérêt'} — {poi.categorie_label}</div>
                {poi.description && !/^Importé de /.test(poi.description) && <div style={{fontSize:12,marginBottom:8}}>{poi.description}</div>}
                <button onClick={()=>window.dispatchEvent(new CustomEvent('nav-request',{detail:{lat:poi.latitude,lng:poi.longitude,name:poi.nom}}))}
                  style={{width:'100%',background:'#f0a500',color:'#000',border:'none',padding:'6px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700,marginBottom:isSuperuser?6:0}}>
                  🧭 Aller à ce point
                </button>
                <button onClick={()=>window.dispatchEvent(new CustomEvent('nav-depart',{detail:{lat:poi.latitude,lng:poi.longitude,name:poi.nom}}))}
                  style={{width:'100%',background:'#fff',color:'#0F2A5C',border:'1px solid #0F2A5C',padding:'6px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700,marginBottom:isSuperuser?6:0}}>
                  🚩 Partir d'ici
                </button>
                {isSuperuser && (
                  <button onClick={()=>setRenamePoi({id:poi.id,nom:poi.nom})}
                    style={{width:'100%',background:'#F3F5F9',color:'#0F2A5C',border:'1px solid #D8DEE9',padding:'5px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700,marginBottom:6}}>
                    ✏️ Renommer
                  </button>
                )}
                {isSuperuser && (
                  <button onClick={()=>deletePoi(poi.id)}
                    style={{width:'100%',background:'#fee2e2',color:'#dc2626',border:'1px solid #fecaca',padding:'5px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700}}>
                    🗑️ Supprimer
                  </button>
                )}
              </div>
            )

            const icon = L.divIcon({
              html:`<div style="width:30px;height:30px;background:${st.color};border-radius:50% 50% 50% 0;
                transform:rotate(-45deg);display:flex;align-items:center;justify-content:center;
                box-shadow:0 2px 6px rgba(0,0,0,.4);border:2px solid #fff">
                <span style="transform:rotate(45deg);font-size:15px;line-height:1">${iconeAffichee}</span></div>`,
              className:'', iconSize:[30,30], iconAnchor:[15,30], popupAnchor:[0,-30]
            })
            // Nom "flottant" : Tooltip Leaflet non-permanent (bindTooltip
            // par défaut) -> n'apparaît qu'au survol/à l'approche du
            // curseur, disparaît sinon. Résout à la fois "je veux le nom
            // flottant au survol" et le débordement (un seul visible à la
            // fois, jamais tous en même temps sur la carte).
            const tooltip = <Tooltip direction="top" offset={[0,-28]} opacity={0.95}>{poi.nom}</Tooltip>

            // Empreinte réelle (bâtiment/emprise non-résidentiel tracé sur
            // le SIG) -> polygone gris discret EN DESSOUS + icône de
            // catégorie posée au centre (redemandée : "je ne vois pas les
            // icônes dans les polygones infrastructure").
            if (poi.geojson_geometry?.type === 'Polygon') {
              const positions = poi.geojson_geometry.coordinates[0].map(([lng,lat]) => [lat,lng])
              return (
                <React.Fragment key={`poi-${poi.id}`}>
                  <Polygon positions={positions}
                    pathOptions={{ color:'#6b7280', weight:1.5, fillColor:'#9ca3af', fillOpacity:0.25 }}>
                    <Popup>{popupContent}</Popup>
                  </Polygon>
                  <Marker position={centroidPositions(positions)} icon={icon}>
                    {tooltip}
                    <Popup>{popupContent}</Popup>
                  </Marker>
                </React.Fragment>
              )
            }

            return (
              <Marker key={`poi-${poi.id}`} position={[poi.latitude, poi.longitude]} icon={icon}>
                {tooltip}
                <Popup>{popupContent}</Popup>
              </Marker>
            )
          })}

          {/* Marqueur temporaire pendant le placement d'un nouveau point */}
          {poiDraft && (
            <Marker position={[poiDraft.lat, poiDraft.lng]}
              icon={L.divIcon({html:'<div style="font-size:26px">📍</div>',className:'',iconSize:[26,26],iconAnchor:[13,26]})} />
          )}

          <MapClickCapture active={addingPoi && !poiDraft} onPick={(pos)=>setPoiDraft(pos)}/>
          <MapClickCapture active={drawingChemin} onPick={(pos)=>setCheminPoints(pts=>[...pts,[pos.lat,pos.lng]])}/>

          {/* Réseau de circulation existant (escaliers, talus et clôture
              rendus en dernier plus bas -> toujours au-dessus des autres
              tracés, chacun avec son propre effet visuel). */}
          {chemins.filter(c => {
            const groupe = COUCHE_SIG[c.type_chemin]
            if (c.type_chemin === 'escalier' || c.type_chemin === 'cloture' || c.type_chemin === 'talus') return false
            return groupe === 'autre_sig' || !groupe || couchesActives[groupe] !== false
          }).map(c => {
            const st = CHEMIN_STYLE[c.type_chemin] || CHEMIN_STYLE.autre
            return (
              <Polyline key={`chemin-${c.id}`} positions={c.points} color={st.color} weight={4}
                dashArray={st.dash} opacity={0.85}>
                <Popup>
                  <div style={{fontFamily:'Icones, sans-serif'}}>
                    <div style={{fontSize:11,color:'#64748b',marginBottom:2}}>{GROUPE_LABEL[COUCHE_SIG[c.type_chemin]] || 'Circulation / Aménagements'}</div>
                    <b style={{color:st.color}}>{st.label}</b>{c.nom && <> — {c.nom}</>}
                    {isSuperuser && (
                      <div style={{marginTop:6}}>
                        <button onClick={()=>supprimerChemin(c.id)}
                          style={{background:'#fee2e2',color:'#dc2626',border:'1px solid #fecaca',padding:'4px 10px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700}}>
                          🗑️ Supprimer
                        </button>
                      </div>
                    )}
                  </div>
                </Popup>
              </Polyline>
            )
          })}

          {/* Talus (relief en pierre) : trait plein marron + hachures
              perpendiculaires régulières (rip-rap) pour se lire comme un
              amas de pierres, comme demandé explicitement ("des pierres
              donc il faut harchurer la polyligne") — plus seulement un
              simple trait pointillé, trop discret pour être vu. */}
          {chemins.filter(c => c.type_chemin === 'talus' && couchesActives.relief !== false).map(c => {
            const st = CHEMIN_STYLE.talus
            const popup = (
              <Popup>
                <div style={{fontFamily:'Icones, sans-serif'}}>
                  <div style={{fontSize:11,color:'#64748b',marginBottom:2}}>{GROUPE_LABEL.relief}</div>
                  <b style={{color:st.color}}>{st.label}</b>{c.nom && <> — {c.nom}</>}
                  {isSuperuser && (
                    <div style={{marginTop:6}}>
                      <button onClick={()=>supprimerChemin(c.id)}
                        style={{background:'#fee2e2',color:'#dc2626',border:'1px solid #fecaca',padding:'4px 10px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700}}>
                        🗑️ Supprimer
                      </button>
                    </div>
                  )}
                </div>
              </Popup>
            )
            return (
              <React.Fragment key={`chemin-${c.id}`}>
                <Polyline positions={c.points} color={st.color} weight={3} opacity={0.95}>{popup}</Polyline>
                <Polyline positions={genererHachures(c.points)} color={st.color} weight={2} opacity={0.85} />
              </React.Fragment>
            )
          })}

          {/* Escaliers : toujours par-dessus les chemins, rendu "marches"
              (double trait : base claire pleine + traits sombres courts
              par-dessus, effet crémaillère). */}
          {chemins.filter(c => c.type_chemin === 'escalier' && couchesActives.circulation !== false).map(c => {
            const st = CHEMIN_STYLE.escalier
            const popup = (
              <Popup>
                <div style={{fontFamily:'Icones, sans-serif'}}>
                  <div style={{fontSize:11,color:'#64748b',marginBottom:2}}>{GROUPE_LABEL.circulation}</div>
                  <b style={{color:st.color}}>{st.label}</b>{c.nom && <> — {c.nom}</>}
                  {isSuperuser && (
                    <div style={{marginTop:6}}>
                      <button onClick={()=>supprimerChemin(c.id)}
                        style={{background:'#fee2e2',color:'#dc2626',border:'1px solid #fecaca',padding:'4px 10px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700}}>
                        🗑️ Supprimer
                      </button>
                    </div>
                  )}
                </div>
              </Popup>
            )
            return (
              <React.Fragment key={`chemin-${c.id}`}>
                <Polyline positions={c.points} color="#e5e7eb" weight={7} opacity={0.9} />
                <Polyline positions={c.points} color={st.color} weight={7} dashArray="3,5" opacity={0.95}>{popup}</Polyline>
              </React.Fragment>
            )
          })}

          {/* Clôture (délimitation du site) : toujours au-dessus de tout,
              trait plein orange large et épais pour ne jamais se faire
              enterrer par un autre tracé. Nom flottant au survol
              (Tooltip non-permanent) + détail complet au clic (popup). */}
          {chemins.filter(c => c.type_chemin === 'cloture' && couchesActives.securite_delim !== false).map(c => {
            const st = CHEMIN_STYLE.cloture
            return (
              <Polyline key={`chemin-${c.id}`} positions={c.points} color={st.color} weight={5} opacity={0.95}>
                <Tooltip sticky opacity={0.95}>{st.label}{c.nom ? ` — ${c.nom}` : ''}</Tooltip>
                <Popup>
                  <div style={{fontFamily:'Icones, sans-serif'}}>
                    <div style={{fontSize:11,color:'#64748b',marginBottom:2}}>{GROUPE_LABEL.securite_delim}</div>
                    <b style={{color:st.color}}>{st.label}</b>{c.nom && <> — {c.nom}</>}
                    {isSuperuser && (
                      <div style={{marginTop:6}}>
                        <button onClick={()=>supprimerChemin(c.id)}
                          style={{background:'#fee2e2',color:'#dc2626',border:'1px solid #fecaca',padding:'4px 10px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700}}>
                          🗑️ Supprimer
                        </button>
                      </div>
                    )}
                  </div>
                </Popup>
              </Polyline>
            )
          })}

          {/* Guest House : emprise + repère, ouvre le module (BIM 3D) */}
          {ghBatiments.map(b => (
            <React.Fragment key={`gh-${b.id}`}>
              {b.emprise_geojson && (
                <GeoJSON data={b.emprise_geojson} style={() => ({ color: '#1e3a8a', weight: 2, fillColor: '#60a5fa', fillOpacity: 0.4 })}
                  eventHandlers={{ click: () => navigate('/guesthouse') }} />
              )}
              <Marker position={[b.latitude, b.longitude]}
                icon={L.divIcon({ className: '', html: '<div style="font-size:26px;line-height:26px;transform:translate(-13px,-24px)">🏨</div>', iconSize: [0, 0] })}
                eventHandlers={{ click: () => navigate('/guesthouse') }}>
                <Tooltip direction="top" offset={[0, -20]}>{b.nom} — ouvrir la Guest House (BIM 3D)</Tooltip>
              </Marker>
            </React.Fragment>
          ))}

          {/* Tracé en cours */}
          {cheminPoints.length > 0 && (
            <>
              <Polyline positions={cheminPoints} color="#0ea5e9" weight={4} dashArray="6,6" opacity={0.9}/>
              {cheminPoints.map((p,i) => (
                <Marker key={`draft-${i}`} position={p}
                  icon={L.divIcon({html:`<div style="width:10px;height:10px;background:#0ea5e9;border-radius:50%;border:2px solid #fff"></div>`,className:'',iconSize:[10,10],iconAnchor:[5,5]})}/>
              ))}
            </>
          )}
        </MapContainer></MapSafe>

        {/* Panneau flottant de contrôle du tracé en cours */}
        {drawingChemin && (
          <div style={{position:'absolute',bottom:20,left:10,background:'#fff',border:'1px solid var(--border)',
            borderRadius:12,padding:14,zIndex:900,boxShadow:'var(--shadow-md)',width:260,maxWidth:'calc(100vw - 30px)'}}>
            <div style={{fontWeight:700,fontSize:13,color:'#0ea5e9',marginBottom:8}}>
              🛤️ Tracé en cours ({cheminPoints.length} point{cheminPoints.length>1?'s':''})
            </div>
            <input value={cheminForm.nom} onChange={e=>setCheminForm(f=>({...f,nom:e.target.value}))}
              placeholder="Nom (optionnel, ex: Galerie bloc A)"
              style={{width:'100%',border:'1px solid var(--border)',borderRadius:8,padding:'6px 10px',fontSize:12,outline:'none',boxSizing:'border-box',marginBottom:6}}/>
            <select value={cheminForm.type_chemin} onChange={e=>setCheminForm(f=>({...f,type_chemin:e.target.value}))}
              style={{width:'100%',border:'1px solid var(--border)',borderRadius:8,padding:'6px 10px',fontSize:12,outline:'none',marginBottom:8}}>
              {CHEMIN_TYPES.map(([v,l])=><option key={v} value={v}>{l}</option>)}
            </select>
            <div style={{fontSize:10,color:'var(--text-dim)',marginBottom:8}}>
              Cliquez sur la carte pour ajouter des points, dans l'ordre du trajet réel.
            </div>
            <div style={{display:'flex',gap:6}}>
              <button onClick={()=>setCheminPoints(pts=>pts.slice(0,-1))} disabled={!cheminPoints.length}
                style={{flex:1,background:'#f1f5f9',color:'#64748b',border:'none',padding:'7px',borderRadius:8,cursor:'pointer',fontSize:11,fontWeight:700}}>
                ↩️ Annuler pt.
              </button>
              <button onClick={()=>{setDrawingChemin(false);setCheminPoints([])}}
                style={{flex:1,background:'#fee2e2',color:'#dc2626',border:'none',padding:'7px',borderRadius:8,cursor:'pointer',fontSize:11,fontWeight:700}}>
                ✕ Annuler
              </button>
              <button onClick={finirTraceChemin} disabled={cheminPoints.length<2}
                style={{flex:1,background:cheminPoints.length>=2?'#0ea5e9':'#cbd5e1',color:'#fff',border:'none',padding:'7px',borderRadius:8,cursor:cheminPoints.length>=2?'pointer':'not-allowed',fontSize:11,fontWeight:700}}>
                ✅ Terminer
              </button>
            </div>
          </div>
        )}

        {/* Panneau de gestion des chemins traces - liste directe avec
            suppression, independante d'un clic precis sur le trace lui-meme
            sur la carte (repond au signalement : rampe tracee impossible a
            supprimer en cliquant dessus). */}
        {gererCheminsOuvert && (
          <div style={{position:'absolute',bottom:20,left:10,background:'#fff',border:'1px solid var(--border)',
            borderRadius:12,padding:14,zIndex:900,boxShadow:'var(--shadow-md)',width:300,maxWidth:'calc(100vw - 30px)',maxHeight:320,overflowY:'auto'}}>
            <div style={{fontWeight:700,fontSize:13,color:'#dc2626',marginBottom:8}}>
              🗂️ Chemins tracés ({chemins.length})
            </div>
            {chemins.length===0 ? (
              <div style={{fontSize:12,color:'var(--text-dim)'}}>Aucun chemin tracé.</div>
            ) : (
              <div style={{display:'flex',flexDirection:'column',gap:6}}>
                {chemins.map(c => {
                  const st = CHEMIN_STYLE[c.type_chemin] || CHEMIN_STYLE.autre
                  return (
                    <div key={c.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',
                      padding:'6px 10px',background:'var(--surface2)',borderRadius:8,gap:8}}>
                      <div style={{minWidth:0}}>
                        <div style={{fontSize:12,fontWeight:700,color:st.color}}>{st.label}{c.nom ? ` — ${c.nom}` : ''}</div>
                        <div style={{fontSize:10,color:'var(--text-dim)'}}>{(c.points||[]).length} points</div>
                      </div>
                      <button onClick={()=>supprimerChemin(c.id)}
                        style={{flexShrink:0,background:'#fee2e2',color:'#dc2626',border:'1px solid #fecaca',padding:'5px 10px',borderRadius:7,cursor:'pointer',fontSize:11,fontWeight:700}}>
                        🗑️
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* Formulaire de placement d'un nouveau point d'intérêt */}
        {poiDraft && (
          <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.5)',zIndex:2000,
            display:'flex',alignItems:'center',justifyContent:'center',padding:16}}
            onClick={e=>e.target===e.currentTarget && setPoiDraft(null)}>
            <div style={{background:'#fff',borderRadius:14,width:'100%',maxWidth:340,overflow:'hidden',boxShadow:'0 20px 60px rgba(0,0,0,.3)'}}>
              <div style={{background:'#7c3aed',color:'#fff',padding:'12px 16px',fontWeight:700,fontSize:14}}>
                📍 Nouveau point d'intérêt
              </div>
              <div style={{padding:14,display:'flex',flexDirection:'column',gap:9}}>
                <input value={poiForm.nom} onChange={e=>setPoiForm(f=>({...f,nom:e.target.value}))}
                  placeholder="Nom (ex: Restaurant Principal) *"
                  style={{border:'2px solid var(--border)',borderRadius:8,padding:'8px 10px',fontSize:13,outline:'none',width:'100%',boxSizing:'border-box'}}/>
                <select value={poiForm.categorie} onChange={e=>setPoiForm(f=>({...f,categorie:e.target.value}))}
                  style={{border:'2px solid var(--border)',borderRadius:8,padding:'8px 10px',fontSize:13,outline:'none'}}>
                  {POI_CATEGORIES.map(([v,l])=><option key={v} value={v}>{l}</option>)}
                </select>
                <textarea value={poiForm.description} onChange={e=>setPoiForm(f=>({...f,description:e.target.value}))}
                  placeholder="Description (optionnel)"
                  style={{border:'2px solid var(--border)',borderRadius:8,padding:'8px 10px',fontSize:12,outline:'none',minHeight:50,resize:'vertical'}}/>
                <div style={{fontSize:10,color:'#94a3b8',fontFamily:'Icones, monospace'}}>
                  {poiDraft.lat.toFixed(6)}, {poiDraft.lng.toFixed(6)}
                </div>
                <div style={{display:'flex',gap:8}}>
                  <button onClick={()=>setPoiDraft(null)}
                    style={{flex:1,background:'#f1f5f9',color:'#64748b',border:'none',padding:10,borderRadius:9,cursor:'pointer',fontSize:13,fontWeight:700}}>
                    Annuler
                  </button>
                  <button onClick={savePoi} disabled={!poiForm.nom.trim()}
                    style={{flex:1,background:poiForm.nom.trim()?'#7c3aed':'#cbd5e1',color:'#fff',border:'none',padding:10,borderRadius:9,
                      cursor:poiForm.nom.trim()?'pointer':'not-allowed',fontSize:13,fontWeight:700}}>
                    💾 Enregistrer
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Légende — repliée par défaut sur mobile (ouverte via le bouton
            flottant 📊), toujours visible sur desktop */}
        {(!isMobile || legendOpenMobile) && (
        <div style={{position:'absolute',bottom: isMobile ? 76 : 20,right:10,background:'rgba(255,255,255,.97)',border:'1px solid var(--border)',borderRadius:12,padding:'12px 14px',zIndex:900,fontSize:12,boxShadow:'var(--shadow-md)',maxWidth: isMobile ? 'calc(100vw - 30px)' : undefined}}>
          {isMobile && (
            <div style={{display:'flex',justifyContent:'flex-end',marginBottom:4}}>
              <button onClick={()=>setLegendOpenMobile(false)} aria-label="Fermer"
                style={{background:'none',border:'none',fontSize:14,cursor:'pointer',color:'var(--text-dim)'}}>✕</button>
            </div>
          )}
          <div style={{fontFamily:'Icones, monospace',fontSize:9,color:'var(--text-dim)',letterSpacing:2,marginBottom:8,textTransform:'uppercase'}}>Légende</div>
          {[['Libre','var(--rzc-green)'],['Occupé','var(--rzc-red)'],['Réservé','var(--rzc-blue)'],['Maintenance','var(--rzc-ore-gold)']].map(([l,c])=>(
            <div key={l} style={{display:'flex',alignItems:'center',gap:8,margin:'4px 0',cursor:'pointer'}}
              onClick={()=>setFilterStatut(filterStatut===l?'':l)}>
              <div style={{width:12,height:12,borderRadius:3,background:c,flexShrink:0,opacity:filterStatut&&filterStatut!==l?.4:1}}/>
              <span style={{fontWeight:filterStatut===l?700:400}}>{l} ({ps[l]||0})</span>
            </div>
          ))}
          <div style={{marginTop:8,paddingTop:8,borderTop:'1px solid var(--border)',fontSize:10,color:'var(--text-dim)'}}>{geojson?.features?.length||0} bâtiments</div>

          {/* Couches SIG (résidences / infrastructures / circulation / relief / sécurité) */}
          <div style={{marginTop:10,paddingTop:8,borderTop:'1px solid var(--border)'}}>
            <div style={{fontFamily:'Icones, monospace',fontSize:9,color:'var(--text-dim)',letterSpacing:2,marginBottom:6,textTransform:'uppercase'}}>Couches SIG</div>
            {COUCHES_TOGGLE.map(([code,label])=>(
              <label key={code} style={{display:'flex',alignItems:'center',gap:8,margin:'4px 0',cursor:'pointer',fontSize:11,fontWeight:couchesActives[code]?700:400,opacity:couchesActives[code]?1:.5}}>
                <input type="checkbox" checked={!!couchesActives[code]} onChange={()=>toggleCouche(code)} style={{cursor:'pointer'}}/>
                {label}
              </label>
            ))}
          </div>
        </div>
        )}
      </div>

      {/* Modal Import GIS */}
      {showImport && (
        <div style={{position:'fixed',inset:0,background:'rgba(15,36,71,.7)',backdropFilter:'blur(4px)',
          display:'flex',alignItems:'center',justifyContent:'center',zIndex:2000,padding:20}}
          onClick={e=>e.target===e.currentTarget&&setShowImport(false)}>
          <div style={{background:'var(--rzc-white)',borderRadius:16,width:'100%',maxWidth:520,padding:24,boxShadow:'0 20px 60px rgba(0,0,0,.3)'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:20}}>
              <div>
                <div style={{fontSize:18,fontWeight:800,color:'var(--rzc-navy)'}}>📥 Importer des données GIS</div>
                <div style={{fontSize:11,color:'var(--rzc-text-3)',marginTop:2}}>
                  {(() => { try { return JSON.parse(localStorage.getItem('rzi_gis_imports')||'[]').reduce((s,i)=>s+(i.features?.length||0),0) } catch(e){return 0} })()} entité(s) en mémoire
                </div>
              </div>
              <div style={{display:'flex',gap:6,alignItems:'center'}}>
                <button onClick={()=>{
                  if(confirm('Effacer tous les imports GIS sauvegardés?')) {
                    localStorage.removeItem('rzi_gis_imports')
                    setGeojson(null)
                    setGeoKey(k=>k+1)
                    setShowImport(false)
                  }
                }} style={{background:'#fef2f2',border:'1px solid #fecaca',color:'#dc2626',borderRadius:8,padding:'6px 10px',cursor:'pointer',fontSize:11,fontWeight:700}}>
                  🗑️ Vider
                </button>
                <button onClick={()=>setShowImport(false)} style={{background:'var(--rzc-charcoal)',border:'none',borderRadius:8,width:32,height:32,cursor:'pointer',fontSize:18}}>✕</button>
              </div>
            </div>
            {importMsg && (
              <div style={{background:importMsg.ok?'#f0fdf4':'#fef2f2',border:`1px solid ${importMsg.ok?'#bbf7d0':'#fecaca'}`,
                borderRadius:8,padding:'10px 14px',marginBottom:16,fontSize:13,color:importMsg.ok?'#16a34a':'#dc2626'}}>
                {importMsg.text}
              </div>
            )}
            <div style={{marginBottom:16}}>
              <label style={{display:'block',fontSize:11,fontWeight:700,color:'var(--rzc-text-3)',marginBottom:6}}>TYPE DE COUCHE</label>
              <select value={importLayer} onChange={e=>setImportLayer(e.target.value)}
                style={{width:'100%',border:'2px solid #e2e8f0',borderRadius:9,padding:'10px 12px',fontSize:13,outline:'none'}}>
                <option value="residence">🏠 Résidences / Bâtiments</option>
                <option value="electrique">⚡ Réseau électrique</option>
                <option value="eau_potable">💧 Eau potable</option>
                <option value="eau_usee">🚿 Eau usée</option>
                <option value="fibre">🔌 Fibre optique</option>
                <option value="genie_civil">🏗️ Génie civil</option>
                <option value="points_interet">📍 Points d'intérêt (restaurant, sport, rampe...)</option>
              </select>
            </div>
            <div style={{marginBottom:16}}>
              <label style={{display:'block',fontSize:11,fontWeight:700,color:'var(--rzc-text-3)',marginBottom:6}}>FICHIER (GeoJSON ou CSV)</label>
              <input type="file" accept=".geojson,.json,.csv"
                style={{width:'100%',border:'2px dashed #e2e8f0',borderRadius:9,padding:'16px',fontSize:13,cursor:'pointer'}}
                onChange={async e => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  setImportMsg({ok:false,text:`⏳ Lecture de ${file.name}...`})
                  try {
                    const text = await file.text()
                    let data
                    if (file.name.endsWith('.csv')) {
                      const lines = text.split('\n').filter(l=>l.trim())
                      const headers = lines[0].split(',').map(h=>h.trim().toLowerCase())
                      const features = lines.slice(1).map(line => {
                        const vals = line.split(',')
                        const props = {}
                        headers.forEach((h,i) => { props[h] = vals[i]?.trim() })
                        const lat = parseFloat(props.lat||props.latitude||0)
                        const lng = parseFloat(props.lng||props.longitude||props.lon||0)
                        return { type:'Feature', geometry:{type:'Point',coordinates:[lng,lat]}, properties:{...props,layer:importLayer} }
                      }).filter(f=>f.geometry.coordinates[0]&&f.geometry.coordinates[1])
                      data = { type:'FeatureCollection', features }
                    } else {
                      data = JSON.parse(text)
                    }
                    const count = data.features?.length || 0

                    // Points d'intérêt : import réel en base (contrairement aux
                    // autres couches ci-dessous, qui ne font qu'un affichage
                    // temporaire côté navigateur — /api/gis/import/ n'existe pas
                    // côté serveur). Ici, les points créés apparaissent comme de
                    // vrais marqueurs navigables, au même titre que ceux placés
                    // manuellement.
                    if (importLayer === 'points_interet') {
                      try {
                        const r = await poiAPI.importMasse(data)
                        setImportMsg({ok:true,text:`✅ ${r.data.crees} point(s) d'intérêt importé(s) et enregistré(s)${r.data.erreurs?.length?` (${r.data.erreurs.length} erreur(s), ex: ${r.data.erreurs[0]})`:''}`})
                        loadPois()
                      } catch (err) {
                        setImportMsg({ok:false,text:`❌ Erreur import: ${err?.response?.data?.error || err.message}`})
                      }
                      e.target.value = ''
                      return
                    }

                    // Afficher immédiatement sur la carte
                    setGeojson(prev => {
                      const existing = prev?.features || []
                      // Ajouter la couche aux features existantes
                      const newFeatures = data.features.map(f => ({
                        ...f,
                        properties: { ...f.properties, layer: importLayer, imported: true }
                      }))
                      const merged = {
                        type: 'FeatureCollection',
                        features: [...existing, ...newFeatures]
                      }
                      // Persister dans localStorage
                      try {
                        const stored = JSON.parse(localStorage.getItem('rzi_gis_imports') || '[]')
                        stored.push({ layer:importLayer, features:newFeatures, date:new Date().toISOString() })
                        localStorage.setItem('rzi_gis_imports', JSON.stringify(stored.slice(-20)))
                      } catch(e) {}
                      return merged
                    })
                    setGeoKey(k => k+1)

                    setImportMsg({ok:true,text:`✅ ${count} entité(s) affichées sur la carte — Couche: ${importLayer}`})
                    const BASE = API_BASE
                    const token = localStorage.getItem('access_token') || ''
                    fetch(`${BASE}/api/gis/import/`, {
                      method:'POST',
                      headers:{'Content-Type':'application/json','Authorization':`Bearer ${token}`},
                      body: JSON.stringify({layer:importLayer, geojson:data})
                    }).catch(()=>{})
                  } catch(err) {
                    setImportMsg({ok:false,text:`❌ Erreur: ${err.message}`})
                  }
                }}/>
              <div style={{fontSize:11,color:'var(--rzc-text-4)',marginTop:6}}>Formats acceptés: GeoJSON (.geojson, .json) et CSV avec colonnes lat/lon</div>
            </div>
            <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
              <button onClick={()=>{setShowImport(false);setImportMsg(null)}}
                style={{background:'var(--rzc-charcoal)',border:'none',borderRadius:9,padding:'10px 20px',cursor:'pointer',fontSize:13}}>
                Fermer
              </button>
              <a href="data:text/csv;charset=utf-8,nom,latitude,longitude,type%0AResidence B1,6.3702,-5.2012,residence"
                download="template_gis.csv"
                style={{background:'var(--rzc-navy)',color:'var(--rzc-white)',border:'none',borderRadius:9,padding:'10px 20px',cursor:'pointer',fontSize:13,fontWeight:700,textDecoration:'none',display:'flex',alignItems:'center',gap:6}}>
                📋 Template CSV
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Modal édition bâtiment */}
      {editBat && (
        <div onClick={e=>e.target===e.currentTarget&&setEditBat(null)}
          style={{position:'fixed',inset:0,background:'rgba(0,0,0,.5)',backdropFilter:'blur(4px)',
            display:'flex',alignItems:'center',justifyContent:'center',zIndex:3000,padding:20}}>
          <div style={{background:'var(--rzc-white)',borderRadius:16,padding:24,width:'100%',maxWidth:400}}>
            <div style={{fontWeight:800,fontSize:17,marginBottom:16,color:'var(--rzc-navy)'}}>✏️ {editBat.residence}</div>
            <label style={{fontSize:11,fontWeight:700,color:'var(--rzc-text-3)',display:'block',marginBottom:4}}>STATUT</label>
            <select id="edit-bat-statut" defaultValue={editBat.statut}
              style={{width:'100%',border:'2px solid #e2e8f0',borderRadius:9,padding:'10px 12px',fontSize:13,marginBottom:16}}>
              {['Libre','Occupé','Réservé','Maintenance'].map(s=><option key={s}>{s}</option>)}
            </select>
            <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
              <button onClick={()=>setEditBat(null)}
                style={{background:'var(--rzc-charcoal)',border:'none',borderRadius:9,padding:'10px 20px',cursor:'pointer'}}>Annuler</button>
              <button onClick={async()=>{
                const BASE=API_BASE
                const token=localStorage.getItem('access_token')||''
                const statut=document.getElementById('edit-bat-statut')?.value
                await fetch(`${BASE}/api/batiments/${editBat.id}/`,{
                  method:'PATCH',headers:{'Content-Type':'application/json','Authorization':`Bearer ${token}`},
                  body:JSON.stringify({statut})
                }).catch(()=>{})
                setEditBat(null)
                window.location.reload()
              }} style={{background:'var(--rzc-navy)',color:'var(--rzc-white)',border:'none',borderRadius:9,
                padding:'10px 20px',cursor:'pointer',fontWeight:700}}>💾 Sauvegarder</button>
            </div>
          </div>
        </div>
      )}

      {renamePoi && (
        <div onClick={()=>setRenamePoi(null)} style={{position:'fixed',inset:0,background:'rgba(15,23,42,.6)',backdropFilter:'blur(4px)',zIndex:3000,display:'flex',alignItems:'center',justifyContent:'center',padding:16}}>
          <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:16,width:'100%',maxWidth:380,overflow:'hidden',boxShadow:'0 20px 60px rgba(0,0,0,.3)'}}>
            <div style={{padding:'14px 18px',background:'linear-gradient(135deg,#0F2A5C,#081B3D)',borderBottom:'3px solid #D4A017',color:'#fff',fontWeight:700,fontSize:16}}>✏️ Renommer l'infrastructure</div>
            <div style={{padding:18}}>
              <input autoFocus value={renamePoi.nom} onChange={e=>setRenamePoi(r=>({...r,nom:e.target.value}))}
                onKeyDown={e=>{ if(e.key==='Enter') enregistrerRenommage(); if(e.key==='Escape') setRenamePoi(null) }}
                maxLength={100} style={{width:'100%',boxSizing:'border-box',padding:'10px 12px',minHeight:40,fontSize:16,border:'1px solid #D8DEE9',borderRadius:10,outline:'none'}}/>
              <div style={{display:'flex',justifyContent:'flex-end',gap:8,marginTop:14}}>
                <button onClick={()=>setRenamePoi(null)} style={{background:'#fff',border:'1px solid #D8DEE9',color:'#334155',minHeight:40,padding:'8px 18px',borderRadius:10,cursor:'pointer',fontWeight:600}}>Annuler</button>
                <button onClick={enregistrerRenommage} style={{background:'#D4A017',color:'#0F2A5C',border:'none',minHeight:40,padding:'8px 20px',borderRadius:10,cursor:'pointer',fontWeight:700}}>Enregistrer</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
