import { campusRepository } from '../campus/campus.repository.h5'
import { realTournaments } from './competition-scope.weapp'
import {
  buildCandidateTournamentIds,
  mergePlayerDetails,
  mergeTeamDashboards,
} from './entity-tournaments.logic'
import { productRepository } from './product.repository'
import type { PlayerDetailResponse, TeamDashboardResponse } from './product.types'

async function candidateTournamentIds(preferredTournamentId?: string): Promise<string[]> {
  try {
    const catalog = await campusRepository.catalog()
    const realIds = realTournaments(catalog).map((t) => t.id)
    return buildCandidateTournamentIds(realIds, preferredTournamentId, catalog.defaultTournamentId)
  } catch {
    return preferredTournamentId ? [preferredTournamentId] : []
  }
}

export async function loadNativeTeamDashboard(
  teamId: string,
  preferredTournamentId?: string,
): Promise<TeamDashboardResponse> {
  const candidates = await candidateTournamentIds(preferredTournamentId)
  if (!candidates.length) {
    return productRepository.getTeamDashboard(teamId, preferredTournamentId || undefined)
  }
  const results = await Promise.allSettled(
    candidates.map((id) => productRepository.getTeamDashboard(teamId, id)),
  )
  const fulfilled = results
    .filter((item): item is PromiseFulfilledResult<TeamDashboardResponse> => item.status === 'fulfilled')
    .map((item) => item.value)
  if (!fulfilled.length) {
    const rejected = results.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    throw rejected?.reason instanceof Error ? rejected.reason : new Error('档案读取失败')
  }
  return mergeTeamDashboards(fulfilled, preferredTournamentId)
}

export async function loadNativePlayerDetail(
  playerId: string,
  preferredTournamentId?: string,
): Promise<{ tournamentId: string; detail: PlayerDetailResponse }> {
  const candidates = await candidateTournamentIds(preferredTournamentId)
  if (!candidates.length) {
    const detail = await productRepository.getPlayer(playerId, preferredTournamentId || undefined)
    return { tournamentId: preferredTournamentId || '', detail }
  }
  const results = await Promise.allSettled(
    candidates.map(async (id) => ({
      tournamentId: id,
      detail: await productRepository.getPlayer(playerId, id),
    })),
  )
  const fulfilled = results
    .filter(
      (
        item,
      ): item is PromiseFulfilledResult<{ tournamentId: string; detail: PlayerDetailResponse }> =>
        item.status === 'fulfilled',
    )
    .map((item) => item.value)
  if (!fulfilled.length) {
    const rejected = results.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    throw rejected?.reason instanceof Error ? rejected.reason : new Error('档案读取失败')
  }
  return mergePlayerDetails(fulfilled, preferredTournamentId)
}
