import type { MatchClockDto } from '../../../../../packages/api-client/src/generated'
import type { GetCache } from './get-cache'
import type { PublicScheduleResponse } from './product.types'

export const nativeMatchReportChanged = 'xiaoqiu:native-match-report-changed'

export function updateCachedSchedule(
  cache: GetCache,
  scheduleKey: string,
  matchId: string,
  clock: MatchClockDto,
  score?: { homeScore?: number; awayScore?: number },
) {
  if (clock.phase === 'UNAVAILABLE') return
  const status =
    clock.phase === 'PENDING' ? 'SCHEDULED' : clock.phase === 'FINISHED' ? 'FINISHED' : 'LIVE'
  for (const [key] of cache.entries()) {
    if (key !== scheduleKey && !key.startsWith(scheduleKey + '?')) continue
    const data = cache.read<PublicScheduleResponse>(key)?.data
    if (!data?.schedule.some((match) => match.id === matchId)) continue
    cache.replacePreview(key, {
      ...data,
      schedule: data.schedule.map((match) =>
        match.id === matchId
          ? {
              ...match,
              status,
              livePhase: clock.livePhase ?? null,
              liveStreamUrl: clock.liveStreamUrl ?? null,
              ...(score?.homeScore !== undefined && score.awayScore !== undefined
                ? { homeScore: score.homeScore, awayScore: score.awayScore }
                : {}),
            }
          : match,
      ),
    })
  }
}
