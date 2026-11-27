import assert from 'node:assert/strict'
import test from 'node:test'
import { inferGroupRoundNames } from './group-round'

test('inferGroupRoundNames derives 第1轮/第2轮 per group chronologically when round relation is null', () => {
  const base = Date.UTC(2026, 10, 24, 4, 20)
  const day = 86_400_000
  const rows = [
    {
      id: 'm2',
      tournamentId: 't1',
      matchCode: 'M2',
      title: '教美 vs 物二',
      scheduledStartAt: new Date(base + 4 * day),
      homeTeamId: 'jm',
      awayTeamId: 'p2',
      stage: { type: 'GROUP' },
      group: { id: 'gB', name: 'B组' },
      round: null,
    },
    {
      id: 'm1',
      tournamentId: 't1',
      matchCode: 'M1',
      title: '数二 vs 物二',
      scheduledStartAt: new Date(base),
      homeTeamId: 'm2',
      awayTeamId: 'p2',
      stage: { type: 'GROUP' },
      group: { id: 'gB', name: 'B组' },
      round: null,
    },
    {
      id: 'm3',
      tournamentId: 't1',
      matchCode: 'M3',
      title: '物二 vs 文院',
      scheduledStartAt: new Date(base + 6 * day),
      homeTeamId: 'p2',
      awayTeamId: 'wy',
      stage: { type: 'GROUP' },
      group: { id: 'gB', name: 'B组' },
      round: null,
    },
    {
      id: 'ko',
      tournamentId: 't1',
      matchCode: 'KO1',
      title: '半决赛',
      scheduledStartAt: new Date(base + 10 * day),
      homeTeamId: 'p2',
      awayTeamId: 'jm',
      stage: { type: 'KNOCKOUT' },
      group: null,
      round: null,
    },
  ]

  const result = inferGroupRoundNames(rows)
  assert.equal(result.get('m1'), '第1轮')
  assert.equal(result.get('m2'), '第2轮')
  assert.equal(result.get('m3'), '第3轮')
  assert.equal(result.has('ko'), false)
})

test('inferGroupRoundNames still infers 第1轮/第2轮 when round is placeholder 小组赛', () => {
  const base = Date.UTC(2026, 10, 24, 4, 20)
  const day = 86_400_000
  const result = inferGroupRoundNames([
    {
      id: 'm1',
      tournamentId: 't1',
      matchCode: 'M1',
      title: '政法联队 vs 物院一队',
      scheduledStartAt: new Date(base),
      homeTeamId: 'zf',
      awayTeamId: 'w1',
      stage: { id: 's1', name: '小组赛', type: 'GROUP' },
      group: { id: 'gC', name: 'C组' },
      round: { id: 'r1', name: '小组赛', roundNumber: 1 },
    },
    {
      id: 'm2',
      tournamentId: 't1',
      matchCode: 'M2',
      title: '音经联队 vs 物院一队',
      scheduledStartAt: new Date(base + 4 * day),
      homeTeamId: 'yj',
      awayTeamId: 'w1',
      stage: { id: 's1', name: '小组赛', type: 'GROUP' },
      group: { id: 'gC', name: 'C组' },
      round: { id: 'r1', name: '小组赛', roundNumber: 1 },
    },
    {
      id: 'm3',
      tournamentId: 't1',
      matchCode: 'M3',
      title: '物院一队 vs 教工队',
      scheduledStartAt: new Date(base + 7 * day),
      homeTeamId: 'w1',
      awayTeamId: 'jg',
      stage: { id: 's1', name: '小组赛', type: 'GROUP' },
      group: { id: 'gC', name: 'C组' },
      round: { id: 'r1', name: '小组赛', roundNumber: 1 },
    },
  ])
  assert.equal(result.get('m1'), '第1轮')
  assert.equal(result.get('m2'), '第2轮')
  assert.equal(result.get('m3'), '第3轮')
})
