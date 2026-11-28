import { LIVE_CLOCK_PHASES, type LiveClockPhase, type MatchClockDto } from './match-clock.dto'
import type { AuthenticatedSession } from '../auth/auth.service'

export const AUTO_START_GRACE_MS = 10 * 60000
export const AUTO_START_OFFSET_MS = 5 * 60000
export const MANUAL_START_HOLD = 'WAITING_START'
export type ClockMatch = {
  id: string
  organizationId: string
  tournamentId: string
  status: string
  scheduledStartAt: Date | null
  actualStartedAt: Date | null
  actualEndedAt: Date | null
  livePhase?: string | null
  livePhaseChangedAt?: Date | null
  liveStreamUrl?: string | null
}

function isLiveClockPhase(value: string | null | undefined): value is LiveClockPhase {
  return !!value && (LIVE_CLOCK_PHASES as readonly string[]).includes(value)
}

export function clockAdministrator(
  session: AuthenticatedSession | null | undefined,
  match: ClockMatch,
) {
  return (
    session?.organizationId === match.organizationId &&
    session.user.roles.some(
      (role) =>
        (role.role === 'PLATFORM_ADMIN' && role.scopeType === 'PLATFORM') ||
        (role.role === 'ORGANIZATION_ADMIN' &&
          role.scopeType === 'ORGANIZATION' &&
          role.scopeId.toLowerCase() === match.organizationId) ||
        (role.role === 'TOURNAMENT_ADMIN' &&
          role.scopeType === 'TOURNAMENT' &&
          role.scopeId.toLowerCase() === match.tournamentId),
    )
  )
}

export function clockScopedReporter(
  session: AuthenticatedSession | null | undefined,
  match: ClockMatch,
) {
  if (!session || session.organizationId !== match.organizationId) return false
  if (clockAdministrator(session, match)) return true
  return session.user.roles.some(
    (role) =>
      role.role === 'MATCH_REPORTER' &&
      ((role.scopeType === 'MATCH' && role.scopeId.toLowerCase() === match.id) ||
        (role.scopeType === 'TOURNAMENT' && role.scopeId.toLowerCase() === match.tournamentId)),
  )
}

export function clockStartPermission(
  session: AuthenticatedSession | null | undefined,
  match: ClockMatch,
  now: number,
) {
  if (
    !session ||
    session.organizationId !== match.organizationId ||
    !['SCHEDULED', 'LIVE'].includes(match.status)
  )
    return false
  if (clockAdministrator(session, match)) return true
  if (!clockScopedReporter(session, match)) return false
  return (
    match.status === 'LIVE' ||
    (!!match.scheduledStartAt && now >= match.scheduledStartAt.getTime() - 30 * 60000)
  )
}

export function clockStreamPermission(
  session: AuthenticatedSession | null | undefined,
  match: ClockMatch,
) {
  if (
    !session ||
    session.organizationId !== match.organizationId ||
    !['SCHEDULED', 'LIVE'].includes(match.status)
  )
    return false
  return clockScopedReporter(session, match)
}

export function matchClockView(
  match: ClockMatch,
  rules: unknown,
  now = Date.now(),
  permitted = false,
  streamPermitted = permitted,
): MatchClockDto {
  const config = (
    rules as {
      match?: { periods?: number; periodMinutes?: number; intervalMinutes?: number }
    } | null
  )?.match
  const periodMinutes = config?.periodMinutes ?? 45,
    periods = config?.periods ?? 2,
    intervalMinutes = config?.intervalMinutes ?? (periodMinutes <= 20 ? 10 : 20)
  const planned = match.scheduledStartAt?.getTime() ?? null
  const autoStartsAt =
    planned === null || match.livePhase === MANUAL_START_HOLD ? null : planned + AUTO_START_GRACE_MS
  const manualLivePhase = isLiveClockPhase(match.livePhase) ? match.livePhase : null
  const unavailable = ['DRAFT', 'POSTPONED', 'CANCELLED'].includes(match.status)
  const endedByMatch = Boolean(match.actualEndedAt) || match.status === 'FINISHED'

  let started =
    match.actualStartedAt?.getTime() ??
    (autoStartsAt !== null && now >= autoStartsAt ? planned! + AUTO_START_OFFSET_MS : null)
  if (started === null && manualLivePhase && !unavailable && !endedByMatch) {
    started = match.livePhaseChangedAt?.getTime() ?? now
  }

  const startSource =
    match.actualStartedAt || manualLivePhase ? 'MANUAL' : started !== null ? 'AUTO' : 'PENDING'
  const basis = started ?? (planned === null ? null : planned + AUTO_START_OFFSET_MS)
  const period = periodMinutes * 60000,
    interval = intervalMinutes * 60000
  const end = basis === null ? null : basis + periods * period + Math.max(0, periods - 1) * interval
  const firstEnd = periods > 1 && basis !== null ? basis + period : null
  const secondStart = firstEnd === null ? null : firstEnd + interval
  const activeManualPhase = !unavailable && !endedByMatch ? manualLivePhase : null
  const ended =
    match.actualEndedAt?.getTime() ??
    (endedByMatch
      ? (end ?? now)
      : started !== null && !activeManualPhase && end !== null && now >= end
        ? end
        : null)

  let phase: MatchClockDto['phase'] = unavailable
    ? 'UNAVAILABLE'
    : ended !== null
      ? 'FINISHED'
      : activeManualPhase
        ? activeManualPhase
        : started === null
          ? 'PENDING'
          : 'FIRST_HALF'

  let playing = 0,
    phaseElapsed = 0
  if (activeManualPhase && !unavailable && ended === null) {
    const changedAt = match.livePhaseChangedAt?.getTime() ?? started ?? now
    if (activeManualPhase === 'FIRST_HALF') {
      const elapsed = Math.max(0, now - (started ?? changedAt))
      playing = elapsed
      phaseElapsed = elapsed
    } else if (activeManualPhase === 'HALF_TIME') {
      playing = period
      phaseElapsed = Math.max(0, now - changedAt)
    } else if (activeManualPhase === 'SECOND_HALF') {
      const elapsed = Math.max(0, now - changedAt)
      playing = period + elapsed
      phaseElapsed = elapsed
    } else {
      playing = periods * period
      phaseElapsed = Math.max(0, now - changedAt)
    }
  } else if (started !== null) {
    let remaining = Math.max(0, Math.min(now, ended ?? now) - started)
    for (let index = 0; index < periods; index++) {
      const used = Math.min(period, remaining)
      playing += used
      phaseElapsed = used
      if (remaining < period) {
        if (phase !== 'UNAVAILABLE' && phase !== 'FINISHED')
          phase = index === 0 ? 'FIRST_HALF' : 'SECOND_HALF'
        break
      }
      remaining -= period
      if (index < periods - 1) {
        if (remaining < interval) {
          phaseElapsed = remaining
          if (phase !== 'UNAVAILABLE' && phase !== 'FINISHED') phase = 'HALF_TIME'
          break
        }
        remaining -= interval
      }
    }
  }
  const iso = (value: number | null) => (value === null ? null : new Date(value).toISOString())
  const activeMatchWindow = !unavailable && !endedByMatch && phase !== 'FINISHED'
  return {
    serverNow: new Date(now).toISOString(),
    scheduledStartAt: iso(planned),
    autoStartsAt: iso(autoStartsAt),
    startedAt: iso(started),
    startSource,
    phase,
    livePhase: activeManualPhase,
    livePhaseChangedAt: activeManualPhase ? iso(match.livePhaseChangedAt?.getTime() ?? null) : null,
    liveStreamUrl: !unavailable && !endedByMatch ? (match.liveStreamUrl ?? null) : null,
    periodMinutes,
    intervalMinutes,
    periods,
    elapsedSeconds: Math.floor(playing / 1000),
    phaseElapsedSeconds: Math.floor(phaseElapsed / 1000),
    expectedEndAt: iso(end),
    halfTimeStartsAt: iso(firstEnd),
    secondHalfStartsAt: iso(secondStart),
    endedAt: iso(ended),
    canStart: permitted && activeMatchWindow && startSource !== 'MANUAL',
    canManageLive: permitted && activeMatchWindow,
    canEditStream: streamPermitted && activeMatchWindow,
  }
}
