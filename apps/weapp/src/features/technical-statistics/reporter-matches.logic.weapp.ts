export type ReporterMatchState = {
  status: string
  scheduledStartAt: string | null
  homeScore: number | null
  awayScore: number | null
  recordingComplete?: boolean
  pendingReason?: string | null | undefined
  homeTeam?: { id?: string; shortName?: string; name: string } | null
  awayTeam?: { id?: string; shortName?: string; name: string } | null
}
export function reporterMatchKind(match: ReporterMatchState) {
  if (match.status === 'LIVE') return 'live'
  if (['FINISHED', 'CONFIRMED'].includes(match.status))
    return match.homeScore !== null && match.awayScore !== null && match.recordingComplete === true
      ? 'recorded'
      : 'pending'
  if (['SCHEDULED', 'CHECK_IN', 'POSTPONED'].includes(match.status)) return 'upcoming'
  return 'inactive'
}
export function reporterMatchLabel(match: ReporterMatchState) {
  const kind = reporterMatchKind(match)
  if (kind === 'pending' && match.pendingReason) return match.pendingReason
  if (kind === 'pending' && match.homeScore !== null && match.awayScore !== null)
    return '已结束 · 已有比分'
  return {
    live: '进行中',
    pending: '已结束 · 待录入',
    upcoming: match.status === 'POSTPONED' ? '已延期' : '未开始',
    recorded: '已录入',
    inactive: '已取消',
  }[kind]
}
export function filterReporterMatches<
  T extends ReporterMatchState & {
    homeTeam?: { shortName?: string; name: string } | null
    awayTeam?: { shortName?: string; name: string } | null
  },
>(matches: T[], query: string, pendingOnly: boolean) {
  const keyword = query.trim().toLowerCase()
  return matches.filter((match) => {
    if (pendingOnly) {
      const kind = reporterMatchKind(match)
      if (kind !== 'live' && kind !== 'pending') return false
    }
    if (!keyword) return true
    const home = `${match.homeTeam?.shortName || ''} ${match.homeTeam?.name || ''}`.toLowerCase()
    const away = `${match.awayTeam?.shortName || ''} ${match.awayTeam?.name || ''}`.toLowerCase()
    return home.includes(keyword) || away.includes(keyword)
  })
}

export const COMBINED_ONGOING_TOURNAMENT_ID = '__ongoing__'

export type ReporterTournamentCandidate = {
  id: string
  seasonId: string
  competitionDefinitionId: string
  name: string
  status: string
}

export type ReporterCatalogSource = {
  defaultTournamentId?: string | null
  competitions: Array<{ id: string; cupName: string; gender?: string }>
  tournaments: ReporterTournamentCandidate[]
}

export function selectOngoingReporterTournaments<T extends ReporterTournamentCandidate>(
  catalog: {
    defaultTournamentId?: string | null
    competitions: Array<{ id: string; cupName: string }>
  },
  authorized: readonly T[],
): T[] {
  const pool = authorized.filter((t) => t.status === 'PUBLISHED')
  if (!pool.length) return []
  const anchor = pool.find((t) => t.id === catalog.defaultTournamentId) ?? pool[0]!
  const anchorCup = catalog.competitions.find(
    (c) => c.id === anchor.competitionDefinitionId,
  )?.cupName
  if (anchorCup) {
    const siblings = pool.filter(
      (t) =>
        t.seasonId === anchor.seasonId &&
        catalog.competitions.some(
          (c) => c.id === t.competitionDefinitionId && c.cupName === anchorCup,
        ),
    )
    return siblings
  }
  return [anchor]
}

export function reporterTournamentTag(tournamentName: string, multipleCups: boolean): string {
  const genderMatch = tournamentName.match(/（(男足|女足)）/)?.[1] || ''
  if (!multipleCups) return genderMatch
  const cup = tournamentName
    .split('·')[0]!
    .replace(/（[男女]足）$/, '')
    .replace(/^\d{4}\s*/, '')
    .trim()
    .slice(0, 3)
  return `${cup}${genderMatch}`.trim()
}

export function sortReporterMatches<T extends ReporterMatchState>(matches: T[], now = Date.now()) {
  return [...matches].sort((a, b) => {
    const liveFirst = Number(b.status === 'LIVE') - Number(a.status === 'LIVE')
    if (liveFirst) return liveFirst
    const left = Date.parse(a.scheduledStartAt ?? '')
    const right = Date.parse(b.scheduledStartAt ?? '')
    if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0
    if (!Number.isFinite(right)) return -1
    return Math.abs(left - now) - Math.abs(right - now) || right - left
  })
}

export function combineReporterResults<T extends ReporterMatchState>(
  targets: readonly { name: string }[],
  results: readonly PromiseSettledResult<T[]>[],
) {
  const matches: T[] = []
  const failures: string[] = []
  for (const [index, result] of results.entries()) {
    if (result.status === 'fulfilled') matches.push(...result.value)
    else {
      const reason = result.reason instanceof Error ? result.reason.message : '赛程读取失败'
      failures.push(`${targets[index]!.name}：${reason}`)
    }
  }
  return { matches: sortReporterMatches(matches), error: failures.join('；') }
}
