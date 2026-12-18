// Jumeau numérique Guest House — vue 3D « type BIM » (Three.js, open source, chargée à part).
// Maquette générée depuis les données RÉELLES (construireBim.js) : façade vitrée, dalles, cloisons,
// portes, mobilier par type de pièce, ombres et reflets. Navigation : bâtiment (vue éclatée animée qui
// ouvre les étages), étage (coupe à 1,30 m comme un plan BIM), intérieur (pièces cliquables).
// Couleurs d'état = /api/guesthouse/batiments/<id>/maquette/ (occupation des chambres, maintenance).
// Modèle importé (glTF / GLB) : un objet nommé comme le « ref_modele_3d » d'un espace devient cliquable.
import React, { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { API_BASE } from '../../api'
import { disposerNiveau } from '../../utils/guestHouse3d'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { construireNiveau, construireToiture, creerMateriaux, libererObjet, panneauDonnees } from './construireBim'
import { texturesCiel } from './texturesBim'
import { CHUTE_MAX, MARCHE_MAX, OEIL, RAYON, ROTATION, departAppartement, deplacementVoulu, lireEntrees, regarder, solAcceptable } from './visite'

const reduit = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const COUPE_PLAN = 1.3   // hauteur de coupe des murs en vue d'étage / éclatée (m)

function etiquette(texte, couleur = '#0f172a') {
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d')
  const t = 40
  ctx.font = `600 ${t}px IBM Plex Sans, sans-serif`
  const l = Math.ceil(ctx.measureText(texte).width) + 44
  c.width = l; c.height = t + 22
  ctx.font = `600 ${t}px IBM Plex Sans, sans-serif`
  // Pastille pleine de la couleur de l'état, texte blanc : lisible de loin et sur tout fond
  const neutre = couleur === '#0f172a'
  ctx.fillStyle = neutre ? 'rgba(255,255,255,.94)' : couleur
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(0, 0, l, t + 22, 16) : ctx.rect(0, 0, l, t + 22); ctx.fill()
  ctx.fillStyle = neutre ? couleur : 'rgba(255,255,255,.9)'
  ctx.beginPath(); ctx.arc(20, (t + 22) / 2, 8, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = neutre ? '#0f172a' : '#ffffff'; ctx.textBaseline = 'middle'
  ctx.fillText(texte, 34, (t + 22) / 2 + 1)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }))
  s.scale.set(l / 75, (t + 22) / 75, 1)
  s.renderOrder = 10
  s.layers.set(1)   // calque des étiquettes, voir rendre()
  return s
}

export default function Vue3DGuestHouse({ maquette, mode, niveauId, appartementId, eclate = 0, masques = [],
  modeleActif = false, onSelection, hauteur = 520, photo = false, onPhoto, capture = 0,
  rendu = 'maquette', facadeOuverte = true, panneaux = true, visite = false, onQuitterVisite, onEtageVisite }) {
  const hote = useRef(null)
  const cadre = useRef(null)
  const tactile = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
  const st = useRef({})
  const [infoModele, setInfoModele] = useState('')
  const [pleinEcran, setPleinEcran] = useState(false)
  useEffect(() => {
    const f = () => setPleinEcran(document.fullscreenElement === cadre.current)
    document.addEventListener('fullscreenchange', f)
    return () => document.removeEventListener('fullscreenchange', f)
  }, [])

  // ── Scène, rendu, lumières, contrôles (une fois) ──
  useEffect(() => {
    const el = hote.current
    const mobile = el.clientWidth < 700
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2))
    renderer.setSize(el.clientWidth, el.clientHeight)
    // Pas de lecture synchrone du journal de compilation des shaders : elle bloquait la page plusieurs secondes
    // au lancement du rendu photoréaliste (shader énorme) au lieu de laisser compiler en parallèle (16/12/2026).
    renderer.debug.checkShaderErrors = false
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const ciel = texturesCiel()
    scene.background = ciel
    scene.backgroundBlurriness = 0.15
    const brume = new THREE.Fog(0xe4ecf2, 160, 520)
    scene.fog = brume
    const pmrem = new THREE.PMREMGenerator(renderer)
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envTex

    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 0.1, 1500)
    camera.layers.enableAll()   // calque 0 = scène, calque 1 = étiquettes / panneaux (voir rendre())
    camera.position.set(45, 35, 50)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = !reduit()
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = Math.PI * 0.49
    controls.minDistance = 4
    controls.maxDistance = 300

    scene.add(new THREE.HemisphereLight(0xf4f8ff, 0xb9b3a6, 0.55))
    const soleil = new THREE.DirectionalLight(0xfff3df, 2.4)
    soleil.position.set(40, 70, 28)
    soleil.castShadow = true
    soleil.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048)
    soleil.shadow.bias = -0.0012
    soleil.shadow.normalBias = 0.08
    scene.add(soleil, soleil.target)

    // Deux rendus : « maquette » (blanc d'architecte sur fond bleu nuit, comme une présentation BIM)
    // et « realiste » (matières, ciel). Les deux jeux de matériaux sont prêts, on bascule sans recharger.
    const jeux = { realiste: creerMateriaux('realiste'), maquette: creerMateriaux('maquette') }
    jeux.photo = jeux.realiste   // « Photo » : mêmes matières, éclairées par un VRAI ciel HDRI (voir chargerHdri)
    jeux.realiste.textures.herbe.repeat.set(220, 220)
    const M = jeux.realiste
    const fondNuit = (() => {
      const c = document.createElement('canvas'); c.width = 4; c.height = 512
      const x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 512)
      gr.addColorStop(0, '#08111f'); gr.addColorStop(0.55, '#10213a'); gr.addColorStop(1, '#1d3a5e')
      x.fillStyle = gr; x.fillRect(0, 0, 4, 512)
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t
    })()
    const hemi = scene.children.find(o => o.isHemisphereLight)
    // Éclairage intérieur doux (maquette) : les pièces sous les dalles restent lisibles, comme une maquette éclairée
    const ambiance = new THREE.AmbientLight(0xf2f6ff, 0)
    scene.add(ambiance)
    const sol = new THREE.Mesh(new THREE.CircleGeometry(400, 64), M.herbe)
    sol.rotation.x = -Math.PI / 2; sol.position.y = -0.32; sol.receiveShadow = true
    scene.add(sol)
    const parvis = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), M.dallage)
    parvis.rotation.x = -Math.PI / 2; parvis.position.y = -0.31; parvis.receiveShadow = true
    scene.add(parvis)

    const contenu = new THREE.Group()
    scene.add(contenu)

    // Post-traitement (ordinateur seulement) : occlusion ambiante (ombres de contact dans les angles,
    // sous les meubles) + halo des bandeaux lumineux. Désactivé sur téléphone pour la batterie.
    let composer = null
    if (!mobile) {
      composer = new EffectComposer(renderer)
      composer.setPixelRatio(renderer.getPixelRatio())
      composer.setSize(el.clientWidth, el.clientHeight)
      composer.addPass(new RenderPass(scene, camera))
      const ao = new GTAOPass(scene, camera, el.clientWidth, el.clientHeight)
      ao.blendIntensity = 0.9
      composer.addPass(ao)
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(el.clientWidth, el.clientHeight), 0.45, 0.25, 3.2))
      composer.addPass(new OutputPass())
    }

    let rafId = 0, cible = null
    // ── Visite à hauteur d'homme (18/12/2026) : caméra « à la première personne », sol suivi par un rayon
    // vertical, murs / meubles / garde-corps arrêtent le déplacement (rayon horizontal à hauteur de poitrine).
    const vis = { actif: false, x: 0, z: 0, sol: 0, lacet: 0, tangage: 0, cles: new Set(), joy: { x: 0, y: 0 }, t: 0 }
    // Éclairage intérieur de la visite (sinon pièces grises : le soleil ne passe pas les dalles) : ambiance douce
    // + lampe qui accompagne le visiteur ; éteints hors visite. Séparés des réglages des styles de rendu.
    const ambianceVisite = new THREE.HemisphereLight(0xfff7ec, 0xd9cbb6, 0)
    const lampeVisite = new THREE.PointLight(0xfff1dd, 0, 14, 1.4)
    scene.add(ambianceVisite, lampeVisite)
    const rayVis = new THREE.Raycaster(), origine = new THREE.Vector3(), direction = new THREE.Vector3(), BAS = new THREE.Vector3(0, -1, 0)
    const essayer = (dx, dz) => {
      const long = Math.hypot(dx, dz)
      if (!long) return
      const obst = st.current.obstacles || []
      origine.set(vis.x, vis.sol + 1.1, vis.z); direction.set(dx, 0, dz).normalize()
      rayVis.set(origine, direction); rayVis.far = long + RAYON
      if (rayVis.intersectObjects(obst, false).length) return
      const nx = vis.x + dx, nz = vis.z + dz
      origine.set(nx, vis.sol + MARCHE_MAX + 0.3, nz)
      rayVis.set(origine, BAS); rayVis.far = MARCHE_MAX + 0.3 + CHUTE_MAX + 0.05
      const h = rayVis.intersectObjects(obst, false)[0]
      const sol = h ? h.point.y : null
      if (!solAcceptable(vis.sol, sol)) return
      vis.x = nx; vis.z = nz; vis.sol = sol
    }
    const placerCamera = () => {
      camera.position.set(vis.x, vis.sol + OEIL, vis.z)
      camera.rotation.set(vis.tangage, vis.lacet, 0, 'YXZ')
      lampeVisite.position.set(vis.x, vis.sol + OEIL + 0.5, vis.z)
    }
    const pasVisite = () => {
      const maintenant = performance.now()
      const dt = vis.t ? Math.min(0.1, (maintenant - vis.t) / 1000) : 0.016
      const e = lireEntrees(vis.cles, vis.joy)
      const bouge = !!(e.avant || e.cote || e.tourne)
      vis.t = bouge ? maintenant : 0
      if (e.tourne) vis.lacet += e.tourne * ROTATION * dt
      if (e.avant || e.cote) { const d = deplacementVoulu(e, vis.lacet, dt); essayer(d.x, 0); essayer(0, d.z) }
      placerCamera()
      return bouge
    }
    const rendre = () => {
      rafId = 0
      let bouge = false
      if (cible && !vis.actif) {
        controls.target.lerp(cible.t, 0.14)
        camera.position.lerp(cible.p, 0.14)
        if (controls.target.distanceTo(cible.t) < 0.03 && camera.position.distanceTo(cible.p) < 0.03) cible = null
        bouge = true
      }
      // Vue éclatée : chaque niveau glisse vers sa hauteur cible
      contenu.children.forEach(o => {
        const y = o.userData.cibleY
        if (y === undefined) return
        const d = y - o.position.y
        if (Math.abs(d) > 0.005) { o.position.y += reduit() ? d : d * 0.16; bouge = true } else o.position.y = y
      })
      if (vis.actif) { if (pasVisite()) bouge = true } else if (controls.update()) bouge = true
      const ph = st.current.photo
      if (ph?.pt) {
        try {
          if (bouge) ph.pt.updateCamera()
          ph.pt.renderSample()
        } catch (e) {
          // Carte graphique dépassée : on arrête le rendu photo au lieu de faire tomber la page (16/12/2026)
          console.error('[rendu photoréaliste]', e)
          ph.onProgress?.(-1); st.current.photoArreter?.(); return
        }
        const n = Math.floor(ph.pt.samples)
        ph.onProgress?.(n)
        if (ph.capturer) {
          const url = renderer.domElement.toDataURL('image/png')
          ph.capturer = false
          const a = document.createElement('a')
          a.href = url; a.download = `guest-house-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`
          document.body.appendChild(a); a.click(); a.remove()
        }
        if (n < ph.max || bouge) demander()
        return
      }
      if (composer && st.current.post) {
        // Étiquettes (calque 1) dessinées APRÈS le post-traitement : l'occlusion ambiante et le
        // bloom les assombrissaient (pastilles d'état illisibles).
        camera.layers.set(0)
        composer.render()
        camera.layers.set(1)
        const fond = scene.background
        scene.background = null   // sinon le ciel serait redessiné par-dessus l'image composée
        renderer.autoClear = false
        renderer.render(scene, camera)
        renderer.autoClear = true
        scene.background = fond
        camera.layers.enableAll()
      } else renderer.render(scene, camera)
      if (bouge) demander()
    }
    const demander = () => { if (!rafId) rafId = requestAnimationFrame(rendre) }
    controls.addEventListener('change', demander)

    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight)
      composer?.setSize(el.clientWidth, el.clientHeight)
      camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1)
      camera.updateProjectionMatrix()
      demander()
    })
    ro.observe(el)

    // Sélection (clic / toucher, pas après un glisser) et survol (souris)
    const ray = new THREE.Raycaster(), pt = new THREE.Vector2()
    const viser = e => {
      const r = renderer.domElement.getBoundingClientRect()
      pt.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(pt, camera)
      return ray.intersectObjects(st.current.cliquables || [], false).find(t => t.object.visible && t.object.parent?.visible !== false)
    }
    let appui = null, dernier = null
    const down = e => { appui = { x: e.clientX, y: e.clientY }; dernier = { x: e.clientX, y: e.clientY } }
    const up = e => {
      dernier = null
      if (vis.actif) return   // en visite, glisser = regarder ; pas de sélection
      if (!appui || Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > 6) return
      const hit = viser(e)
      if (hit) st.current.onSelection?.(hit.object.userData.selection)
    }
    let survol = null
    const move = e => {
      if (vis.actif) {
        if (!dernier) return
        const r = regarder(vis.lacet, vis.tangage, e.clientX - dernier.x, e.clientY - dernier.y)
        vis.lacet = r.lacet; vis.tangage = r.tangage; dernier = { x: e.clientX, y: e.clientY }
        placerCamera(); demander(); return
      }
      if (e.pointerType !== 'mouse' || e.buttons) return
      const hit = viser(e)
      const o = hit?.object || null
      if (o === survol) return
      if (survol) { survol.material = st.current.M.pick }
      survol = o && o.userData.selection?.type !== 'niveau' ? o : null
      if (survol) survol.material = st.current.surbrillance
      renderer.domElement.style.cursor = o ? 'pointer' : 'grab'
      demander()
    }
    const contextePerdu = e => {
      e.preventDefault()   // permet au navigateur de rendre le contexte
      const ph = st.current.photo
      if (ph) { ph.onProgress?.(-1); st.current.photoArreter?.() }
    }
    const contexteRendu = () => demander()
    renderer.domElement.addEventListener('webglcontextlost', contextePerdu)
    renderer.domElement.addEventListener('webglcontextrestored', contexteRendu)
    renderer.domElement.addEventListener('pointerdown', down)
    renderer.domElement.addEventListener('pointerup', up)
    renderer.domElement.addEventListener('pointermove', move)
    const lache = () => { dernier = null }
    renderer.domElement.addEventListener('pointercancel', lache)
    renderer.domElement.addEventListener('pointerleave', lache)
    const saisie = cible => /^(input|textarea|select)$/i.test(cible?.tagName || '') || cible?.isContentEditable
    const cleBas = e => {
      if (!vis.actif || saisie(e.target)) return
      const k = e.key.toLowerCase()
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault()
      vis.cles.add(k); demander()
    }
    const cleHaut = e => { vis.cles.delete(e.key.toLowerCase()) }
    const viderCles = () => { vis.cles.clear(); vis.joy = { x: 0, y: 0 } }
    window.addEventListener('keydown', cleBas)
    window.addEventListener('keyup', cleHaut)
    window.addEventListener('blur', viderCles)
    const visiteDemarrer = (depart) => {
      Object.assign(vis, depart, { actif: true, tangage: 0, t: 0 })
      cible = null
      controls.enabled = false
      camera.fov = 72; camera.near = 0.05; camera.updateProjectionMatrix()
      ambianceVisite.intensity = 1.15; lampeVisite.intensity = 9
      renderer.domElement.style.cursor = 'grab'
      placerCamera(); demander()
    }
    const visiteArreter = () => {
      if (!vis.actif) return
      vis.actif = false; viderCles()
      controls.enabled = true
      ambianceVisite.intensity = 0; lampeVisite.intensity = 0
      camera.fov = 40; camera.near = 0.1; camera.rotation.order = 'XYZ'; camera.updateProjectionMatrix()
      demander()
    }

    // ── Rendu photoréaliste (lancer de rayons progressif, three-gpu-pathtracer) ──
    const masquer = []
    const photoDemarrer = async (onProgress) => {
      const [{ WebGLPathTracer }, { GenerateMeshBVHWorker }] = await Promise.all([
        import('three-gpu-pathtracer'), import('three-mesh-bvh/worker')])
      if (st.current.photoAnnule) return
      scene.traverse(o => {
        const cache = o.isSprite || o.material === st.current.M.pick || o.material === st.current.surbrillance
        if (cache && o.visible) { o.visible = false; masquer.push(o) }
      })
      scene.fog = null
      scene.environment = st.current.hdri?.tex || ciel   // ciel HDRI réel (flottants) s'il est chargé
      scene.environmentIntensity = 1
      const pt = new WebGLPathTracer(renderer)
      // Charge par image limitée : avant (16/12/2026) 2×2 tuiles, 5 rebonds, pleine résolution → page figée
      // jusqu'à 7 s au lancement puis carte graphique saturée (perte du contexte WebGL = plantage).
      pt.tiles.set(mobile ? 4 : 3, mobile ? 4 : 3)
      pt.renderScale = mobile ? 0.5 : 0.75
      pt.minSamples = 2
      pt.bounces = mobile ? 3 : 4
      pt.filterGlossyFactor = 0.5
      let worker = null
      try { worker = new GenerateMeshBVHWorker(); pt.setBVHWorker(worker) } catch { worker = null }
      st.current.photo = { pt: null, worker, onProgress, max: mobile ? 120 : 300, capturer: false }
      onProgress?.(0)
      if (worker) await pt.setSceneAsync(scene, camera)
      else pt.setScene(scene, camera)
      if (st.current.photoAnnule || !st.current.photo) { pt.dispose(); worker?.dispose(); return }
      st.current.photo.pt = pt
      demander()
    }
    const photoArreter = () => {
      const ph = st.current.photo
      st.current.photo = null
      ph?.pt?.dispose()
      ph?.worker?.dispose?.()
      masquer.splice(0).forEach(o => { o.visible = true })
      scene.fog = brumeActive ? brume : null
      scene.environment = envTex
      appliquerStyle(st.current.style || 'maquette')   // remet l'éclairage du style affiché (ciel HDRI en « Photo »)
      demander()
    }

    // ── Rendu « Photo » (16/12/2026, Edgar : « un rendu comme une photo ») : éclairage par un VRAI ciel
    // photographié en HDR (Poly Haven, CC0, via @pmndrs/assets — chargé seulement à la demande, ~350 Ko),
    // utilisé à la fois comme fond, comme lumière ambiante et pour les reflets (vitrages, sols), + tonalité
    // AgX (rendu « pellicule »). C'est ce qui donne l'aspect photographique en temps réel, sur tout appareil.
    const chargerHdri = async () => {
      if (st.current.hdri) return st.current.hdri
      const [{ EXRLoader }, { default: url }] = await Promise.all([
        import('three/examples/jsm/loaders/EXRLoader.js'), import('@pmndrs/assets/hdri/sky.exr.js')])
      const tex = await new EXRLoader().setDataType(THREE.FloatType).loadAsync(url)
      tex.mapping = THREE.EquirectangularReflectionMapping
      st.current.hdri = { tex, env: pmrem.fromEquirectangular(tex).texture }
      return st.current.hdri
    }

    const appliquerStyle = (style) => {
      const J = jeux[style] || jeux.realiste
      st.current.M = J
      st.current.style = style
      sol.material = J.herbe
      parvis.material = J.dallage
      renderer.toneMapping = style === 'photo' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping
      if (style === 'photo') {
        const h = st.current.hdri
        if (!h) {   // ciel pas encore chargé : rendu « matières » en attendant, puis bascule
          chargerHdri().then(() => { if (st.current.style === 'photo') { appliquerStyle('photo'); demander() } })
            .catch(e => console.error('[ciel HDRI]', e))
        }
        scene.background = h ? h.tex : ciel
        scene.backgroundBlurriness = 0.02
        scene.backgroundIntensity = 1
        scene.environment = h ? h.env : envTex
        scene.environmentIntensity = 1
        scene.fog = null; brumeActive = false
        hemi.intensity = 0.12; hemi.color.set(0xf4f8ff); hemi.groundColor.set(0xb9b3a6)
        ambiance.intensity = 0
        soleil.intensity = 3.2
        renderer.toneMappingExposure = 0.95
        st.current.post = !!composer
      } else if (style === 'maquette') {
        scene.environment = envTex
        scene.background = fondNuit; scene.fog = null; brumeActive = false
        hemi.intensity = 0.55; hemi.color.set(0xdfe9f7); hemi.groundColor.set(0x223047)
        ambiance.intensity = 1.35
        soleil.intensity = 1.1
        scene.environmentIntensity = 0.45
        renderer.toneMappingExposure = 0.95
        st.current.post = !!composer
      } else {
        scene.environment = envTex
        scene.background = ciel; scene.fog = brume; brumeActive = true
        hemi.intensity = 0.55; hemi.color.set(0xf4f8ff); hemi.groundColor.set(0xb9b3a6)
        soleil.intensity = 2.4
        ambiance.intensity = 0
        scene.environmentIntensity = 1
        renderer.toneMappingExposure = 1.05
        st.current.post = !!composer
      }
    }
    let brumeActive = true

    st.current = {
      ...st.current, renderer, scene, camera, controls, contenu, demander, soleil, parvis, M, photoDemarrer, photoArreter, appliquerStyle,
      visiteDemarrer, visiteArreter, joystick: (x, y) => { vis.joy = { x, y }; demander() }, visiteActive: () => vis.actif,
      surbrillance: new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.18, depthWrite: false }),
      aller: (t, p0) => {
        // Écran étroit (téléphone) : on recule pour que tout le bâtiment tienne dans le cadre
        const k = Math.max(1, 1.5 / Math.max(camera.aspect, 0.3))
        const p = t.clone().add(p0.clone().sub(t).multiplyScalar(k))
        if (reduit()) { controls.target.copy(t); camera.position.copy(p); controls.update(); demander(); return }
        cible = { t: t.clone(), p: p.clone() }; demander()
      },
    }
    demander()
    return () => {
      ro.disconnect()
      cancelAnimationFrame(rafId)
      photoArreter()
      ciel.dispose()
      renderer.domElement.removeEventListener('webglcontextlost', contextePerdu)
      renderer.domElement.removeEventListener('webglcontextrestored', contexteRendu)
      renderer.domElement.removeEventListener('pointerdown', down)
      renderer.domElement.removeEventListener('pointerup', up)
      renderer.domElement.removeEventListener('pointermove', move)
      renderer.domElement.removeEventListener('pointercancel', lache)
      renderer.domElement.removeEventListener('pointerleave', lache)
      window.removeEventListener('keydown', cleBas)
      window.removeEventListener('keyup', cleHaut)
      window.removeEventListener('blur', viderCles)
      controls.dispose()
      libererObjet(scene)
      scene.traverse(o => o.geometry?.dispose?.())
      Object.values(jeux).forEach(J => Object.values(J).forEach(m => (m?.dispose ? m.dispose() : m && typeof m === 'object' && Object.values(m).forEach(x => x?.dispose?.()))))
      fondNuit.dispose()
      composer?.dispose?.()
      envTex.dispose(); pmrem.dispose()
      renderer.dispose()
      el.removeChild(renderer.domElement)
    }
  }, [])

  useEffect(() => { st.current.onSelection = onSelection }, [onSelection])

  // ── Modèle importé (glTF / GLB), téléchargé avec le jeton de connexion ──
  useEffect(() => {
    const s = st.current
    if (!modeleActif || !maquette?.batiment?.a_modele_3d || maquette.batiment.modele_3d_format === 'ifc') {
      s.modele = null; setInfoModele(''); s.reconstruire?.(); return
    }
    let annule = false
    const loader = new GLTFLoader()
    loader.setRequestHeader({ Authorization: `Bearer ${localStorage.getItem('access_token') || ''}` })
    setInfoModele('Chargement du modèle importé…')
    loader.load(`${API_BASE}/api/guesthouse/batiments/${maquette.batiment.id}/modele/`, gltf => {
      if (annule) return
      gltf.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })
      s.modele = gltf.scene
      setInfoModele('')
      s.reconstruire?.()
    }, undefined, () => { if (!annule) setInfoModele('Modèle importé illisible : maquette générée affichée.') })
    return () => { annule = true }
  }, [modeleActif, maquette?.batiment?.id, maquette?.batiment?.a_modele_3d, maquette?.batiment?.modele_3d_format])

  // Mode photo : démarrage / arrêt / capture d'image
  useEffect(() => {
    const s = st.current
    if (!photo) return
    s.photoAnnule = false
    s.photoDemarrer?.(n => onPhoto?.(n)).catch(e => { console.error('[rendu photoréaliste]', e); onPhoto?.(-1) })
    return () => { s.photoAnnule = true; s.photoArreter?.() }
  }, [photo])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const ph = st.current.photo
    if (capture && ph) { ph.capturer = true; st.current.demander() }
  }, [capture])

  const ouvert = mode === 'batiment' && eclate > 0.08   // éclaté : on coupe les murs pour voir dedans
  const enCoupe = mode === 'batiment' && facadeOuverte   // façade avant ouverte (maquette « en coupe »)

  // Style de rendu (maquette blanche / matières) : bascule sans recharger
  useEffect(() => { st.current.appliquerStyle?.(rendu); st.current.reconstruire?.() }, [rendu])

  // ── Construction de la maquette (données, mode, sélection) ──
  useEffect(() => {
    const s = st.current
    const construire = () => {
      const { contenu, aller, demander, M, soleil, parvis } = s
      if (!contenu || !maquette) return
      contenu.children.slice().forEach(c => { contenu.remove(c); if (c !== s.modele) { libererObjet(c); c.traverse(o => o.geometry?.dispose?.()) } })
      s.cliquables = []
      s.obstacles = []
      const niveaux = maquette.niveaux || []
      if (!visite) s.visiteArreter?.()
      // Obstacles de la visite : tout maillage visible du contenu, sauf les volumes de sélection invisibles
      const obstacles = racine => { const l = []; racine.traverse(o => { if (o.isMesh && o.visible && o.material?.opacity !== 0) l.push(o) }); return l }

      if (s.modele && modeleActif) {
        const refs = {}
        niveaux.forEach(n => n.appartements.forEach(a => {
          if (a.ref_modele_3d) refs[a.ref_modele_3d] = { type: 'appartement', id: a.id, etat: a.etat_affiche, niveau: n.id }
          a.pieces.forEach(p => { if (p.ref_modele_3d) refs[p.ref_modele_3d] = { type: 'piece', id: p.id, etat: p.etat_affiche, appartement: a.id, niveau: n.id } })
        }))
        contenu.add(s.modele)
        s.modele.traverse(o => {
          if (!o.isMesh) return
          const lien = refs[o.name] || refs[o.parent?.name] || refs[o.userData?.GlobalId]
          if (lien) {
            o.material = M.etat[lien.etat] || M.etat.disponible
            o.userData.selection = lien
            s.cliquables.push(o)
          }
        })
        const bb = new THREE.Box3().setFromObject(s.modele)
        const c = bb.getCenter(new THREE.Vector3()), t = bb.getSize(new THREE.Vector3()).length()
        if (visite) {
          // Modèle importé (SketchUp, IFC, glTF) : départ au centre, sur le premier plancher trouvé sous 2 m
          s.obstacles = obstacles(s.modele)
          s.cliquables = []
          const r = new THREE.Raycaster(new THREE.Vector3(c.x, bb.min.y + 2, c.z), new THREE.Vector3(0, -1, 0))
          const h = r.intersectObjects(s.obstacles, false)[0]
          s.visiteDemarrer?.({ x: c.x, z: c.z, sol: h ? h.point.y : bb.min.y, lacet: 0 })
          demander()
          return
        }
        aller(c, c.clone().add(new THREE.Vector3(t * 0.7, t * 0.55, t * 0.8)))
        return
      }

      const dispo = niveaux.map(n => disposerNiveau(n))
      const L = Math.max(maquette.batiment.largeur_m || 0, ...dispo.map(d => d.largeur), 10)
      const P = Math.max(maquette.batiment.profondeur_m || 0, ...dispo.map(d => d.profondeur), 8)
      parvis.geometry.dispose()
      parvis.geometry = new THREE.PlaneGeometry(L + 14, P + 14)
      const uvp = parvis.geometry.attributes.uv
      for (let i = 0; i < uvp.count; i++) uvp.setXY(i, uvp.getX(i) * (L + 14), uvp.getY(i) * (P + 14))
      const taille = Math.max(L, P)
      const sc = soleil.shadow.camera
      sc.left = -taille; sc.right = taille; sc.top = taille; sc.bottom = -taille; sc.far = 260
      sc.updateProjectionMatrix()

      if (visite && niveaux.length) {
        // Visite : l'étage visité, meublé, murs pleine hauteur ; les autres niveaux en volume (façades, dalles)
        // pour voir le bâtiment par les fenêtres ; toiture au-dessus du dernier niveau.
        const iV = Math.max(0, niveaux.findIndex(n => n.id === niveauId))
        let cumulV = 0, baseV = 0
        const sansEtiquette = () => new THREE.Object3D()
        niveaux.forEach((n, i) => {
          const h = n.hauteur_m || 3
          const base = n.altitude_m ?? cumulV
          cumulV = base + h
          const g = construireNiveau({ niveau: n, dispo: dispo[i], L, P, h, coupe: h, M, cliquables: [], etiquette: sansEtiquette,
            mode: 'visite', aptActif: appartementId, interieurs: i === iV, seulementDalle: false, ouvert: false })
          g.position.y = base
          contenu.add(g)
          if (i === iV) baseV = base
        })
        const toit = construireToiture(M, L, P)
        toit.position.y = cumulV
        contenu.add(toit)
        contenu.updateMatrixWorld(true)
        s.obstacles = obstacles(contenu)
        const pl = dispo[iV].appartements.find(a => a.apt.id === appartementId) || dispo[iV].appartements[0]
        const depart = pl ? departAppartement(L, P, pl) : { x: 0, z: 0, lacet: 0 }
        s.visiteDemarrer?.({ ...depart, sol: baseV })
        soleil.position.set(taille * 1.4, cumulV + taille * 2, taille * 0.9)
        soleil.target.position.set(0, cumulV / 2, 0)
        demander()
        return
      }

      let cumul = 0, focus = null, hTot = 0
      niveaux.forEach((n, i) => {
        const h = n.hauteur_m || 3
        const base = n.altitude_m ?? cumul
        cumul = base + h
        hTot = Math.max(hTot, cumul)
        const visible = !masques.includes(n.id) && (mode === 'batiment' || n.id === niveauId ||
          (mode === 'etage' && niveaux.findIndex(x => x.id === niveauId) > i))
        if (!visible) return
        const courant = n.id === niveauId
        const coupe = mode === 'batiment' ? (ouvert && !enCoupe ? COUPE_PLAN : h) : (courant ? COUPE_PLAN : h)
        const g = construireNiveau({
          niveau: n, dispo: dispo[i], L, P, h, coupe, M, cliquables: courant || mode === 'batiment' ? s.cliquables : [],
          etiquette, mode, aptActif: appartementId, interieurs: mode !== 'batiment' ? courant : (ouvert || enCoupe),
          seulementDalle: mode !== 'batiment' && !courant, ouvert: enCoupe,
        })
        // Panneau de données « hologramme » à côté de chaque niveau (chiffres réels) + trait de rappel
        if (mode === 'batiment' && panneaux) {
          const lp = Math.min(8, Math.max(5, P * 0.55))
          const pan = panneauDonnees(n, h, lp)
          const px = L / 2 + 2.4 + lp * 0.35, pz = P / 2 - lp * 0.25
          pan.position.set(px, h * 0.48, pz)
          pan.rotation.y = Math.PI / 4
          pan.layers.set(1)   // dessiné après le post-traitement, comme les étiquettes (texte net)
          g.add(pan)
          const ligne = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(L / 2 + 0.3, h * 0.48, pz), new THREE.Vector3(px - lp * 0.35, h * 0.48, pz)]),
          new THREE.LineBasicMaterial({ color: 0xbfdbfe, transparent: true, opacity: 0.8, depthTest: false }))
          ligne.userData.panneau = true
          ligne.layers.set(1)
          g.add(ligne)
        }
        const yCible = base + (mode === 'batiment' ? eclate * i * h * 1.35 : 0)
        g.position.y = yCible
        g.userData.cibleY = yCible
        g.userData.index = i
        g.userData.base = base
        g.userData.h = h
        if (mode === 'batiment' && !ouvert && !panneaux) {
          const lab = etiquette(n.nom, '#64748b'); lab.scale.multiplyScalar(2)
          lab.position.set(-L / 2 - 3.2, h / 2, -P / 2); g.add(lab)
        }
        contenu.add(g)
        if (courant) focus = new THREE.Vector3(0, yCible, 0)
        if (mode === 'interieur' && courant) {
          const pl = dispo[i].appartements.find(a => a.apt.id === appartementId)
          if (pl) focus = new THREE.Vector3(-L / 2 + pl.x + pl.l / 2, yCible, -P / 2 + pl.z + pl.p / 2)
        }
      })
      if (mode === 'batiment' && !masques.includes(niveaux[niveaux.length - 1]?.id) && niveaux.length) {
        const toit = construireToiture(M, L, P)
        const n = niveaux.length - 1
        const yToit = cumul + eclate * (n + 1) * (niveaux[n].hauteur_m || 3) * 1.35
        toit.position.y = yToit; toit.userData.cibleY = yToit
        toit.visible = !ouvert || enCoupe
        contenu.add(toit)
      }
      soleil.position.set(taille * 1.4, hTot + taille * 2, taille * 0.9)
      soleil.target.position.set(0, hTot / 2, 0)

      if (mode === 'interieur' && focus) aller(focus, focus.clone().add(new THREE.Vector3(5, 11, 9)))
      else if (mode === 'etage' && focus) aller(focus, focus.clone().add(new THREE.Vector3(taille * 0.15, taille * 0.95, taille * 0.75)))
      else {
        const hEc = hTot * (1 + eclate * 1.35)
        const c = new THREE.Vector3(0, hEc / 2, 0)
        aller(c, new THREE.Vector3(taille * 0.95 + (panneaux ? 3 : 0), hEc * 0.45 + taille * 0.25, taille * 1.05))
      }
      demander()
    }
    s.reconstruire = construire
    construire()
  }, [maquette, mode, niveauId, appartementId, masques, modeleActif, ouvert, enCoupe, panneaux, visite])   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Vue éclatée : seules les hauteurs cibles changent (animation fluide, pas de reconstruction) ──
  const eclatePrec = useRef(eclate)
  useEffect(() => {
    const s = st.current
    if (eclatePrec.current === eclate) return   // seulement quand le curseur bouge (pas au chargement)
    eclatePrec.current = eclate
    if (!s.contenu || mode !== 'batiment') return
    let hTot = 0, taille = 0
    s.contenu.children.forEach(o => {
      if (o.userData.index === undefined) {
        if (o.userData.cibleY !== undefined) {   // toiture
          const niv = s.contenu.children.filter(x => x.userData.index !== undefined)
          const der = niv[niv.length - 1]
          if (der) o.userData.cibleY = der.userData.base + der.userData.h + eclate * (der.userData.index + 1) * der.userData.h * 1.35
        }
        return
      }
      o.userData.cibleY = o.userData.base + eclate * o.userData.index * o.userData.h * 1.35
      hTot = Math.max(hTot, o.userData.cibleY + o.userData.h)
      const bb = new THREE.Box3()
      o.children.forEach(c => { if (!c.userData?.panneau && !c.isSprite) bb.expandByObject(c) })
      if (!bb.isEmpty()) taille = Math.max(taille, bb.max.x - bb.min.x, bb.max.z - bb.min.z)
    })
    if (hTot && taille) {
      const c = new THREE.Vector3(0, hTot / 2, 0)
      s.aller(c, new THREE.Vector3(taille * 0.85, hTot * 0.55 + taille * 0.35, taille * 0.95))
    }
    s.demander()
  }, [eclate, mode])

  const pleinEcranPossible = typeof document !== 'undefined' && !!document.fullscreenEnabled
  const basculerPleinEcran = () => {
    if (document.fullscreenElement) document.exitFullscreen?.()
    else cadre.current?.requestFullscreen?.().catch(() => {})
  }
  const boutonVisite = { minWidth: 44, minHeight: 44, padding: '0 12px', borderRadius: 10, border: 'none', background: 'rgba(15,23,42,.78)',
    color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', backdropFilter: 'blur(6px)', display: 'inline-flex', alignItems: 'center',
    justifyContent: 'center', gap: 6, transition: 'background-color .15s ease-out' }
  return (
    <div ref={cadre} style={{ position: 'relative', width: '100%', background: '#0f172a', borderRadius: 14 }}>
      <div ref={hote} role="img" aria-label={visite ? 'Visite 3D de la Guest House à hauteur d\'homme' : 'Maquette 3D du bâtiment Guest House'}
        style={{ width: '100%', height: pleinEcran ? '100vh' : hauteur, borderRadius: 14, overflow: 'hidden', touchAction: 'none', background: '#dde7f0', cursor: 'grab' }} />
      {infoModele && (
        <div style={{ position: 'absolute', top: 10, left: 10, right: 10, background: 'rgba(15,23,42,.8)', color: '#fff', fontSize: 12, padding: '6px 10px', borderRadius: 8 }}>{infoModele}</div>
      )}
      {!visite && (mode !== 'batiment' || ouvert) ? (
        <div style={{ position: 'absolute', left: 10, bottom: 10, background: 'rgba(255,255,255,.9)', color: '#334155', fontSize: 11, padding: '4px 9px', borderRadius: 8 }}>
          ✂️ Coupe horizontale à {String(COUPE_PLAN).replace('.', ',')} m
        </div>
      ) : null}
      {visite && (
        <>
          <div style={{ position: 'absolute', top: 10, right: 10, display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {onEtageVisite && <button type="button" onClick={() => onEtageVisite(1)} style={boutonVisite} aria-label="Étage au-dessus">⬆️ Étage</button>}
            {onEtageVisite && <button type="button" onClick={() => onEtageVisite(-1)} style={boutonVisite} aria-label="Étage en dessous">⬇️ Étage</button>}
            {pleinEcranPossible && <button type="button" onClick={basculerPleinEcran} style={boutonVisite} aria-label="Plein écran">⛶</button>}
            <button type="button" onClick={() => { if (document.fullscreenElement) document.exitFullscreen?.(); onQuitterVisite?.() }} style={{ ...boutonVisite, background: 'rgba(185,28,28,.88)' }}>✕ Quitter la visite</button>
          </div>
          <div style={{ position: 'absolute', left: 10, top: 10, maxWidth: 'calc(100% - 20px)', background: 'rgba(15,23,42,.72)', color: '#fff', fontSize: 12, padding: '6px 10px', borderRadius: 8, pointerEvents: 'none' }}>
            {tactile ? '🕹️ Joystick pour marcher · glissez pour regarder' : '⌨️ Z Q S D ou flèches pour marcher · Maj = plus vite · glissez pour regarder'}
          </div>
          {tactile && <Joystick onChange={(x, y) => st.current.joystick?.(x, y)} />}
        </>
      )}
    </div>
  )
}

// Joystick tactile de la visite (téléphone / tablette) : renvoie x, y entre -1 et 1 tant que le doigt est posé.
function Joystick({ onChange }) {
  const zone = useRef(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const R = 46
  const suivre = e => {
    const r = zone.current.getBoundingClientRect()
    let x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2)
    const d = Math.hypot(x, y)
    if (d > R) { x = x / d * R; y = y / d * R }
    setPos({ x, y }); onChange(x / R, y / R)
  }
  const relacher = () => { setPos({ x: 0, y: 0 }); onChange(0, 0) }
  return (
    <div ref={zone} role="application" aria-label="Joystick de déplacement"
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); suivre(e) }}
      onPointerMove={e => { if (e.buttons || e.pointerType === 'touch') suivre(e) }}
      onPointerUp={relacher} onPointerCancel={relacher}
      style={{ position: 'absolute', left: 16, bottom: 16, width: R * 2 + 28, height: R * 2 + 28, borderRadius: '50%', background: 'rgba(15,23,42,.35)',
        border: '2px solid rgba(255,255,255,.55)', touchAction: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'rgba(255,255,255,.88)', boxShadow: '0 2px 8px rgba(0,0,0,.3)',
        transform: `translate(${pos.x}px, ${pos.y}px)`, pointerEvents: 'none' }} />
    </div>
  )
}

