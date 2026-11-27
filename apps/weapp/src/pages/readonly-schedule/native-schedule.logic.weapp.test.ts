import assert from 'node:assert/strict'
import test from 'node:test'
import {
  emptyScheduleFilter,
  filterNativeSchedule,
  nativeInitialScheduleDay,
  nativeScheduleDayGroups,
} from './native-schedule.logic.weapp.ts'
import type { MatchSummary } from '../../features/product/product.types.ts'

function match(id: string, changes: Partial<MatchSummary> = {}): MatchSummary {
  return {
    id,
    tournamentId: 't-1',
    tournamentName: '计科杯·2026',
    cupName: '计科杯',
    matchCode: id,
    title: id,
    status: 'SCHEDULED',
    scheduledStartAt: null,
    homeTeam: null,
    awayTeam: null,
    homeScore: null,
    awayScore: null,
    homePenaltyScore: null,
    awayPenaltyScore: null,
    statusReason: null,
    venue: null,
    ...changes,
  }
}

test('filterNativeSchedule sorts undated TBD matches by ascending knockout stage order', () => {
  const final = match('m-final', { roundName: '决赛', matchCode: 'JK-F' })
  const semi = match('m-semi', { roundName: '半决赛', matchCode: 'JK-SF' })
  const third = match('m-third', { roundName: '三四名赛', matchCode: 'JK-3RD' })
  const qf = match('m-qf', { roundName: '八强赛', matchCode: 'JK-QF' })

  const sorted = filterNativeSchedule([third, final, semi, qf], emptyScheduleFilter)
  assert.deepEqual(
    sorted.map((item) => item.roundName),
    ['八强赛', '半决赛', '三四名赛', '决赛'],
  )
})

test('nativeInitialScheduleDay picks live day, today, or nearest upcoming matchday', () => {
  const past = match('m-past', { status: 'FINISHED', scheduledStartAt: '2026-11-24T04:20:00Z' })
  const todayMatch = match('m-today', { status: 'SCHEDULED', scheduledStartAt: '2026-11-27T04:20:00Z' })
  const futureMatch = match('m-future', { status: 'SCHEDULED', scheduledStartAt: '2026-11-29T04:20:00Z' })

  const groupsWithToday = nativeScheduleDayGroups([past, todayMatch, futureMatch], emptyScheduleFilter, '2026-11-27')
  assert.equal(nativeInitialScheduleDay(groupsWithToday, '2026-11-27'), '2026-11-27')

  const groupsUpcoming = nativeScheduleDayGroups([past, futureMatch], emptyScheduleFilter, '2026-11-27')
  assert.equal(nativeInitialScheduleDay(groupsUpcoming, '2026-11-27'), '2026-11-29')
})
