import type { CompetitionDataResponse } from '../../features/product/product.types.ts'
import { knockoutRounds } from '../../pages/data-center/knockout-display.logic.ts'
import { cupPreview, cupQualifyingPlaces } from './cup-preview.logic.ts'

export function hasReachedKnockout(data: CompetitionDataResponse) {
  const knockout = data.bracket.flatMap((round) => round.matches)
  const officialScore = (match: CompetitionDataResponse['schedule'][number]) =>
    ['FINISHED', 'CONFIRMED'].includes(match.status) &&
    match.homeScore !== null &&
    match.awayScore !== null &&
    (match.resultStatus === 'CONFIRMED' || (!match.resultStatus && data.resultsMode !== 'OFFICIAL'))
  if (
    knockout.some(
      (match) =>
        match.homeTeam && match.awayTeam && (match.status === 'LIVE' || officialScore(match)),
    )
  )
    return true

  const groups = data.groups
  const groupMatches = data.schedule.filter((match) =>
    match.stageType
      ? match.stageType === 'GROUP'
      : Boolean(match.groupName) || /小组/.test(match.stageName ?? match.title),
  )
  if (!groups.length) return !groupMatches.length && knockout.some((m) => m.homeTeam || m.awayTeam)

  const qualified = new Set<string>()
  const places = cupQualifyingPlaces(data)
  let completed = 0
  for (const group of groups) {
    const entrants = new Set(group.standings.map((row) => row.teamId))
    if (entrants.size < 2 || group.standings.some((row) => row.isLive)) continue
    const games = groupMatches.filter((m) =>
      m.groupName
        ? m.groupName === group.name
        : !!m.homeTeam &&
          !!m.awayTeam &&
          entrants.has(m.homeTeam.id) &&
          entrants.has(m.awayTeam.id),
    )
    const pairs = new Map<string, number>()
    if (
      !games.length ||
      games.some((m) => {
        const home = m.homeTeam?.id,
          away = m.awayTeam?.id
        if (
          !home ||
          !away ||
          home === away ||
          !entrants.has(home) ||
          !entrants.has(away) ||
          !officialScore(m)
        )
          return true
        const key = [home, away].sort().join(':')
        pairs.set(key, (pairs.get(key) ?? 0) + 1)
        return false
      })
    )
      continue
    if (
      pairs.size !== (entrants.size * (entrants.size - 1)) / 2 ||
      new Set(pairs.values()).size !== 1
    )
      continue
    completed++
    for (const row of group.standings) {
      if (
        row.rank >= 1 &&
        row.rank <= places &&
        group.standings.filter((other) => row.rank === other.rank).length === 1
      )
        qualified.add(row.teamId)
    }
  }
  if (completed < Math.ceil(groups.length / 2) || !qualified.size) return false
  const firstRound = knockout.length ? knockoutRounds(data).rounds[0] : cupPreview(data).bracket[0]
  return !!firstRound?.matches.some(
    (m) =>
      (m.homeTeam && qualified.has(m.homeTeam.id)) || (m.awayTeam && qualified.has(m.awayTeam.id)),
  )
}

export function mobileCupRounds(data: CompetitionDataResponse) {
  const projected = cupPreview(data)
  const result = knockoutRounds({ ...data, bracket: projected.bracket })
  return {
    ...result,
    qualified: projected.qualified,
    preview: projected.preview,
    rounds: result.rounds.map((round) => ({
      ...round,
      matches: [...round.matches].sort((a, b) =>
        a.matchCode.localeCompare(b.matchCode, 'en', { numeric: true }),
      ),
    })),
  }
}

export const mobileFourCupNodes = [
  { round: 0, match: 0, left: 0, top: 40, width: 48, height: 128 },
  { round: 1, match: 0, left: 18, top: 232, width: 64, height: 140 },
  { round: 0, match: 1, left: 52, top: 40, width: 48, height: 128 },
] as const

export const mobileCupNodes = [
  { round: 0, match: 0, left: 0, top: 40, width: 48, height: 128 },
  { round: 0, match: 1, left: 52, top: 40, width: 48, height: 128 },
  { round: 1, match: 0, left: 20, top: 200, width: 60, height: 128 },
  { round: 2, match: 0, left: 18, top: 348, width: 64, height: 140 },
  { round: 1, match: 1, left: 20, top: 508, width: 60, height: 128 },
  { round: 0, match: 2, left: 0, top: 668, width: 48, height: 128 },
  { round: 0, match: 3, left: 52, top: 668, width: 48, height: 128 },
] as const
