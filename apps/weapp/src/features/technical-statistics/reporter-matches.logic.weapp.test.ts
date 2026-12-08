import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMBINED_ONGOING_TOURNAMENT_ID,
  combineReporterResults,
  filterReporterMatches,
  reporterTournamentTag,
  selectOngoingReporterTournaments,
  sortReporterMatches,
  reporterMatchKind,
  reporterMatchLabel,
} from './reporter-matches.logic.weapp.ts'
const item = (
  id: string,
  status: string,
  date: string,
  homeScore: number | null = null,
  awayScore: number | null = null,
) => ({
  id,
  status,
  scheduledStartAt: date,
  homeScore,
  awayScore,
  recordingComplete: id === 'done',
})
test('live games lead; the other entries follow distance to kickoff across recording states', () => {
  const now = Date.parse('2026-10-28T00:00:00Z')
  const matches = [
    item('done', 'FINISHED', '2026-10-27', 0, 0),
    item('future', 'SCHEDULED', '2026-10-29'),
    item('missing-old', 'FINISHED', '2026-10-25'),
    item('missing-new', 'FINISHED', '2026-10-27'),
    item('live', 'LIVE', '2026-10-28', 1, 0),
  ]
  assert.deepEqual(
    sortReporterMatches(matches, now).map((row) => row.id),
    ['live', 'future', 'done', 'missing-new', 'missing-old'],
  )
  assert.equal(reporterMatchKind(matches[0]!), 'recorded')
  assert.equal(reporterMatchKind(matches[4]!), 'live')
  assert.equal(reporterMatchLabel(matches[3]!), '已结束 · 待录入')
  assert.equal(reporterMatchKind({ ...matches[0]!, recordingComplete: false }), 'pending')
  assert.equal(
    reporterMatchLabel({ ...matches[0]!, recordingComplete: false, pendingReason: '待补换人时间' }),
    '待补换人时间',
  )
  assert.equal(matches[0]!.id, 'done')

  const named = matches.map((m) => ({
    ...m,
    homeTeam: {
      name: m.id === 'live' ? '计算机学院' : '数学学院',
      shortName: m.id === 'live' ? '计科' : '数院',
    },
    awayTeam: { name: '物理学院', shortName: '物院' },
  }))
  assert.deepEqual(
    filterReporterMatches(named, '计科', false).map((m) => m.id),
    ['live'],
  )
  assert.deepEqual(
    filterReporterMatches(named, '', true).map((m) => m.id),
    ['missing-old', 'missing-new', 'live'],
  )
  assert.deepEqual(
    sortReporterMatches(
      [
        { ...item('tbd-early', 'SCHEDULED', '2026-10-20'), homeTeam: null, awayTeam: null },
        {
          ...item('real-later', 'SCHEDULED', '2026-10-30'),
          homeTeam: { name: '计算机学院' },
          awayTeam: { name: '物理学院' },
        },
      ],
      now,
    ).map((m) => m.id),
    ['real-later', 'tbd-early'],
  )
})

test('selectOngoingReporterTournaments groups men and women ongoing cups cleanly', () => {
  const catalog = {
    defaultTournamentId: 'cs-men',
    competitions: [
      { id: 'c-men', cupName: '计科杯' },
      { id: 'c-women', cupName: '计科杯' },
      { id: 'f-men', cupName: '新生杯' },
    ],
  }
  const authorized = [
    {
      id: 'cs-men',
      seasonId: '2026',
      competitionDefinitionId: 'c-men',
      name: '计科杯（男足）·2026',
      status: 'PUBLISHED',
    },
    {
      id: 'cs-women',
      seasonId: '2026',
      competitionDefinitionId: 'c-women',
      name: '计科杯（女足）·2026',
      status: 'PUBLISHED',
    },
    {
      id: 'fr-men',
      seasonId: '2026',
      competitionDefinitionId: 'f-men',
      name: '新生杯（男足）·2026',
      status: 'PUBLISHED',
    },
  ]
  assert.ok(COMBINED_ONGOING_TOURNAMENT_ID)
  assert.deepEqual(
    selectOngoingReporterTournaments(catalog, authorized).map((t) => t.id),
    ['cs-men', 'cs-women'],
  )
  assert.equal(reporterTournamentTag('计科杯（女足）·2026', false), '女足')
  assert.equal(reporterTournamentTag('计科杯（男足）·2026', true), '计科杯男足')
  const archivedWomen = authorized.map((t) =>
    t.id === 'cs-women' ? { ...t, status: 'ARCHIVED' } : t,
  )
  assert.deepEqual(
    selectOngoingReporterTournaments(catalog, archivedWomen).map((t) => t.id),
    ['cs-men'],
  )
  assert.deepEqual(
    selectOngoingReporterTournaments(
      catalog,
      authorized.map((t) => ({ ...t, status: 'ARCHIVED' })),
    ),
    [],
  )
})
test('one failed cup remains actionable without hiding the other cup’s tasks', () => {
  const live = item('live', 'LIVE', '2026-12-08')
  const result = combineReporterResults(
    [{ name: '男足' }, { name: '女足' }],
    [
      { status: 'fulfilled', value: [live] },
      { status: 'rejected', reason: new Error('网络超时') },
    ],
  )
  assert.deepEqual(result.matches, [live])
  assert.equal(result.error, '女足：网络超时')
})
