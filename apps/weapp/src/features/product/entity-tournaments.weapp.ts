import { productRepository } from './product.repository'
import type { PlayerDetailResponse, TeamDashboardResponse } from './product.types'

export async function loadNativeTeamDashboard(
  teamId: string,
  preferredTournamentId?: string,
): Promise<TeamDashboardResponse> {
  return productRepository.getTeamDashboard(teamId, preferredTournamentId || undefined)
}

export async function loadNativePlayerDetail(
  playerId: string,
  preferredTournamentId?: string,
): Promise<{ tournamentId: string; detail: PlayerDetailResponse }> {
  const detail = await productRepository.getPlayer(playerId, preferredTournamentId || undefined)
  return {
    tournamentId: preferredTournamentId || '',
    detail,
  }
}
