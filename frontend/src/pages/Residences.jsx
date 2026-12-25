
import { libelleResidentsPrincipaux } from '../utils/chambres'
import React, { useEffect, useState } from 'react'
import { batiments, personnel as personnelAPI, occupationHistory, occupationHistoryAdmin, residentsPrincipaux, incidents as incidentsAPI, plaintes as plaintesAPI } from '../api'
import { usePlainteCategories } from '../constants/plaintes'
import { useStore } from '../store'
import PhotoCapture from '../components/PhotoCapture'
import { toast, confirmDialog } from '../toast'
import SelectRecherche from '../components/SelectRecherche'
import { useIsMobile } from '../hooks/useIsMobile'

const bcolor = { Libre:'var(--rzc-green)', 'Occupé':'var(--rzc-red)', 'Réservé':'var(--rzc-blue)', Maintenance:'var(--rzc-ore-gold)' }
const today = new Date().toISOString().slice(0,10)

export default function Residences() {
  const isMobile = useIsMobile()
  const { user } = useStore()
  const isAdmin = user?.is_staff || user?.is_superuser || user?.profile?.role === 'admin'
  // Suppression d'une chambre réservée au superuser explicitement (demande :
  // "pour moi le superuser") - plus restreint que isAdmin (modifier reste
  // ouvert à tout admin, supprimer une fiche définitivement non).
  const isSuperuser = !!user?.is_superuser
  const PLAINTE_CATEGORIES = usePlainteCategories()
  const [data, setData] = useState([])
  const [personnelList, setPersonnelList] = useState([])
  const [loading, setLoading] = useState(true)
  const [apiErr,  setApiErr]  = useState('')
  const [search, setSearch] = useState('')
  const [statut, setStatut] = useState('')
  const [bloc, setBloc] = useState('')
  const [blocs, setBlocs] = useState([])
  const [futurDepart, setFuturDepart] = useState(false)

  // Modals
  const [editModal, setEditModal] = useState(null)       // Room being edited
  const [confirmModal, setConfirmModal] = useState(null)  // Preview before confirm
  const [conflitResidence, setConflitResidence] = useState(null) // { error, resident_principal, retour_prevu, alternatives }
  const [histModal, setHistModal] = useState(null)        // History view
  const [history, setHistory] = useState([])
  const [histLoading, setHistLoading] = useState(false)
  const [editHistModal, setEditHistModal] = useState(null) // Edit wrong history entry
  const [vueOnglet, setVueOnglet] = useState('chambres')
  // Gestion des blocs / actions en masse (admin)
  const [tousBlocs, setTousBlocs] = useState([])           // tous les blocs, indépendamment des filtres
  const [selectMode, setSelectMode] = useState(false)
  const [selection, setSelection] = useState(new Set())
  const [massModal, setMassModal] = useState(null)         // 'rename' | 'deplacer' | 'statut'
  const [massForm, setMassForm] = useState({ ancien:'', nouveau:'', statut:'Libre' })
  const [massBusy, setMassBusy] = useState(false)
  const kmlInputRef = React.useRef(null)
  const [renameRoom, setRenameRoom] = useState(null)       // { id, residence, bloc }

  const [form, setForm] = useState({ statut:'Libre', personnel:'', occupant:'', societe:'', date_arrivee:'', date_depart:'' })

  const load = () => {
    setLoading(true)
    const p = {}
    if (search) p.search = search
    if (statut) p.statut = statut
    if (bloc) p.bloc = bloc
    // Filtre S-1 désactivé temporairement (aucun départ programmé sur Render)
    // if (futurDepart) p.futur_depart = 's1'
    setApiErr('')
    batiments.list(p).then(r => {
      const items = r.data.results||r.data||[]
      if (!Array.isArray(items)) { setApiErr('Réponse API invalide'); setData([]); return }
      setData(items)
      const b = [...new Set(items.map(x=>x.bloc))].sort()
      setBlocs(b)
    }).catch(e => {
      if (e.response?.status === 401) setApiErr('Session expirée — reconnectez-vous')
      else setApiErr(`Erreur serveur ${e.response?.status || ''}: ${e.message}`)
    }).finally(() => setLoading(false))
    personnelAPI.list({page_size:5000}).then(r => setPersonnelList(r.data.results||r.data))
  }

  const chargerTousBlocs = () => {
    if (!isAdmin) return
    batiments.stats().then(r => setTousBlocs((r.data.par_bloc||[]).map(x=>x.bloc).filter(Boolean).sort())).catch(()=>{})
  }
  useEffect(() => { load() }, [search, statut, bloc, futurDepart])
  useEffect(() => { chargerTousBlocs() }, [isAdmin])

  // Liste des blocs : agrégat serveur, sinon repli sur la liste affichée
  const blocsDispo = tousBlocs.length ? tousBlocs : blocs
  const importerKml = async (e) => {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    try {
      const r = await batiments.importerKml(f)
      const ok = r.data.importes || [], err = r.data.erreurs || []
      toast.success(ok.map(x => `${x.nom} ${x.cree ? 'créée' : 'mise à jour'} (${x.bloc})`).join(', ') || 'Rien importé')
      if (err.length) toast.error(err.map(x => `${x.nom || '?'} : ${x.erreur}`).join(' ; '))
      load(); chargerTousBlocs()
    } catch (er) {
      if (er?.response?.data?.nom_requis) {
        const nom = (window.prompt('Nom de la chambre introuvable dans ce KML. Quel nom lui donner ? (ex: B106)') || '').trim()
        if (nom) {
          try {
            const r2 = await batiments.importerKml(f, '', nom)
            toast.success((r2.data.importes||[]).map(x => `${x.nom} ${x.cree ? 'créée' : 'mise à jour'} (${x.bloc})`).join(', '))
            load(); chargerTousBlocs()
          } catch (e2) { toast.error(e2?.response?.data?.error || 'Erreur import KML') }
        }
        return
      }
      toast.error(er?.response?.data?.error || `Erreur import KML (${er?.response?.status || er.message})`)
    }
  }
  const validerRenommage = async () => {
    const r = renameRoom
    try {
      await batiments.renommer(r.id, { residence: (r.residence||'').trim(), bloc: (r.bloc||'').trim(), etage: parseInt(r.etage,10) || 0, groupe_chambre: (r.groupe_chambre||'').trim(), residents_principaux_max: parseInt(r.residents_principaux_max,10) || 1 })
      toast.success('Chambre mise à jour')
      setRenameRoom(null); load(); chargerTousBlocs()
    } catch (er) { toast.error(er?.response?.data?.error || `Erreur (${er?.response?.status || er.message})`) }
  }

  const toggleSel = (id) => setSelection(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  // La sélection est conservée quand on change de filtre (ex: cocher les Réservé,
  // puis passer à un autre statut et en ajouter) ; « tout » ne porte que sur la liste affichée.
  const visiblesToutes = data.length > 0 && data.every(x => selection.has(x.id))
  const toutSelectionner = () => setSelection(prev => {
    const n = new Set(prev)
    if (data.every(x => n.has(x.id))) data.forEach(x => n.delete(x.id)); else data.forEach(x => n.add(x.id))
    return n
  })
  const quitterSelection = () => { setSelectMode(false); setSelection(new Set()) }

  const validerMasse = async () => {
    setMassBusy(true)
    try {
      if (massModal === 'rename') {
        const ancien = massForm.ancien || blocsDispo[0] || '', nouveau = (massForm.nouveau||'').trim()
        if (!ancien || !nouveau) { toast.error('Choisissez un bloc et saisissez le nouveau nom'); return }
        if (!await confirmDialog(`Renommer le bloc « ${ancien} » en « ${nouveau} » ?\n\nToutes ses chambres seront mises à jour et la carte SIG affichera le nouveau nom.`)) return
        const r = await batiments.renommerBloc(ancien, nouveau)
        toast.success(`${r.data.modifies} chambre(s) mise(s) à jour${r.data.fusion ? ' (fusion avec un bloc existant)' : ''}`)
        if (bloc === ancien) setBloc(nouveau)
      } else {
        const ids = [...selection]
        if (!ids.length) { toast.error('Aucune chambre sélectionnée'); return }
        const d = { ids, action: massModal === 'deplacer' ? 'deplacer_bloc' : 'statut' }
        if (massModal === 'deplacer') {
          d.bloc_cible = (massForm.nouveau||'').trim()
          if (!d.bloc_cible) { toast.error('Saisissez le bloc de destination'); return }
        } else { d.statut = massForm.statut; if (massForm.liberer) d.liberer_occupants = true }
        const r = await batiments.actionMasse(d)
        toast.success(`${r.data.modifies} chambre(s) modifiée(s)${r.data.liberes ? ` · ${r.data.liberes} occupant(s) libéré(s)` : ''}${r.data.ignores ? ` · ${r.data.ignores} ignorée(s) (occupées)` : ''}`)
        setSelection(new Set())
      }
      setMassModal(null)
      load(); chargerTousBlocs()
    } catch (e) {
      toast.error(e?.response?.data?.error || `Erreur (${e?.response?.status || e.message})`)
    } finally { setMassBusy(false) }
  }

  const supprimerSelection = async () => {
    const ids = [...selection]
    if (!ids.length) return
    if (!await confirmDialog(`Supprimer définitivement ${ids.length} chambre(s) ?\n\nLes chambres occupées seront ignorées. Action irréversible.`)) return
    try {
      const r = await batiments.actionMasse({ ids, action:'supprimer' })
      toast.success(`${r.data.modifies} supprimée(s)${r.data.ignores ? ` · ${r.data.ignores} ignorée(s) (occupées)` : ''}`)
      setSelection(new Set()); load(); chargerTousBlocs()
    } catch (e) { toast.error(e?.response?.data?.error || 'Erreur suppression') }
  }

  const openEdit = (b) => {
    setEditModal(b)
    setForm({
      statut:b.statut, personnel:b.personnel||'',
      occupant:b.occupant||'', societe:b.societe||'',
      date_arrivee:b.date_arrivee||today, date_depart:b.date_depart||''
    })
  }

  // BUG REEL CORRIGE ICI : "Modifier" existait déjà pour une chambre, mais
  // aucun moyen de supprimer purement et simplement une entrée erronée
  // (ex: "B196" créée par erreur, qui ne correspond à aucune chambre
  // réelle du camp) - le backend (BatimentViewSet.destroy) le permettait
  // déjà pour un admin, seul le bouton manquait côté interface.
  const supprimerBatiment = async (b) => {
    if (!await confirmDialog(`Supprimer définitivement "${b.residence}" (bloc ${b.bloc}) ?\n\nCeci efface la fiche de cette chambre/bâtiment — à réserver à la correction d'une entrée créée par erreur (ex: une chambre qui n'existe pas réellement).\n\nCette action est irréversible.`)) return
    try {
      await batiments.delete(b.id)
      setData(d => d.filter(x => x.id !== b.id))
      toast.success('Supprimé')
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Erreur suppression')
    }
  }

  // Step 1: Preview (no history created)
  const preview = () => {
    const payload = buildPayload()
    if (!payload) return
    // Show confirmation modal with summary
    const p = payload.personnel ? personnelList.find(x=>String(x.id)===String(payload.personnel)) : null
    setConfirmModal({
      batiment: editModal,
      payload,
      resume: {
        statut: form.statut,
        nom: p ? `${p.nom} ${p.prenom}` : (form.occupant || '—'),
        societe: p?.societe || form.societe || '—',
        date_arrivee: form.date_arrivee || '—',
        date_depart: form.date_depart || 'Non défini',
        creerHistorique: form.statut === 'Occupé' && (!!form.personnel || !!form.occupant) && !!form.date_arrivee
      }
    })
    setEditModal(null)
  }

  const buildPayload = () => {
    const payload = { statut: form.statut, date_arrivee: form.date_arrivee||null, date_depart: form.date_depart||null }
    if (form.personnel && form.personnel !== '') {
      payload.personnel = parseInt(form.personnel)
      const p = personnelList.find(x=>String(x.id)===String(form.personnel))
      if (p) { payload.occupant=`${p.nom} ${p.prenom}`; payload.societe=p.societe }
    } else {
      payload.personnel = null
      payload.occupant = form.occupant || null
      payload.societe = form.societe || null
    }
    return payload
  }

  // Une personne dort à un seul endroit : l'installer au camp termine son séjour à la Guest House (fait par le serveur)
  const signalerGuestHouse = r => { const l = r.data?.guesthouse_liberee; if (l?.length) toast.info(`Son séjour à la Guest House est terminé (chambre ${l.join(', ')} libérée).`) }

  // Step 2: Confirm WITH history
  const confirmSave = async (createHistory=true) => {
    try {
      signalerGuestHouse(await batiments.update(confirmModal.batiment.id, confirmModal.payload, createHistory))
      setConfirmModal(null)
      load()
    } catch(e) { await gererErreurSave(e, createHistory) }
  }

  // Erreurs de sauvegarde communes (avec OU sans historique) : conflit avec le résident
  // principal, réaffectation... — avant, « sans historique » affichait le JSON brut.
  const gererErreurSave = async (e, createHistory) => {
    {
      if (e.response?.status === 409 && e.response?.data?.conflit_residence_principale) {
        // Conflit avec un resident principal absent (section 9-12 du
        // document hebergement) - recherche immediatement des chambres
        // compatibles avec la MEME periode plutot que de laisser
        // l'utilisateur deviner quoi faire.
        let alternatives = []
        try {
          const r = await batiments.chambresDisponibles(confirmModal.payload.date_arrivee || new Date().toISOString().slice(0,10), confirmModal.payload.date_depart)
          alternatives = r.data.compatibles || []
        } catch {}
        setConflitResidence({ ...e.response.data, alternatives, createHistory })
        return
      }
      if (e.response?.status === 409 && e.response?.data?.reaffectation_requise) {
        const ok = await confirmDialog(`${e.response.data.error}\n\nRéaffecter cette personne à la nouvelle chambre ? L'ancienne (${e.response.data.ancienne_chambre}) sera automatiquement libérée.`)
        if (ok) {
          try {
            signalerGuestHouse(await batiments.update(confirmModal.batiment.id, {...confirmModal.payload, reaffectation:true}, createHistory))
            setConfirmModal(null)
            load()
            return
          } catch(e2) { toast.error('Erreur: ' + (e2.response?.data ? JSON.stringify(e2.response.data) : e2.message)) }
        }
        return
      }
      toast.error('Erreur: ' + (e.response?.data ? JSON.stringify(e.response.data) : e.message))
    }
  }

  // Save WITHOUT history (correction d'erreur)
  const saveSansHistorique = async () => {
    try {
      signalerGuestHouse(await batiments.update(confirmModal.batiment.id, confirmModal.payload, false))
      setConfirmModal(null)
      load()
    } catch(e) { await gererErreurSave(e, false) }
  }

  const choisirAlternative = (b) => {
    // Reprend exactement le meme payload (occupant, dates) mais vise la
    // nouvelle chambre compatible choisie.
    setConfirmModal(cm => ({ ...cm, batiment: b }))
    setConflitResidence(null)
    // Relance directement la sauvegarde sur la nouvelle chambre
    batiments.update(b.id, confirmModal.payload, conflitResidence.createHistory)
      .then(()=>{ setConfirmModal(null); load(); toast.success(`Affecté à ${b.residence} à la place.`) })
      .catch(e=>toast.error('Erreur: ' + (e.response?.data ? JSON.stringify(e.response.data) : e.message)))
  }

  const confirmerMalgreConflit = async () => {
    try {
      await batiments.update(confirmModal.batiment.id, {...confirmModal.payload, ignorer_conflit_residence:true}, conflitResidence.createHistory)
      setConflitResidence(null); setConfirmModal(null)
      load()
    } catch(e) { toast.error('Erreur: ' + (e.response?.data ? JSON.stringify(e.response.data) : e.message)) }
  }

  const openHistory = async (b) => {
    setHistModal(b)
    setHistLoading(true)
    setHistory([])
    try {
      const r = await occupationHistory.recherche({ batiment: b.residence })
      setHistory(r.data.results||r.data||[])
    } catch(e) { console.error(e) }
    finally { setHistLoading(false) }
  }

  const deleteHistoryEntry = async (id) => {
    const h = history.find(x => x.id === id)
    const enCours = h && !h.date_depart
    if (!await confirmDialog(enCours
      ? 'Supprimer cette entrée ?\nC\'est l\'occupation EN COURS : la chambre sera aussi libérée.'
      : 'Supprimer cette entrée d\'historique ?\nLa chambre ne sera pas modifiée.')) return
    try {
      const rr = await occupationHistoryAdmin.delete(id)
      if (rr?.data?.chambre_liberee) { toast.success('Chambre libérée'); load() }
      // Refresh history
      const r = await occupationHistory.recherche({ batiment: histModal.residence })
      setHistory(r.data.results||r.data||[])
    } catch(e) { toast.error(e.response?.data?.error || 'Erreur') }
  }

  // Diagnostic demande explicitement : la carte SIG (endpoint geojson)
  // ecarte SILENCIEUSEMENT tout batiment sans coordonnees GPS ni
  // geometrie tracee - c'est la cause la plus probable d'un ecart entre
  // le total ici (data.length, TOUJOURS complet - list() ne filtre et
  // ne pagine jamais) et ce qui s'affiche sur la carte. Identifie ici
  // precisement LESQUELS, pour guider la mise a jour de la carte.
  const sansPosition = data.filter(b => !b.geojson_geometry && !(b.latitude && b.longitude))

  const inp = { background:'var(--rzc-charcoal-l2)', border:'1px solid var(--rzc-border-light)', color:'var(--rzc-text)', padding:'8px 12px', borderRadius:8, fontSize:13, outline:'none', fontFamily:'inherit', width:'100%' }

  return (
    <div className="rzc-page-scope" style={{ padding:'16px' }}>
      {/* Header */}
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:16, flexWrap:'wrap', gap:10 }}>
        <div>
          <h2 style={{ fontSize:19, fontWeight:700, color:'var(--rzc-navy)' }}>🏠 {isAdmin ? 'Gestion des Résidences' : 'Ma résidence'}</h2>
          <p style={{ fontSize:12, color:'var(--rzc-text-3)', marginTop:3 }}>
            {isAdmin ? `${data.length} bâtiments · ${blocs.length} blocs · Confirmation avant historisation` : 'Votre chambre / bâtiment attribué'}
          </p>
        </div>
        {isAdmin && (
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
          <a href={batiments.exportCsv({})} style={{ background:'var(--rzc-green)', color:'#fff', padding:'7px 12px', borderRadius:8, textDecoration:'none', fontSize:12, fontWeight:700 }}>⬇ CSV</a>
          <a href={batiments.exportBlocs()} style={{ background:'var(--rzc-navy)', color:'#fff', padding:'7px 12px', borderRadius:8, textDecoration:'none', fontSize:12, fontWeight:700 }}>⬇ Blocs</a>
          <input type="file" accept=".kml,.xml" ref={kmlInputRef} style={{ display:'none' }} onChange={importerKml}/>
          <button onClick={()=>kmlInputRef.current?.click()}
            style={{ background:'#0369a1', color:'#fff', border:'none', padding:'7px 12px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>📥 Importer KML</button>
          <button onClick={()=>{ setMassForm(f=>({...f, ancien: bloc || blocsDispo[0] || '', nouveau:''})); setMassModal('rename') }}
            style={{ background:'#7c3aed', color:'#fff', border:'none', padding:'7px 12px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>✏️ Renommer un bloc</button>
          <button onClick={()=> selectMode ? quitterSelection() : setSelectMode(true)}
            style={{ background:selectMode?'#dc2626':'#0f766e', color:'#fff', border:'none', padding:'7px 12px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>
            {selectMode ? '✕ Quitter la sélection' : '☑ Actions en masse'}</button>
        </div>
        )}
      </div>

      {sansPosition.length > 0 && (
        <div style={{ background:'#fef3c7', border:'1px solid #fde68a', borderRadius:10, padding:'10px 14px', marginBottom:16 }}>
          <div style={{ fontSize:12.5, fontWeight:700, color:'#92400e', marginBottom:4 }}>
            ⚠️ {sansPosition.length} bâtiment(s) sans position GPS — invisible(s) sur la Carte SIG
          </div>
          <div style={{ fontSize:12, color:'#78350f' }}>
            {sansPosition.map(b=>b.residence).join(', ')} — à tracer sur la carte pour qu'ils y apparaissent.
          </div>
        </div>
      )}

      {/* Onglets */}
      <div style={{ display:'flex', gap:2, marginBottom:16, background:isMobile?'#E9EDF3':'transparent', borderRadius:isMobile?10:0, padding:isMobile?4:0 }}>
        <button onClick={()=>setVueOnglet('chambres')}
          style={{ flex:isMobile?1:'none', background: vueOnglet==='chambres' ? (isMobile?'#fff':'var(--rzc-navy)') : (isMobile?'transparent':'#f1f5f9'),
            color: vueOnglet==='chambres' ? (isMobile?'var(--rzc-navy)':'#fff') : '#475569',
            border:'none', padding:'8px 16px', borderRadius:9, cursor:'pointer', fontSize:12.5, fontWeight:700 }}>
          🏠 Chambres
        </button>
        {isAdmin && (
        <button onClick={()=>setVueOnglet('residents')}
          style={{ flex:isMobile?1:'none', background: vueOnglet==='residents' ? (isMobile?'#fff':'var(--rzc-navy)') : (isMobile?'transparent':'#f1f5f9'),
            color: vueOnglet==='residents' ? (isMobile?'var(--rzc-navy)':'#fff') : '#475569',
            border:'none', padding:'8px 16px', borderRadius:9, cursor:'pointer', fontSize:12.5, fontWeight:700 }}>
          ⭐ Résidents principaux
        </button>
        )}
      </div>

      {/* Onglet "Résidents principaux" réservé à l'admin (droit de
          délégation non implémenté) — un non-admin ne doit jamais voir
          cette vue, même si vueOnglet valait 'residents' avant un
          changement de rôle (session qui redevient non-admin, etc.). */}
      {vueOnglet==='residents' && isAdmin ? <ResidentsPrincipauxTab isAdmin={isAdmin} personnelList={personnelList} batimentsList={data} isMobile={isMobile} /> : <>

      {/* Filtres */}
      {isMobile ? (
        <div style={{marginBottom:12}}>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="🔍 Résidence, occupant..."
            style={{...inp,marginBottom:10,boxSizing:'border-box'}}/>
          <div style={{display:'flex',gap:8,overflowX:'auto',paddingBottom:2}}>
            {[['','Tous'],['Libre','🟢 Libre'],['Occupé','🔴 Occupé'],['Réservé','🔵 Réservé'],['Maintenance','🟠 Maintenance']].map(([v,l])=>(
              <button key={v||'tous'} onClick={()=>setStatut(v)}
                style={{flexShrink:0,padding:'6px 14px',borderRadius:99,fontSize:12,fontWeight:700,
                  border:`1px solid ${statut===v?'var(--rzc-navy)':'var(--rzc-border-light)'}`,
                  background:statut===v?'var(--rzc-navy)':'#fff',
                  color:statut===v?'#fff':'var(--rzc-text-3)'}}>
                {l}
              </button>
            ))}
          </div>
        </div>
      ) : (
      <div style={{ display:'flex', gap:8, marginBottom:14, flexWrap:'wrap' }}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="🔍 Résidence, occupant..."
          style={{ ...inp, width:170 }}/>
        <select value={statut} onChange={e=>setStatut(e.target.value)} style={{ ...inp, width:'auto' }}>
          <option value="">Tous statuts</option>
          <option value="Libre">🟢 Libre</option>
          <option value="Occupé">🔴 Occupé</option>
          <option value="Réservé">🔵 Réservé</option>
          <option value="Maintenance">🟠 Maintenance</option>
        </select>
        <select value={bloc} onChange={e=>setBloc(e.target.value)} style={{ ...inp, width:'auto' }}>
          <option value="">Tous blocs</option>
          {blocs.map(b=><option key={b}>{b}</option>)}
        </select>
        <button onClick={()=>setFuturDepart(!futurDepart)}
          style={{ padding:'7px 12px', borderRadius:8, border:`1px solid ${futurDepart?'var(--rzc-red)':'var(--rzc-border-light)'}`,
            background:futurDepart?'rgba(220,38,38,.1)':'var(--rzc-charcoal-l2)', color:futurDepart?'var(--rzc-red)':'var(--rzc-text-3)',
            cursor:'pointer', fontSize:12, fontWeight:futurDepart?700:400 }}>
          🚌 S-1{futurDepart?' ✓':''}
        </button>
        <span style={{ marginLeft:'auto', fontSize:11, color:'var(--rzc-text-3)', background:'var(--rzc-charcoal-l2)', padding:'7px 12px', borderRadius:8, border:'1px solid var(--rzc-border-light)' }}>
          {data.length} résidences
        </span>
      </div>
      )}
      {/* Warning: filtres sans résultats */}
      {data.length === 0 && (bloc || statut || search) && (
        <div style={{background:'#fffbeb',border:'1px solid #fde68a',borderRadius:10,
          padding:'12px 16px',marginBottom:12,display:'flex',alignItems:'center',
          justifyContent:'space-between',gap:10}}>
          <span style={{fontSize:13,color:'#92400e'}}>
            ⚠️ Aucun bâtiment pour ces filtres.
          </span>
          <button onClick={()=>{setBloc('');setStatut('');setSearch('')}}
            style={{background:'var(--rzc-copper)',color:'#fff',border:'none',padding:'5px 12px',
              borderRadius:7,cursor:'pointer',fontSize:11,fontWeight:700}}>
            ✕ Effacer
          </button>
        </div>
      )}


      {isAdmin && selectMode && (
        <div style={{ position:'sticky', top:0, zIndex:20, background:'#0f172a', color:'#fff', borderRadius:10, padding:'10px 14px', marginBottom:12, display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
          <b style={{ fontSize:12.5 }}>{selection.size} sélectionnée(s)</b>
          <button onClick={toutSelectionner} style={{ background:'rgba(255,255,255,.15)', color:'#fff', border:'none', padding:'5px 10px', borderRadius:6, cursor:'pointer', fontSize:11.5 }}>
            {visiblesToutes ? `Désélectionner l'affichage (${data.length})` : `Sélectionner l'affichage (${data.length})`}</button>
          <span style={{ fontSize:11, opacity:.8 }}>Filtre :</span>
          {[['','Tous'],['Libre','🟢'],['Occupé','🔴'],['Réservé','🔵'],['Maintenance','🟠']].map(([v,l])=>(
            <button key={v||'tous'} onClick={()=>setStatut(v)} title={v||'Tous statuts'}
              style={{ background: statut===v ? '#fff' : 'rgba(255,255,255,.15)', color: statut===v ? '#0f172a' : '#fff', border:'none', padding:'4px 9px', borderRadius:6, cursor:'pointer', fontSize:11.5, fontWeight:700 }}>{l}{v ? ' '+v : ''}</button>
          ))}
          <select value={bloc} onChange={e=>setBloc(e.target.value)} style={{ background:'rgba(255,255,255,.15)', color:'#fff', border:'none', borderRadius:6, padding:'4px 6px', fontSize:11.5 }}>
            <option value="" style={{color:'#000'}}>Tous blocs</option>
            {blocsDispo.map(b=><option key={b} value={b} style={{color:'#000'}}>{b}</option>)}
          </select>
          <span style={{ flex:1 }}/>
          <button disabled={!selection.size} onClick={()=>{ setMassForm(f=>({...f, nouveau:''})); setMassModal('deplacer') }}
            style={{ background:'#2563eb', color:'#fff', border:'none', padding:'6px 12px', borderRadius:6, cursor:'pointer', fontSize:11.5, fontWeight:700, opacity:selection.size?1:.5 }}>📦 Déplacer vers un bloc</button>
          <button disabled={!selection.size} onClick={()=>{ setMassForm(f=>({...f, statut:'Libre'})); setMassModal('statut') }}
            style={{ background:'#ca8a04', color:'#fff', border:'none', padding:'6px 12px', borderRadius:6, cursor:'pointer', fontSize:11.5, fontWeight:700, opacity:selection.size?1:.5 }}>🏷️ Changer le statut</button>
          {isSuperuser && <button disabled={!selection.size} onClick={supprimerSelection}
            style={{ background:'#dc2626', color:'#fff', border:'none', padding:'6px 12px', borderRadius:6, cursor:'pointer', fontSize:11.5, fontWeight:700, opacity:selection.size?1:.5 }}>🗑️ Supprimer</button>}
        </div>
      )}

      {/* Liste */}
      {isMobile ? (
        <div style={{display:'flex',flexDirection:'column',gap:10}}>
          {loading ? (
            <div style={{padding:24,textAlign:'center',color:'var(--rzc-text-3)'}}>Chargement...</div>
          ) : data.map(b=>(
            <div key={b.id} style={{background:'var(--rzc-charcoal-l1)',border:'1px solid var(--rzc-border-light)',borderRadius:14,padding:'12px 13px',display:'flex',flexDirection:'column',gap:5}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                <span style={{fontSize:13.5,fontWeight:700,color:'var(--rzc-navy)'}}>
                  {isAdmin && selectMode && <input type="checkbox" checked={selection.has(b.id)} onChange={()=>toggleSel(b.id)} style={{marginRight:8,width:18,height:18,verticalAlign:'middle'}}/>}
                  {b.residence} · Bloc {b.bloc}</span>
                <span style={{background:`${bcolor[b.statut]}18`,color:bcolor[b.statut],padding:'3px 9px',borderRadius:20,fontSize:11,fontWeight:700}}>{b.statut}</span>
              </div>
              <p style={{margin:0,fontSize:12,color:b.occupant?'var(--rzc-text)':'var(--rzc-text-3)'}}>
                {b.personnel_detail?`${b.personnel_detail.nom} ${b.personnel_detail.prenom} · ${b.personnel_detail.societe||''}`:(b.occupant||'Aucun occupant')}
              </p>
              {(b.date_arrivee||b.date_depart) && (
                <p style={{margin:0,fontSize:11,color:'var(--rzc-text-3)'}}>
                  {b.date_arrivee||'—'} → {b.date_depart||'—'}
                </p>
              )}
              <div style={{display:'flex',gap:8,marginTop:4}}>
                {isAdmin && <button onClick={()=>setRenameRoom({id:b.id,residence:b.residence,bloc:b.bloc,etage:b.etage||0,groupe_chambre:b.groupe_chambre||'',residents_principaux_max:b.residents_principaux_max||1})} style={{background:'#7c3aed',color:'#fff',border:'none',borderRadius:8,padding:'8px 10px',fontSize:13}} title="Renommer">🏷️</button>}
                {isAdmin && <button onClick={()=>openEdit(b)} style={{flex:1,background:'var(--rzc-navy)',color:'#fff',border:'none',borderRadius:8,padding:8,fontSize:11.5,fontWeight:700}}>✏️ Modifier</button>}
                <button onClick={()=>openHistory(b)} style={{flex:isAdmin?'none':1,background:'var(--rzc-charcoal-l2)',border:'1px solid var(--rzc-border-light)',color:'var(--rzc-text-3)',borderRadius:8,padding:'8px 12px',fontSize:13}} title="Historique">📋{!isAdmin && ' Historique'}</button>
                {isSuperuser && <button onClick={()=>supprimerBatiment(b)} style={{background:'var(--rzc-red)',color:'#fff',border:'none',borderRadius:8,padding:'8px 10px',fontSize:13}} title="Supprimer définitivement">🗑️</button>}
              </div>
            </div>
          ))}
        </div>
      ) : (
      <div style={{ background:'var(--rzc-charcoal-l1)', border:'1px solid var(--rzc-border-light)', borderRadius:12, overflow:'hidden', boxShadow:'var(--rzc-shadow)' }}>
        <div style={{ overflowX:'auto', WebkitOverflowScrolling:'touch' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12.5, minWidth:700 }}>
            <thead>
              <tr style={{ background:'var(--rzc-navy)' }}>
                {isAdmin && selectMode && <th style={{ padding:'10px 12px', width:30 }}><input type="checkbox" checked={data.length>0 && selection.size===data.length} onChange={toutSelectionner}/></th>}
                {['Résidence','Bloc','Statut','Occupant','Société','Arrivée','Départ','Actions'].map(h=>(
                  <th key={h} style={{ padding:'10px 12px', textAlign:'left', fontSize:10, fontFamily:'Icones, monospace', color:'rgba(255,255,255,.85)', letterSpacing:1, textTransform:'uppercase', fontWeight:500 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading
                ? <tr><td colSpan={9} style={{ padding:24, textAlign:'center', color:'var(--rzc-text-3)' }}>Chargement...</td></tr>
                : data.map((b,i)=>(
                  <tr key={b.id} style={{ borderTop:'1px solid var(--rzc-border-light)', background:i%2?'var(--rzc-charcoal-l2)':'transparent' }}>
                    {isAdmin && selectMode && <td style={{ padding:'9px 12px' }}><input type="checkbox" checked={selection.has(b.id)} onChange={()=>toggleSel(b.id)}/></td>}
                    <td style={{ padding:'9px 12px', fontFamily:'Icones, monospace', fontWeight:700, color:'var(--rzc-navy)' }}>{b.residence}</td>
                    <td style={{ padding:'9px 12px', fontSize:11, color:'var(--rzc-text-3)' }}>{b.bloc}{b.etage>0 && <span style={{ marginLeft:6, background:'#ede9fe', color:'#6d28d9', borderRadius:10, padding:'1px 7px', fontWeight:700 }}>É{b.etage}</span>}</td>
                    <td style={{ padding:'9px 12px' }}>
                      <span style={{ background:`${bcolor[b.statut]}18`, color:bcolor[b.statut], padding:'3px 9px', borderRadius:20, fontSize:11, fontWeight:700 }}>{b.statut}</span>
                    </td>
                    <td style={{ padding:'9px 12px', color:b.occupant?'var(--rzc-text)':'var(--rzc-text-3)', fontSize:12 }}>
                      {b.personnel_detail?`${b.personnel_detail.nom} ${b.personnel_detail.prenom}`:(b.occupant||'—')}
                    </td>
                    <td style={{ padding:'9px 12px', fontSize:11, color:'var(--rzc-text-3)' }}>{b.personnel_detail?.societe||b.societe||'—'}</td>
                    <td style={{ padding:'9px 12px', fontFamily:'Icones, monospace', fontSize:11, color:'var(--rzc-text-3)' }}>{b.date_arrivee||'—'}</td>
                    <td style={{ padding:'9px 12px', fontFamily:'Icones, monospace', fontSize:11, color:b.date_depart?'var(--rzc-red)':'var(--rzc-text-3)' }}>{b.date_depart||'—'}</td>
                    <td style={{ padding:'9px 12px' }}>
                      <div style={{ display:'flex', gap:5 }}>
                        {isAdmin && <button onClick={()=>setRenameRoom({id:b.id,residence:b.residence,bloc:b.bloc,etage:b.etage||0,groupe_chambre:b.groupe_chambre||'',residents_principaux_max:b.residents_principaux_max||1})} style={{background:'#7c3aed',color:'#fff',border:'none',borderRadius:6,padding:'4px 8px',cursor:'pointer',fontSize:11}} title="Renommer la chambre / changer de bloc">🏷️</button>}
                        {isAdmin && <button onClick={()=>openEdit(b)} style={{ background:'var(--rzc-navy)', color:'#fff', border:'none', padding:'4px 10px', borderRadius:6, cursor:'pointer', fontSize:11, fontWeight:600 }}>Modifier</button>}
                        <button onClick={()=>openHistory(b)} style={{ background:'var(--rzc-charcoal-l2)', border:'1px solid var(--rzc-border-light)', color:'var(--rzc-text-3)', padding:'4px 8px', borderRadius:6, cursor:'pointer', fontSize:11 }} title="Historique">📋{!isAdmin && ' Historique'}</button>
                        {isSuperuser && <button onClick={()=>supprimerBatiment(b)} style={{ background:'var(--rzc-red)', color:'#fff', border:'none', padding:'4px 8px', borderRadius:6, cursor:'pointer', fontSize:11 }} title="Supprimer définitivement">🗑️</button>}
                      </div>
                    </td>
                  </tr>
                ))
              }
            </tbody>
          </table>
        </div>
      </div>
      )}

      {renameRoom && (
        <div style={{ position:'fixed', inset:0, background:'rgba(15,23,42,.6)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2100, padding:16 }}
          onClick={()=>setRenameRoom(null)}>
          <div onClick={e=>e.stopPropagation()} style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:400, padding:22, color:'#0f172a' }}>
            <h3 style={{ fontSize:16, fontWeight:800, marginBottom:12 }}>🏷️ Renommer la chambre</h3>
            <label style={{ fontSize:11, fontWeight:700, color:'#475569' }}>Nom de la chambre</label>
            <input value={renameRoom.residence} maxLength={20} autoFocus onChange={e=>setRenameRoom(r=>({...r,residence:e.target.value}))}
              style={{ width:'100%', padding:'9px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'4px 0 12px', background:'#fff', color:'#0f172a' }}/>
            <label style={{ fontSize:11, fontWeight:700, color:'#475569' }}>Bloc</label>
            <input list="rzc-blocs-list" value={renameRoom.bloc} maxLength={30} onChange={e=>setRenameRoom(r=>({...r,bloc:e.target.value}))}
              style={{ width:'100%', padding:'9px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'4px 0 12px', background:'#fff', color:'#0f172a' }}/>
            <datalist id="rzc-blocs-list">{blocsDispo.map(b=><option key={b} value={b}/>)}</datalist>
            <label style={{ fontSize:11, fontWeight:700, color:'#475569' }}>Étage (0 = rez-de-chaussée)</label>
            <input type="number" min="0" value={renameRoom.etage ?? 0} onChange={e=>setRenameRoom(r=>({...r,etage:e.target.value}))}
              style={{ width:'100%', padding:'9px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'4px 0 12px', background:'#fff', color:'#0f172a' }}/>
            <div style={{ background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:10, padding:'10px 12px', marginBottom:12 }}>
              <div style={{ fontSize:12, fontWeight:800, color:'#334155', marginBottom:6 }}>👥 Chambre double / partagée</div>
              <label style={{ fontSize:11, fontWeight:700, color:'#475569' }}>Groupe (ex. B104 pour les places B104-A et B104-B)</label>
              <input value={renameRoom.groupe_chambre ?? ''} maxLength={20} onChange={e=>setRenameRoom(r=>({...r,groupe_chambre:e.target.value}))} placeholder="vide = chambre ordinaire"
                style={{ width:'100%', padding:'8px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'4px 0 8px', background:'#fff', color:'#0f172a', boxSizing:'border-box' }}/>
              <label style={{ fontSize:11, fontWeight:700, color:'#475569' }}>Résidents principaux (au total)</label>
              <input type="number" min="1" max="6" value={renameRoom.residents_principaux_max ?? 1} onChange={e=>setRenameRoom(r=>({...r,residents_principaux_max:e.target.value}))}
                style={{ width:'100%', padding:'8px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'4px 0 6px', background:'#fff', color:'#0f172a', boxSizing:'border-box' }}/>
              <div style={{ fontSize:10.5, color:'#64748b', lineHeight:1.4 }}>
                • 2 résidents sur 1 lit : alternent (un sur le camp, l'autre en repos) → 1 chambre, total = 2.<br/>
                • 3 résidents pour 2 places : créer B104-A et B104-B avec le même groupe « B104 », total = 3 (2 sur le camp, 1 hors).
              </div>
            </div>
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button onClick={()=>setRenameRoom(null)} style={{ background:'#f1f5f9', color:'#334155', border:'none', padding:'8px 14px', borderRadius:8, cursor:'pointer', fontSize:12.5, fontWeight:600 }}>Annuler</button>
              <button onClick={validerRenommage} style={{ background:'#7c3aed', color:'#fff', border:'none', padding:'8px 16px', borderRadius:8, cursor:'pointer', fontSize:12.5, fontWeight:700 }}>Enregistrer</button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL BLOCS / ACTIONS EN MASSE ── */}
      {massModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(15,23,42,.6)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2100, padding:16 }}
          onClick={()=>!massBusy && setMassModal(null)}>
          <div onClick={e=>e.stopPropagation()} style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:420, padding:22, color:'#0f172a' }}>
            <h3 style={{ fontSize:16, fontWeight:800, marginBottom:6 }}>
              {massModal==='rename' ? '✏️ Renommer un bloc' : massModal==='deplacer' ? '📦 Déplacer vers un bloc' : '🏷️ Changer le statut'}
            </h3>
            <p style={{ fontSize:12, color:'#64748b', marginBottom:14 }}>
              {massModal==='rename' ? 'Toutes les chambres du bloc sont mises à jour et la carte SIG affiche le nouveau nom. Si le nom existe déjà, les deux blocs sont fusionnés.'
                : `${selection.size} chambre(s) sélectionnée(s)${massModal==='statut' ? (massForm.liberer ? ' — les occupants seront libérés.' : ' — les chambres occupées sont ignorées sauf si vous cochez la case ci-dessous.') : '.'}`}
            </p>
            {massModal==='rename' && (<>
              <label style={{ fontSize:11, fontWeight:700, color:'#475569' }}>Bloc actuel</label>
              <select value={massForm.ancien} onChange={e=>setMassForm(f=>({...f, ancien:e.target.value}))}
                style={{ width:'100%', padding:'9px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'4px 0 12px', background:'#fff', color:'#0f172a' }}>
                {blocsDispo.map(b=><option key={b} value={b}>{b}</option>)}
              </select>
            </>)}
            {(massModal==='rename' || massModal==='deplacer') && (<>
              <label style={{ fontSize:11, fontWeight:700, color:'#475569' }}>{massModal==='rename' ? 'Nouveau nom' : 'Bloc de destination (existant ou nouveau)'}</label>
              <input list="rzc-blocs-list" value={massForm.nouveau} maxLength={30} autoFocus
                onChange={e=>setMassForm(f=>({...f, nouveau:e.target.value}))}
                style={{ width:'100%', padding:'9px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'4px 0 12px', background:'#fff', color:'#0f172a' }}/>
              <datalist id="rzc-blocs-list">{blocsDispo.map(b=><option key={b} value={b}/>)}</datalist>
            </>)}
            {massModal==='statut' && (
              <select value={massForm.statut} onChange={e=>setMassForm(f=>({...f, statut:e.target.value}))}
                style={{ width:'100%', padding:'9px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13, margin:'0 0 12px', background:'#fff', color:'#0f172a' }}>
                <option value="Libre">🟢 Libre</option><option value="Réservé">🔵 Réservé</option><option value="Maintenance">🟠 Maintenance</option>
              </select>
            )}
            {massModal==='statut' && (
              <label style={{ display:'flex', alignItems:'center', gap:8, fontSize:12, color:'#475569', margin:'0 0 12px' }}>
                <input type="checkbox" checked={!!massForm.liberer} onChange={e=>setMassForm(f=>({...f, liberer:e.target.checked}))}/>
                Inclure aussi les chambres occupées (libère leurs occupants, historique clôturé)
              </label>
            )}
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button onClick={()=>setMassModal(null)} disabled={massBusy} style={{ background:'#f1f5f9', color:'#334155', border:'none', padding:'8px 14px', borderRadius:8, cursor:'pointer', fontSize:12.5, fontWeight:600 }}>Annuler</button>
              <button onClick={validerMasse} disabled={massBusy} style={{ background:'#2563eb', color:'#fff', border:'none', padding:'8px 16px', borderRadius:8, cursor:'pointer', fontSize:12.5, fontWeight:700 }}>{massBusy ? '…' : 'Valider'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── EDIT MODAL ── */}
      {editModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2000, padding:16 }}>
          <div style={{ background:'var(--rzc-charcoal-l1)', borderRadius:14, width:'100%', maxWidth:480, maxHeight:'90vh', overflowY:'auto', boxShadow:'var(--rzc-shadow-lg)' }}>
            <div style={{ padding:'16px 20px', background:'var(--rzc-navy)', borderRadius:'14px 14px 0 0', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <h3 style={{ color:'#fff', fontSize:15 }}>🏠 {editModal.residence} — {editModal.bloc}</h3>
              <button onClick={()=>setEditModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:'18px 20px' }}>
              {/* Statut */}
              <div style={{ marginBottom:14 }}>
                <label style={{ display:'block', fontSize:11, color:'var(--rzc-text-3)', marginBottom:6, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>Statut</label>
                <div style={{ display:'flex', gap:6 }}>
                  {['Libre','Occupé','Réservé','Maintenance'].map(s=>(
                    <button key={s} onClick={()=>setForm({...form,statut:s})}
                      style={{ flex:1, padding:'7px 4px', borderRadius:8, border:`2px solid ${form.statut===s?bcolor[s]:'var(--rzc-border-light)'}`,
                        background:form.statut===s?`${bcolor[s]}18`:'var(--rzc-charcoal-l2)',
                        color:form.statut===s?bcolor[s]:'var(--rzc-text-3)', cursor:'pointer', fontSize:11, fontWeight:700 }}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              {/* Personnel */}
              <div style={{ marginBottom:14 }}>
                <label style={{ display:'block', fontSize:11, color:'var(--rzc-text-3)', marginBottom:5, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>Personnel déclaré</label>
                <SelectRecherche value={form.personnel} onChange={e=>setForm({...form,personnel:e.target.value})} style={inp}>
                  <option value="">— Saisie manuelle —</option>
                  {personnelList.map(p=><option key={p.id} value={p.id}>{p.nom} {p.prenom} · {p.societe} ({p.type_label})</option>)}
                </SelectRecherche>
              </div>

              {!form.personnel && (
                <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:10, marginBottom:14 }}>
                  <div>
                    <label style={{ display:'block', fontSize:11, color:'var(--rzc-text-3)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>Occupant</label>
                    <input value={form.occupant} onChange={e=>setForm({...form,occupant:e.target.value})} style={inp} placeholder="Nom occupant"/>
                  </div>
                  <div>
                    <label style={{ display:'block', fontSize:11, color:'var(--rzc-text-3)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>Société</label>
                    <input value={form.societe} onChange={e=>setForm({...form,societe:e.target.value})} style={inp} placeholder="Société"/>
                  </div>
                </div>
              )}

              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:10 }}>
                {[["Date d'arrivée",'date_arrivee'],["Date de départ",'date_depart']].map(([l,k])=>(
                  <div key={k}>
                    <label style={{ display:'block', fontSize:11, color:'var(--rzc-text-3)', marginBottom:4, fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1 }}>{l}</label>
                    <input type="date" value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})} style={inp}/>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ padding:'14px 20px', borderTop:'1px solid var(--rzc-border-light)', display:'flex', justifyContent:'flex-end', gap:8 }}>
              <button onClick={()=>setEditModal(null)} style={{ background:'var(--rzc-charcoal-l2)', border:'1px solid var(--rzc-border-light)', color:'var(--rzc-text)', padding:'8px 16px', borderRadius:8, cursor:'pointer', fontSize:13 }}>Annuler</button>
              <button onClick={preview} style={{ background:'var(--rzc-navy)', color:'#fff', border:'none', padding:'8px 18px', borderRadius:8, cursor:'pointer', fontSize:13, fontWeight:700 }}>
                Aperçu avant confirmation →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CONFIRMATION MODAL ── */}
      {confirmModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.55)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2100, padding:16 }}>
          <div style={{ background:'var(--rzc-charcoal-l1)', borderRadius:14, width:'100%', maxWidth:460, boxShadow:'var(--rzc-shadow-lg)' }}>
            <div style={{ padding:'16px 20px', background:'var(--rzc-ore-gold)', borderRadius:'14px 14px 0 0', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <h3 style={{ color:'#000', fontSize:15 }}>⚠️ Confirmer l'affectation</h3>
              <button onClick={()=>{ setConfirmModal(null); setEditModal(confirmModal.batiment) }} style={{ background:'rgba(0,0,0,.1)', border:'none', color:'#000', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:'20px' }}>
              {/* Résumé */}
              <div style={{ background:'var(--rzc-charcoal-l2)', borderRadius:10, padding:'14px 16px', marginBottom:16 }}>
                <div style={{ fontSize:12, color:'var(--rzc-text-3)', fontFamily:'Icones, monospace', textTransform:'uppercase', letterSpacing:1, marginBottom:10 }}>Récapitulatif</div>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:10, fontSize:13 }}>
                  {[
                    ['Résidence', confirmModal.batiment.residence],
                    ['Nouveau statut', confirmModal.resume.statut],
                    ['Occupant', confirmModal.resume.nom],
                    ['Société', confirmModal.resume.societe],
                    ["Date d'arrivée", confirmModal.resume.date_arrivee],
                    ['Date de départ', confirmModal.resume.date_depart],
                  ].map(([l,v])=>(
                    <div key={l}>
                      <div style={{ fontSize:10, color:'var(--rzc-text-3)', marginBottom:2 }}>{l}</div>
                      <div style={{ fontWeight:700, color:'var(--rzc-navy)' }}>{v}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Historique warning */}
              {confirmModal.resume.creerHistorique ? (
                <div style={{ background:'rgba(22,163,74,.08)', border:'1px solid rgba(22,163,74,.25)', borderRadius:10, padding:'12px 16px', marginBottom:14 }}>
                  <div style={{ fontSize:13, fontWeight:700, color:'var(--rzc-green)', marginBottom:4 }}>📋 Historique occupation</div>
                  <div style={{ fontSize:12, color:'var(--rzc-text-3)' }}>
                    Une entrée sera créée dans l'historique d'occupation.
                    <br/><b>Si c'est une erreur</b>, cliquer sur "Sauvegarder sans historique".
                  </div>
                </div>
              ) : (
                <div style={{ background:'rgba(100,116,139,.08)', border:'1px solid rgba(100,116,139,.2)', borderRadius:10, padding:'12px 16px', marginBottom:14 }}>
                  <div style={{ fontSize:12, color:'var(--rzc-text-3)' }}>ℹ️ Aucune entrée d'historique ne sera créée pour cette modification.</div>
                </div>
              )}
            </div>
            <div style={{ padding:'14px 20px', borderTop:'1px solid var(--rzc-border-light)', display:'flex', flexDirection:'column', gap:8 }}>
              {confirmModal.resume.creerHistorique && (
                <button onClick={()=>confirmSave(true)} style={{ background:'var(--rzc-green)', color:'#fff', border:'none', padding:'11px', borderRadius:8, cursor:'pointer', fontSize:13, fontWeight:700, width:'100%' }}>
                  ✅ Confirmer + Enregistrer dans l'historique
                </button>
              )}
              <button onClick={()=>confirmSave(false)} style={{ background:'var(--rzc-navy)', color:'#fff', border:'none', padding:'11px', borderRadius:8, cursor:'pointer', fontSize:13, fontWeight:600, width:'100%' }}>
                💾 Sauvegarder sans créer d'historique
              </button>
              <button onClick={()=>{ setConfirmModal(null); setEditModal(confirmModal.batiment) }}
                style={{ background:'var(--rzc-charcoal-l2)', border:'1px solid var(--rzc-border-light)', color:'var(--rzc-text)', padding:'10px', borderRadius:8, cursor:'pointer', fontSize:13, width:'100%' }}>
                ← Retour — Modifier
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CONFLIT RESIDENCE PRINCIPALE (sections 9-12) ── */}
      {conflitResidence && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2500, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setConflitResidence(null)}>
          <div style={{ background:'#fff', borderRadius:14, maxWidth:480, width:'100%', overflow:'hidden' }}>
            <div style={{ padding:'14px 18px', background:'#dc2626', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>⚠ Conflit d'hébergement</div>
              <button onClick={()=>setConflitResidence(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:20 }}>
              <div style={{ fontSize:13, color:'#334155', marginBottom:16, lineHeight:1.5 }}>{conflitResidence.error}</div>

              {conflitResidence.alternatives.length > 0 ? (
                <>
                  <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:8, textTransform:'uppercase' }}>
                    Chambres compatibles pour toute la période
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom:16, maxHeight:200, overflowY:'auto' }}>
                    {conflitResidence.alternatives.map(b=>(
                      <button key={b.id} onClick={()=>choisirAlternative(b)}
                        style={{ display:'flex', justifyContent:'space-between', alignItems:'center', background:'#f0fdf4', border:'1px solid #bbf7d0',
                          borderRadius:8, padding:'8px 12px', cursor:'pointer', textAlign:'left' }}>
                        <span style={{ fontWeight:700, fontSize:13, color:'#15803d' }}>{b.residence}</span>
                        <span style={{ fontSize:11, color:'#16a34a' }}>✓ Disponible toute la période</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div style={{ fontSize:12, color:'#94a3b8', marginBottom:16 }}>Aucune autre chambre compatible avec toute la période trouvée.</div>
              )}

              <button onClick={confirmerMalgreConflit}
                style={{ width:'100%', background:'#fef2f2', color:'#dc2626', border:'1px solid #fecaca', padding:9, borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>
                Confirmer quand même sur {conflitResidence.resident_principal ? confirmModal?.batiment?.residence : ''} (déconseillé)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── HISTORY MODAL ── */}
      {histModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2000, padding:16 }}>
          <div style={{ background:'var(--rzc-charcoal-l1)', borderRadius:14, width:'100%', maxWidth:640, maxHeight:'85vh', display:'flex', flexDirection:'column', boxShadow:'var(--rzc-shadow-lg)' }}>
            <div style={{ padding:'16px 20px', background:'var(--rzc-navy)', borderRadius:'14px 14px 0 0', display:'flex', justifyContent:'space-between', alignItems:'center', flexShrink:0 }}>
              <h3 style={{ color:'#fff', fontSize:15 }}>📋 Historique — {histModal.residence}</h3>
              <button onClick={()=>setHistModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>

            {isAdmin && (
              <div style={{ padding:'10px 16px', background:'rgba(240,165,0,.08)', borderBottom:'1px solid rgba(240,165,0,.2)', fontSize:12, color:'#d08800' }}>
                ⚙️ <b>Admin</b> — Vous pouvez supprimer une entrée erronée. Si c'est l'occupation en cours, la chambre est libérée.
              </div>
            )}

            <div style={{ overflowY:'auto', flex:1 }}>
              {histLoading ? (
                <div style={{ padding:32, textAlign:'center', color:'var(--rzc-text-3)' }}>Chargement...</div>
              ) : history.length === 0 ? (
                <div style={{ padding:32, textAlign:'center', color:'var(--rzc-text-3)' }}>
                  <div style={{ fontSize:32, marginBottom:10 }}>📋</div>
                  <div>Aucun historique pour cette résidence</div>
                  <div style={{ fontSize:12, marginTop:4 }}>L'historique est créé lors des affectations confirmées</div>
                </div>
              ) : (
                <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12.5 }}>
                  <thead>
                    <tr style={{ background:'var(--rzc-charcoal-l2)', position:'sticky', top:0 }}>
                      {['Occupant','Société','Arrivée','Départ','Durée','Motif',isAdmin?'Action':''].filter(Boolean).map(h=>(
                        <th key={h} style={{ padding:'9px 14px', textAlign:'left', fontSize:10, fontFamily:'Icones, monospace', color:'var(--rzc-text-3)', letterSpacing:1, textTransform:'uppercase', fontWeight:500 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h,i) => {
                      const d1 = new Date(h.date_arrivee), d2 = h.date_depart?new Date(h.date_depart):new Date()
                      const days = Math.round((d2-d1)/(1000*60*60*24))
                      return (
                        <tr key={h.id} style={{ borderTop:'1px solid var(--rzc-border-light)', background:i%2?'var(--rzc-charcoal-l2)':'transparent' }}>
                          <td style={{ padding:'9px 14px', fontWeight:600 }}>{h.occupant}</td>
                          <td style={{ padding:'9px 14px', fontSize:11, color:'var(--rzc-text-3)' }}>{h.societe||'—'}</td>
                          <td style={{ padding:'9px 14px', fontFamily:'Icones, monospace', fontSize:11 }}>{h.date_arrivee}</td>
                          <td style={{ padding:'9px 14px', fontFamily:'Icones, monospace', fontSize:11 }}>
                            {h.date_depart || <span style={{ color:'var(--rzc-green)', fontWeight:700 }}>En cours</span>}
                          </td>
                          <td style={{ padding:'9px 14px', fontFamily:'Icones, monospace', fontSize:11, fontWeight:700, color:'var(--rzc-navy)' }}>{days}j</td>
                          <td style={{ padding:'9px 14px', fontSize:11, color:'var(--rzc-text-3)' }}>{h.motif_depart||'—'}</td>
                          {isAdmin && (
                            <td style={{ padding:'9px 14px' }}>
                              <button onClick={()=>deleteHistoryEntry(h.id)}
                                style={{ background:'rgba(220,38,38,.1)', color:'var(--rzc-red)', border:'1px solid rgba(220,38,38,.2)', padding:'4px 8px', borderRadius:6, cursor:'pointer', fontSize:11, fontWeight:600 }}
                                title="Supprimer cette entrée erronée">
                                🗑 Corriger
                              </button>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <div style={{ padding:'12px 16px', borderTop:'1px solid var(--rzc-border-light)', display:'flex', justifyContent:'flex-end', flexShrink:0 }}>
              <button onClick={()=>setHistModal(null)} style={{ background:'var(--rzc-navy)', color:'#fff', border:'none', padding:'8px 18px', borderRadius:8, cursor:'pointer', fontSize:13 }}>Fermer</button>
            </div>
          </div>
        </div>
      )}
      </>}
    </div>
  )
}

function ResidentsPrincipauxTab({ isAdmin, personnelList, batimentsList, isMobile }) {
  const [liste, setListe] = useState([])
  const [loading, setLoading] = useState(true)
  const [voirHistorique, setVoirHistorique] = useState(false)
  const [rechercheRp, setRechercheRp] = useState('')
  const [rpModal, setRpModal] = useState(null)
  const [personnelChoisi, setPersonnelChoisi] = useState('')
  const [batimentChoisi, setBatimentChoisi] = useState('')
  const PLAINTE_CATEGORIES = usePlainteCategories()
  const [plainteModal, setPlainteModal] = useState(null) // { rp } - anomalie sur cette residence
  const [plainteForm, setPlainteForm] = useState({ description:'', categorie:'Proprete', sous_categorie:'poubelle', photo_base64:'' })
  const [selectionnes, setSelectionnes] = useState(new Set())
  const [modifierModal, setModifierModal] = useState(null) // { rp } - changement de chambre
  const [nouvelleBatimentChoisi, setNouvelleBatimentChoisi] = useState('')
  const [importModal, setImportModal] = useState(false)
  const [importResult, setImportResult] = useState(null)
  const [importLoading, setImportLoading] = useState(false)

  const charger = () => {
    setLoading(true)
    residentsPrincipaux.list({ actif: voirHistorique ? undefined : '1' })
      .then(r => setListe(r.data.results || r.data || []))
      .finally(() => setLoading(false))
  }
  useEffect(charger, [voirHistorique])

  const listeFiltree = liste.filter(rp => {
    if (!rechercheRp.trim()) return true
    const q = rechercheRp.toLowerCase()
    return (rp.personnel_nom||'').toLowerCase().includes(q) ||
           (rp.personnel_matricule||'').toLowerCase().includes(q) ||
           (rp.batiment_residence||'').toLowerCase().includes(q)
  })

  const ouvrirDeclaration = () => {
    setPersonnelChoisi(''); setBatimentChoisi(''); setRpModal('nouveau')
  }

  const declarer = async () => {
    if (!personnelChoisi || !batimentChoisi) return toast.error('Personnel et chambre requis.')
    try {
      await residentsPrincipaux.declarer(personnelChoisi, batimentChoisi)
      toast.success('Résident principal déclaré.')
      setRpModal(null); charger()
    } catch(e) { toast.error(e.response?.data?.error || 'Erreur') }
  }

  const mettreFin = async (rp) => {
    if (!await confirmDialog(`Mettre fin à la résidence principale de ${rp.personnel_nom} (${rp.batiment_residence}) ?`)) return
    try {
      await residentsPrincipaux.mettreFin(rp.id)
      toast.success('Résidence principale terminée.')
      charger()
    } catch(e) { toast.error('Erreur') }
  }

  const supprimer = async (rp) => {
    if (!await confirmDialog(`Supprimer définitivement cette ligne (${rp.personnel_nom} — ${rp.batiment_residence}) ? Contrairement à « Fin », ceci efface l'historique — à réserver à la correction d'une erreur de saisie.`)) return
    try {
      await residentsPrincipaux.supprimer(rp.id)
      toast.success('Supprimé.')
      charger()
    } catch(e) { toast.error(e.response?.data?.detail || 'Erreur') }
  }

  const confirmerModifier = async () => {
    if (!nouvelleBatimentChoisi) return toast.error('Choisissez une chambre.')
    try {
      await residentsPrincipaux.changerChambre(modifierModal.rp.id, nouvelleBatimentChoisi)
      toast.success('Chambre modifiée.')
      setModifierModal(null); charger()
    } catch(e) { toast.error(e.response?.data?.error || 'Erreur') }
  }

  const toggleSelection = (id) => {
    setSelectionnes(s => {
      const copie = new Set(s)
      copie.has(id) ? copie.delete(id) : copie.add(id)
      return copie
    })
  }

  const finEnMasse = async () => {
    if (!await confirmDialog(`Mettre fin à la résidence principale de ${selectionnes.size} personne(s) sélectionnée(s) ?`)) return
    for (const id of selectionnes) {
      try { await residentsPrincipaux.mettreFin(id) } catch {}
    }
    toast.success(`${selectionnes.size} résidence(s) terminée(s).`)
    setSelectionnes(new Set()); charger()
  }

  const telechargerTemplate = () => {
    const csv = 'matricule,residence\nMAT001,A12\nMAT002,B04\n'
    const a = document.createElement('a')
    a.href = 'data:text/csv;charset=utf-8,\uFEFF' + encodeURIComponent(csv)
    a.download = 'template_residents_principaux.csv'
    a.click()
  }

  const importerFichier = async (file) => {
    setImportLoading(true); setImportResult(null)
    try {
      const texte = await file.text()
      const lignes = texte.split('\n').map(l=>l.trim()).filter(Boolean)
      const [entete, ...reste] = lignes
      const cols = entete.split(',').map(c=>c.trim().toLowerCase())
      const iMat = cols.indexOf('matricule'), iRes = cols.indexOf('residence')
      if (iMat===-1 || iRes===-1) { toast.error('Colonnes attendues : matricule, residence'); setImportLoading(false); return }
      const donnees = reste.map(l=>{
        const cellules = l.split(',').map(c=>c.trim())
        return { matricule: cellules[iMat], residence: cellules[iRes] }
      })
      const r = await residentsPrincipaux.importerMasse(donnees)
      setImportResult(r.data)
      if (r.data.reussis.length) charger()
    } catch(e) { toast.error('Erreur de lecture du fichier') }
    setImportLoading(false)
  }

  const [plainteEnvoi, setPlainteEnvoi] = useState(false)   // anti double-clic : une validation = une plainte
  const soumettrePlainte = async () => {
    if (plainteEnvoi) return
    if (!plainteForm.description.trim()) return toast.error('Description requise.')
    if (!plainteForm.photo_base64) return toast.error('Une photo du problème est obligatoire.')
    setPlainteEnvoi(true)
    try {
      await plaintesAPI.creerPourOccupant({
        personnel: plainteModal.rp.personnel, categorie: plainteForm.categorie,
        sous_categorie: plainteForm.sous_categorie, description: plainteForm.description,
        photo_base64: plainteForm.photo_base64,
      })
      toast.success('Plainte créée — suivie dans Gestion des Plaintes (Qualification → Résolution → Confirmation → Clôture).')
      setPlainteModal(null); setPlainteForm({description:'',categorie:'Proprete',sous_categorie:'poubelle',photo_base64:''})
    } catch(e) { toast.error(e.response?.data?.error || 'Erreur') }
    setPlainteEnvoi(false)
  }

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:isMobile?'stretch':'center', marginBottom:14, flexWrap:'wrap', gap:10, flexDirection:isMobile?'column':'row' }}>
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
          <button onClick={()=>setVoirHistorique(false)}
            style={{ background: !voirHistorique ? 'var(--rzc-navy)' : '#f1f5f9', color: !voirHistorique ? '#fff' : '#475569',
              border:'none', padding:'7px 14px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>
            Actifs
          </button>
          <button onClick={()=>setVoirHistorique(true)}
            style={{ background: voirHistorique ? 'var(--rzc-navy)' : '#f1f5f9', color: voirHistorique ? '#fff' : '#475569',
              border:'none', padding:'7px 14px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>
            📜 Historique complet
          </button>
          <input value={rechercheRp} onChange={e=>setRechercheRp(e.target.value)} placeholder="🔍 Rechercher un personnel..."
            style={{ border:'1px solid #e2e8f0', borderRadius:8, padding:'7px 12px', fontSize:12.5, width:isMobile?'100%':200, boxSizing:'border-box' }}/>
          {!isMobile && <button onClick={()=>{
              const rows = [['Nom','Matricule','Resident principal','Chambre','Date affectation','Date fin','Statut','Occupant actuel'],
                ...listeFiltree.map(rp=>[rp.personnel_nom, rp.personnel_matricule||'', rp.actif?'Oui':'Non', rp.batiment_residence,
                  rp.date_debut, rp.date_fin||'', rp.actif?'Active':'Terminee', rp.occupant_actuel_nom||''])]
              const csv = rows.map(r=>r.map(v=>`"${String(v||'').replace(/"/g,'""')}"`).join(',')).join('\n')
              const a = document.createElement('a')
              a.href = 'data:text/csv;charset=utf-8,\uFEFF' + encodeURIComponent(csv)
              a.download = 'residents_principaux.csv'
              a.click()
            }}
            style={{ background:'#f1f5f9', color:'#475569', border:'1px solid #e2e8f0', padding:'7px 14px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700 }}>
            ⬇ Export CSV
          </button>}
        </div>
        {isAdmin && (
          <div style={{ display:'flex', gap:8 }}>
            <button onClick={()=>{setImportModal(true); setImportResult(null)}}
              style={{ flex:isMobile?1:'none', background:'#f1f5f9', color:'#475569', border:'1px solid #e2e8f0', padding:'8px 16px', borderRadius:9, cursor:'pointer', fontSize:12.5, fontWeight:700 }}>
              📤 Importer
            </button>
            <button onClick={ouvrirDeclaration}
              style={{ flex:isMobile?1:'none', background:'#16a34a', color:'#fff', border:'none', padding:'8px 16px', borderRadius:9, cursor:'pointer', fontSize:12.5, fontWeight:700 }}>
              {isMobile?'➕ Déclarer':'➕ Déclarer un résident principal'}
            </button>
          </div>
        )}
      </div>

      {selectionnes.size > 0 && isAdmin && (
        <div style={{ background:'#fef3c7', border:'1px solid #fde68a', borderRadius:10, padding:'8px 14px', marginBottom:12, display:'flex', alignItems:'center', gap:10 }}>
          <span style={{ fontSize:12.5, fontWeight:700, color:'#92400e' }}>{selectionnes.size} sélectionné(s)</span>
          <button onClick={finEnMasse} style={{ background:'#dc2626', color:'#fff', border:'none', padding:'6px 12px', borderRadius:7, cursor:'pointer', fontSize:11.5, fontWeight:700 }}>
            Mettre fin (masse)
          </button>
          <button onClick={()=>setSelectionnes(new Set())} style={{ background:'rgba(0,0,0,.08)', border:'none', padding:'6px 10px', borderRadius:7, cursor:'pointer', fontSize:11.5 }}>
            ✕ Désélectionner
          </button>
        </div>
      )}

      {loading ? (
        <div style={{ padding:40, textAlign:'center', color:'#94a3b8' }}>⏳ Chargement...</div>
      ) : isMobile ? (
        <div style={{display:'flex',flexDirection:'column',gap:10}}>
          {listeFiltree.length===0 && (
            <div style={{padding:30,textAlign:'center',color:'#94a3b8',background:'#fff',borderRadius:12,border:'1px solid #e2e8f0'}}>
              Aucun résident principal {voirHistorique?'':'actif'}.
            </div>
          )}
          {listeFiltree.map(rp => (
            <div key={rp.id} style={{background:'#fff',border:'1px solid #e2e8f0',borderRadius:14,padding:'12px 13px',display:'flex',flexDirection:'column',gap:5}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                <span style={{fontSize:13.5,fontWeight:700,color:'#0f172a'}}>{rp.personnel_nom}</span>
                <span style={{background: rp.actif ? '#dcfce7' : '#f1f5f9', color: rp.actif ? '#15803d' : '#94a3b8',
                  padding:'2px 9px', borderRadius:20, fontSize:10.5, fontWeight:700}}>
                  {rp.actif ? 'Active' : 'Terminée'}
                </span>
              </div>
              <p style={{margin:0,fontSize:12,color:'#64748b'}}>{rp.personnel_matricule||'—'} · 🏠 {rp.batiment_residence}</p>
              <p style={{margin:0,fontSize:11,color:'#94a3b8'}}>
                {new Date(rp.date_debut).toLocaleDateString('fr-FR')}{rp.date_fin ? ` → ${new Date(rp.date_fin).toLocaleDateString('fr-FR')}` : ''}
                {rp.occupant_actuel_nom ? ` · Occupant actuel : ${rp.occupant_actuel_nom}` : ''}
              </p>
              <div style={{display:'flex',gap:6,flexWrap:'wrap',marginTop:4}}>
                {isAdmin && rp.actif && (
                  <button onClick={()=>{setModifierModal({rp}); setNouvelleBatimentChoisi('')}}
                    style={{ flex:1,background:'#eff6ff', color:'#2563eb', border:'1px solid #bfdbfe', padding:'7px 10px', borderRadius:7, cursor:'pointer', fontSize:11.5, fontWeight:700 }}>
                    ✏️ Modifier
                  </button>
                )}
                <button onClick={()=>{setPlainteModal({rp}); setPlainteForm({description:'',categorie:'Proprete',sous_categorie:'poubelle'})}}
                  style={{ flex:1,background:'#fff7ed', color:'#c2410c', border:'1px solid #fed7aa', padding:'7px 10px', borderRadius:7, cursor:'pointer', fontSize:11.5, fontWeight:700 }}>
                  🚨 Signaler
                </button>
                {isAdmin && rp.actif && (
                  <button onClick={()=>mettreFin(rp)} style={{ flex:1,background:'#fef2f2', color:'#dc2626', border:'1px solid #fecaca', padding:'7px 10px', borderRadius:7, cursor:'pointer', fontSize:11.5, fontWeight:700 }}>
                    Fin
                  </button>
                )}
                {isAdmin && (
                  <button onClick={()=>supprimer(rp)}
                    style={{ background:'#fef2f2', color:'#991b1b', border:'1px solid #fecaca', padding:'7px 10px', borderRadius:7, cursor:'pointer', fontSize:13 }}>
                    🗑️
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ background:'#fff', borderRadius:12, overflow:'hidden', border:'1px solid #e2e8f0' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:13 }}>
            <thead>
              <tr style={{ background:'#f8fafc', textAlign:'left' }}>
                {isAdmin && <th style={{ padding:'10px 14px', width:30 }}></th>}
                {['Personnel','Nom / Matricule','Statut résident principal','Chambre principale','Date d\'affectation','Statut de la résidence','Occupant actuel',''].map(h=>(
                  <th key={h} style={{ padding:'10px 14px', fontSize:11, fontWeight:700, color:'#64748b', textTransform:'uppercase' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {listeFiltree.length===0 && (
                <tr><td colSpan={9} style={{ padding:30, textAlign:'center', color:'#94a3b8' }}>Aucun résident principal {voirHistorique?'':'actif'}.</td></tr>
              )}
              {listeFiltree.map(rp => (
                <tr key={rp.id} style={{ borderTop:'1px solid #f1f5f9' }}>
                  {isAdmin && (
                    <td style={{ padding:'10px 14px' }}>
                      <input type="checkbox" checked={selectionnes.has(rp.id)} onChange={()=>toggleSelection(rp.id)}/>
                    </td>
                  )}
                  <td style={{ padding:'10px 14px', fontWeight:700 }}>{rp.personnel_nom}</td>
                  <td style={{ padding:'10px 14px', color:'#64748b' }}>{rp.personnel_matricule || '—'}</td>
                  <td style={{ padding:'10px 14px' }}>
                    <span style={{ background: rp.actif ? '#dcfce7' : '#f1f5f9', color: rp.actif ? '#15803d' : '#94a3b8',
                      padding:'2px 10px', borderRadius:20, fontSize:11, fontWeight:700 }}>
                      {rp.actif ? 'Oui' : 'Non (terminée)'}
                    </span>
                  </td>
                  <td style={{ padding:'10px 14px', fontWeight:700 }}>{rp.batiment_residence}</td>
                  <td style={{ padding:'10px 14px', color:'#64748b' }}>{new Date(rp.date_debut).toLocaleDateString('fr-FR')}{rp.date_fin ? ` → ${new Date(rp.date_fin).toLocaleDateString('fr-FR')}` : ''}</td>
                  <td style={{ padding:'10px 14px' }}>{rp.actif ? '🟢 Active' : `⚪ Terminée${rp.motif_fin ? ' — '+rp.motif_fin : ''}`}</td>
                  <td style={{ padding:'10px 14px', color:'#64748b' }}>{rp.occupant_actuel_nom || (rp.actif ? '(lui-même)' : '—')}</td>
                  <td style={{ padding:'10px 14px' }}>
                    <div style={{display:'flex',gap:6}}>
                      {isAdmin && rp.actif && (
                        <button onClick={()=>{setModifierModal({rp}); setNouvelleBatimentChoisi('')}}
                          style={{ background:'#eff6ff', color:'#2563eb', border:'1px solid #bfdbfe', padding:'4px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}
                          title="Modifier la chambre">
                          ✏️ Modifier
                        </button>
                      )}
                      {isAdmin && (
                        <button onClick={()=>supprimer(rp)}
                          style={{ background:'#fef2f2', color:'#991b1b', border:'1px solid #fecaca', padding:'4px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}
                          title="Supprimer définitivement cette ligne">
                          🗑️
                        </button>
                      )}
                      <button onClick={()=>{setPlainteModal({rp}); setPlainteForm({description:'',categorie:'Proprete',sous_categorie:'poubelle'})}}
                        style={{ background:'#fff7ed', color:'#c2410c', border:'1px solid #fed7aa', padding:'4px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}
                        title="Signaler une anomalie sur cette résidence">
                        🚨 Signaler
                      </button>
                      {isAdmin && rp.actif && (
                        <button onClick={()=>mettreFin(rp)} style={{ background:'#fef2f2', color:'#dc2626', border:'1px solid #fecaca', padding:'4px 10px', borderRadius:7, cursor:'pointer', fontSize:11, fontWeight:700 }}>
                          Fin
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rpModal==='nouveau' && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setRpModal(null)}>
          <div style={{ background:'#fff', borderRadius:14, maxWidth:420, width:'100%', overflow:'hidden' }}>
            <div style={{ padding:'14px 18px', background:'#16a34a', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>➕ Déclarer un résident principal</div>
              <button onClick={()=>setRpModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:20 }}>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6, textTransform:'uppercase' }}>Personnel</label>
              <SelectRecherche value={personnelChoisi} onChange={e=>setPersonnelChoisi(e.target.value)} style={{ width:'100%', border:'1px solid #e2e8f0', borderRadius:8, padding:'9px 12px', fontSize:13, marginBottom:14 }}>
                <option value="">— Choisir —</option>
                {personnelList.map(p=><option key={p.id} value={p.id}>{p.nom} {p.prenom} — {p.societe||'—'}</option>)}
              </SelectRecherche>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6, textTransform:'uppercase' }}>Chambre principale</label>
              <SelectRecherche value={batimentChoisi} onChange={e=>setBatimentChoisi(e.target.value)} style={{ width:'100%', border:'1px solid #e2e8f0', borderRadius:8, padding:'9px 12px', fontSize:13, marginBottom:16 }}>
                <option value="">— Choisir —</option>
                {batimentsList.filter(b=>b.statut!=='Maintenance').map(b=>(
                  <option key={b.id} value={b.id}>{b.residence} {libelleResidentsPrincipaux(b)}</option>
                ))}
              </SelectRecherche>
              <button onClick={declarer} style={{ width:'100%', background:'#16a34a', color:'#fff', border:'none', padding:11, borderRadius:9, cursor:'pointer', fontSize:13, fontWeight:700 }}>
                Déclarer résident principal
              </button>
            </div>
          </div>
        </div>
      )}

      {modifierModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setModifierModal(null)}>
          <div style={{ background:'#fff', borderRadius:14, maxWidth:420, width:'100%', overflow:'hidden' }}>
            <div style={{ padding:'14px 18px', background:'#2563eb', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>✏️ Modifier — {modifierModal.rp.personnel_nom}</div>
              <button onClick={()=>setModifierModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:20 }}>
              <div style={{ fontSize:12, color:'#64748b', marginBottom:14 }}>Résidence actuelle : <b>{modifierModal.rp.batiment_residence}</b></div>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6, textTransform:'uppercase' }}>Nouvelle chambre</label>
              <SelectRecherche value={nouvelleBatimentChoisi} onChange={e=>setNouvelleBatimentChoisi(e.target.value)}
                style={{ width:'100%', border:'1px solid #e2e8f0', borderRadius:8, padding:'9px 12px', fontSize:13, marginBottom:16 }}>
                <option value="">— Choisir —</option>
                {batimentsList.filter(b=>b.statut!=='Maintenance').map(b=>(
                  <option key={b.id} value={b.id}>{b.residence} {libelleResidentsPrincipaux(b, modifierModal.rp.personnel_id)}</option>
                ))}
              </SelectRecherche>
              <button onClick={confirmerModifier} style={{ width:'100%', background:'#2563eb', color:'#fff', border:'none', padding:11, borderRadius:9, cursor:'pointer', fontSize:13, fontWeight:700 }}>
                Enregistrer
              </button>
            </div>
          </div>
        </div>
      )}

      {importModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setImportModal(false)}>
          <div style={{ background:'#fff', borderRadius:14, maxWidth:480, width:'100%', overflow:'hidden' }}>
            <div style={{ padding:'14px 18px', background:'#0f172a', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>📤 Importer des résidents principaux</div>
              <button onClick={()=>setImportModal(false)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:20 }}>
              <div style={{ fontSize:12, color:'#64748b', marginBottom:14, background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:8, padding:'10px 12px' }}>
                Chaque ligne doit correspondre à une personne <b>déjà présente dans la liste du personnel</b> (par matricule) — aucune fiche n'est créée par cet import, seule la résidence principale est rattachée.
              </div>
              <button onClick={telechargerTemplate} style={{ background:'#f1f5f9', color:'#475569', border:'1px solid #e2e8f0', padding:'8px 14px', borderRadius:8, cursor:'pointer', fontSize:12, fontWeight:700, marginBottom:14 }}>
                ⬇ Télécharger le modèle (.csv)
              </button>
              <input type="file" accept=".csv" onChange={e=>e.target.files[0] && importerFichier(e.target.files[0])}
                style={{ display:'block', width:'100%', marginBottom:14, fontSize:12.5 }}/>
              {importLoading && <div style={{ textAlign:'center', color:'#64748b', fontSize:12 }}>⏳ Import en cours...</div>}
              {importResult && (
                <div style={{ maxHeight:220, overflowY:'auto' }}>
                  {importResult.reussis.length > 0 && (
                    <div style={{ marginBottom:10 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:'#15803d', marginBottom:4 }}>✅ {importResult.reussis.length} réussi(s)</div>
                      {importResult.reussis.map(r=><div key={r.ligne} style={{ fontSize:11.5, color:'#166534' }}>Ligne {r.ligne} : {r.personnel} → {r.residence}</div>)}
                    </div>
                  )}
                  {importResult.echecs.length > 0 && (
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:'#dc2626', marginBottom:4 }}>❌ {importResult.echecs.length} échec(s)</div>
                      {importResult.echecs.map(e=><div key={e.ligne} style={{ fontSize:11.5, color:'#991b1b' }}>Ligne {e.ligne} : {e.erreur}</div>)}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {plainteModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}
          onClick={e=>e.target===e.currentTarget && setPlainteModal(null)}>
          <div style={{ background:'#fff', borderRadius:14, maxWidth:440, width:'100%', overflow:'hidden' }}>
            <div style={{ padding:'14px 18px', background:'#c2410c', color:'#fff', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontWeight:700, fontSize:14 }}>🚨 Signaler une anomalie — {plainteModal.rp.batiment_residence}</div>
              <button onClick={()=>setPlainteModal(null)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:20 }}>
              <div style={{ fontSize:11.5, color:'#64748b', marginBottom:14, background:'#fff7ed', border:'1px solid #fed7aa', borderRadius:8, padding:'8px 12px' }}>
                Suivie dans Gestion des Plaintes : qualification, affectation, résolution, confirmation par l'occupant puis clôture. Se relie à Maintenance si un problème technique est identifié.
              </div>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6, textTransform:'uppercase' }}>Catégorie</label>
              <select value={plainteForm.categorie} onChange={e=>setPlainteForm(f=>({...f,categorie:e.target.value,sous_categorie:PLAINTE_CATEGORIES[e.target.value][0]}))}
                style={{ width:'100%', border:'1px solid #e2e8f0', borderRadius:8, padding:'9px 12px', fontSize:13, marginBottom:14 }}>
                {Object.keys(PLAINTE_CATEGORIES).map(c=><option key={c} value={c}>{c.replace('_',' ')}</option>)}
              </select>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6, textTransform:'uppercase' }}>Sous-catégorie</label>
              <select value={plainteForm.sous_categorie} onChange={e=>setPlainteForm(f=>({...f,sous_categorie:e.target.value}))}
                style={{ width:'100%', border:'1px solid #e2e8f0', borderRadius:8, padding:'9px 12px', fontSize:13, marginBottom:14 }}>
                {(PLAINTE_CATEGORIES[plainteForm.categorie]||[]).map(sc=><option key={sc} value={sc}>{sc}</option>)}
              </select>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6, textTransform:'uppercase' }}>Description</label>
              <textarea value={plainteForm.description} onChange={e=>setPlainteForm(f=>({...f,description:e.target.value}))} rows={3}
                style={{ width:'100%', border:'1px solid #e2e8f0', borderRadius:8, padding:'9px 12px', fontSize:13, marginBottom:16, boxSizing:'border-box', resize:'vertical' }}/>
              <PhotoCapture label="Photo du problème" requis value={plainteForm.photo_base64} onChange={v=>setPlainteForm(f=>({...f,photo_base64:v}))} />
              <button onClick={soumettrePlainte} disabled={plainteEnvoi} style={{ opacity:plainteEnvoi?.6:1, width:'100%', background:'#c2410c', color:'#fff', border:'none', padding:11, borderRadius:9, cursor:'pointer', fontSize:13, fontWeight:700 }}>
                Signaler
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
