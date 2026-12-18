// Modèle SketchUp → glTF (GLB) DANS LE NAVIGATEUR, au moment de l'import (18/12/2026, Edgar : modéliser la
// Guest House dans SketchUp, par exemple piloté par Claude via sketchup-mcp). SketchUp / sketchup-mcp exportent en
// COLLADA (.dae, recommandé : garde les noms des groupes / composants et les matières) ou en OBJ (+ .mtl).
// Les textures (.png / .jpg) sélectionnées EN MÊME TEMPS que le modèle sont retrouvées par leur nom de fichier.
// Chaque groupe / composant garde son nom : nommez-les avec le code de l'espace (ex. « A101 », « A101-2 ») pour
// les relier dans « Modélisation » (Objet du modèle 3D). Rien n'est envoyé ailleurs que sur notre serveur.
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

// File.text() manque dans certains navigateurs anciens (et dans jsdom) : FileReader en secours
const lireTexte = f => (typeof f.text === 'function' ? f.text() : new Promise((ok, ko) => {
  const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(r.error); r.readAsText(f)
}))
const nomSeul = u => decodeURIComponent(String(u).split(/[\\/]/).pop().split('?')[0]).toLowerCase()

/** @param fichiers FileList / tableau : UN modèle (.dae, .obj ou .stl) + éventuellement .mtl et textures.
 * .stl = export de SketchUp pour le Web gratuit : forme seule (ni couleurs, ni textures, ni noms d'objets). */
export async function sketchupVersGlb(fichiers) {
  const liste = Array.from(fichiers)
  const modele = liste.find(f => /\.(dae|obj|stl)$/i.test(f.name))
  if (!modele) throw new Error('Choisissez le fichier du modèle (.dae, .obj ou .stl), avec ses textures si besoin.')
  // Les autres fichiers (textures, .mtl) sont servis par leur nom, quel que soit le chemin écrit dans le modèle
  const urls = new Map(liste.filter(f => f !== modele).map(f => [f.name.toLowerCase(), URL.createObjectURL(f)]))
  const manquants = new Set()
  const gestionnaire = new THREE.LoadingManager()
  gestionnaire.setURLModifier(u => {
    if (/^(blob:|data:)/.test(u)) return u
    const trouve = urls.get(nomSeul(u))
    if (!trouve) { manquants.add(nomSeul(u)); return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=' }
    return trouve
  })
  // Fin du chargement des textures : posé AVANT la lecture du modèle (qui déclenche les chargements)
  let commence = false, fini = false, signaler = () => {}
  gestionnaire.onStart = () => { commence = true }
  gestionnaire.onLoad = () => { fini = true; signaler() }
  const texturesChargees = () => new Promise(ok => {
    if (!commence || fini) { ok(); return }
    signaler = ok
    setTimeout(ok, 10000)   // filet : une texture qui ne répond pas ne bloque pas l'import
  })
  const estStl = /\.stl$/i.test(modele.name)
  const texte = estStl ? null : await lireTexte(modele)
  let racine, unite = 'indiquée dans le fichier'
  try {
    if (/\.dae$/i.test(modele.name)) {
      const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js')
      const res = new ColladaLoader(gestionnaire).parse(texte, '')
      if (!res?.scene) throw new Error('Fichier COLLADA (.dae) illisible.')
      racine = res.scene   // unités et axe vertical (Z de SketchUp) déjà convertis par le chargeur
    } else if (estStl) {
      // STL (binaire ou texte) : une seule forme, sans matière → enduit clair uniforme
      const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js')
      const tampon = await (typeof modele.arrayBuffer === 'function' ? modele.arrayBuffer() : new Promise((ok, ko) => {
        const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(r.error); r.readAsArrayBuffer(modele)
      }))
      const geo = new STLLoader().parse(tampon)
      if (!geo.attributes.normal) geo.computeVertexNormals()
      const couleur = geo.hasColors ? { vertexColors: true } : { color: 0xe9e6e1 }
      racine = new THREE.Group()
      racine.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide, ...couleur })))
      racine.rotation.x = -Math.PI / 2   // Z vertical (SketchUp) → Y vertical
      const taille = new THREE.Box3().setFromObject(racine).getSize(new THREE.Vector3())
      unite = Math.max(taille.x, taille.y, taille.z) > 150 ? 'pouces' : 'mètres'
      if (unite === 'pouces') racine.scale.setScalar(0.0254)
    } else {
      const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js')
      const chargeur = new OBJLoader(gestionnaire)
      const mtl = liste.find(f => /\.mtl$/i.test(f.name))
      if (mtl) {
        const { MTLLoader } = await import('three/examples/jsm/loaders/MTLLoader.js')
        const mats = new MTLLoader(gestionnaire).parse(await lireTexte(mtl), '')
        mats.preload()
        chargeur.setMaterials(mats)
      }
      racine = chargeur.parse(texte)
      // OBJ de SketchUp : Z vertical → Y vertical (glTF / Three.js). L'OBJ ne dit PAS son unité (pouces ou unité
      // du modèle selon l'export) : plus de 150 unités de côté = forcément des pouces (aucun bâtiment de la Guest
      // House ne fait 150 m ; le plus petit fait plus de 150 pouces). Le .dae, qui porte son unité, reste conseillé.
      racine.rotation.x = -Math.PI / 2
      const taille = new THREE.Box3().setFromObject(racine).getSize(new THREE.Vector3())
      unite = Math.max(taille.x, taille.y, taille.z) > 150 ? 'pouces' : 'mètres'
      if (unite === 'pouces') racine.scale.setScalar(0.0254)
    }
    // attendre le chargement des textures avant d'exporter
    await texturesChargees()
    racine.updateMatrixWorld(true)
    let maillages = 0
    racine.traverse(o => { if (o.isMesh) maillages++ })
    if (!maillages) throw new Error('Aucune géométrie trouvée dans ce modèle.')
    const objets = new Set()
    racine.traverse(o => { if (o.name && !o.isMesh) objets.add(o.name) })
    racine.name = modele.name.replace(/\.(dae|obj|stl)$/i, '')
    const glb = await new GLTFExporter().parseAsync(racine, { binary: true, onlyVisible: true })
    return {
      fichier: new File([glb], `${racine.name || 'modele'}.glb`, { type: 'model/gltf-binary' }),
      nbMaillages: maillages,
      nbObjets: objets.size,
      unite,
      texturesManquantes: [...manquants],
    }
  } finally {
    urls.forEach(u => URL.revokeObjectURL(u))
  }
}
