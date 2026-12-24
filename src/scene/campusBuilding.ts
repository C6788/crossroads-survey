import * as T from 'three'
import { approaches } from './lanes'
import { Model } from './models'

// One repeating window bay from 公常路与光侨路.html.
function facade(base: string, trim: string, glass: string, glow: string, columns: number, rows: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = base
  g.fillRect(0, 0, 128, 128)
  g.fillStyle = trim
  g.fillRect(0, 0, 10, 128)
  g.fillRect(0, 0, 128, 7)
  g.fillStyle = 'rgba(255,255,255,.08)'
  g.fillRect(10, 0, 3, 128)
  g.fillStyle = glass
  g.fillRect(31, 29, 67, 66)
  g.fillStyle = glow
  g.fillRect(34, 32, 61, 15)
  g.fillStyle = 'rgba(16,32,36,.2)'
  g.fillRect(34, 73, 61, 20)
  g.fillStyle = trim
  g.fillRect(29, 95, 71, 3)
  g.fillRect(29, 27, 3, 70)
  g.fillRect(97, 27, 3, 70)
  const map = new T.CanvasTexture(canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(columns, rows)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return new T.MeshLambertMaterial({ map })
}

export function campusBuilding(roads = approaches) {
  const campus = new T.Group()
  campus.name = '中山大学'
  // North is -X and east is -Z. The entrance faces the campus footpath.
  const { dx, dz } = roads[0]
  campus.position.set(-36 - dx, 0, -31.5 - dz)
  campus.scale.setScalar(0.54)

  function block(w: number, h: number, d: number, colors: [string, string, string, string],
    roofColor: string, wideCols: number, narrowCols: number, rows: number) {
    const wide = facade(...colors, wideCols, rows)
    const narrow = facade(...colors, narrowCols, rows)
    const roof = new T.MeshLambertMaterial({ color: roofColor })
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), [wide, wide, roof, roof, narrow, narrow])
    mesh.castShadow = mesh.receiveShadow = true
    mesh.position.y = h / 2
    campus.add(mesh)
    return mesh
  }
  const tower = block(15, 31, 28, ['#ad6b59', '#cc917e', '#38565c', '#839ba0'], '#8e5b50', 8, 4, 10)
  const annex = block(13.5, 9.2, 10.5, ['#b57a69', '#d7a08d', '#39565c', '#8ca1a1'], '#8d5c51', 4, 3, 3)
  annex.position.set(-0.4, 4.6, -19.2)

  // Bring the door and steps out to the front of the wider podium.
  const podium = new Model()
  podium.add(0.2, 2.2, 0, 17.2, 4.4, 30.6, '#b47766')
  podium.add(8.86, 1.8, 0, 0.15, 3, 4.6, '#28434a')
  podium.add(9.9, 4.24, 0, 2.9, 0.24, 7.2, '#dccfbb')
  for (const z of [-3, 3]) podium.add(10.8, 2.06, z, 0.22, 4.12, 0.22, '#cdd5cb')
  podium.add(9.6, 0.08, 0, 1.65, 0.16, 7, '#d7cebc')
  podium.add(9.25, 0.24, 0, 1, 0.16, 6.1, '#d7cebc')
  const entrance = podium.mesh()
  entrance.castShadow = true
  campus.add(entrance)
  campus.updateMatrixWorld()
  return { campus, towerBounds: new T.Box3().setFromObject(tower) }
}
