import { esc } from '../utils/html'
import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import Icon from '../components/Icon'
import { useIsMobile } from '../hooks/useIsMobile'
import { useAppName } from '../hooks/useAppName'
import MapSafe from '../components/MapSafe'
import DepartResidentForm from '../components/DepartResidentForm'
import { API_BASE } from '../api'
import PaysageMinier from '../components/PaysageMinier'

// ─────────────────────────────────────────────────────────────────
//  CARTE DIGITAL TWIN — évolution de la carte Leaflet existante
//  Conserve le chargement dynamique de Leaflet (pattern déjà en
//  prod) mais habille le rendu en thème sombre minier + légende
//  de statuts cohérente avec la nouvelle identité Roxgold.
// ─────────────────────────────────────────────────────────────────
function DigitalTwinMap({ bats, onClick }) {
  const mapRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const [mapPrete, setMapPrete] = useState(false)

  useEffect(() => {
    let vivant = true
    // Allègement (03/12/2026) : Leaflet de l'appli (chunk « map », déjà en cache) au lieu d'une
    // 2e copie téléchargée depuis unpkg.com à chaque ouverture du tableau de bord.
    if (!window.L) {
      Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
        .then(([m]) => { window.L = window.L || m.default || m; if (vivant) initMap() })
        .catch(() => {})
    } else {
      initMap()
    }
    function initMap() {
      if (!mapRef.current || mapInstanceRef.current) return
      const L = window.L
      const map = L.map(mapRef.current, {
        center: [8.111, -6.822], zoom: 17,
        zoomControl: false, attributionControl: false
      })
      // Tuiles OSM standard (gratuites, sans cle) avec filtre CSS sombre -
      // les tuiles CARTO dark_all utilisees ici auparavant exigent
      // desormais une cle API (changement de politique CARTO fin aout
      // 2026) et affichent sinon un filigrane "API KEY REQUIRED" sur
      // toute la carte.
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        subdomains: 'abc', maxZoom: 20, className: 'rzc-tile-sombre'
      }).addTo(map)
      mapInstanceRef.current = map
      setMapPrete(true)
    }
    return () => {
      vivant = false
      // Sans remove(), Leaflet continue ses animations sur un conteneur démonté
      // → « can't access property "x", t is undefined »
      try { mapInstanceRef.current?.remove() } catch { /* déjà détruite */ }
      mapInstanceRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!mapPrete || !mapInstanceRef.current || !bats?.length) return
    const L = window.L
    if (!L) return
    try {
    const STATUS_COLOR = {
      'Libre':'var(--rzc-green)', 'Occupé':'var(--rzc-red)', 'Réservé':'var(--rzc-blue)', 'Maintenance':'var(--rzc-ore-gold)'
    }
    // Nettoyer les anciens markers avant d'en remettre (évite l'accumulation au refresh)
    mapInstanceRef.current.eachLayer(layer => {
      if (layer instanceof L.CircleMarker) mapInstanceRef.current.removeLayer(layer)
    })
    bats.forEach(b => {
      if (!b.latitude || !b.longitude || !Number.isFinite(parseFloat(b.latitude)) || !Number.isFinite(parseFloat(b.longitude))) return
      const color = STATUS_COLOR[b.statut] || '#5B6472'
      const circle = L.circleMarker([parseFloat(b.latitude), parseFloat(b.longitude)], {
        radius: 9, fillColor: color, color: '#0B0F14', weight: 2, fillOpacity: 0.92
      }).addTo(mapInstanceRef.current)
      circle.bindPopup(
        `<div style="font-family:Inter,system-ui,sans-serif;font-size:13px;min-width:150px">
          <b style="color:#0B0F14">${esc(b.residence || b.bloc || 'Résidence')}</b><br>
          <span style="color:#64748b">Statut:</span> <b style="color:${color}">${esc(b.statut)}</b><br>
          ${b.occupant ? `<span style="color:#64748b">Occupant:</span> ${esc(b.occupant)}` : ''}
        </div>`
      )
    })
    const pts = bats.filter(b=>b.latitude&&b.longitude).map(b=>[parseFloat(b.latitude),parseFloat(b.longitude)]).filter(c=>Number.isFinite(c[0])&&Number.isFinite(c[1]))
    mapInstanceRef.current.invalidateSize()
    if (pts.length > 1) mapInstanceRef.current.fitBounds(pts, { padding:[24,24], animate:false })
    } catch (e) { console.warn('Carte du tableau de bord :', e) }
  }, [bats, mapPrete])

  return (
    <div style={{ height: 320, position: 'relative', borderRadius: 'var(--rzc-radius)', overflow: 'hidden' }}>
      <div ref={mapRef} style={{ width: '100%', height: '100%', background: '#0B0F14' }} />
      <div onClick={onClick}
        style={{ position: 'absolute', inset: 0, zIndex: 1000, cursor: 'pointer', background: 'transparent' }} />
      {/* Overlay coin — accès rapide */}
      <div style={{ position: 'absolute', bottom: 12, right: 12, zIndex: 1001,
        background: 'rgba(11,15,20,.85)', backdropFilter: 'blur(6px)',
        border: '1px solid var(--rzc-border-light)', borderRadius: 8,
        padding: '6px 12px', fontSize: 11, fontWeight: 700, color: 'var(--rzc-bright-gold)',
        pointerEvents: 'none' }}>
        🗺️ Carte complète →
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
//  COMPOSANTS UI — design system Roxgold (classes .rzc-*)
// ─────────────────────────────────────────────────────────────────
function Kpi({ icon, label, value, sub, accent = 'gold', loading }) {
  const accentColor = {
    gold:  'var(--rzc-ore-gold)',
    green: 'var(--rzc-green)',
    blue:  'var(--rzc-blue)',
    red:   'var(--rzc-red)',
  }[accent] || 'var(--rzc-ore-gold)'

  if (loading) {
    return (
      <div className="rzc-kpi rzc-fade-in">
        <div className="rzc-skeleton" style={{ width: 80, height: 10, marginBottom: 12 }} />
        <div className="rzc-skeleton" style={{ width: 60, height: 26, marginBottom: 8 }} />
        <div className="rzc-skeleton" style={{ width: 110, height: 9 }} />
      </div>
    )
  }

  return (
    <div className="rzc-kpi rzc-card-hover rzc-fade-in" style={{ borderLeftColor: accentColor }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="rzc-kpi-label">{label}</div>
          <div className="rzc-kpi-val" style={{ color: accentColor }}>
            {value ?? <span style={{ color: 'var(--rzc-text-4)' }}>—</span>}
          </div>
          {sub && <div style={{ fontSize: 11, color: 'var(--rzc-text-3)', marginTop: 5 }}>{sub}</div>}
        </div>
        <div className="rzc-kpi-icon" style={{ background: `${accentColor}22`, flexShrink: 0 }}>{icon}</div>
      </div>
    </div>
  )
}

function Panel({ title, action, children, style = {} }) {
  return (
    <div className="rzc-card" style={{ padding: 0, ...style }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '14px 18px', borderBottom: '1px solid var(--rzc-border)' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--rzc-text)' }}>{title}</span>
        {action}
      </div>
      <div style={{ padding: '16px 18px' }}>{children}</div>
    </div>
  )
}

function ProgBar({ value, color = 'var(--rzc-ore-gold)' }) {
  return (
    <div style={{ height: 5, background: 'rgba(15,26,46,.07)', borderRadius: 99, overflow: 'hidden', marginTop: 5 }}>
      <div style={{ width:'100%', clipPath:`inset(0 ${100 - Math.min(100, Math.max(0, Math.min(100, Math.max(0, value || 0))))}% 0 0 round 99px)`, height: '100%',
        background: color, borderRadius: 99, transition:'clip-path .3s cubic-bezier(.23,1,.32,1)' }} />
    </div>
  )
}

function AlertRow({ icon, title, desc, severity = 'info', onClick }) {
  const cls = { ok:'rzc-badge-ok', alert:'rzc-badge-alert', info:'rzc-badge-info', gold:'rzc-badge-gold' }[severity]
  const borderColor = { ok:'var(--rzc-green)', alert:'var(--rzc-red)', info:'var(--rzc-blue)', gold:'var(--rzc-ore-gold)' }[severity]
  return (
    <div onClick={onClick} style={{ display: 'flex', gap: 10, padding: '10px 12px', borderRadius: 8, cursor: onClick ? 'pointer' : 'default',
      background: 'rgba(15,26,46,.025)', borderLeft: `3px solid ${borderColor}`, marginBottom: 8 }}>
      <span style={{ fontSize: 18, flexShrink: 0 }}>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--rzc-text)', margin: 0 }}>{title}</p>
        <p style={{ fontSize: 11, color: 'var(--rzc-text-3)', margin: '2px 0 0', whiteSpace: 'pre-line' }}>{desc}</p>
        {onClick && <p style={{ fontSize: 10, color: 'var(--rzc-navy)', margin: '4px 0 0', fontWeight: 700 }}>Voir les dossiers →</p>}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
//  DASHBOARD MOBILE — écran dédié (maquette validée) : cartes
//  compactes, thème clair aligné sur le reste de l'app mobile
//  (BottomTabBar / header sont déjà rendus par Layout.jsx, donc ce
//  composant ne fournit que le contenu défilant).
// ─────────────────────────────────────────────────────────────────
function MobileKpiCard({ icon, iconBg, iconColor, label, value, sub }) {
  return (
    <div style={{ flex: 1, background: '#fff', border: '1px solid rgba(15,26,46,.12)',
      borderRadius: 14, padding: 13, display: 'flex', flexDirection: 'column', gap: 8,
      boxShadow: '0 1px 3px rgba(15,26,46,.05)' }}>
      <div style={{ width: 36, height: 36, borderRadius: 10, background: iconBg, color: iconColor,
        display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={20} />
      </div>
      <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1, color: 'var(--rzc-text, #0F1A2E)' }}>{value}</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.35, color: 'var(--rzc-text-3, #5B6472)' }}>
        <span style={{ display: 'block', fontWeight: 600, color: 'var(--rzc-text-2, #2D3B52)' }}>{label}</span>
        {sub}
      </div>
    </div>
  )
}

function MobileDashboard({ nomApp, sync, loading, load, alertes, taux, occupes, libres,
  personnelLoge, personnelNonLoge, enVoyage, planifies, notifs, unread, MODULES, nav,
  monDepart, monDepartBusy, monDepartDate, setMonDepartDate, confirmerMonDepart, reporterMonDepart }) {
  return (
    <div style={{ padding: '16px 14px 24px', display: 'flex', flexDirection: 'column', gap: 14,
      background: 'var(--rzc-fond-app, #f1f5f9)', minHeight: '100%' }}>

      {/* Salutation — bandeau « camp minier » */}
      <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 18, padding: '16px 16px 122px', color: '#fff',
        background: 'radial-gradient(120% 90% at 85% 0%, #0B2350 0%, #06142E 60%)', boxShadow: '0 10px 30px -14px rgba(6,20,46,.6)' }}>
        <PaysageMinier bas={0} />
        <div style={{ position: 'relative' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 10, padding: '4px 11px 4px 5px',
            borderRadius: 99, background: 'rgba(227,178,60,.12)', border: '1px solid rgba(227,178,60,.35)' }}>
            <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: '50%', display: 'grid', placeItems: 'center',
              background: 'linear-gradient(135deg, #E3B23C, #C9972B)', fontSize: 11 }}>⛏️</span>
            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase', color: '#F6E3B0' }}>Camp minier · Roxgold Sango</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div>
              <p style={{ margin: 0, fontSize: 12, color: '#E3B23C', fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase' }}>
                {new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
              </p>
              <h1 style={{ margin: '4px 0 0', fontSize: 21, color: '#fff', fontWeight: 700 }}>
                {nomApp} <span style={{ color: '#E3B23C' }}>· Centre d'exploitation</span>
              </h1>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'rgba(255,255,255,.7)' }}>
                {sync ? `Synchronisé ${sync.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : 'Chargement...'}
              </p>
            </div>
            <button onClick={load} disabled={loading} aria-label="Actualiser"
              style={{ background: 'rgba(255,255,255,.1)', border: '1px solid rgba(227,178,60,.35)', borderRadius: 12,
                width: 44, height: 44, flexShrink: 0, color: '#E3B23C',
                display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: loading ? .5 : 1 }}>
              <Icon name="refresh" size={20} />
            </button>
          </div>
        </div>
      </div>

      {/* Mon départ — relance J-1/en retard pour le résident connecté lui-même */}
      {monDepart && (
        <div style={{ background: monDepart.en_retard ? 'rgba(220,38,38,.08)' : 'rgba(240,165,0,.10)',
          border: `1px solid ${monDepart.en_retard ? 'rgba(220,38,38,.3)' : 'rgba(240,165,0,.3)'}`,
          borderRadius: 14, padding: '12px 14px' }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: '#0F1A2E' }}>
            {monDepart.en_retard
              ? `Départ prévu le ${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')} — toujours logé`
              : monDepart.aujourdhui
              ? `Vous partez aujourd'hui (${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')}) ?`
              : `Vous partez demain (${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')}) ?`}
          </div>
          <p style={{ margin: '4px 0 10px', fontSize: 11.5, color: 'var(--rzc-text-3,#5B6472)' }}>
            Confirmez votre départ ou indiquez une nouvelle date si vous restez.
          </p>
          <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
            <button onClick={confirmerMonDepart} disabled={monDepartBusy}
              style={{ flex:1, minHeight:44, background:'#16A34A', color:'#fff', border:'none', borderRadius:10, padding:'0 10px', fontSize:13.5, fontWeight:700 }}>
              Je confirme
            </button>
            <input type="date" value={monDepartDate} onChange={e=>setMonDepartDate(e.target.value)}
              aria-label="Nouvelle date de départ"
              style={{ flex:1, minWidth:120, minHeight:44, border:'1px solid rgba(15,26,46,.2)', borderRadius:10, padding:'0 8px', fontSize:12 }}/>
            <button onClick={reporterMonDepart} disabled={monDepartBusy || !monDepartDate}
              style={{ flex:1, minHeight:44, background: monDepartDate ? '#0F2A5C' : '#e2e8f0', color: monDepartDate ? '#fff' : '#64748b', border:'none', borderRadius:10, padding:'0 10px', fontSize:13.5, fontWeight:700 }}>
              Je reste
            </button>
          </div>
        </div>
      )}

      {/* Alertes urgentes — condensées, une carte compacte seulement sur mobile */}
      {alertes.some(a => a.urgent) && (
        <div style={{ background: 'rgba(220,38,38,.08)', border: '1px solid rgba(220,38,38,.25)',
          borderRadius: 14, padding: '12px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, color: '#B91C1C' }}>
            <Icon name="alert" size={20} /> {alertes.filter(a => a.urgent).length} alerte(s) urgente(s)
          </div>
          <ul style={{ margin: '8px 0 0', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {alertes.filter(a => a.urgent).slice(0, 3).map((a, i) => (
              <li key={i} style={{ fontSize: 13, color: 'var(--rzc-text-2, #2D3B52)' }}>{a.titre}</li>
            ))}
          </ul>
        </div>
      )}

      {/* KPI */}
      <div style={{ display: 'flex', gap: 10 }}>
        <MobileKpiCard icon="home" iconBg="rgba(37,99,235,.10)" iconColor="#1D4ED8" value={taux !== null ? `${taux}%` : '—'}
          label="Occupation camp" sub={`${occupes} occupée${occupes>1?'s':''} · ${libres} libre${libres>1?'s':''}`} />
        <MobileKpiCard icon="users" iconBg="rgba(22,163,74,.12)" iconColor="#15803D" value={personnelLoge ?? '—'}
          label="Personnel logé" sub={`${personnelNonLoge ?? 0} non logé(s)`} />
      </div>

      {/* Mobilité */}
      <button onClick={() => nav('/rotations')}
        style={{ textAlign: 'left', background: '#fff', border: '1px solid rgba(15,26,46,.12)',
          borderRadius: 14, overflow: 'hidden', boxShadow: '0 1px 3px rgba(15,26,46,.05)', cursor: 'pointer' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 14px 0' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600, color: 'var(--rzc-text, #0F1A2E)' }}>
            <span style={{ color: 'var(--rzc-navy, #0F2A5C)' }}><Icon name="compass" size={20} /></span> Centre de mobilité
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 13, color: 'var(--rzc-navy, #0F2A5C)', fontWeight: 600 }}>
            Voir tout <Icon name="chevron" size={16} />
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, padding: '12px 14px 14px', fontFamily: 'inherit' }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1, color: 'var(--rzc-text, #0F1A2E)' }}>{planifies}</div>
            <div style={{ fontSize: 12.5, color: 'var(--rzc-text-3, #5B6472)', marginTop: 4 }}>rotation(s) planifiée(s)</div>
          </div>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1, color: 'var(--rzc-text, #0F1A2E)' }}>{enVoyage}</div>
            <div style={{ fontSize: 12.5, color: 'var(--rzc-text-3, #5B6472)', marginTop: 4 }}>personne(s) en transit</div>
          </div>
        </div>
      </button>

      {/* Activité récente */}
      <section style={{ background: '#fff', border: '1px solid rgba(15,26,46,.12)', borderRadius: 14,
        padding: 14, display: 'flex', flexDirection: 'column', gap: 10, boxShadow: '0 1px 3px rgba(15,26,46,.05)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--rzc-text, #0F1A2E)' }}>Activité récente</span>
          {unread > 0 && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--rzc-blue, #2563EB)',
            background: 'rgba(37,99,235,.10)', borderRadius: 99, padding: '2px 8px' }}>{unread} nouvelle(s)</span>}
        </div>
        {(notifs || []).length === 0
          ? <p style={{ margin: 0, fontSize: 12, color: 'var(--rzc-text-4, #8B95A1)', textAlign: 'center', padding: '10px 0' }}>Aucune notification</p>
          : (notifs || []).slice(0, 4).map((n, i, arr) => (
            <div key={n.id || i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start',
              paddingBottom: i < arr.length - 1 ? 10 : 0, borderBottom: i < arr.length - 1 ? '1px solid rgba(15,26,46,.08)' : 'none' }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, marginTop: 5,
                background: !n.lu ? 'var(--rzc-blue, #2563EB)' : 'var(--rzc-text-4, #8B95A1)' }} />
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--rzc-text-2, #2D3B52)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {n.evenement_titre || n.message || 'Notification'}
                </p>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--rzc-text-3, #5B6472)' }}>
                  {n.date_envoi ? new Date(n.date_envoi).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}
                </p>
              </div>
            </div>
          ))}
      </section>

      {/* Accès rapides */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--rzc-text-2, #2D3B52)', padding: '0 2px' }}>Accès rapides</span>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
          {MODULES.map(({ ic, label, path }) => (
            <button key={path} onClick={() => nav(path)}
              style={{ background: '#fff', border: '1px solid rgba(15,26,46,.12)', borderRadius: 12,
                padding: '12px 2px', minHeight: 72, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center',
                justifyContent: 'center', gap: 7, cursor: 'pointer', color: 'var(--rzc-navy, #0F2A5C)', fontFamily: 'inherit' }}>
              <Icon name={ic} size={22} />
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--rzc-text-2, #2D3B52)', textAlign: 'center',
                maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
//  CONFIG API
//  Chaque appel reste indépendant (Promise.allSettled) afin qu'un
//  endpoint lent ou en erreur ne bloque jamais l'affichage des
//  autres KPIs — c'est le comportement déjà en place et il est
//  volontairement conservé pour la résilience réseau terrain.
// ─────────────────────────────────────────────────────────────────
const BASE = API_BASE
const tok  = () => localStorage.getItem('access_token') || ''
const hdrs = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${tok()}` })

export default function Dashboard() {
  const nomApp = useAppName()
  const nav = useNavigate()
  const isMobile = useIsMobile()
  const [d, setD]           = useState({})
  const [perso, setPerso]   = useState({ total: 0, induits: 0, en_cours: 0, par_societe: [] })
  const [dbBats, setDbBats] = useState([])
  const [loading, setLoading] = useState(true)
  const [sync, setSync]     = useState(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [monDepartBusy, setMonDepartBusy] = useState(false)
  const [monDepartDate, setMonDepartDate] = useState('')
  const [deptModal, setDeptModal] = useState(false)
  // Lien depuis la notification « Départ résidence dépassé — décision requise » : ouvre la fenêtre de décision
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    if (params.get('departs')) { setDeptModal(true); params.delete('departs'); setParams(params, { replace: true }) }
  }, [params, setParams])
  const [deptDates, setDeptDates] = useState({})
  const [departOuvert, setDepartOuvert] = useState(null)   // chambre dont on saisit descente + retour
  const [deptBusy, setDeptBusy] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      // Endpoints d'agrégats légers — jamais l'historique complet au chargement.
      // /personnel/ reste nécessaire en liste pour le calcul de conformité par société
      // (pas d'endpoint d'agrégat dédié côté backend actuellement) mais reste borné à 500.
      const [rB, rI, rV, rN, rRepas, rStock, rEpi, rMD] = await Promise.allSettled([
        fetch(`${BASE}/api/batiments/stats/`,           { headers: hdrs() }).then(r => r.json()),
        fetch(`${BASE}/api/incidents/stats-sql/`,       { headers: hdrs() }).then(r => r.json()),
        fetch(`${BASE}/api/voyages/stats/`,             { headers: hdrs() }).then(r => r.json()),
        fetch(`${BASE}/api/notifications/compteur/`,    { headers: hdrs() }).then(r => r.json()),
        fetch(`${BASE}/api/repas/stats_jour/`,          { headers: hdrs() }).then(r => r.json()),
        fetch(`${BASE}/api/boutique/articles/alertes_stock/?seuil=20`, { headers: hdrs() }).then(r => r.json()),
        fetch(`${BASE}/api/epi/alertes/`,               { headers: hdrs() }).then(r => r.json()),
        fetch(`${BASE}/api/batiments/mon_depart/`,      { headers: hdrs() }).then(r => r.json()),
      ])
      const merged = {}
      if (rB.status === 'fulfilled')     merged.bat    = rB.value
      if (rI.status === 'fulfilled')     merged.inc    = rI.value
      if (rV.status === 'fulfilled')     merged.voy    = rV.value
      if (rN.status === 'fulfilled')     merged.notifs = rN.value?.notifications || []
      if (rRepas.status === 'fulfilled') merged.repas  = rRepas.value
      if (rStock.status === 'fulfilled') merged.stock  = Array.isArray(rStock.value) ? rStock.value : []
      if (rEpi.status === 'fulfilled')   merged.epi    = rEpi.value
      if (rMD.status === 'fulfilled')    merged.mondepart = rMD.value?.depart || null
      setD(merged)

      // Personnel : champ minimal nécessaire seulement (pas de page_size énorme à l'avenir
      // si un endpoint d'agrégat /personnel/stats-induction/ est ajouté côté backend).
      // Compteurs calculés par le serveur (04/12/2026) : avant, toute la liste du personnel (188 Ko,
      // tronquée à 500) pour lire un champ inexistant → induction toujours à 0 %.
      const rP = await fetch(`${BASE}/api/personnel/stats_induction/`, { headers: hdrs() }).then(r => r.ok ? r.json() : null).catch(() => null)
      if (rP) setPerso(rP)
    } catch (e) { console.error('Dashboard load error:', e) }
    setSync(new Date())
    setLoading(false)
  }, [])

  // Bâtiments pour la carte — requête séparée, volontairement après les KPIs
  // (la carte n'est pas critique pour le premier rendu utile du dashboard)
  const loadMap = useCallback(async () => {
    try {
      const r = await fetch(`${BASE}/api/batiments/?page_size=5000`, { headers: hdrs() }).then(r => r.json())
      setDbBats(r.results || r || [])
    } catch (e) {}
  }, [])

  useEffect(() => { load(); loadMap() }, [load, loadMap])
  useEffect(() => {
    if (!autoRefresh) return
    const iv = setInterval(() => { if (!document.hidden) load() }, 60000) // rien en arrière-plan
    return () => clearInterval(iv)
  }, [load, autoRefresh])

  // ── Calculs dérivés depuis les vrais champs API ──
  const ps      = d.bat?.par_statut || {}
  const libres  = ps['Libre']       || 0
  const occupes = ps['Occupé']      || 0
  const reserve = ps['Réservé']     || 0
  const maint   = ps['Maintenance'] || 0
  const taux    = d.bat?.taux_occupation ?? null
  // Règle métier camp minier : une personne peut être hébergée (chambre affectée)
  // ou non hébergée (pas de chambre, suivie uniquement en restauration). Les deux
  // comptes viennent du backend, jamais déduits par approximation côté frontend.
  const personnelLoge    = d.bat?.personnel_loge ?? null
  const personnelNonLoge = d.bat?.personnel_non_loge ?? null

  const ouverts   = (d.inc?.declare||0) + (d.inc?.assigne||0) + (d.inc?.en_cours||0)
  const critiques = d.inc?.critique    || 0
  const sla       = d.inc?.sla_depasse || 0

  const enVoyage  = d.voy?.en_voyage || 0
  const planifies = d.voy?.planifies || 0

  const total   = perso.total || 0
  const induits = perso.induits || 0
  const enCours = perso.en_cours || 0
  const tauxInd = total ? Math.round(induits / total * 100) : 0

  // ── Alertes actives — fusionné depuis l'ancienne page Centre Opérationnel
  // (mêmes données déjà chargées ci-dessus, aucun nouvel appel réseau) ──
  // SLA : quels dossiers, de combien ils sont en retard, qui s'en occupe (au lieu d'un « 1 SLA dépassé(s) » vague)
  const slaListe = d.inc?.sla_depasse_liste || []
  const retardTxt = h => h == null ? '' : h < 1 ? 'depuis moins d\'1 h' : h < 24 ? `de ${h} h` : `de ${Math.floor(h / 24)} j ${h % 24} h`
  const slaTitre = `${sla} intervention${sla > 1 ? 's' : ''} de maintenance hors délai (SLA)`
  const slaDesc = slaListe.length
    ? slaListe.slice(0, 3).map(i => `• ${i.titre} — ${i.residence}${i.retard_h != null ? ` · en retard ${retardTxt(i.retard_h)}` : ''} · ${i.assigne_a ? `assignée à ${i.assigne_a}` : 'non assignée'}`).join('\n')
      + (sla > 3 ? `\n… et ${sla - 3} autre(s)` : '')
    : 'Délai de résolution dépassé, dossier encore ouvert'
  const voirSla = () => nav('/maintenance?sla=1')
  const alertes = []
  if (critiques > 0) alertes.push({ type:'incident', titre:`${critiques} incident(s) critique(s)`, desc:'Nécessite intervention immédiate', temps:'Maintenant', urgent:true })
  if (sla > 0)       alertes.push({ type:'sla', titre: slaTitre, desc: slaDesc, temps:'Urgent', urgent:true })
  if (d.bat?.departs_s1 > 0) alertes.push({ type:'voyage', titre:`${d.bat.departs_s1} départ(s) cette semaine`, desc:'Libérations de résidences prévues', temps:'7 jours', urgent:false })
  if (d.bat?.departs_en_retard > 0) alertes.push({ type:'residence', titre:`${d.bat.departs_en_retard} départ(s) résidence dû(s) aujourd'hui ou dépassé(s)`, desc:'Date de départ atteinte ou passée, encore logé — confirmer son départ (chambre libérée, voyage créé) ou donner une nouvelle date', temps:"Aujourd'hui / en retard", urgent:true })
  if (enVoyage > 5)  alertes.push({ type:'voyage', titre:`${enVoyage} personnes en déplacement`, desc:'Rotations en cours', temps:'En cours', urgent:false })
  if (d.epi?.expires > 0) alertes.push({ type:'epi', titre:`${d.epi.expires} EPI expiré(s)`, desc:'Renouvellement urgent — conformité QHSE', temps:'Maintenant', urgent:true })
  if (d.epi?.bientot > 0) alertes.push({ type:'epi', titre:`${d.epi.bientot} EPI à renouveler`, desc:'Expiration sous 30 jours', temps:'30 jours', urgent:false })
  if (d.voy?.retours_en_retard > 0) alertes.push({ type:'voyage', titre:`${d.voy.retours_en_retard} retour(s) de rotation en retard`, desc:'Retour prévu dépassé, non enregistré', temps:'En retard', urgent:true })
  if (d.voy?.retours_proches > 0) alertes.push({ type:'voyage', titre:`${d.voy.retours_proches} retour(s) de rotation sous 3 jours`, desc:'Anticiper la relève', temps:'3 jours', urgent:false })

  // ── Mon départ — relance J-1/en retard pour le RÉSIDENT connecté lui-même
  // (cf. commande verifier_departs_residence qui le notifie, et l'action
  // BatimentViewSet.confirmer_depart appelée ici) ──
  // La bannière complète (itinéraire, destination, date de retour) est montée
  // par Layout.jsx (MonDepartBanner) sur toutes les pages, Dashboard compris :
  // on n'affiche plus la version simplifiée ici pour éviter le doublon.
  const monDepart = null
  const confirmerMonDepart = async () => {
    if (!monDepart) return
    setMonDepartBusy(true)
    try {
      const r = await fetch(`${BASE}/api/batiments/${monDepart.batiment_id}/confirmer_depart/`, {
        method: 'POST', headers: hdrs(), body: JSON.stringify({ action: 'confirme' }),
      })
      if (!r.ok) throw new Error((await r.json().catch(()=>({})))?.error || 'Erreur')
      await load()
    } catch (e) { alert(e.message) } finally { setMonDepartBusy(false) }
  }
  const reporterMonDepart = async () => {
    if (!monDepart || !monDepartDate) return
    setMonDepartBusy(true)
    try {
      const r = await fetch(`${BASE}/api/batiments/${monDepart.batiment_id}/confirmer_depart/`, {
        method: 'POST', headers: hdrs(), body: JSON.stringify({ action: 'reporte', nouvelle_date: monDepartDate }),
      })
      if (!r.ok) throw new Error((await r.json().catch(()=>({})))?.error || 'Erreur')
      setMonDepartDate('')
      await load()
    } catch (e) { alert(e.message) } finally { setMonDepartBusy(false) }
  }

  // ── Décision de départ pour le compte d'un résident — admin uniquement,
  // depuis la liste déjà exposée par /api/batiments/stats/ ──
  const departsRetardList = d.bat?.departs_en_retard_list || []
  const reporterDepartPourAdmin = async (batimentId) => {
    const nouvelle_date = deptDates[batimentId]
    if (!nouvelle_date) return
    setDeptBusy(batimentId)
    try {
      const r = await fetch(`${BASE}/api/batiments/${batimentId}/confirmer_depart/`, {
        method: 'POST', headers: hdrs(), body: JSON.stringify({ action: 'reporte', nouvelle_date }),
      })
      if (!r.ok) throw new Error((await r.json().catch(()=>({})))?.error || 'Erreur')
      setDeptDates(s => ({ ...s, [batimentId]: '' }))
      await load()
    } catch (e) { alert(e.message) } finally { setDeptBusy(null) }
  }

  const conf = (perso.par_societe || [])
    .map(v => ({ s: v.societe, pct: v.total ? Math.round(v.induits / v.total * 100) : 0, total: v.total, induits: v.induits }))
    .sort((a, b) => b.pct - a.pct).slice(0, 5)

  const unread = (d.notifs || []).filter(n => !n.lu).length

  // Repas servis aujourd'hui — total_jour fourni par l'API. L'ancienne somme de
  // toutes les valeurs numériques additionnait aussi `semaine` et chaque type
  // (compteur gonflé par le cumul de la semaine).
  const repasServisAujourdhui = d.repas ? (d.repas.total_jour ?? 0) : null

  const stockCritiqueCount = d.stock?.length ?? null

  const MODULES = [
    // icon = emoji du tableau de bord bureau ; ic = icône au trait de l'accueil mobile
    { icon:'👥', ic:'users',    label:'Employés',      path:'/personnel',    },
    { icon:'🧳', ic:'bus',      label:'Rotations',     path:'/rotations',    },
    { icon:'📅', ic:'calendar', label:'Réservations',  path:'/reservations', },
    { icon:'🏠', ic:'home',     label:'Chambres',      path:'/residences',   },
    { icon:'🍽️', ic:'utensils', label:'Restauration',  path:'/restauration',  },
    { icon:'📦', ic:'box',      label:'Stocks',        path:'/boutique',     },
    { icon:'🛠️', ic:'wrench',   label:'Maintenance',   path:'/maintenance',   },
    { icon:'📋', ic:'report',   label:'Rapports',      path:'/rapports',     },
  ]

  if (isMobile) {
    return (
      <MobileDashboard
        nomApp={nomApp} sync={sync} loading={loading} load={load}
        alertes={alertes} taux={taux} occupes={occupes} libres={libres}
        personnelLoge={personnelLoge} personnelNonLoge={personnelNonLoge}
        enVoyage={enVoyage} planifies={planifies}
        notifs={d.notifs} unread={unread} MODULES={MODULES} nav={nav}
        monDepart={monDepart} monDepartBusy={monDepartBusy} monDepartDate={monDepartDate}
        setMonDepartDate={setMonDepartDate} confirmerMonDepart={confirmerMonDepart} reporterMonDepart={reporterMonDepart}
      />
    )
  }

  return (
    <div className="rzc-dark-scope rzc-fade-in" style={{ padding: 22 }}>

      {/* ── HEADER — bandeau « camp minier » ── */}
      <div style={{ marginBottom: 22 }}>
      <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 18, padding: '18px 22px 104px', color: '#fff',
        background: 'radial-gradient(120% 90% at 85% 0%, #0B2350 0%, #06142E 60%)', boxShadow: '0 10px 30px -14px rgba(6,20,46,.6)' }}>
        <PaysageMinier bas={0} large />
        <div style={{ position: 'relative' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 10, padding: '4px 11px 4px 5px',
            borderRadius: 99, background: 'rgba(227,178,60,.12)', border: '1px solid rgba(227,178,60,.35)' }}>
            <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: '50%', display: 'grid', placeItems: 'center',
              background: 'linear-gradient(135deg, #E3B23C, #C9972B)', fontSize: 11 }}>⛏️</span>
            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase', color: '#F6E3B0' }}>Camp minier · Roxgold Sango</span>
          </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 42, height: 42, borderRadius: 10,
            background: 'linear-gradient(135deg, var(--rzc-ore-gold), var(--rzc-copper))',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, flexShrink: 0 }}>
            ⛏️
          </div>
          <div>
            <h1 style={{ fontSize: 19, fontWeight: 800, margin: 0, letterSpacing: '.3px', color: '#fff' }}>
              {nomApp.toUpperCase()} <span style={{ color: '#E3B23C', fontWeight: 500 }}>· Centre d'exploitation</span>
            </h1>
            <p style={{ fontSize: 11.5, color: 'rgba(255,255,255,.7)', margin: '3px 0 0' }}>
              Roxgold Sango · {sync ? `Synchronisé ${sync.toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit' })}` : 'Chargement...'}
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6,
            background: 'var(--rzc-green-l)', border: '1px solid rgba(74,222,128,.25)',
            borderRadius: 99, padding: '5px 13px', fontSize: 11, fontWeight: 700, color: '#15803D' }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#16A34A',
              display: 'inline-block', animation: 'rzcLivePulse 1.8s ease-in-out infinite' }} />
            Opérations en direct
          </div>
          <button onClick={()=>setAutoRefresh(a=>!a)}
            style={{ background: autoRefresh?'var(--rzc-green-l)':'var(--rzc-red-l)',
              border: `1px solid ${autoRefresh?'rgba(74,222,128,.25)':'rgba(220,38,38,.25)'}`,
              color: autoRefresh?'#15803D':'#DC2626',
              borderRadius: 99, padding: '5px 13px', cursor:'pointer', fontSize: 11, fontWeight: 700 }}>
            {autoRefresh ? '⏸️ Pause auto' : '▶️ Reprendre'}
          </button>
          <button className="rzc-btn rzc-btn-primary" onClick={load} disabled={loading}>
            {loading ? '⏳' : '🔄'} Actualiser
          </button>
          <button onClick={()=>window.open('/salle-controle', '_blank')}
            title="Ouvrir en plein écran pour un affichage mural (salle des opérations)"
            style={{ background:'#0f172a', color:'#fff', border:'none', borderRadius:99,
              padding:'6px 14px', cursor:'pointer', fontSize:11, fontWeight:700 }}>
            🖥️ Salle de contrôle
          </button>
        </div>
      </div>
      </div>
      </div>
      </div>

      {/* ── MON DÉPART — relance J-1/en retard pour le résident connecté lui-même ── */}
      {monDepart && (
        <div style={{ background: monDepart.en_retard ? 'var(--rzc-red-l)' : 'var(--rzc-gold-l,#3a2f12)',
          border: `1.5px solid ${monDepart.en_retard ? 'rgba(220,38,38,.35)' : 'rgba(240,165,0,.35)'}`,
          borderRadius: 14, padding: 16, marginBottom: 18, display:'flex', gap:14, flexWrap:'wrap', alignItems:'center' }}>
          <span style={{ fontSize: 26 }}>🧳</span>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontWeight: 800, fontSize: 13 }}>
              {monDepart.en_retard
                ? `Votre départ était prévu le ${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')} — vous êtes toujours logé`
                : monDepart.aujourdhui
                ? `Vous partez aujourd'hui (${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')}) ?`
                : `Vous partez demain (${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')}) ?`}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--rzc-text-3)', marginTop: 2 }}>
              Confirmez votre départ (votre chambre sera libérée et un voyage Camp → Abidjan créé immédiatement), ou indiquez une nouvelle date si vous restez.
            </div>
          </div>
          <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
            <button onClick={confirmerMonDepart} disabled={monDepartBusy}
              style={{ background:'#16A34A', color:'#fff', border:'none', borderRadius:99, padding:'7px 16px',
                cursor: monDepartBusy ? 'wait':'pointer', fontSize:12, fontWeight:700 }}>
              ✅ Je confirme mon départ
            </button>
            <input type="date" value={monDepartDate} onChange={e=>setMonDepartDate(e.target.value)}
              style={{ border:'1px solid var(--rzc-border)', borderRadius:8, padding:'6px 8px', fontSize:12 }}/>
            <button onClick={reporterMonDepart} disabled={monDepartBusy || !monDepartDate}
              style={{ background: (!monDepartDate||monDepartBusy) ? 'var(--rzc-charcoal-l2)' : 'var(--rzc-navy)',
                color:'#fff', border:'none', borderRadius:99, padding:'7px 16px',
                cursor: (!monDepartDate||monDepartBusy) ? 'not-allowed':'pointer', fontSize:12, fontWeight:700 }}>
              📅 Je reste — nouvelle date
            </button>
          </div>
        </div>
      )}

      {/* ── ALERTES ACTIVES ── fusionné depuis Centre Opérationnel */}
      {alertes.length > 0 && (
        <div style={{ background:'var(--rzc-charcoal-l1)', borderRadius:14, padding:16, marginBottom:18,
          border:'1px solid var(--rzc-border)' }}>
          <div style={{ fontWeight:800, fontSize:13, marginBottom:10, display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            🚨 Alertes actives
            <span style={{ background:'var(--rzc-red-l)', color:'var(--rzc-red)', fontSize:11, padding:'2px 8px',
              borderRadius:99, fontWeight:700 }}>
              {alertes.filter(a=>a.urgent).length} urgente(s)
            </span>
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(240px,1fr))', gap:8 }}>
            {alertes.map((a,i) => (
              <div key={i} onClick={a.type==='residence' ? ()=>setDeptModal(true) : a.type==='sla' ? voirSla : undefined}
                style={{ display:'flex', gap:10, padding:'10px 12px', borderRadius:10,
                background: a.urgent ? 'var(--rzc-red-l)' : 'var(--rzc-charcoal-l2)',
                cursor: ['residence','sla'].includes(a.type) ? 'pointer' : 'default',
                border:`1.5px solid ${a.urgent ? 'rgba(220,38,38,.25)' : 'var(--rzc-border-light)'}` }}>
                <span style={{ fontSize:18, flexShrink:0 }}>{{incident:'🚨',sla:'⏰',voyage:'🧳',residence:'🏠',epi:'🦺'}[a.type]||'📋'}</span>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontWeight:700, fontSize:12, color: a.urgent ? 'var(--rzc-red)' : 'var(--rzc-text)' }}>{a.titre}</div>
                  <div style={{ fontSize:11, color:'var(--rzc-text-3)', marginTop:1, whiteSpace:'pre-line' }}>{a.desc}</div>
                  {a.type==='residence' && <div style={{ fontSize:10, color:'var(--rzc-navy)', marginTop:4, fontWeight:700 }}>Cliquer pour confirmer/reporter à sa place →</div>}
                  {a.type==='sla' && <div style={{ fontSize:10, color:'var(--rzc-navy)', marginTop:4, fontWeight:700 }}>Voir les dossiers hors délai dans Maintenance →</div>}
                </div>
                <div style={{ fontSize:10, color:'var(--rzc-text-4)', flexShrink:0 }}>{a.temps}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── KPIs PRINCIPAUX ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))', gap: 12, marginBottom: 18 }}>
        <Kpi loading={loading && !sync} icon="🏠" label="Occupation camp" accent="gold"
          value={taux !== null ? `${taux}%` : '—'}
          sub={`${occupes} occupée${occupes>1?'s':''} · ${libres} libre${libres>1?'s':''}`} />
        <Kpi loading={loading && !sync} icon="👥" label="Personnel total" accent="blue"
          value={total || '—'}
          sub={`${personnelLoge ?? 0} hébergé(s) · ${personnelNonLoge ?? 0} non hébergé(s)`} />
        <Kpi loading={loading && !sync} icon="🧳" label="Rotation en cours" accent="gold"
          value={planifies || 0}
          sub={`${enVoyage} en transit actuellement`} />
        <Kpi loading={loading && !sync} icon="🛏️" label="Chambres disponibles" accent="green"
          value={libres}
          sub={`${reserve} réservées · ${maint} en maintenance`} />
        <Kpi loading={loading && !sync} icon="🍽️" label="Repas servis (jour)" accent="gold"
          value={repasServisAujourdhui ?? '—'}
          sub="Petit-déj · Déjeuner · Dîner" />
        <Kpi loading={loading && !sync} icon="📦" label="Stocks critiques" accent={stockCritiqueCount > 0 ? 'red' : 'green'}
          value={stockCritiqueCount ?? '—'}
          sub={stockCritiqueCount > 0 ? 'Articles sous le seuil' : 'Aucune alerte'} />
        <Kpi loading={loading && !sync} icon="🚨" label="Alertes sécurité" accent={critiques > 0 ? 'red' : 'green'}
          value={ouverts}
          sub={`${critiques} critique(s) · ${sla} hors délai (SLA)`} />
        <Kpi loading={loading && !sync} icon="🛠️" label="Maintenance en attente" accent={ouverts > 0 ? 'red' : 'green'}
          value={ouverts}
          sub="Incidents non résolus" />
      </div>

      {/* ── DIGITAL TWIN + ALERTES ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1.7fr) minmax(280px,1fr)', gap: 14, marginBottom: 18 }}>

        <Panel title="🗺️ Carte du camp — Digital Twin"
          action={
            <span style={{ fontSize: 11, color: 'var(--rzc-text-3)' }}>
              {dbBats.length} structure(s) géolocalisée(s)
            </span>
          }>
          <MapSafe><DigitalTwinMap bats={dbBats} onClick={() => nav('/carte')} /></MapSafe>
          <div style={{ display: 'flex', gap: 16, marginTop: 12, flexWrap: 'wrap' }}>
            {[
              { l:'Libre', c:'#16A34A', n:libres },
              { l:'Occupé', c:'#C9972B', n:occupes },
              { l:'Réservé', c:'#2563EB', n:reserve },
              { l:'Maintenance', c:'#DC2626', n:maint },
            ].map(({ l, c, n }) => (
              <div key={l} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: c, flexShrink: 0 }} />
                <span style={{ fontSize: 11, color: 'var(--rzc-text-3)' }}>
                  {l}: <b style={{ color: 'var(--rzc-text)' }}>{n}</b>
                </span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="⚠️ Alertes opérationnelles">
          {critiques > 0 && <AlertRow icon="🚨" severity="alert"
            title={`${critiques} incident(s) critique(s)`} desc="Intervention immédiate requise" />}
          {sla > 0 && <AlertRow icon="⏰" severity="alert" onClick={voirSla}
            title={slaTitre} desc={slaDesc} />}
          {stockCritiqueCount > 0 && <AlertRow icon="📦" severity="gold"
            title={`${stockCritiqueCount} article(s) en stock bas`} desc="Réapprovisionnement à prévoir" />}
          {enVoyage > 0 && <AlertRow icon="🧳" severity="info"
            title={`${enVoyage} personne(s) hors camp`} desc={`${planifies} rotation(s) planifiée(s)`} />}
          {(d.bat?.departs_s1 || 0) > 0 && <AlertRow icon="🗓️" severity="info"
            title={`${d.bat.departs_s1} départ(s) cette semaine`} desc="Libérations de chambres à planifier" />}
          {(d.bat?.departs_en_retard || 0) > 0 && <AlertRow icon="🏠" severity="alert"
            title={`${d.bat.departs_en_retard} départ(s) résidence dépassé(s)`}
            desc="Date de départ passée, encore logé — à trancher : il part (demande de voyage) ou nouvelle date" />}
          {critiques === 0 && sla === 0 && !stockCritiqueCount && (
            <div style={{ textAlign: 'center', padding: '28px 0' }}>
              <div style={{ fontSize: 40, marginBottom: 8 }}>✅</div>
              <p style={{ fontWeight: 700, fontSize: 14, color: '#15803D', margin: 0 }}>Opérations nominales</p>
              <p style={{ fontSize: 11, color: 'var(--rzc-text-3)', marginTop: 4 }}>Aucune alerte active</p>
            </div>
          )}
        </Panel>
      </div>

      {/* ── CONFORMITÉ + ACTIVITÉ + MODULES ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1fr) minmax(260px,1fr)', gap: 14 }}>

        <Panel title="🎓 Conformité induction QHSE">
          {conf.length === 0
            ? <p style={{ color:'var(--rzc-text-3)', fontSize: 12, textAlign: 'center', padding: '16px 0' }}>Chargement...</p>
            : conf.map(({ s, pct, total: t, induits: i }) => (
              <div key={s} style={{ marginBottom: 11 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--rzc-text-2)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>{s}</span>
                  <span style={{ fontSize: 12, fontWeight: 700,
                    color: pct >= 80 ? '#15803D' : pct >= 60 ? 'var(--rzc-bright-gold)' : '#DC2626' }}>{pct}%</span>
                </div>
                <ProgBar value={pct} color={pct >= 80 ? 'var(--rzc-green)' : pct >= 60 ? 'var(--rzc-bright-gold)' : 'var(--rzc-red)'} />
                <p style={{ fontSize: 10, color: 'var(--rzc-text-4)', marginTop: 3 }}>{i}/{t} membres</p>
              </div>
            ))}
        </Panel>

        <Panel title="🔔 Activité récente"
          action={unread > 0 && <span className="rzc-badge rzc-badge-info">{unread} nouvelles</span>}>
          {(d.notifs || []).length === 0
            ? <p style={{ color:'var(--rzc-text-3)', fontSize: 12, textAlign: 'center', padding: '16px 0' }}>Aucune notification</p>
            : (d.notifs || []).slice(0, 5).map((n, i) => (
              <div key={n.id || i} style={{ display: 'flex', gap: 9, padding: '8px 0',
                borderBottom: i < 4 ? '1px solid var(--rzc-border)' : 'none' }}>
                <div style={{ width: 6, height: 6, borderRadius: '50%', flexShrink: 0, marginTop: 5,
                  background: !n.lu ? 'var(--rzc-blue)' : 'var(--rzc-text-4)' }} />
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--rzc-text-2)', margin: 0,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {n.evenement_titre || n.message || 'Notification'}
                  </p>
                  <p style={{ fontSize: 10, color: 'var(--rzc-text-4)', margin: '2px 0 0' }}>
                    {n.date_envoi ? new Date(n.date_envoi).toLocaleString('fr-FR', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) : '—'}
                  </p>
                </div>
              </div>
            ))}
        </Panel>

        <Panel title="⚡ Accès rapides">
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 8 }}>
            {MODULES.map(({ icon, label, path }) => (
              <div key={path} onClick={() => nav(path)}
                className="rzc-card-hover"
                style={{ background: 'rgba(15,26,46,.025)', border: '1px solid var(--rzc-border)',
                  borderRadius: 9, padding: '11px 12px', cursor: 'pointer', textAlign: 'center' }}>
                <div style={{ fontSize: 19, marginBottom: 4 }}>{icon}</div>
                <p style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--rzc-text-2)', margin: 0 }}>{label}</p>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* ── Modal admin : décider pour le compte d'un résident ── */}
      {deptModal && (
        <div onClick={e=>e.target===e.currentTarget && setDeptModal(false)}
          style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:2000, padding:16 }}>
          <div style={{ background:'var(--rzc-white,#fff)', color:'#0F1A2E', borderRadius:16, width:'100%', maxWidth:560, maxHeight:'85vh', overflowY:'auto' }}>
            <div style={{ padding:'16px 20px', background:'#0F2A5C', borderRadius:'16px 16px 0 0', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <h3 style={{ color:'#fff', fontSize:15, margin:0 }}>🏠 Départs résidence dus / dépassés — décider pour le résident</h3>
              <button onClick={()=>setDeptModal(false)} style={{ background:'rgba(255,255,255,.2)', border:'none', color:'#fff', borderRadius:6, cursor:'pointer', width:28, height:28, fontSize:16 }}>✕</button>
            </div>
            <div style={{ padding:18 }}>
              {departsRetardList.length === 0 ? (
                <div style={{ textAlign:'center', color:'#64748b', padding:20 }}>Aucun départ en retard restant.</div>
              ) : departsRetardList.map(r => (
                <div key={r.batiment_id} style={{ border:'1px solid #e2e8f0', borderRadius:10, padding:12, marginBottom:10 }}>
                  <div style={{ fontWeight:700, fontSize:13 }}>{r.personnel__nom} {r.personnel__prenom} — {r.residence}</div>
                  <div style={{ fontSize:11.5, color:'#64748b', marginBottom:8 }}>Doit/devait partir le {new Date(r.date_depart).toLocaleDateString('fr-FR')}</div>
                  <div style={{ display:'flex', gap:8, flexWrap:'wrap', alignItems:'center' }}>
                    <button onClick={()=>setDepartOuvert(departOuvert===r.batiment_id ? null : r.batiment_id)} disabled={deptBusy===r.batiment_id}
                      style={{ background:'#16A34A', color:'#fff', border:'none', borderRadius:99, padding:'6px 14px', cursor:deptBusy===r.batiment_id?'wait':'pointer', fontSize:11.5, fontWeight:700 }}>
                      ✅ Il part — libérer la chambre
                    </button>
                    <input type="date" value={deptDates[r.batiment_id]||''} onChange={e=>setDeptDates(s=>({...s,[r.batiment_id]:e.target.value}))}
                      style={{ border:'1px solid #e2e8f0', borderRadius:8, padding:'6px 8px', fontSize:11.5 }}/>
                    <button onClick={()=>reporterDepartPourAdmin(r.batiment_id)} disabled={deptBusy===r.batiment_id || !deptDates[r.batiment_id]}
                      style={{ background: (!deptDates[r.batiment_id]||deptBusy===r.batiment_id) ? '#e2e8f0' : '#0F2A5C',
                        color:'#fff', border:'none', borderRadius:99, padding:'6px 14px',
                        cursor: (!deptDates[r.batiment_id]||deptBusy===r.batiment_id) ? 'not-allowed':'pointer', fontSize:11.5, fontWeight:700 }}>
                      📅 Il reste — nouvelle date
                    </button>
                  </div>
                  {departOuvert===r.batiment_id && (
                    <DepartResidentForm batimentId={r.batiment_id} onCancel={()=>setDepartOuvert(null)}
                      onDone={()=>{ setDepartOuvert(null); load() }} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
