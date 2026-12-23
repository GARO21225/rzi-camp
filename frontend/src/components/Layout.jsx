import GlobalSearch from './GlobalSearch'
import BottomTabBar from './BottomTabBar'
import { useOffline } from '../hooks/useOffline'
import { useSessionGuard } from '../hooks/useSessionGuard'
import { useIsMobile } from '../hooks/useIsMobile'
import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Outlet, NavLink, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { useStore } from '../store'
import { useNotifications } from '../hooks/useNotifications'
import ConfirmDialogContainer from './ConfirmDialogContainer'
import { toast } from '../toast'
import { MobileHeader, MobileDrawer } from './MobileChrome'
import ChoixEspace from './ChoixEspace'
import { espaceDe, espaceDeLaPage, estSuperAdmin } from '../utils/espace'
import { prechargerPages } from '../prechargement'
import ChoixLangue from './ChoixLangue'
import { demarrerPulse, arreterPulse, sonNotifActif, activerSonNotif } from '../utils/pulse'
import { rolesAPI, batiments, suiviConvois, itinerairesModeles, inductionCamp } from '../api'

/* REFONTE: logo migré du base64 inline vers le fichier PNG du design system */

import { libelleProfil, getRole, isAdminUser, accesGuestHouse, droitsWarehouse, buildNav, isPathAllowed, homePathFor } from '../constants/roleNav'

// Page à ouvrir pour une notification système, d'après son titre
function pageNotif(n) {
  const t = (n.evenement_titre || '').toLowerCase()
  // Départ résidence (tâche quotidienne) : l'admin décide depuis le Tableau de bord (fenêtre
  // « Il part / Il reste » ouverte directement) ; le résident répond depuis son accueil.
  if (t.startsWith('📷 vous scannez')) return '/evenements'   // en premier : le titre contient le nom libre de l'évènement
  if (t.startsWith('🏨 hôtel')) return '/hotels'
  if (t.startsWith('🧳 vous partez')) return '/accueil'
  if (t.startsWith('🧭 sorties en ville')) return '/sorties'
  if (t.includes('sos')) return '/sos'   // carte SOS en direct dans l'appli
  if (t.includes('guest house · warehouse')) { const m = /(ds|da|bc)-0*(\d+)/.exec(t); return m ? `/warehouse?${{ ds: 'demande', da: 'achat', bc: 'commande' }[m[1]]}=${m[2]}` : '/warehouse' }
  if (t.includes('guest house · transfert') || t.includes('guest house · hôtel')) return '/parcours'
  if (t.includes('guest house')) return '/guesthouse'
  if (t.includes('départ résidence') || t.includes('départ prévu')) return '/?departs=1'
  if (t.includes('confirmez-vous votre départ')) return '/accueil'
  if (t.includes('serveur') || t.includes('sauvegarde')) return '/status'
  if (t.includes('plainte') || t.includes('🧹')) return '/plaintes'
  if (t.includes('maintenance') || t.includes('incident') || t.includes('tâche') || t.includes('🔧')) return '/maintenance'
  if (t.includes('demande')) return '/demandes'
  if (t.includes('convoi') || t.includes('départ') || t.includes('mobilit') || t.includes('voyage')) return '/rotations'
  return '/accueil'
}

function NotifPanel({ items, count, onClose, onMarkAll, onRead, navigate }) {
  const [son, setSon] = React.useState(sonNotifActif())
  // Seules les NON LUES sont affichées : « Tout lire » vide la liste. Les lues restent consultables.
  const [voirLues, setVoirLues] = React.useState(false)
  const nonLues = items.filter(n => !n.lu)
  const affichees = voirLues ? items : nonLues
  const nbLues = items.length - nonLues.length
  return (
    <div className="notif-panel" style={{
      position: 'fixed', top: 58, right: 8, width: 350, maxWidth: 'calc(100vw - 16px)',
      background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 16,
      boxShadow: '0 12px 40px rgba(30,58,138,.25)', zIndex: 1000, overflow: 'hidden',
    }}>
      <div style={{ padding: '14px 16px', background: 'var(--rzc-navy)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ color: '#ffffff', fontWeight: 700, fontSize: 15 }}>
          🔔 Notifications {count > 0 && <span style={{ background: '#dc2626', color: '#ffffff', borderRadius: 20, padding: '1px 8px', fontSize: 10, marginLeft: 8 }}>{count}</span>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button title={son ? 'Son activé (cliquer pour couper)' : 'Son coupé (cliquer pour activer)'} onClick={() => { activerSonNotif(!son); setSon(!son) }} style={{ background: 'rgba(255,255,255,.15)', border: 'none', color: '#ffffff', width: 26, height: 26, borderRadius: 8, cursor: 'pointer', fontSize: 13 }}>{son ? '🔊' : '🔇'}</button>
          {count > 0 && <button onClick={onMarkAll} style={{ background: 'rgba(255,255,255,.2)', border: 'none', color: '#ffffff', padding: '3px 10px', borderRadius: 20, cursor: 'pointer', fontSize: 11 }}>✓ Tout lire</button>}
          <button onClick={onClose} style={{ background: 'rgba(255,255,255,.15)', border: 'none', color: '#ffffff', width: 26, height: 26, borderRadius: 8, cursor: 'pointer', fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
        </div>
      </div>
      <div style={{ maxHeight: '55vh', overflowY: 'auto' }}>
        {affichees.length === 0
          ? <div style={{ padding: '28px 16px', textAlign: 'center', color: '#525252' }}>
              <div style={{ fontSize: 40, marginBottom: 8 }}>✅</div>
              {items.length ? 'Tout est lu — aucune nouvelle notification' : 'Aucune notification'}
            </div>
          : affichees.map(n => (
            <div key={n.id}
              onClick={() => { if (!n.lu) onRead?.(n.id); onClose(); navigate(n.source === 'system' ? pageNotif(n) : n.source === 'induction_expiry' ? '/induction' : '/evenements') }}
              style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0', background: n.lu ? '#ffffff' : 'rgba(37,99,235,.04)', cursor: 'pointer', display: 'flex', gap: 12, alignItems: 'flex-start' }}
              onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
              onMouseLeave={e => e.currentTarget.style.background = n.lu ? '#ffffff' : 'rgba(37,99,235,.04)'}>
              <div style={{ fontSize: 22, flexShrink: 0 }}>{n.source === 'system' ? '🔔' : '📅'}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: n.lu ? 500 : 700, fontSize: 13, color: 'var(--rzc-navy)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 2 }}>{n.evenement_titre}</div>
                {n.source === 'system' && n.message && <div style={{ fontSize: 11.5, color: '#334155', marginBottom: 2, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{n.message}</div>}
                {n.evenement_lieu && <div style={{ fontSize: 11, color: '#525252', marginBottom: 1 }}>📍 {n.evenement_lieu}</div>}
                {n.evenement_date && <div style={{ fontSize: 11, color: '#525252' }}>📅 {new Date(n.evenement_date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>}
              </div>
              {!n.lu && <div style={{ width: 9, height: 9, borderRadius: '50%', background: 'var(--rzc-navy)', flexShrink: 0, marginTop: 4 }} />}
            </div>
          ))
        }
        {nbLues > 0 && (
          <button onClick={() => setVoirLues(v => !v)}
            style={{ width: '100%', background: 'none', border: 'none', borderTop: '1px solid #e2e8f0', padding: '10px', color: '#475569', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
            {voirLues ? 'Masquer les notifications lues' : `Voir les notifications déjà lues (${nbLues})`}
          </button>
        )}
      </div>
      <div style={{ padding: '10px 14px', borderTop: '1px solid #e2e8f0', background: '#f8fafc' }}>
        <button onClick={() => { onClose(); navigate('/evenements') }}
          style={{ width: '100%', background: 'var(--rzc-navy)', color: '#ffffff', border: 'none', padding: '9px', borderRadius: 10, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
          Voir tous les événements →
        </button>
      </div>
    </div>
  )
}


function WelcomeToast({ user, roleCustomLabel, onClose }) {
  const role = (user?.is_staff || user?.is_superuser) ? 'admin' : (user?.profile?.role || 'agent')
  const ROLE_ICONS = { admin:'👑', agent:'🏗️', restauration:'🍽️', technicien:'🔧', menage:'🧹' }
  const name = user?.first_name ? `${user.first_name} ${user.last_name}` : user?.username || ''
  return (
    <div style={{
      position: 'fixed', top: 'calc(72px + var(--zone-haut, 0px))', right: 16, zIndex: 9999,
      width: 'min(320px, calc(100vw - 32px))',
      background: '#fff', border: '1px solid #e2e8f0',
      borderLeft: '4px solid #1e3a8a',
      borderRadius: 14, padding: '14px 16px',
      boxShadow: '0 8px 30px rgba(30,58,138,.2)',
      animation: 'fadeIn .3s ease',
      display: 'flex', alignItems: 'flex-start', gap: 12,
    }}>
      <div style={{ fontSize: 32 }}>{ROLE_ICONS[role] || '👤'}</div>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 700, color: 'var(--rzc-navy)', fontSize: 14, marginBottom: 2 }}>
          Bienvenue, {name} 👋
        </div>
        <div style={{ fontSize: 11, color: '#64748b' }}>
          Connecté en tant que <b>{roleCustomLabel || libelleProfil(user, role)}</b> · {new Date().toLocaleDateString('fr-FR', {weekday:'long', day:'numeric', month:'long'})}
        </div>
      </div>
      <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'#94a3b8', fontSize:16, padding:0, flexShrink:0 }}>✕</button>
    </div>
  )
}

// BUG REEL CORRIGE ICI : la carte "Mon départ" (confirmer/reporter son
// propre départ depuis l'app) n'existait que sur Dashboard.jsx - or
// RoleHome() (App.jsx) redirige TOUT utilisateur dont le role est
// agent/restauration/technicien/menage vers /carte, JAMAIS vers Dashboard,
// et aucune autre route n'affiche ce composant. Un résident avec un de ces
// roles (cas d'Edgar : role "agent") ne pouvait donc STRUCTURELLEMENT
// jamais voir ni utiliser cette carte, quel que soit l'etat des donnees
// cote backend (deja verifie correct) - "Edgar ne voit rien" avait donc
// raison depuis le debut, sur TOUTES les iterations precedentes de ce
// correctif cote Dashboard.jsx/backend, qui ne pouvaient mecaniquement
// jamais s'appliquer a lui. Remonte ici, dans Layout (rendu pour TOUTE
// page, tout role), pour que ce genre de role la voie enfin, peu importe
// sur quelle page il atterrit.

// Lieu de descente = une ville de l'itineraire choisi (ItineraireModele,
// editable dans Parametrage), au lieu d'une liste de quartiers d'Abidjan
// figee en dur. Meme regle que ItineraireModele.villes_descente() cote
// serveur : etapes dans l'ordre (hors ville d'origine), destination en
// dernier, sans doublon.
function villesDescente(itin) {
  if (!itin) return []
  const vus = new Set([(itin.origine || '').trim().toLowerCase()])
  const villes = []
  ;[...(itin.etapes || [])].sort((x, y) => x.ordre - y.ordre).map(e => e.ville).concat(itin.destination)
    .forEach(v => {
      v = (v || '').trim()
      if (v && !vus.has(v.toLowerCase())) { villes.push(v); vus.add(v.toLowerCase()) }
    })
  return villes
}

// Itineraire propose par defaut a un resident qui quitte le camp :
// Camp -> Abidjan (meme choix que ItineraireModele.par_defaut_depart_camp).
function itineraireParDefaut(liste) {
  return liste.find(i => /^camp$/i.test(i.origine?.trim()) && /^abidjan$/i.test(i.destination?.trim()))
    || liste.find(i => /camp/i.test(i.origine || ''))
    || liste[0] || null
}

// Entrée de menu active : une entrée avec « ?onglet=… » (ex. Carte SIG de la Guest House) n'est active
// que sur son onglet, et l'entrée de la même page sans paramètre ne l'est alors plus (16/12/2026).
function entreeActive(item, actifRR, location, nav) {
  const [chemin, requete] = (item.to || '').split('?')
  if (requete) return location.pathname === chemin && location.search.includes(requete)
  const autre = nav.some(i => (i.to || '').includes('?') && i.to.split('?')[0] === location.pathname && location.search.includes(i.to.split('?')[1]))
  return actifRR && !autre
}

function MonDepartBanner({ role, isMobile }) {
  const [monDepart, setMonDepart] = useState(null)
  const [busy, setBusy] = useState(false)
  const [date, setDate] = useState('')
  // « Vous revenez quand ? » - obligatoire : bloque les chevauchements et
  // planifie automatiquement le trajet retour X -> Camp ce jour-là.
  const [dateRetour, setDateRetour] = useState('')
  const [itineraires, setItineraires] = useState([])
  const [itineraireId, setItineraireId] = useState('')
  const [destination, setDestination] = useState('')
  // Car du camp ou véhicule personnel - mémorisé sur l'appareil : un
  // résident qui fait ses rotations en voiture le fait en général à chaque fois.
  const [vehiculePerso, setVehiculePerso] = useState(() => { try { return localStorage.getItem('rzc_vehicule_perso') === '1' } catch { return false } })
  const [immatriculation, setImmatriculation] = useState(() => { try { return localStorage.getItem('rzc_immatriculation') || '' } catch { return '' } })

  useEffect(() => {
    // Tout résident (agent, gérant, technicien, HSE... et admin résident) : mon_depart ne renvoie que SON départ
    let cancelled = false
    batiments.monDepart().then(r => { if (!cancelled) setMonDepart(r.data?.depart || null) }).catch(() => {})
    return () => { cancelled = true }
  }, [role])

  // Itineraires proposes au depart : ceux qui partent du camp (un depart
  // de residence part forcement du camp), sinon tous les actifs.
  useEffect(() => {
    if (!monDepart) return
    let cancelled = false
    itinerairesModeles.list().then(r => {
      if (cancelled) return
      const actifs = (r.data?.results || r.data || []).filter(i => i.actif !== false)
      const depuisCamp = actifs.filter(i => /camp/i.test(i.origine || ''))
      const liste = depuisCamp.length ? depuisCamp : actifs
      setItineraires(liste)
      const defaut = itineraireParDefaut(liste)
      if (defaut) {
        setItineraireId(String(defaut.id))
        const villes = villesDescente(defaut)
        setDestination(villes[villes.length - 1] || '')
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [monDepart])

  if (!monDepart) return null

  const itineraire = itineraires.find(i => String(i.id) === itineraireId) || null
  const villes = villesDescente(itineraire)

  const changerItineraire = (id) => {
    setItineraireId(id)
    const v = villesDescente(itineraires.find(i => String(i.id) === id))
    // Garde la ville choisie si le nouvel itineraire y passe aussi, sinon destination finale
    setDestination(d => v.includes(d) ? d : (v[v.length - 1] || ''))
  }

  const confirmer = async () => {
    setBusy(true)
    try {
      await batiments.confirmerDepart(monDepart.batiment_id, {
        action: 'confirme',
        ...(itineraire ? { itineraire_id: itineraire.id } : {}),
        ...(destination ? { destination } : {}),
        vehicule_personnel: vehiculePerso,
        ...(vehiculePerso && immatriculation.trim() ? { immatriculation: immatriculation.trim() } : {}),
        date_retour: dateRetour,
      })
      toast.success(`Bon voyage ! Votre retour au camp est planifié le ${new Date(dateRetour + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}.`, 7000)
      try {
        localStorage.setItem('rzc_vehicule_perso', vehiculePerso ? '1' : '0')
        if (vehiculePerso) localStorage.setItem('rzc_immatriculation', immatriculation.trim())
      } catch {}
      setMonDepart(null)
    } catch (e) { alert(e?.response?.data?.error || 'Erreur') } finally { setBusy(false) }
  }
  const reporter = async () => {
    if (!date) return
    setBusy(true)
    try {
      await batiments.confirmerDepart(monDepart.batiment_id, { action: 'reporte', nouvelle_date: date })
      setMonDepart(null)
    } catch (e) { alert(e?.response?.data?.error || 'Erreur') } finally { setBusy(false) }
  }

  // Sur mobile : chaque controle prend toute la largeur (cibles tactiles
  // de 44px) au lieu d'une ligne de 5 elements qui deborde.
  const mob = isMobile ? { flex: '1 1 100%', minHeight: 44, fontSize: 15 } : {}

  return (
    <div style={{ background: monDepart.en_retard ? '#fef2f2' : '#fffbeb',
      border: `1px solid ${monDepart.en_retard ? '#fecaca' : '#fde68a'}`,
      borderRadius: 10, padding: '10px 14px', margin: isMobile ? '10px 10px 0' : '12px 16px 0',
      display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
      <div style={{ flex: 1, minWidth: 220, fontSize: 13, fontWeight: 600, color: '#0F1A2E' }}>
        {monDepart.en_retard
          ? `🧳 Votre départ était prévu le ${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')} — vous êtes toujours logé, confirmez-vous ?`
          : monDepart.aujourdhui
          ? `🧳 Vous partez aujourd'hui (${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')}) ?`
          : `🧳 Vous partez demain (${new Date(monDepart.date_depart).toLocaleDateString('fr-FR')}) ?`}
      </div>
      <div style={{ display: 'flex', gap: 6, ...(isMobile ? { flex: '1 1 100%' } : {}) }}>
        {[[false, '🚌 Car du camp'], [true, '🚗 Mon véhicule']].map(([perso, l]) => (
          <button key={l} type="button" onClick={() => setVehiculePerso(perso)}
            style={{ flex: 1, border: vehiculePerso === perso ? '2px solid #C9972B' : '1px solid #e2e8f0',
              background: vehiculePerso === perso ? '#FFF8E6' : '#fff', color: '#0F1A2E', borderRadius: 8,
              padding: '6px 10px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', ...mob }}>
            {l}
          </button>
        ))}
      </div>
      {vehiculePerso && (
        <input type="text" value={immatriculation} onChange={e => setImmatriculation(e.target.value)}
          placeholder="Immatriculation (facultatif)"
          style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 8px', fontSize: 12.5, ...mob }} />
      )}
      {itineraires.length > 0 && (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, fontWeight: 700, color: '#5B6472', ...(isMobile ? { flex: '1 1 100%' } : {}) }}>
          Itinéraire
          <select value={itineraireId} onChange={e => changerItineraire(e.target.value)}
            style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 8px', fontSize: 12.5, color: '#0F1A2E', ...mob }}>
            {itineraires.map(i => <option key={i.id} value={String(i.id)}>{i.nom}</option>)}
          </select>
        </label>
      )}
      {villes.length > 0 && (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, fontWeight: 700, color: '#5B6472', ...(isMobile ? { flex: '1 1 100%' } : {}) }}>
          Je descends à
          <select value={destination} onChange={e => setDestination(e.target.value)}
            style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 8px', fontSize: 12.5, color: '#0F1A2E', ...mob }}>
            {villes.map(v => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
      )}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, fontWeight: 700, color: '#5B6472', ...(isMobile ? { flex: '1 1 100%' } : {}) }}>
        Je reviens au camp le *
        <input type="date" value={dateRetour} onChange={e => setDateRetour(e.target.value)}
          min={(() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10) })()}
          style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 8px', fontSize: 12.5, color: '#0F1A2E', ...mob }} />
      </label>
      <button onClick={confirmer} disabled={busy || !dateRetour || (itineraires.length > 0 && !destination)}
        title={!dateRetour ? 'Indiquez d\'abord votre date de retour au camp' : undefined}
        style={{ background: (!dateRetour || busy) ? '#94A3B8' : '#16A34A', color: '#fff', border: 'none', borderRadius: 8, padding: '7px 14px',
          fontSize: 12.5, fontWeight: 700, cursor: busy ? 'wait' : 'pointer', ...mob }}>
        ✅ Je confirme mon départ
      </button>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, fontWeight: 700, color: '#5B6472', ...(isMobile ? { flex: '1 1 100%' } : {}) }}>
        Ou je reste — nouvelle date de départ
        <input type="date" value={date} onChange={e => setDate(e.target.value)}
          style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 8px', fontSize: 12.5, color: '#0F1A2E', ...mob }} />
      </label>
      <button onClick={reporter} disabled={busy || !date}
        style={{ background: (!date || busy) ? '#e2e8f0' : '#0F2A5C', color: '#fff', border: 'none',
          borderRadius: 8, padding: '7px 14px', fontSize: 12.5, fontWeight: 700,
          cursor: (!date || busy) ? 'not-allowed' : 'pointer', ...mob }}>
        📅 Je reste — nouvelle date
      </button>
    </div>
  )
}

export default function Layout() {
  useSessionGuard()
  const { user, logout, logoUrl } = useStore()
  const navigate = useNavigate()
  const location = useLocation()
  const [showWelcome, setShowWelcome] = useState(sessionStorage.getItem("just_logged_in") === "1")
  React.useEffect(() => {
    if (showWelcome) {
      sessionStorage.removeItem("just_logged_in")
      const t = setTimeout(() => setShowWelcome(false), 4000)
      return () => clearTimeout(t)
    }
  }, [showWelcome])
  const [sidebarOpen, setSidebarOpen] = useState(window.innerWidth >= 768)
  const [notifOpen, setNotifOpen] = useState(false)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const { isOffline, syncMsg, retry } = useOffline()
  // Thème forcé en clair : la quasi-totalité des pages est en CSS-in-JS
  // inline avec des fonds clairs codés en dur (#fff, #f8fafc, etc.) sans
  // `color` explicite. Le mode sombre ne couvrait que quelques classes CSS
  // (.card, .table, .badge-*, modals) dans theme.css, alors que `--text`
  // passait à #FAFAFA globalement (héritage CSS normal) -> texte blanc sur
  // fond clair partout ailleurs, et ce dès que l'OS/navigateur préfère le
  // mode sombre (theme 'auto' par défaut, sans action de l'utilisateur).
  // Tant que les pages ne sont pas toutes auditées pour le dark mode, on
  // neutralise le mode sombre pour éviter ce bug d'illisibilité.
  const theme = 'light'
  const notifRef = useRef(null)
  const { count: notifCount, items: notifItems, alertes, marquerToutLu, marquerLue } = useNotifications()
  useEffect(() => { demarrerPulse(); return () => arreterPulse() }, [])
  // Induction du camp OBLIGATOIRE dès le 1er hébergement : tant qu'elle n'est pas signée, retour forcé sur la page d'induction.
  const [inductionRequise, setInductionRequise] = useState(false)
  useEffect(() => {
    if (!user) return
    inductionCamp.statut().then(r => setInductionRequise(!!r.data?.requise)).catch(() => {})
  }, [user?.id, location.pathname])
  useEffect(() => {
    if (inductionRequise && location.pathname !== '/induction-camp') navigate('/induction-camp', { replace: true })
  }, [inductionRequise, location.pathname])
  const isMobile = useIsMobile()
  // Tablette (768–1099 px) : en-tête compact, sinon « Déconnexion » sortait de l'écran (16/12/2026)
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1099px)').matches)
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 1099px)')
    if (!mq) return
    const f = () => setCompact(mq.matches)
    mq.addEventListener?.('change', f)
    return () => mq.removeEventListener?.('change', f)
  }, [])

  // Applique toujours le thème clair, quoi qu'il y ait en localStorage
  // (anciens réglages 'dark'/'auto' d'utilisateurs qui avaient basculé).
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'light')
    try { localStorage.removeItem('theme') } catch {}
  }, [])

  // is_staff/is_superuser (verite Django) prime TOUJOURS sur profile.role
  // (simple champ metier, qui vaut 'agent' par defaut et peut ne jamais
  // avoir ete mis a jour) - un compte reellement admin ne doit jamais
  // pouvoir s'afficher comme 'Agent Terrain' a cause d'un profil oublie.
  const role = getRole(user)
  const isAdmin = isAdminUser(user)
  // Espace affiché : Camp ou Guest House (utils/espace.js). Couleurs de l'en-tête et du menu : index.css [data-espace]
  const choixEspace = useStore(s => s.espace), setEspace = useStore(s => s.setEspace)
  const superAdmin = estSuperAdmin(user)
  const espace = espaceDe(user, choixEspace)
  useEffect(() => {
    document.documentElement.setAttribute('data-espace', espace)
    return () => document.documentElement.removeAttribute('data-espace')
  }, [espace])
  // Une notification ou un lien vers une page de l'autre espace y emmène
  useEffect(() => {
    if (!superAdmin) return
    const dans = e => isPathAllowed(location.pathname, buildNav('admin', true, null, null, e))
    const cible = espaceDeLaPage(location.pathname, espace, dans('camp'), dans('guesthouse'))
    if (cible && cible !== espace) setEspace(cible)
  }, [superAdmin, location.pathname, espace, setEspace])

  // Menu par role configurable depuis Parametrage (sans toucher au code) -
  // repli sur ROLE_NAV code en dur si le role custom est absent/invalide,
  // pour ne jamais casser l'affichage meme en cas de donnee corrompue.
  const [roleMenuOverride, setRoleMenuOverride] = useState(null)
  const [agentMenuOverride, setAgentMenuOverride] = useState(null) // pages « résident » configurées dans Paramétrage
  const [roleCustomLabel, setRoleCustomLabel] = useState(null)
  // Role pour lequel la config Parametrage a fini de charger (succes OU
  // echec) - la garde de routes attend ce signal, sinon un menu custom
  // plus large que le menu par defaut ferait rediriger a tort pendant
  // le chargement.
  const [roleMenuChargePour, setRoleMenuChargePour] = useState(null)
  const userCharge = !!user
  useEffect(() => {
    let annule = false
    if (isAdmin) {
      // Reinitialise tout etat potentiellement fige par un rendu
      // anterieur ou isAdmin etait momentanement faux (ex: user pas
      // encore charge lors d'un changement de page) - un admin ne doit
      // JAMAIS rester coince sur un libelle/menu de role errone.
      setRoleMenuOverride(null); setRoleCustomLabel(null)
      return
    }
    if (!userCharge) return
    setRoleMenuOverride(null); setRoleCustomLabel(null)
    rolesAPI.listCached().then(r => {
      // 'annule' capture l'etat isAdmin du moment ou CETTE requete a ete
      // lancee - si isAdmin est repasse a true entre-temps (ex: user
      // charge juste apres un premier rendu ou il etait encore absent),
      // cette reponse tardive ne doit PLUS pouvoir ecraser le reset fait
      // ci-dessus : sans cette garde, une reponse en retard restaure
      // silencieusement un libelle de role errone pour un admin.
      if (annule) return
      const liste = r.data?.results || r.data || []
      const roleCustom = liste.find(x => x.code === role)
      if (roleCustom?.menu_pages?.length) setRoleMenuOverride(roleCustom.menu_pages)
      const agentCustom = liste.find(x => x.code === 'agent')
      if (agentCustom?.menu_pages?.length) setAgentMenuOverride(agentCustom.menu_pages)
      if (roleCustom?.label) setRoleCustomLabel(roleCustom.label)
    }).catch(() => {}).finally(() => { if (!annule) setRoleMenuChargePour(role) })
    return () => { annule = true }
  }, [isAdmin, role, userCharge])

  // Conducteur d'un convoi (hier -> demain) : "Ma conduite" en tête de son
  // menu, quel que soit son rôle - c'est là qu'il clique sur PARTIR.
  const [estConducteur, setEstConducteur] = useState(false)
  useEffect(() => {
    if (!userCharge || isAdmin) return
    suiviConvois.mesConvois().then(r => setEstConducteur((r.data || []).length > 0)).catch(() => {})
  }, [userCharge, isAdmin])

  const navRole = buildNav(role, isAdmin, roleMenuOverride, agentMenuOverride, espace)
    .filter(i => (i.to === '/warehouse' ? droitsWarehouse(user).size : i.to !== '/guesthouse' || accesGuestHouse(user)))
  const navAvecConduite = estConducteur && !navRole.some(i => i.to === '/conduite')
    ? [{ to:'/conduite', label:'🚐 Ma conduite' }, ...navRole]
    : navRole
  // Espace personnel en tête du menu de tout non-admin, et « Mon bar »
  // (même si le menu configuré dans Paramétrage ne le liste pas)
  // Pages personnelles toujours présentes pour un résident, même si le menu
  // configuré dans Paramétrage ne les liste pas : son bar, ses inductions.
  const PERSO = [{ to:'/boutique', label:'🍹 Mon bar' }, { to:'/induction-camp', label:'🏕️ Induction Camp' }, { to:'/induction', label:'🎓 Mon induction QHSE' }]
  // Admin Guest House (16/12/2026) : menu d'administrateur, sans pages de résident ni « 🏠 Accueil » agent
  const adminGH = role === 'admin_guesthouse'
  const navAvecBar = isAdmin || adminGH
    ? navAvecConduite
    : [...navAvecConduite, ...PERSO.filter(x => !navAvecConduite.some(i => i.to === x.to))]
  // Sorties en ville : expatriés et personnes logées à la Guest House (droit renvoyé par le serveur), Admin GH et
  // Super Admin dans l'espace Guest House, juste après SOS
  const sorties = user?.profile?.acces_sorties && (!isAdmin || espace === 'guesthouse') ? { to:'/sorties', label:'🧭 Sorties en ville' } : null
  // Assistant du warehouse (fonctions données dans Paramétrage) : la page s'ajoute à son menu habituel
  const depot = !accesGuestHouse(user) && droitsWarehouse(user).size && !navAvecBar.some(i => i.to === '/warehouse') ? { to:'/warehouse', label:'🏬 Warehouse Guest House' } : null
  const ajouts = [sorties, depot].filter(Boolean)
  const avecSorties = !ajouts.length ? navAvecBar : (n => (n < 0 ? [...ajouts, ...navAvecBar] : [...navAvecBar.slice(0, n + 1), ...ajouts, ...navAvecBar.slice(n + 1)]))(navAvecBar.findIndex(i => i.to === '/sos'))
  const nav = isAdmin || adminGH || avecSorties.some(i => i.to === '/accueil')
    ? avecSorties
    : [{ to:'/accueil', label:'🏠 Accueil', exact:true }, ...avecSorties]

  // Separation admin / utilisateur : avant, seul le MENU differait selon
  // le role - n'importe quel utilisateur pouvait ouvrir /parametrage,
  // /personnel, /audit... en tapant l'URL (ou via la recherche globale).
  // Un non-admin est maintenant renvoye vers sa page d'accueil s'il ouvre
  // une page absente de son menu. (Rappel : la vraie protection des
  // DONNEES reste cote API Django - ceci protege l'interface.)
  // N'attend la config Paramétrage QUE si la page n'est pas déjà autorisée
  // par le menu connu : avant, chaque ouverture de l'app attendait un
  // aller-retour réseau de plus (/api/roles/) avant d'afficher quoi que ce
  // soit - sensible en 3G au camp.
  const pageAutorisee = isAdmin || isPathAllowed(location.pathname, nav)
  const accesPret = !!user && (isAdmin || pageAutorisee || roleMenuChargePour === role)

  // Code des pages du menu téléchargé en arrière-plan une fois l'app au
  // repos : changer de page n'attend plus ce téléchargement (cf. prechargement.js)
  useEffect(() => {
    if (!accesPret) return
    prechargerPages(['/accueil', '/mon-compte', ...nav.filter(i => i.to).map(i => i.to)],
      { gestionBar: isAdmin || role === 'boutique' })
  }, [accesPret])

  // Groupes de menu réductibles — mémorisés localement, avec ouverture
  // automatique du groupe contenant la page active pour ne jamais perdre
  // de vue où l'on se trouve.
  const [collapsedGroups, setCollapsedGroups] = useState(() => {
    try { return JSON.parse(localStorage.getItem('rzc_collapsed_groups') || '{}') } catch { return {} }
  })
  useEffect(() => {
    localStorage.setItem('rzc_collapsed_groups', JSON.stringify(collapsedGroups))
  }, [collapsedGroups])
  const toggleGroup = (name) => setCollapsedGroups(prev => ({ ...prev, [name]: !prev[name] }))

  // Groupe contenant la page active — toujours visible même s'il était replié
  const activeGroup = (() => {
    let current = null
    for (const item of nav) {
      if (item.group) { current = item.group; continue }
      if (item.to === location.pathname || (item.exact ? item.to === location.pathname : location.pathname.startsWith(item.to) && item.to !== '/')) {
        return current
      }
    }
    return null
  })()

  useEffect(() => {
    if (window.innerWidth < 768) { setSidebarOpen(false) }
    setNotifOpen(false)
  }, [location.pathname])

  // Bloque le défilement de la page derrière le menu mobile — sans ça, un
  // geste de scroll qui commence sur le menu peut "traverser" et faire
  // défiler <main> en dessous, ce qui donnait l'impression d'un menu qui
  // scrolle bizarrement et rendait les taps sur les groupes peu fiables
  // (le navigateur interprète parfois le tap comme un scroll raté).
  useEffect(() => {
    if (isMobile && sidebarOpen) {
      const prev = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => { document.body.style.overflow = prev }
    }
  }, [isMobile, sidebarOpen])

  useEffect(() => {
    const h = (e) => { if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100dvh', overflow: 'hidden', overflowX: 'hidden', maxWidth: '100vw', background: 'var(--rzc-fond-app, #f1f5f9)', colorScheme: theme === 'dark' ? 'dark' : 'light' }}>
      {/* Bannière offline */}
      {isOffline && (
        <div style={{background:'#f59e0b',color:'#1c1917',padding:'8px 16px',
          textAlign:'center',fontSize:13,fontWeight:700,zIndex:9999,
          display:'flex',alignItems:'center',justifyContent:'center',gap:10}}>
          📵 Vous êtes hors ligne — Les modifications seront synchronisées au retour de la connexion
          <button onClick={retry} style={{background:'rgba(0,0,0,.15)',border:'none',color:'#1c1917',
            padding:'3px 10px',borderRadius:6,cursor:'pointer',fontSize:12,fontWeight:700}}>
            🔄 Réessayer
          </button>
        </div>
      )}
      {syncMsg && !isOffline && (
        <div style={{background: syncMsg.startsWith('✅') ? '#16a34a' : '#f59e0b',
          color:'#fff',padding:'8px 16px',textAlign:'center',fontSize:13,fontWeight:700,zIndex:9999}}>
          {syncMsg}
        </div>
      )}
      <style>{`
        @keyframes fadeIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
        @keyframes slideUp{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)}}
        *{-webkit-font-smoothing:antialiased;box-sizing:border-box}
      `}</style>

      {isMobile ? (<>
        <MobileHeader user={user} logoUrl={logoUrl} nav={nav} espace={espace}
          notifRef={notifRef} notifOpen={notifOpen} onNotif={() => setNotifOpen(o => !o)} notifCount={notifCount}
          notifPanel={notifOpen && <NotifPanel items={notifItems} count={notifCount} onClose={() => setNotifOpen(false)} onMarkAll={() => marquerToutLu()} onRead={marquerLue} navigate={navigate} />}
          searchOpen={mobileSearchOpen} onSearch={() => setMobileSearchOpen(o => !o)}
          onMenu={() => setSidebarOpen(true)} />
        {showWelcome && <WelcomeToast user={user} roleCustomLabel={roleCustomLabel} onClose={() => setShowWelcome(false)} />}
      </>) : (
      <header className="entete-app" style={{
        height: 56,
        background: 'var(--rzc-navy-dark)',
        borderBottom: '3px solid var(--rzc-ore-gold)',
        display: 'flex', alignItems: 'center',
        padding: '0 16px', gap: isMobile ? 6 : 12,
        flexShrink: 0, zIndex: 500,
        boxShadow: '0 1px 0 rgba(255,212,0,.15)',
        overflow: 'hidden', maxWidth: '100vw',
      }}>
        <button onClick={() => setSidebarOpen(o => !o)}
          style={{ background: 'transparent', border: 'none', color: '#F5F5F5', width: 36, height: 36, borderRadius: 6, cursor: 'pointer', fontSize: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'background-color 150ms ease-out, color 150ms ease-out, border-color 150ms ease-out, box-shadow 150ms ease-out, opacity 150ms ease-out, transform 150ms ease-out' }}
          onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,.08)'}
          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
          {sidebarOpen ? '✕' : '☰'}
        </button>

        <div style={{ background: '#fff', borderRadius: 6, padding: '5px 10px', flexShrink: 0, height: 36, display: 'flex', alignItems: 'center' }}>
          <img src={logoUrl || "/roxgold-logo.png"} alt="Logo" style={{ height: 26, objectFit: "contain", display: 'block' }}/>
        </div>

        {!isMobile && !compact && (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: '#A3A3A3', letterSpacing: '0.08em', textTransform: 'uppercase', flexShrink: 0 }}>
          {espace === 'guesthouse' ? <><span style={{ color: '#fff' }}>GUEST HOUSE</span> <span style={{ color: 'var(--rzc-bright-gold)' }}>EXPATRIÉS</span></>
            : <>RÉSIDENCE <span style={{ color: 'var(--rzc-bright-gold)' }}>ROXGOLD SANGO</span></>}
        </div>
        )}
        {superAdmin && <ChoixEspace />}

        {/* ── Recherche globale ── */}
        {!isMobile && <div style={{ flex: 1, display: 'flex', justifyContent: 'center' }}><GlobalSearch /></div>}
        {isMobile && <div style={{ flex: 1 }} />}

        {isMobile && (
          <button onClick={() => setMobileSearchOpen(o => !o)}
            style={{ background: mobileSearchOpen ? 'rgba(255,255,255,.15)' : 'transparent', border: 'none', color: '#F5F5F5', width: 36, height: 36, borderRadius: 6, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0, transition: 'background-color 150ms ease-out, color 150ms ease-out, border-color 150ms ease-out, box-shadow 150ms ease-out, opacity 150ms ease-out, transform 150ms ease-out' }}>
            🔍
          </button>
        )}

        {alertes.length > 0 && !isMobile && (
          <div style={{ background: 'rgba(220,38,38,.18)', border: '1px solid rgba(220,38,38,.35)', borderRadius: 6, padding: '5px 10px', fontSize: 11, color: '#fca5a5', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: 0, fontWeight: 600 }}>
            ⚠️ {alertes[0]?.message}
          </div>
        )}

          {!isMobile && <ChoixLangue sombre />}
          <div ref={notifRef} style={{ position: 'relative', flexShrink: 0 }}>
          <button onClick={() => setNotifOpen(o => !o)}
            style={{ background: notifOpen ? 'rgba(255,255,255,.15)' : 'transparent', border: 'none', color: notifOpen ? '#fff' : '#CBD5E1', width: 36, height: 36, borderRadius: 6, cursor: 'pointer', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, transition: 'background-color 150ms ease-out, color 150ms ease-out, border-color 150ms ease-out, box-shadow 150ms ease-out, opacity 150ms ease-out, transform 150ms ease-out' }}
            onMouseEnter={e => { if (!notifOpen) { e.currentTarget.style.background = 'rgba(255,255,255,.08)'; e.currentTarget.style.color = '#fff' } }}
            onMouseLeave={e => { if (!notifOpen) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#CBD5E1' } }}>
            🔔
            {notifCount > 0 && (
              <span style={{ position: 'absolute', top: 4, right: 4, background: 'var(--rzc-bright-gold)', color: 'var(--rzc-navy-dark)', borderRadius: '50%', width: 16, height: 16, fontSize: 9, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid var(--rzc-navy-dark)' }}>
                {notifCount > 9 ? '9+' : notifCount}
              </span>
            )}
          </button>
    {showWelcome && <WelcomeToast user={user} roleCustomLabel={roleCustomLabel} onClose={() => setShowWelcome(false)} />}
      {notifOpen && <NotifPanel items={notifItems} count={notifCount} onClose={() => setNotifOpen(false)} onMarkAll={() => marquerToutLu()} onRead={marquerLue} navigate={navigate} />}
        </div>

        <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, padding: isMobile ? 3 : '3px 10px 3px 3px', background: 'rgba(255,255,255,.06)', borderRadius: 99, cursor: 'pointer', transition: 'background-color 150ms ease-out, color 150ms ease-out, border-color 150ms ease-out, box-shadow 150ms ease-out, opacity 150ms ease-out, transform 150ms ease-out' }}
          onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,.12)'}
          onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,255,255,.06)'}
          title={`${user?.first_name||''} ${user?.last_name||''} — ${roleCustomLabel || libelleProfil(user, role)}`}>
          <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--rzc-bright-gold)', color: 'var(--rzc-navy-dark)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 11 }}>
            {(user?.first_name?.[0] || user?.username?.[0] || 'U').toUpperCase()}{(user?.last_name?.[0] || '').toUpperCase()}
          </div>
          {!isMobile && !(compact && superAdmin) && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
            <span style={{ color: '#F1F5F9', fontSize: 12, fontWeight: 600, lineHeight: 1.2, maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {(user?.first_name && user?.last_name) ? `${user.first_name}` : user?.username || ''}
            </span>
            <span style={{ color: 'var(--rzc-bright-gold)', fontSize: 9, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              {roleCustomLabel || libelleProfil(user, role)}
            </span>
          </div>
          )}
        </div>

        <button onClick={() => { logout(); navigate('/login') }}
          style={{ background: 'transparent', border: '1px solid rgba(255,255,255,.15)', color: '#CBD5E1', padding: isMobile ? '6px 8px' : '6px 10px', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 600, flexShrink: 0, transition: 'background-color 150ms ease-out, color 150ms ease-out, border-color 150ms ease-out, box-shadow 150ms ease-out, opacity 150ms ease-out, transform 150ms ease-out' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,.08)'; e.currentTarget.style.color = '#fff'; e.currentTarget.style.borderColor = 'rgba(255,255,255,.3)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#CBD5E1'; e.currentTarget.style.borderColor = 'rgba(255,255,255,.15)' }}
          title="Déconnexion" aria-label="Déconnexion">
          {isMobile || compact ? '⎋' : '⎋ Déconnexion'}
        </button>

      </header>
      )}

      {isMobile && mobileSearchOpen && (
        <div className="mh-recherche">
          <GlobalSearch onNavigate={() => setMobileSearchOpen(false)} />
        </div>
      )}

      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        {/* Backdrop mobile */}
        {isMobile && (
          <MobileDrawer open={sidebarOpen} onClose={() => setSidebarOpen(false)} user={user}
            roleLabel={roleCustomLabel || libelleProfil(user, role)} nav={nav}
            choixEspace={superAdmin && <ChoixEspace large onChange={() => setSidebarOpen(false)} />}
            onCompte={() => { setSidebarOpen(false); navigate('/mon-compte') }}
            onLogout={() => { logout(); navigate('/login') }} />
        )}

        {!isMobile && (
        <nav className="menu-app" style={{
            width: isMobile ? 'min(300px, 86vw)' : 240,
            background: 'var(--rzc-navy-dark)',
            borderRight: 'none',
            overflowY: 'auto',
            overflowX: 'hidden',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            transition: 'transform 0.25s ease',
            ...(isMobile ? {
              position: 'fixed',
              top: 56,
              left: 0,
              bottom: 0,
              zIndex: 95,
              boxShadow: '4px 0 20px rgba(0,0,0,.25)',
              transform: sidebarOpen ? 'translateX(0)' : 'translateX(-100%)',
              pointerEvents: sidebarOpen ? 'auto' : 'none',
            } : {}),
          }}>
            {isMobile && (
              <div style={{ padding: '14px 14px 12px', borderBottom: '1px solid rgba(255,255,255,.08)', display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--rzc-bright-gold)', color: 'var(--rzc-navy-dark)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 13, flexShrink: 0 }}>
                  {(user?.first_name?.[0] || user?.username?.[0] || 'U').toUpperCase()}{(user?.last_name?.[0] || '').toUpperCase()}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: '#F1F5F9', fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {(user?.first_name && user?.last_name) ? `${user.first_name} ${user.last_name}` : user?.username || ''}
                  </div>
                  <div style={{ color: 'var(--rzc-bright-gold)', fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    {roleCustomLabel || libelleProfil(user, role)}
                  </div>
                </div>
                <button onClick={() => setSidebarOpen(false)} aria-label="Fermer le menu"
                  style={{ background: 'rgba(255,255,255,.08)', border: 'none', color: '#F1F5F9', width: 30, height: 30, borderRadius: 8, cursor: 'pointer', fontSize: 15, flexShrink: 0 }}>
                  ✕
                </button>
              </div>
            )}
            <div style={{ padding: '12px 14px', borderBottom: '1px solid rgba(255,255,255,.08)' }}>
              <div style={{ fontSize: 10, color: 'var(--titre-menu, #8A8A8A)', fontFamily: 'var(--font-mono)', letterSpacing: 1, textTransform: 'uppercase', fontWeight: 700 }}>
                Navigation
              </div>
              <div style={{ fontSize: 9.5, color: 'var(--titre-menu, #64748B)', fontFamily: 'var(--font-mono)', marginTop: 3 }}>build {typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev'}</div>
            </div>
            <div style={{ padding: 8, paddingBottom: isMobile ? 'calc(100px + var(--zone-bas))' : 8, flex: 1 }}>
              {(() => {
                let currentGroup = null
                return nav.map((item, i) => {
                  if (item.group) {
                    currentGroup = item.group
                    // Sur mobile, les groupes restent toujours dépliés — le
                    // toggle plier/déplier était peu fiable au tap (confondu
                    // avec un scroll) et donnait l'impression que certains
                    // groupes "refusaient" de s'ouvrir. Sur desktop (souris),
                    // le pli reste disponible, ça fonctionne bien là.
                    const isCollapsed = !isMobile && !!collapsedGroups[item.group] && item.group !== activeGroup
                    return (
                      <div key={`g${i}`} style={{ margin: i===0 ? '8px 8px 4px' : '18px 8px 4px' }}>
                        <div onClick={isMobile ? undefined : () => toggleGroup(item.group)} style={{
                          fontSize:10, fontWeight:800, letterSpacing:1.5,
                          textTransform:'uppercase', color:'var(--titre-menu, #64748b)', cursor: isMobile ? 'default' : 'pointer',
                          padding:'4px 10px', display:'flex', alignItems:'center', gap:6, justifyContent:'space-between',
                          borderBottom:'1px solid var(--filet-menu, rgba(240,165,0,.25))', paddingBottom:6,
                        }}>
                          <span style={{display:'flex', alignItems:'center', gap:6}}>
                            <span style={{display:'inline-block',width:3,height:10,
                              background:'var(--accent-menu, #f0a500)',borderRadius:99}}/>
                            {item.group}
                          </span>
                          {!isMobile && (
                            <span style={{fontSize:9, transition:'transform .15s', transform: isCollapsed ? 'rotate(-90deg)' : 'none'}}>▼</span>
                          )}
                        </div>
                      </div>
                    )
                  }
                  const isCollapsed = !isMobile && !!collapsedGroups[currentGroup] && currentGroup !== activeGroup
                  if (isCollapsed) return null
                  return (
                    <NavLink key={item.to} to={item.to} end={item.exact}
                      style={({ isActive: actifRR }) => { const isActive = entreeActive(item, actifRR, location, nav); return {
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: isMobile ? '12px 12px 12px 16px' : '9px 12px 9px 16px',
                        margin: '1px 8px',
                        borderRadius: 9,
                        textDecoration: 'none',
                        fontSize: isMobile ? 14 : 13,
                        fontWeight: isActive ? 700 : 400,
                        background: isActive ? 'var(--fond-actif, rgba(240,165,0,.18))' : 'transparent',
                        color: isActive ? '#ffffff' : 'var(--texte-menu, #94a3b8)',
                        borderLeft: isActive ? '3px solid var(--accent-menu, #f0a500)' : '3px solid transparent',
                        transition: 'background-color .15s ease-out, color .15s ease-out, border-color .15s ease-out, box-shadow .15s ease-out, opacity .15s ease-out, transform .15s ease-out',
                      } }}>
                      {item.label}
                    </NavLink>
                  )
                })
              })()}
            </div>
          </nav>
        )}

        <main className="main-scroll" style={{ flex:1, minWidth:0, background: 'var(--rzc-fond-app, #f1f5f9)', overflowY:'auto', paddingBottom: isMobile ? 'calc(100px + var(--zone-bas))' : 0 }}>
            {/* Sur l'accueil résident, la bannière est placée sous le hero (par l'écran lui-même) */}
            {isMobile && superAdmin && location.pathname === '/' && <div className="bande-espace"><ChoixEspace large /></div>}
            {location.pathname !== '/accueil' && <MonDepartBanner role={role} isMobile={isMobile} />}
            {!accesPret
              ? <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>⏳ Chargement...</div>
              : pageAutorisee
              ? <Outlet key={espace} context={{ nav, banniereDepart: <MonDepartBanner role={role} isMobile={isMobile} /> }} />
              : <Navigate to={homePathFor(nav)} replace />}
          </main>
      </div>
      {/* Rendu via portail dans <body> : la barre est en position:fixed, donc elle doit
          échapper à TOUT ancêtre qui établirait un containing block différent du viewport
          (transform/filter/backdrop-filter/overflow:hidden sur un conteneur en 100dvh comme
          ci-dessus) — sinon elle peut se retrouver clipée/masquée selon le navigateur mobile,
          ce qui masquait la barre (et ce qu'elle devait montrer) chez l'utilisateur. */}
      {isMobile && createPortal(
        <BottomTabBar isAdmin={isAdmin && espace === 'camp'} role={espace === 'guesthouse' ? 'admin_guesthouse' : role} nav={nav} menuOpen={sidebarOpen} onOpenMenu={() => setSidebarOpen(true)} />,
        document.body
      )}
      <ConfirmDialogContainer />
    </div>
  )
}
