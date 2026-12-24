import * as T from 'three'
import { approaches, edge, limit } from './lanes'
import { Model } from './models'

// Keep the original high-resolution intersection intact. Each extension uses
// the same metre coordinates, lane offsets and median as its central tile.
export function extensions(scene: T.Scene, roads = approaches) {
  for (const [index, r] of roads.entries()) {
    const group = new T.Group()
    group.rotation.y = (-index * Math.PI) / 2
    scene.add(group)
    const size = limit(r) - edge,
      half = r.halfWidth + 10
    const canvas = document.createElement('canvas')
    canvas.width = 2048
    canvas.height = 768
    const ctx = canvas.getContext('2d')!
    ctx.scale(2048 / size, 768 / (half * 2))
    ctx.translate(0, half)
    const stripe = (z: number, w: number, color: string, x = 0, len = size) => {
      ctx.fillStyle = color
      ctx.fillRect(x, z - w / 2, len, w)
    }
    stripe(0, half * 2, '#a4c568')
    stripe(0, half * 2 - 9, '#d6d4cc')
    stripe(0, half * 2 - 11, '#565b62')
    for (const side of [-1, 1]) {
      for (const dz of [0, 4.15]) stripe((r.halfWidth + dz) * side, 0.17, '#faf8eb')
      stripe(side * (r.halfWidth + 2.05), 3.91, '#61656b')
      for (let i = 1; i < (side === 1 ? r.lanes.length : r.outbound - 1); i++) {
        const z = side * (r.halfWidth - i * r.laneWidth)
        for (let x = 0; x < size; x += 4.7) stripe(z, 0.15, '#fffbee', x, 2.4)
      }
    }
    stripe(r.medianCenter, r.medianWidth + 0.02, '#ffc855')
    stripe(r.medianCenter, r.medianWidth - 0.22, '#ece7db')
    stripe(r.medianCenter, r.medianWidth - 0.88, '#739e4d')
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 8
    const mesh = new T.Mesh(new T.PlaneGeometry(size, half * 2), new T.MeshLambertMaterial({ map }))
    mesh.rotation.x = -Math.PI / 2
    mesh.position.x = -edge - size / 2
    mesh.receiveShadow = true
    const batch = new Model()
    batch.add(mesh.position.x, -1.29, 0, size, 2.22, half * 2, '#9d856b')
    const canopy = new T.DodecahedronGeometry(0.5, 0)
    for (let s = edge + 0.85; s < limit(r); s += 1.65)
      batch.add(-s, 0.36, r.medianCenter, 1.85, 0.88, 1.85, s % 3 < 1.5 ? '#729a44' : '#93b452', s, canopy)
    for (let s = edge + 6; s < limit(r); s += 13) {
      for (const side of [-1, 1]) {
        const z = side * (half - 2.3)
        batch.add(-s, 1.4, z, 0.37, 2.8, 0.37, '#876643')
        batch.add(-s, 4, z, 4, 5, 4, s % 2 < 1 ? '#628944' : '#769d4b', s, canopy)
        batch.add(-s, 0.19, side * (half - 4.8), 12.96, 0.36, 0.2, '#edeada')
      }
    }
    const scenery = batch.mesh()
    scenery.castShadow = true
    group.add(mesh, scenery)
  }
}
