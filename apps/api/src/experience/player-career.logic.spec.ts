import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPlayerCareerHighlights } from './player-career.logic'

test('buildPlayerCareerHighlights computes wins, cleanSheets, signatureSeason, and classicMatches accurately', () => {
  const result = buildPlayerCareerHighlights({
    playerId: 'p1',
    position: 'DEFENDER',
    fallbackTeamName: '物一',
    snapshotTournamentIds: ['t1', 't2'],
    matches: [
      {
        id: 'm1',
        tournamentId: 't1',
        tournamentName: '2026 计科杯男足',
        roundName: '小组赛',
        status: 'FINISHED',
        scheduledStartAt: '2026-11-22T06:00:00.000Z',
        homeTeam: { id: 'team-a', name: '物理一队', shortName: '物一' },
        awayTeam: { id: 'team-b', name: '计科男足', shortName: '计科' },
        homeScore: 3,
        awayScore: 1,
        homePenaltyScore: null,
        awayPenaltyScore: null,
        starter: true,
        minutesPlayed: 60,
        participationConfirmed: true,
        playerTeamId: 'team-a',
      },
      {
        id: 'm2',
        tournamentId: 't1',
        tournamentName: '2026 计科杯男足',
        stageName: '淘汰赛',
        roundName: '八强赛',
        status: 'FINISHED',
        scheduledStartAt: '2026-11-29T06:00:00.000Z',
        homeTeam: { id: 'team-c', name: '化院男足', shortName: '化院' },
        awayTeam: { id: 'team-a', name: '物理一队', shortName: '物一' },
        homeScore: 0,
        awayScore: 0,
        homePenaltyScore: 3,
        awayPenaltyScore: 4,
        starter: true,
        minutesPlayed: 60,
        participationConfirmed: true,
        playerTeamId: 'team-a',
      },
      {
        id: 'm3',
        tournamentId: 't2',
        tournamentName: '2026 新生杯男足',
        roundName: '小组赛',
        status: 'FINISHED',
        statusReason: '对手弃权判负',
        scheduledStartAt: '2026-10-15T06:00:00.000Z',
        homeTeam: { id: 'team-a', name: '物理一队', shortName: '物一' },
        awayTeam: { id: 'team-d', name: '数院男足', shortName: '数院' },
        homeScore: 3,
        awayScore: 0,
        homePenaltyScore: null,
        awayPenaltyScore: null,
        starter: true,
        minutesPlayed: 0,
        participationConfirmed: true,
        playerTeamId: 'team-a',
      },
      {
        id: 'm4',
        tournamentId: 't1',
        tournamentName: '2026 计科杯男足',
        roundName: '半决赛',
        status: 'SCHEDULED',
        scheduledStartAt: '2026-12-21T06:00:00.000Z',
        homeTeam: { id: 'team-a', name: '物理一队', shortName: '物一' },
        awayTeam: { id: 'team-e', name: '教工队', shortName: '教工' },
        homeScore: null,
        awayScore: null,
        homePenaltyScore: null,
        awayPenaltyScore: null,
        starter: null,
        minutesPlayed: null,
        participationConfirmed: false,
        playerTeamId: 'team-a',
      },
    ],
    events: [
      { matchId: 'm1', type: 'GOAL', playerId: 'p1', relatedPlayerId: null },
    ],
  })

  assert.equal(result.wins, 3)
  assert.equal(result.cleanSheets, 1) // m2 counts (0:0), m3 walkover excluded from cleanSheets
  assert.equal(result.seasonsCount, 2)
  assert.equal(result.signatureSeason?.tournamentId, 't1')
  assert.equal(result.signatureSeason?.teamName, '物一')
  assert.equal(result.signatureSeason?.goals, 1)
  assert.equal(result.signatureSeason?.wins, 2)
  assert.equal(result.signatureSeason?.cleanSheets, 1)
  assert.equal(result.classicMatches.length, 2)
  assert.equal(result.classicMatches[0]?.matchId, 'm1')
  assert.equal(result.classicMatches[0]?.headline, '攻破对手球门')
  assert.equal(result.classicMatches[0]?.dateLabel, '2026-11-22')
  assert.equal(result.classicMatches[1]?.matchId, 'm2')
  assert.equal(result.classicMatches[1]?.headline, '点球大战胜出')
})
