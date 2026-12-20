export interface PlayerCareerMatchInput {
  id: string
  tournamentId: string
  tournamentName?: string | null | undefined
  cupName?: string | null | undefined
  stageName?: string | null | undefined
  groupName?: string | null | undefined
  roundName?: string | null | undefined
  status: string
  statusReason?: string | null | undefined
  scheduledStartAt: string | null
  homeTeam: { id: string; name: string; shortName?: string | null | undefined } | null
  awayTeam: { id: string; name: string; shortName?: string | null | undefined } | null
  homeScore?: number | null | undefined
  awayScore?: number | null | undefined
  homePenaltyScore?: number | null | undefined
  awayPenaltyScore?: number | null | undefined
  starter: boolean | null
  minutesPlayed: number | null
  participationConfirmed: boolean
  playerTeamId: string | null
}

export interface PlayerCareerEventInput {
  matchId: string
  type: string
  playerId: string | null
  relatedPlayerId: string | null
}

export interface PlayerSignatureSeason {
  tournamentId: string
  tournamentName: string
  teamName: string
  headline: string
  summary: string
  appearances: number
  starts: number
  goals: number
  assists: number
  wins: number
  cleanSheets: number
}

export interface PlayerClassicMatch {
  matchId: string
  tournamentId: string
  dateLabel: string
  competitionLabel: string
  homeTeamName: string
  awayTeamName: string
  homeScore: number
  awayScore: number
  homePenaltyScore: number | null
  awayPenaltyScore: number | null
  headline: string
  summary: string
  isHome: boolean
}

export interface PlayerCareerHighlights {
  wins: number
  cleanSheets: number
  seasonsCount: number
  signatureSeason: PlayerSignatureSeason | null
  classicMatches: PlayerClassicMatch[]
}

function formatCstDate(iso: string | null): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const cst = new Date(ms + 8 * 60 * 60 * 1000)
  const y = cst.getUTCFullYear()
  const m = String(cst.getUTCMonth() + 1).padStart(2, '0')
  const d = String(cst.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function isWalkoverOrForfeit(reason: string | null | undefined): boolean {
  if (!reason) return false
  return /弃权|判负|裁定|取消/.test(reason)
}

function isKnockoutMatch(match: PlayerCareerMatchInput): boolean {
  const joined = `${match.stageName ?? ''} ${match.roundName ?? ''}`
  return /淘汰|决赛|半决赛|八强|十六强|三四名|季军/.test(joined)
}

export function buildPlayerCareerHighlights(params: {
  playerId: string
  position: string | null | undefined
  fallbackTeamName: string | null
  snapshotTournamentIds: string[]
  matches: PlayerCareerMatchInput[]
  events: PlayerCareerEventInput[]
}): PlayerCareerHighlights {
  const confirmed = params.matches.filter(
    (match) => match.status === 'FINISHED' && match.participationConfirmed,
  )

  const goalsByMatch = new Map<string, number>()
  const assistsByMatch = new Map<string, number>()
  for (const event of params.events) {
    if (event.type === 'GOAL' && event.playerId === params.playerId) {
      goalsByMatch.set(event.matchId, (goalsByMatch.get(event.matchId) ?? 0) + 1)
    }
    if (event.type === 'GOAL' && event.relatedPlayerId === params.playerId) {
      assistsByMatch.set(event.matchId, (assistsByMatch.get(event.matchId) ?? 0) + 1)
    }
  }

  let totalWins = 0
  let totalCleanSheets = 0
  const playedTournaments = new Set<string>()
  const isDefenderOrGk = params.position === 'GOALKEEPER' || params.position === 'DEFENDER'

  const seasonBuckets = new Map<
    string,
    {
      tournamentId: string
      tournamentName: string
      teamCounts: Map<string, number>
      appearances: number
      starts: number
      minutes: number
      goals: number
      assists: number
      wins: number
      cleanSheets: number
      latestMs: number
    }
  >()

  const classicCandidates: Array<{ score: number; timeMs: number; item: PlayerClassicMatch }> = []

  for (const match of confirmed) {
    playedTournaments.add(match.tournamentId)
    const isHome = Boolean(match.playerTeamId && match.homeTeam?.id === match.playerTeamId)
    const isAway = Boolean(match.playerTeamId && match.awayTeam?.id === match.playerTeamId)
    const sideKnown = isHome || isAway

    const myScore = sideKnown ? (isHome ? (match.homeScore ?? null) : (match.awayScore ?? null)) : null
    const oppScore = sideKnown ? (isHome ? (match.awayScore ?? null) : (match.homeScore ?? null)) : null
    const myPen = sideKnown
      ? isHome
        ? (match.homePenaltyScore ?? null)
        : (match.awayPenaltyScore ?? null)
      : null
    const oppPen = sideKnown
      ? isHome
        ? (match.awayPenaltyScore ?? null)
        : (match.homePenaltyScore ?? null)
      : null

    const wonByReg = myScore !== null && oppScore !== null && myScore > oppScore
    const wonByPen =
      myScore !== null &&
      oppScore !== null &&
      myScore === oppScore &&
      myPen !== null &&
      oppPen !== null &&
      myPen > oppPen
    const won = wonByReg || wonByPen
    const cleanSheet =
      oppScore !== null && oppScore === 0 && !isWalkoverOrForfeit(match.statusReason)

    if (won) totalWins += 1
    if (cleanSheet) totalCleanSheets += 1

    const goals = goalsByMatch.get(match.id) ?? 0
    const assists = assistsByMatch.get(match.id) ?? 0
    const mins = Math.max(0, match.minutesPlayed ?? 0)
    const timeMs = match.scheduledStartAt ? Date.parse(match.scheduledStartAt) || 0 : 0

    const myTeamName =
      (isHome
        ? match.homeTeam?.shortName || match.homeTeam?.name
        : isAway
          ? match.awayTeam?.shortName || match.awayTeam?.name
          : null) ||
      params.fallbackTeamName ||
      '球队'

    const tournamentName = match.tournamentName?.trim() || match.cupName?.trim() || '赛事'
    let bucket = seasonBuckets.get(match.tournamentId)
    if (!bucket) {
      bucket = {
        tournamentId: match.tournamentId,
        tournamentName,
        teamCounts: new Map(),
        appearances: 0,
        starts: 0,
        minutes: 0,
        goals: 0,
        assists: 0,
        wins: 0,
        cleanSheets: 0,
        latestMs: 0,
      }
      seasonBuckets.set(match.tournamentId, bucket)
    }
    bucket.appearances += 1
    if (match.starter === true) bucket.starts += 1
    bucket.minutes += mins
    bucket.goals += goals
    bucket.assists += assists
    if (won) bucket.wins += 1
    if (cleanSheet) bucket.cleanSheets += 1
    bucket.latestMs = Math.max(bucket.latestMs, timeMs)
    bucket.teamCounts.set(myTeamName, (bucket.teamCounts.get(myTeamName) ?? 0) + 1)

    const matchHomeScore = match.homeScore ?? null
    const matchAwayScore = match.awayScore ?? null
    if (matchHomeScore !== null && matchAwayScore !== null && !isWalkoverOrForfeit(match.statusReason)) {
      const knockout = isKnockoutMatch(match)
      let highlightScore = 0
      let headline: string
      if (goals >= 3) {
        highlightScore += 48 + goals * 3
        headline = goals === 3 ? '上演帽子戏法' : `单场狂进 ${goals} 球`
      } else if (goals === 2) {
        highlightScore += 36
        headline = '梅开二度'
      } else if (goals === 1) {
        highlightScore += 24
        headline = won && knockout ? '淘汰赛破门制胜' : '攻破对手球门'
      } else if (assists >= 2) {
        highlightScore += 22
        headline = `单场送出 ${assists} 次助攻`
      } else if (assists === 1) {
        highlightScore += 14
        headline = '送出关键助攻'
      } else if (wonByPen && knockout) {
        highlightScore += 16
        headline = '点球大战胜出'
      } else if (won && cleanSheet && isDefenderOrGk) {
        highlightScore += 15
        headline = knockout ? '淘汰赛零封晋级' : '稳健零封取胜'
      } else if (won && knockout) {
        highlightScore += 12
        headline = '淘汰赛带队取胜'
      } else if (won && cleanSheet) {
        highlightScore += 10
        headline = '随队零封取胜'
      } else if (won) {
        highlightScore += 7
        headline = match.starter === true ? '首发助队取胜' : '随队拿下胜利'
      } else if (cleanSheet) {
        highlightScore += 5
        headline = '随队零封对手'
      } else {
        highlightScore += 2
        headline = match.starter === true ? '首发登场作战' : '替补登场出战'
      }

      if (won) highlightScore += 6
      if (knockout) highlightScore += 5
      if (match.starter === true) highlightScore += 4
      if (mins >= 50) highlightScore += 3

      const parts: string[] = []
      if (match.starter === true) parts.push('首发登场')
      else if (match.starter === false) parts.push('替补出战')
      else parts.push('出场参赛')
      if (goals > 0 && assists > 0) parts.push(`贡献 ${goals} 球 ${assists} 助`)
      else if (goals > 0) parts.push(`贡献 ${goals} 球`)
      else if (assists > 0) parts.push(`送出 ${assists} 次助攻`)
      if (wonByPen) parts.push('点球大战获胜')
      else if (won && cleanSheet) parts.push('助队零封取胜')
      else if (won) parts.push('随队拿下胜利')
      else if (cleanSheet) parts.push('力保球门不失')

      const roundText = match.roundName || match.groupName || match.stageName || ''
      const competitionLabel = [tournamentName, roundText].filter(Boolean).join(' · ')

      classicCandidates.push({
        score: highlightScore,
        timeMs,
        item: {
          matchId: match.id,
          tournamentId: match.tournamentId,
          dateLabel: formatCstDate(match.scheduledStartAt),
          competitionLabel,
          homeTeamName: match.homeTeam?.shortName || match.homeTeam?.name || '主队',
          awayTeamName: match.awayTeam?.shortName || match.awayTeam?.name || '客队',
          homeScore: matchHomeScore,
          awayScore: matchAwayScore,
          homePenaltyScore: match.homePenaltyScore ?? null,
          awayPenaltyScore: match.awayPenaltyScore ?? null,
          headline,
          summary: `${parts.join('，')}。`,
          isHome,
        },
      })
    }
  }

  let signatureSeason: PlayerSignatureSeason | null = null
  const rankedSeasons = [...seasonBuckets.values()]
    .map((b) => ({
      bucket: b,
      weight:
        b.starts * 3 +
        b.appearances * 2 +
        b.goals * 6 +
        b.assists * 4 +
        b.wins * 3 +
        b.cleanSheets * 2 +
        Math.floor(b.minutes / 30),
    }))
    .sort((a, b) => b.weight - a.weight || b.bucket.latestMs - a.bucket.latestMs)

  const topSeason = rankedSeasons[0]?.bucket
  if (topSeason) {
    const primaryTeam =
      [...topSeason.teamCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ||
      params.fallbackTeamName ||
      '球队'

    let headline = `${topSeason.appearances} 次出场`
    if (topSeason.goals >= 3) headline = `打入 ${topSeason.goals} 球`
    else if (topSeason.starts >= 3 && topSeason.starts === topSeason.appearances)
      headline = `${topSeason.starts} 次首发`
    else if (topSeason.goals > 0 && topSeason.goals >= topSeason.starts)
      headline = `打入 ${topSeason.goals} 球`
    else if (topSeason.starts > 0) headline = `${topSeason.starts} 次首发`
    else if (topSeason.wins > 0) headline = `${topSeason.wins} 场胜利`

    const phrases: string[] = []
    if (topSeason.starts > 0 && topSeason.starts === topSeason.appearances) {
      phrases.push(`${topSeason.appearances} 次出场全部首发`)
    } else if (topSeason.starts > 0) {
      phrases.push(`出场 ${topSeason.appearances} 次（${topSeason.starts} 次首发）`)
    } else {
      phrases.push(`代表球队出场 ${topSeason.appearances} 次`)
    }
    if (topSeason.goals > 0 && topSeason.assists > 0) {
      phrases.push(`贡献 ${topSeason.goals} 球 ${topSeason.assists} 助`)
    } else if (topSeason.goals > 0) {
      phrases.push(`贡献 ${topSeason.goals} 球`)
    } else if (topSeason.assists > 0) {
      phrases.push(`送出 ${topSeason.assists} 次助攻`)
    }
    if (topSeason.wins > 0) {
      phrases.push(`随队拿下 ${topSeason.wins} 场胜利`)
    }
    if (topSeason.cleanSheets > 0 && (isDefenderOrGk || topSeason.goals === 0)) {
      phrases.push(`收获 ${topSeason.cleanSheets} 场零封`)
    }

    signatureSeason = {
      tournamentId: topSeason.tournamentId,
      tournamentName: topSeason.tournamentName,
      teamName: primaryTeam,
      headline,
      summary: `${phrases.join('，')}。`,
      appearances: topSeason.appearances,
      starts: topSeason.starts,
      goals: topSeason.goals,
      assists: topSeason.assists,
      wins: topSeason.wins,
      cleanSheets: topSeason.cleanSheets,
    }
  }

  const classicMatches = classicCandidates
    .sort((a, b) => b.score - a.score || b.timeMs - a.timeMs)
    .slice(0, 2)
    .map((entry) => entry.item)

  const seasonsCount =
    playedTournaments.size > 0
      ? playedTournaments.size
      : new Set(params.snapshotTournamentIds).size

  return {
    wins: totalWins,
    cleanSheets: totalCleanSheets,
    seasonsCount,
    signatureSeason,
    classicMatches,
  }
}
