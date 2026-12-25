// Visuels du Play Store et de l'App Store : vrais écrans de l'appli, données fictives (voir LISEZMOI.md).
// node captures.mjs <jeton.json> <dossier store-assets>     (appli servie sur http://localhost:5173)
import { createRequire } from 'module'; import fs from 'fs'; import path from 'path'
const { chromium } = createRequire(process.env.PLAYWRIGHT || '/usr/lib/node_modules/')('playwright')
const [, , JETON, SORTIE] = process.argv, T = JSON.parse(fs.readFileSync(JETON))
const ECRANS = [
  ['01-connexion', '/login', 'Votre accès personnel', 'Compte créé par l\'administration du camp'],
  ['02-accueil', '/', 'Toute la vie au camp', 'Prochain trajet, repas, demandes'],
  ['03-repas', '/restauration', 'Vos repas avec un QR code', 'Présentez-le au restaurant'],
  ['04-demandes', '/demandes', 'Vos demandes de voyage', 'De l\'envoi à la validation'],
  ['05-maintenance', '/maintenance', 'Une panne ? Signalez-la', 'Et suivez la réparation'],
  ['06-evenements', '/evenements', 'Les événements du camp', 'Réunions, loisirs, sport'],
  ['07-notifications', '/notifications', 'Rien ne vous échappe', 'Voyages, interventions, informations'],
  ['08-sos', '/sos', 'SOS en deux secondes', 'La sécurité et le médical sont prévenus'],
]
const FORMATS = { android: [1080, 1920, 300], ios: [1320, 2868, 440] }
const b = await chromium.launch()
const visuel = async (format, [nom, page, titre, sous]) => {
  const [l, h, haut] = FORMATS[format], large = Math.round(l * 0.86), echelle = large / 390
  const c = await b.newContext({ viewport: { width: 390, height: Math.ceil((h - haut) / echelle) }, deviceScaleFactor: echelle, isMobile: true, hasTouch: true, locale: 'fr-FR', permissions: ['geolocation'], geolocation: { latitude: 8.1118, longitude: -6.8232 } })
  const p = await c.newPage(); p.on('pageerror', e => console.log('ERREUR', nom, e.message))
  if (page !== '/login') await p.addInitScript(t => { localStorage.setItem('access_token', t); localStorage.setItem('refresh_token', t); localStorage.setItem('rzi_push_masque', String(Date.now() + 9e8)) }, T)
  await p.goto('http://localhost:5173' + page); await p.waitForTimeout(3500)
  await p.addStyleTag({ content: '.push-invite,.pwa-invite{display:none!important}' })
  for (let i = 0; i < 4 && page !== '/login'; i++) { const x = p.getByRole('button', { name: /^(✕|×|Fermer)$/ }).last(); if (await x.isVisible().catch(() => false)) { await x.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(500) } }
  const img = (await p.screenshot()).toString('base64'); await c.close()
  const k = l / 1080, q = await b.newPage({ viewport: { width: l, height: h } })
  await q.setContent(`<style>*{box-sizing:border-box;margin:0}body{width:${l}px;height:${h}px;overflow:hidden;background:linear-gradient(160deg,#081B3D,#0F2A5C);font-family:"IBM Plex Sans",Arial,sans-serif;color:#fff;text-align:center;padding-top:${haut * 0.21}px}
    h1{font-size:${66 * k}px;line-height:1.1;font-weight:700}p{font-size:${36 * k}px;margin-top:${14 * k}px;color:#F0C24A;font-weight:500}
    img{position:absolute;left:${(l - large) / 2}px;top:${haut}px;width:${large}px;border-radius:${44 * k}px ${44 * k}px 0 0;box-shadow:0 0 0 ${5 * k}px #D4A017}</style>
    <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@500;700&display=swap" rel="stylesheet"><h1>${titre}</h1><p>${sous}</p><img src="data:image/png;base64,${img}">`)
  await q.evaluate(() => document.fonts.ready); await q.waitForTimeout(300)
  await q.screenshot({ path: path.join(SORTIE, format, nom + '.png') }); await q.close()
}
const file = Object.keys(FORMATS).flatMap(f => ECRANS.map(e => [f, e]))
await Promise.all([0, 1, 2, 3].map(async () => { for (let x; (x = file.shift());) await visuel(...x) }))
await b.close()
