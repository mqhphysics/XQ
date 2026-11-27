import assert from 'node:assert/strict'
import test from 'node:test'

import { alternatingColumns, balancedHomeFeedColumns } from './home-feed-layout.ts'

test('columns alternate image and text posts and keep every post once', () => {
  const items = ['i1', 't1', 'i2', 't2', 'i3', 't3', 'i4', 't4', 'i5']
  const columns = alternatingColumns(items, 3, (item) => item.startsWith('i'))
  assert.equal(columns.length, 3)
  assert.equal(columns.flat().length, items.length)
  assert.deepEqual(new Set(columns.flat()), new Set(items))
})

test('balancedHomeFeedColumns levels uneven trailing overhangs at the bottom', () => {
  const heightOf = (item: { img: boolean; h: number }) => item.h
  const mixed = [
    { id: '1', img: false, h: 320 },
    { id: '2', img: true, h: 480 },
    { id: '3', img: true, h: 480 },
    { id: '4', img: true, h: 480 },
    { id: '5', img: false, h: 310 },
  ]
  const mixedCols = balancedHomeFeedColumns(mixed, 2, (i) => i.img, heightOf, true)
  const mh0 = mixedCols[0]!.reduce((s, x) => s + x.h, 0)
  const mh1 = mixedCols[1]!.reduce((s, x) => s + x.h, 0)
  assert.ok(Math.abs(mh0 - mh1) <= 180)

  const overhanging = [
    { id: '1', img: true, h: 480 },
    { id: '2', img: true, h: 480 },
    { id: '3', img: true, h: 480 },
    { id: '4', img: true, h: 480 },
    { id: '5', img: false, h: 310 },
  ]
  const trimmedCols = balancedHomeFeedColumns(overhanging, 2, (i) => i.img, heightOf, true)
  const th0 = trimmedCols[0]!.reduce((s, x) => s + x.h, 0)
  const th1 = trimmedCols[1]!.reduce((s, x) => s + x.h, 0)
  assert.equal(th0, th1)
  assert.equal(trimmedCols[0]!.length, trimmedCols[1]!.length)

  const interleaved = [
    { id: '1', img: true, h: 600 },
    { id: '2', img: false, h: 320 },
    { id: '3', img: true, h: 600 },
    { id: '4', img: true, h: 600 },
    { id: '5', img: true, h: 600 },
    { id: '6', img: false, h: 320 },
    { id: '7', img: true, h: 600 },
    { id: '8', img: false, h: 320 },
    { id: '9', img: true, h: 600 },
    { id: '10', img: false, h: 320 },
    { id: '11', img: false, h: 320 },
  ]
  const leveled = balancedHomeFeedColumns(interleaved, 2, (i) => i.img, heightOf, true)
  const lh0 = leveled[0]!.reduce((s, x) => s + x.h, 0)
  const lh1 = leveled[1]!.reduce((s, x) => s + x.h, 0)
  assert.ok(Math.abs(lh0 - lh1) <= 160)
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
