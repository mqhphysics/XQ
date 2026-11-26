export type MatchLivePhase = 'FIRST_HALF' | 'HALF_TIME' | 'SECOND_HALF' | 'PENALTY_SHOOTOUT'

export type MatchStatusBadgeTone =
  | 'live'
  | 'halftime'
  | 'scheduled'
  | 'finished'
  | 'postponed'
  | 'cancelled'

export interface MatchStatusBadge {
  label: string
  tone: MatchStatusBadgeTone
  blinking: boolean
}

export function isLivePhase(value: unknown): value is MatchLivePhase {
  return (
    value === 'FIRST_HALF' ||
    value === 'HALF_TIME' ||
    value === 'SECOND_HALF' ||
    value === 'PENALTY_SHOOTOUT'
  )
}

export function resolveMatchStatusBadge(match: {
  status: string
  livePhase?: string | null | undefined
}): MatchStatusBadge {
  if (match.status === 'LIVE') {
    switch (match.livePhase) {
      case 'FIRST_HALF':
        return { label: '上半场', tone: 'live', blinking: true }
      case 'HALF_TIME':
        return { label: '正在中场休息', tone: 'halftime', blinking: false }
      case 'SECOND_HALF':
        return { label: '下半场', tone: 'live', blinking: true }
      case 'PENALTY_SHOOTOUT':
        return { label: '点球大战', tone: 'live', blinking: true }
      default:
        return { label: '进行中', tone: 'live', blinking: true }
    }
  }
  switch (match.status) {
    case 'SCHEDULED':
      return { label: '待开赛', tone: 'scheduled', blinking: false }
    case 'FINISHED':
      return { label: '已结束', tone: 'finished', blinking: false }
    case 'POSTPONED':
      return { label: '已延期', tone: 'postponed', blinking: false }
    case 'CANCELLED':
      return { label: '已取消', tone: 'cancelled', blinking: false }
    default:
      return { label: match.status || '待开赛', tone: 'scheduled', blinking: false }
  }
}

export function normalizeStreamUrlInput(raw: string): string {
  return raw.trim()
}

export function isValidStreamUrl(url?: string | null): boolean {
  if (!url) return false
  const trimmed = url.trim()
  return /^https?:\/\/\S+$/i.test(trimmed)
}

export function canShowMatchStream(match: {
  status: string
  liveStreamUrl?: string | null | undefined
}): boolean {
  if (match.status === 'FINISHED' || match.status === 'CANCELLED') return false
  return isValidStreamUrl(match.liveStreamUrl)
}

export function resolveMatchStreamBadgeLabel(match: {
  status: string
  livePhase?: string | null | undefined
}): string {
  return `直播中 · ${resolveMatchStatusBadge(match).label}`
}
