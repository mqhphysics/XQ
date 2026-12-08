import { campusRepository, type Catalog } from '../campus/campus.repository.h5'
import { peekNativeProduct, productRepository } from './product.repository'
import type { PlayerDetailResponse } from './product.types'
import { readSession } from './session'
export function realTournaments(catalog: Catalog) {
  const seasons = new Set(
    catalog.seasons.filter((season) => !season.isDemo).map((season) => season.id),
  )
  return catalog.tournaments.filter((t) => seasons.has(t.seasonId) && t.status !== 'DRAFT')
}
function viewerCandidates(catalog: Catalog) {
  const available = realTournaments(catalog)
  const current = available.find((t) => t.id === catalog.defaultTournamentId)
  const cupName = catalog.competitions.find(
    (item) => item.id === current?.competitionDefinitionId,
  )?.cupName
  const scope =
    current && cupName
      ? available.filter(
          (t) =>
            t.seasonId === current.seasonId &&
            catalog.competitions.some(
              (item) => item.id === t.competitionDefinitionId && item.cupName === cupName,
            ),
        )
      : available
  const women = scope.filter((t) =>
    /WOMEN|FEMALE|女/i.test(
      catalog.competitions.find((c) => c.id === t.competitionDefinitionId)?.gender || '',
    ),
  )
  const men = scope.find((t) =>
    /^(?:MEN|MALE)$|男/i.test(
      catalog.competitions.find((c) => c.id === t.competitionDefinitionId)?.gender || '',
    ),
  )
  return { women, fallback: current?.id || men?.id || available[0]?.id || '' }
}

function onOfficialRoster(player: PlayerDetailResponse, tournamentName: string) {
  return player.rosterSource === 'OFFICIAL_SNAPSHOT' && player.tournamentName === tournamentName
}

export function peekViewerDataTournament(): string | undefined {
  const catalog = peekNativeProduct<Catalog>('/public/competition-catalog')
  if (!catalog) return
  const { women, fallback } = viewerCandidates(catalog)
  const playerId = readSession()?.user.linkedPlayer?.id
  if (playerId) {
    for (const tournament of women) {
      const player = peekNativeProduct<PlayerDetailResponse>(
        `/public/players/${encodeURIComponent(playerId)}?tournamentId=${encodeURIComponent(tournament.id)}`,
      )
      if (!player) return
      if (onOfficialRoster(player, tournament.name)) return tournament.id
    }
  }
  return fallback
}

export async function viewerDataTournament() {
  const { women, fallback } = viewerCandidates(await campusRepository.catalog())
  const playerId = readSession()?.user.linkedPlayer?.id
  if (playerId) {
    for (const tournament of women) {
      const player = await productRepository.getPlayer(playerId, tournament.id)
      if (onOfficialRoster(player, tournament.name)) return tournament.id
    }
  }
  return fallback
}
