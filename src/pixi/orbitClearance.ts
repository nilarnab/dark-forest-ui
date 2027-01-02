import type { UniverseObject } from '../types/universe'

export function blockedOrbitRadii(objects: Record<string, UniverseObject>, sourceId: string | null, targetId: string, time: number): [number, number][] {
  const source = sourceId ? objects[sourceId] : undefined
  const position = (object?: UniverseObject) => {
    const x = object?.location?.x ?? object?.x ?? object?.position?.x
    const y = object?.location?.y ?? object?.y ?? object?.position?.y
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : null
  }
  const target = position(objects[targetId])
  if (!source || !target) return []
  const blocked: [number, number][] = []
  for (const [id, object] of Object.entries(objects)) {
    if (id === sourceId || (object.life ?? 1) <= 0) continue
    const clearance = Math.max(2, source.border_radius ?? 0, source.hit_radius ?? 0, object.border_radius ?? 0, object.hit_radius ?? 0)
    if (object.type === 'NATURAL') {
      const p = position(object)
      if (p) { const d = Math.hypot(p.x - target.x, p.y - target.y); blocked.push([Math.max(0, d - clearance), d + clearance]) }
    }
    if (object.type !== 'ARTIFICIAL' || object.sub_type === 'PROJECTILE') continue
    for (const curve of Object.values(object.curves ?? {})) {
      if (!curve || curve.motion_type !== 'ORBIT' || Math.abs(curve.eccentricity ?? 0) > 1e-7 || !curve.focus1 || !(curve.major_axis > 0)) continue
      if (curve.valid_till !== undefined && curve.valid_till !== -1 && curve.valid_till <= time) continue
      if (curve.active === false && curve.valid_from === undefined) continue
      const focus = position(objects[curve.focus1])
      if (!focus) continue
      const d = Math.hypot(focus.x - target.x, focus.y - target.y)
      blocked.push([Math.max(0, Math.abs(d - curve.major_axis) - clearance), d + curve.major_axis + clearance])
    }
  }
  return blocked
}

export function orbitRadiusBlocked(radius: number, intervals: [number, number][]) {
  return intervals.some(([low, high]) => radius >= low && radius <= high)
}
