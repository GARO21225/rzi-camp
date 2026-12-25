import React, { useState, useEffect, useRef, lazy, Suspense } from 'react'
import { alarme } from '../utils/pulse'
import { evenements as evtAPI, alertes as alertesAPI, groupesDiffusion as groupesAPI, personnel as personnelAPI, API_BASE } from '../api'
import { useStore } from '../store'
import { toast, confirmDialog } from '../toast'
import { useIsMobile } from '../hooks/useIsMobile'
import { useNavigate } from 'react-router-dom'
import TicketsPapier from '../components/TicketsPapier'
const StatsBoissons = lazy(() => import('../components/StatsBoissons'))
const ScanneursEvenement = lazy(() => import('../components/ScanneursEvenement'))
const RapportEvenement = lazy(() => import('../components/RapportEvenement'))
const Tombola = lazy(() => import('../components/Tombola'))
import { imprimerHtml } from '../utils/impression'
import { planchesTickets } from '../utils/ticketsPapier'
import BoutonPowerPoint from '../components/BoutonPowerPoint'
import { DELAIS_SCAN } from '../utils/delaisScan'
import { vibrer } from '../utils/natif'

const TYPE_COLORS = {
  reunion:{ bg:'rgba(37,99,235,.12)', color:'var(--rzc-blue)', icon:'👥' },
  securite:{ bg:'rgba(220,38,38,.12)', color:'#dc2626', icon:'🚨' },
  formation:{ bg:'rgba(124,58,237,.12)', color:'#7c3aed', icon:'📚' },
  social:{ bg:'rgba(22,163,74,.12)', color:'#16a34a', icon:'🎉' },
  sport:{ bg:'rgba(234,88,12,.12)', color:'#ea580c', icon:'⚽' },
  alerte:{ bg:'rgba(220,38,38,.18)', color:'#dc2626', icon:'⚠️' },
  maintenance:{ bg:'rgba(100,116,139,.12)', color:'var(--rzc-text-3)', icon:'🔧' },
  autre:{ bg:'rgba(240,165,0,.12)', color:'#d08800', icon:'📌' },
}

// Scanner camera reel pour les QR d'evenement - meme motif que QRScanner
// dans Restauration.jsx (html5-qrcode), adapte a scannerQr(). Avant cet
// ajout, la modale Scanner ne proposait qu'un champ texte malgre son
// icone 📷 - source de confusion ("le scanner ne s'ouvre pas").
function EvtQRScanner({ evenementId, onResult }) {
  const [phase, setPhase] = useState('init')
  const [msg, setMsg] = useState('')
  const scannerRef = useRef(null)
  const cooldown = useRef(false)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    startCamera()
    return () => { alive.current = false; stopCamera() }
  }, [evenementId])

  async function stopCamera() {
    if (scannerRef.current) {
      try { await scannerRef.current.stop() } catch {}
      try { scannerRef.current.clear() } catch {}
      scannerRef.current = null
    }
  }

  async function startCamera() {
    await stopCamera()
    if (!alive.current) return
    setPhase('init'); setMsg('')
    try {
      const { Html5Qrcode } = await import('html5-qrcode')
      if (!alive.current) return
      const s = new Html5Qrcode('evt_qr_viewport')
      scannerRef.current = s
      await s.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 200, height: 200 } },
        async (decoded) => {
          if (cooldown.current || !alive.current) return
          cooldown.current = true
          setPhase('loading'); setMsg('')
          try {
            const r = await evtAPI.scannerQr(evenementId, decoded)
            if (!alive.current) return
            setPhase(r.data.valid ? 'ok' : r.data.trop_tot ? 'tropTot' : 'already')
            setMsg(r.data.valid
              ? (r.data.boissons_total > 1 ? `Boisson ${r.data.boissons_servies}/${r.data.boissons_total} · reste ${r.data.boissons_restantes}` : '')
              : (r.data.erreur||''))
            vibrer(r.data.valid ? 'succes' : 'alerte')
            onResult({ ok:true, ...r.data })
          } catch (e) {
            if (!alive.current) return
            setPhase(e.response?.data?.trop_tot ? 'tropTot' : 'error')
            setMsg(e.response?.data?.erreur || 'Code non reconnu')
            vibrer('alerte')
            onResult({ ok:false, ...(e.response?.data||{}) })
          }
          setTimeout(() => {
            if (!alive.current) return
            cooldown.current = false
            setPhase('scan'); setMsg('')
          }, 3000)
        },
        () => {}
      )
      setPhase('scan')
    } catch {
      if (!alive.current) return
      setPhase('nocam')
      setMsg("Caméra indisponible — vérifiez l'autorisation d'accès, ou utilisez la saisie manuelle ci-dessous")
    }
  }

  const CFG = {
    init:    { bg:'#1e293b', icon:'📡', text:'Démarrage…' },
    scan:    { bg:'#1e293b', icon:'📷', text:'Scanner actif' },
    loading: { bg:'#78350f', icon:'⏳', text:'Validation…' },
    ok:      { bg:'#14532d', icon:'✅', text: msg||'Accès validé' },
    already: { bg:'#7c2d12', icon:'⛔', text: msg||'Déjà scanné' },
    tropTot: { bg:'#92400e', icon:'⏱️', text: msg||'Trop tôt pour ce code' },
    error:   { bg:'#450a0a', icon:'❌', text: msg||'QR non reconnu' },
    nocam:   { bg:'#1e1e2e', icon:'📵', text:'Caméra indisponible' },
  }
  const cfg = CFG[phase] || CFG.scan

  return (
    <div style={{ borderRadius:12, overflow:'hidden', border:`2px solid ${cfg.bg}`, marginBottom:14 }}>
      <div style={{ background:cfg.bg, padding:'8px 12px', display:'flex', alignItems:'center', gap:8 }}>
        <span style={{ color: '#fff', fontSize:18 }}>{cfg.icon}</span>
        <span style={{ color:'#fff', fontWeight:700, fontSize:12 }}>{cfg.text}</span>
      </div>
      <div style={{ background:'#000', position:'relative', minHeight:180 }}>
        <div id="evt_qr_viewport" style={{ width:'100%', minHeight:180 }} />
      </div>
      {phase==='nocam' && <div style={{ padding:'8px 12px', fontSize:11, color:'#dc2626', background:'#fef2f2' }}>{msg}</div>}
    </div>
  )
}
const STATUT_COLORS = {
  planifie:{ bg:'rgba(37,99,235,.1)', color:'var(--rzc-blue)', label:'Planifié' },
  en_cours:{ bg:'rgba(22,163,74,.1)', color:'#16a34a', label:'En cours' },
  termine:{ bg:'rgba(100,116,139,.1)', color:'var(--rzc-text-3)', label:'Terminé' },
  annule:{ bg:'rgba(220,38,38,.1)', color:'#dc2626', label:'Annulé' },
}

const inp = { background:'var(--surface2)', border:'1px solid var(--border)', color:'var(--text)', padding:'8px 12px', borderRadius:8, fontSize:13, outline:'none', fontFamily:'inherit', width:'100%', boxSizing:'border-box', minWidth:0 }
const todayDT = new Date().toISOString().slice(0,16)

export default function Evenements() {
  const isMobile = useIsMobile()
  const { user } = useStore()
  const role = (user?.is_staff || user?.is_superuser) ? 'admin' : (user?.profile?.role || 'agent')
  const isAdmin = user?.is_staff === true || user?.is_superuser === true || user?.profile?.role === 'admin'

  const navigate = useNavigate()
  const [events, setEvents] = useState([])
  const [alertes, setAlertes] = useState([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState('agenda')
  const [listeScannesModal, setListeScannesModal] = useState(null)
  const [personnesScannees, setPersonnesScannees] = useState(null)
  const chargerPersonnesScannees = async (id) => {
    setPersonnesScannees(null)
    try {
      const r = await evtAPI.personnesScannees(id)
      setPersonnesScannees(r.data)
    } catch(e) { toast.error("Erreur de chargement") }
  }
  const [modal, setModal] = useState(false)
  const [alerteModal, setAlerteModal] = useState(false)
  const [notifResult, setNotifResult] = useState(null)
  const [qrModal, setQrModal] = useState(null)        // { evt } en cours de generation
  const [personnelPourQui, setPersonnelPourQui] = useState('')  // admin seulement: generer pour un tiers
  const [personnelListe, setPersonnelListe] = useState([])
  const [qrResult, setQrResult] = useState(null)       // reponse du serveur (image + token)
  const [boissonChoix, setBoissonChoix] = useState('')
  const [scanneursModal, setScanneursModal] = useState(null)   // évènement dont on choisit les scanneurs
  const [scanModal, setScanModal] = useState(null)     // evenement en cours de scan
  const [scanToken, setScanToken] = useState('')
  const [scanResult, setScanResult] = useState(null)
  const [ticketsCreation, setTicketsCreation] = useState({ alcool:'', sucrerie:'', alcool_sucrerie:'' })  // tickets papier saisis dans « Créer un événement »
  const [ticketsModal, setTicketsModal] = useState(null)  // évènement dont on imprime les tickets papier
  const [rapportModal, setRapportModal] = useState(null)   // rapport complet (graphiques) d'un évènement
  const [statsModal, setStatsModal] = useState(null)      // évènement dont on affiche les statistiques des boissons
  const [tombola, setTombola] = useState(null)            // 🎰 tombola en direct (plein écran)
  const [form, setForm] = useState({
    titre:'', description:'', type_event:'reunion', lieu:'Salle polyvalente Camp RZI',
    date_debut:todayDT, date_fin:'', obligatoire:false, qr_requis:false, boissons_par_qr:1, boissons_categories:{}, delai_entre_scans:60, propose_boisson:false, envoyer_sms:false, groupe_diffusion:'', image_base64:''
  })
  const [imageAgrandie, setImageAgrandie] = useState(null)
  // Image facultative : réduite dans le téléphone / navigateur (1280 px, JPEG) avant l'envoi
  const choisirImage = (fichier) => {
    if (!fichier) return
    const lecteur = new FileReader()
    lecteur.onload = () => {
      const img = new Image()
      img.onload = () => {
        const max = 1280, k = Math.min(1, max / Math.max(img.width, img.height))
        const c = document.createElement('canvas')
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
        setForm(f => ({ ...f, image_base64: c.toDataURL('image/jpeg', 0.82) }))
      }
      img.onerror = () => toast.error('Image illisible')
      img.src = lecteur.result
    }
    lecteur.readAsDataURL(fichier)
  }
  const [groupes, setGroupes] = useState([])
  const [alerteForm, setAlerteForm] = useState({ message:'', type_alerte:'info' })

  const load = () => {
    setLoading(true)
    evtAPI.list().then(r => setEvents(r.data.results||r.data)).finally(()=>setLoading(false))
    alertesAPI.list().then(r => setAlertes(r.data.results||r.data))
  }
  useEffect(()=>{ load() },[])
  useEffect(()=>{
    groupesAPI.list().then(r=>{
      const liste = r.data.results || r.data
      setGroupes(liste)
      const defaut = liste.find(g=>g.est_defaut)
      if (defaut) setForm(f=>({...f, groupe_diffusion: defaut.id}))
    }).catch(()=>{})
  },[])

  const createEvt = async () => {
    if (!form.titre||!form.date_debut) return toast.error('Titre et date de début obligatoires')
    // Champs facultatifs vides → null : « date_fin: '' » faisait échouer TOUTE création sans date de fin
    const boissonsCat = Object.fromEntries(Object.entries(form.boissons_categories || {})
      .map(([k, v]) => [k, Math.min(50, Math.max(0, parseInt(v, 10) || 0))]).filter(([, v]) => v > 0))
    const payload = { ...form, boissons_categories: boissonsCat, boissons_par_qr: Math.min(50, Math.max(1, parseInt(form.boissons_par_qr, 10) || 1)), date_fin: form.date_fin || null, groupe_diffusion: form.groupe_diffusion || null, notifier_residents: true }
    const nb = Object.fromEntries(Object.entries(ticketsCreation).map(([k, v]) => [k, Math.max(0, parseInt(v, 10) || 0)]))
    const totalTickets = Object.values(nb).reduce((a, b) => a + b, 0)
    try {
      const r = await evtAPI.create(payload)
      setModal(false)
      setForm(f => ({ ...f, image_base64: '' }))
      setTicketsCreation({ alcool:'', sucrerie:'', alcool_sucrerie:'' })
      setNotifResult(r.data.residents_notifies)
      if (payload.envoyer_sms) {
        if (r.data.sms_prevus > 0) toast.success(`📱 ${r.data.sms_prevus} SMS en cours d'envoi (environ 1 par seconde)`)
        else toast.info('📱 Aucun SMS envoyé : activez « SMS pour les événements » dans Paramétrage, ou personne ciblée sans numéro.')
      }
      load()
      // Tickets papier anonymes (personnes non inscrites) demandés dans le formulaire : créés puis imprimés
      if (totalTickets > 0 && r.data?.id) {
        try {
          const t = await evtAPI.creerTicketsPapier(r.data.id, nb)
          const liste = await evtAPI.ticketsPapier(r.data.id, { de: t.data.de, a: t.data.a, qr: 1 })
          imprimerHtml(planchesTickets(liste.data.tickets || [], r.data), `Tickets — ${r.data.titre}`)
          toast.success(`${t.data.crees} tickets créés — impression lancée`)
        } catch (e2) { toast.error(e2.response?.data?.error || 'Tickets non créés : réessayez avec 🎟️ Tickets papier') }
      }
    } catch(e) {
      // Message lisible (« Titre : ce champ est obligatoire ») au lieu du JSON brut affiché en vert
      const d = e.response?.data
      const txt = d && typeof d === 'object' ? (d.error || Object.entries(d).map(([k, v]) => `${k} : ${[].concat(v).join(' ')}`).join(' · ')) : e.message
      toast.error(`Création impossible — ${txt}`)
    }
  }

  const notifier = async (id, titre) => {
    const r = await evtAPI.notifier(id)
    toast.success(`✅ ${r.data.residents_notifies} résident(s) ciblé(s) pour "${titre}" — ${r.data.nouveaux ?? 0} nouvelle(s) notification(s)${r.data.nouveaux === 0 ? ' (déjà tous notifiés)' : ''}${r.data.sms_prevus ? ` — 📱 ${r.data.sms_prevus} SMS en cours d'envoi` : ''}`)
  }

  const deleteEvt = async (id, titre) => {
    if (!await confirmDialog(`Supprimer "${titre}" ?`)) return
    try { await evtAPI.delete(id); toast.success('Événement supprimé'); load() } catch(e) { toast.error(e.response?.data?.error||e.message) }
  }
  const changerStatut = async (id, statut) => {
    await evtAPI.changerStatut(id, statut); load()
  }

  const createAlerte = async () => {
    if (!alerteForm.message) return toast.success('Message obligatoire')
    await alertesAPI.create(alerteForm)
    setAlerteModal(false); setAlerteForm({ message:'', type_alerte:'info' }); load()
  }

  const now = new Date()
  // Le statut ('planifie'/'en_cours'/'termine'/'annule') est desormais
  // TOUJOURS a jour : le backend cloture automatiquement tout evenement
  // planifie/en_cours dont la fin (reelle si "date_fin" renseignee, sinon
  // 4h apres le debut par defaut) est depassee, a chaque fois que la liste
  // des evenements est chargee (voir EvenementViewSet._cloturer_evenements_perimes
  // cote backend). Avant ce correctif backend, un "delai de grace" de 24h
  // etait recalcule ICI cote frontend, et seulement applique a CERTAINS
  // ecrans (le compteur KPI "En cours" l'appliquait, l'onglet "En cours"
  // lui-meme non) - un evenement de la veille au soir restait donc affiche
  // "En cours" le lendemain apres-midi. Plus besoin de dupliquer cette
  // logique ici : on se fie simplement au champ statut renvoye par l'API.
  const upcoming = events.filter(e => e.statut === 'planifie')
  const enCoursListe = events.filter(e => e.statut === 'en_cours')
  // Les événements passés (terminés / annulés) vivent dans Historique → Événements passés
  const actifs = events.filter(e => e.statut !== 'termine' && e.statut !== 'annule')

  const ALERTE_COLORS = { info:'var(--rzc-blue)', warning:'#d08800', danger:'#dc2626', success:'#16a34a' }

  return (
    <div style={{ padding: isMobile ? '16px' : '20px 24px', width:'100%', boxSizing:'border-box' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems: isMobile ? 'baseline' : 'flex-start', marginBottom:16, flexWrap:'wrap', gap:10 }}>
        <div>
          <h2 style={{ fontSize: isMobile ? 20 : 19, fontWeight:700, color: isMobile ? '#0F1A2E' : 'var(--blue)' }}>{isMobile ? 'Événements' : '📅 Événements du Camp'}</h2>
          {isMobile ? (
            <span style={{ fontSize:12.5, color:'#5B6472', fontWeight:600 }}>{actifs.length} actif(s)</span>
          ) : (
            <p style={{ fontSize:12, color:'var(--text-dim)', marginTop:3 }}>Notifications aux résidents · alertes avec sirène en temps réel</p>
          )}
        </div>
          <div style={{ display:'flex', gap:8 }}>
            {isMobile ? (
              isAdmin && (
                <button onClick={()=>setAlerteModal(true)} aria-label="Déclencher une alerte"
                  style={{ background:'rgba(220,38,38,.1)', color:'#dc2626', border:'1px solid rgba(220,38,38,.3)', width:36, height:36, borderRadius:9, cursor:'pointer', fontSize:15 }}>
                  🚨
                </button>
              )
            ) : (
              isAdmin && (
                <>
                  <button onClick={()=>{ alarme() || toast.warning('Cliquez d\'abord sur la page pour autoriser le son') }} title="Tester la sirène sur cet appareil" style={{ background:'var(--surface2)', color:'var(--text-dim)', border:'1px solid var(--border)', padding:'7px 12px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>
                    🔊 Tester le son
                  </button>
                  <button onClick={()=>setAlerteModal(true)} style={{ background:'rgba(220,38,38,.1)', color:'#dc2626', border:'1px solid rgba(220,38,38,.3)', padding:'7px 14px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>
                    ⚠️ Alerte
                  </button>
                  <button onClick={()=>setModal(true)} style={{ background:'var(--rzc-navy)', color:'var(--rzc-white)', border:'none', padding:'7px 16px', borderRadius:8, cursor:'pointer', fontSize:13, fontWeight:700 }}>
                    + Créer événement
                  </button>
                </>
              )
            )}
          </div>

      </div>

      {/* FAB "+" — créer un événement, comme sur la maquette validée (admin uniquement :
          la création est réservée aux admins côté backend, le bouton ne doit pas
          apparaître pour les autres rôles sous peine de mener à un 403). */}
      {isMobile && isAdmin && (
        <button onClick={()=>setModal(true)} aria-label="Créer un événement"
          style={{ position:'fixed', right:16, bottom:'calc(98px + var(--zone-bas))',
            width:54, height:54, borderRadius:27, background:'#C9972B', border:'none',
            boxShadow:'0 6px 16px rgba(201,151,43,.4)', display:'flex', alignItems:'center', justifyContent:'center',
            cursor:'pointer', zIndex:90 }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0F2A5C" strokeWidth="2.4" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
        </button>
      )}

      {/* Alertes actives */}
      {alertes.length > 0 && (
        <div style={{ marginBottom:16 }}>
          {alertes.map(a => (
            <div key={a.id} style={{ background:`${ALERTE_COLORS[a.type_alerte]}15`, border:`1px solid ${ALERTE_COLORS[a.type_alerte]}40`, borderRadius:10, padding:'10px 14px', marginBottom:8, display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div>
                <span style={{ color:ALERTE_COLORS[a.type_alerte], fontWeight:700, fontSize:12, textTransform:'uppercase', marginRight:8 }}>{a.type_alerte}</span>
                <span style={{ fontSize:13 }}>{a.message}</span>
              </div>
              {isAdmin && <button onClick={()=>alertesAPI.desactiver(a.id).then(load)} style={{ background:'none', border:'none', color:'var(--text-dim)', cursor:'pointer', fontSize:12 }}>✕ Désactiver</button>}
            </div>
          ))}
        </div>
      )}

      {/* Notification success */}
      {notifResult !== null && (
        <div style={{ background:'rgba(22,163,74,.1)', border:'1px solid rgba(22,163,74,.3)', borderRadius:10, padding:'12px 16px', marginBottom:16, display:'flex', justifyContent:'space-between', alignItems:'center' }}>
          <span style={{ color:'#16a34a', fontWeight:700 }}>✅ Événement créé — {notifResult} résident(s) notifié(s) automatiquement</span>
          <button onClick={()=>setNotifResult(null)} style={{ background:'none', border:'none', cursor:'pointer', color:'#16a34a', fontSize:16 }}>✕</button>
        </div>
      )}

      {/* KPIs — masqués sur mobile (la maquette validée n'en montre pas ;
          le nombre d'actifs est déjà affiché dans l'en-tête juste au-dessus) */}
      {!isMobile && (
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))', gap:10, marginBottom:16 }}>
        {[
          [events.length - actifs.length,'Passés','var(--blue)','🗂️'],
          [upcoming.length,'À venir','#16a34a','🗓️'],
          [enCoursListe.length,'En cours','#ea580c','▶️'],
          [alertes.length,'Alertes actives','#dc2626','⚠️'],
        ].map(([v,l,c,ic])=>(
          <div key={l} style={{ background:'var(--rzc-white)', border:'1px solid var(--border)', borderRadius:10, padding:'12px 14px', borderTop:`3px solid ${c}`, boxShadow:'var(--shadow)' }}>
            <div style={{ fontFamily:'Icones, monospace', fontSize:24, fontWeight:700, color:c }}>{v}</div>
            <div style={{ fontSize:11, color:'var(--text-dim)', marginTop:4, textTransform:'uppercase', letterSpacing:1 }}>{ic} {l}</div>
          </div>
        ))}
      </div>
      )}

      <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1fr) 340px', gap:20, alignItems:'start' }}>
      <div style={{ minWidth:0 }}>
      {/* Tabs — chips défilables horizontalement sur mobile (4 onglets ne
          tiennent pas confortablement sur 390px en largeur égale) */}
      <div style={{ display:'flex', gap: isMobile ? 8 : 2, marginBottom:16,
        background: isMobile ? 'transparent' : 'var(--surface2)', borderRadius:10,
        padding: isMobile ? 0 : 4, border: isMobile ? 'none' : '1px solid var(--border)',
        overflowX: isMobile ? 'auto' : 'visible' }}>
        {[['agenda','📅 À venir'],['encours','▶️ En cours'],['tous','📋 Tout']].map(([k,l])=>(
          <button key={k} onClick={()=>setTab(k)}
            style={ isMobile ? {
              flexShrink:0, padding:'7px 14px', borderRadius:99, border:`1px solid ${tab===k?'var(--rzc-navy,#0F2A5C)':'var(--border)'}`,
              cursor:'pointer', fontSize:12, fontWeight:600, whiteSpace:'nowrap',
              background: tab===k ? 'var(--rzc-navy,#0F2A5C)' : '#fff', color: tab===k ? '#fff' : 'var(--text-dim)',
            } : { flex:1, padding:'8px 0', borderRadius:8, border:'none', cursor:'pointer', fontSize:12, fontWeight:600,
              background:tab===k?'var(--rzc-white)':'transparent', color:tab===k?'var(--blue)':'var(--text-dim)',
              boxShadow:tab===k?'var(--shadow)':'none', transition:'background-color 150ms ease-out, color 150ms ease-out, box-shadow 150ms ease-out' }}>
            {l}
          </button>
        ))}
      </div>

      <div style={{ display:'flex', justifyContent:'flex-end', marginBottom:10 }}>
        <a href="/historique?tab=evenements" onClick={e=>{ e.preventDefault(); navigate('/historique?tab=evenements') }}
          style={{ padding:'6px 12px', borderRadius:8, textDecoration:'none', fontSize:12, fontWeight:700, background:'#e2e8f0', color:'#475569', cursor:'pointer' }}>
          🗂️ Événements passés (Historique)
        </a>
      </div>

      {/* Personne désignée pour scanner : accès direct, quel que soit l'onglet ouvert */}
      {!isAdmin && actifs.filter(e => e.peut_scanner).map(e => (
        <div key={e.id} style={{ background:'#0f2a5c', color:'#fff', borderRadius:14, padding:14, marginBottom:12, display:'flex', alignItems:'center', gap:12, flexWrap:'wrap' }}>
          <div style={{ flex:'1 1 160px', minWidth:0 }}>
            <div style={{ fontSize:12, color:'#cbd5e1' }}>Vous êtes désigné(e) pour scanner</div>
            <div style={{ fontSize:15, fontWeight:700 }}>{e.titre}</div>
          </div>
          <button onClick={()=>{setScanModal(e); setScanToken(''); setScanResult(null)}}
            style={{ background:'#f2a600', color:'#1a1206', border:'none', borderRadius:10, minHeight:48, padding:'0 22px', fontSize:15, fontWeight:800, cursor:'pointer', flex: isMobile ? '1 1 100%' : '0 0 auto' }}>
            📷 Scanner
          </button>
        </div>
      ))}

      {/* Events list */}
      {loading ? <div style={{ padding:32, textAlign:'center', color:'var(--text-dim)' }}>Chargement...</div> : (
        <div>
          {(tab==='agenda'?upcoming : tab==='encours'?enCoursListe : actifs).map(evt => {
            const tc = TYPE_COLORS[evt.type_event] || TYPE_COLORS.autre
            // Le statut renvoye par l'API est toujours a jour (cloture
            // automatique cote backend - voir le commentaire sur `past` /
            // `enCoursListe` plus haut) : plus besoin de recalculer un etat
            // "echu" ici, ni de bouton "Historiser" separe du "Terminer"
            // normal - un evenement en retard apparait directement "Terminé".
            const estTermine = evt.statut === 'termine' || evt.statut === 'annule'
            const sc = STATUT_COLORS[evt.statut] || STATUT_COLORS.planifie
            return (
              <div key={evt.id} style={ isMobile ? {
                  background:'#fff', border: estTermine ? '1px solid rgba(15,26,46,.10)' : evt.statut==='en_cours' ? '1px solid rgba(22,163,74,.35)' : '1px solid rgba(15,26,46,.10)',
                  borderRadius:14, padding:13, marginBottom:10, display:'flex', flexDirection:'column', gap:12, opacity:estTermine?0.7:1, minWidth:0, maxWidth:'100%', boxSizing:'border-box', overflow:'hidden',
                } : { background:'var(--rzc-white)', border:'1px solid var(--border)', borderRadius:12, padding:16, marginBottom:10, boxShadow:'var(--shadow)', display:'flex', flexDirection:'column', gap:12, opacity:estTermine?0.7:1, borderLeft:`4px solid ${tc.color}` }}>
                <div style={{ display:'flex', gap: isMobile ? 12 : 14, width: isMobile ? '100%' : 'auto' }}>
                  {/* Image de l'événement si présente, sinon icône du type */}
                  {evt.image_url ? (
                    <img src={API_BASE + evt.image_url} alt="" loading="lazy" onClick={() => setImageAgrandie(API_BASE + evt.image_url)}
                      style={{ width: isMobile ? 56 : 72, height: isMobile ? 56 : 72, borderRadius: isMobile ? 10 : 12, objectFit:'cover', flexShrink:0, cursor:'zoom-in', background:tc.bg }}/>
                  ) : (
                  <div style={{ width: isMobile ? 40 : 52, height: isMobile ? 40 : 52, borderRadius: isMobile ? 10 : 12, background:tc.bg, display:'flex', alignItems:'center', justifyContent:'center', fontSize: isMobile ? 18 : 24, flexShrink:0 }}>
                    {tc.icon}
                  </div>
                  )}
                  <div style={{ flex:1, minWidth:0 }}>
                    {isMobile ? (
                      <>
                        <p style={{ margin:0, fontSize:13.5, fontWeight:700, color:'#0F1A2E' }}>{evt.titre}</p>
                        <p style={{ margin:'3px 0 0', fontSize:11.5, color:'#5B6472', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                          {new Date(evt.date_debut).toLocaleDateString('fr-FR',{weekday:'short',day:'numeric',month:'short'})} · {new Date(evt.date_debut).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}{evt.lieu?` · ${evt.lieu}`:''}
                        </p>
                        <div style={{ display:'flex', gap:6, marginTop:6, flexWrap:'wrap' }}>
                          {evt.obligatoire && <span style={{ background:'rgba(220,38,38,.10)', color:'#DC2626', fontSize:10, fontWeight:700, borderRadius:99, padding:'2px 8px' }}>Obligatoire</span>}
                          {evt.statut==='en_cours' && <span style={{ background:'rgba(22,163,74,.12)', color:'#16A34A', fontSize:10, fontWeight:700, borderRadius:99, padding:'2px 8px' }}>● En cours</span>}
                          {estTermine && <span style={{ background:'rgba(15,26,46,.08)', color:'#5B6472', fontSize:10, fontWeight:700, borderRadius:99, padding:'2px 8px' }}>{sc.label}</span>}
                          {evt.qr_requis && !estTermine && <span style={{ background:'rgba(37,99,235,.10)', color:'#2563EB', fontSize:10, fontWeight:700, borderRadius:99, padding:'2px 8px' }}>QR requis</span>}
                        </div>
                      </>
                    ) : (
                    <>
                    <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', marginBottom:4 }}>
                      <div style={{ fontWeight:700, fontSize:14, color:'var(--blue)' }}>{evt.titre}</div>
                      {evt.obligatoire && <span style={{ background:'rgba(220,38,38,.1)', color:'#dc2626', fontSize:10, padding:'2px 7px', borderRadius:20, fontWeight:700 }}>OBLIGATOIRE</span>}
                      <span style={{ background:sc.bg, color:sc.color, fontSize:10, padding:'2px 8px', borderRadius:20, fontWeight:700 }}>{sc.label}</span>
                      <span style={{ background:tc.bg, color:tc.color, fontSize:10, padding:'2px 8px', borderRadius:20 }}>{evt.type_label}</span>
                    </div>
                    <div style={{ fontSize:12, color:'var(--text-dim)', marginBottom:6, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{evt.description}</div>
                    <div style={{ display:'flex', gap:14, fontSize:11, color:'var(--text-dim)', flexWrap:'wrap' }}>
                      <span>📅 {new Date(evt.date_debut).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'})} à {new Date(evt.date_debut).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}</span>
                      {evt.lieu && <span>📍 {evt.lieu}</span>}
                      <span>👤 {evt.cree_par_nom}</span>
                      {evt.nb_notifies>0 && <span style={{ color:'#16a34a', fontWeight:700 }}>🔔 {evt.nb_notifies} résidents notifiés</span>}
                      {evt.qr_requis && (
                        isAdmin ? (
                          <span onClick={()=>{setListeScannesModal(evt); chargerPersonnesScannees(evt.id)}}
                            style={{ color:'#7c3aed', fontWeight:700, cursor:'pointer', textDecoration:'underline' }}>
                            🎫 {evt.nb_qr_scannes} / {evt.nb_qr_generes} scannés{evt.boissons_par_qr > 1 ? ` · 🍹 ${evt.nb_boissons_servies || 0} boissons servies` : ''} — voir la liste
                          </span>
                        ) : (
                          <span style={{ color:'#7c3aed', fontWeight:700 }}>🎫 {evt.nb_qr_scannes} / {evt.nb_qr_generes} scannés</span>
                        )
                      )}
                    </div>
                    </>
                    )}
                  </div>
                </div>

                {/* Actions — colonne étroite sur desktop, ligne défilante
                    pleine largeur sous la carte sur mobile (pattern chip) */}
                <div style={{ display:'flex', flexDirection:'row', gap:6, flexShrink:0, flexWrap:'wrap',
                  ...(isMobile ? {} : { paddingTop:10, borderTop:'1px solid var(--border)' }) }}>
                  {evt.qr_requis && !estTermine && (
                    <button onClick={()=>{
                        setQrModal({evt}); setQrResult(null); setBoissonChoix(''); setPersonnelPourQui('')
                        if (isAdmin && personnelListe.length===0) personnelAPI.list().then(r=>setPersonnelListe(r.data.results||r.data||[])).catch(()=>{})
                      }}
                      style={{ background:'rgba(240,165,0,.12)', color:'#d08800', border:'1px solid rgba(240,165,0,.25)',
                        padding:'6px 12px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700, flexShrink:0, alignSelf: isMobile ? 'auto' : 'flex-start' }}>
                      🎫 Mon QR
                    </button>
                  )}
                  {isAdmin && !estTermine && (
                    <button onClick={()=>{setScanModal(evt); setScanToken(''); setScanResult(null)}}
                      style={{ background:'rgba(124,58,237,.1)', color:'#7c3aed', border:'1px solid rgba(124,58,237,.2)', padding:'5px 10px', fontSize:11, borderRadius:7, cursor:'pointer', fontWeight:700 }}>
                      📷 Scanner
                    </button>
                  )}
                  {isAdmin && (
                    <>
                      {!estTermine && (
                        <button onClick={()=>setScanneursModal(evt)}
                          style={{ background:'rgba(124,58,237,.06)', color:'#6d28d9', border:'1px solid rgba(124,58,237,.2)', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}>
                          👥 Qui scanne ?{evt.nb_scanneurs ? ` (${evt.nb_scanneurs})` : ''}
                        </button>
                      )}
                      <button onClick={()=>setTombola(evt)}
                        style={{ background:'linear-gradient(135deg,#f5b301,#d97706)', color:'#1a1206', border:'none', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:800 }}>
                        🎰 Tombola
                      </button>
                      <button onClick={()=>setStatsModal(evt)}
                        style={{ background:'rgba(22,163,74,.1)', color:'#15803d', border:'1px solid rgba(22,163,74,.25)', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}>
                        📊 Stats boissons
                      </button>
                      <button onClick={()=>setRapportModal(evt)}
                        style={{ background:'rgba(30,58,138,.08)', color:'#1e3a8a', border:'1px solid rgba(30,58,138,.25)', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}>
                        📈 Rapport complet
                      </button>
                      <BoutonPowerPoint evtId={evt.id} style={{ fontSize:11, minHeight:0, padding:'5px 10px' }} />
                      {/* Tickets anonymes pour des personnes NON inscrites : sur tout évènement, sans « QR requis » */}
                      {!estTermine && (
                        <button onClick={()=>setTicketsModal(evt)}
                          style={{ background:'rgba(15,42,92,.08)', color:'#0f2a5c', border:'1px solid rgba(15,42,92,.2)', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}>
                          🎟️ Tickets papier
                        </button>
                      )}
                      {!estTermine && (
                        <button onClick={()=>notifier(evt.id,evt.titre)} style={{ background:'rgba(37,99,235,.1)', color:'var(--rzc-blue)', border:'1px solid rgba(37,99,235,.2)', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}>
                          🔔 Notifier
                        </button>
                      )}
                      {evt.statut==='planifie' && <button onClick={()=>changerStatut(evt.id,'en_cours')} style={{ background:'rgba(22,163,74,.1)', color:'#16a34a', border:'1px solid rgba(22,163,74,.2)', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11 }}>▶ Démarrer</button>}
                      {evt.statut==='en_cours' && <button onClick={()=>changerStatut(evt.id,'termine')} style={{ background:'rgba(100,116,139,.1)', color:'var(--rzc-text-3)', border:'1px solid rgba(100,116,139,.2)', padding:'5px 10px', borderRadius:7, cursor:'pointer', fontSize:11 }}>⏹ Terminer</button>}
                      {isAdmin && <button onClick={()=>deleteEvt(evt.id,evt.titre)}
                      style={{background:'rgba(220,38,38,.08)',color:'#dc2626',border:'1px solid rgba(220,38,38,.15)',padding:'5px 10px',borderRadius:7,cursor:'pointer',fontSize:11}}>🗑 Suppr.</button>}
                    {['planifie','en_cours'].includes(evt.statut) && <button onClick={()=>changerStatut(evt.id,'annule')} style={{ background:'rgba(220,38,38,.1)', color:'#dc2626', border:'1px solid rgba(220,38,38,.2)', padding:'4px 8px', borderRadius:7, cursor:'pointer', fontSize:10 }}>✕ Annuler</button>}
                    </>
                  )}
                </div>
              </div>
            )
          })}
          {(tab==='agenda'?upcoming:tab==='encours'?enCoursListe:actifs).length===0 && (
            <div style={{ background:'var(--rzc-white)', border:'1px solid var(--border)', borderRadius:12, padding:40, textAlign:'center', color:'var(--text-dim)', boxShadow:'var(--shadow)' }}>
              <div style={{ fontSize:40, marginBottom:12 }}>📅</div>
              <div style={{ fontSize:14 }}>{tab==='agenda'?"Aucun événement à venir":"Aucun événement"}</div>
            </div>
          )}
        </div>
      )}

      </div>
      {!isMobile && (
        <aside style={{ display:'flex', flexDirection:'column', gap:14, position:'sticky', top:12 }}>
          <div style={{ background:'var(--rzc-white)', border:'1px solid var(--border)', borderRadius:12, padding:14, boxShadow:'var(--shadow)' }}>
            <div style={{ fontSize:12, fontWeight:800, textTransform:'uppercase', letterSpacing:1, color:'#ea580c', marginBottom:10 }}>▶ En cours ({enCoursListe.length})</div>
            {enCoursListe.length===0 ? <div style={{ fontSize:12, color:'var(--text-dim)' }}>Rien en ce moment.</div> : enCoursListe.map(e=>(
              <div key={e.id} style={{ padding:'7px 0', borderTop:'1px solid var(--border)' }}>
                <div style={{ fontSize:13, fontWeight:700 }}>{e.titre}</div>
                <div style={{ fontSize:11, color:'var(--text-dim)' }}>{e.lieu||'—'}</div>
              </div>
            ))}
          </div>
          <div style={{ background:'var(--rzc-white)', border:'1px solid var(--border)', borderRadius:12, padding:14, boxShadow:'var(--shadow)' }}>
            <div style={{ fontSize:12, fontWeight:800, textTransform:'uppercase', letterSpacing:1, color:'#16a34a', marginBottom:10 }}>🗓️ Prochains ({upcoming.length})</div>
            {upcoming.length===0 ? <div style={{ fontSize:12, color:'var(--text-dim)' }}>Aucun événement planifié.</div> : [...upcoming].sort((x,y)=>new Date(x.date_debut)-new Date(y.date_debut)).slice(0,6).map(e=>{
              const d = new Date(e.date_debut)
              return (
                <div key={e.id} style={{ display:'flex', gap:10, padding:'8px 0', borderTop:'1px solid var(--border)' }}>
                  <div style={{ width:44, textAlign:'center', background:'var(--surface2)', borderRadius:8, padding:'4px 0', flexShrink:0 }}>
                    <div style={{ fontSize:17, fontWeight:800, lineHeight:1 }}>{d.getDate()}</div>
                    <div style={{ fontSize:9.5, textTransform:'uppercase', color:'var(--text-dim)' }}>{d.toLocaleDateString('fr-FR',{month:'short'})}</div>
                  </div>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:13, fontWeight:700, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{e.titre}</div>
                    <div style={{ fontSize:11, color:'var(--text-dim)' }}>{d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}{e.lieu?` · ${e.lieu}`:''}</div>
                  </div>
                </div>
              )
            })}
          </div>
          {alertes.length>0 && (
            <div style={{ background:'rgba(220,38,38,.06)', border:'1px solid rgba(220,38,38,.25)', borderRadius:12, padding:14 }}>
              <div style={{ fontSize:12, fontWeight:800, textTransform:'uppercase', letterSpacing:1, color:'#dc2626', marginBottom:8 }}>🚨 Alertes actives ({alertes.length})</div>
              {alertes.map(a=><div key={a.id} style={{ fontSize:12.5, padding:'5px 0', borderTop:'1px solid rgba(220,38,38,.15)' }}>{a.message}</div>)}
            </div>
          )}
        </aside>
      )}
      </div>

      {/* CREATE MODAL */}
      {modal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2000, padding:16 }}>
          <div style={{ background:'var(--rzc-white)', borderRadius:16, width:'100%', maxWidth:520, maxHeight:'90vh', overflowY:'auto', boxShadow:'0 20px 60px rgba(0,0,0,.25)' }}>
            <div style={{ padding:'16px 20px', background:'var(--blue)', borderRadius:'16px 16px 0 0', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <h3 style={{ color:'var(--rzc-white)', fontSize:15 }}>📅 Créer un événement</h3>
              <button onClick={()=>setModal(false)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'var(--rzc-white)', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:'18px 20px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(min(220px,100%),1fr))', gap:12 }}>
              {[
                ['Titre *','titre','text','1 / -1'],
                ['Type','type_event','select-type',''],
                ['Lieu','lieu','text',''],
                ['Date début *','date_debut','datetime-local',''],
                ['Date fin','date_fin','datetime-local',''],
                ['Description','description','textarea','1 / -1'],
              ].map(([l,k,t,gc])=>(
                <div key={k} style={{ gridColumn:gc||'auto' }}>
                  <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>{l}</label>
                  {t==='textarea'
                    ? <textarea value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})} rows={3} style={{ ...inp, resize:'vertical' }}/>
                    : t==='select-type'
                    ? <select value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})} style={inp}>
                        {Object.entries(TYPE_COLORS).map(([v,{icon}])=>(
                          <option key={v} value={v}>{icon} {v.charAt(0).toUpperCase()+v.slice(1)}</option>
                        ))}
                      </select>
                    : <input type={t} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})} style={inp}/>
                  }
                </div>
              ))}
              <div style={{ gridColumn:'1 / -1' }}>
                <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>
                  📷 Image (facultatif)
                </label>
                {form.image_base64 ? (
                  <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                    <img src={form.image_base64} alt="Aperçu" style={{ width:96, height:64, objectFit:'cover', borderRadius:8, border:'1px solid var(--border)' }}/>
                    <button type="button" onClick={()=>setForm(f=>({...f,image_base64:''}))}
                      style={{ background:'#fef2f2', color:'#dc2626', border:'1px solid #fecaca', padding:'6px 12px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>Retirer</button>
                  </div>
                ) : (
                  <input type="file" accept="image/*" onChange={e=>choisirImage(e.target.files?.[0])} style={{ fontSize:12.5 }}/>
                )}
                <div style={{ fontSize:10.5, color:'var(--text-dim)', marginTop:3 }}>Affichée dans la liste et dans la notification du téléphone.</div>
              </div>
              <div style={{ gridColumn:'1 / -1', border:'1px solid var(--border)', borderRadius:10, padding:'10px 12px', background:'var(--surface2)' }}>
                <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:6, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>
                  🎟️ Tickets papier (personnes non inscrites)
                </label>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(3,minmax(0,1fr))', gap:8 }}>
                  {[['alcool','🍺 Alcool'],['sucrerie','🥤 Sucrerie'],['alcool_sucrerie','🍺🥤 Les deux']].map(([k,l])=>(
                    <label key={k} style={{ fontSize:12, fontWeight:700, minWidth:0 }}>{l}
                      <input type="number" min="0" max="2000" inputMode="numeric" placeholder="0" value={ticketsCreation[k]}
                        onChange={e=>setTicketsCreation(t=>({...t,[k]:e.target.value}))} style={{ ...inp, marginTop:4, textAlign:'center', fontWeight:700 }}/>
                      <span style={{ display:'block', fontSize:10.5, fontWeight:600, color:'var(--text-dim)', marginTop:6 }}>🍹 Boissons / code</span>
                      <input type="number" min="1" max="50" inputMode="numeric" placeholder={String(form.boissons_par_qr || 1)}
                        value={form.boissons_categories?.[k] ?? ''} aria-label={`Boissons par code — ${l}`}
                        onChange={e=>setForm({...form, boissons_categories:{...(form.boissons_categories||{}), [k]:e.target.value}})}
                        style={{ ...inp, marginTop:3, textAlign:'center', fontWeight:700 }}/>
                    </label>
                  ))}
                </div>
                <div style={{ fontSize:10.5, color:'var(--text-dim)', marginTop:5 }}>Imprimés à la création (A4, 15 par page). Laisser 0 si aucun.</div>
                <label style={{ display:'flex', alignItems:'center', gap:10, marginTop:10, fontSize:12.5, fontWeight:700 }}>
                  🍹 Boissons par personne (par défaut)
                  <input type="number" min="1" max="50" inputMode="numeric" value={form.boissons_par_qr}
                    onChange={e=>setForm({...form, boissons_par_qr:e.target.value})} aria-label="Nombre de boissons par QR ou ticket"
                    style={{ ...inp, width:70, textAlign:'center', fontWeight:800 }}/>
                </label>
                <div style={{ fontSize:10.5, color:'var(--text-dim)', marginTop:3 }}>
                  = nombre de scans acceptés par QR personnel et par ticket papier (1 scan = 1 boisson servie), sauf nombre propre à une catégorie ci-dessus. Imprimé sur les tickets.
                </div>
                <label style={{ display:'flex', alignItems:'center', gap:10, marginTop:10, fontSize:12.5, fontWeight:700 }}>
                  ⏱️ Délai entre 2 scans du même code
                  <select value={form.delai_entre_scans} onChange={e=>setForm({...form, delai_entre_scans:Number(e.target.value)})}
                    aria-label="Délai entre deux scans du même code" style={{ ...inp, width:'auto', fontWeight:700 }}>
                    {DELAIS_SCAN.map(d => <option key={d.v} value={d.v}>{d.l}</option>)}
                  </select>
                </label>
                <div style={{ fontSize:10.5, color:'var(--text-dim)', marginTop:3 }}>Un code rescanné trop tôt est refusé (et non compté) : évite les doubles « flash » par erreur.</div>
              </div>
              <div style={{ gridColumn:'1 / -1' }}>
                <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>
                  Qui reçoit la notification ?
                </label>
                <select value={form.groupe_diffusion} onChange={e=>setForm({...form,groupe_diffusion:e.target.value})} style={inp}>
                  <option value="">— Aucune notification automatique —</option>
                  {groupes.map(g=><option key={g.id} value={g.id}>{g.nom} ({g.nb_personnes})</option>)}
                </select>
                <div style={{ fontSize:10.5, color:'var(--text-dim)', marginTop:3 }}>
                  Groupes gérés depuis Paramétrage → Groupes de diffusion.
                </div>
              </div>
              <div style={{ gridColumn:'1 / -1', display:'flex', alignItems:'center', gap:10 }}>
                <input type="checkbox" id="oblig" checked={form.obligatoire} onChange={e=>setForm({...form,obligatoire:e.target.checked})} style={{ width:16, height:16 }}/>
                <label htmlFor="oblig" style={{ fontSize:13, cursor:'pointer' }}>Participation obligatoire</label>
              </div>
              <div style={{ gridColumn:'1 / -1', display:'flex', alignItems:'center', gap:10 }}>
                <input type="checkbox" id="envsms" checked={!!form.envoyer_sms} onChange={e=>setForm({...form,envoyer_sms:e.target.checked})} style={{ width:16, height:16 }}/>
                <label htmlFor="envsms" style={{ fontSize:13, cursor:'pointer' }}>📱 Envoyer aussi par SMS <span style={{ fontSize:11, color:'#64748b' }}>(1 SMS par personne ciblée ayant un numéro — si « SMS pour les événements » est activé dans Paramétrage)</span></label>
              </div>
              <div style={{ gridColumn:'1 / -1', display:'flex', alignItems:'center', gap:10 }}>
                <input type="checkbox" id="qrreq" checked={form.qr_requis} onChange={e=>setForm({...form,qr_requis:e.target.checked, propose_boisson: e.target.checked ? form.propose_boisson : false})} style={{ width:16, height:16 }}/>
                <label htmlFor="qrreq" style={{ fontSize:13, cursor:'pointer' }}>🎫 QR à l'entrée (« Mon QR » — ex: barbecue)</label>
              </div>
              {form.qr_requis && (
                <div style={{ gridColumn:'1 / -1', marginLeft:26, fontSize:11.5, color:'#0f2a5c', background:'rgba(15,42,92,.06)', borderRadius:8, padding:'7px 10px', lineHeight:1.4 }}>
                  Chaque résident peut générer son QR (« Mon QR »). Pour des <b>tickets papier anonymes</b> à imprimer, utilisez ensuite le bouton <b>🎟️ Tickets papier</b> sur la carte de l'évènement.
                </div>
              )}
              {form.qr_requis && (
                <div style={{ gridColumn:'1 / -1', display:'flex', alignItems:'center', gap:10, marginLeft:26 }}>
                  <input type="checkbox" id="boisson" checked={form.propose_boisson} onChange={e=>setForm({...form,propose_boisson:e.target.checked})} style={{ width:16, height:16 }}/>
                  <label htmlFor="boisson" style={{ fontSize:13, cursor:'pointer' }}>🍺🥤 Proposer un choix alcool / sucrerie à la génération du QR</label>
                </div>
              )}
            </div>
            <div style={{ padding:'10px 20px', background:'rgba(22,163,74,.06)', borderTop:'1px solid rgba(22,163,74,.15)', fontSize:12, color:'#16a34a', fontWeight:600 }}>
              🔔 Les résidents actifs seront automatiquement notifiés à la création
            </div>
            <div style={{ padding:'14px 20px', borderTop:'1px solid var(--border)', display:'flex', justifyContent:'flex-end', gap:10 }}>
              <button onClick={()=>setModal(false)} style={{ background:'var(--surface2)', border:'1px solid var(--border)', color:'var(--text)', padding:'8px 16px', borderRadius:8, cursor:'pointer', fontSize:13 }}>Annuler</button>
              <button onClick={createEvt} style={{ background:'var(--rzc-navy)', color:'var(--rzc-white)', border:'none', padding:'8px 18px', borderRadius:8, cursor:'pointer', fontSize:13, fontWeight:700 }}>🚀 Créer & Notifier</button>
            </div>
          </div>
        </div>
      )}

      {imageAgrandie && (
        <div onClick={()=>setImageAgrandie(null)} style={{ position:'fixed', inset:0, zIndex:3000, background:'rgba(15,23,42,.85)', display:'flex', alignItems:'center', justifyContent:'center', padding:16, cursor:'zoom-out' }}>
          <img src={imageAgrandie} alt="" style={{ maxWidth:'100%', maxHeight:'100%', borderRadius:12 }}/>
        </div>
      )}

      {/* ALERTE MODAL */}
      {alerteModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2000, padding:16 }}>
          <div style={{ background:'var(--rzc-white)', borderRadius:14, width:'100%', maxWidth:420, boxShadow:'0 20px 60px rgba(0,0,0,.25)' }}>
            <div style={{ padding:'14px 18px', background:'#dc2626', borderRadius:'14px 14px 0 0', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <h3 style={{ color:'var(--rzc-white)', fontSize:15 }}>⚠️ Alerte</h3>
              <button onClick={()=>setAlerteModal(false)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'var(--rzc-white)', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:'18px 20px' }}>
              <div style={{ marginBottom:12 }}>
                <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>Type</label>
                <div style={{ display:'flex', gap:8 }}>
                  {[['info','ℹ️ Info','var(--rzc-blue)'],['warning','⚠️ Attention','#d08800'],['danger','🚨 Urgent','#dc2626'],['success','✅ OK','#16a34a']].map(([v,l,c])=>(
                    <button key={v} onClick={()=>setAlerteForm({...alerteForm,type_alerte:v})}
                      style={{ flex:1, padding:'7px 4px', borderRadius:8, border:`2px solid ${alerteForm.type_alerte===v?c:'var(--border)'}`, background:alerteForm.type_alerte===v?`${c}15`:'var(--surface2)', color:alerteForm.type_alerte===v?c:'var(--text-dim)', cursor:'pointer', fontSize:11, fontWeight:700 }}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>Message *</label>
                <textarea value={alerteForm.message} onChange={e=>setAlerteForm({...alerteForm,message:e.target.value})} rows={3}
                  style={{ ...inp, resize:'vertical' }} placeholder="Message visible en temps réel par tous les utilisateurs connectés..."/>
              </div>
            </div>
            <div style={{ padding:'12px 18px', borderTop:'1px solid var(--border)', display:'flex', justifyContent:'flex-end', gap:8 }}>
              <button onClick={()=>setAlerteModal(false)} style={{ background:'var(--surface2)', border:'1px solid var(--border)', color:'var(--text)', padding:'8px 14px', borderRadius:7, cursor:'pointer', fontSize:13 }}>Annuler</button>
              <button onClick={createAlerte} style={{ background:'#dc2626', color:'var(--rzc-white)', border:'none', padding:'8px 16px', borderRadius:7, cursor:'pointer', fontSize:13, fontWeight:700 }}>⚠️ Diffuser l'alerte</button>
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL GENERATION QR (n'importe quel utilisateur, pour SOI-MEME) ══ */}
      {qrModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setQrModal(null)}>
          <div style={{ background:'var(--rzc-white)', borderRadius:14, maxWidth:360, width:'100%', overflow:'hidden', textAlign:'center' }}>
            <div style={{ padding:'14px 18px', background:'#d08800', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>🎫 {qrModal.evt.titre}</div>
              <button onClick={()=>setQrModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:20 }}>
              {!qrResult ? (
                <>
                  {isAdmin && (
                    <div style={{ marginBottom:16, textAlign:'left' }}>
                      <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:6, fontWeight:700 }}>Générer pour :</label>
                      <select value={personnelPourQui} onChange={e=>setPersonnelPourQui(e.target.value)}
                        style={{ width:'100%', border:'1px solid var(--border)', borderRadius:8, padding:'8px 10px', fontSize:13 }}>
                        <option value="">Moi-même</option>
                        {personnelListe.map(p=><option key={p.id} value={p.id}>{p.nom} {p.prenom} — {p.societe||'—'}</option>)}
                      </select>
                    </div>
                  )}
                  {qrModal.evt.propose_boisson && (
                    <div style={{ marginBottom:16, textAlign:'left' }}>
                      <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:6, fontWeight:700 }}>Votre préférence :</label>
                      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                        {[['alcool','🍺 Alcool'],['sucrerie','🥤 Sucrerie'],['alcool_sucrerie','🍺🥤 Les deux']].map(([v,l])=>(
                          <button key={v} onClick={()=>setBoissonChoix(v)}
                            style={{ flex:1, padding:'10px 4px', borderRadius:8, border:`2px solid ${boissonChoix===v?'#d08800':'var(--border)'}`,
                              background:boissonChoix===v?'#d0880015':'var(--surface2)', color:boissonChoix===v?'#d08800':'var(--text-dim)', cursor:'pointer', fontSize:12, fontWeight:700 }}>
                            {l}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <button onClick={async ()=>{
                      if (qrModal.evt.propose_boisson && !boissonChoix) return toast.error('Choisissez une préférence.')
                      try {
                        const r = await evtAPI.genererQr(qrModal.evt.id, boissonChoix, personnelPourQui || undefined)
                        setQrResult(r.data)
                      } catch(e) { toast.error(e.response?.data?.error || 'Erreur') }
                    }}
                    style={{ width:'100%', background:'#d08800', color:'#fff', border:'none', padding:12, borderRadius:9, cursor:'pointer', fontSize:14, fontWeight:700 }}>
                    Générer mon QR
                  </button>
                </>
              ) : (
                <>
                  <img src={'data:image/png;base64,'+qrResult.qr_image_base64} alt="QR" style={{ width:200, height:200, margin:'0 auto 12px', display:'block' }}/>
                  {qrResult.boissons_total > 0 && qrResult.boissons_restantes === 0 ? (
                    <div style={{ color:'#dc2626', fontWeight:700, fontSize:13 }}>⚠️ Toutes vos boissons ont été servies ({qrResult.nb_scans}/{qrResult.boissons_total})</div>
                  ) : (
                    <div style={{ color:'#16a34a', fontWeight:700, fontSize:13 }}>
                      Présentez ce code au service — {(qrResult.boissons_total || 1) > 1
                        ? `🍹 ${qrResult.boissons_restantes ?? qrResult.boissons_total} boisson(s) sur ${qrResult.boissons_total}`
                        : 'usage unique'}
                    </div>
                  )}
                  {qrResult.preference_boisson_label && <div style={{ fontSize:12, color:'var(--text-dim)', marginTop:6 }}>{qrResult.preference_boisson_label}</div>}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL SCAN (admin uniquement) ══ */}
      {scanModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setScanModal(null)}>
          <div style={{ background:'var(--rzc-white)', borderRadius:14, maxWidth:380, width:'100%', overflow:'hidden' }}>
            <div style={{ padding:'14px 18px', background:'#7c3aed', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>📷 Scanner — {scanModal.titre}</div>
              <button onClick={()=>setScanModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:20 }}>
              <EvtQRScanner evenementId={scanModal.id} onResult={r=>setScanResult(r)} />
              <label style={{ display:'block', fontSize:11, color:'var(--text-dim)', marginBottom:6, fontWeight:700 }}>Ou saisir le code manuellement</label>
              <input value={scanToken} onChange={e=>setScanToken(e.target.value)}
                onKeyDown={async e=>{
                  if (e.key !== 'Enter' || !scanToken.trim()) return
                  try {
                    const r = await evtAPI.scannerQr(scanModal.id, scanToken.trim())
                    vibrer(r.data.valid ? 'succes' : 'alerte')
                    setScanResult({ok:true, ...r.data})
                  } catch(e2) { vibrer('alerte'); setScanResult({ok:false, ...(e2.response?.data||{erreur:'Erreur réseau'})}) }
                  setScanToken('')
                }}
                placeholder="Code, ou n° du ticket papier, puis Entrée" style={{ ...inp, marginBottom:14 }}/>
              {scanResult && (
                <div style={{ padding:14, borderRadius:9, background: scanResult.valid ? '#16a34a15' : scanResult.trop_tot ? '#f59e0b1a' : '#dc262615',
                  border:`1px solid ${scanResult.valid ? '#16a34a40' : scanResult.trop_tot ? '#f59e0b55' : '#dc262640'}` }}>
                  {scanResult.valid ? (
                    <>
                      <div style={{ color:'#16a34a', fontWeight:700, fontSize:14 }}>✅ {scanResult.boissons_total > 1 ? `Boisson ${scanResult.boissons_servies}/${scanResult.boissons_total} servie` : 'Accès validé'}</div>
                      {scanResult.boissons_total > 1 && (
                        <div style={{ fontSize:13, fontWeight:800, marginTop:2, color: scanResult.boissons_restantes ? '#0f172a' : '#b45309' }}>
                          {scanResult.boissons_restantes ? `🍹 Reste ${scanResult.boissons_restantes} boisson(s)` : '🍹 Dernière boisson de ce code'}
                        </div>
                      )}
                      <div style={{ fontSize:13, marginTop:4 }}>{scanResult.personnel_nom}{scanResult.personnel_societe ? ` · ${scanResult.personnel_societe}` : ''}</div>
                      {scanResult.preference_boisson && <div style={{ fontSize: scanResult.ticket_papier ? 20 : 12, fontWeight: scanResult.ticket_papier ? 900 : 400, color: scanResult.ticket_papier ? '#0f172a' : 'var(--text-dim)', marginTop:4 }}>{scanResult.preference_boisson}</div>}
                    </>
                  ) : (
                    <>
                      <div style={{ color: scanResult.trop_tot ? '#b45309' : '#dc2626', fontWeight:700, fontSize:14 }}>{scanResult.trop_tot ? '⏱️' : '❌'} {scanResult.erreur}</div>
                      {scanResult.personnel_nom && <div style={{ fontSize:13, marginTop:4 }}>{scanResult.personnel_nom}{scanResult.preference_boisson ? ` · ${scanResult.preference_boisson}` : ''}</div>}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {ticketsModal && <TicketsPapier evt={ticketsModal} onFermer={()=>setTicketsModal(null)} onChange={load} />}
      {scanneursModal && <Suspense fallback={null}><ScanneursEvenement evt={scanneursModal} onFermer={()=>setScanneursModal(null)} onChange={load} /></Suspense>}
      {rapportModal && <Suspense fallback={null}><RapportEvenement evt={rapportModal} onFermer={()=>setRapportModal(null)} /></Suspense>}
      {statsModal && <Suspense fallback={null}><StatsBoissons evt={statsModal} onFermer={()=>setStatsModal(null)} /></Suspense>}
      {tombola && <Suspense fallback={null}><Tombola evt={tombola} onFermer={()=>setTombola(null)} /></Suspense>}

      {listeScannesModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setListeScannesModal(null)}>
          <div style={{ background:'var(--rzc-white)', borderRadius:14, maxWidth:480, width:'100%', maxHeight:'80vh', overflow:'hidden', display:'flex', flexDirection:'column' }}>
            <div style={{ padding:'14px 18px', background:'#7c3aed', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>🎫 Personnes scannées — {listeScannesModal.titre}</div>
              <button onClick={()=>setListeScannesModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:16, overflowY:'auto', flex:1 }}>
              {!personnesScannees ? (
                <div style={{textAlign:'center', color:'var(--text-dim)', padding:20}}>⏳ Chargement...</div>
              ) : (
                <>
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12}}>
                    <div style={{fontSize:13, fontWeight:700}}>{personnesScannees.nb_scannes} / {personnesScannees.nb_generes} scannés{personnesScannees.nb_boissons_servies > personnesScannees.nb_scannes ? ` · 🍹 ${personnesScannees.nb_boissons_servies} boissons` : ''}</div>
                    <button onClick={()=>setStatsModal(listeScannesModal)}
                      style={{background:'rgba(22,163,74,.1)', color:'#15803d', border:'1px solid rgba(22,163,74,.25)', padding:'6px 12px', borderRadius:8, fontSize:11.5, fontWeight:700, cursor:'pointer', marginLeft:'auto', marginRight:6}}>
                      📊 Stats
                    </button>
                    <a href={evtAPI.exportScannesCsvUrl(listeScannesModal.id)} target="_blank" rel="noreferrer"
                      style={{background:'#f1f5f9', color:'#475569', border:'1px solid var(--border)', padding:'6px 12px', borderRadius:8, textDecoration:'none', fontSize:11.5, fontWeight:700}}>
                      ⬇ Export Excel
                    </a>
                  </div>
                  {personnesScannees.par_categorie && Object.values(personnesScannees.par_categorie).some(c => c.personnels + c.tickets > 0) && (
                    <div style={{display:'flex', gap:6, flexWrap:'wrap', marginBottom:12}}>
                      {Object.entries(personnesScannees.par_categorie).filter(([, c]) => c.personnels + c.tickets > 0).map(([k, c]) => (
                        <div key={k} style={{flex:'1 1 120px', background:'var(--surface2)', borderRadius:8, padding:'6px 10px', fontSize:11.5}}>
                          <div style={{fontWeight:800}}>{c.label}</div>
                          <div style={{color:'var(--text-dim)'}}>{c.scannes} / {c.personnels + c.tickets} scannés{c.tickets ? ` · ${c.tickets} papier` : ''}</div>
                          {c.boissons_prevues > c.personnels + c.tickets && <div style={{color:'var(--text-dim)'}}>🍹 {c.boissons_servies} / {c.boissons_prevues} boissons</div>}
                        </div>
                      ))}
                    </div>
                  )}
                  {personnesScannees.personnes.length === 0 ? (
                    <div style={{textAlign:'center', color:'var(--text-dim)', padding:20}}>Aucun scan pour cet évènement.</div>
                  ) : (
                    <div style={{display:'flex', flexDirection:'column', gap:6}}>
                      {personnesScannees.personnes.map(p => (
                        <div key={p.id} style={{display:'flex', justifyContent:'space-between', alignItems:'center', padding:'8px 12px', background:'var(--surface2)', borderRadius:8}}>
                          <div>
                            <div style={{fontSize:13, fontWeight:700}}>{p.personnel_nom}</div>
                            <div style={{fontSize:11, color:'var(--text-dim)'}}>{p.personnel_societe}{p.preference_boisson ? ` · ${p.preference_boisson}` : ''}</div>
                          </div>
                          <div style={{fontSize:11, color:'var(--text-dim)', textAlign:'right'}}>
                            {p.boissons_total > 1 && <div style={{fontWeight:800, color: p.nb_scans >= p.boissons_total ? '#b45309' : '#0f172a'}}>🍹 {p.nb_scans}/{p.boissons_total}</div>}
                            {(p.dernier_scan_le || p.utilise_le) ? new Date(p.dernier_scan_le || p.utilise_le).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
