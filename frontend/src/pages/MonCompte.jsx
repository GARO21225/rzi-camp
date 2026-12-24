import React, { useState, useEffect } from 'react'
import { useStore } from '../store'
import { password as pwdAPI, personnel as personnelAPI } from '../api'
import ChoixLangue from '../components/ChoixLangue'
import { biometrie, authentifier, verrouActive, activerVerrou, vibrer } from '../utils/natif'
import { activerPushNatif, journalPush, LIBELLES_PUSH, pushNatifSupporte } from '../utils/pushNatif'
import { etatNotifications, ouvrir, problemes, estXiaomi } from '../utils/reglagesNotif'
import { pushAPI } from '../api'
import { journalMaj, LIBELLES_MAJ, VERSION_INTERFACE, verifierMiseAJour, appliquerMaintenant } from '../utils/miseAJourAppli'
import DonnerAvis from '../components/DonnerAvis'

// ─── Config rôles ────────────────────────────────────────────────
const ROLES = {
  admin:        { icon:'👑', label:'Administrateur',   gradient:'linear-gradient(135deg,#1e3a8a,#2563eb)', color:'var(--rzc-navy)' },
  agent:        { icon:'🏗️',  label:'Agent Terrain',    gradient:'linear-gradient(135deg,#92400e,#d97706)', color:'#92400e' },
  restauration: { icon:'🍽️', label:'Restaurant',       gradient:'linear-gradient(135deg,#6b21a8,#9333ea)', color:'#6b21a8' },
  technicien:   { icon:'🔧', label:'Technicien',        gradient:'linear-gradient(135deg,#14532d,#16a34a)', color:'#14532d' },
  menage:       { icon:'🧹', label:'Service Ménage',    gradient:'linear-gradient(135deg,#713f12,#ca8a04)', color:'#713f12' },
}

// ─── Indicateur force mot de passe ───────────────────────────────
function calcStrength(pwd) {
  let s = 0
  if (pwd.length >= 6)  s++
  if (pwd.length >= 10) s++
  if (/[A-Z]/.test(pwd)) s++
  if (/[0-9]/.test(pwd))  s++
  if (/[^A-Za-z0-9]/.test(pwd)) s++
  return s
}
const STRENGTH = [
  null,
  { label:'Très faible', color:'#dc2626', emoji:'😟' },
  { label:'Faible',      color:'#f97316', emoji:'😕' },
  { label:'Moyen',       color:'#eab308', emoji:'😐' },
  { label:'Bon',         color:'#22c55e', emoji:'😊' },
  { label:'Excellent',   color:'#16a34a', emoji:'💪' },
]

// ─── Champ mot de passe avec œil ─────────────────────────────────
function PwdField({ label, value, onChange, onEnter }) {
  const [show, setShow] = useState(false)
  return (
    <div style={{ marginBottom:16 }}>
      <label style={{ display:'block', fontSize:11, fontWeight:700, color:'var(--rzc-text-3)', textTransform:'uppercase', letterSpacing:.5, marginBottom:6 }}>
        {label}
      </label>
      <div style={{ position:'relative' }}>
        <input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={e => onChange(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && onEnter?.()}
          style={{ width:'100%', border:'2px solid #e2e8f0', borderRadius:10, padding:'11px 44px 11px 14px', fontSize:15, outline:'none', fontFamily:'inherit', boxSizing:'border-box', background:'var(--rzc-white)', color:'#1e293b', transition:'border-color .15s' }}
          onFocus={e => e.target.style.borderColor = 'var(--rzc-blue)'}
          onBlur={e => e.target.style.borderColor = 'var(--rzc-border-light)'}
        />
        <button type="button" onClick={() => setShow(s => !s)}
          style={{ position:'absolute', right:12, top:'50%', transform:'translateY(-50%)', background:'none', border:'none', cursor:'pointer', fontSize:18, color:'var(--rzc-text-4)', padding:0, lineHeight:1 }}>
          {show ? '🙈' : '👁️'}
        </button>
      </div>
    </div>
  )
}

// ─── Composant principal ──────────────────────────────────────────
// Mise à jour automatique de l'interface (appli installée) : version qui tourne, version du serveur,
// étape atteinte ; « Vérifier » et « Installer maintenant ».
function CarteMiseAJour() {
  const [, maj] = useState(0)
  useEffect(() => { const id = setInterval(() => maj(n => n + 1), 700); return () => clearInterval(id) }, [])
  if (!pushNatifSupporte()) return null
  const v = x => x ? `${x.slice(6, 8)}/${x.slice(4, 6)} ${x.slice(8, 10)}:${x.slice(10, 12)}` : '—'
  return (
    <div style={{ background:'var(--rzc-white)', border:'1px solid #e2e8f0', borderRadius:16, padding:'16px 20px', marginBottom:14, boxShadow:'0 2px 12px rgba(30,58,138,.07)' }}>
      <div style={{ fontWeight:700, fontSize:15, color:'var(--rzc-navy)', marginBottom:6 }}>🔄 Mise à jour de l&apos;appli</div>
      <div style={{ fontSize:12.5, color:'var(--rzc-text-3)' }}>Version installée : <b>{v(String(VERSION_INTERFACE))}</b> · sur le serveur : <b>{v(journalMaj.serveur)}</b></div>
      <div style={{ fontSize:13, fontWeight:600, marginTop:6, color: journalMaj.etape === 'erreur' ? '#991b1b' : '#334155' }}>
        {LIBELLES_MAJ[journalMaj.etape] || journalMaj.etape}{journalMaj.date ? ` (${journalMaj.date})` : ''}
      </div>
      {journalMaj.detail && <div style={{ fontSize:11.5, color:'var(--rzc-text-3)', marginTop:4, wordBreak:'break-word' }}>Détail : {journalMaj.detail}</div>}
      <div style={{ display:'flex', gap:8, marginTop:12, flexWrap:'wrap' }}>
        <button onClick={() => verifierMiseAJour(undefined, { force: true })} style={{ background:'#0f2a5c', color:'#fff', border:'none', borderRadius:10, padding:'9px 14px', fontWeight:700, fontSize:13, cursor:'pointer' }}>🔍 Vérifier</button>
        {journalMaj.etape === 'prete' && <button onClick={() => appliquerMaintenant()} style={{ background:'#16a34a', color:'#fff', border:'none', borderRadius:10, padding:'9px 14px', fontWeight:700, fontSize:13, cursor:'pointer' }}>⬇️ Installer maintenant</button>}
      </div>
    </div>
  )
}

// Diagnostic des notifications (appli installée) : dit à quelle étape l'inscription s'arrête,
// relance l'inscription et envoie une notification de test.
function CarteNotifications() {
  const [etape, setEtape] = useState(journalPush.etape)
  const [detail, setDetail] = useState(journalPush.detail)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    const id = setInterval(() => { setEtape(journalPush.etape); setDetail(journalPush.detail) }, 700)
    return () => clearInterval(id)
  }, [])
  const relancer = () => { setMsg(''); activerPushNatif().catch(e => setMsg(e?.message || 'Erreur')) }
  const tester = () => pushAPI.test()
    .then(() => setMsg('Test envoyé : fermez l\'appli, la notification doit arriver dans les secondes qui suivent.'))
    .catch(e => setMsg(e?.response?.data?.error || 'Aucun appareil inscrit pour ce compte.'))
  if (!pushNatifSupporte()) return null
  const ok = etape === 'inscrit'
  return (
    <div style={{ background:'var(--rzc-white)', border:`1px solid ${ok ? '#86efac' : '#e2e8f0'}`, borderRadius:16, padding:'16px 20px', marginBottom:14, boxShadow:'0 2px 12px rgba(30,58,138,.07)' }}>
      <div style={{ fontWeight:700, fontSize:15, color:'var(--rzc-navy)', marginBottom:6 }}>🔔 Notifications du téléphone</div>
      <div style={{ fontSize:13, fontWeight:600, color: ok ? '#166534' : '#92400e' }}>{LIBELLES_PUSH[etape] || etape}</div>
      {detail && <div style={{ fontSize:11.5, color:'var(--rzc-text-3)', marginTop:4, wordBreak:'break-word' }}>Détail : {detail}</div>}
      <div style={{ display:'flex', gap:8, marginTop:12, flexWrap:'wrap' }}>
        <button onClick={relancer} style={{ background:'#0f2a5c', color:'#fff', border:'none', borderRadius:10, padding:'9px 14px', fontWeight:700, fontSize:13, cursor:'pointer' }}>🔄 Réessayer l&apos;inscription</button>
        <button onClick={tester} style={{ background:'#f0a500', color:'#000', border:'none', borderRadius:10, padding:'9px 14px', fontWeight:700, fontSize:13, cursor:'pointer' }}>📨 Envoyer un test</button>
      </div>
      {msg && <div style={{ fontSize:12.5, color:'var(--rzc-text-3)', marginTop:8 }}>{msg}</div>}
      <ReglagesTelephone />
    </div>
  )
}

// Bannière, son, vibration : réglés par le TÉLÉPHONE, pas par l'appli. Contrôle + accès direct
// aux bons écrans des Paramètres (APK 1.5.0+), sinon marche à suivre à la main.
const btnReglage = { background:'#fff', color:'#0f2a5c', border:'1.5px solid #0f2a5c', borderRadius:10, padding:'8px 12px', fontWeight:700, fontSize:12.5, cursor:'pointer' }
function ReglagesTelephone() {
  const [e, setE] = useState(undefined)
  const lire = () => etatNotifications().then(setE)
  useEffect(() => {
    lire()
    const auRetour = () => { if (document.visibilityState === 'visible') lire() }   // retour des Paramètres
    document.addEventListener('visibilitychange', auRetour)
    return () => document.removeEventListener('visibilitychange', auRetour)
  }, [])
  if (e === undefined) return null
  const pbs = problemes(e)
  const xiaomi = e ? estXiaomi(e) : /xiaomi|redmi|poco|miui/i.test(navigator.userAgent)
  return (
    <div style={{ marginTop:14, paddingTop:12, borderTop:'1px solid #e2e8f0' }}>
      <div style={{ fontWeight:700, fontSize:13.5, color:'var(--rzc-navy)', marginBottom:6 }}>📳 Bannière, son et vibration</div>
      {e && pbs.length === 0 && <div style={{ fontSize:12.5, fontWeight:700, color:'#166534' }}>✅ Réglages du téléphone corrects.</div>}
      {pbs.map((p, i) => (
        <div key={i} style={{ fontSize:12.5, fontWeight:700, color:'#991b1b', display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', marginBottom:6 }}>
          ⚠️ {p.texte}
          {p.action && <button style={btnReglage} onClick={() => ouvrir(p.action, p.canal)}>Corriger</button>}
        </div>
      ))}
      {(xiaomi || !e) && (
        <div style={{ fontSize:12.5, color:'var(--rzc-text-3)', lineHeight:1.55, marginTop:4 }}>
          {xiaomi ? <b>Téléphone Xiaomi / Redmi : </b> : <b>Si les notifications arrivent sans bannière ni son : </b>}
          Paramètres → Notifications → <b>SiteLife</b> : activer <b>Notifications flottantes</b>, <b>Écran de verrouillage</b>, <b>Son</b> et <b>Vibreur</b>
          (pour « Alertes SiteLife » et « Notifications SiteLife »). Puis Paramètres → Applications → SiteLife : <b>Démarrage automatique</b> activé
          et <b>Économiseur de batterie : Pas de restrictions</b>. Le mode « Ne pas déranger » coupe aussi son et bannière.
        </div>
      )}
      {e && (
        <div style={{ display:'flex', gap:8, marginTop:10, flexWrap:'wrap' }}>
          <button style={btnReglage} onClick={() => ouvrir('notifications')}>🔔 Réglages des notifications</button>
          <button style={btnReglage} onClick={() => ouvrir('demarrage')}>🚀 Démarrage automatique</button>
          <button style={btnReglage} onClick={() => ouvrir('batterie')}>🔋 Batterie</button>
        </div>
      )}
    </div>
  )
}

export default function MonCompte() {
  const { user, logout } = useStore()
  const role = (user?.is_staff || user?.is_superuser) ? 'admin' : (user?.profile?.role || 'agent')
  const roleInfo = ROLES[role] || ROLES.agent

  const [tab, setTab]       = useState('profil')
  const [bio, setBio]       = useState({ disponible: false })
  const [verrou, setVerrou] = useState(verrouActive())
  useEffect(() => { biometrie().then(setBio) }, [])
  const basculerVerrou = async () => {
    if (!verrou && !(await authentifier('Activer le déverrouillage SiteLife'))) return
    activerVerrou(!verrou); setVerrou(!verrou); vibrer('succes')
  }
  const [myPerso, setMyPerso] = useState(null)

  // Sécurité
  const [ancien,    setAncien]    = useState('')
  const [nouveau,   setNouveau]   = useState('')
  const [confirmer, setConfirmer] = useState('')
  const [loading,   setLoading]   = useState(false)
  const [msg,       setMsg]       = useState(null)
  const strength = nouveau ? calcStrength(nouveau) : 0
  const strengthInfo = STRENGTH[strength]

  useEffect(() => {
    personnelAPI.monProfil()
      .then(r => setMyPerso(r.data))
      .catch(() => {})
  }, [])

  const submitPwd = async () => {
    if (!ancien)               return setMsg({ type:'error', text:'Saisissez votre ancien mot de passe.' })
    if (nouveau.length < 6)    return setMsg({ type:'error', text:'Le nouveau mot de passe doit faire au moins 6 caractères.' })
    if (nouveau !== confirmer) return setMsg({ type:'error', text:'Les deux mots de passe ne correspondent pas.' })
    setLoading(true); setMsg(null)
    try {
      const r = await pwdAPI.change({
        ancien_mot_de_passe:     ancien,
        nouveau_mot_de_passe:    nouveau,
        confirmer_mot_de_passe:  confirmer,
      })
      setMsg({ type:'success', text: r.data.message || '✅ Mot de passe modifié. Déconnexion dans 3 secondes…' })
      setAncien(''); setNouveau(''); setConfirmer('')
      setTimeout(() => { logout(); window.location.replace('/login') }, 3000)
    } catch(e) {
      setMsg({ type:'error', text: e.response?.data?.error || 'Erreur. Vérifiez votre ancien mot de passe.' })
    } finally { setLoading(false) }
  }

  // ── Styles utilitaires ──
  const pill = (bg, color, text) => (
    <span style={{ display:'inline-block', background:bg, color, padding:'4px 14px', borderRadius:20, fontSize:12, fontWeight:700 }}>{text}</span>
  )

  return (
    <div style={{ padding:20, maxWidth:540, margin:'0 auto' }}>

      {/* ══ Carte profil ══════════════════════════════════════════ */}
      <div style={{ background: roleInfo.gradient, borderRadius:20, padding:'28px 24px', marginBottom:20, color:'var(--rzc-white)', position:'relative', overflow:'hidden' }}>
        {/* Décorations */}
        <div style={{ position:'absolute', top:-40, right:-40, width:160, height:160, background:'rgba(255,255,255,.07)', borderRadius:'50%', pointerEvents:'none' }} />
        <div style={{ position:'absolute', bottom:-30, left:-30, width:100, height:100, background:'rgba(255,255,255,.05)', borderRadius:'50%', pointerEvents:'none' }} />

        <div style={{ display:'flex', gap:18, alignItems:'center', position:'relative' }}>
          {/* Avatar rôle */}
          <div style={{ width:72, height:72, borderRadius:'50%', background:'rgba(255,255,255,.22)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:32, flexShrink:0, border:'3px solid rgba(255,255,255,.4)' }}>
            {roleInfo.icon}
          </div>
          <div>
            <div style={{ fontWeight:800, fontSize:22, letterSpacing:-.3 }}>{user?.first_name} {user?.last_name}</div>
            <div style={{ opacity:.75, fontSize:13, marginTop:2 }}>@{user?.username}</div>
            <div style={{ marginTop:8 }}>
              {pill('rgba(255,255,255,.25)', 'var(--rzc-white)', roleInfo.label)}
            </div>
          </div>
        </div>

        {/* Infos extra personnel */}
        {myPerso && (
          <div style={{ marginTop:18, paddingTop:16, borderTop:'1px solid rgba(255,255,255,.2)', display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(120px,1fr))', gap:10, position:'relative' }}>
            {[
              ['🏢', 'Société',    myPerso.societe],
              ['📞', 'Téléphone',  myPerso.numero],
              ['📧', 'Email',      myPerso.email],
            ].filter(([,,v]) => v).map(([icon, label, value]) => (
              <div key={label}>
                <div style={{ fontSize:10, opacity:.6, textTransform:'uppercase', letterSpacing:1, marginBottom:2 }}>{icon} {label}</div>
                <div style={{ fontSize:12, fontWeight:600 }}>{value}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <DonnerAvis page="/mon-compte" />

      {/* ══ Tabs ══════════════════════════════════════════════════ */}
      <div style={{ display:'flex', background:'var(--rzc-white)', border:'1px solid #e2e8f0', borderRadius:14, padding:5, marginBottom:20, gap:4 }}>
        {[['profil','👤 Profil'],['securite','🔐 Sécurité']].map(([k,l]) => (
          <button key={k} onClick={() => { setTab(k); setMsg(null) }}
            style={{ flex:1, padding:'10px 0', border:'none', borderRadius:10, cursor:'pointer', fontSize:14, fontWeight:700, transition:'background-color .15s ease-out, color .15s ease-out, border-color .15s ease-out, box-shadow .15s ease-out, opacity .15s ease-out, transform .15s ease-out',
              background: tab===k ? roleInfo.color : 'transparent',
              color:      tab===k ? 'var(--rzc-white)'         : 'var(--rzc-text-3)',
              boxShadow:  tab===k ? '0 2px 8px rgba(0,0,0,.15)' : 'none',
            }}>
            {l}
          </button>
        ))}
      </div>

      {/* ══ ONGLET PROFIL ══════════════════════════════════════════ */}
      {tab === 'profil' && (
        <div style={{ background:'var(--rzc-white)', border:'1px solid #e2e8f0', borderRadius:16, overflow:'hidden', boxShadow:'0 2px 12px rgba(30,58,138,.07)' }}>
          <div style={{ padding:'14px 20px', borderBottom:'1px solid #f1f5f9', background:'var(--rzc-charcoal)' }}>
            <h3 style={{ fontWeight:700, fontSize:15, color:'var(--rzc-navy)', margin:0 }}>Informations du compte</h3>
          </div>
          <div style={{ padding:'14px 20px 0', display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, flexWrap:'wrap' }}>
            <span style={{ fontSize:13, fontWeight:600, color:'#334155' }}>🌐 Langue de l'application</span>
            <ChoixLangue />
          </div>
          <div style={{ padding:20, display:'flex', flexDirection:'column', gap:10 }}>
            {[
              ['👤 Identifiant',      user?.username],
              ['📧 Email',            user?.email || '—'],
              ['🏷️ Rôle',            roleInfo.label],
              ...(myPerso ? [
                ['🏢 Société',         myPerso.societe || '—'],
                ['📞 Téléphone',       myPerso.numero  || '—'],
                ['🔢 Code QR',         myPerso.qr_code_string || '—'],
              ] : []),
              ['📅 Dernière connexion', user?.last_login
                ? new Date(user.last_login).toLocaleString('fr-FR', { dateStyle:'short', timeStyle:'short' })
                : '—'],
            ].map(([label, value]) => (
              <div key={label} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'10px 14px', background:'var(--rzc-charcoal)', borderRadius:10, gap:12 }}>
                <span style={{ fontSize:12, color:'var(--rzc-text-3)', fontWeight:600, flexShrink:0 }}>{label}</span>
                <span style={{ fontSize:13, fontWeight:700, color:'#1e293b', textAlign:'right', wordBreak:'break-all' }}>{value || '—'}</span>
              </div>
            ))}
          </div>
          <div style={{ padding:'0 20px 20px' }}>
            <button onClick={() => setTab('securite')}
              style={{ width:'100%', background: roleInfo.color, color:'var(--rzc-white)', border:'none', padding:13, borderRadius:12, cursor:'pointer', fontSize:14, fontWeight:700, display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
              🔐 Modifier mon mot de passe →
            </button>
          </div>
        </div>
      )}

      {tab === 'securite' && <CarteMiseAJour />}
      {tab === 'securite' && <CarteNotifications />}

      {/* ══ ONGLET SÉCURITÉ : déverrouillage par empreinte / visage (appli installée) ══ */}
      {tab === 'securite' && bio.disponible && (
        <div style={{ background:'var(--rzc-white)', border:'1px solid #e2e8f0', borderRadius:16, padding:'16px 20px', marginBottom:14,
          display:'flex', alignItems:'center', gap:14, boxShadow:'0 2px 12px rgba(30,58,138,.07)' }}>
          <div style={{ fontSize:30 }}>{bio.type === 'visage' ? '🙂' : bio.type === 'code' ? '🔢' : '👆'}</div>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontWeight:700, fontSize:15, color:'var(--rzc-navy)' }}>
              Déverrouiller avec {bio.type === 'visage' ? 'le visage' : bio.type === 'code' ? 'le code du téléphone' : "l'empreinte"}
            </div>
            <div style={{ fontSize:12, color:'var(--rzc-text-3)' }}>Demandé à l'ouverture et après 2 minutes hors de l'appli.</div>
          </div>
          <button role="switch" aria-checked={verrou} onClick={basculerVerrou}
            style={{ width:52, height:30, borderRadius:99, border:'none', cursor:'pointer', position:'relative', flexShrink:0,
              background: verrou ? '#16a34a' : '#cbd5e1', transition:'background .2s' }}>
            <span style={{ position:'absolute', top:3, left:3, transform: verrou ? 'translateX(22px)' : 'none', width:24, height:24, borderRadius:'50%', background:'#fff', transition:'transform .15s ease-out' }} />
          </button>
        </div>
      )}

      {/* ══ ONGLET SÉCURITÉ ════════════════════════════════════════ */}
      {tab === 'securite' && (
        <div style={{ background:'var(--rzc-white)', border:'1px solid #e2e8f0', borderRadius:16, overflow:'hidden', boxShadow:'0 2px 12px rgba(30,58,138,.07)' }}>
          <div style={{ padding:'14px 20px', borderBottom:'1px solid #f1f5f9', background:'var(--rzc-charcoal)' }}>
            <h3 style={{ fontWeight:700, fontSize:15, color:'var(--rzc-navy)', margin:0 }}>🔐 Modifier le mot de passe</h3>
            <p style={{ fontSize:12, color:'var(--rzc-text-3)', margin:'4px 0 0' }}>Vous serez déconnecté automatiquement après la modification.</p>
          </div>
          <div style={{ padding:20 }}>

            {/* Message retour */}
            {msg && (
              <div style={{ background: msg.type==='success' ? '#f0fdf4' : '#fef2f2', border:`1px solid ${msg.type==='success' ? '#86efac' : '#fca5a5'}`, borderRadius:10, padding:'12px 16px', marginBottom:18, fontSize:13, fontWeight:600, color: msg.type==='success' ? '#16a34a' : '#dc2626' }}>
                {msg.text}
              </div>
            )}

            <PwdField label="🔑 Ancien mot de passe" value={ancien}    onChange={setAncien}    onEnter={submitPwd} />
            <PwdField label="🆕 Nouveau mot de passe" value={nouveau}   onChange={setNouveau}   onEnter={submitPwd} />

            {/* Indicateur de force */}
            {nouveau && (
              <div style={{ marginTop:-8, marginBottom:16 }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:4 }}>
                  <span style={{ fontSize:11, color:'var(--rzc-text-3)' }}>Force du mot de passe</span>
                  <span style={{ fontSize:11, fontWeight:700, color: strengthInfo?.color }}>
                    {strengthInfo?.emoji} {strengthInfo?.label}
                  </span>
                </div>
                <div style={{ height:5, background:'var(--rzc-charcoal)', borderRadius:10, overflow:'hidden' }}>
                  <div style={{ width:'100%', clipPath:`inset(0 ${100 - Math.min(100, Math.max(0, strength*20))}% 0 0 round 10px)`, height:'100%', background: strengthInfo?.color, borderRadius:10, transition:'clip-path .3s cubic-bezier(.23,1,.32,1), background-color .3s ease-out, color .3s ease-out, border-color .3s ease-out, box-shadow .3s ease-out, opacity .3s ease-out, transform .3s ease-out' }} />
                </div>
              </div>
            )}

            <PwdField label="✅ Confirmer le nouveau" value={confirmer} onChange={setConfirmer} onEnter={submitPwd} />

            {/* Avertissement correspondance */}
            {confirmer && nouveau !== confirmer && (
              <div style={{ marginTop:-8, marginBottom:12, fontSize:11, color:'#dc2626', fontWeight:600 }}>
                ❌ Les mots de passe ne correspondent pas
              </div>
            )}
            {confirmer && nouveau === confirmer && confirmer.length > 0 && (
              <div style={{ marginTop:-8, marginBottom:12, fontSize:11, color:'#16a34a', fontWeight:600 }}>
                ✅ Les mots de passe correspondent
              </div>
            )}

            <button
              onClick={submitPwd}
              disabled={loading || !ancien || !nouveau || !confirmer || nouveau !== confirmer}
              style={{ width:'100%', background: loading || !ancien || !nouveau || !confirmer || nouveau !== confirmer ? 'var(--rzc-text-4)' : roleInfo.color, color:'var(--rzc-white)', border:'none', padding:14, borderRadius:12, cursor: loading ? 'wait' : (!ancien || !nouveau || !confirmer ? 'not-allowed' : 'pointer'), fontSize:15, fontWeight:700, transition:'background-color .15s ease-out, color .15s ease-out, border-color .15s ease-out, box-shadow .15s ease-out, opacity .15s ease-out, transform .15s ease-out', marginTop:4 }}>
              {loading ? '⏳ Modification en cours…' : '🔐 Modifier le mot de passe'}
            </button>

            <div style={{ marginTop:16, padding:'12px 14px', background:'#f0f9ff', border:'1px solid #bae6fd', borderRadius:10 }}>
              <div style={{ fontSize:11, fontWeight:700, color:'#0369a1', marginBottom:4 }}>💡 Conseils de sécurité</div>
              <ul style={{ margin:0, paddingLeft:16, fontSize:11, color:'#0369a1', lineHeight:1.8 }}>
                <li>Au moins 10 caractères</li>
                <li>Mélangez majuscules, chiffres et symboles</li>
                <li>N'utilisez pas votre nom ou date de naissance</li>
                <li>Changez-le tous les 3 mois</li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
