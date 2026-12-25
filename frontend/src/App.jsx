
import React, { lazy, Suspense, Component, useState, useEffect } from 'react'
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom'
import { espaceDe } from './utils/espace'
import { useStore } from './store'
import { useInactivityLogout } from './hooks/useInactivityLogout'
import { auth, sessionRefusee, parametres } from './api'
import { isAdminUser } from './constants/roleNav'
import Login from './pages/Login'
import Layout from './components/Layout'
import { estNatif, verrouActive } from './utils/natif'
import ToastContainer from './components/ToastContainer'
const Dashboard = lazy(() => import('./pages/Dashboard'))
const MapPage = lazy(() => import('./pages/MapPage'))
const MissionControl = lazy(() => import('./pages/MissionControl'))
const AssistantIA    = lazy(() => import('./pages/AssistantIA'))
const InductionCamp  = lazy(() => import('./pages/InductionCamp'))
const CentreOperationnel = lazy(() => import('./pages/CentreOperationnel'))
const AnnuairePage = lazy(() => import('./pages/AnnuairePage'))
const ReservationsPage = lazy(() => import('./pages/ReservationsPage'))
const Residences = lazy(() => import('./pages/Residences'))
const Personnel = lazy(() => import('./pages/Personnel'))
const Evenements = lazy(() => import('./pages/Evenements'))
const Historique = lazy(() => import('./pages/Historique'))
const Voyages = lazy(() => import('./pages/Voyages'))
const Restauration = lazy(() => import('./pages/Restauration'))
const RestaurantsGestion = lazy(() => import('./pages/RestaurantsGestion'))
const Maintenance = lazy(() => import('./pages/Maintenance'))
const Plaintes = lazy(() => import('./pages/Plaintes'))
const MonCompte = lazy(() => import('./pages/MonCompte'))
const Analytics   = lazy(() => import('./pages/Analytics'))
const RapportsPage = lazy(() => import('./pages/RapportsPage'))
const Boutique = lazy(() => import('./pages/Boutique'))
const BarClient = lazy(() => import('./pages/BarClient'))
const AuditPage = lazy(() => import('./pages/AuditPage'))
const StatusPage = lazy(() => import('./pages/StatusPage'))
const InductionPage = lazy(() => import('./pages/InductionPage'))
const InductionAdmin = lazy(() => import('./pages/InductionAdmin'))
const EquipementsEPI = lazy(() => import('./pages/EquipementsEPI'))
const SalleControle = lazy(() => import('./pages/SalleControle'))
const WorkflowHub = lazy(() => import('./pages/WorkflowHub'))
const BoutiquePOS = lazy(() => import('./pages/BoutiquePOS'))
const Parametrage = lazy(() => import('./pages/Parametrage'))
const Presences = lazy(() => import('./pages/Presences'))

const Demandes = lazy(() => import('./pages/Demandes'))
const DemandesGuestHouse = lazy(() => import('./pages/DemandesGuestHouse'))
const GuestHouse = lazy(() => import('./pages/GuestHouse'))
const WarehouseGuestHouse = lazy(() => import('./pages/WarehouseGuestHouse'))   // entrepôt de la Guest House (18/12/2026)
const TableauBordGuestHouse = lazy(() => import('./pages/TableauBordGuestHouse'))
const ResidencesGuestHouse = lazy(() => import('./pages/GuestHouse').then(m => ({ default: m.ResidencesGuestHouse })))
const RapportsGuestHouse = lazy(() => import('./pages/GuestHouse').then(m => ({ default: m.RapportsGuestHouse })))
const HistoriqueGuestHouse = lazy(() => import('./pages/GuestHouse').then(m => ({ default: m.HistoriqueGuestHouse })))
const Conduite = lazy(() => import('./pages/Conduite'))
const Sos = lazy(() => import('./pages/Sos'))
const SejoursHotel = lazy(() => import('./pages/SejoursHotel'))
const Notifications = lazy(() => import('./pages/Notifications'))
const Planning = lazy(() => import('./pages/Planning'))
const Expatries = lazy(() => import('./pages/Expatries'))
const Parcours = lazy(() => import('./pages/Parcours'))
const Sorties = lazy(() => import('./pages/Sorties'))
const Guides = lazy(() => import('./pages/Guides'))
const FonctionsNatives = lazy(() => import('./components/FonctionsNatives'))
const chargerAccueil = () => import('./pages/Accueil')
const Accueil = lazy(chargerAccueil)
// Résident déjà connu sur cet appareil : on précharge son écran d'accueil
// en parallèle du reste, au lieu d'attendre la fin du Layout.
try {
  const u = JSON.parse(localStorage.getItem('rzc_user') || 'null')
  if (u && !(u.is_staff || u.is_superuser) && localStorage.getItem('access_token')) chargerAccueil()
} catch {}
import { PWAInstallButton } from './components/PWAInstall'
import EventNotifBanner from './components/EventNotifBanner'
import AlerteLive from './components/AlerteLive'
import PushActivation from './components/PushActivation'
import { useTheme } from './hooks/useTheme'

// ── Enregistrement Service Worker (offline mode) ──────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(reg => {
        // Sync au retour du réseau
        window.addEventListener('online', () => {
          if (reg.sync) reg.sync.register('rzi-sync').catch(() => {})
          reg.active?.postMessage({ type: 'SYNC_NOW' })
        })
      })
      .catch(() => {})
  })
}


// ── Global Error Boundary ─────────────────────────────────────
class GlobalErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null, stack: '' } }
  static getDerivedStateFromError(error) { return { hasError: true, error } }
  componentDidCatch(error, info) {
    console.error('[RZI ErrorBoundary]', error, info)
    // Composants touchés : permet de savoir QUEL écran a planté (message Leaflet seul = illisible)
    this.setState({ stack: String(info?.componentStack || '').split('\n').slice(0, 8).join('\n') })
  }
  // Vide les données locales susceptibles d'être périmées/corrompues (cache API, imports GIS,
  // caches du service worker) SANS déconnecter l'utilisateur.
  viderCacheLocal = async () => {
    try {
      Object.keys(localStorage).filter(k => k.startsWith('rzi_api_cache') || k === 'rzi_gis_imports').forEach(k => localStorage.removeItem(k))
      if (window.caches) (await caches.keys()).forEach(n => caches.delete(n))
      const regs = await navigator.serviceWorker?.getRegistrations?.()
      ;(regs || []).forEach(r => r.unregister())
    } catch { /* best effort */ }
    window.location.href = '/'
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{padding:40,textAlign:'center',fontFamily:'Icones, sans-serif'}}>
          <div style={{fontSize:48,marginBottom:16}}>⚠️</div>
          <div style={{fontSize:20,fontWeight:700,color:'#dc2626',marginBottom:8}}>
            Une erreur s'est produite
          </div>
          <div style={{fontSize:13,color:'#64748b',marginBottom:24}}>
            {this.state.error?.message || 'Erreur inattendue'}
          </div>
          {this.state.stack && (
            <details style={{fontSize:11,color:'#94a3b8',marginBottom:16,textAlign:'left',maxWidth:560,margin:'0 auto 16px'}}>
              <summary style={{cursor:'pointer',textAlign:'center'}}>Détails techniques</summary>
              <pre style={{whiteSpace:'pre-wrap'}}>{this.state.stack}</pre>
            </details>
          )}
          <button onClick={this.viderCacheLocal}
            style={{background:'#f1f5f9',color:'#334155',border:'1px solid #cbd5e1',borderRadius:10,
              padding:'10px 18px',cursor:'pointer',fontSize:13,fontWeight:600,marginRight:8}}>
            🧹 Vider le cache local
          </button>
          <button onClick={()=>{ this.setState({hasError:false,error:null}); window.location.href='/' }}
            style={{background:'#1e3a8a',color:'#fff',border:'none',borderRadius:10,
              padding:'10px 24px',cursor:'pointer',fontSize:14,fontWeight:700}}>
            🔄 Retour au tableau de bord
          </button>
        </div>
      )
    }
    return this.props.children
  }
}


// Handle 404.html redirect for SPA routing
const urlParams = new URLSearchParams(window.location.search)
const redirect = urlParams.get('redirect')
if (redirect && redirect !== '/') {
  window.history.replaceState(null, '', redirect)
}

function PrivateRoute({ children }) {
  const token = useStore(s => s.token)
  return token ? children : <Navigate to="/login" replace />
}

// Dashboard = vue camp-wide reservee a l'admin. Les non-admins n'arrivent
// jamais ici : la garde de routes de Layout les renvoie vers leur accueil
// (avant, seuls 4 roles etaient rediriges - boutique, hse, manager...
// atterrissaient sur le Dashboard admin).
function RoleHome() {
  const { user, espace } = useStore()
  // Espace Guest House (Admin Guest House, ou Super Admin qui l'a choisi) : son accueil est un tableau de bord d'ADMINISTRATEUR (la supervision Guest House),
  // jamais l'accueil résident / agent (16/12/2026).
  if (espaceDe(user, espace) === 'guesthouse') {
    return <Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>Chargement...</div>}><TableauBordGuestHouse /></Suspense>
  }
  if (user && !isAdminUser(user)) return <Navigate to="/accueil" replace />
  return <Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#94a3b8'}}>Chargement...</div>}><Dashboard /></Suspense>
}

// Admin Guest House : même rubrique que le camp, mais la page de SON périmètre (Résidences, Rapports — 16/12/2026)
function SelonAdminGH({ gh, children }) {
  const { user, espace } = useStore()
  return espaceDe(user, espace) === 'guesthouse' ? gh : children
}

// /accueil = espace résident ; un Admin Guest House est renvoyé vers son tableau de bord d'admin.
function AccueilSelonRole() {
  const { user } = useStore()
  if (user?.profile?.role === 'admin_guesthouse' && !isAdminUser(user)) return <Navigate to="/" replace />
  return <Suspense fallback={<div style={{minHeight:"100%",background:"#06142E"}}/>}><Accueil /></Suspense>
}

// Bar & Boutique : vue de gestion (caisse, stock...) pour l'admin et le
// gérant du bar (rôle 'boutique') ; vue « Mon bar » (carte, mon bon, mes
// consommations) pour tous les autres résidents.
function BoutiqueSelonProfil() {
  const { user } = useStore()
  const gestion = isAdminUser(user) || user?.profile?.role === 'boutique'   // l'Admin GH a SON warehouse (/warehouse)
  return gestion ? <Boutique /> : <BarClient />
}

// Pages hors Layout (plein ecran) reservees a l'admin.
function AdminOnly({ children }) {
  const { user } = useStore()
  if (!user) return <div style={{padding:40,textAlign:'center',color:'#94a3b8'}}>⏳</div>
  return isAdminUser(user) ? children : <Navigate to="/" replace />
}

function InactivityWarning() {
  const [show, setShow] = useState(false)
  const [secs, setSecs] = useState(60)
  useEffect(() => {
    const h = (e) => { setSecs(e.detail?.remaining || 60); setShow(true) }
    window.addEventListener('inactivity-warning', h)
    return () => window.removeEventListener('inactivity-warning', h)
  }, [])
  if (!show) return null
  return (
    <div style={{
      position:'fixed', bottom:80, left:'50%', transform:'translateX(-50%)',
      background:'#1e3a8a', color:'#fff', padding:'12px 20px', borderRadius:12,
      boxShadow:'0 8px 32px rgba(30,58,138,.4)', zIndex:9999,
      display:'flex', alignItems:'center', gap:12, fontSize:13, maxWidth:'calc(100vw - 32px)'
    }}>
      ⏱️ {estNatif() && verrouActive() ? 'Verrouillage' : 'Déconnexion'} dans <b>{secs}s</b>
      <button onClick={()=>{setShow(false);document.dispatchEvent(new Event('mousemove'))}}
        style={{background:'#f0a500',color:'#000',border:'none',padding:'5px 14px',borderRadius:8,cursor:'pointer',fontWeight:700,fontSize:12}}>
        Rester
      </button>
    </div>
  )
}

function InactivityGuard() {
  useInactivityLogout()
  return null
}

// Keep Render awake — ping every 14 minutes
const BACKEND = (import.meta.env.VITE_API_URL||'')
if (BACKEND) {
  setInterval(() => {
    fetch(`${BACKEND}/api/auth/me/`, {headers:{Authorization:`Bearer ${localStorage.getItem('access_token')||''}`}}).catch(()=>{})
  }, 14 * 60 * 1000)
}


// ── Keep-alive Render: ping toutes les 13 minutes pour éviter le sleep ──
function useKeepAlive() {
  React.useEffect(() => {
    const BACKEND = (() => {
      const v = import.meta.env.VITE_API_URL
      if (v) return v.replace(/\/+$/, '')
      const h = window.location.hostname
      if (h.includes('frontend')) return 'https://' + h.replace('frontend', 'backend')
      return 'http://localhost:8000'
    })()
    const ping = () => fetch(`${BACKEND}/api/ping/`, { method: 'GET', mode: 'no-cors' }).catch(() => {})
    ping() // ping immédiat au démarrage
    const id = setInterval(ping, 13 * 60 * 1000) // toutes les 13 min
    return () => clearInterval(id)
  }, [])
}

export default function App() {
  const { token, setUser, logout, setLogoUrl } = useStore()
  useTheme()
  useEffect(() => {
    let arrete = false, minuterie = null
    if (token) {
      // Déconnexion seulement si le serveur REFUSE la session. S'il ne répond pas (redémarrage après une mise à jour, réseau coupé),
      // on garde la session et la file d'attente hors ligne, et on réessaie. Le Router redirige vers /login via ProtectedRoute.
      const lireProfil = () => auth.me().then(r => arrete || setUser(r.data)).catch(e => {
        if (arrete) return
        if (sessionRefusee(e)) logout()
        else minuterie = setTimeout(lireProfil, 6000)
      })
      lireProfil()
      // Charge le logo personnalise sauvegarde (s'il existe) des le demarrage.
      // Avant ce correctif, le logo change dans Parametrage ne s'appliquait
      // que dans LA session ou l'admin venait de l'uploader - setLogoUrl()
      // n'etait jamais appele ailleurs, donc apres un rafraichissement ou
      // pour tout autre utilisateur, le logo par defaut revenait meme si
      // le nouveau logo etait bien enregistre cote serveur.
      parametres.list().then(r => {
        const logoParam = r.data?.find?.(p => p.cle === 'logo_base64')
        const mimeParam = r.data?.find?.(p => p.cle === 'logo_mime')
        if (logoParam?.valeur) {
          setLogoUrl(`data:${mimeParam?.valeur || 'image/png'};base64,${logoParam.valeur}`)
        }
        const nomParam = r.data?.find?.(p => p.cle === 'nom_application')
        if (nomParam?.valeur) {
          document.title = `${nomParam.valeur} — ERP GIS`
        }
      }).catch(() => {})
    }
    return () => { arrete = true; clearTimeout(minuterie) }
  }, [token])

  return (
    <GlobalErrorBoundary>
    <>
      {/* Monte au niveau racine (pas dans Layout) : doit survivre a une
          redirection vers /login (ex: session expiree pendant une action)
          - dans Layout, il disparaissait exactement au moment ou le
          message de deconnexion aurait du s'afficher. */}
      <ToastContainer />
      <InactivityWarning />
      {token && <EventNotifBanner />}
      {token && <AlerteLive />}
      {token && <PushActivation />}
      <InactivityGuard />
      <PWAInstallButton />
      <Suspense fallback={null}><FonctionsNatives /></Suspense>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/salle-controle" element={<PrivateRoute><AdminOnly><Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#94a3b8'}}>⏳</div>}><SalleControle /></Suspense></AdminOnly></PrivateRoute>} />
        <Route path="/" element={<PrivateRoute><Layout /></PrivateRoute>}>
          <Route index element={<RoleHome />} />
          <Route path="carte" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><MapPage /></Suspense>} />
          <Route path="residences" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><SelonAdminGH gh={<ResidencesGuestHouse />}><Residences /></SelonAdminGH></Suspense>} />
          <Route path="personnel" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Personnel /></Suspense>} />
          <Route path="evenements" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Evenements /></Suspense>} />
          <Route path="historique" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><SelonAdminGH gh={<HistoriqueGuestHouse />}><Historique /></SelonAdminGH></Suspense>} />
          <Route path="voyages" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Voyages /></Suspense>} />
          <Route path="restauration" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Restauration /></Suspense>} />
          <Route path="restaurants" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><RestaurantsGestion /></Suspense>} />
          <Route path="maintenance" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Maintenance /></Suspense>} />
          <Route path="plaintes" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Plaintes /></Suspense>} />
          <Route path="analytics" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><Analytics /></Suspense>} />
          <Route path="demandes" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><SelonAdminGH gh={<DemandesGuestHouse />}><Demandes /></SelonAdminGH></Suspense>}/>
          <Route path="warehouse" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>⏳ Chargement...</div>}><WarehouseGuestHouse /></Suspense>}/>
          <Route path="guesthouse" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><GuestHouse /></Suspense>}/>
          <Route path="audit" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><AuditPage /></Suspense>} />
          <Route path="boutique" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><BoutiqueSelonProfil /></Suspense>} />
          <Route path="mon-compte" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><MonCompte /></Suspense>} />
          <Route path="parametrage" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Parametrage /></Suspense>} />
          <Route path="status"     element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><StatusPage /></Suspense>} />
          <Route path="presences"  element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Presences /></Suspense>} />
          <Route path="rapports" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳</div>}><SelonAdminGH gh={<RapportsGuestHouse />}><RapportsPage /></SelonAdminGH></Suspense>} />
          <Route path="workflows" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><WorkflowHub /></Suspense>} />
          <Route path="induction-camp" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#94a3b8'}}>⏳</div>}><InductionCamp /></Suspense>} />
          <Route path="induction-admin" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#94a3b8'}}>⏳</div>}><InductionAdmin /></Suspense>} />
          <Route path="epi" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#94a3b8'}}>⏳</div>}><EquipementsEPI /></Suspense>} />
              <Route path="induction" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><InductionPage /></Suspense>} />
          <Route path="boutique-pos" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><BoutiquePOS /></Suspense>} />
          <Route path="accueil" element={<AccueilSelonRole />} />
          <Route path="guides" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Guides /></Suspense>} />
          <Route path="notifications" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>Chargement…</div>}><Notifications /></Suspense>} />
          <Route path="planning" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>Chargement…</div>}><Planning /></Suspense>} />
          <Route path="expatries" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>Chargement…</div>}><Expatries /></Suspense>} />
          <Route path="expatries/:id" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>Chargement…</div>}><Expatries /></Suspense>} />
          <Route path="hotels" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>Chargement…</div>}><SejoursHotel /></Suspense>} />
          <Route path="parcours" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>Chargement…</div>}><Parcours /></Suspense>} />
          <Route path="sorties" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#64748b"}}>Chargement…</div>}><Sorties /></Suspense>} />
          <Route path="sos" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Sos /></Suspense>} />
          <Route path="conduite" element={<Suspense fallback={<div style={{padding:40,textAlign:"center",color:"#94a3b8"}}>⏳ Chargement...</div>}><Conduite /></Suspense>} />
          <Route path="rotations" element={<Suspense fallback={<div role="status" style={{padding:40,textAlign:'center',color:'#475569'}}>Chargement…</div>}><SelonAdminGH gh={<MissionControl guesthouse />}><MissionControl /></SelonAdminGH></Suspense>} />
          <Route path="annuaire" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><AnnuairePage /></Suspense>} />
          <Route path="reservations" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><ReservationsPage /></Suspense>} />
          <Route path="assistant" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><AssistantIA /></Suspense>}/>
          <Route path="operations" element={<Suspense fallback={<div style={{padding:40,textAlign:'center',color:'#64748b'}}>⏳ Chargement...</div>}><CentreOperationnel /></Suspense>}/>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
    </GlobalErrorBoundary>
  )
}
