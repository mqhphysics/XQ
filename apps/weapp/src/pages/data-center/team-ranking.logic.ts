import type { CompetitionDataResponse, TeamSummary } from '../../features/product/product.types'

export type TeamRankingMetric = 'goals' | 'defense' | 'winRate'

export interface TeamRankingRow {
  rank: number
  teamId: string
  teamName: string
  shortName: string
  team: TeamSummary | null
  played: number
  won: number
  drawn: number
  lost: number
  goalsFor: number
  goalsAgainst: number
  goalDifference: number
  cleanSheets: number
  winRate: number
  goalsAgainstPerMatch: number
  points: number
}

interface MutableTeamStats {
  teamId: string
  teamName: string
  shortName: string
  team: TeamSummary | null
  played: number
  won: number
  drawn: number
  lost: number
  goalsFor: number
  goalsAgainst: number
  cleanSheets: number
}

function ensureTeam(
  map: Map<string, MutableTeamStats>,
  teamId: string,
  teamName: string,
  shortName: string,
  team: TeamSummary | null,
) {
  const existing = map.get(teamId)
  if (existing) {
    if (!existing.team && team) existing.team = team
    if (!existing.shortName && shortName) existing.shortName = shortName
    if (!existing.teamName && teamName) existing.teamName = teamName
    return existing
  }
  const created: MutableTeamStats = {
    teamId,
    teamName: teamName || shortName || '球队',
    shortName: shortName || teamName || '球队',
    team,
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    cleanSheets: 0,
  }
  map.set(teamId, created)
  return created
}

export function buildTeamRankings(
  data: Pick<CompetitionDataResponse, 'groups' | 'schedule'>,
  metric: TeamRankingMetric,
): TeamRankingRow[] {
  const stats = new Map<string, MutableTeamStats>()

  for (const group of data.groups) {
    for (const row of group.standings) {
      ensureTeam(stats, row.teamId, row.teamName, row.shortName, null)
    }
  }

  for (const match of data.schedule) {
    if (match.homeTeam) {
      ensureTeam(
        stats,
        match.homeTeam.id,
        match.homeTeam.name,
        match.homeTeam.shortName || match.homeTeam.name,
        match.homeTeam,
      )
    }
    if (match.awayTeam) {
      ensureTeam(
        stats,
        match.awayTeam.id,
        match.awayTeam.name,
        match.awayTeam.shortName || match.awayTeam.name,
        match.awayTeam,
      )
    }
  }

  for (const match of data.schedule) {
    if (
      !['FINISHED', 'CONFIRMED'].includes(match.status) ||
      match.resultStatus === 'LIVE_PREVIEW' ||
      match.homeScore === null ||
      match.awayScore === null ||
      !match.homeTeam ||
      !match.awayTeam
    ) {
      continue
    }

    const home = ensureTeam(
      stats,
      match.homeTeam.id,
      match.homeTeam.name,
      match.homeTeam.shortName || match.homeTeam.name,
      match.homeTeam,
    )
    const away = ensureTeam(
      stats,
      match.awayTeam.id,
      match.awayTeam.name,
      match.awayTeam.shortName || match.awayTeam.name,
      match.awayTeam,
    )

    home.played += 1
    away.played += 1
    home.goalsFor += match.homeScore
    home.goalsAgainst += match.awayScore
    away.goalsFor += match.awayScore
    away.goalsAgainst += match.homeScore

    if (match.awayScore === 0) home.cleanSheets += 1
    if (match.homeScore === 0) away.cleanSheets += 1

    if (match.homeScore > match.awayScore) {
      home.won += 1
      away.lost += 1
    } else if (match.homeScore < match.awayScore) {
      away.won += 1
      home.lost += 1
    } else {
      home.drawn += 1
      away.drawn += 1
    }
  }

  const rows: Omit<TeamRankingRow, 'rank'>[] = [...stats.values()].map((item) => {
    const goalDifference = item.goalsFor - item.goalsAgainst
    return {
      ...item,
      goalDifference,
      winRate: item.played > 0 ? item.won / item.played : 0,
      goalsAgainstPerMatch: item.played > 0 ? item.goalsAgainst / item.played : Number.POSITIVE_INFINITY,
      points: item.won * 3 + item.drawn,
    }
  })

  rows.sort((a, b) => {
    if ((a.played > 0) !== (b.played > 0)) return a.played > 0 ? -1 : 1
    if (metric === 'goals') {
      return (
        b.goalsFor - a.goalsFor ||
        b.goalDifference - a.goalDifference ||
        b.won - a.won ||
        a.goalsAgainst - b.goalsAgainst ||
        a.teamName.localeCompare(b.teamName, 'zh-Hans-CN')
      )
    }
    if (metric === 'defense') {
      return (
        a.goalsAgainstPerMatch - b.goalsAgainstPerMatch ||
        a.goalsAgainst - b.goalsAgainst ||
        b.cleanSheets - a.cleanSheets ||
        b.played - a.played ||
        b.goalDifference - a.goalDifference ||
        a.teamName.localeCompare(b.teamName, 'zh-Hans-CN')
      )
    }
    return (
      b.winRate - a.winRate ||
      b.won - a.won ||
      b.goalDifference - a.goalDifference ||
      b.goalsFor - a.goalsFor ||
      a.teamName.localeCompare(b.teamName, 'zh-Hans-CN')
    )
  })

  return rows.map((row, index) => ({
    ...row,
    rank: index + 1,
  }))
}

export function formatTeamRankingValue(row: TeamRankingRow, metric: TeamRankingMetric): string {
  if (row.played === 0 && metric !== 'goals') return '—'
  if (metric === 'goals') return String(row.goalsFor)
  if (metric === 'defense') return String(row.goalsAgainst)
  return `${Math.round(row.winRate * 100)}%`
}
