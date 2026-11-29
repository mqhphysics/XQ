import assert from 'node:assert/strict'
import test from 'node:test'
import type { CompetitionDataResponse, MatchSummary } from '../../features/product/product.types.ts'
import {
  hasReachedKnockout,
  mobileCupNodes,
  mobileFourCupNodes,
  mobileCupRounds,
} from './mobile-cup.logic.weapp.ts'

function match(
  code: string,
  status: MatchSummary['status'] = 'SCHEDULED',
  group = false,
): MatchSummary {
  return {
    id: code,
    tournamentId: 'test-cup',
    matchCode: code,
    title: code,
    status,
    scheduledStartAt: null,
    homeTeam: null,
    awayTeam: null,
    homeScore: null,
    awayScore: null,
    homePenaltyScore: null,
    awayPenaltyScore: null,
    statusReason: null,
    venue: null,
    stageType: group ? 'GROUP' : 'KNOCKOUT',
  }
}
function cup(): CompetitionDataResponse {
  return {
    tournament: { id: 'test-cup', name: '测试杯', seasonName: '2026', status: 'PUBLISHED' },
    seasons: [],
    schedule: [match('G1', 'FINISHED', true), match('G2', 'SCHEDULED', true)],
    groups: [{ id: 'A', name: 'A组', standings: [] }],
    leaders: { scorers: [], assists: [] },
    updatedAt: '2026-10-16T00:00:00Z',
    bracket: [
      { id: 'q', name: '八强', number: 1, matches: [4, 2, 1, 3].map((n) => match(`QF${n}`)) },
      { id: 's', name: '半决赛', number: 2, matches: [match('SF2'), match('SF1')] },
      { id: 'f', name: '决赛', number: 3, matches: [match('THIRD'), match('FINAL')] },
    ],
  }
}
function groupPhase(count = 4) {
  const data = cup()
  data.resultsMode = 'OFFICIAL'
  data.groups = []
  data.schedule = []
  for (const letter of ['A', 'B', 'C', 'D'].slice(0, count)) {
    const home = { id: letter + '1', name: letter + '队1' } as NonNullable<MatchSummary['homeTeam']>
    const away = { id: letter + '2', name: letter + '队2' } as NonNullable<MatchSummary['awayTeam']>
    const standings = [home, away].map(
      (team, index) =>
        ({
          rank: index + 1,
          teamId: team.id,
          played: 1,
          isLive: false,
          points: index ? 0 : 3,
        }) as CompetitionDataResponse['groups'][number]['standings'][number],
    )
    data.groups.push({ id: letter, name: letter + '组', standings })
    data.schedule.push({
      ...match(letter, 'FINISHED', true),
      groupName: letter + '组',
      homeTeam: home,
      awayTeam: away,
      homeScore: 1,
      awayScore: 0,
      resultStatus: 'CONFIRMED',
    })
  }
  return data
}

test('group knockout view needs at least half the groups settled and a real qualifier in a first-round slot', () => {
  const data = groupPhase()
  data.schedule[1]!.status = 'SCHEDULED'
  data.schedule[2]!.status = 'SCHEDULED'
  data.schedule[3]!.status = 'SCHEDULED'
  const first = data.bracket[0]!.matches[0]!
  first.homeTeam = data.schedule[0]!.homeTeam
  assert.equal(hasReachedKnockout(data), false)
  data.schedule[2]!.status = 'FINISHED'
  data.schedule[2]!.resultStatus = 'LIVE_PREVIEW'
  assert.equal(hasReachedKnockout(data), false)
  data.schedule[2]!.resultStatus = 'CONFIRMED'
  assert.equal(hasReachedKnockout(data), true)
  first.homeTeam = data.schedule[3]!.awayTeam
  assert.equal(hasReachedKnockout(data), false)
  first.homeTeam = null
  assert.equal(hasReachedKnockout(data), false)
  data.schedule[2]!.awayScore = null
  first.homeTeam = data.schedule[0]!.homeTeam
  assert.equal(hasReachedKnockout(data), false)
  first.awayTeam = data.schedule[2]!.homeTeam
  first.status = 'LIVE'
  assert.equal(hasReachedKnockout(data), true)
})

test('odd group counts round up and a missing scheduled pairing cannot qualify a group', () => {
  const data = groupPhase(3)
  data.schedule[2]!.status = 'SCHEDULED'
  const first = data.bracket[0]!.matches[0]!
  first.homeTeam = data.schedule[0]!.homeTeam
  assert.equal(hasReachedKnockout(data), true)
  data.groups[1]!.standings.push({ ...data.groups[1]!.standings[0]!, teamId: 'B3', rank: 3 })
  assert.equal(hasReachedKnockout(data), false)
})

test('four-team semifinals share the upper row and feed a centered lower final', () => {
  const [upper, final, lower] = mobileFourCupNodes
  assert.equal(upper.top, lower.top)
  assert.equal((upper.left + upper.width / 2 + lower.left + lower.width / 2) / 2, 50)
  assert.equal(final.left + final.width / 2, 50)
  assert.equal(final.top - upper.top - upper.height, 64)
  assert.equal(final.top + final.height - 40, 332)
})
test('a cup without a group stage shows its published bracket without inventing group progress', () => {
  const data = cup()
  data.schedule = []
  data.groups = []
  assert.equal(hasReachedKnockout(data), false)
  data.bracket[0]!.matches[0]!.homeTeam = { id: 'a', name: 'a' } as NonNullable<
    MatchSummary['homeTeam']
  >
  assert.equal(hasReachedKnockout(data), true)
  data.groups = [{ id: 'A', name: 'A组', standings: [] }]
  assert.equal(hasReachedKnockout(data), false)
})
test('mobile bracket preserves quarterfinal order, keeps third place separate and fits screen width', () => {
  const { rounds, thirdPlace, eightTeam } = mobileCupRounds(cup())
  assert.equal(eightTeam, true)
  assert.deepEqual(
    rounds[0]!.matches.map((m) => m.id),
    ['QF1', 'QF2', 'QF3', 'QF4'],
  )
  assert.equal(thirdPlace?.id, 'THIRD')
  const ids = mobileCupNodes.map((n) => rounds[n.round]!.matches[n.match]!.id)
  assert.equal(new Set(ids).size, 7)
  assert.equal(ids.includes('THIRD'), false)
  for (const n of mobileCupNodes) {
    assert.ok(n.left >= 0 && n.left + n.width <= 100)
    assert.ok(n.top + n.height <= 816)
  }
  const upperSemi = mobileCupNodes.find((n) => n.round === 1 && n.match === 0)!
  const sourceCenters = mobileCupNodes
    .filter((n) => n.round === 0 && n.match < 2)
    .map((n) => n.left + n.width / 2)
  assert.equal(upperSemi.left + upperSemi.width / 2, (sourceCenters[0]! + sourceCenters[1]!) / 2)
})
