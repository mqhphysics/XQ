export interface GroupRoundCandidate {
  id: string
  tournamentId: string
  matchCode: string
  title: string
  scheduledStartAt: Date | null
  sortOrder?: number | null
  homeTeamId: string | null
  awayTeamId: string | null
  stage?: { id?: string; name?: string | null; type: string } | null
  group?: { id?: string; name: string } | null
  round?: { id?: string; name: string; roundNumber?: number } | null
}

function explicitRoundNumber(source: string): number | null {
  const matched = source.match(/第\s*(\d+)\s*轮/)?.[1]
  if (!matched) return null
  const value = Number(matched)
  return Number.isInteger(value) && value > 0 ? value : null
}

export function inferGroupRoundNames(
  matches: readonly GroupRoundCandidate[],
): Map<string, string> {
  const inferred = new Map<string, string>()
  const buckets = new Map<string, GroupRoundCandidate[]>()

  for (const match of matches) {
    const rawRound = match.round?.name?.trim() ?? ''
    const stageName = match.stage?.name?.trim() ?? ''
    if (rawRound && rawRound !== '小组赛' && rawRound !== stageName) continue
    if (match.stage?.type === 'KNOCKOUT') continue
    if (explicitRoundNumber(match.title)) continue
    const groupKey = match.group?.id ?? match.group?.name?.trim()
    if (!groupKey) continue
    const key = `${match.tournamentId}:${groupKey}`
    const list = buckets.get(key) ?? []
    list.push(match)
    buckets.set(key, list)
  }

  for (const bucket of buckets.values()) {
    const teamRounds = new Map<string, number>()
    const ordered = [...bucket].sort(
      (a, b) =>
        (a.scheduledStartAt?.getTime() ?? Number.MAX_SAFE_INTEGER) -
          (b.scheduledStartAt?.getTime() ?? Number.MAX_SAFE_INTEGER) ||
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.matchCode.localeCompare(b.matchCode),
    )
    for (const match of ordered) {
      if (!match.homeTeamId || !match.awayTeamId) continue
      const nextRound = Math.max(
        (teamRounds.get(match.homeTeamId) ?? 0) + 1,
        (teamRounds.get(match.awayTeamId) ?? 0) + 1,
      )
      teamRounds.set(match.homeTeamId, nextRound)
      teamRounds.set(match.awayTeamId, nextRound)
      inferred.set(match.id, `第${nextRound}轮`)
    }
  }

  return inferred
}
