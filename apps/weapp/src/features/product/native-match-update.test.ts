import assert from 'node:assert/strict'
import test from 'node:test'
import { createGetCache } from './get-cache.ts'
import { updateCachedSchedule } from './native-match-update.ts'
import type { PublicScheduleResponse } from './product.types.ts'
import type { MatchClockDto } from '../../../../../packages/api-client/src/generated'

test('confirmed clock changes reach mounted schedule lists, without touching other accounts or making the list fresh', () => {
  const cache = createGetCache()
  const path = 'native:org:user:session /public/schedule'
  const scoped = path + '?tournamentId=cup'
  const other = 'native:org:other:session /public/schedule'
  const rows = {
    schedule: [
      { id: 'match', status: 'SCHEDULED', homeScore: null, awayScore: null },
      { id: 'other', status: 'SCHEDULED' },
    ],
  }
  for (const key of [path, scoped, other]) cache.put(key, rows, '"previous"', 20)
  const updates: string[] = []
  cache.subscribe((key) => updates.push(key))
  updateCachedSchedule(cache, path, 'match', {
    phase: 'FIRST_HALF',
    livePhase: 'FIRST_HALF',
  } as MatchClockDto)
  const current = (key: string) => cache.read<PublicScheduleResponse>(key)!
  assert.deepEqual(updates, [path, scoped])
  assert.equal(current(path).data.schedule[0]?.status, 'LIVE')
  assert.equal(current(path).dirty, true)
  assert.equal(current(path).etag, undefined)
  assert.equal(current(path).data.schedule[1]?.status, 'SCHEDULED')
  updateCachedSchedule(cache, path, 'match', { phase: 'PENDING' } as MatchClockDto)
  assert.equal(current(scoped).data.schedule[0]?.status, 'SCHEDULED')
  assert.equal(current(scoped).data.schedule[0]?.livePhase, null)
  assert.equal(current(other).etag, '"previous"')
})
