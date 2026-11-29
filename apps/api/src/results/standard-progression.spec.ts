import assert from 'node:assert/strict'
import test from 'node:test'
import type { ResultsTransaction } from './results.repository'
import { standardProgression } from './standard-progression'

async function firstRound(titles: string[]) {
  const fixtures = titles.map((title, index) => ({
    id: String(index + 1),
    matchCode: 'QF-' + index,
    title,
    stageId: 'knockout',
    round: { name: '八强赛' },
  }))
  const tx = {
    match: { findMany: async () => fixtures },
    tournamentGroup: {
      findMany: async () =>
        ['A', 'B', 'C', 'D'].map((id) => ({ id, stageId: 'groups', name: id + '组' })),
    },
  } as unknown as ResultsTransaction
  return (await standardProgression(tx, 'org', 'cup', {})).find(
    (plan) => plan.sourceStageId === 'groups',
  )?.slots
}

test('published quarterfinal sources survive the fixture order used on the schedule', async () => {
  const titles = ['A1 vs B2', 'B1 vs A2', 'C1 vs D2', 'D1 vs C2'].map((pair) => '1/4决赛：' + pair)
  const slots = await firstRound(titles)
  assert.deepEqual(
    slots?.filter((slot) => slot.targetMatchId === '2').map((slot) => slot.source),
    [
      { type: 'GROUP_RANK', groupId: 'B', rank: 1 },
      { type: 'GROUP_RANK', groupId: 'A', rank: 2 },
    ],
  )
  assert.deepEqual(
    slots?.filter((slot) => slot.targetMatchId === '3').map((slot) => slot.source),
    [
      { type: 'GROUP_RANK', groupId: 'C', rank: 1 },
      { type: 'GROUP_RANK', groupId: 'D', rank: 2 },
    ],
  )
  assert.equal(await firstRound([titles[0]!, ...titles.slice(0, 3)]), undefined)
  assert.equal(await firstRound([...titles.slice(0, 3), '四分之一决赛']), undefined)
  assert.equal((await firstRound(Array(4).fill('四分之一决赛')))?.length, 8)
})
