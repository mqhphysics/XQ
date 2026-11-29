import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GUIDE_MATCH_ID,
  GUIDE_STEPS,
  GUIDE_STREAM_URL,
  createGuideMatchExperience,
  createGuideReportWorkspace,
  createGuideTechnicalWorkspace,
  createInitialGuideMatch,
  reduceGuideMatch,
} from './guide.logic.ts'

test('reporter guide uses real match entities without simulated wording and advances all steps', () => {
  const serialized = JSON.stringify({
    steps: GUIDE_STEPS,
    match: createGuideMatchExperience(createInitialGuideMatch()),
    technical: createGuideTechnicalWorkspace(),
  })
  assert.equal(/模拟|演示|示范/.test(serialized), false)

  let state = createInitialGuideMatch()
  assert.equal(state.step, 0)
  assert.equal(state.startersConfirmed, false)
  assert.equal(GUIDE_STEPS.length, 4)

  state = reduceGuideMatch(state, { type: 'START_MATCH', nowIso: '2026-11-26T04:00:00.000Z' })
  assert.equal(state.status, 'LIVE')
  assert.equal(state.livePhase, 'FIRST_HALF')
  assert.equal(state.step, 1)
  const unrecorded = reduceGuideMatch(state, { type: 'FINISH' })
  assert.equal(unrecorded.homeScore, null)
  assert.equal(unrecorded.awayScore, null)

  state = reduceGuideMatch(state, { type: 'SET_PHASE', phase: 'HALF_TIME' })
  assert.equal(state.livePhase, 'HALF_TIME')
  assert.equal(state.phaseChanged, true)

  state = reduceGuideMatch(state, { type: 'ADVANCE_FROM_CLOCK' })
  assert.equal(state.step, 2)

  state = reduceGuideMatch(state, { type: 'SET_STREAM', url: GUIDE_STREAM_URL })
  assert.equal(state.liveStreamUrl, GUIDE_STREAM_URL)
  assert.equal(state.step, 2)

  state = reduceGuideMatch(state, { type: 'OPEN_TECH' })
  assert.equal(state.completed, false)
  state = reduceGuideMatch(state, {
    type: 'SET_PHASE',
    phase: 'SECOND_HALF',
    nowIso: '2026-11-26T04:45:00Z',
  })
  const goals = [
    { id: 'g1', side: 'HOME' as const, playerId: 'gh-7', occurredAt: '2026-11-26T04:46:00Z' },
  ]
  state = reduceGuideMatch(state, { type: 'TECH_GOALS', goals })
  assert.equal(state.homeScore, 1)
  assert.equal(state.events[0]?.minute, 31)
  state = reduceGuideMatch(state, { type: 'TECH_GOALS', goals: [] })
  assert.equal(state.homeScore, 0)
  assert.equal(state.events.length, 0)
  state = reduceGuideMatch(state, { type: 'TECH_GOALS', goals })
  state = reduceGuideMatch(state, { type: 'FINISH' })
  assert.equal(state.status, 'FINISHED')
  assert.equal(state.completed, false)
  assert.equal(createGuideReportWorkspace(state).latest?.fields.events[0]?.playerId, 'gh-7')
  assert.equal(createGuideReportWorkspace(state).confirmedReportVersion, null)

  state = reduceGuideMatch(state, {
    type: 'APPLY_REPORT',
    action: 'CONFIRM_SCORE',
    fields: {
      homeScore: '1',
      awayScore: '1',
      homePenaltyScore: '5',
      awayPenaltyScore: '4',
      outcome: 'FINISHED',
      notes: '',
      penaltyRounds: 5,
      penaltyKicks: [{ round: 1, side: 'HOME', outcome: 'SCORED', playerId: 'gh-6' }],
      events: [
        {
          clientEventId: 'e1',
          kind: 'GOAL',
          side: 'HOME',
          minute: '18',
          addedMinute: '',
          playerId: 'gh-7',
          relatedPlayerId: 'gh-6',
        },
      ],
    },
    starters: { HOME: ['gh-1', 'gh-2'], AWAY: ['ga-1', 'ga-2'] },
  })
  assert.equal(state.status, 'FINISHED')
  assert.equal(state.startersConfirmed, true)
  assert.equal(state.homeScore, 1)
  assert.equal(state.awayPenaltyScore, 4)
  assert.equal(state.step, 3)

  state = reduceGuideMatch(state, {
    type: 'SET_REVIEWS',
    reviews: {
      averageRating: 5,
      ratingCount: 1,
      ratingDistribution: [{ rating: 5, count: 1 }],
      viewerReview: { rating: 5, body: null },
      comments: [],
    },
  })

  const matchExp = createGuideMatchExperience(state)
  assert.equal(matchExp.events.length, 1)
  assert.equal(matchExp.penaltyShootout?.kicks.length, 1)
  assert.equal(matchExp.lineups[0]?.lineupSource, 'CONFIRMED_MATCH_LINEUP')
  assert.equal(matchExp.reviews.ratingCount, 1)
  assert.equal(createGuideReportWorkspace(state).officialResult.status, 'FINISHED')

  const technical = createGuideTechnicalWorkspace()
  assert.equal(technical.matchId, GUIDE_MATCH_ID)
  assert.equal(technical.canRecord, true)
  assert.equal(technical.teams.length, 2)

  assert.equal(state.completed, true)
})
