export type ReporterMatchState = {
  status: string
  scheduledStartAt: string | null
  homeScore: number | null
  awayScore: number | null
  recordingComplete?: boolean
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
  if (kind === 'pending' && match.homeScore !== null && match.awayScore !== null)
    return '已结束 · 待补事件'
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

export function sortReporterMatches<T extends ReporterMatchState>(matches: T[]) {
  const rank = { live: 0, pending: 1, upcoming: 2, recorded: 3, inactive: 4 }
  const isTbd = (m: ReporterMatchState) =>
    (m.homeTeam !== undefined || m.awayTeam !== undefined) && (!m.homeTeam || !m.awayTeam)
  return [...matches].sort((a, b) => {
    const tbdDiff = Number(isTbd(a)) - Number(isTbd(b))
    if (tbdDiff) return tbdDiff
    const type = reporterMatchKind(a),
      other = reporterMatchKind(b),
      group = rank[type] - rank[other]
    if (group) return group
    if (!a.scheduledStartAt) return b.scheduledStartAt ? 1 : 0
    if (!b.scheduledStartAt) return -1
    return (
      (Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt)) *
      (type === 'pending' || type === 'recorded' ? -1 : 1)
    )
  })
}
