import React, { useState, useEffect, useCallback } from 'react'
import api, { sauvegardes as sauvegardesAPI } from '../api'

// Page de contrôle en LECTURE SEULE : chaque valeur vient du serveur (/api/diagnostic/), rien n'est inventé,
// rien n'est modifié (plus de bouton d'initialisation de données).
const Ligne = ({ label, ok, children }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--rzc-charcoal)', padding: '10px 14px', borderRadius: 8, gap: 10 }}>
    <span style={{ color: 'var(--rzc-text-3)', fontWeight: 600, fontSize: 13 }}>{label}</span>
    <span style={{ fontWeight: 800, fontSize: 13, color: ok === false ? '#dc2626' : ok === true ? '#166534' : 'var(--rzc-navy)' }}>{children}</span>
  </div>
)

const taille = o => o > 1073741824 ? `${(o / 1073741824).toFixed(1)} Go` : o > 1048576 ? `${(o / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(o / 1024))} Ko`
const quand = iso => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

// Sauvegardes automatiques (service « sauvegarde » du serveur, deploy/sauvegarde-auto.sh)
function CarteSauvegardes() {
  const [e, setE] = useState(null)
  const [msg, setMsg] = useState('')
  const charger = useCallback(() => { sauvegardesAPI.etat().then(r => setE(r.data)).catch(() => setE({ erreur: true })) }, [])
  useEffect(() => { charger() }, [charger])
  useEffect(() => { if (!e?.demande_en_cours) return; const id = setTimeout(charger, 10000); return () => clearTimeout(id) }, [e, charger])
  if (!e) return null
  const liste = e.sauvegardes || []
  const titre = e.erreur ? '❌ État des sauvegardes indisponible'
    : !e.installe ? '⚠️ Sauvegarde automatique non installée'
    : e.statut === 'erreur' ? `❌ Dernière tentative échouée : ${e.message}`
    : e.disque_faible ? `⚠️ Disque du serveur presque plein (${taille(e.disque_libre)} libres)`
    : e.alerte ? `⚠️ Aucune sauvegarde depuis ${e.age_heures ?? '?'} h`
    : `✅ Dernière sauvegarde il y a ${e.age_heures < 1 ? "moins d'une heure" : `${Math.round(e.age_heures)} h`}`
  const demander = () => sauvegardesAPI.maintenant()
    .then(r => { setMsg(r.data.detail); charger() })
    .catch(x => setMsg(x?.response?.data?.detail || 'Échec de la demande'))
  return (
    <div style={{ background: 'var(--rzc-white)', border: `1.5px solid ${e.alerte || e.erreur ? '#fca5a5' : '#e2e8f0'}`, borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
      <div style={{ padding: '11px 18px', borderBottom: '1px solid #e2e8f0', background: 'var(--rzc-charcoal)', fontWeight: 700, fontSize: 13, color: 'var(--rzc-navy)' }}>
        💾 Sauvegardes automatiques
      </div>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 800, fontSize: 14, color: e.alerte || e.erreur ? '#991b1b' : '#166534' }}>{titre}</div>
        {e.installe && <div style={{ fontSize: 12.5, color: 'var(--rzc-text-3)' }}>
          Chaque jour à {e.heure_quotidienne || '02:00'} (heure du serveur) · base, photos/vidéos et clé secrète.
          Conservation : toutes celles des {e.retention_jours || 30} derniers jours, puis <b>une par mois, pour toujours</b>
          · {e.nombre_total ?? liste.length} sauvegarde(s) au total{e.disque_total ? ` · disque : ${taille(e.disque_libre)} libres sur ${taille(e.disque_total)}` : ''}
        </div>}
        {e.installe && (() => {
          const c = e.copie_distante || {}
          const [coul, txt] = c.statut === 'ok' ? ['#166534', `✅ Copie sur le serveur de secours (${c.serveur || ''}) le ${quand(c.date)}`]
            : c.statut === 'erreur' ? ['#991b1b', `❌ Copie vers le serveur de secours échouée : ${c.message || ''}`]
            : ['#92400e', '⚠️ Aucun serveur de secours : les copies restent sur ce serveur (voir deploy/BACKUP.md)']
          return <div style={{ fontSize: 12.5, fontWeight: 700, color: coul }}>{txt}</div>
        })()}
        {!e.installe && !e.erreur && <div style={{ fontSize: 12.5, color: '#991b1b' }}>
          Sur le serveur : <code>cd /opt/stacks/rzi-camp && git pull && docker compose up -d</code> (démarre le service « sauvegarde »).
        </div>}
        {liste.slice(0, 5).map(s => (
          <div key={s.fichier} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, background: 'var(--rzc-charcoal)', padding: '8px 12px', borderRadius: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--rzc-navy)' }}>{quand(s.date)} · {taille(s.taille)}</span>
            <a href={sauvegardesAPI.urlTelechargement(s.fichier)} download={s.fichier}
              style={{ fontSize: 12.5, fontWeight: 700, color: '#1e3a8a', textDecoration: 'none' }}>⬇️ Télécharger une copie</a>
          </div>
        ))}
        {e.installe && (
          <button onClick={demander} disabled={e.demande_en_cours}
            style={{ background: e.demande_en_cours ? '#94a3b8' : '#0f2a5c', color: '#fff', border: 'none', padding: 11, borderRadius: 10, cursor: e.demande_en_cours ? 'default' : 'pointer', fontSize: 13.5, fontWeight: 700 }}>
            {e.demande_en_cours ? '⏳ Sauvegarde en cours…' : '💾 Sauvegarder maintenant'}
          </button>
        )}
        {msg && <div style={{ fontSize: 12.5, color: 'var(--rzc-text-3)' }}>{msg}</div>}
        {liste.length > 0 && <div style={{ fontSize: 11.5, color: 'var(--rzc-text-3)' }}>
          Conseil : téléchargez une copie chaque semaine et gardez-la hors du serveur (PC, clé USB, Drive de l&apos;entreprise). Fichier confidentiel : il contient toutes les données du camp.
        </div>}
      </div>
    </div>
  )
}

export default function StatusPage() {
  const [diag, setDiag] = useState(null)
  const [loading, setLoading] = useState(true)
  const [maj, setMaj] = useState(null)

  const charger = useCallback(() => {
    setLoading(true)
    api.get('/api/diagnostic/')
      .then(r => { setDiag(r.data); setMaj(new Date()) })
      .catch(e => setDiag({ error: e?.response?.data?.detail || e.message || 'Serveur injoignable' }))
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => { charger() }, [charger])

  const ok = diag && !diag.error && diag.status === 'ok'
  const c = diag?.compteurs || {}
  return (
    <div style={{ padding: 24, maxWidth: 680, margin: '0 auto' }}>
      <h2 style={{ fontWeight: 800, color: 'var(--rzc-navy)', marginBottom: 6 }}>🔧 Diagnostic Système</h2>
      <p style={{ fontSize: 12, color: 'var(--rzc-text-3)', marginBottom: 20 }}>
        Lecture seule — état réel du serveur{maj ? ` · mesuré à ${maj.toLocaleTimeString('fr-FR')}` : ''}
      </p>

      {loading && <div style={{ textAlign: 'center', padding: 40, fontSize: 32 }}>⏳</div>}

      {diag && !loading && (
        <>
          <div style={{ background: ok ? '#f0fdf4' : '#fef2f2', border: `1.5px solid ${ok ? '#86efac' : '#fca5a5'}`, borderRadius: 14, padding: '16px 20px', marginBottom: 16 }}>
            <div style={{ fontWeight: 800, fontSize: 16, color: ok ? '#166534' : '#991b1b' }}>
              {diag.error ? `❌ ${diag.error}` : ok ? '✅ Système opérationnel' : '⚠️ Système dégradé — voir les lignes en rouge'}
            </div>
          </div>

          {!diag.error && (
            <div style={{ background: 'var(--rzc-white)', border: '1px solid #e2e8f0', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
              <div style={{ padding: '11px 18px', borderBottom: '1px solid #e2e8f0', background: 'var(--rzc-charcoal)', fontWeight: 700, fontSize: 13, color: 'var(--rzc-navy)' }}>Services</div>
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Ligne label="🗄️ Base de données" ok={diag.database === 'connected'}>{diag.database === 'connected' ? `connectée (${diag.db_engine || '?'})` : 'déconnectée'}</Ligne>
                {diag.cache !== undefined && <Ligne label="⚡ Cache / Redis" ok={diag.cache === 'ok'}>{diag.cache === 'ok' ? 'opérationnel' : 'en panne'}</Ligne>}
                {diag.migrations_appliquees !== undefined && (
                  <Ligne label="📋 Migrations" ok={!diag.migrations_en_attente}>
                    {diag.migrations_appliquees} appliquées{diag.migrations_en_attente ? ` · ${diag.migrations_en_attente} EN ATTENTE` : ' · à jour'}
                  </Ligne>
                )}
                {diag.migrations_erreur && <Ligne label="📋 Migrations" ok={false}>{diag.migrations_erreur}</Ligne>}
                {diag.debug !== undefined && <Ligne label="🔒 Mode DEBUG" ok={!diag.debug}>{diag.debug ? 'ACTIF (à désactiver en production)' : 'désactivé'}</Ligne>}
                {diag.python && <Ligne label="🐍 Python / Django">{diag.python} / {diag.django}</Ligne>}
              </div>
            </div>
          )}

          {diag.compteurs && (
            <div style={{ background: 'var(--rzc-white)', border: '1px solid #e2e8f0', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
              <div style={{ padding: '11px 18px', borderBottom: '1px solid #e2e8f0', background: 'var(--rzc-charcoal)', fontWeight: 700, fontSize: 13, color: 'var(--rzc-navy)' }}>Données (comptes réels)</div>
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Ligne label="🔑 Utilisateurs">{c.utilisateurs}</Ligne>
                <Ligne label="👤 Personnel">{c.personnel}</Ligne>
                <Ligne label="🏗️ Bâtiments / chambres">{c.batiments}</Ligne>
                <Ligne label="🔧 Incidents">{c.incidents}</Ligne>
              </div>
            </div>
          )}

          <CarteSauvegardes />

          <button onClick={charger} style={{ width: '100%', background: 'var(--rzc-navy)', color: 'var(--rzc-white)', border: 'none', padding: 12, borderRadius: 10, cursor: 'pointer', fontSize: 14, fontWeight: 700 }}>
            🔄 Actualiser
          </button>
        </>
      )}
    </div>
  )
}
