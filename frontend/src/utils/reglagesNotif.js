// Réglages de notification DU TÉLÉPHONE (bannière, son, vibration) — module local « Natif »
// (NatifPlugin.java, APK 1.5.0 et +). Sur une APK plus ancienne, ou dans le navigateur, renvoie null :
// l'écran affiche alors seulement la marche à suivre à la main.
import { Capacitor, registerPlugin } from '@capacitor/core'

const natif = () => (Capacitor?.isNativePlatform?.() && Capacitor.isPluginAvailable('Natif')) ? registerPlugin('Natif') : null

export async function etatNotifications() {
  const n = natif()
  if (!n) return null
  try { return await n.etatNotifications() } catch { return null }   // ancienne APK : méthode absente
}

export async function ouvrir(quoi, canal) {
  const n = natif()
  if (!n) return false
  try {
    if (quoi === 'demarrage') return (await n.ouvrirDemarrageAuto()).ok
    if (quoi === 'batterie') return (await n.ouvrirBatterie()).ok
    return (await n.ouvrirReglagesNotifications(canal ? { canal } : {})).ok
  } catch { return false }
}

/** Problèmes détectés, du plus bloquant au moins bloquant : [{ texte, action }] */
export function problemes(e) {
  if (!e) return []
  const p = []
  if (!e.activees) p.push({ texte: 'Notifications désactivées pour SiteLife', action: 'notifications' })
  for (const [id, nom] of [['sitelife_alertes', 'Alertes SiteLife'], ['sitelife_infos', 'Notifications SiteLife']]) {
    const c = e.canaux?.[id]
    if (!c) continue
    if (c.importance > 0 && c.importance < 4) p.push({ texte: `« ${nom} » : bannière désactivée (importance réduite)`, action: 'canal', canal: id })
    if (c.importance === 0) p.push({ texte: `« ${nom} » : désactivé`, action: 'canal', canal: id })
    if (c.importance > 0 && !c.son) p.push({ texte: `« ${nom} » : son coupé`, action: 'canal', canal: id })
    if (c.importance > 0 && !c.vibration) p.push({ texte: `« ${nom} » : vibration coupée`, action: 'canal', canal: id })
  }
  if (e.ne_pas_deranger) p.push({ texte: 'Mode « Ne pas déranger » / « Urgences seulement » actif : ni son ni bannière', action: null })
  return p
}

export const estXiaomi = e => /xiaomi|redmi|poco/i.test(e?.fabricant || '')
