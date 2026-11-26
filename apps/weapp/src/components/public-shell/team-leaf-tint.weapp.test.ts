import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { tintLeafGif } from './team-leaf-tint.weapp.ts'

test('team recoloring preserves GIF timing, transparency and compressed pixels', () => {
  const gif = Uint8Array.from(
    Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
  )
  const tinted = tintLeafGif(gif, '#036972')
  assert.deepEqual([...tinted.slice(13, 19)], [3, 105, 114, 3, 105, 114])
  assert.deepEqual(tinted.slice(0, 13), gif.slice(0, 13))
  assert.deepEqual(tinted.slice(19), gif.slice(19))
  assert.notDeepEqual(gif, tinted)
})
test('every generated animation and still frame can take the real team palette', () => {
  for (const name of ['team-leaf-anim-v1.gif', 'team-leaf-still-v1.gif']) {
    const gif = Uint8Array.from(readFileSync(new URL(`../../../../api/default-media/${name}`, import.meta.url)))
    const tinted = tintLeafGif(gif, '#e53233')
    assert.equal(tinted.length, gif.length)
    assert.equal(tinted[tinted.length - 1], 59)
  }
})
test('the slightly faster ornament changes timing while keeping frame pixels intact', () => {
  const gif = Uint8Array.from(
    Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
  )
  gif[23] = 10
  const normal = tintLeafGif(gif, '#036972'),
    faster = tintLeafGif(gif, '#036972', 1.25)
  assert.equal(faster[23], 8)
  assert.deepEqual(faster.slice(25), normal.slice(25))
})
