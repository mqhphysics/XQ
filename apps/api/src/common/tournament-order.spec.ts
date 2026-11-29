import assert from 'node:assert/strict'
import test from 'node:test'
import { newestTournaments } from './tournament-order'

test('cup pickers order by first fixture, then use season or creation dates for an unscheduled cup', () => {
  const cup = (id: string, first?: string, season?: string) => ({
    id,
    name: id,
    createdAt: new Date('2025-01-01'),
    season: { startsOn: season ? new Date(season) : null },
    first: first ? new Date(first) : null,
  })
  const cups = [
    cup('a', '2026-10-01'),
    cup('b'),
    cup('c', '2026-11-23'),
    cup('d', undefined, '2027-01-01'),
  ]
  assert.deepEqual(
    newestTournaments(cups, (c) => c.first).map((c) => c.id),
    ['d', 'c', 'a', 'b'],
  )
  assert.equal(cups[0]!.id, 'a')
})
