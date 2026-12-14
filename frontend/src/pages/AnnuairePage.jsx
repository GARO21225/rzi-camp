import React, { useState, useEffect } from 'react'
import { useIsMobile } from '../hooks/useIsMobile'
import { API_BASE } from '../api'

const BASE = API_BASE
const hdrs = () => ({ 'Authorization': `Bearer ${localStorage.getItem('access_token')||''}` })

// BUG REEL CORRIGE ICI (2e fois) : le premier correctif retirait le "0"
// initial avant de prefixer 225, en appliquant l'ANCIENNE regle ivoirienne
// (numeros 9 chiffres, le "0" etait un simple prefixe reseau a retirer a
// l'international : 0749543183 -> +225749543183). Mais depuis la reforme
// de numerotation de janvier 2021, les numeros ivoiriens comptent 10
// chiffres et ce "0" initial fait desormais partie INTEGRANTE du numero
// - il doit etre CONSERVE a l'international (0749543183 -> +2250749543183,
// pas +225749543183). normalizePhone() (Personnel.jsx) stocke deja les
// numeros au format local 10 chiffres avec le 0 : il suffit de prefixer
// 225 sans rien retirer.
function versLienWhatsApp(numero) {
  let v = (numero || '').replace(/\D/g, '')
  if (!v) return null
  if (v.startsWith('00')) v = v.slice(2)          // 00225... -> 225...
  if (/^225\d{9,10}$/.test(v)) return `https://wa.me/${v}`      // déjà international
  return `https://wa.me/225${v}`
}

export default function AnnuairePage() {
  const isMobile = useIsMobile()
  const [search,    setSearch]    = useState('')
  const [results,   setResults]   = useState([])
  const [loading,   setLoading]   = useState(false)
  const [selected,  setSelected]  = useState(null)
  const [all,       setAll]       = useState([])

  useEffect(() => {
    fetch(`${BASE}/api/personnel/?page_size=5000`, {headers:hdrs()})
      .then(r=>r.json()).then(d=>setAll(d.results||d||[])).catch(()=>{})
  }, [])

  useEffect(() => {
    if (!search.trim()) { setResults([]); return }
    const q = search.toLowerCase()
    const found = all.filter(p =>
      [p.nom,p.prenom,p.societe,p.email,p.numero,p.matricule,p.telephone,p.telephone_2,p.numero_whatsapp].some(v=>(v||'').toLowerCase().includes(q))
    )
    setResults(found.slice(0,20))
  }, [search, all])

  const getStatus = (p) => {
    if (!p.actif) return { label:'Inactif', color:'var(--rzc-text-4)', bg:'var(--rzc-charcoal)' }
    return { label:'Présent', color:'#16a34a', bg:'#f0fdf4' }
  }

  const inp = {
    width:'100%', border:'2px solid #e2e8f0', borderRadius:12,
    padding:'14px 18px', fontSize:15, outline:'none', boxSizing:'border-box'
  }

  return (
    <div style={{padding:16, maxWidth:900, margin:'0 auto'}}>
      <div style={{marginBottom:24}}>
        <h1 style={{fontSize:24,fontWeight:800,color:'var(--rzc-navy)',margin:0}}>📋 Annuaire du Site</h1>
        <div style={{fontSize:13,color:'var(--rzc-text-3)',marginTop:4}}>
          Recherche instantanée · {all.length} personnes enregistrées
        </div>
      </div>

      {/* Barre de recherche */}
      <div style={{position:'relative',marginBottom:24}}>
        <span style={{position:'absolute',left:16,top:'50%',transform:'translateY(-50%)',fontSize:20}}>🔍</span>
        <input
          value={search}
          onChange={e=>setSearch(e.target.value)}
          placeholder="Rechercher par nom, société, matricule, numéro..."
          style={{...inp, paddingLeft:50, fontSize:16, boxShadow:'0 4px 16px rgba(30,58,138,.1)'}}
          autoFocus
        />
        {search && (
          <button onClick={()=>{setSearch('');setResults([]);setSelected(null)}}
            style={{position:'absolute',right:14,top:'50%',transform:'translateY(-50%)',
              background:'var(--rzc-charcoal)',border:'none',borderRadius:8,width:32,height:32,cursor:'pointer',fontSize:18}}>
            ✕
          </button>
        )}
      </div>

      {/* Résultats */}
      {search && results.length === 0 && (
        <div style={{textAlign:'center',padding:40,color:'var(--rzc-text-4)',fontSize:15}}>
          Aucun résultat pour "<b>{search}</b>"
        </div>
      )}

      {!search && (
        <div style={{textAlign:'center',padding:60,color:'var(--rzc-text-4)'}}>
          <div style={{fontSize:48,marginBottom:12}}>🔍</div>
          <div style={{fontSize:16,fontWeight:600}}>Tapez un nom, une société, un matricule...</div>
        </div>
      )}

      <div style={{display:'flex',gap:16,flexDirection: isMobile ? 'column' : 'row'}}>
        {/* Liste résultats */}
        {results.length > 0 && (
          <div style={{flex:1, display:'flex', flexDirection:'column', gap:8}}>
            {results.map(p => {
              const st = getStatus(p)
              return (
                <div key={p.id} onClick={()=>setSelected(p)}
                  style={{background: selected?.id===p.id ? '#eff6ff' : 'var(--rzc-white)',
                    border: selected?.id===p.id ? '2px solid #1e3a8a' : '2px solid #f1f5f9',
                    borderRadius:12, padding:'14px 16px', cursor:'pointer',
                    display:'flex', alignItems:'center', gap:14,
                    transition:'background-color .15s ease-out, color .15s ease-out, border-color .15s ease-out, box-shadow .15s ease-out, opacity .15s ease-out, transform .15s ease-out', boxShadow:'0 1px 4px rgba(0,0,0,.05)'}}>
                  {/* Avatar */}
                  <div style={{width:44,height:44,borderRadius:12,
                    background:`linear-gradient(135deg,#1e3a8a,#2563eb)`,
                    display:'flex',alignItems:'center',justifyContent:'center',
                    color:'var(--rzc-white)',fontWeight:800,fontSize:18,flexShrink:0}}>
                    {(p.nom||'?')[0]}
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontWeight:700,fontSize:14,color:'#1e293b'}}>
                      {p.nom} {p.prenom}
                    </div>
                    <div style={{fontSize:12,color:'var(--rzc-text-3)'}}>
                      {p.societe||'—'} · {p.type_personnel||'—'}
                    </div>
                    {(p.telephone || p.telephone_2) && (
                      <div style={{fontSize:12,color:'var(--rzc-navy)',fontWeight:600,marginTop:2}}>
                        📞 {[p.telephone, p.telephone_2].filter(Boolean).join('  ·  ')}
                      </div>
                    )}
                  </div>
                  <span style={{background:st.bg,color:st.color,padding:'3px 10px',
                    borderRadius:99,fontSize:11,fontWeight:700,flexShrink:0}}>
                    {st.label}
                  </span>
                </div>
              )
            })}
          </div>
        )}

        {/* Fiche détaillée */}
        {selected && (
          <div style={{width: isMobile ? '100%' : 340, flexShrink:0, background:'var(--rzc-white)', borderRadius:16,
            boxShadow:'0 4px 20px rgba(0,0,0,.08)', padding:24, alignSelf:'flex-start',
            position: isMobile ? 'static' : 'sticky', top:16}}>
            {/* En-tête */}
            <div style={{textAlign:'center',marginBottom:20}}>
              <div style={{width:72,height:72,borderRadius:20,
                background:'linear-gradient(135deg,#1e3a8a,#2563eb)',
                display:'flex',alignItems:'center',justifyContent:'center',
                color:'var(--rzc-white)',fontWeight:900,fontSize:28,margin:'0 auto 12px'}}>
                {(selected.nom||'?')[0]}
              </div>
              <div style={{fontWeight:800,fontSize:18,color:'#1e293b'}}>
                {selected.nom} {selected.prenom}
              </div>
              <div style={{fontSize:13,color:'var(--rzc-text-3)'}}>{selected.societe||'—'}</div>
              <span style={{background: selected.actif?'#dcfce7':'#fee2e2',
                color: selected.actif?'#16a34a':'#dc2626',
                padding:'4px 14px',borderRadius:99,fontSize:12,fontWeight:700,
                display:'inline-block',marginTop:8}}>
                {selected.actif ? '🟢 Présent au camp' : '🔴 Absent / Inactif'}
              </span>
            </div>

            {/* Infos */}
            {[
              ['🏠 Résidence', selected.batiment_nom || selected.residence || '—'],
              ['🏢 Société', selected.societe || '—'],
              ['🗂️ Département', selected.departement || '—'],
              ['👤 Type', selected.type_personnel || '—'],
              ['🎓 Induction', selected.inductionrecord ?
                (selected.inductionrecord.statut==='valide'?'✅ Induit':'⏳ En cours') :
                '❌ Non commencé'],
              ['📞 Téléphone', selected.telephone || '—'],
              ...(selected.telephone_2 ? [['📞 Second numéro', selected.telephone_2]] : []),
              ['💬 WhatsApp', selected.numero_whatsapp || '—'],
              ['📧 Email', selected.email || '—'],
              ['🪪 Matricule', selected.matricule || '—'],
              ['📅 Arrivée', selected.date_creation?.slice(0,10) || '—'],
            ].map(([label, value]) => (
              <div key={label} style={{display:'flex',justifyContent:'space-between',
                padding:'8px 0',borderBottom:'1px solid #f1f5f9',alignItems:'center'}}>
                <span style={{fontSize:12,color:'var(--rzc-text-3)',fontWeight:600}}>{label}</span>
                <span style={{fontSize:12,color:'#1e293b',fontWeight:700,textAlign:'right',maxWidth:'55%'}}>{value}</span>
              </div>
            ))}

            {/* Boutons d'action rapide */}
            {(selected.telephone || selected.telephone_2 || selected.numero_whatsapp || selected.email) && (
              <div style={{display:'flex',gap:10,marginTop:16,marginBottom:4,flexWrap:'wrap'}}>
                {selected.telephone && (
                  <a href={`tel:${selected.telephone}`}
                    style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
                      gap:8,padding:'12px',borderRadius:12,textDecoration:'none',fontWeight:700,
                      fontSize:14,background:'#059669',color:'var(--rzc-white)',
                      boxShadow:'0 2px 8px rgba(5,150,105,.3)'}}>
                    📞 Appeler
                  </a>
                )}
                {selected.telephone_2 && (
                  <a href={`tel:${selected.telephone_2}`}
                    style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
                      gap:8,padding:'12px',borderRadius:12,textDecoration:'none',fontWeight:700,
                      fontSize:14,background:'#0f766e',color:'var(--rzc-white)',
                      boxShadow:'0 2px 8px rgba(15,118,110,.3)'}}>
                    📞 2ᵉ numéro
                  </a>
                )}
                {selected.telephone && (
                  <a href={`sms:${selected.telephone}`}
                    style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
                      gap:8,padding:'12px',borderRadius:12,textDecoration:'none',fontWeight:700,
                      fontSize:14,background:'#1d4ed8',color:'var(--rzc-white)',
                      boxShadow:'0 2px 8px rgba(29,78,216,.3)'}}>
                    💬 Message
                  </a>
                )}
                {selected.numero_whatsapp && (
                  <a href={versLienWhatsApp(selected.numero_whatsapp)} target="_blank" rel="noreferrer"
                    style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
                      gap:8,padding:'12px',borderRadius:12,textDecoration:'none',fontWeight:700,
                      fontSize:14,background:'#16a34a',color:'var(--rzc-white)',
                      boxShadow:'0 2px 8px rgba(22,163,74,.3)'}}>
                    🟢 WhatsApp
                  </a>
                )}
                {!selected.telephone && selected.email && (
                  <a href={`mailto:${selected.email}`}
                    style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
                      gap:8,padding:'12px',borderRadius:12,textDecoration:'none',fontWeight:700,
                      fontSize:14,background:'#7c3aed',color:'var(--rzc-white)'}}>
                    📧 Email
                  </a>
                )}
              </div>
            )}

            {/* Voyage actif */}
            <div style={{marginTop:12,background:'#f0fdf4',borderRadius:10,padding:'10px 14px'}}>
              <div style={{fontSize:11,fontWeight:700,color:'#16a34a',marginBottom:4}}>🚌 VOYAGE ACTIF</div>
              <div style={{fontSize:12,color:'#166534'}}>
                {selected.voyage_actif ? selected.voyage_actif : 'Aucun déplacement en cours'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
