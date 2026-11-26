import assert from 'node:assert/strict'
import test from 'node:test'
import { matchClockView, type ClockMatch } from './match-clock.logic'

const start = new Date('2026-11-07T04:20:00Z')
const match: ClockMatch = {
  id: 'match',
  organizationId: 'org',
  tournamentId: 'cup',
  status: 'SCHEDULED',
  scheduledStartAt: start,
  actualStartedAt: null,
  actualEndedAt: null,
}
const rules = { match: { periods: 2, periodMinutes: 30, intervalMinutes: 10 } }
test('automatic clock waits ten minutes then uses a kickoff five minutes after the schedule', () => {
  const pending = matchClockView(match, rules, start.getTime() + 10 * 60000 - 1, true)
  assert.equal(pending.phase, 'PENDING')
  assert.equal(pending.canStart, true)
  const automatic = matchClockView(match, rules, start.getTime() + 10 * 60000, true)
  assert.equal(automatic.phase, 'FIRST_HALF')
  assert.equal(automatic.elapsedSeconds, 300)
  assert.equal(automatic.startedAt, new Date(start.getTime() + 5 * 60000).toISOString())
  assert.equal(automatic.startSource, 'AUTO')
  assert.equal(automatic.canStart, false)
})
test('manual kickoff sets the server clock basis and the configured half-time pauses playing time', () => {
  const actual = new Date(start.getTime() + 5 * 60000),
    manual = { ...match, actualStartedAt: actual, status: 'LIVE' }
  const half = matchClockView(manual, rules, actual.getTime() + 35 * 60000)
  assert.equal(half.startSource, 'MANUAL')
  assert.equal(half.phase, 'HALF_TIME')
  assert.equal(half.elapsedSeconds, 30 * 60)
  assert.equal(half.phaseElapsedSeconds, 5 * 60)
  const second = matchClockView(manual, rules, actual.getTime() + 45 * 60000)
  assert.equal(second.phase, 'SECOND_HALF')
  assert.equal(second.elapsedSeconds, 35 * 60)
  const finished = matchClockView(manual, rules, actual.getTime() + 70 * 60000)
  assert.equal(finished.phase, 'FINISHED')
  assert.equal(finished.elapsedSeconds, 60 * 60)
  assert.equal(finished.endedAt, new Date(actual.getTime() + 70 * 60000).toISOString())
})
test('cancelled and postponed matches never expose a start action', () => {
  for (const status of ['DRAFT', 'CANCELLED', 'POSTPONED']) {
    const result = matchClockView({ ...match, status }, rules, start.getTime(), true)
    assert.equal(result.phase, 'UNAVAILABLE')
    assert.equal(result.canStart, false)
    assert.equal(result.canManageLive, false)
    assert.equal(result.liveStreamUrl, null)
  }
})
test('manual live phases (half-time, second half, penalty shootout) and stream URL override automatic clock boundaries', () => {
  const startedAt = new Date(start.getTime())
  const penalty = matchClockView(
    {
      ...match,
      status: 'LIVE',
      actualStartedAt: startedAt,
      livePhase: 'PENALTY_SHOOTOUT',
      livePhaseChangedAt: new Date(startedAt.getTime() + 75 * 60000),
      liveStreamUrl: 'https://live.example.edu/match/1',
    },
    rules,
    startedAt.getTime() + 80 * 60000,
    true,
  )
  assert.equal(penalty.phase, 'PENALTY_SHOOTOUT')
  assert.equal(penalty.livePhase, 'PENALTY_SHOOTOUT')
  assert.equal(penalty.elapsedSeconds, 60 * 60)
  assert.equal(penalty.phaseElapsedSeconds, 5 * 60)
  assert.equal(penalty.liveStreamUrl, 'https://live.example.edu/match/1')
  assert.equal(penalty.canManageLive, true)
  const finished = matchClockView(
    {
      ...match,
      status: 'FINISHED',
      actualStartedAt: startedAt,
      actualEndedAt: new Date(startedAt.getTime() + 85 * 60000),
      livePhase: 'PENALTY_SHOOTOUT',
      liveStreamUrl: 'https://live.example.edu/match/1',
    },
    rules,
    startedAt.getTime() + 90 * 60000,
    true,
  )
  assert.equal(finished.phase, 'FINISHED')
  assert.equal(finished.livePhase, null)
  assert.equal(finished.liveStreamUrl, null)
  assert.equal(finished.canManageLive, false)

  // Resetting accidental early kickoff before auto-start window restores PENDING view
  const futureMatch = {
    ...match,
    scheduledStartAt: new Date(startedAt.getTime() + 2 * 24 * 3600 * 1000),
  }
  const resetView = matchClockView(futureMatch, rules, startedAt.getTime(), true)
  assert.equal(resetView.phase, 'PENDING')
  assert.equal(resetView.startedAt, null)
  assert.equal(resetView.canStart, true)
})
