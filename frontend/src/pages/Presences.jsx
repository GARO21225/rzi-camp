/**
 * PRÉSENCES — Pointage quotidien des agents
 * Qui est au camp / en voyage / absent ce jour
 */
import React, { useState, useEffect } from 'react'
import { personnel as personnelAPI, voyages as voyAPI, batiments as batsAPI } from '../api'
import { toast, confirmDialog } from '../toast'
import { useStore } from '../store'

const STATUTS = {
  present:  { label:'Présent',   bg:'#f0fdf4', color:'#16a34a', dot:'#16a34a', icon:'✅' },
  voyage:   { label:'En voyage', bg:'#fff7ed', color:'#ea580c', dot:'#ea580c', icon:'🚌' },
  conge:    { label:'En congé',  bg:'#eff6ff', color:'var(--rzc-blue)', dot:'var(--rzc-blue)', icon:'🏖️' },
  absent:   { label:'Absent',    bg:'#fef2f2', color:'#dc2626', dot:'#dc2626', icon:'❌' },
}

export default function Presences() {
  const { user } = useStore()
  const isAdmin = user?.is_staff || user?.is_superuser || user?.profile?.role === 'admin'
  const [personnel, setPersonnel] = useState([])
  const [voyagesActifs, setVoyagesActifs] = useState([])
  const [batiments, setBatiments] = useState([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const today = new Date().toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'long' })

  const load = () => {
    setLoading(true)
    Promise.all([
      personnelAPI.list({ page_size:5000 }),
      voyAPI.list({ statut:'en_voyage', page_size:2000 }),
      batsAPI.list({ page_size:2000 }),
    ]).then(([rp, rv, rb]) => {
      setPersonnel(rp.data.results || rp.data || [])
      setVoyagesActifs(rv.data.results || rv.data || [])
      setBatiments(rb.data.results || rb.data || [])
    }).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  // Règle : Présences ne concerne que le personnel qui a effectivement droit
  // à une chambre — pas toute la liste (il y a des visiteurs de passage sans
  // hébergement). On accepte le lien personnel (FK) OU une correspondance
  // par nom sur le champ occupant (au cas où une chambre aurait été
  // renseignée sans passer par le selecteur personnel).
  const idsLoges = new Set(batiments.filter(b=>b.personnel).map(b=>b.personnel))
  const nomsLoges = new Set(
    batiments.filter(b=>b.statut==='Occupé' && b.occupant)
      .map(b=>b.occupant.trim().toLowerCase())
  )
  const personnelLoge = personnel.filter(p =>
    idsLoges.has(p.id) || nomsLoges.has(`${p.nom} ${p.prenom}`.trim().toLowerCase())
  )

  // Enrichir chaque personne avec son statut voyage ET l'id du voyage (pour l'action retour)
  const voyageParPersonnel = new Map(voyagesActifs.map(v => [v.personnel, v]))

  const data = personnelLoge.map(p => ({
    ...p,
    statut: voyageParPersonnel.has(p.id) ? 'voyage' : 'present',
    voyage: voyageParPersonnel.get(p.id),
  }))

  const declarerRetour = async (p) => {
    if (!p.voyage) return
    const ok = await confirmDialog(`Confirmer le retour de ${p.nom} ${p.prenom} aujourd'hui ?\n\nRetour prévu initialement : ${p.voyage.date_retour_prevue ? new Date(p.voyage.date_retour_prevue).toLocaleDateString('fr-FR') : '—'}.`)
    if (!ok) return
    try { await voyAPI.revenir(p.voyage.id); toast.success(`${p.nom} ${p.prenom} marqué de retour`); load() }
    catch(e) { toast.error(e.response?.data?.error || 'Erreur') }
  }

  const filtered = data.filter(p => {
    const q = search.toLowerCase()
    const matchSearch = !q || [p.nom, p.prenom, p.societe].some(v => (v||'').toLowerCase().includes(q))
    const matchFilter = !filter || p.statut === filter
    return matchSearch && matchFilter
  })

  const counts = {
    total:   data.length,
    present: data.filter(p => p.statut === 'present').length,
    voyage:  data.filter(p => p.statut === 'voyage').length,
  }

  if (loading) return <div style={{ padding:40, textAlign:'center', fontSize:32 }}>⏳</div>

  return (
    <div style={{ padding:20, maxWidth:1100, margin:'0 auto' }}>

      {/* Header */}
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:20, flexWrap:'wrap', gap:12 }}>
        <div>
          <h2 style={{ fontSize:22, fontWeight:800, color:'var(--rzc-navy)', margin:0 }}>📋 Présences</h2>
          <p style={{ fontSize:12, color:'var(--rzc-text-4)', marginTop:4 }}>
            {today.charAt(0).toUpperCase() + today.slice(1)} · Mise à jour en temps réel
          </p>
        </div>
        <button onClick={() => {
          // Export CSV présences
          const h = ['Nom','Prénom','Société','Type','Statut']
          const rows = filtered.map(p => [p.nom, p.prenom, p.societe, p.type_personnel, STATUTS[p.statut]?.label])
          const csv = [h,...rows].map(r => r.map(v=>`"${(v||'').replace(/"/g,'""')}"`).join(',')).join('\n')
          const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv'}))
          a.download = `presences_${new Date().toISOString().slice(0,10)}.csv`; a.click()
        }} style={{ background:'var(--rzc-navy)', color:'var(--rzc-white)', border:'none', padding:'9px 18px', borderRadius:9, cursor:'pointer', fontSize:13, fontWeight:700 }}>
          ⬇ Exporter CSV
        </button>
      </div>

      {/* KPIs */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))', gap:12, marginBottom:20 }}>
        {[
          { label:'Total Personnel', v:counts.total,   color:'var(--rzc-navy)' },
          { label:'Au Camp',         v:counts.present,  color:'#16a34a' },
          { label:'En Voyage',       v:counts.voyage,   color:'#ea580c' },
          { label:'Taux Présence',   v:`${counts.total?Math.round(counts.present/counts.total*100):0}%`, color:'#7c3aed' },
        ].map(k => (
          <div key={k.label} style={{ background:'var(--rzc-white)', border:'1px solid #e2e8f0', borderRadius:14, padding:'16px', boxShadow:'0 1px 4px rgba(0,0,0,.06)' }}>
            <div style={{ fontFamily:'Icones, monospace', fontSize:30, fontWeight:900, color:k.color }}>{k.v}</div>
            <div style={{ fontSize:10, fontWeight:700, letterSpacing:1, textTransform:'uppercase', color:'var(--rzc-text-4)', marginTop:4 }}>{k.label}</div>
          </div>
        ))}
      </div>

      {/* Filtres */}
      <div style={{ display:'flex', gap:8, marginBottom:14, flexWrap:'wrap' }}>
        <div style={{ position:'relative', flex:1, minWidth:200 }}>
          <span style={{ position:'absolute', left:12, top:'50%', transform:'translateY(-50%)', color:'var(--rzc-text-4)' }}>🔍</span>
          <input value={search} onChange={e=>setSearch(e.target.value)}
            placeholder="Nom, prénom, société..."
            style={{ width:'100%', paddingLeft:36, border:'1px solid #e2e8f0', borderRadius:9, padding:'9px 12px 9px 36px', fontSize:13, outline:'none', boxSizing:'border-box' }} />
        </div>
        {['','present','voyage'].map(s => (
          <button key={s} onClick={() => setFilter(s)}
            style={{ padding:'8px 16px', border:`1px solid ${filter===s?'var(--rzc-navy)':'var(--rzc-border-light)'}`, borderRadius:9, cursor:'pointer', fontSize:12, fontWeight:600, background:filter===s?'var(--rzc-navy)':'var(--rzc-white)', color:filter===s?'var(--rzc-white)':'var(--rzc-text-3)' }}>
            {s===''?'Tous':STATUTS[s]?.icon+' '+STATUTS[s]?.label} ({s===''?data.length:data.filter(p=>p.statut===s).length})
          </button>
        ))}
      </div>

      {/* Grille cartes personnel */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))', gap:12 }}>
        {filtered.map(p => {
          const st = STATUTS[p.statut] || STATUTS.present
          return (
            <div key={p.id} style={{ background:'var(--rzc-white)', border:`1px solid ${st.color}30`, borderRadius:14, padding:16, boxShadow:'0 1px 4px rgba(0,0,0,.06)', borderLeft:`4px solid ${st.color}` }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:10 }}>
                <div style={{ width:40, height:40, borderRadius:12, background:`${st.color}18`, display:'flex', alignItems:'center', justifyContent:'center', fontSize:20 }}>
                  {st.icon}
                </div>
                <span style={{ background:st.bg, color:st.color, padding:'3px 10px', borderRadius:20, fontSize:10, fontWeight:700 }}>
                  {st.label}
                </span>
              </div>
              <div style={{ fontWeight:700, fontSize:14, color:'#0f172a' }}>{p.nom} {p.prenom}</div>
              <div style={{ fontSize:11, color:'var(--rzc-text-3)', marginTop:2 }}>{p.societe || '—'}</div>
              {p.numero && <div style={{ fontSize:11, color:'var(--rzc-text-4)', marginTop:4 }}>📞 {p.numero}</div>}
              {isAdmin && p.statut === 'voyage' && p.voyage && (
                <button onClick={()=>declarerRetour(p)}
                  style={{marginTop:10,width:'100%',background:'#f0fdf4',color:'#16a34a',border:'1px solid #bbf7d0',padding:'6px 10px',borderRadius:8,cursor:'pointer',fontSize:11,fontWeight:700}}>
                  🏠 Déclarer de retour
                </button>
              )}
            </div>
          )
        })}
      </div>

      {filtered.length === 0 && (
        <div style={{ textAlign:'center', padding:48, color:'var(--rzc-text-4)' }}>
          <div style={{ fontSize:40 }}>👤</div>
          <div style={{ marginTop:10, fontSize:14, fontWeight:600 }}>Aucun résultat</div>
          {personnel.length > 0 && personnelLoge.length === 0 && !search && !filter && (
            <div style={{ marginTop:6, fontSize:12, maxWidth:420, marginLeft:'auto', marginRight:'auto' }}>
              Aucune chambre n'est actuellement liée à une personne dans Résidences.
              Cette page ne montre que le personnel qui occupe réellement une chambre —
              vérifie qu'une assignation de résidence sélectionne bien la personne dans le champ « Personnel »,
              pas seulement le nom en texte libre.
            </div>
          )}
        </div>
      )}
    </div>
  )
}
