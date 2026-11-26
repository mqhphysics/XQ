import type {
  MatchSummary,
  PlayerDetailResponse,
  PostSummary,
  TeamDashboardResponse,
} from './product.types'

export type PlayerMatchRow = PlayerDetailResponse['recentMatches'][number]

export function buildCandidateTournamentIds(
  realIds: readonly string[],
  preferredId?: string,
  defaultId?: string | null,
  limit = 8,
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const id of [preferredId, defaultId ?? undefined, ...realIds]) {
    const trimmed = id?.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
    if (result.length >= limit) break
  }
  return result
}

function dedupeMatches<T extends MatchSummary>(items: readonly T[]): T[] {
  const seen = new Map<string, T>()
  for (const item of items) {
    const existing = seen.get(item.id)
    if (!existing || (!existing.resultStatus && item.resultStatus)) {
      seen.set(item.id, item)
    }
  }
  return [...seen.values()]
}

function dedupePosts(items: readonly PostSummary[]): PostSummary[] {
  const seen = new Map<string, PostSummary>()
  for (const item of items) {
    if (!seen.has(item.id)) seen.set(item.id, item)
  }
  return [...seen.values()].sort(
    (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0),
  )
}

function matchTimestamp(value: string | null | undefined, fallback: number): number {
  const parsed = value ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

function teamDashboardScore(d: TeamDashboardResponse, preferredTournamentId?: string): number {
  const matchCount = d.upcomingMatches.length + d.recentMatches.length
  const hasOfficialRoster = d.rosterSource === 'OFFICIAL_SNAPSHOT' || d.rosterSource === 'MIXED'
  const hasStats = d.stats.played > 0
  const hasGroup = Boolean(d.team.groupName)
  const preferredBonus =
    preferredTournamentId && d.tournamentId === preferredTournamentId
      ? matchCount > 0 || hasStats
        ? 15
        : 1
      : 0
  return (
    matchCount * 10 +
    (hasStats ? 50 : 0) +
    (hasOfficialRoster ? 20 : 0) +
    (hasGroup ? 5 : 0) +
    (d.posts.length > 0 ? 1 : 0) +
    preferredBonus
  )
}

export function mergeTeamDashboards(
  dashboards: readonly TeamDashboardResponse[],
  preferredTournamentId?: string,
): TeamDashboardResponse {
  if (!dashboards.length) {
    throw new Error('球队档案为空')
  }
  const primary = [...dashboards].sort(
    (a, b) => teamDashboardScore(b, preferredTournamentId) - teamDashboardScore(a, preferredTournamentId),
  )[0]!

  const upcomingMatches = dedupeMatches(dashboards.flatMap((d) => d.upcomingMatches)).sort(
    (a, b) =>
      Number(b.status === 'LIVE') - Number(a.status === 'LIVE') ||
      matchTimestamp(a.scheduledStartAt, Infinity) - matchTimestamp(b.scheduledStartAt, Infinity),
  )
  const recentMatches = dedupeMatches(dashboards.flatMap((d) => d.recentMatches)).sort(
    (a, b) => matchTimestamp(b.scheduledStartAt, 0) - matchTimestamp(a.scheduledStartAt, 0),
  )
  const posts = dedupePosts(dashboards.flatMap((d) => d.posts))

  const honorsSeen = new Set<string>()
  const honors = dashboards.flatMap((d) => d.honors ?? []).filter((item) => {
    const key = `${item.tournamentId}:${item.place}`
    if (honorsSeen.has(key)) return false
    honorsSeen.add(key)
    return true
  })

  return {
    ...primary,
    honors,
    upcomingMatches,
    recentMatches,
    posts,
  }
}

function playerMatchRichness(match: PlayerMatchRow): number {
  return (
    (match.participationConfirmed ? 8 : 0) +
    (match.appearanceRecorded ? 4 : 0) +
    (match.starter !== null ? 2 : 0) +
    (typeof match.minutesPlayed === 'number' && match.minutesPlayed > 0 ? 1 : 0)
  )
}

function playerEntryScore(
  entry: { tournamentId: string; detail: PlayerDetailResponse },
  preferredTournamentId?: string,
): number {
  const { detail, tournamentId } = entry
  const hasOfficialRoster = detail.rosterSource === 'OFFICIAL_SNAPSHOT'
  const confirmed = detail.recentMatches.filter(
    (m) => m.participationConfirmed || m.appearanceRecorded,
  ).length
  const matchCount = detail.recentMatches.length
  const hasStats =
    detail.stats.appearances > 0 ||
    detail.stats.goals > 0 ||
    detail.stats.assists > 0 ||
    detail.stats.minutes > 0
  const preferredBonus =
    preferredTournamentId && tournamentId === preferredTournamentId
      ? confirmed > 0 || hasStats || hasOfficialRoster
        ? 10
        : 1
      : 0
  return (
    (hasOfficialRoster ? 30 : 0) +
    confirmed * 20 +
    (hasStats ? 40 : 0) +
    matchCount * 5 +
    (detail.posts?.length ? 2 : 0) +
    preferredBonus
  )
}

export function mergePlayerDetails(
  entries: readonly { tournamentId: string; detail: PlayerDetailResponse }[],
  preferredTournamentId?: string,
): { tournamentId: string; detail: PlayerDetailResponse } {
  if (!entries.length) {
    throw new Error('球员档案为空')
  }
  const primary = [...entries].sort(
    (a, b) => playerEntryScore(b, preferredTournamentId) - playerEntryScore(a, preferredTournamentId),
  )[0]!

  const byMatchId = new Map<string, PlayerMatchRow>()
  for (const entry of entries) {
    for (const match of entry.detail.recentMatches) {
      const existing = byMatchId.get(match.id)
      if (!existing || playerMatchRichness(match) > playerMatchRichness(existing)) {
        byMatchId.set(match.id, match)
      }
    }
  }
  const recentMatches = [...byMatchId.values()].sort(
    (a, b) => matchTimestamp(b.scheduledStartAt, 0) - matchTimestamp(a.scheduledStartAt, 0),
  )
  const posts = dedupePosts(entries.flatMap((entry) => entry.detail.posts ?? []))

  return {
    tournamentId: primary.tournamentId,
    detail: {
      ...primary.detail,
      recentMatches,
      posts,
    },
  }
}

export function formatPlayerAppearance(match: PlayerMatchRow): string {
  if (!match.participationConfirmed && !match.appearanceRecorded) return ''
  const role = match.starter === true ? '首发' : match.starter === false ? '替补' : '已出场'
  const minutes =
    typeof match.minutesPlayed === 'number' && match.minutesPlayed > 0
      ? ` · ${match.minutesPlayed}'`
      : ''
  return `${role}${minutes}`
}
