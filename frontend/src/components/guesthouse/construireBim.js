// Construction procédurale d'une maquette « type BIM » à partir des données RÉELLES (niveaux,
// appartements, pièces, géométrie saisie) : dalles béton, façade vitrée, cloisons avec portes,
// sols par type de pièce, mobilier selon le type (lit, canapé, cuisine, sanitaires…).
// Coupe horizontale (comme une vue en plan BIM) : murs coupés à 1,30 m pour voir l'intérieur.
// Rien n'est inventé côté données : le mobilier n'est qu'un symbole du TYPE de pièce saisi.
import * as THREE from 'three'
import { COULEURS_ETAT, LIBELLES_ETAT, disposerPieces } from '../../utils/guestHouse3d'
import { creerTextures, uvEnMetres } from './texturesBim'

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...o })

// style « maquette » : rendu blanc d'architecte (comme une maquette de présentation BIM), sans texture ;
// style « realiste » : matières (parquet, carrelage, enduit, béton…).
export function creerMateriaux(style = 'realiste') {
  const T = creerTextures()
  const m = {
    textures: T,
    beton: std(0xffffff, { roughness: 0.95, map: T.beton }),
    rive: std(0x9a7b5c, { roughness: 0.6 }),          // bandeau bois en rive de dalle
    facade: std(0xffffff, { roughness: 0.8, map: T.enduit }),
    cloison: std(0xffffff, { roughness: 0.9, map: T.enduit }),
    coupe: std(0x334155, { roughness: 0.7 }),          // dessus des murs coupés (comme un plan BIM)
    verre: new THREE.MeshPhysicalMaterial({ color: 0x9cc3dd, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.3, envMapIntensity: 1.6, depthWrite: false }),
    cadre: std(0x2b3440, { roughness: 0.4, metalness: 0.4 }),
    porte: std(0x8a6a4c, { roughness: 0.55 }),
    bois: std(0xffffff, { roughness: 0.55, map: T.parquet }),
    carrelage: std(0xffffff, { roughness: 0.25, map: T.carrelage }),
    tapis: std(0x7c8ea3, { roughness: 1 }),
    litBois: std(0x6b4f3a, { roughness: 0.6 }),
    drap: std(0xf8fafc, { roughness: 0.95 }),
    couverture: std(0x274472, { roughness: 0.95 }),
    oreiller: std(0xe5e7eb, { roughness: 1 }),
    canape: std(0x5b6676, { roughness: 0.95 }),
    tableBois: std(0x7a5a3e, { roughness: 0.5 }),
    meuble: std(0xf1f0ec, { roughness: 0.5 }),
    planTravail: std(0x23272e, { roughness: 0.3, metalness: 0.2 }),
    inox: std(0xc7ccd1, { roughness: 0.25, metalness: 0.8 }),
    sanitaire: std(0xffffff, { roughness: 0.15 }),
    ecran: std(0x0b0f14, { roughness: 0.2, metalness: 0.3 }),
    toit: std(0xb5b0a7, { roughness: 0.95, map: T.beton }),
    dallage: std(0xffffff, { roughness: 0.95, map: T.dallage }),
    herbe: std(0xffffff, { roughness: 1, map: T.herbe }),
    technique: std(0xd1d5db, { roughness: 0.5, metalness: 0.4 }),
    pick: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  }
  m.style = style
  m.led = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 4.2, 4.6), toneMapped: false })   // bandeaux lumineux (halo)
  m.garde = new THREE.MeshStandardMaterial({ color: 0xe8f2fb, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.14, envMapIntensity: 0.2, depthWrite: false })
  if (style === 'maquette') {
    const blanc = (c, r = 0.9) => std(c, { roughness: r })
    Object.assign(m, {
      beton: blanc(0xdfe4ea), rive: std(0x22304a, { roughness: 0.5 }), facade: blanc(0xf7f8fa), cloison: blanc(0xfbfcfd),
      bois: blanc(0xc9d0d9, 0.7), carrelage: blanc(0xd3d9e0, 0.4), tapis: blanc(0x8f9aa8), litBois: blanc(0x7d8794, 0.6),
      drap: blanc(0xffffff), couverture: blanc(0x9fb3c8), oreiller: blanc(0xf3f5f7), canape: blanc(0x6f7a88),
      tableBois: blanc(0x8a939f, 0.5), meuble: blanc(0xeef1f4, 0.5), planTravail: blanc(0x4b5563, 0.35),
      inox: std(0xb9c0c8, { roughness: 0.3, metalness: 0.5 }), sanitaire: blanc(0xffffff, 0.2), ecran: blanc(0x111827, 0.25),
      toit: blanc(0xe6e9ed), technique: blanc(0xc5cbd2, 0.5), porte: blanc(0xaab3be, 0.6), cadre: std(0x475569, { roughness: 0.4, metalness: 0.3 }),
      dallage: blanc(0xf1f3f5, 0.8), herbe: std(0x0e1a2c, { roughness: 1 }),
    })
  }
  m.etat = {}
  m.etatPlein = {}
  Object.entries(COULEURS_ETAT).forEach(([k, c]) => {
    m.etatPlein[k] = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.45, roughness: 0.5 })
    m.etat[k] = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.35, transparent: true, opacity: 0.55, roughness: 0.6, depthWrite: false })
  })
  return m
}

function boite(l, h, p, mat, ombre = true) {
  const L = Math.max(l, 0.01), H = Math.max(h, 0.01), P = Math.max(p, 0.01)
  const mesh = new THREE.Mesh(uvEnMetres(new THREE.BoxGeometry(L, H, P), L, H, P), mat)
  mesh.castShadow = ombre; mesh.receiveShadow = true
  return mesh
}
const poser = (mesh, x, y, z) => { mesh.position.set(x, y, z); return mesh }

// Mur rectiligne de (x1,z1) à (x2,z2) (axe X ou Z), avec ouvertures {pos, largeur, bas, haut, type}.
function mur(g, M, x1, z1, x2, z2, h, ep, mat, ouvertures = [], coupe = false) {
  const surX = Math.abs(z2 - z1) < 1e-6
  const long = surX ? Math.abs(x2 - x1) : Math.abs(z2 - z1)
  if (long < 0.05) return
  const sens = surX ? Math.sign(x2 - x1) || 1 : Math.sign(z2 - z1) || 1
  const point = d => surX ? [x1 + sens * d, z1] : [x1, z1 + sens * d]
  const segment = (d0, d1, y0, y1, materiau = mat) => {
    const l = d1 - d0, hh = y1 - y0
    if (l <= 0.01 || hh <= 0.01) return
    const [cx, cz] = point((d0 + d1) / 2)
    const b = boite(surX ? l : ep, hh, surX ? ep : l, materiau)
    g.add(poser(b, cx, y0 + hh / 2, cz))
    if (coupe && Math.abs(y1 - h) < 1e-6) {   // trait de coupe sombre sur le dessus du mur
      const t = boite(surX ? l : ep + 0.005, 0.012, surX ? ep + 0.005 : l, M.coupe, false)
      g.add(poser(t, cx, y1 + 0.006, cz))
    }
  }
  const ouv = ouvertures.filter(o => o.pos - o.largeur / 2 > 0.05 && o.pos + o.largeur / 2 < long - 0.05).sort((a, b) => a.pos - b.pos)
  let d = 0
  ouv.forEach(o => {
    const a = o.pos - o.largeur / 2, b = o.pos + o.largeur / 2
    segment(d, a, 0, h)
    const haut = Math.min(o.haut, h)
    if (o.bas > 0) segment(a, b, 0, Math.min(o.bas, h))               // allège
    if (haut < h) segment(a, b, haut, h)                               // linteau
    if (o.type === 'fenetre' && o.bas < h) {
      const [cx, cz] = point(o.pos), hv = haut - o.bas
      const v = boite(surX ? o.largeur : 0.02, hv, surX ? 0.02 : o.largeur, M.verre, false)
      g.add(poser(v, cx, o.bas + hv / 2, cz))
      const c1 = boite(surX ? o.largeur : ep + 0.02, 0.05, surX ? ep + 0.02 : o.largeur, M.cadre)
      g.add(poser(c1, cx, o.bas, cz))
      if (haut <= h) { const c2 = c1.clone(); g.add(poser(c2, cx, haut, cz)) }
      const montant = boite(surX ? 0.04 : ep + 0.02, hv, surX ? ep + 0.02 : 0.04, M.cadre)
      g.add(poser(montant, cx, o.bas + hv / 2, cz))
    }
    if (o.type === 'porte' && o.vantail !== false && h > 1.5) {         // vantail entrouvert
      const [px, pz] = point(a)
      const vant = boite(o.largeur, Math.min(2.05, h - 0.02), 0.04, M.porte)
      const piv = new THREE.Group(); piv.position.set(px, 0, pz)
      vant.position.set(o.largeur / 2, Math.min(2.05, h - 0.02) / 2, 0)
      piv.add(vant)
      piv.rotation.y = (surX ? (sens > 0 ? 0 : Math.PI) : (sens > 0 ? -Math.PI / 2 : Math.PI / 2)) - 0.6
      g.add(piv)
    }
    d = b
  })
  segment(d, long, 0, h)
}

// ── Mobilier symbolique selon le type de pièce ────────────────────────────────────────────────
function mobilier(g, M, type, x, z, l, p, h) {
  const k = (type || '').toLowerCase()
  const add = (mesh, px, py, pz) => g.add(poser(mesh, x + px, py, z + pz))
  const m = 0.25
  if (k.includes('chambre')) {
    const lw = Math.min(1.6, l - 2 * m), lp = Math.min(2.0, p - 2 * m)
    if (lw < 0.8 || lp < 1.4) return
    const cx = l / 2, cz = m + lp / 2
    add(boite(lw + 0.08, 0.3, lp + 0.05, M.litBois), cx, 0.15, cz)
    add(boite(lw, 0.18, lp - 0.05, M.drap), cx, 0.39, cz + 0.02)
    add(boite(lw + 0.02, 0.06, lp * 0.55, M.couverture), cx, 0.5, cz + lp * 0.2)
    add(boite(lw * 0.4, 0.1, 0.35, M.oreiller), cx - lw * 0.24, 0.52, m + 0.3)
    add(boite(lw * 0.4, 0.1, 0.35, M.oreiller), cx + lw * 0.24, 0.52, m + 0.3)
    add(boite(lw + 0.1, Math.min(1.0, h - 0.1), 0.06, M.litBois), cx, Math.min(1.0, h - 0.1) / 2, m - 0.02)
    if (l - lw > 1.1) add(boite(0.45, 0.5, 0.4, M.tableBois), cx + lw / 2 + 0.35, 0.25, m + 0.25)
    if (p - lp > 1.2) add(boite(Math.min(1.6, l - 0.6), Math.min(2.1, h - 0.1), 0.6, M.meuble), l / 2, Math.min(2.1, h - 0.1) / 2, p - m - 0.3)
  } else if (k.includes('salon') || k.includes('séjour') || k.includes('sejour')) {
    const sw = Math.min(2.4, l - 2 * m)
    if (sw < 1) return
    add(boite(sw, 0.42, 0.85, M.canape), l / 2, 0.21, m + 0.43)
    add(boite(sw, 0.4, 0.2, M.canape), l / 2, 0.62, m + 0.1)
    add(boite(Math.min(3, l - 0.4), 0.01, Math.min(2, p - 1.4), M.tapis, false), l / 2, 0.006, m + 1.9)
    add(boite(Math.min(1.1, sw * 0.5), 0.38, 0.55, M.tableBois), l / 2, 0.19, m + 1.6)
    if (p > 3) {
      add(boite(Math.min(1.8, l - 0.6), 0.45, 0.4, M.meuble), l / 2, 0.225, p - m - 0.2)
      if (h > 1.2) add(boite(Math.min(1.2, l - 0.8), 0.68, 0.05, M.ecran), l / 2, Math.min(0.45 + 0.4, h - 0.4), p - m - 0.25)
    }
  } else if (k.includes('cuisine')) {
    const cw = Math.min(l - 2 * m, 3.2)
    if (cw < 0.8) return
    add(boite(cw, 0.86, 0.6, M.meuble), l / 2, 0.43, m + 0.3)
    add(boite(cw + 0.02, 0.04, 0.62, M.planTravail), l / 2, 0.88, m + 0.3)
    add(boite(0.5, 0.02, 0.4, M.inox), l / 2 - cw * 0.2, 0.905, m + 0.3)
    if (h > 1.5) add(boite(0.65, Math.min(1.9, h - 0.1), 0.65, M.inox), l / 2 + cw / 2 - 0.33, Math.min(1.9, h - 0.1) / 2, m + 0.33)
    if (p > 2.6) {
      add(boite(Math.min(1.2, l - 1), 0.75, 0.8, M.tableBois), l / 2, 0.375, p * 0.62)
    }
  } else if (k.includes('bain') || k.includes('douche')) {
    const bw = Math.min(1.7, l - 2 * m)
    if (bw < 0.7) return
    add(boite(bw, 0.55, 0.75, M.sanitaire), m + bw / 2, 0.275, m + 0.375)
    add(boite(bw - 0.12, 0.05, 0.6, M.carrelage, false), m + bw / 2, 0.54, m + 0.375)
    add(boite(0.55, 0.85, 0.45, M.meuble), l - m - 0.3, 0.425, p - m - 0.25)
    add(boite(0.45, 0.06, 0.35, M.sanitaire), l - m - 0.3, 0.88, p - m - 0.25)
  } else if (k.includes('toilette') || k.includes('wc')) {
    const cuv = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.16, 0.4, 20), M.sanitaire)
    cuv.castShadow = true
    add(cuv, l / 2, 0.2, m + 0.45)
    add(boite(0.42, 0.4, 0.18, M.sanitaire), l / 2, 0.5, m + 0.12)
  } else if (k.includes('bureau')) {
    const dw = Math.min(1.5, l - 2 * m)
    if (dw < 0.7) return
    add(boite(dw, 0.04, 0.7, M.tableBois), l / 2, 0.74, m + 0.35)
    add(boite(0.05, 0.72, 0.6, M.cadre), l / 2 - dw / 2 + 0.05, 0.36, m + 0.35)
    add(boite(0.05, 0.72, 0.6, M.cadre), l / 2 + dw / 2 - 0.05, 0.36, m + 0.35)
    add(boite(0.5, 0.45, 0.5, M.canape), l / 2, 0.45, m + 1.05)
    if (h > 1.1) add(boite(0.6, 0.38, 0.04, M.ecran), l / 2, 0.98, m + 0.12)
  }
}

const SOLS_CARRELES = ['cuisine', 'bain', 'toilette', 'wc', 'douche', 'buanderie']

// ── Un niveau complet ──────────────────────────────────────────────────────────────────────────
// opts : { niveau, dispo, L, P, h, coupe (hauteur des murs), detail ('interieurs'|'facade'),
//          aptActif, mode, M, cliquables, etiquette }
export function construireNiveau(opts) {
  const { niveau, dispo, L, P, h, coupe, M, cliquables, etiquette, mode, aptActif, interieurs, seulementDalle, ouvert } = opts
  const g = new THREE.Group()
  const ox = -L / 2, oz = -P / 2
  const hm = Math.max(0.3, coupe)
  const enCoupe = coupe < h - 0.31

  // Dalle + bandeau de rive
  const dalle = boite(L + 0.6, 0.3, P + 0.6, M.beton)
  g.add(poser(dalle, 0, -0.15, 0))
  dalle.userData.selection = { type: 'niveau', id: niveau.id }
  cliquables.push(dalle)
  const rive = boite(L + 0.64, 0.12, P + 0.64, M.rive, false)
  g.add(poser(rive, 0, -0.06, 0))
  if (seulementDalle) return g

  // Façade : fenêtres régulières (tous les ~3,4 m) sur les 4 côtés — symbole de façade vitrée
  const fen = (long) => {
    const n = Math.max(1, Math.floor(long / 3.4))
    const pas = long / n
    return Array.from({ length: n }, (_, i) => ({ pos: pas * (i + 0.5), largeur: Math.min(1.8, pas * 0.55), bas: 0.85, haut: Math.min(2.4, h - 0.35), type: 'fenetre' }))
  }
  const ep = 0.25, hf = Math.min(hm, h - 0.3)
  mur(g, M, ox, oz, ox + L, oz, hf, ep, M.facade, fen(L), enCoupe)
  mur(g, M, ox, oz + P, ox, oz, hf, ep, M.facade, fen(P), enCoupe)
  if (ouvert) {
    // Façade « en coupe » (maquette de présentation) : les deux côtés vus par la caméra sont ouverts —
    // garde-corps vitré + main courante, et bandeau lumineux sous la rive de la dalle.
    const garde = (x1, z1, x2, z2) => {
      const surX = Math.abs(z2 - z1) < 1e-6, l = surX ? Math.abs(x2 - x1) : Math.abs(z2 - z1)
      const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2
      g.add(poser(boite(surX ? l : 0.03, 1.0, surX ? 0.03 : l, M.garde, false), cx, 0.55, cz))
      g.add(poser(boite(surX ? l : 0.06, 0.05, surX ? 0.06 : l, M.cadre), cx, 1.06, cz))
      g.add(poser(boite(surX ? l + 0.5 : 0.07, 0.06, surX ? 0.07 : l + 0.5, M.led, false), cx + (surX ? 0 : 0.27), -0.33, cz + (surX ? 0.27 : 0)))
    }
    garde(ox + L + 0.27, oz - 0.3, ox + L + 0.27, oz + P + 0.3)
    garde(ox - 0.3, oz + P + 0.27, ox + L + 0.3, oz + P + 0.27)
  } else {
    mur(g, M, ox + L, oz, ox + L, oz + P, hf, ep, M.facade, fen(P), enCoupe)
    mur(g, M, ox + L, oz + P, ox, oz + P, hf, ep, M.facade, fen(L), enCoupe)
  }

  // Appartements
  dispo.appartements.forEach(({ apt, x, z, l, p }) => {
    const ax = ox + x, az = oz + z
    const actif = aptActif === apt.id
    const estompe = mode === 'interieur' && !actif
    // État réel de l'appartement : liseré coloré au sol, le long des cloisons (visible de dessus)
    if (!estompe) {
      const mat = M.etatPlein[apt.etat_affiche] || M.etatPlein.disponible, b = 0.32, y = 0.09
      g.add(poser(boite(l - 0.2, 0.03, b, mat, false), ax + l / 2, y, az + 0.1 + b / 2))
      g.add(poser(boite(l - 0.2, 0.03, b, mat, false), ax + l / 2, y, az + p - 0.1 - b / 2))
      g.add(poser(boite(b, 0.03, p - 0.2, mat, false), ax + 0.1 + b / 2, y, az + p / 2))
      g.add(poser(boite(b, 0.03, p - 0.2, mat, false), ax + l - 0.1 - b / 2, y, az + p / 2))
    }
    if (!estompe && (interieurs || actif)) {
      // Cloisons de l'appartement + porte d'entrée sur le côté avant
      const hc = Math.min(hm, h - 0.3)
      // Façade ouverte : les cloisons parallèles aux côtés ouverts sont coupées bas (1,10 m), comme une
      // maquette en coupe ; les murs du fond restent pleine hauteur → on voit chaque pièce meublée.
      const hb = ouvert ? Math.min(hc, 1.1) : hc
      const coupeBas = enCoupe || ouvert
      const entree = [{ pos: l / 2, largeur: 0.95, bas: 0, haut: 2.1, type: 'porte' }]
      mur(g, M, ax, az, ax + l, az, hc, 0.16, M.cloison, entree, enCoupe)
      // façade ouverte : pas de cloison le long des côtés ouverts (on voit l'intérieur)
      if (!(ouvert && Math.abs(ax + l - (ox + L)) < 0.35)) mur(g, M, ax + l, az, ax + l, az + p, hb, 0.16, M.cloison, [], coupeBas)
      if (!(ouvert && Math.abs(az + p - (oz + P)) < 0.35)) mur(g, M, ax + l, az + p, ax, az + p, hb, 0.16, M.cloison, [], coupeBas)
      mur(g, M, ax, az + p, ax, az, hc, 0.16, M.cloison, [], enCoupe)
      // Pièces : sol par type, cloisons internes avec porte, mobilier
      disposerPieces(apt, l, p).forEach(({ piece, x: px, z: pz, l: pl, p: pp }) => {
        const rx = ax + px, rz = az + pz
        const tc = `${piece.type_code || ''} ${piece.type || ''}`.toLowerCase()
        const sol = boite(pl - 0.1, 0.04, pp - 0.1, SOLS_CARRELES.some(s => tc.includes(s)) ? M.carrelage : M.bois, false)
        g.add(poser(sol, rx + pl / 2, 0.03, rz + pp / 2))
        if (piece.est_chambre) {
          // Chambre = sol entièrement teinté de son état (+ étiquette en vue d'étage) : on lit l'état de
          // chaque chambre, appartement par appartement, sans ouvrir la fiche.
          const marque = boite(pl - 0.3, 0.02, pp - 0.3, (mode === 'etage' ? M.etatPlein : M.etat)[piece.etat_affiche] || M.etat.disponible, false)
          g.add(poser(marque, rx + pl / 2, 0.06, rz + pp / 2))
          if (mode === 'etage') {
            const lab = etiquette(`${piece.nom || piece.code} · ${LIBELLES_ETAT[piece.etat_affiche] || piece.etat_affiche || ''}`, COULEURS_ETAT[piece.etat_affiche] || COULEURS_ETAT.disponible)
            lab.scale.multiplyScalar(0.7)
            g.add(poser(lab, rx + pl / 2, 1.6, rz + pp / 2))
          }
        }
        if (px + pl < l - 0.05) mur(g, M, rx + pl, rz, rx + pl, rz + pp, hb, 0.1, M.cloison, [{ pos: pp / 2, largeur: 0.85, bas: 0, haut: 2.05, type: 'porte', vantail: false }], coupeBas)
        if (pz + pp < p - 0.05) mur(g, M, rx, rz + pp, rx + pl, rz + pp, hb, 0.1, M.cloison, [{ pos: pl / 2, largeur: 0.85, bas: 0, haut: 2.05, type: 'porte', vantail: false }], coupeBas)
        mobilier(g, M, tc, rx, rz, pl, pp, hc)
        if (mode === 'interieur' && actif) {
          const pick = boite(pl - 0.1, 0.5, pp - 0.1, M.pick, false)
          pick.castShadow = false
          g.add(poser(pick, rx + pl / 2, 0.3, rz + pp / 2))
          pick.userData.selection = { type: 'piece', id: piece.id, appartement: apt.id, niveau: niveau.id }
          cliquables.push(pick)
          const lab = etiquette(`${piece.icone || ''} ${piece.nom || piece.type || piece.code}`.trim(), piece.est_chambre ? COULEURS_ETAT[piece.etat_affiche] : '#0f172a')
          lab.scale.multiplyScalar(0.7)
          g.add(poser(lab, rx + pl / 2, hc + 0.9, rz + pp / 2))
        }
      })
    }
    // Volume de sélection de l'appartement (invisible) + étiquette
    if (mode !== 'interieur') {
      const pick = boite(l, Math.max(hm, 1), p, M.pick, false)
      pick.castShadow = false
      g.add(poser(pick, ax + l / 2, Math.max(hm, 1) / 2, az + p / 2))
      pick.userData.selection = { type: 'appartement', id: apt.id, niveau: niveau.id }
      cliquables.push(pick)
      if (mode === 'etage' || (interieurs && !ouvert)) {
        const lab = etiquette(`${apt.code} · ${apt.chambres_libres ?? 0}/${apt.capacite ?? 0} libre(s)`, COULEURS_ETAT[apt.etat_affiche])
        lab.scale.multiplyScalar(mode === 'etage' ? 1 : 1.3)
        // en vue d'étage, au-dessus du bord avant de l'appartement : ne cache pas les étiquettes des chambres
        g.add(poser(lab, ax + l / 2, mode === 'etage' ? hm + 2.4 : hm + 1.1, mode === 'etage' ? az + p + 0.6 : az + p / 2))
      }
    }
  })
  return g
}

// Toiture : dalle, acrotère et édicules techniques (symboliques)
export function construireToiture(M, L, P) {
  const g = new THREE.Group()
  g.add(poser(boite(L + 0.6, 0.35, P + 0.6, M.toit), 0, 0.175, 0))
  const ac = 0.9
  ;[[0, -P / 2 - 0.15, L + 0.6, 0.3], [0, P / 2 + 0.15, L + 0.6, 0.3], [-L / 2 - 0.15, 0, 0.3, P + 0.6], [L / 2 + 0.15, 0, 0.3, P + 0.6]].forEach(([x, z, l, p]) => {
    g.add(poser(boite(l, ac, p, M.facade), x, 0.35 + ac / 2, z))
  })
  const n = Math.max(1, Math.floor(L / 9))
  for (let i = 0; i < n; i++) g.add(poser(boite(1.6, 1.1, 1.2, M.technique), -L / 2 + (i + 0.5) * (L / n), 0.35 + 0.55, -P / 4))
  return g
}

export function libererObjet(obj) {
  obj.traverse(o => {
    o.geometry?.dispose?.()
    if (o.isSprite || o.userData?.panneau) { o.material.map?.dispose?.(); o.material.dispose?.() }
  })
}


// ── Panneau de données « hologramme » d'un niveau (chiffres RÉELS de la maquette) ───────────────
export function panneauDonnees(niveau, h, largeur = 7) {
  const apts = niveau.appartements || []
  const chambres = apts.flatMap(a => (a.pieces || []).filter(p => p.est_chambre))
  const compte = k => chambres.filter(p => p.etat_affiche === k).length
  const libres = compte('disponible'), occ = compte('occupe'), res = compte('reserve')
  const maint = chambres.filter(p => ['maintenance', 'hors_service'].includes(p.etat_affiche)).length
  const W = 1024, H = Math.round(W * (h * 0.78) / largeur)
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d')
  x.fillStyle = 'rgba(15,23,42,0.8)'; x.fillRect(0, 0, W, H)   // verre sombre : lisible de nuit comme sur le ciel de jour (vue Photo)
  x.strokeStyle = 'rgba(191,219,254,0.95)'; x.lineWidth = 4; x.strokeRect(2, 2, W - 4, H - 4)
  // trames décoratives façon plan technique
  x.strokeStyle = 'rgba(191,219,254,0.35)'; x.lineWidth = 2
  for (let i = 1; i < 8; i++) { x.beginPath(); x.moveTo(W * 0.62 + i * 40, 30); x.lineTo(W * 0.62 + i * 40, H - 30); x.stroke() }
  x.fillStyle = '#eff6ff'; x.font = '700 64px IBM Plex Sans, sans-serif'; x.textBaseline = 'top'
  x.fillText(String(niveau.nom || `Niveau ${niveau.numero}`).toUpperCase(), 36, 30)
  x.font = '500 40px IBM Plex Sans, sans-serif'; x.fillStyle = '#dbeafe'
  x.fillText(`${apts.length} appartement(s) · ${chambres.length} chambre(s)`, 36, 116)
  x.fillText(`${libres} libre(s) · ${occ} occupée(s)${res ? ` · ${res} réservée(s)` : ''}${maint ? ` · ${maint} en maintenance` : ''}`, 36, 170)
  // barre d'occupation
  const bx = 36, by = H - 70, bw = W - 72, bh = 30, tot = Math.max(chambres.length, 1)
  let cur = bx
  ;[['disponible', libres], ['occupe', occ], ['reserve', res], ['maintenance', maint]].forEach(([k, n]) => {
    const w = bw * n / tot
    if (w > 0) { x.fillStyle = COULEURS_ETAT[k]; x.fillRect(cur, by, w, bh); cur += w }
  })
  x.strokeStyle = 'rgba(219,234,254,0.9)'; x.lineWidth = 2; x.strokeRect(bx, by, bw, bh)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false, toneMapped: false })
  const plan = new THREE.Mesh(new THREE.PlaneGeometry(largeur, h * 0.78), mat)
  plan.userData.panneau = true
  return plan
}
