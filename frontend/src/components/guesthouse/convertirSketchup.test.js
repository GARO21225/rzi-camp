// Conversion d'un export SketchUp (.dae / .obj) en GLB : unités, axe vertical, noms des groupes conservés.
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { sketchupVersGlb } from './convertirSketchup'

// Boîte de 400 × 200 × 120 pouces (≈ 10,16 × 5,08 × 3,05 m), Z vertical comme SketchUp, groupe « A101 »
const P = [[0, 0, 0], [400, 0, 0], [400, 200, 0], [0, 200, 0], [0, 0, 120], [400, 0, 120], [400, 200, 120], [0, 200, 120]]
const T = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
const DAE = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><unit meter="0.0254" name="inch"/><up_axis>Z_UP</up_axis></asset>
  <library_effects><effect id="e"><profile_COMMON><technique sid="c"><lambert><diffuse><color>0.8 0.7 0.6 1</color></diffuse></lambert></technique></profile_COMMON></effect></library_effects>
  <library_materials><material id="m" name="Enduit"><instance_effect url="#e"/></material></library_materials>
  <library_geometries><geometry id="g"><mesh>
    <source id="g-p"><float_array id="g-pa" count="${P.length * 3}">${P.flat().join(' ')}</float_array>
      <technique_common><accessor source="#g-pa" count="${P.length}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
    <vertices id="g-v"><input semantic="POSITION" source="#g-p"/></vertices>
    <triangles material="m" count="${T.length}"><input semantic="VERTEX" source="#g-v" offset="0"/><p>${T.flat().join(' ')}</p></triangles>
  </mesh></geometry></library_geometries>
  <library_visual_scenes><visual_scene id="s"><node id="A101" name="A101">
    <instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="m" target="#m"/></technique_common></bind_material></instance_geometry>
  </node></visual_scene></library_visual_scenes>
  <scene><instance_visual_scene url="#s"/></scene>
</COLLADA>`
const OBJ = `o A102\n${P.map(p => `v ${p.join(' ')}`).join('\n')}\n${T.map(t => `f ${t.map(i => i + 1).join(' ')}`).join('\n')}\n`

async function relire(fichier) {
  const buf = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsArrayBuffer(fichier) })
  const gltf = await new Promise((ok, ko) => new GLTFLoader().parse(buf, '', ok, ko))
  gltf.scene.updateMatrixWorld(true)
  return { scene: gltf.scene, taille: new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3()) }
}

describe('Conversion SketchUp → GLB', () => {
  it('COLLADA : pouces → mètres, Z vertical → Y vertical, groupe « A101 » conservé', async () => {
    const r = await sketchupVersGlb([new File([DAE], 'guest-house.dae')])
    expect(r.fichier.name).toBe('guest-house.glb')
    const { scene, taille } = await relire(r.fichier)
    expect(scene.getObjectByName('A101')).toBeTruthy()
    expect(taille.x).toBeCloseTo(10.16, 1)
    expect(taille.y).toBeCloseTo(3.048, 1)   // hauteur (120 pouces) sur l'axe vertical Y
    expect(taille.z).toBeCloseTo(5.08, 1)
  })

  it('OBJ en pouces : mis en mètres et redressé ; objet « A102 » conservé', async () => {
    const r = await sketchupVersGlb([new File([OBJ], 'gh.obj')])
    expect(r.unite).toBe('pouces')
    const { scene, taille } = await relire(r.fichier)
    expect(scene.getObjectByName('A102')).toBeTruthy()
    expect(taille.x).toBeCloseTo(10.16, 1)
    expect(taille.y).toBeCloseTo(3.048, 1)
  })

  it('STL (SketchUp pour le Web gratuit) : pouces → mètres, redressé', async () => {
    const facettes = T.map(t => `facet normal 0 0 0\n outer loop\n${t.map(i => `  vertex ${P[i].join(' ')}`).join('\n')}\n endloop\nendfacet`).join('\n')
    const r = await sketchupVersGlb([new File([`solid gh\n${facettes}\nendsolid gh\n`], 'guest-house.stl')])
    expect(r.unite).toBe('pouces')
    const { taille } = await relire(r.fichier)
    expect(taille.x).toBeCloseTo(10.16, 1)
    expect(taille.y).toBeCloseTo(3.048, 1)
  })

  it('refuse un envoi sans modèle', async () => {
    await expect(sketchupVersGlb([new File(['x'], 'texture.png')])).rejects.toThrow(/\.dae, \.obj ou \.stl/)
  })
})
