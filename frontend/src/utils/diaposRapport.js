// Les 2 diapos du rapport d'un événement, DESSINÉES (canvas) — 22/12/2026, Edgar : « 2 slides maximum,
// mais bien », puis « fait un truc de joli » : les graphiques standards de PowerPoint étaient vilains.
//   1. L'affiche de l'événement (ou un paysage minier) + la présence en personnages + la courbe d'arrivée
//   2. Des verres remplis au taux servi + le parcours des tickets + qui a servi / quelles sociétés
// Dessiner garantit le même rendu partout (téléphone, PC, Mac, sans nos polices). Textes = constats chiffrés.
import { messagesRapport, sansEmoji, libelleHeure, pl } from './messagesRapport'

export const L = 1920, H = 1080
const NUIT = '#0c1b3a', MARINE = '#14306b', OR = '#f5b301', TERRE = '#d9602b', CREME = '#fbf7ee', SABLE = '#e9e0cd', ENCRE = '#15233f', DOUX = '#5d6679', VERT = '#1f9d74'
const F = '"IBM Plex Sans", "Segoe UI", Roboto, "Helvetica Neue", sans-serif'
const nb = (n) => Number(n).toLocaleString('fr-FR')

function outils(x) {
  const police = (t, g = 400) => { x.font = `${g} ${t}px ${F}` }
  /** Texte sur 1 à `lignes` lignes ; réduit la taille jusqu'à ce que tout tienne. Renvoie le y sous le texte. */
  const texte = (t, px, y, o = {}) => {
    const { taille = 28, graisse = 400, couleur = ENCRE, max = 2000, lignes = 1, align = 'left', inter = 1.18, mini = 14 } = o
    let s = taille, rendu
    for (; ; s -= 1) {
      police(s, graisse)
      rendu = ['']
      for (const mot of String(t).split(' ')) {
        const essai = rendu[rendu.length - 1] ? `${rendu[rendu.length - 1]} ${mot}` : mot
        if (x.measureText(essai).width <= max || !rendu[rendu.length - 1]) rendu[rendu.length - 1] = essai
        else rendu.push(mot)
      }
      if (s <= mini || (rendu.length <= lignes && rendu.every(l => x.measureText(l).width <= max))) break
    }
    x.fillStyle = couleur; x.textAlign = align; x.textBaseline = 'alphabetic'
    rendu.slice(0, lignes).forEach((l, i) => {
      let v = i === lignes - 1 && rendu.length > lignes ? rendu.slice(i).join(' ') : l
      while (x.measureText(v).width > max && v.length > 2) v = `${v.replace(/…$/, '').slice(0, -1).trimEnd()}…`
      x.fillText(v, px, y + s * .8 + i * s * inter)
    })
    return y + Math.min(rendu.length, lignes) * s * inter
  }
  const large = (t, taille, graisse) => { police(taille, graisse); return x.measureText(t).width }
  const boite = (a, b, w, h, r, c) => { x.beginPath(); x.roundRect(a, b, w, h, r); x.fillStyle = c; x.fill() }
  return { texte, large, boite }
}

/** Paysage de fosse au couchant : décor quand l'événement n'a pas d'affiche. */
function paysage(x, w, h) {
  const ciel = x.createLinearGradient(0, 0, 0, h)
  ciel.addColorStop(0, '#12295c'); ciel.addColorStop(.3, '#6d3b66'); ciel.addColorStop(.47, '#dd6f3f'); ciel.addColorStop(.6, '#fbc863')
  x.fillStyle = ciel; x.fillRect(0, 0, w, h)
  const sy = h * .47, halo = x.createRadialGradient(w * .68, sy, 20, w * .68, sy, 420)
  halo.addColorStop(0, 'rgba(255,236,180,.95)'); halo.addColorStop(.16, 'rgba(255,214,120,.55)'); halo.addColorStop(1, 'rgba(255,200,90,0)')
  x.fillStyle = halo; x.fillRect(0, 0, w, h)
  x.fillStyle = '#fff3cf'; x.beginPath(); x.arc(w * .68, sy, 74, 0, 7); x.fill()
  const crete = (y0, ampl, c, f, d) => {
    x.beginPath(); x.moveTo(0, h)
    for (let i = 0; i <= w; i += 8) x.lineTo(i, y0 + Math.sin(i / f + d) * ampl + Math.sin(i / (f * .37) + d * 2) * ampl * .35)
    x.lineTo(w, h); x.fillStyle = c; x.fill()
  }
  crete(h * .53, 26, '#a34a48', 150, 1); crete(h * .585, 24, '#5e2d50', 120, 3)
  // Chevalement
  x.strokeStyle = '#1b1838'; x.lineCap = 'round'; x.lineWidth = 9
  const cx = w * .26, cy = h * .34, bas = h * .62
  for (const [a, b, c, d] of [[cx - 12, cy, cx - 74, bas], [cx + 12, cy, cx + 74, bas], [cx + 12, cy, cx + 168, bas], [cx - 38, cy + 130, cx + 38, cy + 130], [cx - 24, cy + 62, cx + 24, cy + 62], [cx - 38, cy + 130, cx + 24, cy + 62], [cx - 58, cy + 215, cx + 38, cy + 130]]) { x.beginPath(); x.moveTo(a, b); x.lineTo(c, d); x.stroke() }
  x.lineWidth = 8; x.beginPath(); x.arc(cx, cy - 22, 34, 0, 7); x.stroke()
  x.lineWidth = 3; for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; x.beginPath(); x.moveTo(cx - 32 * Math.cos(a), cy - 22 - 32 * Math.sin(a)); x.lineTo(cx + 32 * Math.cos(a), cy - 22 + 32 * Math.sin(a)); x.stroke() }
  // Gradins de la fosse
  ;['#2a1f45', '#1d1a3d', '#121733', '#0c1b3a'].forEach((c, i) => crete(h * (.625 + i * .06), 12 - i * 2, c, 210 - i * 20, i * 2))
}

function personnage(x, px, py, h, c) {
  x.fillStyle = c
  x.beginPath(); x.arc(px, py + h * .17, h * .17, 0, 7); x.fill()
  x.beginPath(); x.roundRect(px - h * .23, py + h * .39, h * .46, h * .61, [h * .23, h * .23, h * .08, h * .08]); x.fill()
}

/** Verre rempli à `pct` % ; bière (mousse) ou soda (paille), selon la catégorie. */
function verre(x, px, py, w, h, pct, categorie) {
  const biere = categorie !== 'sucrerie', r = 16, retrait = w * .1
  const forme = (e = 0) => {
    x.beginPath(); x.moveTo(px + e, py + e); x.lineTo(px + retrait + e * .7, py + h - r - e); x.quadraticCurveTo(px + retrait + e, py + h - e, px + retrait + r + e, py + h - e)
    x.lineTo(px + w - retrait - r - e, py + h - e); x.quadraticCurveTo(px + w - retrait - e, py + h - e, px + w - retrait - e * .7, py + h - r - e); x.lineTo(px + w - e, py + e); x.closePath()
  }
  if (!biere) { x.strokeStyle = OR; x.lineWidth = 11; x.lineCap = 'round'; x.beginPath(); x.moveTo(px + w * .52, py + h * .86); x.lineTo(px + w * .72, py - 46); x.lineTo(px + w * .95, py - 62); x.stroke() }
  forme(); x.fillStyle = 'rgba(255,255,255,.12)'; x.fill()
  const niveau = py + h - 8 - (h - 16) * Math.min(100, pct) / 100
  if (pct > 0) {
    x.save(); forme(8); x.clip()
    const g = x.createLinearGradient(0, niveau, 0, py + h)
    if (biere) { g.addColorStop(0, '#ffc93c'); g.addColorStop(1, '#e58a00') } else { g.addColorStop(0, '#ff8a5c'); g.addColorStop(1, '#c93a2b') }
    x.fillStyle = g; x.fillRect(px, niveau, w, h)
    x.fillStyle = 'rgba(255,255,255,.35)'
    for (let i = 0; i < 16; i++) { const by = niveau + 40 + ((i * 53) % Math.max(20, py + h - niveau - 60)); x.beginPath(); x.arc(px + w * (.2 + ((i * 37) % 60) / 100), by, 3 + (i % 3) * 1.6, 0, 7); x.fill() }
    if (biere) { x.fillStyle = '#fff8e6'; x.fillRect(px, niveau, w, 20); for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(px + i * w / 8, niveau + 18, 15, 0, 7); x.fill() } }
    x.restore()
  }
  forme(); x.strokeStyle = 'rgba(255,255,255,.85)'; x.lineWidth = 6; x.lineJoin = 'round'; x.stroke()
  x.strokeStyle = 'rgba(255,255,255,.4)'; x.lineWidth = 7; x.lineCap = 'round'; x.beginPath(); x.moveTo(px + w * .17, py + h * .16); x.lineTo(px + w * .21, py + h * .62); x.stroke()
}

/** Courbe lissée qui ne dépasse jamais les points (cubique monotone de Fritsch-Carlson). */
function courbe(x, p) {
  const n = p.length - 1, d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]))
  const m = p.map((_, i) => i === 0 ? d[0] : i === n ? d[n - 1] : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]))
  x.moveTo(...p[0])
  for (let i = 0; i < n; i++) { const e = (p[i + 1][0] - p[i][0]) / 3; x.bezierCurveTo(p[i][0] + e, p[i][1] + m[i] * e, p[i + 1][0] - e, p[i + 1][1] - m[i + 1] * e, ...p[i + 1]) }
}

function diapo1(x, r, msg, affiche) {
  const { texte, large, boite } = outils(x), { evenement: e, participation: p, diffusion: d, tickets: t } = r
  const P = 760, mesure = p.presence_mesuree && p.attendus > 0
  x.fillStyle = CREME; x.fillRect(0, 0, L, H)

  // ── Panneau de gauche : l'affiche
  x.save(); x.beginPath(); x.rect(0, 0, P, H); x.clip()
  if (affiche) { const k = Math.max(P / affiche.width, H / affiche.height); x.drawImage(affiche, (P - affiche.width * k) / 2, (H - affiche.height * k) / 2, affiche.width * k, affiche.height * k) } else paysage(x, P, H)
  const voile = x.createLinearGradient(0, H * (affiche ? .4 : .58), 0, H)
  voile.addColorStop(0, 'rgba(12,27,58,0)'); voile.addColorStop(affiche ? .45 : .4, 'rgba(12,27,58,.8)'); voile.addColorStop(1, 'rgba(12,27,58,.97)')
  x.fillStyle = voile; x.fillRect(0, 0, P, H); x.restore()
  const jour = new Date(e.date_debut), date = jour.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const h = (v) => new Date(v).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  boite(70, 742, 74, 8, 4, OR)
  const yt = texte(e.titre, 70, 776, { taille: 78, graisse: 700, couleur: '#fff', max: P - 140, lignes: 2, inter: 1.06, mini: 34 })
  texte(date.charAt(0).toUpperCase() + date.slice(1), 70, yt + 18, { taille: 30, graisse: 500, couleur: '#fff', max: P - 140 })
  texte([`${h(e.date_debut)}${e.date_fin ? ` à ${h(e.date_fin)}` : ''}`, e.lieu].filter(Boolean).join(', '), 70, yt + 60, { taille: 28, couleur: '#d5dcec', max: P - 140 })

  // ── À droite : la présence, 100 personnages = 100 %
  const X = P + 90, W = L - X - 90
  const pct = mesure ? p.taux_presence : d.taux_lecture
  const g1 = mesure ? [p.participants, p.attendus] : [d.lus, d.notifies]
  texte(e.statut === 'annule' ? msg.participation : mesure ? 'Qui est venu ?' : 'Qui a lu l’invitation ?', X, 76, { taille: 34, graisse: 600, couleur: TERRE, max: W })
  const gros = nb(g1[0]); texte(gros, X - 6, 128, { taille: 190, graisse: 700, max: 470, mini: 90 })
  texte(mesure ? `${g1[0] > 1 ? 'personnes présentes' : 'personne présente'}` : 'ont lu la notification', X, 318, { taille: 36, graisse: 600, max: 470 })
  texte(`sur ${nb(g1[1])} ${mesure ? 'attendues' : 'personnes notifiées'}, soit ${pct} %`, X, 364, { taille: 30, couleur: DOUX, max: 470 })

  const cote = 41, gx = L - 90 - 10 * cote + 8, gy = 92
  for (let i = 0; i < 100; i++) personnage(x, gx + (i % 10) * cote + 14, gy + Math.floor(i / 10) * 40, 34, i < pct ? OR : '#ddd5c4')

  const lignes = [
    p.qr_personnels > 0 && ['Invités', `${nb(p.presents)} sur ${nb(p.qr_personnels)}`],
    p.qr_personnels > 0 && t.imprimes > 0 && ['Avec un ticket', `${nb(t.utilises)} sur ${nb(t.imprimes)}`],
    mesure && d.notifies > 0 && ['Notification lue', `${nb(d.lus)} sur ${nb(d.notifies)}`],
  ].filter(Boolean)
  const cw = W / Math.max(1, lignes.length)
  if (lignes.length) { boite(X, 520, W, 2, 0, SABLE) }
  lignes.forEach(([l, v], i) => {
    texte(l, X + i * cw, 548, { taille: 24, couleur: DOUX, max: cw - 30 })
    texte(v, X + i * cw, 582, { taille: 38, graisse: 700, max: cw - 30 })
  })

  // ── La courbe d'arrivée
  const a = r.arrivees
  if (msg.affluence) {
    const lib = libelleHeure(a), y0 = 960, haut = 190, tot = a[a.length - 1].cumul
    boite(X, 664, W, 2, 0, SABLE)
    texte(msg.affluence, X, 692, { taille: 32, graisse: 600, max: W })
    if (a.length > 2) {
      const xs = (i) => X + i * W / (a.length - 1), pts = a.map((q, i) => [xs(i), y0 - haut * q.cumul / tot])
      const g = x.createLinearGradient(0, y0 - haut, 0, y0); g.addColorStop(0, 'rgba(245,179,1,.55)'); g.addColorStop(1, 'rgba(245,179,1,.03)')
      x.beginPath(); courbe(x, pts); x.lineTo(X + W, y0); x.lineTo(X, y0); x.closePath(); x.fillStyle = g; x.fill()
      x.beginPath(); courbe(x, pts); x.strokeStyle = OR; x.lineWidth = 6; x.lineCap = 'round'; x.stroke()
      const pas = Math.ceil(a.length / 8), ip = a.findIndex(q => q.heure === r.pic_arrivees.heure && q.jour === r.pic_arrivees.jour)
      a.forEach((q, i) => { if (i % pas === 0) texte(lib(q), i === 0 ? X : i === a.length - 1 ? X + W : xs(i), y0 + 18, { taille: 22, couleur: DOUX, align: i === 0 ? 'left' : i === a.length - 1 ? 'right' : 'center' }) })
      if (ip >= 0) {
        const [bx, by] = pts[ip], m = `Pic : ${pl(r.pic_arrivees.arrivees, 'arrivée')} en 15 min`, lm = large(m, 22, 600) + 36, ex = Math.min(X + W - lm, Math.max(X, bx + 22)), ey = Math.min(y0 - 62, by + 16)
        x.beginPath(); x.arc(bx, by, 13, 0, 7); x.fillStyle = CREME; x.fill(); x.lineWidth = 6; x.strokeStyle = TERRE; x.stroke()
        boite(ex, ey, lm, 42, 21, TERRE); texte(m, ex + 18, ey + 11, { taille: 22, graisse: 600, couleur: '#fff' })
      }
    }
  }
}

function diapo2(x, r) {
  const { texte, boite } = outils(x), { tickets: t } = r, b = r.boissons.total
  const P = 760
  x.fillStyle = CREME; x.fillRect(0, 0, L, H)
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, MARINE); g.addColorStop(1, NUIT); x.fillStyle = g; x.fillRect(0, 0, P, H)

  // ── À gauche : les boissons, un verre par catégorie rempli au taux servi
  texte('Combien de boissons servies ?', 70, 76, { taille: 34, graisse: 600, couleur: OR, max: P - 140 })
  texte(nb(b.boissons_servies), 64, 128, { taille: 190, graisse: 700, couleur: '#fff', max: P - 140, mini: 90 })
  texte(`${b.boissons_servies > 1 ? 'boissons servies' : 'boisson servie'} sur ${nb(b.boissons_prevues)} prévues, soit ${b.taux} %`, 70, 318, { taille: 32, graisse: 500, couleur: '#dbe3f3', max: P - 140 })
  const cats = r.boissons.par_categorie.slice(0, 3), n = cats.length, lc = (P - 140) / Math.max(1, n), vw = Math.min(190, lc * .72)
  cats.forEach((c, i) => {
    const cx = 70 + lc * (i + .5)
    verre(x, cx - vw / 2, 500, vw, 290, c.taux, c.categorie)
    texte(`${c.taux} %`, cx, 822, { taille: 54, graisse: 700, couleur: '#fff', align: 'center', max: lc - 12 })
    const yl = texte(sansEmoji(c.label), cx, 884, { taille: 26, graisse: 500, couleur: '#fff', align: 'center', max: lc - 16, lignes: 2, mini: 20 })
    texte(`${nb(c.boissons_servies)} sur ${nb(c.boissons_prevues)}`, cx, yl + 10, { taille: 25, couleur: '#b9c5de', align: 'center', max: lc - 12 })
  })

  // ── À droite
  const X = P + 90, W = L - X - 90
  let y = 76
  if (t.imprimes > 0) {
    texte(`Que sont devenus les ${nb(t.imprimes)} tickets ?`, X, y, { taille: 34, graisse: 600, couleur: TERRE, max: W })
    const etats = [['tout reçu', t.epuises, VERT], ['reçu en partie', t.utilises - t.epuises, OR], ['jamais présentés', t.jamais_utilises, '#cfc6b3']]
    x.save(); x.beginPath(); x.roundRect(X, 146, W, 74, 37); x.clip()
    let xb = X
    etats.forEach(([, v, c]) => { const l = W * v / t.imprimes; x.fillStyle = c; x.fillRect(xb, 146, l + 1, 74); xb += l; if (v && xb < X + W - 2) { x.fillStyle = CREME; x.fillRect(xb - 3, 146, 6, 74) } })
    x.restore()
    etats.forEach(([l, v, c], i) => {
      const cx = X + i * W / 3
      boite(cx, 262, 14, 92, 7, c)
      texte(nb(v), cx + 34, 252, { taille: 72, graisse: 700, max: W / 3 - 50 })
      texte(l, cx + 34, 330, { taille: 26, couleur: DOUX, max: W / 3 - 50 })
    })
    y = 452; boite(X, y - 34, W, 2, 0, SABLE)
  }

  const listes = []
  const agents = r.boissons.par_agent.slice(0, 5), societes = r.par_societe.filter(l => l.nom !== '—' && l.presents > 0).slice(0, 5)
  if (agents.length) listes.push(['Qui a servi ?', agents.map(q => [q.agent, nb(q.boissons), q.boissons / agents[0].boissons]), MARINE])
  if (societes.length) listes.push(['Quelles sociétés sont venues ?', societes.map(q => [q.nom, `${q.presents} sur ${q.invites}`, q.presents / societes[0].presents]), OR])
  // Une seule liste : le rythme du service complète la page.
  const colonnes = listes.length < 2 && r.boissons_quart_heure.length > 2
  const large = listes.length === 2 || (colonnes && listes.length) ? (W - 70) / 2 : W
  listes.forEach(([titre, lignes, c], k) => {
    const px = X + k * (large + 70)
    texte(titre, px, y, { taille: 34, graisse: 600, couleur: TERRE, max: large })
    const pas = Math.min(118, (H - 80 - y - 80) / lignes.length)
    lignes.forEach(([nom, v, part], i) => {
      const ly = y + 78 + i * pas
      texte(v, px + large, ly, { taille: 30, graisse: 700, align: 'right' })
      texte(nom, px, ly, { taille: 28, graisse: 500, max: large - 150, mini: 22 })
      boite(px, ly + 44, large, 14, 7, SABLE); boite(px, ly + 44, Math.max(14, large * part), 14, 7, c)
    })
  })
  if (colonnes) {
    const q = r.boissons_quart_heure, px = listes.length ? X + large + 70 : X, m = Math.max(...q.map(v => v.boissons)), bas = H - 130, haut = bas - y - 130, lw = large / q.length
    texte('À quel rythme ?', px, y, { taille: 34, graisse: 600, couleur: TERRE, max: large })
    const pas = Math.ceil(q.length / 5)
    q.forEach((v, i) => {
      const hb = Math.max(8, haut * v.boissons / m), fort = v.boissons === m
      boite(px + i * lw + lw * .14, bas - hb, lw * .72, hb, [Math.min(12, lw * .3), Math.min(12, lw * .3), 0, 0], fort ? TERRE : '#edc77a')
      if (fort || q.length <= 8) texte(nb(v.boissons), px + (i + .5) * lw, bas - hb - 34, { taille: 24, graisse: 700, align: 'center' })
      if (i % pas === 0) texte(v.heure, px + (i + .5) * lw, bas + 14, { taille: 21, couleur: DOUX, align: 'center' })
    })
    texte("Boissons servies par quart d'heure", px, bas + 48, { taille: 22, couleur: DOUX, max: large })
  }
}

/** [{ image (data URL JPEG), texte }] — `texte` sert de description et de note de l'orateur. */
export async function dessinerDiapos(r, affiche = null) {
  try { await Promise.all([400, 500, 600, 700].map(g => document.fonts.load(`${g} 40px "IBM Plex Sans"`))) } catch { /* polices du système */ }
  const msg = messagesRapport(r), K = 1.5
  const faire = (dessin, texte) => {
    const c = document.createElement('canvas'); c.width = L * K; c.height = H * K
    const x = c.getContext('2d'); x.scale(K, K); dessin(x)
    return { image: c.toDataURL('image/jpeg', .93), texte }
  }
  const d = [faire(x => diapo1(x, r, msg, affiche), [r.evenement.titre, msg.participation, msg.affluence].filter(Boolean).join('. '))]
  if (r.boissons.total.boissons_prevues > 0) d.push(faire(x => diapo2(x, r), [msg.boissons, msg.tickets, msg.service].filter(Boolean).join('. ')))
  return d
}
