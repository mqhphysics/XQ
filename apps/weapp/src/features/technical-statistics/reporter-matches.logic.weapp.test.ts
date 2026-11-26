import assert from 'node:assert/strict'
import test from 'node:test'
import {
  filterReporterMatches,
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
test('live games come first, followed by missing results, upcoming games, and completed recorded games', () => {
  const matches = [
    item('done', 'FINISHED', '2026-10-27', 0, 0),
    item('future', 'SCHEDULED', '2026-10-29'),
    item('missing-old', 'FINISHED', '2026-10-25'),
    item('missing-new', 'FINISHED', '2026-10-27'),
    item('live', 'LIVE', '2026-10-28', 1, 0),
  ]
  assert.deepEqual(
    sortReporterMatches(matches).map((row) => row.id),
    ['live', 'missing-new', 'missing-old', 'future', 'done'],
  )
  assert.equal(reporterMatchKind(matches[0]!), 'recorded')
  assert.equal(reporterMatchKind(matches[4]!), 'live')
  assert.equal(reporterMatchLabel(matches[3]!), '已结束 · 待录入')
  assert.equal(reporterMatchKind({ ...matches[0]!, recordingComplete: false }), 'pending')
  assert.equal(
    reporterMatchLabel({ ...matches[0]!, recordingComplete: false }),
    '已结束 · 待补事件',
  )
  assert.equal(matches[0]!.id, 'done')

  const named = matches.map((m) => ({
    ...m,
    homeTeam: { name: m.id === 'live' ? '计算机学院' : '数学学院', shortName: m.id === 'live' ? '计科' : '数院' },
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
    sortReporterMatches([
      { ...item('tbd-early', 'SCHEDULED', '2026-10-20'), homeTeam: null, awayTeam: null },
      {
        ...item('real-later', 'SCHEDULED', '2026-10-30'),
        homeTeam: { name: '计算机学院' },
        awayTeam: { name: '物理学院' },
      },
    ]).map((m) => m.id),
    ['real-later', 'tbd-early'],
  )
})
