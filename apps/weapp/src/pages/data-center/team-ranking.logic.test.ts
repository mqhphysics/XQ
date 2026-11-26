import assert from 'node:assert/strict'
import test from 'node:test'
import type { MatchSummary, TeamSummary } from '../../features/product/product.types'
import { buildTeamRankings, formatTeamRankingValue } from './team-ranking.logic.ts'

function team(id: string, name: string): TeamSummary {
  return {
    id,
    teamCode: id.toUpperCase(),
    name,
    shortName: name,
    collegeName: null,
    primaryColor: '#163f2c',
    secondaryColor: '#e9f2ed',
    crestUrl: null,
  }
}

function match(
  id: string,
  home: TeamSummary,
  away: TeamSummary,
  homeScore: number | null,
  awayScore: number | null,
  status: MatchSummary['status'] = 'FINISHED',
  resultStatus?: string,
): MatchSummary {
  return {
    id,
    tournamentId: 't1',
    matchCode: id,
    title: `${home.name} vs ${away.name}`,
    status,
    ...(resultStatus ? { resultStatus } : {}),
    scheduledStartAt: '2026-11-20T04:00:00Z',
    homeTeam: home,
    awayTeam: away,
    homeScore,
    awayScore,
    homePenaltyScore: null,
    awayPenaltyScore: null,
    statusReason: null,
    venue: null,
  }
}

test('buildTeamRankings ranks goals, defense (goals against per match with played > 0 first), and win rate', () => {
  const cs = team('cs', '计科')
  const phy = team('phy', '物一')
  const math = team('math', '数一')
  const idle = team('idle', '空闲')

  const data = {
    groups: [
      {
        id: 'g1',
        name: 'A组',
        standings: [
          {
            rank: 1,
            teamId: 'idle',
            teamName: '空闲',
            shortName: '空闲',
            primaryColor: null,
            played: 0,
            won: 0,
            drawn: 0,
            lost: 0,
            goalsFor: 0,
            goalsAgainst: 0,
            goalDifference: 0,
            points: 0,
          },
        ],
      },
    ],
    schedule: [
      match('m1', cs, phy, 4, 1),
      match('m2', cs, math, 2, 0),
      match('m3', phy, math, 1, 0),
      // LIVE_PREVIEW and SCHEDULED matches must not pollute finished team rankings.
      match('m4', idle, cs, 9, 0, 'FINISHED', 'LIVE_PREVIEW'),
      match('m5', idle, phy, null, null, 'SCHEDULED'),
    ],
  }

  const byGoals = buildTeamRankings(data, 'goals')
  assert.deepEqual(
    byGoals.map((row) => [row.teamId, row.goalsFor]),
    [
      ['cs', 6],
      ['phy', 2],
      ['math', 0],
      ['idle', 0],
    ],
  )
  assert.equal(formatTeamRankingValue(byGoals[0]!, 'goals'), '6')

  // Defense: cs conceded 1 in 2 (0.5/match), math conceded 3 in 2 (1.5), phy conceded 4 in 2 (2.0); 0-played idle sorts last.
  const byDefense = buildTeamRankings(data, 'defense')
  assert.deepEqual(
    byDefense.map((row) => row.teamId),
    ['cs', 'math', 'phy', 'idle'],
  )
  assert.equal(formatTeamRankingValue(byDefense[0]!, 'defense'), '1')
  assert.equal(formatTeamRankingValue(byDefense[3]!, 'defense'), '—')

  // Win rate: cs 2/2 (100%), phy 1/2 (50%), math 0/2 (0%), idle 0 played last.
  const byWinRate = buildTeamRankings(data, 'winRate')
  assert.deepEqual(
    byWinRate.map((row) => [row.teamId, formatTeamRankingValue(row, 'winRate')]),
    [
      ['cs', '100%'],
      ['phy', '50%'],
      ['math', '0%'],
      ['idle', '—'],
    ],
  )
})
