// Jumeau numérique Guest House — vue 3D (Three.js, open source, chargée à part).
// Trois niveaux de navigation : bâtiment (6 niveaux, vue éclatée, niveaux masqués), étage (appartements
// cliquables), intérieur (pièces). Les couleurs viennent de l'état RÉEL renvoyé par
// /api/guesthouse/batiments/<id>/maquette/ (occupation, maintenance) — rien n'est simulé.
// Modèle importé (glTF / GLB) : un objet dont le nom = « ref_modele_3d » d'un appartement ou d'une pièce
// devient cliquable et prend la couleur de son état. Sans géométrie saisie, une disposition
// AUTOMATIQUE est affichée (signalée comme telle à l'écran).
import React, { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { API_BASE } from '../../api'
import { COULEURS_ETAT, disposerNiveau, disposerPieces } from '../../utils/guestHouse3d'

const reduit = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function etiquette(texte, couleur = '#0f172a') {
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d')
  const taille = 44
  ctx.font = `600 ${taille}px IBM Plex Sans, sans-serif`
  const l = Math.ceil(ctx.measureText(texte).width) + 28
  c.width = l; c.height = taille + 22
  ctx.font = `600 ${taille}px IBM Plex Sans, sans-serif`
  ctx.fillStyle = 'rgba(255,255,255,.92)'
  ctx.beginPath(); ctx.roundRect?.(0, 0, l, taille + 22, 14); ctx.fill()
  ctx.fillStyle = couleur; ctx.textBaseline = 'middle'
  ctx.fillText(texte, 14, (taille + 22) / 2)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }))
  s.scale.set(l / 70, (taille + 22) / 70, 1)
  s.renderOrder = 10
  return s
}

function boite(l, h, p, couleur, opacite = 0.85) {
  const g = new THREE.BoxGeometry(l, h, p)
  const m = new THREE.MeshStandardMaterial({ color: couleur, transparent: opacite < 1, opacity: opacite, roughness: 0.7, metalness: 0.05 })
  const mesh = new THREE.Mesh(g, m)
  const aretes = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.5 }))
  mesh.add(aretes)
  return mesh
}

function liberer(obj) {
  obj.traverse(o => {
    o.geometry?.dispose?.()
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : []
    ms.forEach(m => { m.map?.dispose?.(); m.dispose?.() })
  })
}

export default function Vue3DGuestHouse({ maquette, mode, niveauId, appartementId, eclate = 0, masques = [],
  modeleActif = false, onSelection, hauteur = 520 }) {
  const hote = useRef(null)
  const etat = useRef({})
  const [infoModele, setInfoModele] = useState('')

  // Initialisation : scène, caméra, contrôles (une fois)
  useEffect(() => {
    const el = hote.current
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(el.clientWidth, el.clientHeight)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0xeef2f7)
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 2000)
    camera.position.set(40, 35, 45)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = !reduit()
    controls.maxPolarAngle = Math.PI * 0.495
    scene.add(new THREE.HemisphereLight(0xffffff, 0x94a3b8, 1.1))
    const soleil = new THREE.DirectionalLight(0xffffff, 1.2)
    soleil.position.set(30, 60, 20)
    scene.add(soleil)
    const sol = new THREE.Mesh(new THREE.CircleGeometry(200, 48), new THREE.MeshStandardMaterial({ color: 0xdfe6dc, roughness: 1 }))
    sol.rotation.x = -Math.PI / 2; sol.position.y = -0.06
    scene.add(sol)
    const contenu = new THREE.Group()
    scene.add(contenu)

    let rafId = 0, cible = null
    const rendre = () => {
      rafId = 0
      if (cible) {
        controls.target.lerp(cible.t, 0.18)
        camera.position.lerp(cible.p, 0.18)
        if (controls.target.distanceTo(cible.t) < 0.05 && camera.position.distanceTo(cible.p) < 0.05) cible = null
      }
      const bouge = controls.update()
      renderer.render(scene, camera)
      if (cible || bouge) demander()
    }
    const demander = () => { if (!rafId) rafId = requestAnimationFrame(rendre) }
    controls.addEventListener('change', demander)

    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight)
      camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1)
      camera.updateProjectionMatrix()
      demander()
    })
    ro.observe(el)

    // Sélection au clic (pas après un glisser de caméra)
    const ray = new THREE.Raycaster(), souris = new THREE.Vector2()
    let appui = null
    const down = e => { appui = { x: e.clientX, y: e.clientY } }
    const up = e => {
      if (!appui || Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > 6) return
      const r = renderer.domElement.getBoundingClientRect()
      souris.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(souris, camera)
      const touches = ray.intersectObjects(etat.current.cliquables || [], false)
      const hit = touches.find(t => t.object.visible)
      if (hit) etat.current.onSelection?.(hit.object.userData.selection)
    }
    renderer.domElement.addEventListener('pointerdown', down)
    renderer.domElement.addEventListener('pointerup', up)

    etat.current = {
      ...etat.current, renderer, scene, camera, controls, contenu, demander,
      viser: (t, p) => {
        if (reduit()) { controls.target.copy(t); camera.position.copy(p); controls.update(); demander(); return }
        cible = { t: t.clone(), p: p.clone() }; demander()
      },
    }
    demander()
    return () => {
      ro.disconnect()
      cancelAnimationFrame(rafId)
      renderer.domElement.removeEventListener('pointerdown', down)
      renderer.domElement.removeEventListener('pointerup', up)
      controls.dispose()
      liberer(scene)
      renderer.dispose()
      el.removeChild(renderer.domElement)
    }
  }, [])

  useEffect(() => { etat.current.onSelection = onSelection }, [onSelection])

  // Modèle importé (glTF / GLB), téléchargé avec le jeton de connexion
  useEffect(() => {
    const st = etat.current
    if (!modeleActif || !maquette?.batiment?.a_modele_3d || maquette.batiment.modele_3d_format === 'ifc') {
      st.modele = null; setInfoModele(''); return
    }
    let annule = false
    const loader = new GLTFLoader()
    loader.setRequestHeader({ Authorization: `Bearer ${localStorage.getItem('access_token') || ''}` })
    setInfoModele('Chargement du modèle importé…')
    loader.load(`${API_BASE}/api/guesthouse/batiments/${maquette.batiment.id}/modele/`, gltf => {
      if (annule) return
      st.modele = gltf.scene
      setInfoModele('')
      st.reconstruire?.()
    }, undefined, () => { if (!annule) setInfoModele('Modèle importé illisible : maquette générée affichée.') })
    return () => { annule = true }
  }, [modeleActif, maquette?.batiment?.id, maquette?.batiment?.a_modele_3d, maquette?.batiment?.modele_3d_format])

  // Construction de la scène à partir des données
  useEffect(() => {
    const st = etat.current
    const construire = () => {
      const { contenu, viser, demander } = st
      if (!contenu || !maquette) return
      contenu.children.slice().forEach(c => { contenu.remove(c); if (c !== st.modele) liberer(c) })
      st.cliquables = []
      const niveaux = maquette.niveaux || []
      const refs = {}
      niveaux.forEach(n => n.appartements.forEach(a => {
        if (a.ref_modele_3d) refs[a.ref_modele_3d] = { type: 'appartement', id: a.id, etat: a.etat_affiche, niveau: n.id }
        a.pieces.forEach(p => { if (p.ref_modele_3d) refs[p.ref_modele_3d] = { type: 'piece', id: p.id, etat: p.etat_affiche, appartement: a.id, niveau: n.id } })
      }))

      if (st.modele && modeleActif) {
        // Modèle importé : coloration / sélection par correspondance de nom
        contenu.add(st.modele)
        st.modele.traverse(o => {
          if (!o.isMesh) return
          const lien = refs[o.name] || refs[o.parent?.name] || refs[o.userData?.GlobalId]
          if (lien) {
            o.material = new THREE.MeshStandardMaterial({ color: COULEURS_ETAT[lien.etat] || '#94a3b8', transparent: true, opacity: 0.85 })
            o.userData.selection = lien
            st.cliquables.push(o)
          }
        })
        const bb = new THREE.Box3().setFromObject(st.modele)
        const c = bb.getCenter(new THREE.Vector3()), t = bb.getSize(new THREE.Vector3()).length()
        viser(c, c.clone().add(new THREE.Vector3(t * 0.7, t * 0.55, t * 0.8)))
        return
      }

      // Maquette générée depuis les données (géométrie saisie, sinon disposition automatique)
      const dispo = niveaux.map(n => disposerNiveau(n))
      const largeur = Math.max(maquette.batiment.largeur_m || 0, ...dispo.map(d => d.largeur), 10)
      const profondeur = Math.max(maquette.batiment.profondeur_m || 0, ...dispo.map(d => d.profondeur), 8)
      const ox = -largeur / 2, oz = -profondeur / 2
      let focus = null
      niveaux.forEach((n, i) => {
        const visible = !masques.includes(n.id) && (mode === 'batiment' || n.id === niveauId)
        if (!visible) return
        const h = n.hauteur_m || 3
        const y = (n.altitude_m ?? i * h) + (mode === 'batiment' ? eclate * i * h * 1.2 : 0)
        const g = new THREE.Group(); g.position.y = y
        const dalle = boite(largeur + 0.6, 0.25, profondeur + 0.6, n.id === niveauId ? 0xcbd5e1 : 0xe2e8f0, 1)
        dalle.position.set(0, 0, 0)
        dalle.userData.selection = { type: 'niveau', id: n.id }
        st.cliquables.push(dalle)
        g.add(dalle)
        if (mode === 'batiment') {
          const lab = etiquette(n.nom); lab.scale.multiplyScalar(2.2); lab.position.set(ox - 4, h / 2, oz); g.add(lab)
        }
        dispo[i].appartements.forEach(({ apt, x, z, l, p }) => {
          const interieur = mode === 'interieur' && apt.id === appartementId
          if (mode === 'interieur' && !interieur) {
            const fantome = boite(l, 0.1, p, 0xe2e8f0, 0.35); fantome.position.set(ox + x + l / 2, 0.2, oz + z + p / 2); g.add(fantome)
            return
          }
          if (interieur) {
            disposerPieces(apt, l, p).forEach(({ piece, x: px, z: pz, l: pl, p: pp }) => {
              const m = boite(pl - 0.12, h * 0.45, pp - 0.12, COULEURS_ETAT[piece.etat_affiche] || piece.couleur, 0.9)
              m.position.set(ox + x + px + pl / 2, 0.15 + h * 0.225, oz + z + pz + pp / 2)
              m.userData.selection = { type: 'piece', id: piece.id, appartement: apt.id, niveau: n.id }
              st.cliquables.push(m)
              g.add(m)
              const lab = etiquette(`${piece.icone || ''} ${piece.nom || piece.type}`.trim())
              lab.position.set(m.position.x, h * 0.75, m.position.z); lab.scale.multiplyScalar(0.6); g.add(lab)
            })
            focus = new THREE.Vector3(ox + x + l / 2, y, oz + z + p / 2)
            return
          }
          const m = boite(l - 0.2, h * 0.85, p - 0.2, COULEURS_ETAT[apt.etat_affiche] || '#94a3b8', mode === 'etage' ? 0.9 : 0.75)
          m.position.set(ox + x + l / 2, 0.15 + h * 0.425, oz + z + p / 2)
          m.userData.selection = { type: 'appartement', id: apt.id, niveau: n.id }
          st.cliquables.push(m)
          g.add(m)
          if (mode === 'etage') {
            const lab = etiquette(apt.code); lab.position.set(m.position.x, h * 1.1, m.position.z); lab.scale.multiplyScalar(0.7); g.add(lab)
          }
        })
        contenu.add(g)
        if (mode === 'etage' && n.id === niveauId) focus = new THREE.Vector3(0, y, 0)
      })
      const taille = Math.max(largeur, profondeur)
      if (mode === 'interieur' && focus) viser(focus, focus.clone().add(new THREE.Vector3(6, 12, 10)))
      else if (mode === 'etage' && focus) viser(focus, focus.clone().add(new THREE.Vector3(0, taille * 1.1, taille * 0.6)))
      else {
        const hTot = niveaux.reduce((s, n) => s + (n.hauteur_m || 3), 0) * (1 + eclate * 1.2)
        const c = new THREE.Vector3(0, hTot / 2, 0)
        viser(c, new THREE.Vector3(taille * 1.1, hTot * 0.9 + taille * 0.4, taille * 1.3))
      }
      demander()
    }
    st.reconstruire = construire
    construire()
  }, [maquette, mode, niveauId, appartementId, eclate, masques, modeleActif])

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <div ref={hote} role="img" aria-label="Vue 3D du bâtiment Guest House"
        style={{ width: '100%', height: hauteur, borderRadius: 14, overflow: 'hidden', touchAction: 'none', background: '#eef2f7' }} />
      {infoModele && (
        <div style={{ position: 'absolute', top: 10, left: 10, right: 10, background: 'rgba(15,23,42,.8)', color: '#fff', fontSize: 12, padding: '6px 10px', borderRadius: 8 }}>{infoModele}</div>
      )}
    </div>
  )
}
