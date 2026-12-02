// Push NATIF (FCM) pour l'app compilée Capacitor Android/iOS — distinct de utils/push.js (Web Push,
// PWA/navigateur, désactivé exprès sur plateforme native car un WebView fermé ne reçoit rien via le
// Push API web). Import dynamique du plugin : ce fichier doit rester sans effet sur le build web
// (pas de WebPlugin natif chargé) et ne JAMAIS faire planter l'app si le plugin ou les credentials
// serveur (FCM_SERVICE_ACCOUNT_JSON) ne sont pas encore configurés.
import { pushAPI } from '../api'

export const pushNatifSupporte = () => !!window.Capacitor?.isNativePlatform?.()

let brancheEcoute = false

// Journal des étapes (affiché par Mon compte → Sécurité → Notifications) : chaque arrêt de
// activerPushNatif() dit POURQUOI, au lieu d'un échec silencieux.
export const journalPush = { etape: 'non_demarre', detail: '', jeton: false, serveur: '' }
const noter = (etape, detail = '') => { journalPush.etape = etape; journalPush.detail = String(detail || ''); return false }

// Demande la permission système puis enregistre l'appareil auprès de Firebase (register()) ; le jeton
// FCM arrive de façon asynchrone via l'événement 'registration', jamais en retour direct de register().
export async function activerPushNatif() {
  if (!pushNatifSupporte()) return noter('pas_natif')
  const { Capacitor, registerPlugin } = await import('@capacitor/core')
  // Android : sans Firebase configuré dans l'APK (google-services.json), register() fait PLANTER
  // l'application. Le module natif « Natif » (NatifPlugin.java) dit si Firebase est présent ;
  // une APK trop ancienne pour l'avoir n'active donc jamais le push natif.
  if (Capacitor.getPlatform() === 'android') {
    if (!Capacitor.isPluginAvailable('Natif')) return noter('module_natif_absent')
    const infos = await registerPlugin('Natif').infos().catch(e => noter('module_natif_erreur', e?.message) || null)
    if (!infos?.firebase) return noter('firebase_absent')
  }
  if (!Capacitor.isPluginAvailable('PushNotifications')) return noter('module_push_absent')
  const { PushNotifications } = await import('@capacitor/push-notifications')
  let etat = await PushNotifications.checkPermissions()
  if (etat.receive !== 'granted') etat = await PushNotifications.requestPermissions()
  if (etat.receive !== 'granted') return noter('permission_refusee', etat.receive)

  if (!brancheEcoute) {
    brancheEcoute = true
    PushNotifications.addListener('registration', (jeton) => {
      journalPush.jeton = true
      noter('jeton_recu')
      const plateforme = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android'
      pushAPI.enregistrerTokenNatif(jeton.value, plateforme)
        .then(() => { journalPush.serveur = 'ok'; noter('inscrit') })
        .catch(e => { journalPush.serveur = `erreur ${e?.response?.status || 'réseau'}`; noter('serveur_refuse', journalPush.serveur) })
    })
    PushNotifications.addListener('registrationError', (err) => {
      noter('firebase_refuse', err?.error || err?.message || JSON.stringify(err))
      console.warn('push natif — enregistrement refusé par la plateforme', err)
    })
    // Notification reçue app ouverte au premier plan : le système ne l'affiche pas lui-même dans ce cas,
    // contrairement à l'app en arrière-plan/fermée (où android/iOS gèrent l'alerte sans code ici).
    PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
      const url = action.notification?.data?.url
      if (url) window.location.href = url
    })
  }
  // Canaux Android AVEC SON et vibration (le serveur choisit : alerte = priorité max, info = haute).
  // Sans canal à importance haute, certains téléphones (Xiaomi…) affichent la notification sans bruit.
  if (Capacitor.getPlatform() === 'android') {
    await PushNotifications.createChannel({ id: 'sitelife_alertes', name: 'Alertes SiteLife', description: 'SOS, alertes, sécurité',
      importance: 5, visibility: 1, vibration: true, lights: true }).catch(() => {})
    await PushNotifications.createChannel({ id: 'sitelife_infos', name: 'Notifications SiteLife', description: 'Événements, maintenance, voyages',
      importance: 4, visibility: 1, vibration: true }).catch(() => {})
  }
  noter('inscription_en_cours')
  try { await PushNotifications.register() } catch (e) { return noter('firebase_refuse', e?.message) }
  return true
}

export const LIBELLES_PUSH = {
  non_demarre: "Pas encore lancé (ouvrez l'appli connecté)",
  pas_natif: "Navigateur : notifications web (pas l'appli installée)",
  module_natif_absent: 'APK trop ancienne : installez la dernière version',
  module_natif_erreur: 'Module natif en erreur',
  firebase_absent: "Firebase absent de cette APK : installez la dernière version",
  module_push_absent: 'Module de notifications absent de cette APK',
  permission_refusee: 'Notifications refusées : autorisez-les dans les réglages du téléphone (Applications → SiteLife → Notifications)',
  inscription_en_cours: 'Inscription auprès de Firebase en cours…',
  firebase_refuse: 'Firebase a refusé l\'inscription',
  jeton_recu: 'Jeton reçu, envoi au serveur…',
  serveur_refuse: 'Le serveur a refusé l\'inscription',
  inscrit: '✅ Téléphone inscrit : les notifications arrivent même appli fermée',
}
