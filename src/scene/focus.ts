import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { approaches, edge, zebraOffset } from './lanes'
import type { Direction } from '../survey/types'

export function createApproachFocus(renderer: T.WebGLRenderer, tilt: number, roads = approaches) {
  // Anchor the lens over the queue, including the stop line in the sharp area.
  const points = new Map<Direction, T.Vector3>()
  roads.forEach((road, i) => {
    const point = new T.Vector3(
      -(edge + road.stop - zebraOffset) / 2,
      1.3,
      (road.inboundStart + road.halfWidth) / 2,
    ).applyAxisAngle(new T.Vector3(0, 1, 0), (-i * Math.PI) / 2)
    points.set(road.direction, point)
  })
  // Compensate for the oblique view and leave room for tall truck roofs.
  const verticalScale = Math.sin(tilt) * 1.12
  const target = new T.WebGLRenderTarget(1, 1, {
    colorSpace: T.SRGBColorSpace,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
    samples: 4,
    resolveDepthBuffer: false,
  })
  const uniforms = {
    frame: { value: target.texture },
    resolution: { value: new T.Vector2() },
    center: { value: new T.Vector2() },
    pixelsPerMeter: { value: new T.Vector2() },
    maxRadius: { value: 0 },
  }
  const material = new T.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: T.NoBlending,
    vertexShader: /* glsl */ `
      void main() {
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D frame;
      uniform vec2 resolution, center, pixelsPerMeter;
      uniform float maxRadius;

      void main() {
        vec2 uv = gl_FragCoord.xy / resolution;
        float distanceToQueue = length((gl_FragCoord.xy - center) / pixelsPerMeter);
        float radius = maxRadius * smoothstep(16.0, 66.0, distanceToQueue);
        // Filter at the local blur scale. Trilinear sampling keeps the transition
        // continuous, without mixing a sharp silhouette over a blurry copy.
        float level = log2(max(1.0, radius * 1.2));
        vec4 color = textureLod(frame, uv, level);
        if (radius > 0.0) {
          vec2 d = 1.1 * radius / resolution;
          vec2 x = vec2(d.x, 0.0), y = vec2(0.0, d.y);
          vec4 axial =
            textureLod(frame, uv + x, level) + textureLod(frame, uv - x, level) +
            textureLod(frame, uv + y, level) + textureLod(frame, uv - y, level);
          vec4 corners =
            textureLod(frame, uv + d, level) + textureLod(frame, uv - d, level) +
            textureLod(frame, uv + x - y, level) + textureLod(frame, uv - x + y, level);
          color = (4.0 * color + 2.0 * axial + corners) / 16.0;
        }
        // The transparent edges of the model need premultiplied output on the canvas.
        gl_FragColor = vec4(color.rgb / max(color.a, 0.0001), color.a);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= color.a;
      }
    `,
  })
  const quad = new FullScreenQuad(material)
  const projected = new T.Vector3()
  let point: T.Vector3 | undefined
  let progress = 0

  function reset() {
    progress = 0
    point = undefined
    // Release the multisample buffers in the overview and on other pages.
    target.setSize(1, 1)
  }

  function render(scene: T.Scene, camera: T.Camera, direction: Direction | null, px: number, dt: number) {
    if (direction) point = points.get(direction)
    if (!point) return renderer.render(scene, camera)
    progress = T.MathUtils.clamp(progress + (direction ? dt / 0.38 : -dt / 0.26), 0, 1)
    if (progress === 0) {
      reset()
      return renderer.render(scene, camera)
    }
    const size = renderer.getDrawingBufferSize(uniforms.resolution.value)
    target.setSize(size.x, size.y)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)

    projected.copy(point).project(camera)
    uniforms.center.value.set(((1 + projected.x) * size.x) / 2, ((1 + projected.y) * size.y) / 2)
    const ratio = renderer.getPixelRatio()
    uniforms.pixelsPerMeter.value.set(px, px * verticalScale).multiplyScalar(ratio)
    uniforms.maxRadius.value = Math.min(6, px * 0.45) * ratio * T.MathUtils.smoothstep(progress, 0, 1)
    quad.render(renderer)
  }

  function dispose() {
    quad.dispose()
    material.dispose()
    target.dispose()
  }
  return { render, reset, dispose }
}
