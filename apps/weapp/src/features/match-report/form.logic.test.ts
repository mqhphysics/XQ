import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyAiResultToFields,
  penaltyFieldState,
  resizeGoals,
  setPenaltyKickPlayer,
  togglePenaltyKick,
} from './form.logic.ts'
import type { ReportFields } from './repository.weapp'

test('score edits retain existing goal identities, own goals and unrelated events', () => {
  const fields: ReportFields = {
    homeScore: '2',
    awayScore: '1',
    homePenaltyScore: '',
    awayPenaltyScore: '',
    outcome: 'FINISHED',
    notes: '',
    events: [
      {
        clientEventId: 'home',
        kind: 'GOAL',
        side: 'HOME',
        playerId: 'p1',
        minute: '12',
        addedMinute: '',
        relatedPlayerId: '',
      },
      {
        clientEventId: 'own',
        kind: 'OWN_GOAL',
        side: 'AWAY',
        playerId: 'p2',
        minute: '20',
        addedMinute: '',
        relatedPlayerId: '',
      },
      {
        clientEventId: 'away',
        kind: 'GOAL',
        side: 'AWAY',
        playerId: 'p2',
        minute: '30',
        addedMinute: '',
        relatedPlayerId: '',
      },
      {
        clientEventId: 'card',
        kind: 'YELLOW_CARD',
        side: 'HOME',
        playerId: 'p1',
        minute: '40',
        addedMinute: '',
        relatedPlayerId: '',
      },
    ],
  }
  const enlarged = resizeGoals(fields, 'HOME', '3', () => 'new')
  assert.deepEqual(enlarged.events.slice(0, 4), fields.events)
  assert.equal(enlarged.events[4]?.clientEventId, 'new')
  assert.equal(enlarged.events[4]?.minute, '')
  assert.deepEqual(
    resizeGoals(enlarged, 'HOME', '1', () => '').events.map((e) => e.clientEventId),
    ['home', 'away', 'card'],
  )
  assert.deepEqual(
    resizeGoals(fields, 'AWAY', '0', () => '').events.map((e) => e.clientEventId),
    ['home', 'own', 'card'],
  )
  assert.equal(fields.events.length, 4)
})

test('penaltyFieldState returns neutral, required, tied, and valid states accurately', () => {
  const base = {
    outcome: 'FINISHED' as const,
    homeScore: '1',
    awayScore: '1',
    homePenaltyScore: '',
    awayPenaltyScore: '',
  }
  assert.equal(penaltyFieldState(false, base), 'neutral')
  assert.equal(penaltyFieldState(true, { ...base, homeScore: '2', awayScore: '1' }), 'neutral')
  assert.equal(penaltyFieldState(true, base), 'required')
  assert.equal(penaltyFieldState(true, { ...base, homePenaltyScore: '5' }), 'required')
  assert.equal(
    penaltyFieldState(true, { ...base, homePenaltyScore: '4', awayPenaltyScore: '4' }),
    'tied',
  )
  assert.equal(
    penaltyFieldState(true, { ...base, homePenaltyScore: '5', awayPenaltyScore: '4' }),
    'valid',
  )
})

test('togglePenaltyKick cycles round state and syncs penalty score totals cleanly', () => {
  const base: ReportFields = {
    homeScore: '1',
    awayScore: '1',
    homePenaltyScore: '',
    awayPenaltyScore: '',
    outcome: 'FINISHED',
    notes: '',
    events: [],
  }
  let next = togglePenaltyKick(base, 1, 'HOME')
  assert.equal(next.homePenaltyScore, '1')
  assert.equal(next.awayPenaltyScore, '0')
  assert.equal(next.penaltyKicks?.[0]?.outcome, 'SCORED')

  next = setPenaltyKickPlayer(next, 1, 'HOME', 'p1')
  assert.equal(next.penaltyKicks?.[0]?.playerId, 'p1')

  next = togglePenaltyKick(next, 1, 'HOME')
  assert.equal(next.homePenaltyScore, '0')
  assert.equal(next.penaltyKicks?.[0]?.outcome, 'MISSED')

  next = togglePenaltyKick(next, 1, 'HOME')
  assert.equal(next.homePenaltyScore, '')
  assert.equal(next.penaltyKicks?.length, 0)

  let n = 0
  const merged = applyAiResultToFields(
    base,
    {
      homeScore: 2,
      awayScore: 2,
      homePenaltyScore: 4,
      awayPenaltyScore: 3,
      outcome: 'FINISHED',
      homeStarters: ['h1'],
      awayStarters: ['a1'],
      events: [{ kind: 'GOAL', side: 'HOME', minute: '12', addedMinute: '', playerId: 'h1', relatedPlayerId: '' }],
      penaltyRounds: 6,
      penaltyKicks: [{ round: 1, side: 'HOME', outcome: 'SCORED', playerId: 'h1' }],
      notes: 'AI识别成功',
    },
    () => `ai-${++n}`,
  )
  assert.equal(merged.homeScore, '2')
  assert.equal(merged.homePenaltyScore, '4')
  assert.equal(merged.events[0]?.clientEventId, 'ai-1')
  assert.equal(merged.penaltyRounds, 6)
})
