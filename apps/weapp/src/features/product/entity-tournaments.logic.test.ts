import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCandidateTournamentIds,
  formatPlayerAppearance,
  mergePlayerDetails,
  mergeTeamDashboards,
} from './entity-tournaments.logic.ts'
import type {
  MatchSummary,
  PlayerDetailResponse,
  TeamDashboardResponse,
  TeamSummary,
} from './product.types'

const teamA: TeamSummary = {
  id: 'team-1',
  teamCode: 'PHY1',
  name: '物院一队',
  shortName: '物一',
  collegeName: '物理学院',
  primaryColor: null,
  secondaryColor: null,
  crestUrl: null,
}

const makeMatch = (id: string, tournamentId: string, status: MatchSummary['status'], date: string): MatchSummary => ({
  id,
  tournamentId,
  matchCode: id,
  title: `Match ${id}`,
  status,
  scheduledStartAt: date,
  homeTeam: teamA,
  awayTeam: null,
  homeScore: status === 'FINISHED' ? 2 : null,
  awayScore: status === 'FINISHED' ? 0 : null,
  homePenaltyScore: null,
  awayPenaltyScore: null,
  statusReason: null,
  venue: { id: 'v1', name: '佑铭体育场' },
})

const baseDashboard = (
  tournamentId: string,
  partial: Partial<TeamDashboardResponse> = {},
): TeamDashboardResponse => ({
  tournamentId,
  rosterSource: 'TEAM_MEMBERSHIP',
  team: {
    ...teamA,
    description: null,
    motto: null,
    foundedYear: null,
    coachName: null,
    captainName: null,
    groupName: null,
  },
  stats: {
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    points: 0,
    goalDifference: 0,
  },
  posts: [],
  recentMatches: [],
  upcomingMatches: [],
  roster: [],
  ...partial,
})

const basePlayer = (partial: Partial<PlayerDetailResponse> = {}): PlayerDetailResponse => ({
  id: 'p1',
  displayName: '郭斌',
  jerseyName: 'GUO',
  shirtNumber: '10',
  position: 'FORWARD',
  secondaryPosition: null,
  dominantFoot: 'RIGHT',
  heightCm: 178,
  academicYear: '2023',
  major: '物理学',
  hometown: '武汉',
  bio: null,
  profileColor: null,
  avatarUrl: null,
  portraitUrl: null,
  isDemo: false,
  abilities: { shooting: 80, speed: 80, dribbling: 80, passing: 80, defending: 60 },
  team: teamA,
  tournamentName: null,
  stats: {
    id: 'p1',
    displayName: '郭斌',
    appearances: 0,
    starts: 0,
    minutes: 0,
    goals: 0,
    assists: 0,
    yellowCards: 0,
    redCards: 0,
    team: teamA,
  },
  recentMatches: [],
  rosterSource: 'TEAM_MEMBERSHIP',
  posts: [],
  ...partial,
})

test('buildCandidateTournamentIds deduplicates, prioritizes preferred and default, and respects limit', () => {
  assert.deepEqual(
    buildCandidateTournamentIds(['t1', 't2', 't3', 't4'], 't3', 't2', 3),
    ['t3', 't2', 't1'],
  )
  assert.deepEqual(buildCandidateTournamentIds(['t1', 't2'], '', null), ['t1', 't2'])
})

test('mergeTeamDashboards recovers men team schedule when polluted with an empty women tournamentId', () => {
  const womenEmpty = baseDashboard('women-cup')
  const menActive = baseDashboard('men-cup', {
    rosterSource: 'OFFICIAL_SNAPSHOT',
    team: { ...baseDashboard('men-cup').team, groupName: 'B组' },
    stats: {
      played: 3,
      won: 2,
      drawn: 1,
      lost: 0,
      goalsFor: 6,
      goalsAgainst: 2,
      points: 7,
      goalDifference: 4,
    },
    upcomingMatches: [makeMatch('m-up', 'men-cup', 'SCHEDULED', '2026-11-25T14:00:00Z')],
    recentMatches: [makeMatch('m-done', 'men-cup', 'FINISHED', '2026-11-10T14:00:00Z')],
  })

  const merged = mergeTeamDashboards([womenEmpty, menActive], 'women-cup')
  assert.equal(merged.tournamentId, 'men-cup')
  assert.equal(merged.stats.played, 3)
  assert.equal(merged.upcomingMatches.length, 1)
  assert.equal(merged.recentMatches.length, 1)
})

test('mergeTeamDashboards combines upcoming and finished matches across multiple seasons without duplicates', () => {
  const newCup = baseDashboard('cup-2026', {
    rosterSource: 'OFFICIAL_SNAPSHOT',
    upcomingMatches: [makeMatch('m-new-1', 'cup-2026', 'SCHEDULED', '2026-11-28T10:00:00Z')],
  })
  const oldCup = baseDashboard('cup-2025', {
    rosterSource: 'OFFICIAL_SNAPSHOT',
    stats: {
      played: 5,
      won: 4,
      drawn: 0,
      lost: 1,
      goalsFor: 12,
      goalsAgainst: 4,
      points: 12,
      goalDifference: 8,
    },
    recentMatches: [
      makeMatch('m-old-1', 'cup-2025', 'FINISHED', '2025-11-15T10:00:00Z'),
      makeMatch('m-old-2', 'cup-2025', 'FINISHED', '2025-11-20T10:00:00Z'),
    ],
  })

  const merged = mergeTeamDashboards([newCup, oldCup], 'cup-2026')
  assert.equal(merged.tournamentId, 'cup-2025')
  assert.equal(merged.upcomingMatches.map((m) => m.id).join(','), 'm-new-1')
  assert.equal(merged.recentMatches.map((m) => m.id).join(','), 'm-old-2,m-old-1')
})

test('mergePlayerDetails selects active tournament for player stats and preserves richest appearance records', () => {
  const emptyPreferred = {
    tournamentId: 'wrong-cup',
    detail: basePlayer({
      recentMatches: [
        {
          ...makeMatch('m1', 'men-cup', 'FINISHED', '2026-11-10T10:00:00Z'),
          starter: null,
          minutesPlayed: null,
          appearanceRecorded: false,
          participationConfirmed: false,
        },
      ],
    }),
  }
  const activeEntry = {
    tournamentId: 'men-cup',
    detail: basePlayer({
      rosterSource: 'OFFICIAL_SNAPSHOT',
      tournamentName: '2025新生杯',
      stats: { ...basePlayer().stats, appearances: 2, starts: 2, goals: 3 },
      recentMatches: [
        {
          ...makeMatch('m1', 'men-cup', 'FINISHED', '2026-11-10T10:00:00Z'),
          starter: true,
          minutesPlayed: 60,
          appearanceRecorded: true,
          participationConfirmed: true,
        },
        {
          ...makeMatch('m2', 'men-cup', 'SCHEDULED', '2026-11-25T10:00:00Z'),
          starter: null,
          minutesPlayed: null,
          appearanceRecorded: false,
          participationConfirmed: false,
        },
      ],
    }),
  }

  const merged = mergePlayerDetails([emptyPreferred, activeEntry], 'wrong-cup')
  assert.equal(merged.tournamentId, 'men-cup')
  assert.equal(merged.detail.stats.goals, 3)
  assert.equal(merged.detail.recentMatches.length, 2)
  assert.equal(merged.detail.recentMatches[0]?.id, 'm2')
  assert.equal(merged.detail.recentMatches[1]?.starter, true)
  assert.equal(merged.detail.recentMatches[1]?.minutesPlayed, 60)
})

test('formatPlayerAppearance formats starter, sub, appearance without minutes, and unconfirmed cleanly', () => {
  const base = makeMatch('m1', 't1', 'FINISHED', '2026-11-10T10:00:00Z')
  assert.equal(
    formatPlayerAppearance({
      ...base,
      starter: true,
      minutesPlayed: 60,
      appearanceRecorded: true,
      participationConfirmed: true,
    }),
    "首发 · 60'",
  )
  assert.equal(
    formatPlayerAppearance({
      ...base,
      starter: true,
      minutesPlayed: null,
      appearanceRecorded: false,
      participationConfirmed: true,
    }),
    '首发',
  )
  assert.equal(
    formatPlayerAppearance({
      ...base,
      starter: false,
      minutesPlayed: 25,
      appearanceRecorded: true,
      participationConfirmed: true,
    }),
    "替补 · 25'",
  )
  assert.equal(
    formatPlayerAppearance({
      ...base,
      starter: null,
      minutesPlayed: null,
      appearanceRecorded: false,
      participationConfirmed: true,
    }),
    '已出场',
  )
  assert.equal(
    formatPlayerAppearance({
      ...base,
      starter: null,
      minutesPlayed: null,
      appearanceRecorded: false,
      participationConfirmed: false,
    }),
    '',
  )
})
