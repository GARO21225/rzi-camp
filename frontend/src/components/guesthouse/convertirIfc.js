// Conversion IFC → glTF (GLB) DANS LE NAVIGATEUR, au moment de l'import (aucun logiciel à installer,
// rien n'est envoyé ailleurs que sur notre serveur). Moteur : web-ifc (That Open, licence MPL-2.0),
// chargé seulement ici. Chaque élément IFC devient un objet nommé par son GlobalId : il suffit de
// recopier ce GlobalId dans « Objet du modèle 3D » (onglet Modélisation) pour relier l'élément à
// l'appartement ou à la pièce (état réel, clic → fiche).
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

export async function ifcVersGlb(fichier, onProgres) {
  const WebIFC = await import('web-ifc')
  const { default: wasmUrl } = await import('web-ifc/web-ifc.wasm?url')
  const api = new WebIFC.IfcAPI()
  await api.Init(() => wasmUrl, true)   // un seul fil : pas besoin d'en-têtes COOP/COEP sur le serveur
  const modelID = api.OpenModel(new Uint8Array(await fichier.arrayBuffer()), { COORDINATE_TO_ORIGIN: true })
  if (modelID < 0) throw new Error('Fichier IFC illisible.')
  const racine = new THREE.Group()
  racine.name = fichier.name.replace(/\.ifc$/i, '')
  const materiaux = new Map()
  const materiau = c => {
    const cle = [c.x, c.y, c.z, c.w].map(v => Math.round(v * 255)).join(',')
    if (!materiaux.has(cle)) {
      materiaux.set(cle, new THREE.MeshStandardMaterial({
        color: new THREE.Color(c.x, c.y, c.z), roughness: 0.8, side: THREE.DoubleSide,
        transparent: c.w < 0.99, opacity: c.w,
      }))
    }
    return materiaux.get(cle)
  }
  let n = 0
  const elements = {}
  try {
    api.StreamAllMeshes(modelID, (mesh, i, total) => {
      let globalId = '', type = ''
      try {
        const ligne = api.GetLine(modelID, mesh.expressID)
        globalId = ligne?.GlobalId?.value || ''
        type = api.GetNameFromTypeCode?.(api.GetLineType(modelID, mesh.expressID)) || ''
      } catch { /* élément sans GlobalId : nom technique */ }
      const nom = globalId || `ifc-${mesh.expressID}`
      const groupe = new THREE.Group()
      groupe.name = nom
      groupe.userData = { GlobalId: globalId, expressID: mesh.expressID, type }
      const geos = mesh.geometries
      for (let k = 0; k < geos.size(); k++) {
        const pg = geos.get(k)
        if (pg.geomType) continue   // lignes / points (annotations) ignorés
        const g = api.GetGeometry(modelID, pg.geometryExpressID)
        const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize())
        const idx = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize())
        const nb = v.length / 6
        const pos = new Float32Array(nb * 3), nor = new Float32Array(nb * 3)
        for (let j = 0; j < nb; j++) {
          pos[j * 3] = v[j * 6]; pos[j * 3 + 1] = v[j * 6 + 1]; pos[j * 3 + 2] = v[j * 6 + 2]
          nor[j * 3] = v[j * 6 + 3]; nor[j * 3 + 1] = v[j * 6 + 4]; nor[j * 3 + 2] = v[j * 6 + 5]
        }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
        geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
        const m = new THREE.Mesh(geo, materiau(pg.color))
        m.name = nom
        m.applyMatrix4(new THREE.Matrix4().fromArray(pg.flatTransformation))
        groupe.add(m)
        g.delete?.()
      }
      if (groupe.children.length) {
        racine.add(groupe)
        n++
        if (type) elements[type] = (elements[type] || 0) + 1
      }
      onProgres?.(i + 1, total)
    })
  } finally {
    api.CloseModel(modelID)
  }
  if (!n) throw new Error("Aucun élément 3D trouvé dans ce fichier IFC.")
  const glb = await new GLTFExporter().parseAsync(racine, { binary: true })
  racine.traverse(o => o.geometry?.dispose?.())
  materiaux.forEach(m => m.dispose())
  return {
    fichier: new File([glb], `${racine.name || 'modele'}.glb`, { type: 'model/gltf-binary' }),
    nbElements: n,
    elements,
  }
}
