export interface CropSource {
  width: number
  height: number
}
export interface CropPosition {
  zoom: number
  x: number
  y: number
}
export interface CropViewportMetrics {
  frameWidth: number
  frameHeight: number
  displayWidth: number
  displayHeight: number
  imageWidth: number
  imageHeight: number
  halfSpanX: number
  halfSpanY: number
  minX: number
  minY: number
  availU: number
  availV: number
  cos: number
  sin: number
}

export interface CropDrawTransform {
  outputWidth: number
  outputHeight: number
  panX: number
  panY: number
  imageWidth: number
  imageHeight: number
  rotation: number
  flipX: boolean
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function imageCrop(source: CropSource, ratio: number, position: CropPosition) {
  const width = Math.min(source.width, source.height * ratio) / Math.max(1, position.zoom)
  const height = Math.min(source.height, width / ratio)
  return {
    width,
    height,
    x: Math.max(0, source.width - width) * clamp(position.x, 0, 1),
    y: Math.max(0, source.height - height) * clamp(position.y, 0, 1),
  }
}

export function cropViewportMetrics(
  source: CropSource,
  frameWidth: number,
  ratio: number,
  zoom: number,
  rotation = 0,
): CropViewportMetrics {
  const safeFrameWidth = Math.max(1, frameWidth)
  const safeRatio = Math.max(0.1, ratio)
  const frameHeight = Math.max(1, Math.round(safeFrameWidth / safeRatio))
  const safeZoom = Math.max(1, zoom)
  const rad = (rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const absCos = Math.abs(cos)
  const absSin = Math.abs(sin)
  const reqW = safeFrameWidth * absCos + frameHeight * absSin
  const reqH = safeFrameWidth * absSin + frameHeight * absCos
  const baseScale = Math.max(reqW / Math.max(1, source.width), reqH / Math.max(1, source.height))
  const scale = baseScale * safeZoom
  const imageWidth = Math.max(reqW, Math.round(source.width * scale * 100) / 100)
  const imageHeight = Math.max(reqH, Math.round(source.height * scale * 100) / 100)

  const availU = Math.max(0, Math.round(((imageWidth - reqW) / 2) * 100) / 100)
  const availV = Math.max(0, Math.round(((imageHeight - reqH) / 2) * 100) / 100)
  let halfSpanX = availU * absCos + availV * absSin
  let halfSpanY = availU * absSin + availV * absCos
  const uNeed = absCos * halfSpanX + absSin * halfSpanY
  const vNeed = absSin * halfSpanX + absCos * halfSpanY
  const shrinkU = uNeed > availU && uNeed > 1e-6 ? availU / uNeed : 1
  const shrinkV = vNeed > availV && vNeed > 1e-6 ? availV / vNeed : 1
  const shrink = Math.min(shrinkU, shrinkV)
  halfSpanX = Math.round(halfSpanX * shrink * 100) / 100
  halfSpanY = Math.round(halfSpanY * shrink * 100) / 100

  const displayWidth = Math.max(
    safeFrameWidth,
    Math.round((safeFrameWidth + 2 * halfSpanX) * 100) / 100,
  )
  const displayHeight = Math.max(
    frameHeight,
    Math.round((frameHeight + 2 * halfSpanY) * 100) / 100,
  )
  return {
    frameWidth: safeFrameWidth,
    frameHeight,
    displayWidth,
    displayHeight,
    imageWidth,
    imageHeight,
    halfSpanX,
    halfSpanY,
    minX: Math.min(0, Math.round((safeFrameWidth - displayWidth) * 100) / 100),
    minY: Math.min(0, Math.round((frameHeight - displayHeight) * 100) / 100),
    availU,
    availV,
    cos,
    sin,
  }
}

/** Clamps screen-space pan (panX, panY) inside the rotated image rectangle (u, v). */
export function clampCropPan(
  panX: number,
  panY: number,
  metrics: CropViewportMetrics,
): { x: number; y: number } {
  const u = clamp(panX * metrics.cos + panY * metrics.sin, -metrics.availU, metrics.availU)
  const v = clamp(-panX * metrics.sin + panY * metrics.cos, -metrics.availV, metrics.availV)
  return {
    x: Math.round((u * metrics.cos - v * metrics.sin) * 100) / 100 || 0,
    y: Math.round((u * metrics.sin + v * metrics.cos) * 100) / 100 || 0,
  }
}

export function snapRotationDeg(raw: number, threshold = 4): number {
  const clamped = clamp(raw, -180, 180)
  if (Math.abs(clamped) <= threshold) return 0
  return Math.round(clamped * 10) / 10
}

export function parseRotationInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/°$/, '').trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) return null
  const num = Number(cleaned)
  if (!Number.isFinite(num)) return null
  const rounded = Math.round(clamp(num, -180, 180) * 10) / 10
  return Object.is(rounded, -0) ? 0 : rounded
}

export function formatRotationDeg(deg: number): string {
  const normalized = Math.round(clamp(deg, -180, 180) * 10) / 10
  if (normalized === 0) return '0'
  return Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1)
}

export function cropDrawTransform(
  metrics: CropViewportMetrics,
  pan: { x: number; y: number },
  output: { width: number; height: number },
  rotation = 0,
  flipX = false,
): CropDrawTransform {
  const clamped = clampCropPan(pan.x, pan.y, metrics)
  const scaleX = output.width / metrics.frameWidth
  const scaleY = output.height / metrics.frameHeight
  return {
    outputWidth: output.width,
    outputHeight: output.height,
    panX: clamped.x * scaleX,
    panY: clamped.y * scaleY,
    imageWidth: metrics.imageWidth * scaleX,
    imageHeight: metrics.imageHeight * scaleY,
    rotation,
    flipX,
  }
}

export function positionFromOffset(
  offset: { x: number; y: number },
  metrics: CropViewportMetrics,
): { x: number; y: number } {
  const xSpan = -metrics.minX
  const ySpan = -metrics.minY
  return {
    x: xSpan > 0.0001 ? clamp(-offset.x / xSpan, 0, 1) : 0.5,
    y: ySpan > 0.0001 ? clamp(-offset.y / ySpan, 0, 1) : 0.5,
  }
}

export function offsetFromPosition(
  position: { x: number; y: number },
  metrics: CropViewportMetrics,
): { x: number; y: number } {
  return {
    x: clamp(clamp(position.x, 0, 1) * metrics.minX, metrics.minX, 0),
    y: clamp(clamp(position.y, 0, 1) * metrics.minY, metrics.minY, 0),
  }
}

export function cropRectFromOffset(
  source: CropSource,
  ratio: number,
  zoom: number,
  offset: { x: number; y: number },
  metrics: CropViewportMetrics,
) {
  const pos = positionFromOffset(offset, metrics)
  return imageCrop(source, ratio, { zoom, x: pos.x, y: pos.y })
}
