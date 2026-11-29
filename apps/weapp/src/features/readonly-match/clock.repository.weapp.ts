import { notifyAcceptedClock, request } from '../product/product.repository'
import type { MatchClockSnapshot } from './clock.logic.weapp'
import type { MatchLivePhase } from './live-status.logic'
export const matchClockRepository = {
  load: (matchId: string) =>
    request<MatchClockSnapshot>(`/public/matches/${encodeURIComponent(matchId)}/clock`, {
      refresh: true,
    }),
  start: (matchId: string, clientActionId: string) =>
    request<MatchClockSnapshot>(`/matches/${encodeURIComponent(matchId)}/start`, {
      method: 'POST',
      data: { clientActionId },
    }).then((clock) => notifyAcceptedClock(matchId, clock)),
  updateLiveState: (
    matchId: string,
    data: {
      clientActionId: string
      phase?: MatchLivePhase
      startedAt?: string
      resetToScheduled?: boolean
      finish?: boolean
      homeScore?: number
      awayScore?: number
      liveStreamUrl?: string | null
    },
  ) =>
    request<MatchClockSnapshot>(`/matches/${encodeURIComponent(matchId)}/live-state`, {
      method: 'POST',
      data,
    }).then((clock) => notifyAcceptedClock(matchId, clock, data)),
}
