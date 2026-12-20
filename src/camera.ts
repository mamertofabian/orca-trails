export type Camera = { x: number; y: number; k: number }
export function zoomAt(cam: Camera, factor: number, x: number, y: number): Camera {
  const k = Math.min(3, Math.max(0.005, cam.k * factor))
  return { x: x - ((x - cam.x) * k) / cam.k, y: y - ((y - cam.y) * k) / cam.k, k }
}
export function fit(w: number, h: number, width: number, height: number): Camera {
  const k = Math.max(0.005, Math.min(1.2, w / Math.max(1, width), h / Math.max(1, height)))
  return { x: (w - width * k) / 2, y: (h - height * k) / 2, k }
}
