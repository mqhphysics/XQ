import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampCropPan,
  cropDrawTransform,
  cropRectFromOffset,
  cropViewportMetrics,
  formatRotationDeg,
  imageCrop,
  offsetFromPosition,
  parseRotationInput,
  positionFromOffset,
  snapRotationDeg,
} from './crop.logic.ts'

test('portrait and landscape selections stay within the source and retain the avatar or cover ratio', () => {
  for (const source of [
    { width: 1800, height: 3000 },
    { width: 4000, height: 900 },
  ])
    for (const ratio of [1, 2.8])
      for (const zoom of [1, 1.5, 3])
        for (const x of [0, 0.5, 1]) {
          const crop = imageCrop(source, ratio, { zoom, x, y: 1 - x })
          assert.ok(Math.abs(crop.width / crop.height - ratio) < 0.000001)
          assert.ok(crop.x >= 0 && crop.y >= 0)
          assert.ok(crop.x + crop.width <= source.width + 0.000001)
          assert.ok(crop.y + crop.height <= source.height + 0.000001)
        }
})
test('the crop reaches photo edges and invalid pan positions cannot expose empty canvas', () => {
  const source = { width: 1000, height: 2000 }
  assert.deepEqual(imageCrop(source, 1, { zoom: 1, x: -2, y: -1 }), {
    width: 1000,
    height: 1000,
    x: 0,
    y: 0,
  })
  assert.deepEqual(imageCrop(source, 1, { zoom: 1, x: 2, y: 2 }), {
    width: 1000,
    height: 1000,
    x: 0,
    y: 1000,
  })
})
test('movable viewport metrics map offsets round-trip within bounds', () => {
  const source = { width: 1200, height: 2400 }
  const metrics = cropViewportMetrics(source, 200, 1, 1.5)
  assert.ok(metrics.displayWidth >= metrics.frameWidth)
  assert.ok(metrics.displayHeight >= metrics.frameHeight)
  assert.ok(metrics.minX <= 0 && metrics.minY < 0)

  const centered = offsetFromPosition({ x: 0.5, y: 0.25 }, metrics)
  const restored = positionFromOffset(centered, metrics)
  assert.ok(Math.abs(restored.x - 0.5) < 0.001)
  assert.ok(Math.abs(restored.y - 0.25) < 0.001)

  const rect = cropRectFromOffset(source, 1, 1.5, { x: 100, y: -99999 }, metrics)
  assert.ok(rect.x >= 0 && rect.y >= 0)
  assert.ok(rect.x + rect.width <= source.width + 0.0001)
  assert.ok(rect.y + rect.height <= source.height + 0.0001)
})

test('rotated and mirrored viewport allows full pan at any zoom and angle without edge gaps', () => {
  const source = { width: 1600, height: 900 }
  const rot15 = cropViewportMetrics(source, 200, 1, 1, 15)
  assert.ok(rot15.availU > 50, 'wide photo rotated at zoom=1 should still pan along long axis')
  const panned = clampCropPan(40, 20, rot15)
  assert.ok(Math.abs(panned.x) > 10 || Math.abs(panned.y) > 10)

  const rot45Zoom = cropViewportMetrics(source, 200, 1, 1.5, 45)
  assert.ok(rot45Zoom.imageWidth >= 200 * Math.SQRT2 * 1.45)
  assert.ok(rot45Zoom.availU > 10 && rot45Zoom.availV > 10)

  const tx = cropDrawTransform(rot45Zoom, { x: 25, y: -15 }, { width: 512, height: 512 }, 45, true)
  assert.ok(Math.abs(tx.panX) > 0 && Math.abs(tx.panY) > 0)
  assert.equal(tx.rotation, 45)
  assert.equal(tx.flipX, true)
})

test('rotation snap and manual decimal degree parsing behave as expected', () => {
  assert.equal(snapRotationDeg(3), 0)
  assert.equal(snapRotationDeg(-4), 0)
  assert.equal(snapRotationDeg(4.5), 4.5)
  assert.equal(snapRotationDeg(-200), -180)
  assert.equal(parseRotationInput('1'), 1)
  assert.equal(parseRotationInput('-1.5°'), -1.5)
  assert.equal(parseRotationInput('+2.36'), 2.4)
  assert.equal(parseRotationInput('360'), 180)
  assert.equal(parseRotationInput('-0'), 0)
  assert.equal(parseRotationInput('abc'), null)
  assert.equal(parseRotationInput('-'), null)
  assert.equal(formatRotationDeg(-0), '0')
  assert.equal(formatRotationDeg(-1.5), '-1.5')
  assert.equal(formatRotationDeg(12), '12')
})
