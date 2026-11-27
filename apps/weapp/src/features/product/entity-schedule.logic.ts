import { knockoutRoundLabel } from '@xiaoqiu/contracts'
import type { MatchSummary } from './product.types'
import { leagueDate } from './league-time.ts'

const UNSTARTED_OR_LIVE = new Set(['LIVE', 'SCHEDULED', 'CHECK_IN', 'POSTPONED'])
const pad2 = (n: number) => String(n).padStart(2, '0')

const LIVE_PHASE_LABELS: Record<string, string> = {
  FIRST_HALF: '上半场',
  HALF_TIME: '中场',
  SECOND_HALF: '下半场',
  PENALTY_SHOOTOUT: '点球',
}

export function entityMatchDate(value: string | null): string {
  const d = leagueDate(value)
  if (!d) return 'TBD'
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

export function entityMatchMonth(value: string | null): string {
  const day = entityMatchDate(value)
  return day === 'TBD' ? 'TBD' : day.slice(0, 7)
}

export function formatEntityMonthTitle(month: string): string {
  if (month === 'TBD' || !/^\d{4}-\d{2}$/.test(month)) return '日期待定'
  const [year, m] = month.split('-')
  return `${year}年${m}月`
}

export function formatEntityRowDateTime(value: string | null): string {
  const d = leagueDate(value)
  if (!d) return '时间待定'
  return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

function compactCupName(match: MatchSummary): string {
  if (match.cupName?.trim()) return match.cupName.trim()
  const explicit = match.tournamentName?.trim() || ''
  if (explicit) {
    return explicit
      .split('·')[0]!
      .replace(/（[男女]足）$/, '')
      .replace(/^\d{4}\s*/, '')
      .trim()
  }
  return match.title.match(/[\u4e00-\u9fa5]{2,6}杯/)?.[0] || ''
}

function compactGroupCode(match: MatchSummary): string {
  const source = `${match.roundName || ''} ${match.title || ''} ${match.stageName || ''}`
  const rawGroup =
    match.groupName ||
    match.homeTeam?.groupName ||
    source.match(/小组(?:赛)?\s*([A-Z])(?:组)?/i)?.[1] ||
    ''
  return rawGroup
    .replace(/^(?:小组|group)\s*/i, '')
    .replace(/组$/, '')
    .trim()
}

function compactRoundLabel(match: MatchSummary, fallbackRound?: string): string {
  const source = `${match.roundName || ''} ${match.title || ''} ${match.stageName || ''}`
  const ko = knockoutRoundLabel(match)
  if (ko) return ko.replace(/^(?:男足|女足)\s*/, '')
  const explicitRound = source.match(/第\s*(\d+|[一二三四五六七八九十]+)\s*轮/)?.[1]
  const fallbackNum = fallbackRound?.match(/第\s*(\d+|[一二三四五六七八九十]+)\s*轮/)?.[1]
  const round = explicitRound || fallbackNum
  const group = compactGroupCode(match)
  if (group) return `${group}组${round ? `第${round}轮` : ''}`
  if (/小组|group/i.test(source)) return round ? `小组第${round}轮` : '小组赛'
  if (round) return `第${round}轮`
  return match.stageName?.trim() || ''
}

export function inferFallbackEntityRounds<T extends MatchSummary>(
  matches: readonly T[],
): Record<string, string> {
  const result: Record<string, string> = {}
  const buckets = new Map<string, T[]>()
  for (const match of matches) {
    if (match.stageType === 'KNOCKOUT' || knockoutRoundLabel(match)) continue
    const source = `${match.roundName || ''} ${match.title || ''} ${match.stageName || ''}`
    if (/第\s*(?:\d+|[一二三四五六七八九十]+)\s*轮/.test(source)) continue
    const group = compactGroupCode(match)
    if (!group) continue
    const key = `${match.tournamentId}::${group.toUpperCase()}`
    const list = buckets.get(key) ?? []
    list.push(match)
    buckets.set(key, list)
  }
  for (const list of buckets.values()) {
    const ordered = [...list].sort((a, b) => kickoffMs(a) - kickoffMs(b) || a.id.localeCompare(b.id))
    let round = 0
    let lastDay = ''
    for (const match of ordered) {
      const day = entityMatchDate(match.scheduledStartAt)
      if (!round || day !== lastDay) {
        round += 1
        lastDay = day
      }
      result[match.id] = `第${round}轮`
    }
  }
  return result
}

export function formatEntityRowSubMeta(match: MatchSummary, fallbackRound?: string): string {
  const d = leagueDate(match.scheduledStartAt)
  const weekday = d ? `周${'日一二三四五六'[d.getUTCDay()]}` : ''
  const cup = compactCupName(match)
  const round = compactRoundLabel(match, fallbackRound)
  const live = match.status === 'LIVE' && match.livePhase ? (LIVE_PHASE_LABELS[match.livePhase] ?? '') : ''
  return [weekday, cup, round, live].filter(Boolean).join(' ')
}

export function compactAppearanceTag(label: string | undefined): string {
  if (!label) return ''
  return label.replace(/\s*·\s*/g, '').trim()
}

function kickoffMs(match: Pick<MatchSummary, 'scheduledStartAt'>): number {
  if (!match.scheduledStartAt) return Infinity
  const parsed = Date.parse(match.scheduledStartAt)
  return Number.isFinite(parsed) ? parsed : Infinity
}

export interface EntityScheduleGroup<T extends MatchSummary = MatchSummary> {
  month: string
  title: string
  matches: T[]
}

export interface GroupedEntitySchedule<T extends MatchSummary = MatchSummary> {
  groups: EntityScheduleGroup<T>[]
  initialFocusMonth: string | null
  initialFocusMatchId: string | null
  focusMonthIndex: number
  focusMatchIndexInMonth: number
  hasUnstarted: boolean
  inferredRounds: Record<string, string>
}

export function groupEntitySchedule<T extends MatchSummary>(
  matches: readonly T[],
  today: string,
): GroupedEntitySchedule<T> {
  const unique = new Map<string, T>()
  for (const match of matches) {
    const existing = unique.get(match.id)
    if (!existing || (!existing.resultStatus && match.resultStatus)) {
      unique.set(match.id, match)
    }
  }
  const sorted = [...unique.values()].sort(
    (a, b) => kickoffMs(a) - kickoffMs(b) || a.id.localeCompare(b.id),
  )
  const inferredRounds = inferFallbackEntityRounds(sorted)

  const byMonth = new Map<string, T[]>()
  for (const match of sorted) {
    const month = entityMatchMonth(match.scheduledStartAt)
    const bucket = byMonth.get(month) ?? []
    bucket.push(match)
    byMonth.set(month, bucket)
  }

  const groups: EntityScheduleGroup<T>[] = [...byMonth.entries()]
    .sort(([a], [b]) => (a === 'TBD' ? 1 : b === 'TBD' ? -1 : a.localeCompare(b)))
    .map(([month, list]) => ({
      month,
      title: formatEntityMonthTitle(month),
      matches: list,
    }))

  if (!groups.length) {
    return {
      groups: [],
      initialFocusMonth: null,
      initialFocusMatchId: null,
      focusMonthIndex: -1,
      focusMatchIndexInMonth: -1,
      hasUnstarted: false,
      inferredRounds: {},
    }
  }

  const findMatch = (predicate: (m: T) => boolean): { group: EntityScheduleGroup<T>; match: T } | null => {
    for (const group of groups) {
      const match = group.matches.find(predicate)
      if (match) return { group, match }
    }
    return null
  }

  const liveHit = findMatch((m) => m.status === 'LIVE')
  const upcomingDatedHit = findMatch(
    (m) => entityMatchDate(m.scheduledStartAt) !== 'TBD' && entityMatchDate(m.scheduledStartAt) >= today && UNSTARTED_OR_LIVE.has(m.status),
  )
  const anyUnstartedHit = findMatch((m) => UNSTARTED_OR_LIVE.has(m.status))

  const datedGroups = groups.filter((g) => g.month !== 'TBD')
  const fallbackGroup = datedGroups.at(-1) ?? groups[0]!
  const fallbackMatch = fallbackGroup.matches[0] ?? null

  const hit = liveHit ?? upcomingDatedHit ?? anyUnstartedHit
  const targetGroup = hit ? hit.group : fallbackGroup
  const targetMatch = hit ? hit.match : fallbackMatch
  const focusMonthIndex = groups.findIndex((g) => g.month === targetGroup.month)
  const focusMatchIndexInMonth = targetMatch
    ? targetGroup.matches.findIndex((m) => m.id === targetMatch.id)
    : 0

  return {
    groups,
    initialFocusMonth: targetGroup.month,
    initialFocusMatchId: targetMatch?.id ?? null,
    focusMonthIndex,
    focusMatchIndexInMonth,
    hasUnstarted: Boolean(liveHit || upcomingDatedHit || anyUnstartedHit),
    inferredRounds,
  }
}

export type EntityScorePillTone = 'win' | 'draw' | 'loss' | 'live' | 'upcoming' | 'warning' | 'neutral'

export interface EntityScorePill {
  label: string
  penaltyText: string | null
  tone: EntityScorePillTone
}

export function resolveEntityScorePill(
  match: MatchSummary,
  perspectiveTeamIds: readonly string[],
): EntityScorePill {
  let side: 'HOME' | 'AWAY' | null = null
  for (const tid of perspectiveTeamIds) {
    if (!tid) continue
    const isHome = match.homeTeam?.id === tid
    const isAway = match.awayTeam?.id === tid
    if (isHome && !isAway) {
      side = 'HOME'
      break
    }
    if (isAway && !isHome) {
      side = 'AWAY'
      break
    }
  }

  const scored = match.homeScore !== null && match.awayScore !== null
  const hasPenalty = match.homePenaltyScore !== null && match.awayPenaltyScore !== null
  const penaltyText = hasPenalty ? `点 ${match.homePenaltyScore}-${match.awayPenaltyScore}` : null

  if (match.status === 'LIVE') {
    return {
      label: scored ? `${match.homeScore}-${match.awayScore}` : '直播',
      penaltyText,
      tone: 'live',
    }
  }

  if (match.status === 'POSTPONED' || match.status === 'CANCELLED' || match.status === 'ABANDONED') {
    return {
      label: match.status === 'POSTPONED' ? '延期' : match.status === 'CANCELLED' ? '取消' : '中止',
      penaltyText: null,
      tone: 'warning',
    }
  }

  if (match.status === 'FINISHED' || match.status === 'CONFIRMED') {
    if (!scored) {
      return { label: '完赛', penaltyText: null, tone: 'neutral' }
    }
    const label = `${match.homeScore}-${match.awayScore}`
    if (!side) {
      return { label, penaltyText, tone: 'neutral' }
    }
    const myScore = side === 'HOME' ? match.homeScore! : match.awayScore!
    const oppScore = side === 'HOME' ? match.awayScore! : match.homeScore!
    if (myScore > oppScore) return { label, penaltyText, tone: 'win' }
    if (myScore < oppScore) return { label, penaltyText, tone: 'loss' }
    if (hasPenalty && match.homePenaltyScore !== match.awayPenaltyScore) {
      const myPen = side === 'HOME' ? match.homePenaltyScore! : match.awayPenaltyScore!
      const oppPen = side === 'HOME' ? match.awayPenaltyScore! : match.homePenaltyScore!
      return { label, penaltyText, tone: myPen > oppPen ? 'win' : 'loss' }
    }
    return { label, penaltyText, tone: 'draw' }
  }

  return {
    label: 'VS',
    penaltyText: null,
    tone: 'upcoming',
  }
}
