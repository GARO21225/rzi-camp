import React, { useState, useEffect, lazy, Suspense } from 'react'
import { evenements as evtAPI, occupationHistory, personnel as personnelAPI, batiments, voyages as voyagesAPI, qr, incidents as incAPI, inductionAPI, audit as auditAPI, plaintes as plaintesAPI } from '../api'
import { toast, confirmDialog } from '../toast'
import { useStore } from '../store'
import { useIsMobile } from '../hooks/useIsMobile'
import { imprimerHtml } from '../utils/impression'
import { ficheIntervention } from '../utils/ficheIntervention'
import { fichePlainte } from '../utils/fichePlainte'
import ChoixPersonne from '../components/ChoixPersonne'
import BoutonPowerPoint from '../components/BoutonPowerPoint'

// Un role non-admin qui obtient acces a /historique (via Parametrage ->
// Roles & Acces) ne voit que l'onglet correspondant a son propre
// perimetre - pas l'ensemble des donnees du camp. L'admin voit toujours
// tout, sans restriction.
const TABS_PAR_ROLE = {
  restauration: ['repas'],
  technicien:   ['maintenance'],
  // Agent : uniquement SES données (le backend filtre déjà repas, incidents, plaintes et induction sur l'utilisateur)
  agent:        ['voyages_pers','repas','plaintes','maintenance','induction','personne','evenements'],
  menage:       ['chambre'],
}

// Carte + exports des trajets « Ma conduite » : chargé à la demande (Leaflet)
const HistoriqueTrajets = lazy(() => import('../components/HistoriqueTrajets'))
// Rapport complet d'un événement clôturé + analyse comparée (graphiques recharts) : chargés à l'ouverture
const RapportEvenement = lazy(() => import('../components/RapportEvenement'))
const AnalyseEvenements = lazy(() => import('../components/AnalyseEvenements'))

const todayStr = new Date().toISOString().slice(0,10)
const yearAgoStr = new Date(Date.now()-365*86400000).toISOString().slice(0,10)
const yesterdayStr = new Date(Date.now()-86400000).toISOString().slice(0,10)

const inp = {background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 12px',borderRadius:8,fontSize:13,outline:'none',fontFamily:'inherit',width:'100%'}

const STATUT_V = {
  planifie:{bg:'rgba(37,99,235,.12)',color:'#2563eb',label:'Planifié'},
  en_voyage:{bg:'rgba(234,88,12,.12)',color:'#ea580c',label:'En voyage'},
  retour:{bg:'rgba(22,163,74,.12)',color:'#16a34a',label:'Retour'},
  annule:{bg:'rgba(100,116,139,.12)',color:'#64748b',label:'Annulé'},
}

function Chip({ jours }) {
  const c = jours < 7 ? '#16a34a' : jours < 30 ? '#2563eb' : '#7c3aed'
  return <span style={{background:`${c}15`,color:c,padding:'2px 9px',borderRadius:20,fontSize:11,fontWeight:700,fontFamily:'Icones, monospace'}}>{jours}j</span>
}
function Fld({ label, children }) {
  return <div><label style={{display:'block',fontSize:11,color:'var(--text-dim)',marginBottom:4,fontFamily:'Icones, monospace',textTransform:'uppercase',letterSpacing:1}}>{label}</label>{children}</div>
}
function SearchCard({ title, color, children }) {
  return (
    <div style={{background:'#fff',border:`1px solid ${color}25`,borderRadius:12,marginBottom:14,overflow:'visible',boxShadow:'var(--shadow)'}}>
      {/* overflow visible : la liste déroulante des noms (ChoixPersonne) doit dépasser de la carte */}
      <div style={{padding:'12px 16px',background:color,color:'#fff',fontWeight:600,fontSize:13,borderRadius:'11px 11px 0 0'}}>{title}</div>
      <div style={{padding:14}}>{children}</div>
    </div>
  )
}

// Choix d'une personne en TAPANT son nom (liste filtrée au fil de la saisie) ; verrouillé sur soi-même pour un agent.
function PersonnePicker({ pers, value, onChange, verrouille }) {
  const sel = pers.find(p => String(p.id) === String(value))
  const nom = sel ? `${sel.nom} ${sel.prenom || ''}${sel.societe ? ' · ' + sel.societe : ''}`.trim() : ''
  if (verrouille) return <div style={{...inp, background:'#F3F5F9', fontWeight:700, color:'#0F2A5C'}}>🔒 {nom || 'Mon historique'}</div>
  if (sel) return (
    <div style={{...inp, display:'flex', alignItems:'center', justifyContent:'space-between', fontWeight:700, color:'#0F2A5C'}}>
      <span>✔ {nom}</span>
      <button type="button" onClick={()=>onChange('')} aria-label="Changer de personne" style={{border:'none', background:'none', color:'#dc2626', cursor:'pointer', fontWeight:800, fontSize:16}}>×</button>
    </div>)
  return <ChoixPersonne placeholder="Saisir un nom ou une société…" style={{maxWidth:'100%'}}
    options={pers.map(p => ({ id: p.id, nom: `${p.nom} ${p.prenom || ''}`.trim(), detail: p.societe || '' }))}
    onChoisir={id => onChange(String(id))} />
}

export default function Historique() {
  const isMobile = useIsMobile()
  const { user } = useStore()
  const role = (user?.is_staff || user?.is_superuser) ? 'admin' : (user?.profile?.role || 'agent')
  const isAdmin = user?.is_staff || user?.is_superuser || role === 'admin'
  const tabsAutorises = isAdmin ? null : (TABS_PAR_ROLE[role] || [])
  const tabDemande = new URLSearchParams(window.location.search).get('tab')
  const [tab, setTab] = useState(tabDemande && (isAdmin || (tabsAutorises || []).includes(tabDemande)) ? tabDemande : (isAdmin ? 'chambre' : (tabsAutorises[0] || 'chambre')))
  // ── Événements passés (terminés / annulés) ──
  const [evtData, setEvtData] = useState([])
  const [evtLoading, setEvtLoading] = useState(false)
  const [evtSearch, setEvtSearch] = useState('')
  const [evtDebut, setEvtDebut] = useState('')
  const [evtFin, setEvtFin] = useState('')
  const [rapportEvt, setRapportEvt] = useState(null)
  const [analyseOuverte, setAnalyseOuverte] = useState(false)
  const loadEvenements = () => {
    setEvtLoading(true)
    evtAPI.list({ page_size: 2000 })
      .then(r => setEvtData((r.data.results || r.data || []).filter(e => e.statut === 'termine' || e.statut === 'annule')
        .sort((a, b) => new Date(b.date_debut) - new Date(a.date_debut))))
      .catch(() => setEvtData([]))
      .finally(() => setEvtLoading(false))
  }
  useEffect(() => { if (tab === 'evenements') loadEvenements() }, [tab])
  const evtFiltres = React.useMemo(() => evtData.filter(e => {
    if (evtSearch && ![e.titre, e.lieu, e.type_event].some(v => (v || '').toLowerCase().includes(evtSearch.toLowerCase()))) return false
    const d = (e.date_debut || '').slice(0, 10)
    return (!evtDebut || d >= evtDebut) && (!evtFin || d <= evtFin)
  }), [evtData, evtSearch, evtDebut, evtFin])
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [pers, setPers] = useState([])
  const [bats, setBats] = useState([])
  const [voyData, setVoyData] = useState(null)
  const [voyEnsemble, setVoyEnsemble] = useState(null)
  const [voyLoading, setVoyLoading] = useState(false)
  const [repasData, setRepasData] = useState([])
  const [repasLoading, setRepasLoading] = useState(false)
  const [repasFilter, setRepasFilter]   = useState('all')
  const [repasDateDebut, setRepasDateDebut] = useState('')
  const [repasDateFin, setRepasDateFin]     = useState('')
  const [repasSearch, setRepasSearch]       = useState('')

  // ── Maintenance clôturés ──
  const [maintData, setMaintData] = useState([])
  const [maintLoading, setMaintLoading] = useState(false)
  const [maintSearch, setMaintSearch] = useState('')
  const [maintDateDebut, setMaintDateDebut] = useState('')
  const [maintDateFin, setMaintDateFin] = useState('')
  const [maintSelected, setMaintSelected] = useState(null)
  const [maintSelLoading, setMaintSelLoading] = useState(false)

  const ouvrirDossierMaintenance = async (inc) => {
    setMaintSelected(inc)
    setMaintSelLoading(true)
    try {
      const r = await incAPI.detail(inc.id)
      setMaintSelected(r.data)
    } catch(e) { console.error(e) }
    finally { setMaintSelLoading(false) }
  }

  // Même fiche que la page Maintenance (une seule source) : détail complet avec photos et chronologie.
  const imprimerRapport = async (inc) => {
    if (!inc) return
    let complet = inc
    try { complet = (await incAPI.detail(inc.id)).data } catch { /* on garde la ligne */ }
    imprimerHtml(ficheIntervention(complet), `Fiche d'intervention #${inc.id}`)
  }
  const imprimerPlainte = async (p) => {
    let etapes = []
    try { etapes = (await plaintesAPI.chronologie(p.id)).data?.etapes || [] } catch { /* fiche sans frise */ }
    imprimerHtml(fichePlainte(p, etapes), `Fiche d'intervention plainte #${p.id}`)
  }

  const maintFiltered = React.useMemo(() => {
    let f = maintData
    if (maintSearch) {
      const s = maintSearch.toLowerCase()
      f = f.filter(i => [i.titre, i.residence, i.categorie].some(v => (v||'').toLowerCase().includes(s)))
    }
    if (maintDateDebut) f = f.filter(i => i.date_cloture && i.date_cloture.slice(0,10) >= maintDateDebut)
    if (maintDateFin) f = f.filter(i => i.date_cloture && i.date_cloture.slice(0,10) <= maintDateFin)
    return f
  }, [maintData, maintSearch, maintDateDebut, maintDateFin])

  const loadMaintenance = () => {
    setMaintLoading(true)
    incAPI.list({ statut: 'cloture', page_size: 2000 })
      .then(r => setMaintData(r.data.results || r.data || []))
      .catch(() => setMaintData([]))
      .finally(() => setMaintLoading(false))
  }

  // ── Plaintes clôturées/rejetées (demande d'Edgar : les retrouver ICI,
  // dans la page Historique commune à tout le reste, pas seulement via
  // l'onglet Actives/Historique interne à la page Plaintes) ──
  const [plaintesHistData, setPlaintesHistData] = useState([])
  const [plaintesHistLoading, setPlaintesHistLoading] = useState(false)
  const [plaintesHistSearch, setPlaintesHistSearch] = useState('')
  const [plaintesHistDateDebut, setPlaintesHistDateDebut] = useState('')
  const [plaintesHistDateFin, setPlaintesHistDateFin] = useState('')
  const [plainteSelectionnee, setPlainteSelectionnee] = useState(null)
  const PLAINTE_STATUT_V = {
    cloturee: { bg:'rgba(100,116,139,.12)', color:'#64748b', label:'Clôturée' },
    rejetee:  { bg:'rgba(239,68,68,.12)',  color:'#ef4444', label:'Rejetée' },
  }

  const loadPlaintesHistorique = () => {
    setPlaintesHistLoading(true)
    // Le filtre "statut" de /api/plaintes/ n'accepte qu'une seule valeur -
    // deux appels (cloturee + rejetee) plutot que d'ajouter un filtre
    // multi-valeurs cote backend juste pour cet usage.
    Promise.all([
      plaintesAPI.list({ statut: 'cloturee', page_size: 2000 }),
      plaintesAPI.list({ statut: 'rejetee', page_size: 2000 }),
    ])
      .then(([a, b]) => {
        const combinees = [...(a.data?.results || a.data || []), ...(b.data?.results || b.data || [])]
        combinees.sort((x, y) => new Date(y.date_cloture || y.date_creation) - new Date(x.date_cloture || x.date_creation))
        setPlaintesHistData(combinees)
      })
      .catch(() => setPlaintesHistData([]))
      .finally(() => setPlaintesHistLoading(false))
  }

  const plaintesHistFiltered = React.useMemo(() => {
    let f = plaintesHistData
    if (plaintesHistSearch) {
      const s = plaintesHistSearch.toLowerCase()
      f = f.filter(p => [p.occupant_nom, p.batiment_residence, p.categorie_label, p.description].some(v => (v||'').toLowerCase().includes(s)))
    }
    if (plaintesHistDateDebut) f = f.filter(p => p.date_cloture && p.date_cloture.slice(0,10) >= plaintesHistDateDebut)
    if (plaintesHistDateFin) f = f.filter(p => p.date_cloture && p.date_cloture.slice(0,10) <= plaintesHistDateFin)
    return f
  }, [plaintesHistData, plaintesHistSearch, plaintesHistDateDebut, plaintesHistDateFin])

  const exportPlaintesCSV = () => {
    if (!plaintesHistFiltered.length) return
    telechargerCSV(
      ['Catégorie', 'Sous-catégorie', 'Résidence', 'Occupant', 'Statut', 'Créé le', 'Clôturé le'],
      plaintesHistFiltered.map(p => [
        p.categorie_label || p.categorie || '', p.sous_categorie || '', p.batiment_residence || '', p.occupant_nom || '',
        PLAINTE_STATUT_V[p.statut]?.label || p.statut || '',
        p.date_creation ? new Date(p.date_creation).toLocaleDateString('fr-FR') : '',
        p.date_cloture ? new Date(p.date_cloture).toLocaleDateString('fr-FR') : '',
      ]),
      `plaintes_historique_${new Date().toISOString().slice(0,10)}.csv`
    )
  }

  // ── Induction QHSE ──
  const [inductionData, setInductionData] = useState([])
  const [inductionLoading, setInductionLoading] = useState(false)
  const [inductionSearch, setInductionSearch] = useState('')
  const [inductionStatFilter, setInductionStatFilter] = useState('')

  const inductionFiltered = React.useMemo(() => {
    let f = inductionData
    if (inductionSearch) {
      const s = inductionSearch.toLowerCase()
      f = f.filter(r => {
        const p = r.personnel_detail || {}
        return [p.nom, p.prenom, p.societe].some(v => (v||'').toLowerCase().includes(s))
      })
    }
    if (inductionStatFilter) f = f.filter(r => r.statut === inductionStatFilter)
    return f
  }, [inductionData, inductionSearch, inductionStatFilter])

  const loadInduction = () => {
    setInductionLoading(true)
    inductionAPI.list({ page_size: 2000 })
      .then(r => setInductionData(r.data.results || r.data || []))
      .catch(() => setInductionData([]))
      .finally(() => setInductionLoading(false))
  }

  // ── Audit (archive — dates autres que le jour même, cf. page Audit Trail
  // qui reste, elle, limitée au jour en cours) ──
  const [auditData, setAuditData] = useState([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditSearched, setAuditSearched] = useState(false)
  const [auditFiltres, setAuditFiltres] = useState({
    date_debut: new Date(Date.now()-7*86400000).toISOString().slice(0,10), // 7 derniers jours par défaut
    date_fin: yesterdayStr,
    module: '', action: '', utilisateur: '',
  })

  const loadAudit = () => {
    setAuditLoading(true); setAuditSearched(true)
    const p = { page_size: 2000 }
    Object.entries(auditFiltres).forEach(([k,v]) => { if (v) p[k] = v })
    auditAPI.list(p)
      .then(r => setAuditData(r.data.results || r.data || []))
      .catch(() => setAuditData([]))
      .finally(() => setAuditLoading(false))
  }

  // Données filtrées côté client
  const repasFiltered = React.useMemo(() => {
    let filtered = repasData
    if (repasSearch) {
      const s = repasSearch.toLowerCase()
      filtered = filtered.filter(r =>
        (r.resident||'').toLowerCase().includes(s) ||
        (r.societe||'').toLowerCase().includes(s)
      )
    }
    if (repasDateDebut) {
      filtered = filtered.filter(r => r.date_validation && r.date_validation.slice(0,10) >= repasDateDebut)
    }
    if (repasDateFin) {
      filtered = filtered.filter(r => r.date_validation && r.date_validation.slice(0,10) <= repasDateFin)
    }
    return filtered
  }, [repasData, repasSearch, repasDateDebut, repasDateFin])

  // Chambre search — résidence optionnelle, recherche sur tout si vide
  const [chambreQ, setChambreQ] = useState({
    batiment:'',     // dropdown sélection
    batiment_saisie:'', // saisie libre
    nom:'',          // nom occupant (saisie libre)
    date_debut: '',   // vide = toute l'histoire de la chambre (avant : 1 an seulement)
    date_fin: ''
  })
  const [resumeChambre, setResumeChambre] = useState(null)
  const [personneQ, setPersonneQ] = useState({personnel:'', date_debut:yearAgoStr, date_fin:todayStr})
  const [selPers, setSelPers] = useState('')

  // Un agent ne voit QUE son historique : sa fiche est présélectionnée et verrouillée,
  // et on ne charge pas la liste complète du personnel (ni les vues d'ensemble) pour rien.
  const restreint = !isAdmin
  useEffect(() => {
    if (restreint) {
      personnelAPI.monProfil().then(r => {
        setPers([r.data]); setSelPers(String(r.data.id))
        setPersonneQ(q => ({ ...q, personnel: String(r.data.id) }))
      }).catch(()=>{})
      return
    }
    personnelAPI.list({page_size:5000}).then(r => setPers(r.data.results||r.data))
    batiments.list({page_size:2000}).then(r => {
      const items = r.data.results||r.data
      setBats([...items].sort((a,b)=>a.residence.localeCompare(b.residence,undefined,{numeric:true})))
    })
    voyagesAPI.vueEnsemble().then(r => setVoyEnsemble(r.data)).catch(()=>{})
  }, [])

  const searchChambre = async () => {
    setLoading(true); setResults([]); setSearched(true)
    try {
      const p = {}
      const bat = chambreQ.batiment_saisie || chambreQ.batiment
      if (bat) p.batiment = bat
      if (chambreQ.batiment && !chambreQ.batiment_saisie) p.exact = 1   // choix dans la liste = chambre précise
      if (chambreQ.nom) p.nom = chambreQ.nom
      if (chambreQ.date_debut) p.date_debut = chambreQ.date_debut
      if (chambreQ.date_fin) p.date_fin = chambreQ.date_fin
      // If no filter at all, still search (show all)
      const r = await occupationHistory.recherche(p)
      setResults(r.data.results||r.data||[])
      setResumeChambre(bat ? { chambre: bat, ...(r.data.resume || {}) } : null)
    } catch(e) { toast.error('Erreur: '+(e.response?.data?JSON.stringify(e.response.data):e.message)) }
    finally { setLoading(false) }
  }

  const searchPersonne = async () => {
    if (!personneQ.personnel) return toast.success('Sélectionner un membre du personnel')
    setLoading(true); setResults([]); setSearched(true)
    try {
      const r = await occupationHistory.recherche({
        personnel: personneQ.personnel,
        date_debut: personneQ.date_debut,
        date_fin: personneQ.date_fin,
      })
      setResults(r.data.results||r.data||[])
    } catch(e) { toast.error('Erreur: '+(e.response?.data?JSON.stringify(e.response.data):e.message)) }
    finally { setLoading(false) }
  }

  const searchVoyages = async () => {
    if (!selPers) return toast.success('Sélectionner un membre')
    setVoyLoading(true); setVoyData(null)
    try {
      const r = await personnelAPI.historiqueVoyages(selPers)
      setVoyData(r.data)
    } catch(e) { toast.error('Erreur: '+(e.response?.data?JSON.stringify(e.response.data):e.message)) }
    finally { setVoyLoading(false) }
  }



  // repasFiltered remplacé par repasFiltered (useMemo)

  const exportRepasCSV = () => {
    if (!repasFiltered.length) return
    const headers = ['Personnel','Société','Restaurant','Type repas','Date','Heure','Validé par']
    const rows = repasFiltered.map(r => {
      const dt = r.date_validation ? new Date(r.date_validation) : null
      return [
        r.resident || '',
        r.societe || '',
        r.restaurant_nom || '',
        r.type_repas_label || r.type_repas || '',
        dt ? dt.toLocaleDateString('fr-FR') : '',
        dt ? dt.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}) : '',
        r.valide_par_nom || ''
      ]
    })
    const csv = [headers, ...rows].map(row => row.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n')
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `repas_restauration_${new Date().toISOString().slice(0,10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const telechargerCSV = (headers, rows, filename) => {
    const csv = [headers, ...rows].map(row => row.map(v => `"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n')
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  const exportMaintenanceCSV = () => {
    if (!maintFiltered.length) return
    telechargerCSV(
      ['Titre','Catégorie','Résidence','Priorité','Créé le','Clôturé le'],
      maintFiltered.map(i => [
        i.titre || '', i.categorie || '', i.residence || '', i.priorite || '',
        i.date_creation ? new Date(i.date_creation).toLocaleDateString('fr-FR') : '',
        i.date_cloture ? new Date(i.date_cloture).toLocaleDateString('fr-FR') : '',
      ]),
      `maintenance_clotures_${new Date().toISOString().slice(0,10)}.csv`
    )
  }

  const exportInductionCSV = () => {
    if (!inductionFiltered.length) return
    const STATUT_LABEL = { en_cours:'En cours', valide:'Validé — Induit', refuse:'Refusé', expire:'Expiré' }
    telechargerCSV(
      ['Nom','Société','Statut','Progression (%)','Score quiz (%)','Débuté le','Terminé le','Badge émis'],
      inductionFiltered.map(r => {
        const p = r.personnel_detail || {}
        return [
          `${p.nom||''} ${p.prenom||''}`.trim(), p.societe || '',
          STATUT_LABEL[r.statut] || r.statut || '',
          r.progression ?? 0, r.quiz_score ?? '',
          r.date_debut ? new Date(r.date_debut).toLocaleDateString('fr-FR') : '',
          r.date_fin ? new Date(r.date_fin).toLocaleDateString('fr-FR') : '',
          r.badge_emis ? 'Oui' : 'Non',
        ]
      }),
      `induction_qhse_${new Date().toISOString().slice(0,10)}.csv`
    )
  }

  // Chargement automatique à l'ouverture de l'onglet et à chaque changement de type de repas
  useEffect(() => { if (tab === 'repas') loadRepas() }, [tab, repasFilter])

  const supprimerRepas = async (r) => {
    if (!(await confirmDialog(`Supprimer le repas de ${r.resident} (${r.type_repas_label || r.type_repas}) ? Il pourra reprendre ce repas.`))) return
    try { await qr.supprimerRepas(r.id); toast.success('Repas supprimé'); loadRepas() }
    catch (e) { toast.error(e.response?.data?.error || 'Suppression impossible') }
  }
  const loadRepas = async () => {
    setRepasLoading(true)
    try {
      const p = { page_size: 5000, ...(repasFilter !== 'all' ? { type_repas: repasFilter } : {}) }
      const r = await qr.historiqueScans(p)
      setRepasData(r.data.results || r.data || [])
    } catch(e) { console.error(e) }
    finally { setRepasLoading(false) }
  }

  const exportChambre = () => {
    const bat = chambreQ.batiment_saisie || chambreQ.batiment
    const p = {}
    if (bat) p.batiment = bat
    if (chambreQ.nom) p.nom = chambreQ.nom
    window.open(occupationHistory.exportCsv(p), '_blank')
  }

  const TABS_TOUTES = [
    ['chambre','🏠 Occupation chambres'],
    ['personne','👤 Parcours d\'un résident'],
    ['voyages_pers','🚌 Voyages personnel'],
    ['ensemble','🌍 Tous les voyages'],
    ['trajets','🚐 Trajets de convois (GPS)'],
    ['repas','🍽️ Restaurant'],
    ['maintenance','🛠️ Maintenance (clôturés)'],
    ['plaintes','🧹 Plaintes (historique)'],
    ['induction','🎓 Induction QHSE'],
    ['evenements','📅 Événements passés'],
    ['audit','🛡️ Audit (archive)'],
  ]
  const TABS = isAdmin ? TABS_TOUTES : TABS_TOUTES.filter(([k]) => tabsAutorises.includes(k))

  if (!isAdmin && TABS.length === 0) {
    return (
      <div style={{padding:40,textAlign:'center',color:'var(--text-dim)'}}>
        Aucun historique n'est configuré pour votre rôle. Contactez un administrateur.
      </div>
    )
  }

  return (
    <div style={{padding:'16px'}}>
      <div style={{marginBottom:16}}>
        <h2 style={{fontSize:19,fontWeight:700,color:'var(--blue)',marginBottom:3}}>📋 Historisation & Recherche</h2>
        <p style={{fontSize:12,color:'var(--text-dim)'}}>Toutes les chambres · Qui a dormi où · Parcours · Voyages · Export CSV</p>
      </div>

      {/* TABS */}
      <div style={isMobile
        ? {display:'flex',gap:8,marginBottom:16,overflowX:'auto',paddingBottom:4}
        : {display:'flex',gap:2,marginBottom:16,background:'var(--surface2)',borderRadius:10,padding:4,border:'1px solid var(--border)'}}>
        {TABS.map(([k,l])=>(
          <button key={k} onClick={()=>{setTab(k);setResults([]);setVoyData(null);setSearched(false); if(k==='maintenance') loadMaintenance(); if(k==='plaintes') loadPlaintesHistorique(); if(k==='induction') loadInduction(); if(k==='audit' && !auditSearched) loadAudit()}}
            style={isMobile
              ? {flexShrink:0,padding:'7px 14px',borderRadius:99,border:`1px solid ${tab===k?'var(--blue)':'var(--border)'}`,cursor:'pointer',fontSize:12,fontWeight:700,
                  background:tab===k?'var(--blue)':'#fff',color:tab===k?'#fff':'var(--text-dim)',whiteSpace:'nowrap'}
              : {flex:1,padding:'8px 4px',borderRadius:8,border:'none',cursor:'pointer',fontSize:11,fontWeight:600,
                  background:tab===k?'#fff':'transparent',color:tab===k?'var(--blue)':'var(--text-dim)',
                  boxShadow:tab===k?'var(--shadow)':'none',transition:'background-color .2s ease-out, color .2s ease-out, border-color .2s ease-out, box-shadow .2s ease-out, opacity .2s ease-out, transform .2s ease-out'}}>
            {l}
          </button>
        ))}
      </div>

      {/* ── CHAMBRE ── */}
      {tab==='chambre' && (
        <div>
          <SearchCard title="🏠 Occupation des chambres — Tous filtres optionnels" color="var(--blue)">
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:10,marginBottom:12}}>
              <Fld label="Résidence (liste)">
                <select value={chambreQ.batiment} onChange={e=>setChambreQ({...chambreQ,batiment:e.target.value,batiment_saisie:''})} style={inp}>
                  <option value="">— Toutes les résidences —</option>
                  {bats.map(b=><option key={b.id} value={b.residence}>{b.residence} ({b.bloc})</option>)}
                </select>
              </Fld>
              <Fld label="Résidence (saisie libre)">
                <input value={chambreQ.batiment_saisie}
                  onChange={e=>setChambreQ({...chambreQ,batiment_saisie:e.target.value,batiment:''})}
                  style={inp} placeholder="Ex: A3, B1, Bloc_A1..."/>
              </Fld>
              <Fld label="Nom occupant (saisie libre)">
                <input value={chambreQ.nom} onChange={e=>setChambreQ({...chambreQ,nom:e.target.value})}
                  style={inp} placeholder="Nom, prénom ou résidence..."/>
              </Fld>
              <div/>
              <Fld label="Du">
                <input type="date" value={chambreQ.date_debut} onChange={e=>setChambreQ({...chambreQ,date_debut:e.target.value})} style={inp}/>
              </Fld>
              <Fld label="Au">
                <input type="date" value={chambreQ.date_fin} onChange={e=>setChambreQ({...chambreQ,date_fin:e.target.value})} style={inp}/>
              </Fld>
            </div>
            <div style={{display:'flex',gap:10,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}>
              <div style={{fontSize:12,color:'var(--text-dim)'}}>
                💡 Sans filtre → affiche <b>toutes les occupations</b>
              </div>
              <div style={{display:'flex',gap:8}}>
                <button onClick={()=>{setChambreQ({batiment:'',batiment_saisie:'',nom:'',date_debut:'',date_fin:''}); setResumeChambre(null)}}
                  style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text-dim)',padding:'8px 14px',borderRadius:8,cursor:'pointer',fontSize:12}}>
                  ✕ Reset
                </button>
                <button onClick={searchChambre} disabled={loading}
                  style={{background:'var(--blue)',color:'#fff',border:'none',padding:'9px 22px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                  {loading?'Recherche...':'🔍 Rechercher'}
                </button>
              </div>
            </div>
          </SearchCard>

          {resumeChambre && searched && (
            <div style={{marginBottom:10,background:'linear-gradient(135deg,#0f2a5c,#1e40af)',color:'#fff',borderRadius:12,padding:'14px 18px',display:'flex',gap:22,alignItems:'center',flexWrap:'wrap'}}>
              <div style={{fontSize:15,fontWeight:800}}>🏠 Chambre {resumeChambre.chambre}</div>
              <div><span style={{fontSize:24,fontWeight:900}}>{resumeChambre.nb_personnes ?? '—'}</span> <span style={{fontSize:12,opacity:.85}}>personne(s) ont dormi ici</span></div>
              <div><span style={{fontSize:24,fontWeight:900}}>{resumeChambre.nuits_total ?? '—'}</span> <span style={{fontSize:12,opacity:.85}}>nuit(s) au total</span></div>
            </div>
          )}
          {results.length>0 && (
            <div style={{marginBottom:10,display:'flex',justifyContent:'flex-end'}}>
              <button onClick={exportChambre}
                style={{background:'#16a34a',color:'#fff',border:'none',padding:'7px 16px',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:700}}>
                ⬇ Export CSV ({results.length})
              </button>
            </div>
          )}
          <ResultsTable results={results} loading={loading} searched={searched} type="chambre" isMobile={isMobile}/>
        </div>
      )}

      {/* ── ÉVÉNEMENTS PASSÉS ── */}
      {tab==='evenements' && (
        <div>
          <SearchCard title="📅 Événements passés (terminés ou annulés)" color="#0F2A5C">
            <div style={{display:'grid',gridTemplateColumns:isMobile?'minmax(0,1fr)':'2fr 1fr 1fr',gap:10,alignItems:'end'}}>
              <Fld label="Recherche"><input value={evtSearch} onChange={e=>setEvtSearch(e.target.value)} placeholder="Titre, lieu, type…" style={inp}/></Fld>
              <Fld label="Du"><input type="date" value={evtDebut} onChange={e=>setEvtDebut(e.target.value)} style={inp}/></Fld>
              <Fld label="Au"><input type="date" value={evtFin} onChange={e=>setEvtFin(e.target.value)} style={inp}/></Fld>
            </div>
          </SearchCard>
          {isAdmin && (
            <div style={{display:'flex',justifyContent:'flex-end',marginBottom:10}}>
              <button onClick={()=>setAnalyseOuverte(true)}
                style={{background:'#1e3a8a',color:'#fff',border:'none',borderRadius:8,minHeight:40,padding:'0 16px',fontSize:13,fontWeight:700,cursor:'pointer'}}>
                📈 Analyse comparée des événements
              </button>
            </div>
          )}
          {evtLoading ? <EmptyState icon="⏳" text="Chargement…"/> : evtFiltres.length===0 ? <EmptyState icon="📅" text="Aucun événement passé"/> : (
            <div style={{display:'flex',flexDirection:'column',gap:8}}>
              {evtFiltres.map(e => (
                <div key={e.id} style={{background:'#fff',border:'1px solid var(--border)',borderRadius:10,padding:'12px 14px',borderLeft:`4px solid ${e.statut==='annule'?'#94a3b8':'#0F2A5C'}`}}>
                  <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
                    <div style={{fontWeight:700,fontSize:13.5}}>{e.titre}</div>
                    <span style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
                      <span style={{fontSize:11,fontWeight:700,color:e.statut==='annule'?'#64748b':'#16a34a'}}>{e.statut==='annule'?'Annulé':'Terminé'}</span>
                      {isAdmin && (
                        <button onClick={()=>setRapportEvt(e)}
                          style={{background:'#eff6ff',color:'#1e3a8a',border:'1px solid #bfdbfe',borderRadius:7,minHeight:32,padding:'3px 10px',fontSize:11.5,fontWeight:700,cursor:'pointer'}}>
                          📊 Rapport & statistiques
                        </button>
                      )}
                      {isAdmin && <BoutonPowerPoint evtId={e.id}/>}
                      {isAdmin && (
                        <button onClick={async()=>{
                            if (!(await confirmDialog(`Supprimer définitivement « ${e.titre} » (et ses QR / tickets) ?`))) return
                            try { await evtAPI.delete(e.id); toast.success('Événement supprimé'); loadEvenements() }
                            catch (err) { toast.error(err.response?.data?.error || 'Suppression impossible') }
                          }}
                          style={{background:'#fef2f2',color:'#dc2626',border:'1px solid #fecaca',borderRadius:7,padding:'3px 9px',fontSize:11,fontWeight:700,cursor:'pointer'}}>
                          🗑 Supprimer
                        </button>
                      )}
                    </span>
                  </div>
                  <div style={{fontSize:12,color:'var(--text-dim)',marginTop:3}}>
                    📅 {new Date(e.date_debut).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · {new Date(e.date_debut).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}{e.lieu?` · 📍 ${e.lieu}`:''}
                  </div>
                  {e.description && <div style={{fontSize:12,color:'#475569',marginTop:4}}>{e.description}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {(rapportEvt || analyseOuverte) && (
        <Suspense fallback={null}>
          {analyseOuverte && <AnalyseEvenements onFermer={()=>!rapportEvt && setAnalyseOuverte(false)} onOuvrir={l=>setRapportEvt({id:l.id,titre:l.titre})}/>}
          {rapportEvt && <RapportEvenement evt={rapportEvt} onFermer={()=>setRapportEvt(null)}/>}
        </Suspense>
      )}

      {/* ── PERSONNE ── */}
      {tab==='personne' && (
        <div>
          <SearchCard title="👤 Où a dormi cette personne ?" color="#7c3aed">
            <div style={{display:'grid',gridTemplateColumns:'2fr 1fr 1fr',gap:10,alignItems:'end'}}>
              <Fld label="Personnel *">
                <PersonnePicker pers={pers} value={personneQ.personnel} verrouille={restreint} onChange={v=>setPersonneQ({...personneQ,personnel:v})} />
              </Fld>
              <Fld label="Du"><input type="date" value={personneQ.date_debut} onChange={e=>setPersonneQ({...personneQ,date_debut:e.target.value})} style={inp}/></Fld>
              <Fld label="Au"><input type="date" value={personneQ.date_fin} onChange={e=>setPersonneQ({...personneQ,date_fin:e.target.value})} style={inp}/></Fld>
            </div>
            <div style={{display:'flex',justifyContent:'flex-end',marginTop:12}}>
              <button onClick={searchPersonne} disabled={loading}
                style={{background:'#7c3aed',color:'#fff',border:'none',padding:'9px 22px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                {loading?'Recherche...':'🔍 Rechercher'}
              </button>
            </div>
          </SearchCard>
          {results.length>0 && (
            <div style={{marginBottom:10,display:'flex',justifyContent:'flex-end'}}>
              <button onClick={()=>window.open(occupationHistory.exportCsv({personnel:personneQ.personnel}),'_blank')}
                style={{background:'#16a34a',color:'#fff',border:'none',padding:'7px 16px',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:700}}>
                ⬇ Export CSV
              </button>
            </div>
          )}
          <ResultsTable results={results} loading={loading} searched={searched} type="personne" isMobile={isMobile}/>
        </div>
      )}

      {/* ── VOYAGES PERSONNEL ── */}
      {tab==='voyages_pers' && (
        <div>
          <SearchCard title="🚌 Voyages d'un personnel" color="#ea580c">
            <div style={{display:'grid',gridTemplateColumns:'3fr auto',gap:10,alignItems:'end'}}>
              <Fld label="Personnel *">
                <PersonnePicker pers={pers} value={selPers} verrouille={restreint} onChange={setSelPers} />
              </Fld>
              <button onClick={searchVoyages} disabled={voyLoading}
                style={{background:'#ea580c',color:'#fff',border:'none',padding:'9px 22px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                {voyLoading?'Chargement...':'🔍 Voir'}
              </button>
            </div>
          </SearchCard>

          {voyData && (
            <div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:10,marginBottom:14}}>
                {[[voyData.total_voyages,'Total','var(--blue)','🚌'],[voyData.en_voyage||0,'En voyage','#ea580c','🚀'],
                  [voyData.destinations_uniques?.length||0,'Destinations','#7c3aed','📍'],
                  [(voyData.voyages||[]).filter(v=>v.statut==='retour'||v.statut?.includes('Retour')).length,'Retours','#16a34a','🏠']
                ].map(([v,l,c,ic])=>(
                  <div key={l} style={{background:'#fff',border:'1px solid var(--border)',borderRadius:10,padding:14,borderTop:`3px solid ${c}`,boxShadow:'var(--shadow)'}}>
                    <div style={{fontFamily:'Icones, monospace',fontSize:24,fontWeight:700,color:c}}>{v}</div>
                    <div style={{fontSize:10,color:'var(--text-dim)',marginTop:4,textTransform:'uppercase',letterSpacing:1}}>{ic} {l}</div>
                  </div>
                ))}
              </div>

              {voyData.destinations_uniques?.length>0 && (
                <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:10,padding:12,marginBottom:12,boxShadow:'var(--shadow)'}}>
                  <div style={{fontSize:11,color:'var(--text-dim)',fontFamily:'Icones, monospace',textTransform:'uppercase',letterSpacing:1,marginBottom:8}}>📍 Destinations</div>
                  <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
                    {voyData.destinations_uniques.map(d=>(
                      <span key={d} style={{background:'rgba(234,88,12,.1)',color:'#ea580c',border:'1px solid rgba(234,88,12,.2)',padding:'4px 12px',borderRadius:20,fontSize:12,fontWeight:600}}>{d}</span>
                    ))}
                  </div>
                </div>
              )}

              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
                <div style={{fontWeight:600,color:'var(--blue)',fontSize:13}}>🚌 {voyData.total_voyages} voyage(s) — {voyData.personnel}</div>
                <button onClick={()=>window.open(voyagesAPI.exportCsv({personnel:selPers}),'_blank')}
                  style={{background:'#16a34a',color:'#fff',border:'none',padding:'6px 14px',borderRadius:7,cursor:'pointer',fontSize:12,fontWeight:700}}>
                  ⬇ Export CSV
                </button>
              </div>
              <VoyageTable voyages={voyData.voyages||[]} isMobile={isMobile}/>
            </div>
          )}
          {!voyData&&!voyLoading&&searched===false&&<EmptyState icon="🚌" text="Sélectionner un personnel et cliquer Voir"/>}
        </div>
      )}

      {/* ── TOUS LES VOYAGES ── */}
      {tab==='ensemble' && (
        <div>
          {voyEnsemble?(
            <div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:10,marginBottom:14}}>
                {[[voyEnsemble.total,'Total voyages','var(--blue)','🚌'],[voyEnsemble.en_voyage,'En voyage','#ea580c','🚀'],
                  [voyEnsemble.destinations_uniques?.length||0,'Destinations','#7c3aed','📍'],
                  [voyEnsemble.top_voyageurs?.[0]?.nb||0,'Max/personne','#16a34a','🏆']
                ].map(([v,l,c,ic])=>(
                  <div key={l} style={{background:'#fff',border:'1px solid var(--border)',borderRadius:10,padding:14,borderTop:`3px solid ${c}`,boxShadow:'var(--shadow)'}}>
                    <div style={{fontFamily:'Icones, monospace',fontSize:24,fontWeight:700,color:c}}>{v}</div>
                    <div style={{fontSize:10,color:'var(--text-dim)',marginTop:4,textTransform:'uppercase',letterSpacing:1}}>{ic} {l}</div>
                  </div>
                ))}
              </div>

              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:14,marginBottom:14}}>
                {/* Top voyageurs */}
                <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
                  <div style={{padding:'10px 14px',background:'var(--blue)',color:'#fff',fontWeight:600,fontSize:13}}>🏆 Top voyageurs</div>
                  <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
                    <thead><tr style={{background:'var(--surface2)'}}>
                      {['Personnel','Société','Voyages'].map(h=><th key={h} style={{padding:'7px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'var(--text-dim)',letterSpacing:1,textTransform:'uppercase',fontWeight:500}}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {(voyEnsemble.top_voyageurs||[]).map((t,i)=>(
                        <tr key={i} style={{borderTop:'1px solid var(--border)',background:i%2?'var(--surface2)':'#fff'}}>
                          <td style={{padding:'8px 12px',fontWeight:600}}>{t.personnel__nom} {t.personnel__prenom}</td>
                          <td style={{padding:'8px 12px',fontSize:11,color:'var(--text-dim)'}}>{t.personnel__societe}</td>
                          <td style={{padding:'8px 12px',fontFamily:'Icones, monospace',fontWeight:700,color:'var(--blue)'}}>{t.nb}</td>
                        </tr>
                      ))}
                      {(!voyEnsemble.top_voyageurs||voyEnsemble.top_voyageurs.length===0)&&
                        <tr><td colSpan={3} style={{padding:20,textAlign:'center',color:'var(--text-dim)',fontSize:12}}>Aucun voyage enregistré</td></tr>}
                    </tbody>
                  </table>
                </div>
                {/* Destinations */}
                <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,padding:14,boxShadow:'var(--shadow)'}}>
                  <div style={{fontSize:13,fontWeight:600,color:'var(--blue)',marginBottom:10}}>📍 Destinations visitées</div>
                  {voyEnsemble.destinations_uniques?.length>0
                    ? <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
                        {voyEnsemble.destinations_uniques.map(d=>(
                          <span key={d} style={{background:'rgba(234,88,12,.1)',color:'#ea580c',border:'1px solid rgba(234,88,12,.2)',padding:'4px 12px',borderRadius:20,fontSize:12,fontWeight:600}}>{d}</span>
                        ))}
                      </div>
                    : <div style={{color:'var(--text-dim)',fontSize:12}}>Aucune destination enregistrée</div>
                  }
                </div>
              </div>

              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
                <div style={{fontWeight:600,color:'var(--blue)',fontSize:13}}>Tous les voyages ({voyEnsemble.total})</div>
                <button onClick={()=>window.open(voyagesAPI.exportCsv({}),'_blank')}
                  style={{background:'#16a34a',color:'#fff',border:'none',padding:'6px 14px',borderRadius:7,cursor:'pointer',fontSize:12,fontWeight:700}}>
                  ⬇ Export CSV complet
                </button>
              </div>
              <VoyageTable voyages={voyEnsemble.voyages||[]} showPersonnel isMobile={isMobile}/>
            </div>
          ):<div style={{padding:40,textAlign:'center',color:'var(--text-dim)'}}>Chargement...</div>}
        </div>
      )}

      {/* ── TRAJETS DE CONVOIS (Ma conduite) ── */}
      {tab==='trajets' && (
        <Suspense fallback={<div style={{padding:30,textAlign:'center',color:'var(--text-dim)'}}>⏳ Chargement…</div>}>
          <HistoriqueTrajets />
        </Suspense>
      )}

      {/* ── RESTAURANT ── */}
      {tab==='repas' && (
        <div>
          <SearchCard title="🍽️ Historique des repas restaurant" color="#C9972B">
            <div style={{display:'flex',gap:8,marginBottom:8,flexWrap:'wrap',alignItems:'center'}}>
              {/* Filtre type repas */}
              <select value={repasFilter} onChange={e=>setRepasFilter(e.target.value)}
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 12px',borderRadius:8,fontSize:13,minWidth:140}}>
                <option value="all">🍽️ Tous les repas</option>
                <option value="petit_dejeuner">🌅 Petit-déjeuner</option>
                <option value="dejeuner">☀️ Déjeuner</option>
                <option value="diner">🌙 Dîner</option>
              </select>

              {/* Filtre date début */}
              <input type="date" value={repasDateDebut||''} onChange={e=>setRepasDateDebut(e.target.value)}
                placeholder="Date début"
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 10px',borderRadius:8,fontSize:13}} />

              {/* Filtre date fin */}
              <input type="date" value={repasDateFin||''} onChange={e=>setRepasDateFin(e.target.value)}
                placeholder="Date fin"
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 10px',borderRadius:8,fontSize:13}} />

              {/* Recherche personne */}
              <input type="text" value={repasSearch||''} onChange={e=>setRepasSearch(e.target.value)}
                placeholder="🔍 Nom du résident..."
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 12px',borderRadius:8,fontSize:13,minWidth:160}} />

              <button onClick={loadRepas} disabled={repasLoading}
                style={{background:'#C9972B',color:'#fff',border:'none',padding:'8px 16px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                {repasLoading?'⏳ Recherche...':'🔍 Rechercher'} Actualiser
              </button>

              {/* Reset filtres */}
              {(repasDateDebut||repasDateFin||repasSearch) && (
                <button onClick={()=>{setRepasDateDebut('');setRepasDateFin('');setRepasSearch('');loadRepas()}}
                  style={{background:'rgba(100,116,139,.1)',color:'#64748b',border:'1px solid rgba(100,116,139,.2)',padding:'8px 12px',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:600}}>
                  ✕ Reset
                </button>
              )}

              {repasFiltered.length > 0 && (
                <button onClick={exportRepasCSV}
                  style={{background:'rgba(201,151,43,.1)',color:'#C9972B',border:'1px solid rgba(201,151,43,.3)',padding:'8px 14px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                  ⬇ Export CSV ({repasFiltered.length})
                </button>
              )}
            </div>
          </SearchCard>

          {repasFiltered.length > 0 ? (
            isMobile ? (
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                {repasFiltered.map((r,i)=>{
                  const dt = r.date_validation ? new Date(r.date_validation) : null
                  return (
                    <div key={r.id||i} style={{background:'#fff',border:'1px solid var(--border)',borderRadius:14,padding:'12px 13px',boxShadow:'var(--shadow)'}}>
                      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
                        <span style={{fontSize:13,fontWeight:700,color:'var(--blue)'}}>{r.resident||'—'}</span>
                        <span style={{background:'rgba(201,151,43,.12)',color:'#C9972B',padding:'2px 9px',borderRadius:20,fontSize:10.5,fontWeight:700}}>{r.type_repas_label||r.type_repas}</span>
                      </div>
                      <p style={{margin:0,fontSize:12,color:'var(--text-dim)'}}>{r.societe||'—'}{r.restaurant_nom ? ` · 🍽️ ${r.restaurant_nom}` : ''}</p>
                      <p style={{margin:'4px 0 0',fontSize:11.5,color:'var(--text-dim)'}}>
                        {dt ? dt.toLocaleDateString('fr-FR') + ' ' + dt.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}) : '—'} · Validé par {r.valide_par_nom||'—'}
                      </p>
                      {user?.is_superuser && <button onClick={()=>supprimerRepas(r)} style={{marginTop:6,background:'#fef2f2',color:'#dc2626',border:'1px solid #fecaca',borderRadius:6,padding:'3px 9px',fontSize:11,fontWeight:700,cursor:'pointer'}}>🗑️ Supprimer</button>}
                    </div>
                  )
                })}
              </div>
            ) : (
            <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
              <div style={{padding:'10px 16px',background:'#C9972B',color:'#fff',fontWeight:600,fontSize:13,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <span>📋 {repasFiltered.length}/{repasData.length} scan(s) de repas</span>
                <button onClick={exportRepasCSV}
                  style={{background:'rgba(255,255,255,.2)',color:'#fff',border:'1px solid rgba(255,255,255,.4)',padding:'4px 12px',borderRadius:20,cursor:'pointer',fontSize:12,fontWeight:600}}>
                  ⬇ CSV
                </button>
              </div>
              <div style={{overflowX:'auto',maxHeight:500,overflowY:'auto'}}>
                <table style={{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
                  <thead><tr style={{background:'var(--surface2)'}}>
                    {['Personnel','Société','Restaurant','Type repas','Date/Heure','Validé par', ...(user?.is_superuser ? [''] : [])].map(h=>(
                      <th key={h} style={{padding:'9px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'var(--text-dim)',letterSpacing:1,textTransform:'uppercase'}}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {repasFiltered.map((r,i)=>{
                      const dt = r.date_validation ? new Date(r.date_validation) : null
                      return (
                        <tr key={r.id||i} style={{borderTop:'1px solid var(--border)',background:i%2?'var(--surface2)':'#fff'}}>
                          <td style={{padding:'9px 12px',fontWeight:600,color:'var(--blue)'}}>{r.resident||'—'}</td>
                          <td style={{padding:'9px 12px',fontSize:12,color:'var(--text-dim)'}}>{r.societe||'—'}</td>
                          <td style={{padding:'9px 12px',fontSize:12,fontWeight:600,color:'#0f2a5c'}}>{r.restaurant_nom ? `🍽️ ${r.restaurant_nom}` : <span style={{color:'#94a3b8'}}>—</span>}</td>
                          <td style={{padding:'9px 12px'}}><span style={{background:'rgba(201,151,43,.12)',color:'#C9972B',padding:'3px 8px',borderRadius:20,fontSize:11,fontWeight:700}}>{r.type_repas_label||r.type_repas}</span></td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>
                            {dt ? dt.toLocaleDateString('fr-FR') + ' ' + dt.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}) : '—'}
                          </td>
                          <td style={{padding:'9px 12px',fontSize:11,color:'var(--text-dim)'}}>{r.valide_par_nom||'—'}</td>
                          {user?.is_superuser && <td style={{padding:'6px 12px'}}><button onClick={()=>supprimerRepas(r)} title="Supprimer ce repas (super utilisateur)" style={{background:'#fef2f2',color:'#dc2626',border:'1px solid #fecaca',borderRadius:6,padding:'3px 8px',fontSize:12,fontWeight:700,cursor:'pointer'}}>🗑️</button></td>}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            )
          ) : (
            <EmptyState icon="🍽️" text="Aucun scan enregistré. Utilisez la page Restaurant pour scanner les repas."/>
          )}
        </div>
      )}

      {tab==='maintenance' && (
        <div>
          <SearchCard title="🛠️ Historique des dossiers de maintenance clôturés" color="#5B6472">
            <div style={{display:'flex',gap:8,marginBottom:8,flexWrap:'wrap',alignItems:'center'}}>
              <input type="date" value={maintDateDebut||''} onChange={e=>setMaintDateDebut(e.target.value)}
                placeholder="Date clôture début"
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 10px',borderRadius:8,fontSize:13}} />

              <input type="date" value={maintDateFin||''} onChange={e=>setMaintDateFin(e.target.value)}
                placeholder="Date clôture fin"
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 10px',borderRadius:8,fontSize:13}} />

              <input type="text" value={maintSearch||''} onChange={e=>setMaintSearch(e.target.value)}
                placeholder="🔍 Titre, résidence, catégorie..."
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 12px',borderRadius:8,fontSize:13,minWidth:160}} />

              <button onClick={loadMaintenance} disabled={maintLoading}
                style={{background:'#5B6472',color:'#fff',border:'none',padding:'8px 16px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                {maintLoading?'⏳ Recherche...':'🔍 Actualiser'}
              </button>

              {(maintDateDebut||maintDateFin||maintSearch) && (
                <button onClick={()=>{setMaintDateDebut('');setMaintDateFin('');setMaintSearch('')}}
                  style={{background:'rgba(100,116,139,.1)',color:'#64748b',border:'1px solid rgba(100,116,139,.2)',padding:'8px 12px',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:600}}>
                  ✕ Reset
                </button>
              )}

              {maintFiltered.length > 0 && (
                <button onClick={exportMaintenanceCSV}
                  style={{background:'rgba(22,163,74,.1)',color:'#16a34a',border:'1px solid rgba(22,163,74,.3)',padding:'8px 14px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                  ⬇ Export CSV ({maintFiltered.length})
                </button>
              )}
            </div>
          </SearchCard>

          {maintFiltered.length > 0 ? (
            isMobile ? (
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                {maintFiltered.map((i,idx)=>{
                  const dtC = i.date_creation ? new Date(i.date_creation) : null
                  const dtF = i.date_cloture ? new Date(i.date_cloture) : null
                  return (
                    <div key={i.id||idx} onClick={()=>ouvrirDossierMaintenance(i)}
                      style={{background:'#fff',border:'1px solid var(--border)',borderRadius:14,padding:'12px 13px',boxShadow:'var(--shadow)',cursor:'pointer'}}>
                      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
                        <span style={{fontSize:13,fontWeight:700,color:'var(--blue)'}}>{i.titre||'—'}</span>
                        <span style={{background:'rgba(91,100,114,.12)',color:'#5B6472',padding:'2px 9px',borderRadius:20,fontSize:10.5,fontWeight:700}}>{i.priorite||'—'}</span>
                      </div>
                      <p style={{margin:0,fontSize:12,color:'var(--text-dim)'}}>{i.residence||'—'} · {i.categorie||'—'}</p>
                      <p style={{margin:'4px 0 0',fontSize:11.5,color:'var(--text-dim)'}}>
                        Créé {dtC ? dtC.toLocaleDateString('fr-FR') : '—'} · Clôturé {dtF ? dtF.toLocaleDateString('fr-FR') : '—'}
                      </p>
                    </div>
                  )
                })}
              </div>
            ) : (
            <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
              <div style={{padding:'10px 16px',background:'#5B6472',color:'#fff',fontWeight:600,fontSize:13}}>
                📋 {maintFiltered.length}/{maintData.length} dossier(s) clôturé(s)
              </div>
              <div style={{overflowX:'auto',maxHeight:500,overflowY:'auto'}}>
                <table style={{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
                  <thead><tr style={{background:'var(--surface2)'}}>
                    {['Titre','Catégorie','Résidence','Priorité','Créé le','Clôturé le',''].map(h=>(
                      <th key={h} style={{padding:'9px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'var(--text-dim)',letterSpacing:1,textTransform:'uppercase'}}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {maintFiltered.map((i,idx)=>{
                      const dtC = i.date_creation ? new Date(i.date_creation) : null
                      const dtF = i.date_cloture ? new Date(i.date_cloture) : null
                      return (
                        <tr key={i.id||idx} onClick={()=>ouvrirDossierMaintenance(i)}
                          style={{borderTop:'1px solid var(--border)',background:idx%2?'var(--surface2)':'#fff',cursor:'pointer'}}>
                          <td style={{padding:'9px 12px',fontWeight:600,color:'var(--blue)'}}>{i.titre||'—'}</td>
                          <td style={{padding:'9px 12px',fontSize:12,color:'var(--text-dim)'}}>{i.categorie||'—'}</td>
                          <td style={{padding:'9px 12px',fontSize:12,color:'var(--text-dim)'}}>{i.residence||'—'}</td>
                          <td style={{padding:'9px 12px'}}><span style={{background:'rgba(91,100,114,.12)',color:'#5B6472',padding:'3px 8px',borderRadius:20,fontSize:11,fontWeight:700}}>{i.priorite||'—'}</span></td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{dtC ? dtC.toLocaleDateString('fr-FR') : '—'}</td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{dtF ? dtF.toLocaleDateString('fr-FR') : '—'}</td>
                          <td style={{padding:'9px 12px'}}>
                            <button onClick={(e)=>{e.stopPropagation(); ouvrirDossierMaintenance(i)}}
                              style={{background:'rgba(91,100,114,.1)',color:'#5B6472',border:'1px solid rgba(91,100,114,.25)',padding:'4px 10px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700,whiteSpace:'nowrap'}}>
                              📄 Rapport
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            )
          ) : (
            <EmptyState icon="🛠️" text={maintLoading ? "Chargement..." : "Aucun dossier de maintenance clôturé."}/>
          )}

          {maintSelected && (
            <div style={{ position:'fixed', inset:0, background:'rgba(15,36,71,.5)', zIndex:900,
              display:'flex', alignItems:'center', justifyContent:'flex-end' }}
              onClick={e=>e.target===e.currentTarget && setMaintSelected(null)}>
              <div style={{ background:'#fff', width:'100%', maxWidth:460, height:'100%', overflow:'auto', boxShadow:'-4px 0 30px rgba(0,0,0,.2)' }}>
                <div style={{ background:'linear-gradient(135deg,#5B6472,#3a4048)', color:'#fff', padding:'14px 16px', position:'sticky', top:0, zIndex:10, display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
                  <div>
                    <div style={{ fontWeight:700, fontSize:15 }}>{maintSelected.titre}</div>
                    <div style={{ fontSize:11, opacity:.8, marginTop:2 }}>{maintSelected.residence} · {maintSelected.categorie} · 🔒 Clôturé</div>
                  </div>
                  <div style={{display:'flex',gap:6,alignItems:'flex-start'}}>
                    <button onClick={()=>imprimerRapport(maintSelected)}
                      title="Imprimer le rapport"
                      style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', width:28, height:28, borderRadius:8, cursor:'pointer', fontSize:14 }}>🖨️</button>
                    <button onClick={()=>setMaintSelected(null)}
                      style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', width:28, height:28, borderRadius:8, cursor:'pointer', fontSize:16 }}>✕</button>
                  </div>
                </div>

                <div style={{ padding:16 }}>
                  {maintSelLoading && <div style={{textAlign:'center',color:'var(--text-dim)',padding:20}}>⏳ Chargement du rapport...</div>}

                  <div style={{ background:'#f8fafc', borderRadius:10, padding:12, marginBottom:12 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:4 }}>DESCRIPTION DE L'INCIDENT</div>
                    <div style={{ fontSize:13 }}>{maintSelected.description || '—'}</div>
                  </div>

                  {(maintSelected.photo_base64 || maintSelected.photo_resolution_base64) && (
                    <div style={{ display:'grid', gridTemplateColumns: (maintSelected.photo_base64 && maintSelected.photo_resolution_base64) ? '1fr 1fr' : '1fr', gap:10, marginBottom:12 }}>
                      {maintSelected.photo_base64 && (
                        <div>
                          <div style={{ fontSize:10, fontWeight:700, color:'#64748b', marginBottom:4 }}>📷 PHOTO AVANT</div>
                          <img src={`data:${maintSelected.photo_mime||'image/jpeg'};base64,${maintSelected.photo_base64}`}
                            style={{ width:'100%', borderRadius:8, border:'1px solid #e2e8f0', display:'block' }}
                            alt="Photo avant intervention" />
                        </div>
                      )}
                      {maintSelected.photo_resolution_base64 && (
                        <div>
                          <div style={{ fontSize:10, fontWeight:700, color:'#16a34a', marginBottom:4 }}>📷 PHOTO APRÈS</div>
                          <img src={`data:image/jpeg;base64,${maintSelected.photo_resolution_base64}`}
                            style={{ width:'100%', borderRadius:8, border:'1px solid #bbf7d0', display:'block' }}
                            alt="Photo après intervention" />
                        </div>
                      )}
                    </div>
                  )}

                  {maintSelected.commentaire_resolution && (
                    <div style={{ background:'rgba(22,163,74,.06)', border:'1px solid rgba(22,163,74,.2)', borderRadius:10, padding:12, marginBottom:12 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:'#16a34a', marginBottom:4 }}>✅ RAPPORT D'INTERVENTION / RÉSOLUTION</div>
                      <div style={{ fontSize:13 }}>{maintSelected.commentaire_resolution}</div>
                      {maintSelected.date_resolution && <div style={{fontSize:11,color:'var(--text-dim)',marginTop:6}}>Résolu le {new Date(maintSelected.date_resolution).toLocaleString('fr-FR')}</div>}
                    </div>
                  )}

                  {maintSelected.commentaire_cloture && (
                    <div style={{ background:'rgba(91,100,114,.06)', border:'1px solid rgba(91,100,114,.2)', borderRadius:10, padding:12, marginBottom:12 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:'#5B6472', marginBottom:4 }}>🔒 COMMENTAIRE DE CLÔTURE</div>
                      <div style={{ fontSize:13 }}>{maintSelected.commentaire_cloture}</div>
                      {maintSelected.date_cloture && <div style={{fontSize:11,color:'var(--text-dim)',marginTop:6}}>Clôturé le {new Date(maintSelected.date_cloture).toLocaleString('fr-FR')}</div>}
                    </div>
                  )}

                  {!maintSelLoading && !maintSelected.commentaire_resolution && !maintSelected.commentaire_cloture && (
                    <div style={{fontSize:12,color:'var(--text-dim)',fontStyle:'italic',marginBottom:12}}>Aucun rapport d'intervention renseigné pour ce dossier.</div>
                  )}

                  <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:8, fontSize:12 }}>
                    <div><span style={{color:'var(--text-dim)'}}>Priorité :</span> <b>{maintSelected.priorite || '—'}</b></div>
                    <div><span style={{color:'var(--text-dim)'}}>Créé le :</span> <b>{maintSelected.date_creation ? new Date(maintSelected.date_creation).toLocaleDateString('fr-FR') : '—'}</b></div>
                    <div><span style={{color:'var(--text-dim)'}}>Déclaré par :</span> <b>{maintSelected.auteur_nom || '—'}</b></div>
                    <div><span style={{color:'var(--text-dim)'}}>Assigné à :</span> <b>{maintSelected.assigne_nom || '—'}</b></div>
                  </div>

                  {maintSelected.commentaires?.length > 0 && (
                    <div style={{ marginTop:16 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:8 }}>💬 HISTORIQUE DES COMMENTAIRES</div>
                      {maintSelected.commentaires.map((c,i)=>(
                        <div key={i} style={{ background:'#f8fafc', borderRadius:8, padding:10, marginBottom:6, fontSize:12 }}>
                          <div style={{ fontWeight:600, marginBottom:2 }}>{c.auteur_nom || c.auteur || '—'}</div>
                          <div>{c.contenu || c.texte || c.commentaire}</div>
                          {c.photo_base64 && (
                            <img src={`data:image/jpeg;base64,${c.photo_base64}`}
                              style={{ width:'100%', maxWidth:200, borderRadius:6, border:'1px solid #e2e8f0', display:'block', marginTop:6 }}
                              alt="Photo jointe au commentaire" />
                          )}
                          {(c.date_creation || c.date) && <div style={{fontSize:10,color:'var(--text-dim)',marginTop:4}}>{new Date(c.date_creation || c.date).toLocaleString('fr-FR')}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── PLAINTES (historique) ── */}
      {tab==='plaintes' && (
        <div>
          <SearchCard title="🧹 Historique des plaintes clôturées/rejetées" color="#5B6472">
            <div style={{display:'flex',gap:8,marginBottom:8,flexWrap:'wrap',alignItems:'center'}}>
              <input type="date" value={plaintesHistDateDebut||''} onChange={e=>setPlaintesHistDateDebut(e.target.value)}
                placeholder="Date clôture début"
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 10px',borderRadius:8,fontSize:13}} />

              <input type="date" value={plaintesHistDateFin||''} onChange={e=>setPlaintesHistDateFin(e.target.value)}
                placeholder="Date clôture fin"
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 10px',borderRadius:8,fontSize:13}} />

              <input type="text" value={plaintesHistSearch||''} onChange={e=>setPlaintesHistSearch(e.target.value)}
                placeholder="🔍 Occupant, résidence, catégorie..."
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 12px',borderRadius:8,fontSize:13,minWidth:160}} />

              <button onClick={loadPlaintesHistorique} disabled={plaintesHistLoading}
                style={{background:'#5B6472',color:'#fff',border:'none',padding:'8px 16px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                {plaintesHistLoading?'⏳ Recherche...':'🔍 Actualiser'}
              </button>

              {(plaintesHistDateDebut||plaintesHistDateFin||plaintesHistSearch) && (
                <button onClick={()=>{setPlaintesHistDateDebut('');setPlaintesHistDateFin('');setPlaintesHistSearch('')}}
                  style={{background:'rgba(100,116,139,.1)',color:'#64748b',border:'1px solid rgba(100,116,139,.2)',padding:'8px 12px',borderRadius:8,cursor:'pointer',fontSize:12,fontWeight:600}}>
                  ✕ Reset
                </button>
              )}

              {plaintesHistFiltered.length > 0 && (
                <button onClick={exportPlaintesCSV}
                  style={{background:'rgba(22,163,74,.1)',color:'#16a34a',border:'1px solid rgba(22,163,74,.3)',padding:'8px 14px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                  ⬇ Export CSV ({plaintesHistFiltered.length})
                </button>
              )}
            </div>
          </SearchCard>

          {plaintesHistFiltered.length > 0 ? (
            <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
              <div style={{padding:'10px 16px',background:'#5B6472',color:'#fff',fontWeight:600,fontSize:13}}>
                📋 {plaintesHistFiltered.length}/{plaintesHistData.length} dossier(s) clôturé(s)/rejeté(s)
              </div>
              <div style={{overflowX:'auto',maxHeight:500,overflowY:'auto'}}>
                <table style={{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
                  <thead><tr style={{background:'var(--surface2)'}}>
                    {['Catégorie','Résidence','Occupant','Statut','Créé le','Clôturé le',''].map(h=>(
                      <th key={h} style={{padding:'9px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'var(--text-dim)',letterSpacing:1,textTransform:'uppercase'}}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {plaintesHistFiltered.map((p,idx)=>{
                      const dtC = p.date_creation ? new Date(p.date_creation) : null
                      const dtF = p.date_cloture ? new Date(p.date_cloture) : null
                      const v = PLAINTE_STATUT_V[p.statut] || {bg:'var(--surface2)',color:'var(--text-dim)',label:p.statut}
                      return (
                        <tr key={p.id||idx} onClick={()=>setPlainteSelectionnee(p)}
                          style={{borderTop:'1px solid var(--border)',background:idx%2?'var(--surface2)':'#fff',cursor:'pointer'}}>
                          <td style={{padding:'9px 12px',fontWeight:600,color:'var(--blue)'}}>{p.categorie_label || p.categorie}{p.sous_categorie?` — ${p.sous_categorie}`:''}</td>
                          <td style={{padding:'9px 12px',fontSize:12,color:'var(--text-dim)'}}>{p.batiment_residence||'—'}</td>
                          <td style={{padding:'9px 12px',fontSize:12,color:'var(--text-dim)'}}>{p.occupant_nom||'—'}</td>
                          <td style={{padding:'9px 12px'}}><span style={{background:v.bg,color:v.color,padding:'3px 8px',borderRadius:20,fontSize:11,fontWeight:700}}>{v.label}</span></td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{dtC ? dtC.toLocaleDateString('fr-FR') : '—'}</td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{dtF ? dtF.toLocaleDateString('fr-FR') : '—'}</td>
                          <td style={{padding:'9px 12px'}}>
                            <button onClick={(e)=>{e.stopPropagation(); setPlainteSelectionnee(p)}}
                              style={{background:'rgba(91,100,114,.1)',color:'#5B6472',border:'1px solid rgba(91,100,114,.25)',padding:'4px 10px',borderRadius:6,cursor:'pointer',fontSize:11,fontWeight:700,whiteSpace:'nowrap'}}>
                              📄 Détail
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <EmptyState icon="🧹" text={plaintesHistLoading ? "Chargement..." : "Aucune plainte clôturée/rejetée."}/>
          )}

          {plainteSelectionnee && (
            <div style={{ position:'fixed', inset:0, background:'rgba(15,36,71,.5)', zIndex:900,
              display:'flex', alignItems:'center', justifyContent:'flex-end' }}
              onClick={e=>e.target===e.currentTarget && setPlainteSelectionnee(null)}>
              <div style={{ background:'#fff', width:'100%', maxWidth:460, height:'100%', overflow:'auto', boxShadow:'-4px 0 30px rgba(0,0,0,.2)' }}>
                <div style={{ background:'linear-gradient(135deg,#5B6472,#3a4048)', color:'#fff', padding:'14px 16px', position:'sticky', top:0, zIndex:10, display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
                  <div>
                    <div style={{ fontWeight:700, fontSize:15 }}>{plainteSelectionnee.categorie_label} — {plainteSelectionnee.sous_categorie}</div>
                    <div style={{ fontSize:11, opacity:.8, marginTop:2 }}>{plainteSelectionnee.batiment_residence} · {PLAINTE_STATUT_V[plainteSelectionnee.statut]?.label || plainteSelectionnee.statut}</div>
                  </div>
                  <div style={{display:'flex',gap:6,alignItems:'flex-start'}}>
                    <button onClick={()=>imprimerPlainte(plainteSelectionnee)} title="Fiche d'intervention"
                      style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', width:28, height:28, borderRadius:8, cursor:'pointer', fontSize:14 }}>🖨️</button>
                    <button onClick={()=>setPlainteSelectionnee(null)}
                      style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', width:28, height:28, borderRadius:8, cursor:'pointer', fontSize:16 }}>✕</button>
                  </div>
                </div>

                <div style={{ padding:16 }}>
                  <div style={{ background:'#f8fafc', borderRadius:10, padding:12, marginBottom:12 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:4 }}>DESCRIPTION</div>
                    <div style={{ fontSize:13 }}>{plainteSelectionnee.description || '—'}</div>
                  </div>

                  {plainteSelectionnee.resultat_resolution && (
                    <div style={{ background:'rgba(22,163,74,.06)', border:'1px solid rgba(22,163,74,.2)', borderRadius:10, padding:12, marginBottom:12 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:'#16a34a', marginBottom:4 }}>✅ RÉSOLUTION</div>
                      <div style={{ fontSize:13 }}>{plainteSelectionnee.resultat_resolution}</div>
                      {plainteSelectionnee.date_resolution && <div style={{fontSize:11,color:'var(--text-dim)',marginTop:6}}>Résolu le {new Date(plainteSelectionnee.date_resolution).toLocaleString('fr-FR')}</div>}
                    </div>
                  )}

                  {plainteSelectionnee.motif_cloture && (
                    <div style={{ background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:10, padding:12, marginBottom:12 }}>
                      <div style={{ fontSize:12, fontWeight:700, color:'#334155', marginBottom:4 }}>Clôturée sans réponse de l'occupant</div>
                      <div style={{ fontSize:13 }}>{plainteSelectionnee.motif_cloture}</div>
                    </div>
                  )}
                  {plainteSelectionnee.motif_rejet && (
                    <div style={{ background:'rgba(239,68,68,.06)', border:'1px solid rgba(239,68,68,.2)', borderRadius:10, padding:12, marginBottom:12 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:'#ef4444', marginBottom:4 }}>✕ MOTIF DU REJET</div>
                      <div style={{ fontSize:13 }}>{plainteSelectionnee.motif_rejet}</div>
                    </div>
                  )}

                  <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:8, fontSize:12 }}>
                    <div><span style={{color:'var(--text-dim)'}}>Occupant :</span> <b>{plainteSelectionnee.occupant_nom || '—'}</b></div>
                    <div><span style={{color:'var(--text-dim)'}}>Créé le :</span> <b>{plainteSelectionnee.date_creation ? new Date(plainteSelectionnee.date_creation).toLocaleDateString('fr-FR') : '—'}</b></div>
                    <div><span style={{color:'var(--text-dim)'}}>Clôturé le :</span> <b>{plainteSelectionnee.date_cloture ? new Date(plainteSelectionnee.date_cloture).toLocaleDateString('fr-FR') : '—'}</b></div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab==='induction' && (
        <div>
          <SearchCard title="🎓 Historique des inductions QHSE" color="#0F2A5C">
            <div style={{display:'flex',gap:8,marginBottom:8,flexWrap:'wrap',alignItems:'center'}}>
              <select value={inductionStatFilter} onChange={e=>setInductionStatFilter(e.target.value)}
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 10px',borderRadius:8,fontSize:13}}>
                <option value="">Tous statuts</option>
                <option value="en_cours">En cours</option>
                <option value="valide">Validé — Induit</option>
                <option value="refuse">Refusé</option>
                <option value="expire">Expiré</option>
              </select>

              <input type="text" value={inductionSearch||''} onChange={e=>setInductionSearch(e.target.value)}
                placeholder="🔍 Nom, société..."
                style={{background:'var(--surface2)',border:'1px solid var(--border)',color:'var(--text)',padding:'8px 12px',borderRadius:8,fontSize:13,minWidth:160}} />

              <button onClick={loadInduction} disabled={inductionLoading}
                style={{background:'var(--rzc-navy)',color:'#fff',border:'none',padding:'8px 16px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                {inductionLoading?'⏳ Recherche...':'🔍 Actualiser'}
              </button>

              {inductionFiltered.length > 0 && (
                <button onClick={exportInductionCSV}
                  style={{background:'rgba(22,163,74,.1)',color:'#16a34a',border:'1px solid rgba(22,163,74,.3)',padding:'8px 14px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
                  ⬇ Export CSV ({inductionFiltered.length})
                </button>
              )}
            </div>
          </SearchCard>

          {inductionFiltered.length > 0 ? (
            isMobile ? (
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                {inductionFiltered.map((r,idx)=>{
                  const p = r.personnel_detail || {}
                  const statutStyle = {
                    en_cours: {bg:'rgba(217,119,6,.12)',color:'#d97706',label:'En cours'},
                    valide:   {bg:'rgba(22,163,74,.12)',color:'#16a34a',label:'Validé — Induit'},
                    refuse:   {bg:'rgba(220,38,38,.12)',color:'#dc2626',label:'Refusé'},
                    expire:   {bg:'rgba(100,116,139,.12)',color:'#64748b',label:'Expiré'},
                  }[r.statut] || {bg:'rgba(100,116,139,.12)',color:'#64748b',label:r.statut}
                  return (
                    <div key={r.id||idx} style={{background:'#fff',border:'1px solid var(--border)',borderRadius:14,padding:'12px 13px',boxShadow:'var(--shadow)'}}>
                      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
                        <span style={{fontSize:13,fontWeight:700,color:'var(--blue)'}}>{p.nom} {p.prenom}</span>
                        <span style={{background:statutStyle.bg,color:statutStyle.color,padding:'2px 9px',borderRadius:20,fontSize:10.5,fontWeight:700}}>{statutStyle.label}</span>
                      </div>
                      <p style={{margin:0,fontSize:12,color:'var(--text-dim)'}}>{p.societe||'—'} · {r.progression ?? 0}% · Quiz {r.quiz_score != null ? `${r.quiz_score}%` : '—'}</p>
                      <p style={{margin:'4px 0 0',fontSize:11.5,color:'var(--text-dim)'}}>
                        {r.date_debut ? new Date(r.date_debut).toLocaleDateString('fr-FR') : '—'} → {r.date_fin ? new Date(r.date_fin).toLocaleDateString('fr-FR') : '—'} {r.badge_emis ? '· 🪪 Badge émis' : ''}
                      </p>
                    </div>
                  )
                })}
              </div>
            ) : (
            <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
              <div style={{padding:'10px 16px',background:'var(--rzc-navy)',color:'#fff',fontWeight:600,fontSize:13}}>
                🎓 {inductionFiltered.length}/{inductionData.length} induction(s)
              </div>
              <div style={{overflowX:'auto',maxHeight:500,overflowY:'auto'}}>
                <table style={{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
                  <thead><tr style={{background:'var(--surface2)'}}>
                    {['Nom','Société','Statut','Progression','Score quiz','Débuté le','Terminé le','Badge'].map(h=>(
                      <th key={h} style={{padding:'9px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'var(--text-dim)',letterSpacing:1,textTransform:'uppercase'}}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {inductionFiltered.map((r,idx)=>{
                      const p = r.personnel_detail || {}
                      const statutStyle = {
                        en_cours: {bg:'rgba(217,119,6,.12)',color:'#d97706',label:'En cours'},
                        valide:   {bg:'rgba(22,163,74,.12)',color:'#16a34a',label:'Validé — Induit'},
                        refuse:   {bg:'rgba(220,38,38,.12)',color:'#dc2626',label:'Refusé'},
                        expire:   {bg:'rgba(100,116,139,.12)',color:'#64748b',label:'Expiré'},
                      }[r.statut] || {bg:'rgba(100,116,139,.12)',color:'#64748b',label:r.statut}
                      return (
                        <tr key={r.id||idx} style={{borderTop:'1px solid var(--border)',background:idx%2?'var(--surface2)':'#fff'}}>
                          <td style={{padding:'9px 12px',fontWeight:600,color:'var(--blue)'}}>{p.nom} {p.prenom}</td>
                          <td style={{padding:'9px 12px',fontSize:12,color:'var(--text-dim)'}}>{p.societe||'—'}</td>
                          <td style={{padding:'9px 12px'}}><span style={{background:statutStyle.bg,color:statutStyle.color,padding:'3px 10px',borderRadius:20,fontSize:11,fontWeight:700}}>{statutStyle.label}</span></td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:12}}>{r.progression ?? 0}%</td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:12}}>{r.quiz_score != null ? `${r.quiz_score}%` : '—'}</td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{r.date_debut ? new Date(r.date_debut).toLocaleDateString('fr-FR') : '—'}</td>
                          <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{r.date_fin ? new Date(r.date_fin).toLocaleDateString('fr-FR') : '—'}</td>
                          <td style={{padding:'9px 12px',fontSize:12}}>{r.badge_emis ? '✅' : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            )
          ) : (
            <EmptyState icon="🎓" text={inductionLoading ? "Chargement..." : "Aucune induction enregistrée."}/>
          )}
        </div>
      )}

      {/* ── AUDIT (ARCHIVE) ── */}
      {tab==='audit' && (
        <div>
          <SearchCard title="🛡️ Audit — archive (hors journée en cours)" color="#0F2A5C">
            <div style={{fontSize:11.5,color:'var(--text-dim)',marginBottom:10}}>
              La journée en cours reste consultable en direct sur la page <b>Audit Trail</b> — cet onglet sert à retrouver les traces des <b>autres dates</b>.
            </div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:8,marginBottom:10}}>
              <Fld label="Du">
                <input type="date" value={auditFiltres.date_debut} max={yesterdayStr}
                  onChange={e=>setAuditFiltres({...auditFiltres,date_debut:e.target.value})} style={inp}/>
              </Fld>
              <Fld label="Au">
                <input type="date" value={auditFiltres.date_fin} max={yesterdayStr}
                  onChange={e=>setAuditFiltres({...auditFiltres,date_fin:e.target.value})} style={inp}/>
              </Fld>
              <Fld label="Module">
                <select value={auditFiltres.module} onChange={e=>setAuditFiltres({...auditFiltres,module:e.target.value})} style={inp}>
                  <option value="">Tous</option>
                  <option value="connexion">Connexion</option>
                  <option value="boutique">Boutique</option>
                  <option value="Personnel">Personnel</option>
                  <option value="Maintenance">Maintenance</option>
                  <option value="Restauration">Restauration</option>
                  <option value="Événements">Événements</option>
                </select>
              </Fld>
              <Fld label="Action">
                <input type="text" value={auditFiltres.action} placeholder="ex: login_reussi, Modification..."
                  onChange={e=>setAuditFiltres({...auditFiltres,action:e.target.value})} style={inp}/>
              </Fld>
              <Fld label="Utilisateur">
                <input type="text" value={auditFiltres.utilisateur} placeholder="nom ou identifiant"
                  onChange={e=>setAuditFiltres({...auditFiltres,utilisateur:e.target.value})} style={inp}/>
              </Fld>
            </div>
            <button onClick={loadAudit} disabled={auditLoading}
              style={{background:'var(--rzc-navy)',color:'#fff',border:'none',padding:'8px 16px',borderRadius:8,cursor:'pointer',fontSize:13,fontWeight:700}}>
              {auditLoading ? '⏳ Recherche...' : '🔍 Rechercher'}
            </button>
          </SearchCard>

          {auditLoading ? (
            <div style={{padding:40,textAlign:'center',color:'var(--text-dim)'}}>🔍 Recherche en cours...</div>
          ) : auditData.length > 0 ? (
            <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
              <div style={{padding:'10px 16px',background:'var(--rzc-navy)',color:'#fff',fontWeight:600,fontSize:13}}>
                🛡️ {auditData.length} événement(s)
              </div>
              <div style={{overflowX:'auto',maxHeight:560,overflowY:'auto'}}>
                <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
                  <thead><tr style={{background:'var(--surface2)'}}>
                    {['Horodatage','Utilisateur','Action','Module','Détail','IP'].map(h=>(
                      <th key={h} style={{padding:'9px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'var(--text-dim)',letterSpacing:1,textTransform:'uppercase'}}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {auditData.map((a,idx)=>(
                      <tr key={a.id||idx} style={{borderTop:'1px solid var(--border)',background:idx%2?'var(--surface2)':'#fff'}}>
                        <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:10.5,color:'var(--text-dim)'}}>{new Date(a.timestamp).toLocaleString('fr-FR')}</td>
                        <td style={{padding:'9px 12px',fontWeight:600}}>{a.utilisateur_nom}</td>
                        <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11,color:'var(--blue)'}}>{a.action}</td>
                        <td style={{padding:'9px 12px'}}>{a.module}</td>
                        <td style={{padding:'9px 12px',color:'var(--text-dim)',fontSize:11}}>{a.detail}</td>
                        <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:10,color:'var(--text-dim)'}}>{a.ip||'—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <EmptyState icon="🛡️" text={auditSearched ? "Aucun événement pour ces critères." : "Choisissez une plage de dates et lancez la recherche."}/>
          )}
        </div>
      )}
    </div>
  )
}

function EmptyState({ icon, text }) {
  return (
    <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,padding:40,textAlign:'center',color:'var(--text-dim)',boxShadow:'var(--shadow)'}}>
      <div style={{fontSize:36,marginBottom:10}}>{icon}</div>
      <div style={{fontSize:13}}>{text}</div>
    </div>
  )
}

function ResultsTable({ results, loading, searched, type, isMobile }) {
  if (loading) return <div style={{padding:40,textAlign:'center',color:'var(--text-dim)'}}>🔍 Recherche en cours...</div>
  if (!searched) return (
    <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,padding:40,textAlign:'center',color:'var(--text-dim)',boxShadow:'var(--shadow)'}}>
      <div style={{fontSize:36,marginBottom:10}}>🔍</div>
      <div style={{fontWeight:600,fontSize:14,marginBottom:4}}>Lancez une recherche</div>
      <div style={{fontSize:12}}>Sans filtre → affiche toutes les occupations · Avec filtres → résultats précis</div>
    </div>
  )
  if (results.length===0) return (
    <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,padding:40,textAlign:'center',color:'var(--text-dim)',boxShadow:'var(--shadow)'}}>
      <div style={{fontSize:36,marginBottom:10}}>📭</div>
      <div style={{fontSize:14}}>Aucun résultat pour ces critères</div>
    </div>
  )

  const totalJ = results.reduce((s,r)=>s+(r.duree_jours||0),0)
  const enCours = results.filter(r=>r.en_cours).length

  return (
    <div>
      <div style={{display:'flex',gap:10,marginBottom:12,flexWrap:'wrap'}}>
        <div style={{background:'var(--blue)',color:'#fff',borderRadius:8,padding:'6px 14px',fontSize:13,fontWeight:700}}>{results.length} résultat{results.length>1?'s':''}</div>
        <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:8,padding:'6px 14px',fontSize:13}}>Durée totale : <b style={{color:'var(--blue)'}}>{totalJ} jours</b></div>
        {enCours>0 && <div style={{background:'rgba(22,163,74,.1)',border:'1px solid rgba(22,163,74,.3)',borderRadius:8,padding:'6px 14px',fontSize:13,color:'#16a34a',fontWeight:700}}>{enCours} en cours</div>}
      </div>
      {isMobile ? (
        <div style={{display:'flex',flexDirection:'column',gap:10}}>
          {results.map((r,i)=>(
            <div key={String(r.id)} style={{background:'#fff',border:'1px solid var(--border)',borderRadius:14,padding:'12px 13px',boxShadow:'var(--shadow)'}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
                <span style={{fontSize:13,fontWeight:700,color:'var(--blue)'}}>{r.residence}{r.bloc?` · ${r.bloc}`:''}</span>
                <span style={{background:r.en_cours?'rgba(22,163,74,.12)':'var(--surface2)',color:r.en_cours?'#16a34a':'var(--text-dim)',padding:'2px 8px',borderRadius:20,fontSize:10.5,fontWeight:700}}>
                  {r.en_cours?'En cours':'Terminé'}
                </span>
              </div>
              {type==='chambre' && <p style={{margin:0,fontSize:12,color:'var(--text-2, #2D3B52)'}}>{r.occupant} {r.societe && `· ${r.societe}`}</p>}
              {type==='personne' && r.motif_depart && <p style={{margin:0,fontSize:12,color:'var(--text-dim)'}}>{r.motif_depart}</p>}
              <div style={{display:'flex',alignItems:'center',gap:8,marginTop:4}}>
                <p style={{margin:0,fontSize:11.5,color:'var(--text-dim)'}}>{r.date_arrivee} → {r.date_depart||'En cours'}</p>
                <Chip jours={r.duree_jours||0}/>
              </div>
            </div>
          ))}
        </div>
      ) : (
      <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
        <div style={{overflowX:'auto'}}>
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:12.5,minWidth:600}}>
            <thead><tr style={{background:'var(--blue)'}}>
              {(type==='chambre'
                ?['Résidence','Bloc','Occupant','Société','Arrivée','Départ','Durée','Statut']
                :['Résidence','Bloc','Arrivée','Départ','Durée','Motif','Statut']
              ).map(h=>(
                <th key={h} style={{padding:'9px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'rgba(255,255,255,.85)',letterSpacing:1,textTransform:'uppercase',fontWeight:500}}>{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {results.map((r,i)=>(
                <tr key={String(r.id)} style={{borderTop:'1px solid var(--border)',background:i%2?'var(--surface2)':'#fff'}}>
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontWeight:700,color:'var(--blue)'}}>{r.residence}</td>
                  <td style={{padding:'9px 12px',fontSize:11,color:'var(--text-dim)'}}>{r.bloc}</td>
                  {type==='chambre'&&<>
                    <td style={{padding:'9px 12px',fontWeight:600}}>{r.occupant}</td>
                    <td style={{padding:'9px 12px',fontSize:11}}>{r.societe||'—'}</td>
                  </>}
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{r.date_arrivee}</td>
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11,color:!r.date_depart?'#16a34a':'inherit',fontWeight:!r.date_depart?700:'normal'}}>{r.date_depart||'En cours'}</td>
                  <td style={{padding:'9px 12px'}}><Chip jours={r.duree_jours||0}/></td>
                  {type==='personne'&&<td style={{padding:'9px 12px',fontSize:11,color:'var(--text-dim)'}}>{r.motif_depart||'—'}</td>}
                  <td style={{padding:'9px 12px'}}>
                    <span style={{background:r.en_cours?'rgba(22,163,74,.12)':'var(--surface2)',color:r.en_cours?'#16a34a':'var(--text-dim)',padding:'3px 8px',borderRadius:20,fontSize:11,fontWeight:700}}>
                      {r.en_cours?'✅ En cours':'Terminé'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  )
}

function VoyageTable({ voyages, showPersonnel, isMobile }) {
  if (!voyages||voyages.length===0) return <EmptyState icon="🚌" text="Aucun voyage enregistré"/>
  if (isMobile) {
    return (
      <div style={{display:'flex',flexDirection:'column',gap:10}}>
        {voyages.map((v,i)=>{
          const sc = Object.values(STATUT_V).find(x=>x.label===v.statut_label)||STATUT_V.retour
          return (
            <div key={v.id||i} style={{background:'#fff',border:'1px solid var(--border)',borderRadius:14,padding:'12px 13px',boxShadow:'var(--shadow)'}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
                <span style={{fontSize:13,fontWeight:700,color:'var(--blue)'}}>{showPersonnel ? v.personnel : `Voyage #${i+1}`}</span>
                <span style={{background:sc.bg,color:sc.color,padding:'2px 9px',borderRadius:20,fontSize:10.5,fontWeight:700}}>{v.statut_label||v.statut}</span>
              </div>
              <p style={{margin:0,fontSize:12,color:'var(--text-2, #2D3B52)'}}>
                {showPersonnel && v.societe ? `${v.societe} · ` : ''}🏠 {v.chambre||'—'} · 📍 {v.destination||'—'}
              </p>
              <p style={{margin:'4px 0 0',fontSize:11.5,color:'var(--text-dim)'}}>
                Départ {v.date_depart_effective||v.date_depart||'—'} → Retour {v.date_retour_effective||v.date_retour_prevue||'En cours'}
              </p>
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <div style={{background:'#fff',border:'1px solid var(--border)',borderRadius:12,overflow:'hidden',boxShadow:'var(--shadow)'}}>
      <div style={{overflowX:'auto'}}>
        <table style={{width:'100%',borderCollapse:'collapse',fontSize:12.5,minWidth:600}}>
          <thead><tr style={{background:'var(--blue)'}}>
            {(showPersonnel
              ?['Personnel','Société','Chambre','Destination','Départ prévu','Départ réel','Retour prévu','Retour réel','Statut']
              :['#','Chambre','Destination','Départ prévu','Départ réel','Retour prévu','Retour réel','Statut']
            ).map(h=>(
              <th key={h} style={{padding:'9px 12px',textAlign:'left',fontSize:10,fontFamily:'Icones, monospace',color:'rgba(255,255,255,.85)',letterSpacing:1,textTransform:'uppercase',fontWeight:500}}>{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {voyages.map((v,i)=>{
              const sc = Object.values(STATUT_V).find(x=>x.label===v.statut_label)||STATUT_V.retour
              return (
                <tr key={v.id||i} style={{borderTop:'1px solid var(--border)',background:i%2?'var(--surface2)':'#fff'}}>
                  {showPersonnel
                    ?<><td style={{padding:'9px 12px',fontWeight:600}}>{v.personnel}</td><td style={{padding:'9px 12px',fontSize:11,color:'var(--text-dim)'}}>{v.societe}</td></>
                    :<td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontWeight:700,color:'var(--blue)'}}>#{i+1}</td>
                  }
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',color:'var(--blue)',fontWeight:700}}>{v.chambre||'—'}</td>
                  <td style={{padding:'9px 12px',fontWeight:600}}>{v.destination||<span style={{color:'var(--text-dim)'}}>—</span>}</td>
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{v.date_depart}</td>
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11,color:!v.date_depart_effective?'#ea580c':'inherit'}}>{v.date_depart_effective||'—'}</td>
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11}}>{v.date_retour_prevue}</td>
                  <td style={{padding:'9px 12px',fontFamily:'Icones, monospace',fontSize:11,color:!v.date_retour_effective?'#ea580c':'inherit'}}>{v.date_retour_effective||'En cours'}</td>
                  <td style={{padding:'9px 12px'}}><span style={{background:sc.bg,color:sc.color,padding:'3px 10px',borderRadius:20,fontSize:11,fontWeight:700}}>{v.statut_label||v.statut}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
