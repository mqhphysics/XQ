import { productRepository, request } from '../product/product.repository'
import { campusRepository } from '../campus/campus.repository.h5'
import { focusFinished, focusPending, selectFocusCards } from '@xiaoqiu/contracts'
import {
  nativeFocusMatches,
  nativeFocusTournaments,
} from '../../pages/index/home-display.logic.weapp'
import type { FocusMatchesDto, MatchInterestDto } from '../../../../../packages/api-client/src'

/** The server returns a ranked, account-scoped shortlist using the official result projection. */
export async function loadNativeFocusPool(tournamentId: string) {
  const data = await request<FocusMatchesDto>(
    `/public/focus-matches?tournamentId=${encodeURIComponent(tournamentId)}`,
  )
  const ranked = selectFocusCards(data.items)
  if (
    ranked.some((match) => focusFinished(match.status)) &&
    ranked.some((match) => focusPending(match.status))
  )
    return ranked
  // Older servers may omit an entire status group from their ranked shortlist.
  try {
    const [catalog, schedule] = await Promise.all([
      campusRepository.catalog(),
      productRepository.getPublicSchedule(),
    ])
    const related = new Map(nativeFocusTournaments(catalog, tournamentId).map((c) => [c.id, c]))
    const pool = schedule.schedule
      .filter((match) => related.has(match.tournamentId))
      .map((match) => {
        const comp = related.get(match.tournamentId)!
        return {
          ...match,
          focusGender: comp.gender,
          focusCupName: comp.cupName,
        }
      })
    const fallback = nativeFocusMatches(pool)
    return fallback.length ? fallback : ranked
  } catch {
    return ranked
  }
}
export function recordNativeMatchInterest(matchId: string) {
  return request<MatchInterestDto>(`/matches/${encodeURIComponent(matchId)}/interest`, {
    method: 'PUT',
  })
}
