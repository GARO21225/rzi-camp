// Guides DANS l'application (demande d'Edgar, 02/12/2026) : vidéos tutos pour tous ; procédures
// d'administration réservées aux admins (elles citent des noms de secrets et des commandes du serveur). Le lien partagé au
// personnel pour installer l'appli est celui de NOTRE serveur (/telecharger/android), jamais GitHub.
import React, { useEffect, useState } from 'react'
import { URL_APK_ANDROID, URL_PLAY_STORE, duPlayStore } from '../utils/appliAndroid'
import { toast } from '../toast'
import api, { tutos as tutosAPI, API_BASE } from '../api'
import { useStore } from '../store'
import { isAdminUser } from '../constants/roleNav'

const BLEU = '#0f2a5c'
const OR = '#C9972B'

function Commande({ children }) {
  const copier = () => {
    navigator.clipboard?.writeText(children).then(() => toast.success('Commande copiée'), () => toast.error('Copie impossible'))
  }
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'stretch', margin: '6px 0', minWidth: 0 }}>
      <pre style={{ flex: 1, minWidth: 0, margin: 0, overflowX: 'auto', background: '#0d1730', color: '#e6edf9', borderRadius: 8, padding: '9px 11px', fontSize: 12, lineHeight: 1.5 }}>{children}</pre>
      <button onClick={copier} style={{ flexShrink: 0, border: '1px solid #e2e8f0', background: '#fff', borderRadius: 8, padding: '0 10px', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Copier</button>
    </div>
  )
}

function Guide({ icone, titre, resume, children, ouvert = false }) {
  return (
    <details open={ouvert} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, marginBottom: 10, overflow: 'hidden' }}>
      <summary style={{ cursor: 'pointer', padding: '14px 16px', listStyle: 'none', display: 'flex', gap: 12, alignItems: 'center' }}>
        <span style={{ fontSize: 24 }}>{icone}</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontWeight: 800, color: BLEU, fontSize: 15 }}>{titre}</span>
          <span style={{ display: 'block', fontSize: 12.5, color: '#64748b' }}>{resume}</span>
        </span>
        <span style={{ color: OR, fontWeight: 800 }}>›</span>
      </summary>
      <div style={{ padding: '0 16px 16px', fontSize: 13.5, color: '#1e293b', lineHeight: 1.6 }}>{children}</div>
    </details>
  )
}

const Etapes = ({ children }) => <ol style={{ margin: '6px 0', paddingLeft: 20 }}>{children}</ol>
const Note = ({ children, rouge }) => (
  <div style={{ background: rouge ? '#fef2f2' : '#fffbeb', borderLeft: `4px solid ${rouge ? '#dc2626' : OR}`, borderRadius: 8, padding: '8px 12px', margin: '8px 0', fontSize: 13 }}>{children}</div>
)

// ── Vidéos tutos : officielles (voix off) + déposées par les admins ─────────────────
function VideosTutos({ admin }) {
  const [officiels, setOfficiels] = useState(null)
  const [enPrep, setEnPrep] = useState(false)
  const [compte, setCompte] = useState(null)   // { prets, total } : vidéos officielles déjà sur le serveur
  const [perso, setPerso] = useState([])
  const [langue, setLangue] = useState(() => { try { return localStorage.getItem('rzc_lang') === 'en' ? 'en' : 'fr' } catch { return 'fr' } })   // langue choisie dans l'appli, français par défaut
  const [depot, setDepot] = useState({ titre: '', description: '', pour_tous: true, fichier: null })
  const [progression, setProgression] = useState(null)
  const charger = () => {
    tutosAPI.officiels().then(r => { setOfficiels(r.data.tutos); setEnPrep(r.data.en_preparation); setCompte(r.data.total ? { prets: r.data.prets, total: r.data.total } : null) }).catch(() => setOfficiels([]))
    tutosAPI.liste().then(r => setPerso(r.data?.results || r.data || [])).catch(() => {})
  }
  useEffect(charger, [])
  // Pendant le téléchargement (fait par le serveur, un peu chaque minute) : actualiser toutes les 30 s
  useEffect(() => { if (!enPrep) return; const id = setInterval(charger, 30000); return () => clearInterval(id) }, [enPrep]) // eslint-disable-line react-hooks/exhaustive-deps
  const deposer = async () => {
    if (!depot.titre.trim() || !depot.fichier) return toast.error('Titre et fichier vidéo requis')
    const fd = new FormData()
    fd.append('titre', depot.titre); fd.append('description', depot.description)
    fd.append('pour_tous', depot.pour_tous ? 'true' : 'false'); fd.append('fichier', depot.fichier)
    try {
      setProgression(0)
      await tutosAPI.deposer(fd, e => e.total && setProgression(Math.round(e.loaded * 100 / e.total)))
      toast.success('Vidéo ajoutée'); setDepot({ titre: '', description: '', pour_tous: true, fichier: null }); charger()
    } catch (e) { toast.error(e?.response?.data?.fichier?.[0] || e?.response?.data?.detail || 'Échec du dépôt') }
    setProgression(null)
  }
  const supprimer = async (v) => { if (window.confirm(`Supprimer « ${v.titre} » ?`)) { await tutosAPI.supprimer(v.id).catch(() => {}); charger() } }
  const lecteur = (src) => <video controls preload="metadata" playsInline src={API_BASE + src} style={{ width: '100%', borderRadius: 10, background: '#000', marginTop: 8, maxHeight: 420 }}/>

  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, margin: '0 0 10px', flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 18, color: BLEU }}>🎬 Vidéos tutos</h2>
        <div style={{ display: 'flex', border: '1px solid #e2e8f0', borderRadius: 99, overflow: 'hidden' }}>
          {['fr', 'en'].map(l => <button key={l} onClick={() => setLangue(l)} style={{ border: 'none', padding: '5px 12px', fontWeight: 800, fontSize: 12, cursor: 'pointer',
            background: langue === l ? OR : '#fff', color: langue === l ? '#000' : '#64748b' }}>{l.toUpperCase()}</button>)}
        </div>
      </div>
      {officiels === null && <div style={{ color: '#64748b', fontSize: 13 }}>Chargement…</div>}
      {(officiels || []).map(t => {
        const src = t[`url_${langue}`] || t.url_fr || t.url_en
        return (
          <details key={t.code} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, marginBottom: 8, padding: '12px 14px' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700, color: BLEU, listStyle: 'none' }}>▶️ {langue === 'en' ? t.titre_en : t.titre}</summary>
            {src ? lecteur(src) : <div style={{ fontSize: 12.5, color: '#92400e', marginTop: 8 }}>Vidéo en préparation sur le serveur, revenez dans quelques minutes.</div>}
          </details>
        )
      })}
      {enPrep && compte && (
        <div style={{ fontSize: 12.5, color: '#92400e', fontWeight: 700, margin: '4px 0 10px' }}>
          ⏳ Vidéos en cours de récupération par le serveur : {compte.prets}/{compte.total} prêtes (la page se met à jour toute seule).
        </div>
      )}
      {enPrep && admin && (
        <Note>Pour tout récupérer immédiatement, sur le serveur : <code>docker compose exec backend python manage.py recuperer_tutos</code></Note>
      )}
      {perso.map(v => (
        <details key={v.id} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, marginBottom: 8, padding: '12px 14px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, color: BLEU, listStyle: 'none' }}>▶️ {v.titre}{!v.pour_tous && <span style={{ fontSize: 11, color: '#92400e' }}> · admins</span>}</summary>
          {v.description && <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>{v.description}</div>}
          {lecteur(v.url)}
          {admin && <button onClick={() => supprimer(v)} style={{ marginTop: 8, background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: 8, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Supprimer</button>}
        </details>
      ))}
      {admin && (
        <div style={{ border: `1px dashed ${OR}`, borderRadius: 12, padding: 14, background: '#fffbeb', marginTop: 8 }}>
          <div style={{ fontWeight: 700, color: '#92400e', marginBottom: 8 }}>➕ Ajouter une vidéo (MP4, 500 Mo max)</div>
          <div style={{ display: 'grid', gap: 8 }}>
            <input value={depot.titre} onChange={e => setDepot(d => ({ ...d, titre: e.target.value }))} placeholder="Titre" style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px' }}/>
            <input value={depot.description} onChange={e => setDepot(d => ({ ...d, description: e.target.value }))} placeholder="Description (facultatif)" style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px' }}/>
            <input type="file" accept="video/mp4,video/webm,video/quicktime" onChange={e => setDepot(d => ({ ...d, fichier: e.target.files?.[0] || null }))}/>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={depot.pour_tous} onChange={e => setDepot(d => ({ ...d, pour_tous: e.target.checked }))}/> Visible par tout le personnel (sinon : admins seulement)
            </label>
            <button onClick={deposer} disabled={progression !== null} style={{ background: OR, color: '#000', border: 'none', borderRadius: 10, padding: '9px 14px', fontWeight: 800, cursor: 'pointer' }}>
              {progression !== null ? `Envoi… ${progression} %` : 'Ajouter la vidéo'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Guides() {
  const [version, setVersion] = useState(null)
  const { user } = useStore()
  const admin = isAdminUser(user)
  useEffect(() => { api.get('/api/appli/android/info/').then(r => setVersion(r.data)).catch(() => {}) }, [])
  const [play, setPlay] = useState(false)      // appli venue du Play Store : on partage sa fiche, pas l'APK (règle de Google)
  useEffect(() => { duPlayStore().then(setPlay) }, [])
  const lien = play ? URL_PLAY_STORE : URL_APK_ANDROID
  const copierLien = () => navigator.clipboard?.writeText(lien).then(() => toast.success('Lien copié : collez-le dans WhatsApp / SMS'), () => {})

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '20px 16px 40px' }}>
      <h1 style={{ margin: 0, fontSize: 24, color: BLEU }}>📘 Guides</h1>
      <p style={{ margin: '4px 0 18px', color: '#64748b', fontSize: 14 }}>Vidéos pour bien utiliser l'appli{admin ? ', et les procédures d\'administration (réservées aux admins)' : ''}.</p>

      <VideosTutos admin={admin}/>
      {admin && <>
      <h2 style={{ margin: '6px 0 10px', fontSize: 18, color: BLEU }}>🛠️ Procédures d&apos;administration</h2>

      <Guide icone="📲" titre="Installer l'appli (à envoyer au personnel)" resume="Lien de téléchargement, Android et iPhone" ouvert>
        <p style={{ margin: '0 0 6px' }}>Lien à partager (WhatsApp, SMS, affiche) — toujours la dernière version{version?.version ? ` (actuellement ${version.version})` : ''} :</p>
        <Commande>{lien}</Commande>
        <button onClick={copierLien} style={{ background: OR, color: '#000', border: 'none', borderRadius: 10, padding: '9px 14px', fontWeight: 800, cursor: 'pointer' }}>📋 Copier le lien</button>
        <p style={{ margin: '12px 0 4px', fontWeight: 700 }}>Android</p>
        <Etapes>
          {play ? <li>Ouvrir le lien sur le téléphone : la fiche s'ouvre dans le Play Store.</li> : <>
          <li>Ouvrir le lien sur le téléphone → le fichier <b>SiteLife.apk</b> se télécharge.</li>
          <li>L'ouvrir ; si demandé, autoriser « Installer des applis inconnues » pour le navigateur.</li></>}
          <li>Installer, ouvrir, se connecter, puis <b>Autoriser</b> les notifications.</li>
        </Etapes>
        <p style={{ margin: '8px 0 4px', fontWeight: 700 }}>iPhone</p>
        <Etapes>
          <li>Ouvrir l'adresse de l'appli dans <b>Safari</b>.</li>
          <li>Bouton Partager → « Sur l'écran d'accueil ».</li>
          <li>Ouvrir l'appli depuis l'icône, puis activer les notifications.</li>
        </Etapes>
        <Note>Les nouvelles versions s'installent par-dessus l'ancienne : données et connexion conservées.</Note>
      </Guide>

      <Guide icone="🔔" titre="Notifications du téléphone" resume="Tester, dépanner, son sur Xiaomi">
        <p style={{ margin: 0 }}><b>Sur le téléphone :</b> Mon compte → Sécurité → carte « Notifications du téléphone » : état de l'inscription, « Réessayer l'inscription », « Envoyer un test ».</p>
        <p style={{ margin: '8px 0 0' }}><b>Pas de son :</b> Paramètres du téléphone → Notifications → SiteLife → activer le son pour « Alertes SiteLife » et « Notifications SiteLife » (Xiaomi les coupe souvent).</p>
        <p style={{ margin: '8px 0 0' }}><b>Test depuis le serveur</b> (appli fermée) :</p>
        <Commande>{`cd /opt/stacks/rzi-camp && docker compose exec backend python manage.py shell -c "
from evenements.models import AppareilPushNatif as A; from evenements import push
print('Inscrits :', list(A.objects.values_list('user__username','plateforme')))
for a in A.objects.all(): push.envoyer([a.user_id], '🔔 Test SiteLife', 'Test', '/', tag='test')"`}</Commande>
        <p style={{ margin: '8px 0 0' }}><b>Qui reçoit les événements :</b> Paramétrage → Groupes de diffusion (copie de tous les événements + catégories par groupe).</p>
        <Note>La clé Firebase du serveur est dans <code>.env</code> (<code>FCM_SERVICE_ACCOUNT_JSON</code>). Ne jamais la partager.</Note>
      </Guide>

      <Guide icone="🆕" titre="Publier une nouvelle version de l'appli (APK)" resume="Seulement pour icône, nom, permissions, nouveau module">
        <p style={{ margin: 0 }}>Les changements d'écrans arrivent tout seuls. Une nouvelle APK n'est nécessaire que pour un changement natif.</p>
        <Etapes>
          <li>Plateforme de code → onglet <b>Actions</b> → « Android — construire l'application » → <b>Run workflow</b> (numéro de version).</li>
          <li>Environ 5 minutes plus tard, le lien d'installation ci-dessus donne la nouvelle version.</li>
        </Etapes>
        <Note rouge>Ne JAMAIS relancer « Android — créer la clé de signature » : sinon plus aucune mise à jour ne s'installe par-dessus. Garder le mot de passe <code>ANDROID_KEY_PASSWORD</code> en lieu sûr. La clé chiffrée est conservée automatiquement chaque mois.</Note>
      </Guide>

      <Guide icone="💬" titre="WhatsApp (API Meta)" resume="Copie des notifications sur WhatsApp — payant, carte de l'entreprise">
        <Etapes>
          <li>Puce dédiée (non utilisée dans l'appli WhatsApp).</li>
          <li>developers.facebook.com → Créer une app (Entreprise) → produit WhatsApp → ajouter le numéro.</li>
          <li>Business Manager → Paiements : carte de l'entreprise (les cartes prépayées sont souvent refusées).</li>
          <li>Modèle de message « Utilitaire », langue Français, corps : <code>SiteLife : {'{{1}}'}</code>.</li>
          <li>Utilisateur système → jeton permanent (permissions whatsapp_business_messaging et _management).</li>
          <li>Paramétrage → WhatsApp : fournisseur <code>meta</code>, Phone Number ID, jeton, nom du modèle, langue <code>fr</code>.</li>
        </Etapes>
        <p style={{ margin: 0 }}>Catégories envoyées (maintenance, voyages, alertes, autres) : interrupteurs dans Paramétrage → WhatsApp.</p>
      </Guide>

      <Guide icone="💾" titre="Sauvegardes et restauration" resume="Automatiques chaque nuit · une par mois gardée pour toujours">
        <p style={{ margin: 0 }}>État et téléchargement d'une copie : <b>Diagnostic → Sauvegardes automatiques</b>. Télécharger une copie au moins une fois par mois et la garder hors du serveur.</p>
        <p style={{ margin: '8px 0 0' }}><b>Vérifier sur le serveur :</b></p>
        <Commande>{'cd /opt/stacks/rzi-camp && docker compose logs --tail 5 sauvegarde && ls -lh backups/ | tail -5'}</Commande>
        <p style={{ margin: '8px 0 0' }}><b>Restaurer</b> (l'appli reprend les données de la sauvegarde, confirmation « OUI » demandée ; la base actuelle est gardée à part) :</p>
        <Commande>{'cd /opt/stacks/rzi-camp && ls -lh backups/\n./deploy/restore.sh backups/rzi_camp_AAAAMMJJ_HHMMSS.dump backups/media_AAAAMMJJ_HHMMSS.tgz'}</Commande>
        <p style={{ margin: '8px 0 0' }}><b>Revenir en arrière</b> si ce n'était pas la bonne sauvegarde :</p>
        <Commande>{'cd /opt/stacks/rzi-camp && ./deploy/restore.sh --annuler'}</Commande>
      </Guide>

      <Guide icone="🛟" titre="Serveur de secours" resume="Copie automatique des sauvegardes vers un autre serveur">
        <Commande>{`cd /opt/stacks/rzi-camp && git pull
mkdir -p deploy/cle-secours && ssh-keygen -t ed25519 -f deploy/cle-secours/id_ed25519 -N ""
ssh-copy-id -i deploy/cle-secours/id_ed25519.pub UTILISATEUR@IP_DU_SERVEUR_DE_SECOURS
cp deploy/backup.conf.example deploy/backup.conf && nano deploy/backup.conf
docker compose up -d --build && sleep 30 && docker compose logs --tail 5 sauvegarde`}</Commande>
        <p style={{ margin: 0 }}>Résultat attendu : « Copie vers le serveur de secours terminée » (visible aussi dans Diagnostic).</p>
      </Guide>

      <Guide icone="🚀" titre="Mettre le serveur à jour" resume="Après chaque correction">
        <Commande>{'cd /opt/stacks/rzi-camp && git pull && docker compose up -d --build'}</Commande>
        <p style={{ margin: 0 }}>Les téléphones reçoivent la nouvelle interface d'eux-mêmes (Mon compte → Sécurité → « Mise à jour de l'appli » pour vérifier).</p>
      </Guide>

      <Guide icone="🎬" titre="Vidéos tutos : mettre à jour" resume="Après modification des tutoriels (voix, captures)">
        <Etapes>
          <li>Plateforme de code → Actions → « Tutos — rendre les vidéos » → Run workflow (vide = toutes, ou ex. <code>T01 T04</code>).</li>
          <li>Le serveur télécharge tout seul les vidéos manquantes à la prochaine ouverture de cette page.</li>
          <li>Pour remplacer une vidéo déjà présente : la supprimer du serveur, elle sera reprise à jour.</li>
        </Etapes>
        <Commande>{'cd /opt/stacks/rzi-camp && docker compose exec backend sh -c "rm -f /app/media/tutos/T01_*.mp4"'}</Commande>
      </Guide>

      <Guide icone="🧰" titre="Dépannage" resume="Connexion, appli, serveur">
        <p style={{ margin: 0 }}><b>Le serveur tourne-t-il ?</b></p>
        <Commande>{'cd /opt/stacks/rzi-camp && docker compose ps && docker compose logs --tail 40 backend'}</Commande>
        <p style={{ margin: '8px 0 0' }}><b>Ce que l'appli du téléphone envoie</b> (juste après un essai) :</p>
        <Commande>{'cd /opt/stacks/rzi-camp && docker compose logs --since 3m frontend | grep -iE "android|wv\\)" | tail -15'}</Commande>
        <p style={{ margin: '8px 0 0' }}>Le message sous « Se connecter » dit la vraie cause : serveur injoignable, erreur du serveur, ou identifiants.</p>
      </Guide>
      </>}
    </div>
  )
}
