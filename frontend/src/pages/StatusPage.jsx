import React, { useState, useEffect, useCallback } from 'react'
import api, { sauvegardes as sauvegardesAPI, ressourcesServeur, passageProduction, avisPilote, cheminsCirculation } from '../api'
import { useStore } from '../store'
import { isAdminUser } from '../constants/roleNav'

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

// Ressources du serveur (accounts/ressources_serveur.py) : disque, mémoire, prévision d'agrandissement
const NIVEAUX = {
  critique: ['⛔', '#991b1b', '#fee2e2'], alerte: ['⚠️', '#9a3412', '#ffedd5'], attention: ['🔎', '#92400e', '#fef3c7'],
  info: ['ℹ️', '#1e3a8a', '#eff6ff'], ok: ['✅', '#166534', '#dcfce7'],
}
const couleurJauge = p => p >= 90 ? '#dc2626' : p >= 75 ? '#d97706' : '#16a34a'

function Jauge({ label, utilise, total, detail }) {
  if (!total) return null
  const p = Math.min(100, Math.round(utilise / total * 1000) / 10)
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4, gap: 8 }}>
        <span style={{ fontWeight: 700, color: 'var(--rzc-navy)' }}>{label}</span>
        <span style={{ color: 'var(--rzc-text-3)', fontVariantNumeric: 'tabular-nums' }}>{taille(utilise)} / {taille(total)} · <b style={{ color: 'var(--rzc-navy)' }}>{p} %</b></span>
      </div>
      <div role="meter" aria-label={label} aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}
        style={{ height: 10, borderRadius: 99, background: '#e2e8f0', overflow: 'hidden' }}>
        <div style={{ width: `${p}%`, height: '100%', borderRadius: 99, background: couleurJauge(p) }} />
      </div>
      {detail && <div style={{ fontSize: 12, color: 'var(--rzc-text-3)', marginTop: 4 }}>{detail}</div>}
    </div>
  )
}

// Courbe de la place disque utilisée (90 jours), seuil 90 % en pointillés ; survol = valeur du jour
function CourbeDisque({ historique }) {
  const [survol, setSurvol] = useState(null)
  const pts = historique.filter(h => h.disque_total)
  if (pts.length < 2) return <div style={{ fontSize: 12, color: 'var(--rzc-text-3)' }}>La courbe d&apos;évolution apparaît après 2 jours de mesures.</div>
  const W = 320, H = 90, total = pts[pts.length - 1].disque_total
  const x = i => 4 + i * (W - 8) / (pts.length - 1)
  const y = v => H - 4 - (v / total) * (H - 8)
  const ligne = pts.map((h, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(h.disque_utilise).toFixed(1)}`).join('')
  const h = survol != null ? pts[survol] : pts[pts.length - 1]
  return (
    <div>
      <div style={{ fontSize: 12, color: 'var(--rzc-text-3)', marginBottom: 4 }}>
        Disque utilisé — {new Date(h.date).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })} : <b style={{ color: 'var(--rzc-navy)' }}>{taille(h.disque_utilise)}</b>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}
        onMouseLeave={() => setSurvol(null)}
        onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); setSurvol(Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - r.left) / r.width * W - 4) / ((W - 8) / (pts.length - 1)))))) }}>
        <line x1={0} x2={W} y1={y(total * 0.9)} y2={y(total * 0.9)} stroke="#dc2626" strokeWidth={1} strokeDasharray="4 4" opacity={0.6} />
        <text x={W - 2} y={y(total * 0.9) - 3} textAnchor="end" fontSize={9} fill="#64748b">90 %</text>
        <path d={`${ligne}L${x(pts.length - 1)},${H - 4}L${x(0)},${H - 4}Z`} fill="#1e3a8a" opacity={0.08} />
        <path d={ligne} fill="none" stroke="#1e3a8a" strokeWidth={2} strokeLinejoin="round" />
        {survol != null && <>
          <line x1={x(survol)} x2={x(survol)} y1={0} y2={H} stroke="#94a3b8" strokeWidth={1} />
          <circle cx={x(survol)} cy={y(pts[survol].disque_utilise)} r={4} fill="#1e3a8a" stroke="#fff" strokeWidth={2} />
        </>}
      </svg>
    </div>
  )
}

function CarteRessources() {
  const [r, setR] = useState(null)
  useEffect(() => { ressourcesServeur.etat().then(x => setR(x.data)).catch(() => setR({ erreur: true })) }, [])
  if (!r) return null
  if (r.erreur) return null
  const a = r.actuel || {}, d = a.disque, m = a.memoire, b = a.backend
  const pire = (r.conseils || []).some(c => c.niveau === 'critique' || c.niveau === 'alerte')
  return (
    <div style={{ background: 'var(--rzc-white)', border: `1.5px solid ${pire ? '#fca5a5' : '#e2e8f0'}`, borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
      <div style={{ padding: '11px 18px', borderBottom: '1px solid #e2e8f0', background: 'var(--rzc-charcoal)', fontWeight: 700, fontSize: 13, color: 'var(--rzc-navy)' }}>
        🖥️ Ressources du serveur
      </div>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {(r.conseils || []).map((c, i) => {
          const [ic, coul, fond] = NIVEAUX[c.niveau] || NIVEAUX.info
          return <div key={i} style={{ background: fond, color: coul, borderRadius: 10, padding: '9px 12px', fontSize: 13, fontWeight: 700 }}>{ic} {c.texte}</div>
        })}
        {d && <Jauge label="💽 Disque (stockage)" utilise={d.utilise} total={d.total}
          detail={`${taille(d.libre)} libres${r.disque?.croissance_par_mois != null ? ` · croissance ≈ ${taille(Math.max(0, r.disque.croissance_par_mois))} / mois` : ''}${r.disque?.date_90 ? ` · 90 % atteint vers le ${new Date(r.disque.date_90).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}`} />}
        {m && <Jauge label="🧠 Mémoire (RAM)" utilise={m.utilisee} total={m.total}
          detail={r.ram ? `7 derniers jours : moyenne ${r.ram.moyenne_7j_pourcentage} % · pic ${r.ram.pic_7j_pourcentage} %${m.swap_utilise > 0 ? ` · mémoire d'échange utilisée ${taille(m.swap_utilise)}` : ''}` : ''} />}
        {b?.limite && <Jauge label="⚙️ Appli (conteneur backend)" utilise={b.utilisee} total={b.limite} detail="Limite fixée par mem_limit dans docker-compose.yml" />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
          {[['🗄️ Base de données', a.base_octets], ['🖼️ Photos / vidéos', a.medias_octets], ['💾 Sauvegardes', a.sauvegardes_octets]]
            .filter(([, v]) => v != null).map(([l, v]) => (
              <div key={l} style={{ background: 'var(--rzc-charcoal)', borderRadius: 8, padding: '8px 10px' }}>
                <div style={{ fontSize: 11.5, color: 'var(--rzc-text-3)', fontWeight: 600 }}>{l}</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--rzc-navy)', fontVariantNumeric: 'tabular-nums' }}>{taille(v)}</div>
              </div>
            ))}
          {a.charge != null && <div style={{ background: 'var(--rzc-charcoal)', borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 11.5, color: 'var(--rzc-text-3)', fontWeight: 600 }}>⚡ Processeur ({a.coeurs} cœurs)</div>
            <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--rzc-navy)' }}>{Math.round(a.charge * 100)} %</div>
          </div>}
        </div>
        <CourbeDisque historique={r.historique || []} />
        <div style={{ fontSize: 11.5, color: 'var(--rzc-text-3)' }}>
          Mesuré toutes les 10 minutes. Les admins reçoivent une alerte (au plus une par semaine) quand il faut agrandir le disque ou ajouter de la RAM.
        </div>
      </div>
    </div>
  )
}

// Passage en production (ADMIN) : effacer demandes, plaintes, maintenance et événements passés des essais.
// Exige une sauvegarde de moins de 3 h (serveur) et la saisie du mot EFFACER.
function CartePassageProduction() {
  const [e, setE] = useState(null)
  const [saisie, setSaisie] = useState('')
  const [msg, setMsg] = useState(null)
  const [enCours, setEnCours] = useState(false)
  const charger = useCallback(() => { passageProduction.etat().then(r => setE(r.data)).catch(() => setE(null)) }, [])
  useEffect(() => { charger() }, [charger])
  if (!e) return null
  const total = Object.entries(e.a_effacer || {}).filter(([k]) => k !== 'commentaires').reduce((s, [, n]) => s + n, 0)
  const pret = saisie.trim().toUpperCase() === e.phrase && e.sauvegarde_ok && total > 0 && !enCours
  const effacer = () => {
    setEnCours(true); setMsg(null)
    passageProduction.effacer(saisie)
      .then(r => { setMsg({ ok: true, txt: `✅ ${r.data.detail}` }); setSaisie(''); charger() })
      .catch(x => setMsg({ ok: false, txt: x?.response?.data?.detail || 'Échec' }))
      .finally(() => setEnCours(false))
  }
  return (
    <div style={{ background: 'var(--rzc-white)', border: '1.5px solid #fca5a5', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
      <div style={{ padding: '11px 18px', borderBottom: '1px solid #fecaca', background: '#fef2f2', fontWeight: 700, fontSize: 13, color: '#991b1b' }}>
        🧨 Passage en production — effacer les données d&apos;essai (admins)
      </div>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 13, color: 'var(--rzc-text-3)' }}>
          Efface définitivement les données suivantes. Le personnel, les comptes, les chambres, les voyages et les événements à venir ne sont jamais touchés.
        </div>
        {Object.entries(e.a_effacer || {}).map(([k, n]) => (
          <Ligne key={k} label={e.libelles?.[k] || k}>{n}</Ligne>
        ))}
        <div style={{ fontSize: 12.5, fontWeight: 700, color: e.sauvegarde_ok ? '#166534' : '#991b1b' }}>
          {e.sauvegarde_ok
            ? `✅ Sauvegarde récente (il y a ${e.age_sauvegarde_h} h) : tout pourra être restauré en cas d'erreur.`
            : '⚠️ Faites d\'abord « Sauvegarder maintenant » (carte Sauvegardes ci-dessous) et attendez la fin : une sauvegarde de moins de 3 h est exigée.'}
        </div>
        <label style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--rzc-navy)' }}>
          Pour confirmer, tapez <code>{e.phrase}</code>
          <input value={saisie} onChange={x => setSaisie(x.target.value)} autoComplete="off" disabled={total === 0}
            style={{ display: 'block', width: '100%', marginTop: 6, padding: '10px 12px', borderRadius: 10, border: '1.5px solid #cbd5e1', fontSize: 15, boxSizing: 'border-box' }} />
        </label>
        <button onClick={effacer} disabled={!pret}
          style={{ background: pret ? '#dc2626' : '#cbd5e1', color: '#fff', border: 'none', padding: 12, borderRadius: 10, cursor: pret ? 'pointer' : 'default', fontSize: 14, fontWeight: 800 }}>
          {enCours ? '⏳ Effacement…' : total === 0 ? 'Rien à effacer' : `Effacer ${total} élément(s)`}
        </button>
        {msg && <div style={{ fontSize: 13, fontWeight: 700, color: msg.ok ? '#166534' : '#991b1b' }}>{msg.txt}</div>}
      </div>
    </div>
  )
}

// Notifications appli fermée (Firebase) : clé serveur posée ? téléphones enregistrés ?
function CarteFirebase() {
  const [d, setD] = useState(null)
  useEffect(() => { api.get('/api/push/natif-etat/').then(r => setD(r.data)).catch(() => setD(null)) }, [])
  if (!d) return null
  const ok = d.cle_serveur === 'ok'
  return (
    <div style={{ background: 'var(--rzc-white)', border: '1px solid #e2e8f0', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
      <div style={{ padding: '11px 18px', borderBottom: '1px solid #f1f5f9', fontWeight: 700, fontSize: 13 }}>🔔 Notifications appli fermée (Firebase)</div>
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Ligne label="Clé Firebase sur le serveur" ok={ok}>{ok ? `✅ Projet ${d.projet}` : d.cle_serveur === 'invalide' ? '❌ Invalide (JSON mal collé)' : '❌ Absente'}</Ligne>
        <Ligne label="Téléphones enregistrés" ok={d.appareils_android + d.appareils_ios > 0}>{d.appareils_android} Android · {d.appareils_ios} iPhone ({d.comptes_equipes} comptes)</Ligne>
        {!ok && <div style={{ fontSize: 12.5, color: '#991b1b' }}>
          Sans cette clé, rien n&apos;arrive sur un téléphone dont l&apos;appli est fermée. Firebase → Paramètres du projet → Comptes de service → « Générer une clé privée », puis coller le JSON dans <code>FCM_SERVICE_ACCOUNT_JSON</code> du fichier <code>.env</code> du serveur et relancer : <code>docker compose up -d</code>.
        </div>}
      </div>
    </div>
  )
}

// Avis de la phase pilote (« 🗣️ Donner mon avis » dans Mon compte)
const TYPES_AVIS = { probleme: '🐞 Problème', suggestion: '💡 Idée', autre: '💬 Autre' }
function CarteAvis() {
  const [d, setD] = useState(null)
  const [tous, setTous] = useState(false)
  const charger = useCallback(() => { avisPilote.liste().then(r => setD(r.data)).catch(() => setD(null)) }, [])
  useEffect(() => { charger() }, [charger])
  if (!d) return null
  const liste = d.avis.filter(a => tous || !a.traite)
  return (
    <div style={{ background: 'var(--rzc-white)', border: '1px solid #e2e8f0', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
      <div style={{ padding: '11px 18px', borderBottom: '1px solid #f1f5f9', fontWeight: 700, fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span>🗣️ Avis de la phase pilote {d.non_traites > 0 && <span style={{ marginLeft: 6, background: '#dc2626', color: '#fff', borderRadius: 99, padding: '1px 9px', fontSize: 12 }}>{d.non_traites} à lire</span>}</span>
        <button onClick={() => setTous(t => !t)} style={{ border: 'none', background: 'none', color: 'var(--rzc-navy)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>{tous ? 'À lire seulement' : 'Tout afficher'}</button>
      </div>
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {liste.length === 0 && <div style={{ color: 'var(--rzc-text-3)', fontSize: 13 }}>Aucun avis {tous ? '' : 'à lire'}.</div>}
        {liste.map(a => (
          <div key={a.id} style={{ background: 'var(--rzc-charcoal)', borderRadius: 10, padding: '10px 12px', opacity: a.traite ? .6 : 1 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12.5, color: 'var(--rzc-text-3)' }}>
              <span><b style={{ color: 'var(--rzc-navy)' }}>{TYPES_AVIS[a.type_avis] || a.type_avis}</b> · {a.nom} · {quand(a.date_creation)}{a.page && ` · ${a.page}`}</span>
            </div>
            <div style={{ fontSize: 13.5, margin: '6px 0', whiteSpace: 'pre-wrap' }}>{a.message}</div>
            <button onClick={() => avisPilote.traiter(a.id, !a.traite).then(charger)}
              style={{ border: '1.5px solid #166534', background: a.traite ? '#fff' : '#166534', color: a.traite ? '#166534' : '#fff', borderRadius: 8, padding: '5px 12px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
              {a.traite ? 'Remettre à lire' : '✓ Traité'}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

// Couverture des chemins du camp (qualité du guidage SOS / itinéraire à pied)
function CarteCouverture() {
  const [d, setD] = useState(null)
  const [voir, setVoir] = useState(false)
  useEffect(() => { cheminsCirculation.couverture(30).then(r => setD(r.data)).catch(() => setD(null)) }, [])
  if (!d || !d.batiments) return null
  const ok = d.pourcentage >= 90
  return (
    <div style={{ background: 'var(--rzc-white)', border: '1px solid #e2e8f0', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
      <div style={{ padding: '11px 18px', borderBottom: '1px solid #f1f5f9', fontWeight: 700, fontSize: 13 }}>🧭 Chemins du camp — qualité du guidage SOS</div>
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Ligne label={`Bâtiments à moins de ${d.seuil_m} m d'un chemin tracé`} ok={ok}>{d.couverts} / {d.batiments} ({d.pourcentage} %)</Ligne>
        <Ligne label="Chemins praticables tracés">{d.chemins}</Ligne>
        {d.loin.length > 0 && (
          <>
            <div style={{ fontSize: 12.5, color: 'var(--rzc-text-3)' }}>
              Pour ces bâtiments, le guidage passe à vol d&apos;oiseau. Tracez les chemins manquants dans la Carte SIG (mode « Tracer un chemin »).
            </div>
            <button onClick={() => setVoir(v => !v)} style={{ alignSelf: 'flex-start', border: 'none', background: 'none', color: 'var(--rzc-navy)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', padding: 0 }}>
              {voir ? 'Masquer la liste' : `Voir les ${d.loin.length} bâtiments`}
            </button>
            {voir && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {d.loin.map(b => <span key={b.id} style={{ fontSize: 12, background: '#fef3c7', color: '#92400e', borderRadius: 99, padding: '2px 9px', fontWeight: 600 }}>
                {b.residence}{b.distance_m != null ? ` · ${b.distance_m} m` : ''}</span>)}
            </div>}
          </>
        )}
      </div>
    </div>
  )
}

export default function StatusPage() {
  const admin = isAdminUser(useStore(s => s.user))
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

          <CarteRessources />

          <CarteSauvegardes />

          {admin && <CarteFirebase />}

          {admin && <CarteAvis />}

          {admin && <CarteCouverture />}

          {admin && <CartePassageProduction />}

          <button onClick={charger} style={{ width: '100%', background: 'var(--rzc-navy)', color: 'var(--rzc-white)', border: 'none', padding: 12, borderRadius: 10, cursor: 'pointer', fontSize: 14, fontWeight: 700 }}>
            🔄 Actualiser
          </button>
        </>
      )}
    </div>
  )
}
