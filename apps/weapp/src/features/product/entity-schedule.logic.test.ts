import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compactAppearanceTag,
  formatEntityMonthTitle,
  formatEntityRowDateTime,
  formatEntityRowSubMeta,
  groupEntitySchedule,
  resolveEntityScorePill,
} from './entity-schedule.logic.ts'
import type { MatchSummary, TeamSummary } from './product.types.ts'

function makeTeam(id: string, name: string, shortName = name): TeamSummary {
  return {
    id,
    teamCode: id,
    name,
    shortName,
    collegeName: null,
    primaryColor: null,
    secondaryColor: null,
    crestUrl: null,
  }
}

function makeMatch(id: string, changes: Partial<MatchSummary> = {}): MatchSummary {
  return {
    id,
    tournamentId: 't-1',
    tournamentName: '计科杯（男足）·2026',
    cupName: '计科杯',
    matchCode: id,
    title: id,
    status: 'SCHEDULED',
    scheduledStartAt: '2026-11-23T04:20:00Z',
    homeTeam: makeTeam('home', '历史学院', '历院'),
    awayTeam: makeTeam('away', '化学学院', '化院'),
    homeScore: null,
    awayScore: null,
    homePenaltyScore: null,
    awayPenaltyScore: null,
    statusReason: null,
    venue: { id: 'v1', name: '佑铭1' },
    ...changes,
  }
}

test('entity schedule formats month headers, datetimes, sub-meta, and compact appearance tags cleanly', () => {
  assert.equal(formatEntityMonthTitle('2026-09'), '2026年09月')
  assert.equal(formatEntityMonthTitle('TBD'), '日期待定')
  assert.equal(formatEntityRowDateTime('2026-10-25T04:20:00Z'), '10-25 12:20')
  assert.equal(formatEntityRowDateTime(null), '时间待定')
  assert.equal(
    formatEntityRowSubMeta(
      makeMatch('m1', { scheduledStartAt: '2026-10-25T04:20:00Z', groupName: 'B组' }),
    ),
    '周日 计科杯 B组',
  )
  assert.equal(
    formatEntityRowSubMeta(
      makeMatch('m2', {
        scheduledStartAt: '2026-11-26T04:30:00Z',
        tournamentName: '新生杯（女足）·2026',
        cupName: '',
        roundName: '决赛',
        stageType: 'KNOCKOUT',
      }),
    ),
    '周四 新生杯 决赛',
  )
  assert.equal(compactAppearanceTag("首发 · 60'"), "首发60'")
  assert.equal(compactAppearanceTag('已出场'), '已出场')
})

test('entity schedule orders ascending by month (TBD last), deduplicates, and focuses the active calendar month', () => {
  const pastSep = makeMatch('sep', {
    status: 'FINISHED',
    homeScore: 1,
    awayScore: 0,
    scheduledStartAt: '2026-09-20T06:00:00Z',
  })
  const pastOct = makeMatch('oct', {
    status: 'FINISHED',
    homeScore: 2,
    awayScore: 2,
    scheduledStartAt: '2026-10-25T06:00:00Z',
  })
  const nextUp = makeMatch('next', {
    status: 'SCHEDULED',
    scheduledStartAt: '2026-11-23T04:20:00Z',
  })
  const futureLater = makeMatch('future', {
    status: 'SCHEDULED',
    scheduledStartAt: '2026-11-28T06:00:00Z',
  })
  const tbd = makeMatch('tbd', {
    status: 'SCHEDULED',
    scheduledStartAt: null,
  })

  const grouped = groupEntitySchedule(
    [futureLater, pastSep, nextUp, tbd, pastOct, { ...nextUp, resultStatus: 'UNCONFIRMED' }],
    '2026-11-21',
  )

  assert.deepEqual(
    grouped.groups.map((g) => g.month),
    ['2026-09', '2026-10', '2026-11', 'TBD'],
  )
  assert.equal(grouped.initialFocusMonth, '2026-11')
  assert.equal(grouped.initialFocusMatchId, 'next')
  assert.equal(grouped.focusMonthIndex, 2)
  assert.equal(grouped.focusMatchIndexInMonth, 0)
  assert.equal(grouped.hasUnstarted, true)
  assert.equal(grouped.groups[2]?.matches[0]?.resultStatus, 'UNCONFIRMED')
})

test('live matches within the target month are preferred and older schedules use the latest dated month', () => {
  const past = makeMatch('p1', {
    status: 'FINISHED',
    scheduledStartAt: '2026-10-15T04:00:00Z',
  })
  const live = makeMatch('l1', {
    status: 'LIVE',
    scheduledStartAt: '2026-11-21T04:00:00Z',
  })
  const upcoming = makeMatch('u1', {
    status: 'SCHEDULED',
    scheduledStartAt: '2026-11-25T04:00:00Z',
  })

  const withLive = groupEntitySchedule([upcoming, live, past], '2026-11-21')
  assert.equal(withLive.initialFocusMonth, '2026-11')
  assert.equal(withLive.initialFocusMatchId, 'l1')

  const finishedOnly = groupEntitySchedule(
    [past, makeMatch('p2', { status: 'FINISHED', scheduledStartAt: '2026-10-28T04:00:00Z' })],
    '2026-11-21',
  )
  assert.equal(finishedOnly.initialFocusMonth, '2026-10')
  assert.equal(finishedOnly.hasUnstarted, false)
})

test('resolveEntityScorePill colors win/draw/loss from team and joint-team perspective including shootouts', () => {
  const finishedHomeWin = makeMatch('w1', {
    status: 'FINISHED',
    homeScore: 3,
    awayScore: 2,
    homeTeam: makeTeam('lishi', '历史学院'),
    awayTeam: makeTeam('other', '物院一队'),
  })
  assert.deepEqual(resolveEntityScorePill(finishedHomeWin, ['lishi']), {
    label: '3-2',
    penaltyText: null,
    tone: 'win',
  })
  assert.deepEqual(resolveEntityScorePill(finishedHomeWin, ['other']), {
    label: '3-2',
    penaltyText: null,
    tone: 'loss',
  })

  const jointMatch = makeMatch('j1', {
    status: 'FINISHED',
    homeScore: 0,
    awayScore: 2,
    homeTeam: makeTeam('other2', '心公联队'),
    awayTeam: makeTeam('chengli', '城历队'),
  })
  assert.deepEqual(resolveEntityScorePill(jointMatch, ['lishi', 'chengli']), {
    label: '0-2',
    penaltyText: null,
    tone: 'win',
  })

  const drawRegular = makeMatch('d1', {
    status: 'FINISHED',
    homeScore: 1,
    awayScore: 1,
  })
  assert.equal(resolveEntityScorePill(drawRegular, ['home']).tone, 'draw')

  const shootout = makeMatch('pk1', {
    status: 'FINISHED',
    homeScore: 1,
    awayScore: 1,
    homePenaltyScore: 4,
    awayPenaltyScore: 3,
  })
  assert.deepEqual(resolveEntityScorePill(shootout, ['home']), {
    label: '1-1',
    penaltyText: '点 4-3',
    tone: 'win',
  })
  assert.deepEqual(resolveEntityScorePill(shootout, ['away']), {
    label: '1-1',
    penaltyText: '点 4-3',
    tone: 'loss',
  })

  assert.deepEqual(resolveEntityScorePill(makeMatch('s1', { status: 'SCHEDULED' }), ['home']), {
    label: 'VS',
    penaltyText: null,
    tone: 'upcoming',
  })
  assert.deepEqual(
    resolveEntityScorePill(makeMatch('l1', { status: 'LIVE', homeScore: 1, awayScore: 0 }), [
      'home',
    ]),
    { label: '1-0', penaltyText: null, tone: 'live' },
  )
  assert.deepEqual(resolveEntityScorePill(makeMatch('p1', { status: 'POSTPONED' }), ['home']), {
    label: '延期',
    penaltyText: null,
    tone: 'warning',
  })
})

test('groupEntitySchedule infers group round numbers as fallback when server roundName is absent', () => {
  const m1 = makeMatch('r1', {
    tournamentId: 'jk',
    groupName: 'B组',
    roundName: null,
    scheduledStartAt: '2026-11-24T04:20:00Z',
  })
  const m2 = makeMatch('r2', {
    tournamentId: 'jk',
    groupName: 'B组',
    roundName: null,
    scheduledStartAt: '2026-11-28T04:20:00Z',
  })
  const grouped = groupEntitySchedule([m2, m1], '2026-11-27')
  assert.equal(grouped.inferredRounds.r1, '第1轮')
  assert.equal(grouped.inferredRounds.r2, '第2轮')
  assert.equal(formatEntityRowSubMeta(m1, grouped.inferredRounds.r1), '周二 计科杯 B组第1轮')
  assert.equal(formatEntityRowSubMeta(m2, grouped.inferredRounds.r2), '周六 计科杯 B组第2轮')
})

test('month anchor changes on the 15th, including across New Year', () => {
  const matches = ['2026-11', '2026-12', '2027-01'].map((m) =>
    makeMatch(m, { scheduledStartAt: m + '-20T04:20:00Z' }),
  )
  for (const [date, month] of [
    ['2026-11-30', '2026-11'],
    ['2026-12-14', '2026-11'],
    ['2026-12-15', '2026-12'],
    ['2027-01-14', '2026-12'],
    ['2027-01-15', '2027-01'],
  ] as const)
    assert.equal(groupEntitySchedule(matches, date).initialFocusMonth, month)
})
