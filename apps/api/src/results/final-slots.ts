import type { ProgressionRules } from './progression-rules'

type Fixture = { id: string; matchCode: string; title: string; stageId: string | null }

/** Older published schedules identify their sources in the official fixture titles and codes. */
export function finalSlots(fixtures: Fixture[]): ProgressionRules | null {
  const normalize = (value: string) =>
    value
      .replace(/\s/g, '')
      .replace(':', '：')
      .replace(/^(?:男足|女足)/, '')
  const matchesFinal = (raw: string) => {
    const text = normalize(raw)
    return (
      /^(?:决赛|冠军赛)$/.test(text) ||
      /^(?:决赛|冠军赛)：半决赛1(?:胜队|胜者)vs半决赛2(?:胜队|胜者)$/i.test(text)
    )
  }
  const matchesThird = (raw: string) => {
    const text = normalize(raw)
    return (
      /^(?:三四名赛|季军赛)$/.test(text) ||
      /^(?:三四名赛|季军赛)：半决赛1(?:负队|负者)vs半决赛2(?:负队|负者)$/i.test(text)
    )
  }
  const final = fixtures.find(
    (match) => /-FINAL$/i.test(match.matchCode) && matchesFinal(match.title),
  )
  if (!final?.stageId) return null
  const prefix = final.matchCode.slice(0, -'FINAL'.length)
  const first = fixtures.find((match) => match.matchCode === `${prefix}SF-01`)
  const second = fixtures.find((match) => match.matchCode === `${prefix}SF-02`)
  const third = fixtures.find(
    (match) => match.matchCode === `${prefix}THIRD` && matchesThird(match.title),
  )
  if (!first?.stageId || first.stageId !== second?.stageId || third?.stageId !== final.stageId)
    return null
  return {
    sourceStageId: first.stageId,
    slots: [
      {
        targetMatchId: final.id,
        side: 'HOME',
        source: { type: 'MATCH_WINNER', matchId: first.id },
      },
      {
        targetMatchId: final.id,
        side: 'AWAY',
        source: { type: 'MATCH_WINNER', matchId: second.id },
      },
      { targetMatchId: third.id, side: 'HOME', source: { type: 'MATCH_LOSER', matchId: first.id } },
      {
        targetMatchId: third.id,
        side: 'AWAY',
        source: { type: 'MATCH_LOSER', matchId: second.id },
      },
    ],
  }
}
