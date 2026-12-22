// PowerPoint du rapport d'un événement (22/12/2026, demande d'Edgar) : reprend l'habillage de la
// page (bandeau nuit à courbes de niveau, or, cartes blanches), un message clair en titre de chaque
// diapo (utils/messagesRapport.js). Volontairement PAS une image de l'écran : textes et graphiques
// sont natifs, donc nets au vidéoprojecteur, modifiables, et identiques depuis un téléphone.
// pptxgenjs (≈ 400 Ko) n'est chargé qu'au clic. Aucune liste de noms d'absents / présents.
import { messagesRapport, sansEmoji, libelleHeure, pl } from './messagesRapport'

const OR = 'F2A600', NUIT = '0B1120', FOND = 'F4F6FA', ENCRE = '0F172A', TEXTE = '475569', GRIS = 'CBD5E1', BLEU = '257DE0', ORANGE = 'F47230', AQUA = '00B894', BRUN = 'B45309'
const L = 13.333, H = 7.5, BANDE = 1.75, M = 0.6
const POLICE = 'Calibri', CHIFFRES = 'Consolas'   // présentes sur tout poste Office (les polices du site ne le sont pas)

const fmtJour = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const fmtH = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

/** Le décor du bandeau de la page (dégradé nuit, halo doré, courbes de niveau), dessiné en image. */
function decor(largeur, hauteur) {
  const c = document.createElement('canvas')
  c.width = Math.round(largeur * 144); c.height = Math.round(hauteur * 144)
  const x = c.getContext('2d')
  if (!x) return null
  const { width: w, height: h } = c
  const g = x.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, '#0b1120'); g.addColorStop(.55, '#111a2e'); g.addColorStop(1, '#1a1408')
  x.fillStyle = g; x.fillRect(0, 0, w, h)
  const halo = x.createRadialGradient(w * .84, h * .1, 0, w * .84, h * .1, w * .5)
  halo.addColorStop(0, 'rgba(242,166,0,.26)'); halo.addColorStop(1, 'rgba(242,166,0,0)')
  x.fillStyle = halo; x.fillRect(0, 0, w, h)
  x.strokeStyle = 'rgba(242,166,0,.15)'; x.lineWidth = 2
  for (let i = 0; i < 9; i++) {
    x.beginPath()
    x.ellipse(w * .84, h * .12, w * (.07 + i * .07), w * (.032 + i * .04), (-12 + i * 2) * Math.PI / 180, 0, 2 * Math.PI)
    x.stroke()
  }
  return c.toDataURL('image/jpeg', .9)
}

export async function creerRapportPptx(r) {
  const { default: PptxGenJS } = await import('pptxgenjs')
  const pres = new PptxGenJS()
  pres.layout = 'LAYOUT_WIDE'
  pres.title = `Rapport — ${r.evenement.titre}`
  pres.theme = { headFontFace: POLICE, bodyFontFace: POLICE }
  const { evenement: e, participation: p, diffusion: d, tickets: t } = r
  const b = r.boissons.total
  const msg = messagesRapport(r)
  const mesure = p.presence_mesuree && p.qr_personnels > 0
  const heure = libelleHeure(r.arrivees)
  const fondPlein = decor(L, H), fondBande = decor(L, BANDE)
  const S = pres.shapes, G = pres.charts
  // Décor dans deux masques : chaque image n'est enregistrée qu'une fois dans le fichier.
  pres.defineSlideMaster({ title: 'COUVERTURE', background: { color: NUIT }, objects: fondPlein ? [{ image: { data: fondPlein, x: 0, y: 0, w: L, h: H } }] : [] })
  pres.defineSlideMaster({
    title: 'CONTENU', background: { color: FOND },
    objects: [fondBande ? { image: { data: fondBande, x: 0, y: 0, w: L, h: BANDE } } : { rect: { x: 0, y: 0, w: L, h: BANDE, fill: { color: NUIT } } }],
    slideNumber: { x: L - M - 0.5, y: H - 0.42, w: 0.5, h: 0.25, fontFace: POLICE, fontSize: 11, color: TEXTE, align: 'right', margin: 0 },
  })

  const texte = (s, contenu, o) => s.addText(contenu, { fontFace: POLICE, color: ENCRE, margin: 0, ...o })
  // PowerPoint n'ajuste pas la taille tout seul à l'ouverture : elle est choisie selon la longueur.
  const taille = (t, ...paliers) => (paliers.find(([max]) => t.length <= max) || paliers[paliers.length - 1])[1]
  const carte = (s, x, y, w, h, titre) => {
    s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12, fill: { color: 'FFFFFF' }, line: { color: 'E2E8F0', width: 1 } })
    if (titre) texte(s, titre, { x: x + 0.3, y: y + 0.2, w: w - 0.6, h: 0.36, fontSize: 16, bold: true })
  }
  /** Diapo de contenu : bandeau (thème + message) puis fond clair. */
  const diapo = (theme, message) => {
    const s = pres.addSlide({ masterName: 'CONTENU' })
    texte(s, theme.toUpperCase(), { x: M, y: 0.3, w: 8, h: 0.3, fontSize: 13, bold: true, color: OR, charSpacing: 3 })
    texte(s, message, { x: M, y: 0.65, w: L - 2 * M, h: 0.95, fontSize: taille(message, [75, 28], [140, 25], [999, 20]), bold: true, color: 'FFFFFF', valign: 'top' })
    texte(s, `${e.titre} · ${new Date(e.date_debut).toLocaleDateString('fr-FR')}`, { x: M, y: H - 0.42, w: 10, h: 0.25, fontSize: 11, color: TEXTE })
    return s
  }
  const jauge = (s, pct, x, y, c, piste, encre, libelle) => {
    s.addChart(G.DOUGHNUT, [{ name: libelle, labels: [libelle, 'Reste'], values: [pct, 100 - pct] }], {
      x, y, w: c, h: c, holeSize: 80, chartColors: [OR, piste], showLegend: false, showTitle: false, showLabel: false, showPercent: false, showValue: false,
      dataBorder: { pt: 0, color: piste }, altText: `${libelle} : ${pct} %`,
    })
    texte(s, `${pct}%`, { x, y: y + c * .34, w: c, h: c * .2, align: 'center', valign: 'middle', fontFace: CHIFFRES, fontSize: Math.round(c * 13), bold: true, color: encre })
    texte(s, libelle, { x, y: y + c * .54, w: c, h: c * .11, align: 'center', valign: 'middle', fontSize: Math.round(c * 4.6), color: encre })
  }
  const axes = () => ({
    catAxisLabelColor: TEXTE, catAxisLabelFontFace: POLICE, catAxisLabelFontSize: 13, valAxisLabelColor: TEXTE, valAxisLabelFontFace: POLICE, valAxisLabelFontSize: 11,
    valAxisHidden: true, valAxisMinVal: 0, valAxisLineShow: false, valGridLine: { style: 'none' }, catGridLine: { style: 'none' }, catAxisLineShow: false,
  })
  const colonnes = (s, nom, points, couleur, x, y, w, h) => s.addChart(G.BAR, [{ name: nom, labels: points.map(q => q[0]), values: points.map(q => q[1]) }], {
    x, y, w, h, barDir: 'col', barGapWidthPct: 45, chartColors: [couleur], ...axes(),
    showValue: points.length <= 24, dataLabelPosition: 'outEnd', dataLabelColor: ENCRE, dataLabelFontFace: POLICE, dataLabelFontBold: true, dataLabelFontSize: 13, dataLabelFormatCode: '0', altText: nom,
  })
  /** Barre « réalisé / prévu » : libellé à gauche, valeurs à droite. */
  const barre = (s, x, y, w, libelle, valeur, part, couleur, detail) => {
    texte(s, libelle, { x, y, w: w * .55, h: 0.32, fontSize: 16, bold: true })
    texte(s, valeur, { x: x + w * .55, y, w: w * .45, h: 0.32, fontSize: 16, bold: true, align: 'right', fontFace: CHIFFRES })
    s.addShape(S.RECTANGLE, { x, y: y + 0.38, w, h: 0.16, fill: { color: 'E8EDF4' } })
    const l = w * Math.max(0, Math.min(100, part)) / 100
    if (l > 0) s.addShape(S.RECTANGLE, { x, y: y + 0.38, w: l, h: 0.16, fill: { color: couleur } })
    if (detail) texte(s, detail, { x, y: y + 0.6, w, h: 0.26, fontSize: 12, color: TEXTE })
  }

  // ── 1. Couverture ─────────────────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide({ masterName: 'COUVERTURE' })
    texte(s, "RAPPORT D'ÉVÉNEMENT", { x: 0.8, y: 0.8, w: 7, h: 0.35, fontSize: 15, bold: true, color: OR, charSpacing: 4 })
    const wTitre = mesure ? 7.4 : 11.6
    texte(s, e.titre, { x: 0.8, y: 1.5, w: wTitre, h: 1.9, fontSize: taille(e.titre, [40, 46], [75, 34], [999, 25]), bold: true, color: 'FFFFFF', valign: 'top' })
    texte(s, [fmtJour(e.date_debut), `${fmtH(e.date_debut)}${e.date_fin ? ` à ${fmtH(e.date_fin)}` : ''}`, e.lieu].filter(Boolean).join('  ·  '),
      { x: 0.8, y: 3.55, w: wTitre, h: 0.7, fontSize: 18, color: 'CBD5E1', valign: 'top' })
    texte(s, msg.couverture, { x: 0.8, y: 4.9, w: wTitre, h: 1.3, fontSize: 28, bold: true, color: OR, valign: 'top' })
    if (mesure) jauge(s, p.taux_presence, 8.6, 1.75, 4, '2A3346', 'FFFFFF', 'de présence')
  }

  // ── 2. À retenir ──────────────────────────────────────────────────────────────────────────
  if (msg.retenir.length) {
    const s = diapo('À retenir', `${pl(p.participants, 'participant')}${t.utilises && mesure ? `, dont ${t.utilises} avec un ticket papier` : ''}`)
    const chiffres = [
      d.notifies > 0 && [`${d.taux_lecture}%`, 'ont lu la notification'],
      mesure && [`${p.taux_presence}%`, 'des invités présents'],
      t.imprimes > 0 && [`${t.taux}%`, 'des tickets papier utilisés'],
      b.boissons_prevues > 0 && [`${b.taux}%`, 'des boissons servies'],
    ].filter(Boolean)
    const w = (L - 2 * M - 0.25 * (chiffres.length - 1)) / (chiffres.length || 1)
    chiffres.forEach(([v, l], i) => {
      const x = M + i * (w + 0.25)
      carte(s, x, 2.05, w, 1.55)
      texte(s, v, { x: x + 0.3, y: 2.2, w: w - 0.6, h: 0.75, fontFace: CHIFFRES, fontSize: 40, bold: true })
      texte(s, l, { x: x + 0.3, y: 2.98, w: w - 0.6, h: 0.4, fontSize: 15, color: TEXTE })
    })
    const y0 = chiffres.length ? 3.85 : 2.05
    carte(s, M, y0, L - 2 * M, 6.85 - y0)
    texte(s, msg.retenir.map((m, i) => ({ text: m, options: { bullet: { indent: 18 }, breakLine: i < msg.retenir.length - 1, paraSpaceAfter: 7 } })),
      { x: M + 0.35, y: y0 + 0.2, w: L - 2 * M - 0.7, h: 6.45 - y0, fontSize: 19, valign: 'middle' })
  }

  // ── 3. Affluence ──────────────────────────────────────────────────────────────────────────
  if (msg.affluence) {
    const s = diapo('Affluence', msg.affluence)
    carte(s, M, 2.05, 8.9, 4.8, "Arrivées par quart d'heure")
    colonnes(s, 'Arrivées', r.arrivees.map(a => [heure(a), a.arrivees]), BLEU, M + 0.15, 2.65, 8.6, 4.1)
    const der = r.arrivees[r.arrivees.length - 1]
    ;[['Première arrivée', heure(r.arrivees[0]), 'premier créneau'], ['Pic', heure(r.pic_arrivees), `${pl(r.pic_arrivees.arrivees, 'arrivée')} en 15 min`], ['Dernière arrivée', heure(der), `${pl(der.cumul, 'personne')} au total`]].forEach(([l, v, q], i) => {
      const y = 2.05 + i * 1.65
      carte(s, 9.75, y, L - M - 9.75, 1.5)
      texte(s, l, { x: 10.05, y: y + 0.17, w: 2.4, h: 0.28, fontSize: 14, color: BRUN, bold: true })
      texte(s, v, { x: 10.05, y: y + 0.45, w: 2.4, h: 0.55, fontFace: CHIFFRES, fontSize: 28, bold: true })
      texte(s, q, { x: 10.05, y: y + 1.03, w: 2.4, h: 0.28, fontSize: 13, color: TEXTE })
    })
  }

  // ── 4 et 5. Sociétés, départements ────────────────────────────────────────────────────────
  const groupes = (theme, message, lignes, mot) => {
    const s = diapo(theme, message)
    const top = lignes.slice(0, 8)
    carte(s, M, 2.05, 7.4, 4.8, 'Présents et absents')
    s.addChart(G.BAR, [
      { name: 'Présents', labels: top.map(l => l.nom), values: top.map(l => l.presents) },
      { name: 'Absents', labels: top.map(l => l.nom), values: top.map(l => l.invites - l.presents) },
    ], {
      x: M + 0.15, y: 2.6, w: 7.1, h: 4.15, barDir: 'bar', barGrouping: 'stacked', barGapWidthPct: 50, chartColors: [BLEU, GRIS], ...axes(), catAxisOrientation: 'maxMin',
      showLegend: true, legendPos: 'b', legendFontFace: POLICE, legendFontSize: 13, legendColor: TEXTE, altText: `Présents et absents par ${mot}`,
    })
    const cel = (v, o = {}) => ({ text: String(v), options: { fontFace: POLICE, fontSize: 14, color: ENCRE, valign: 'middle', border: [{ type: 'none' }, { type: 'none' }, { type: 'solid', pt: 0.75, color: 'E2E8F0' }, { type: 'none' }], ...o } })
    carte(s, 8.25, 2.05, L - M - 8.25, 4.8)
    const tete = { bold: true, fontSize: 13, color: TEXTE }
    s.addTable([[cel(mot[0].toUpperCase() + mot.slice(1), tete), cel('Présents', { ...tete, align: 'right' }), cel('Taux', { ...tete, align: 'right' })],
      ...top.map(l => [cel(l.nom.length > 16 ? `${l.nom.slice(0, 15)}…` : l.nom), cel(`${l.presents} / ${l.invites}`, { align: 'right' }), cel(`${l.taux} %`, { align: 'right', bold: true })])],
    { x: 8.5, y: 2.25, w: L - M - 8.75, colW: [1.98, 1.2, 0.8], rowH: Math.min(0.62, 4.1 / (top.length + 1)), margin: [0, 0.05, 0, 0.05] })
    if (lignes.length > top.length) texte(s, `Les 8 premiers sur ${lignes.length}.`, { x: 8.55, y: 6.45, w: 3.8, h: 0.28, fontSize: 12, color: TEXTE })
  }
  if (msg.societes) groupes('Présence par société', msg.societes, r.par_societe, 'société')
  if (msg.departements) groupes('Présence par département', msg.departements, r.par_departement, 'département')

  // ── 6. Boissons ───────────────────────────────────────────────────────────────────────────
  if (msg.boissons) {
    const s = diapo('Boissons', msg.boissons)
    carte(s, M, 2.05, 5.6, 4.8, 'Servies sur prévues, par catégorie')
    const cats = r.boissons.par_categorie.slice(0, 4)
    cats.forEach((c, i) => barre(s, M + 0.3, 2.85 + i * Math.min(1.35, 3.95 / cats.length), 5, sansEmoji(c.label), `${c.boissons_servies} / ${c.boissons_prevues}`, c.taux, ORANGE, `${c.taux} % servies`))
    carte(s, 6.45, 2.05, L - M - 6.45, 4.8, "Boissons servies par quart d'heure")
    if (r.boissons_quart_heure.length) colonnes(s, 'Boissons servies', r.boissons_quart_heure.map(q => [q.heure, q.boissons]), ORANGE, 6.55, 2.65, L - M - 6.65, 4.1)
    else texte(s, 'Aucune boisson servie.', { x: 6.75, y: 4.2, w: 5.6, h: 0.4, fontSize: 16, color: TEXTE, align: 'center' })
  }

  // ── 7. Service ────────────────────────────────────────────────────────────────────────────
  if (msg.service) {
    const s = diapo('Service', msg.service)
    const agents = r.boissons.par_agent, max = agents[0].boissons
    carte(s, M, 2.05, 5.9, 4.8, 'Boissons servies par agent')
    agents.slice(0, 5).forEach((a, i, l) => barre(s, M + 0.3, 2.85 + i * Math.min(1.1, 3.9 / l.length), 5.3, a.agent, String(a.boissons), 100 * a.boissons / max, i ? '334155' : OR))
    carte(s, 6.75, 2.05, L - M - 6.75, 4.8, 'Nombre de codes, selon les boissons reçues')
    colonnes(s, 'Codes', r.repartition_boissons.map(q => [pl(q.boissons, 'boisson'), q.codes]), AQUA, 6.85, 2.65, L - M - 6.95, 4.1)
  }

  // ── 8. Tickets occasionnels ───────────────────────────────────────────────────────────────
  if (msg.tickets) {
    const s = diapo('Tickets occasionnels', msg.tickets)
    carte(s, M, 2.05, 3.7, 4.8)
    jauge(s, t.taux, M + 0.45, 2.3, 2.8, 'E8EDF4', ENCRE, 'utilisés')
    ;[['Toutes les boissons reçues', t.epuises], ['Une partie seulement', t.utilises - t.epuises], ['Jamais présentés', t.jamais_utilises]].forEach(([l, n], i) => {
      texte(s, l, { x: M + 0.3, y: 5.3 + i * 0.36, w: 2.4, h: 0.32, fontSize: 14, color: TEXTE })
      texte(s, String(n), { x: M + 2.7, y: 5.3 + i * 0.36, w: 0.7, h: 0.32, fontSize: 16, bold: true, fontFace: CHIFFRES, align: 'right' })
    })
    texte(s, `Total : ${t.imprimes} tickets`, { x: M + 0.3, y: 6.4, w: 3.1, h: 0.3, fontSize: 14, bold: true, align: 'right' })
    carte(s, 4.55, 2.05, L - M - 4.55, 3.4, 'Par catégorie')
    t.par_categorie.slice(0, 3).forEach((c, i, l) => barre(s, 4.85, 2.65 + i * Math.min(1.2, 2.8 / Math.min(3, l.length)), L - M - 5.15, sansEmoji(c.label), `${c.utilises} / ${c.imprimes} tickets`, c.taux, OR, `${c.boissons_servies} sur ${c.boissons_prevues} boissons servies`))
    carte(s, 4.55, 5.6, L - M - 4.55, 1.25, 'Numéros jamais présentés')
    const nums = t.numeros_inutilises.join(' ; ')
    texte(s, nums ? (nums.length > 170 ? `${nums.slice(0, nums.lastIndexOf(' ;', 150))}… (liste complète dans l'application)` : nums) : 'Aucun : tous les tickets ont été présentés.', { x: 4.85, y: 6.12, w: L - M - 5.15, h: 0.6, fontSize: 14, color: TEXTE, valign: 'top' })
  }

  return pres.write({ outputType: 'blob' })
}

/** Crée le fichier et le télécharge (dans l'appli installée : menu « Partager », cf. fichiersNatifs). */
export async function telechargerRapportPptx(r) {
  const blob = await creerRapportPptx(r)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `Rapport - ${r.evenement.titre.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - ${String(r.evenement.date_debut).slice(0, 10)}.pptx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
