export const firstPublicKickoff = {
  where: { status: { not: 'DRAFT' }, scheduledStartAt: { not: null } },
  orderBy: { scheduledStartAt: 'asc' },
  select: { scheduledStartAt: true },
  take: 1,
} as const

export function newestTournaments<
  T extends { id: string; name: string; createdAt: Date; season: { startsOn: Date | null } },
>(tournaments: T[], firstKickoff: (tournament: T) => Date | null | undefined) {
  const time = (row: T) =>
    (firstKickoff(row) ?? row.season?.startsOn ?? row.createdAt)?.getTime() ?? 0
  return [...tournaments].sort(
    (a, b) =>
      time(b) - time(a) || a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id),
  )
}
