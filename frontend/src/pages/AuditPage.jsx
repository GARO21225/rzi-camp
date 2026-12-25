import React, { useEffect, useState } from 'react'
import { audit } from '../api'

const todayStr = new Date().toISOString().slice(0,10)

export default function AuditPage() {
  const [data, setData] = useState([])
  // Volontairement limité à AUJOURD'HUI (demande explicite : "garder les
  // traces du jour") - les autres dates se consultent dans Historique ->
  // onglet "Audit (archive)", avec des filtres (module/action/utilisateur).
  // Inclut désormais aussi les connexions (accounts/audit.py) - avant ce
  // correctif, seule une action (ajustement de stock boutique, admin
  // uniquement) était journalisée, ce qui donnait l'impression que seul
  // l'admin "faisait" quelque chose : les autres se connectaient bien,
  // mais rien ne le montrait nulle part.
  useEffect(() => { audit.list({ page_size:2000, date: todayStr }).then(r => setData(r.data.results || r.data)).catch(() => setData([])) }, [])
  return (
    <div style={{ padding:16, flex:1 }}>
      <h2 style={{ fontSize:20, fontWeight:700, marginBottom:4 }}>📋 Audit Trail — Aujourd'hui</h2>
      <p style={{ fontSize:13, color:'var(--text-dim)', marginBottom:20 }}>Connexions + actions tracées (django-simple-history) · Pour les autres dates, avec filtres : Historique → onglet « Audit (archive) »</p>
      <div style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:10, overflow:'hidden' }}>
        <div style={{ overflowX:'auto', WebkitOverflowScrolling:'touch' }}>
        <table style={{ width:'100%', minWidth:640, borderCollapse:'collapse', fontSize:12 }}>
          <thead>
            <tr style={{ background:'var(--surface2)' }}>
              {['Horodatage','Utilisateur','Action','Module','Détail','IP'].map(h => (
                <th key={h} style={{ padding:'10px 12px', textAlign:'left', fontSize:10, fontFamily:'Icones, monospace', color:'var(--text-dim)', letterSpacing:1, textTransform:'uppercase', fontWeight:400 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map(a => (
              <tr key={a.id} style={{ borderTop:'1px solid var(--border)' }}>
                <td style={{ padding:'10px 12px', fontFamily:'Icones, monospace', fontSize:10, color:'var(--text-dim)' }}>{new Date(a.timestamp).toLocaleString('fr-FR')}</td>
                <td style={{ padding:'10px 12px', fontWeight:600 }}>{a.utilisateur_nom}</td>
                <td style={{ padding:'10px 12px', fontFamily:'Icones, monospace', fontSize:11, color:'var(--accent)' }}>{a.action}</td>
                <td style={{ padding:'10px 12px' }}>{a.module}</td>
                <td style={{ padding:'10px 12px', color:'var(--text-dim)', fontSize:11 }}>{a.detail}</td>
                <td style={{ padding:'10px 12px', fontFamily:'Icones, monospace', fontSize:10, color:'var(--text-dim)' }}>{a.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  )
}
