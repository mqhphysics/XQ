import type { MatchSummary } from '../../features/product/product.types'
export interface NativeScheduleFilter {
  date: string
  team: string
  stage: string
  status: 'all' | 'upcoming' | 'live' | 'finished'
  primaryOnly: boolean
  descending: boolean
}
export const emptyScheduleFilter: NativeScheduleFilter = {
  date: '',
  team: '',
  stage: '',
  status: 'all',
  primaryOnly: false,
  descending: false,
}
export function nativeMatchDate(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) return 'TBD'
  return new Date(Date.parse(value) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}
export function nativeRelativeDay(date: string, today: string) {
  const diff = (Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000
  return diff === -1 ? '昨天' : diff === 0 ? '今天' : diff === 1 ? '明天' : ''
}
export function nativeMatchStage(match: MatchSummary) {
  return (
    match.stageName || match.stageType || (match.roundName?.includes('小组') ? '小组赛' : '淘汰赛')
  )
}
export function tbdMatchStageRank(match: MatchSummary): number {
  const label = `${match.roundName || ''} ${match.title || ''} ${match.stageName || ''}`
  if (/小组|group/i.test(label) || match.stageType === 'GROUP') return 10
  if (/十六强|1\/8决赛/.test(label)) return 20
  if (/八强|1\/4决赛/.test(label)) return 30
  if (/半决赛/.test(label)) return 40
  if (/三四名|季军/.test(label)) return 50
  if (/决赛/.test(label)) return 60
  return 90
}
export function nativeScheduleDayGroups(
  matches: MatchSummary[],
  filter: NativeScheduleFilter,
  today: string,
) {
  const groups = new Map<string, MatchSummary[]>()
  for (const match of matches) {
    const date = nativeMatchDate(match.scheduledStartAt)
    groups.set(date, [...(groups.get(date) || []), match])
  }
  const hasSecondaryFilter = Boolean(
    filter.team || filter.stage || filter.status !== 'all' || filter.primaryOnly,
  )
  if (((!filter.date && !hasSecondaryFilter) || filter.date === today) && !groups.has(today))
    groups.set(today, [])
  return [...groups.entries()].sort(([a], [b]) =>
    a === 'TBD' ? 1 : b === 'TBD' ? -1 : a.localeCompare(b) * (filter.descending ? -1 : 1),
  )
}
const INITIAL_UPCOMING_STATUSES = new Set(['LIVE', 'SCHEDULED', 'CHECK_IN', 'POSTPONED'])
export function nativeInitialScheduleDay(
  groups: ReadonlyArray<readonly [string, ReadonlyArray<MatchSummary>]>,
  today: string,
): string {
  const withLive = groups.find(
    ([day, items]) => day !== 'TBD' && items.some((match) => match.status === 'LIVE'),
  )
  if (withLive) return withLive[0]
  const todayGroup = groups.find(([day]) => day === today)
  if (todayGroup && todayGroup[1].length > 0) return today
  const upcomingDated = groups.find(
    ([day, items]) =>
      day !== 'TBD' &&
      day >= today &&
      items.some((match) => INITIAL_UPCOMING_STATUSES.has(match.status)),
  )
  if (upcomingDated) return upcomingDated[0]
  const anyUnstarted = groups.find(
    ([day, items]) =>
      day !== 'TBD' && items.some((match) => INITIAL_UPCOMING_STATUSES.has(match.status)),
  )
  if (anyUnstarted) return anyUnstarted[0]
  if (todayGroup) return today
  const lastDated = [...groups].reverse().find(([day]) => day !== 'TBD')
  return lastDated?.[0] ?? today
}
export function filterNativeSchedule(
  matches: MatchSummary[],
  filter: NativeScheduleFilter,
  primaryId?: string | null,
) {
  return matches
    .filter((match) => {
      if (filter.date && nativeMatchDate(match.scheduledStartAt) !== filter.date) return false
      const teams = [match.homeTeam?.id, match.awayTeam?.id]
      if (filter.team && !teams.includes(filter.team)) return false
      if (filter.primaryOnly && (!primaryId || !teams.includes(primaryId))) return false
      if (filter.stage && nativeMatchStage(match) !== filter.stage) return false
      if (filter.status === 'finished' && !['FINISHED', 'CONFIRMED'].includes(match.status))
        return false
      if (filter.status === 'live' && match.status !== 'LIVE') return false
      if (
        filter.status === 'upcoming' &&
        !['SCHEDULED', 'CHECK_IN', 'POSTPONED'].includes(match.status)
      )
        return false
      return true
    })
    .sort((a, b) => {
      if (!a.scheduledStartAt && !b.scheduledStartAt) {
        return (
          tbdMatchStageRank(a) - tbdMatchStageRank(b) ||
          String(a.tournamentId).localeCompare(String(b.tournamentId)) ||
          String(a.matchCode || a.id).localeCompare(String(b.matchCode || b.id))
        )
      }
      if (!a.scheduledStartAt) return 1
      if (!b.scheduledStartAt) return -1
      return (
        (Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt)) *
        (filter.descending ? -1 : 1)
      )
    })
}
