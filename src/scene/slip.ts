// Local to one approach. Cars enter along +X and leave along +Z.
// The road markings and vehicles share this straight–arc–straight centreline.
// Corner geometry is local to the two outer lane lines. Each approach
// translates it as a unit so the islands remain tangent when roads widen.
export const bend = 37
export const radius = bend - 12
export const slipWidth = 4.2
export const cornerEdge = bend - radius - slipWidth / 2
export const arcLength = (radius * Math.PI) / 2
export const slipCrossing = arcLength / 2
export const giveWay = slipCrossing - 2.9

// Distance from the start of the quarter circle. Negative distances are
// on the incoming tangent and distances beyond the arc are on the exit.
export function slipPose(s: number) {
  if (s <= 0) return { x: -bend + s, z: bend - radius, angle: 0 }
  if (s >= arcLength) return { x: radius - bend, z: bend + s - arcLength, angle: Math.PI / 2 }
  const angle = s / radius
  return { x: -bend + radius * Math.sin(angle), z: bend - radius * Math.cos(angle), angle }
}
