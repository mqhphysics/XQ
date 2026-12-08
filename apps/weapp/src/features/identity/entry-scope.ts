import type { ScopedCapability } from '../../../../../packages/contracts/src/product-config'

export function canReportMatch(
  capability: ScopedCapability | undefined,
  organizationId: string,
  match: { id: string; tournamentId: string },
): boolean {
  return (
    capability?.enabled === true &&
    capability.scopes.some(
      (scope) =>
        (scope.type === 'ORGANIZATION' && scope.id === organizationId) ||
        (scope.type === 'TOURNAMENT' && scope.id === match.tournamentId) ||
        (scope.type === 'MATCH' && scope.id === match.id),
    )
  )
}

export function managedTeamIds(capability: ScopedCapability | undefined): string[] {
  return capability?.enabled === true
    ? [
        ...new Set(
          capability.scopes.filter((scope) => scope.type === 'TEAM').map((scope) => scope.id),
        ),
      ]
    : []
}

export async function reporterTournaments<T extends { id: string }>(
  tournaments: T[],
  capability: ScopedCapability,
  organizationId: string,
  readSchedule: () => Promise<{ schedule: Array<{ id: string; tournamentId: string }> }>,
): Promise<T[]> {
  if (!capability.enabled) return []
  if (capability.scopes.some((s) => s.type === 'ORGANIZATION' && s.id === organizationId))
    return tournaments
  const ids = new Set(capability.scopes.filter((s) => s.type === 'TOURNAMENT').map((s) => s.id))
  const matches = new Set(capability.scopes.filter((s) => s.type === 'MATCH').map((s) => s.id))
  if (matches.size) {
    const { schedule } = await readSchedule()
    for (const match of schedule) if (matches.has(match.id)) ids.add(match.tournamentId)
  }
  return tournaments.filter((t) => ids.has(t.id))
}
