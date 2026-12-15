// Textures procédurales (dessinées dans un canvas, aucun fichier ni site extérieur) : 1 tuile = 1 m,
// les UV des boîtes sont en mètres (construireBim.js → uvEnMetres), donc l'échelle reste juste partout.
import * as THREE from 'three'

function canvasTexture(px, dessiner, srgb = true) {
  const c = document.createElement('canvas')
  c.width = c.height = px
  dessiner(c.getContext('2d'), px)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 4
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  return t
}

// Bruit déterministe (pas de Math.random : même rendu à chaque ouverture)
function alea(seed) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

function grain(ctx, px, base, amplitude, n, seed) {
  const r = alea(seed)
  ctx.fillStyle = base; ctx.fillRect(0, 0, px, px)
  for (let i = 0; i < n; i++) {
    const v = (r() - 0.5) * amplitude
    ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`
    const t = 1 + r() * 2.5
    ctx.fillRect(r() * px, r() * px, t, t)
  }
}

export function creerTextures() {
  const parquet = canvasTexture(512, (ctx, px) => {
    const r = alea(7), lames = 5, h = px / lames
    for (let i = 0; i < lames; i++) {
      const decal = r() * px
      for (let k = -1; k < 2; k++) {
        const x0 = decal + k * px * 0.62
        const teinte = 30 + r() * 10, lum = 52 + r() * 10
        ctx.fillStyle = `hsl(${teinte}, 42%, ${lum}%)`
        ctx.fillRect(x0, i * h, px * 0.62, h)
        for (let f = 0; f < 22; f++) {   // veinage
          ctx.strokeStyle = `rgba(80,50,25,${0.05 + r() * 0.08})`
          ctx.lineWidth = 1
          const y = i * h + r() * h
          ctx.beginPath(); ctx.moveTo(x0, y); ctx.bezierCurveTo(x0 + px * 0.2, y + (r() - 0.5) * 6, x0 + px * 0.4, y + (r() - 0.5) * 6, x0 + px * 0.62, y); ctx.stroke()
        }
        ctx.fillStyle = 'rgba(40,25,10,.55)'; ctx.fillRect(x0, i * h, 2, h)
      }
      ctx.fillStyle = 'rgba(40,25,10,.5)'; ctx.fillRect(0, i * h, px, 2)
    }
  })
  const carrelage = canvasTexture(512, (ctx, px) => {
    grain(ctx, px, '#e9e6e1', 0.06, 2500, 11)
    const r = alea(3)
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      ctx.fillStyle = `rgba(255,255,255,${r() * 0.12})`
      ctx.fillRect(i * px / 2, j * px / 2, px / 2, px / 2)
    }
    ctx.fillStyle = '#b9b4ab'
    for (let i = 0; i <= 2; i++) { ctx.fillRect(i * px / 2 - 2, 0, 4, px); ctx.fillRect(0, i * px / 2 - 2, px, 4) }
  })
  const enduit = canvasTexture(256, (ctx, px) => grain(ctx, px, '#f2ede4', 0.07, 4000, 5))
  const beton = canvasTexture(256, (ctx, px) => grain(ctx, px, '#cfcac1', 0.12, 5000, 9))
  const dallage = canvasTexture(512, (ctx, px) => {
    grain(ctx, px, '#d8d2c8', 0.1, 3000, 13)
    ctx.fillStyle = 'rgba(90,80,70,.35)'
    for (let i = 0; i <= 2; i++) { ctx.fillRect(i * px / 2 - 2, 0, 3, px); ctx.fillRect(0, i * px / 2 - 2, px, 3) }
  })
  const herbe = canvasTexture(512, (ctx, px) => {
    const r = alea(21)
    ctx.fillStyle = '#93a874'; ctx.fillRect(0, 0, px, px)
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = `hsl(${78 + r() * 22}, ${30 + r() * 20}%, ${32 + r() * 22}%)`
      ctx.fillRect(r() * px, r() * px, 1.5, 3 + r() * 4)
    }
  })
  return { parquet, carrelage, enduit, beton, dallage, herbe }
}

// UV en mètres pour une BoxGeometry (faces : +x, -x, +y, -y, +z, -z ; 4 sommets chacune)
export function uvEnMetres(geo, l, h, p) {
  const uv = geo.attributes.uv
  const dims = [[p, h], [p, h], [l, p], [l, p], [l, h], [l, h]]
  for (let f = 0; f < 6; f++) {
    const [du, dv] = dims[f]
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k
      uv.setXY(i, uv.getX(i) * du, uv.getY(i) * dv)
    }
  }
  uv.needsUpdate = true
  return geo
}

// Ciel en image équirectangulaire (dégradé + soleil) — éclaire le rendu photoréaliste
export function texturesCiel() {
  const w = 1024, hh = 512
  const c = document.createElement('canvas')
  c.width = w; c.height = hh
  const ctx = c.getContext('2d')
  const g = ctx.createLinearGradient(0, 0, 0, hh)
  g.addColorStop(0, '#5f93c9'); g.addColorStop(0.42, '#a9cbea'); g.addColorStop(0.5, '#eef3f6')
  g.addColorStop(0.52, '#b9b2a4'); g.addColorStop(1, '#7d7668')
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, hh)
  const s = ctx.createRadialGradient(w * 0.62, hh * 0.22, 0, w * 0.62, hh * 0.22, 60)
  s.addColorStop(0, 'rgba(255,250,235,1)'); s.addColorStop(0.15, 'rgba(255,244,214,.9)'); s.addColorStop(1, 'rgba(255,244,214,0)')
  ctx.fillStyle = s; ctx.fillRect(0, 0, w, hh)
  // DataTexture en flottants linéaires : format attendu par le moteur de lancer de rayons
  const px = ctx.getImageData(0, 0, w, hh).data
  const lin = v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4) }
  const data = new Float32Array(w * hh * 4)
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < w; x++) {
      const src = ((hh - 1 - y) * w + x) * 4, dst = (y * w + x) * 4
      const soleil = px[src] > 250 && px[src + 1] > 240 ? 6 : 1   // le disque solaire éclaire vraiment
      data[dst] = lin(px[src]) * soleil; data[dst + 1] = lin(px[src + 1]) * soleil; data[dst + 2] = lin(px[src + 2]) * soleil; data[dst + 3] = 1
    }
  }
  const t = new THREE.DataTexture(data, w, hh, THREE.RGBAFormat, THREE.FloatType)
  t.mapping = THREE.EquirectangularReflectionMapping
  t.colorSpace = THREE.LinearSRGBColorSpace
  t.magFilter = t.minFilter = THREE.LinearFilter
  t.generateMipmaps = false
  t.needsUpdate = true
  return t
}
