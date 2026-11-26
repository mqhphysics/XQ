import assert from 'node:assert/strict'
import test from 'node:test'

import { alternatingColumns } from './home-feed-layout.ts'

test('columns alternate image and text posts and keep every post once', () => {
  const items = ['i1', 't1', 'i2', 't2', 'i3', 't3', 'i4', 't4', 'i5']
  const columns = alternatingColumns(items, 3, (item) => item.startsWith('i'))
  assert.equal(columns.length, 3)
  assert.equal(columns.flat().length, items.length)
  assert.deepEqual(new Set(columns.flat()), new Set(items))
})

test('places trailing item into the shorter column instead of stacking onto the longer column', () => {
  const items = [
    { id: 'left-tall-1', img: true, h: 400 },
    { id: 'right-short-1', img: false, h: 160 },
    { id: 'left-tall-2', img: true, h: 360 },
    { id: 'right-short-2', img: false, h: 170 },
    { id: 'trailing-notice', img: true, h: 320 },
  ]
  const columns = alternatingColumns(
    items,
    2,
    (item) => item.img,
    (item) => item.h,
  )
  // Both short items go to right (330 vs 760), so trailing-notice MUST go to right column (col 1)
  assert.equal(columns[1]!.at(-1)?.id, 'trailing-notice')
})

test('falls back to the other kind when one runs out', () => {
  const columns = alternatingColumns(['t1', 't2', 't3'], 2, () => false)
  assert.deepEqual(columns, [['t1', 't3'], ['t2']])
})
