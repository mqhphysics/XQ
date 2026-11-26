import { createHash, randomUUID } from 'node:crypto'
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common'
import {
  ERROR_CODES,
  technicalTotals,
  type TechnicalOperation,
  type TechnicalTotals,
} from '@xiaoqiu/contracts'
import { isUUID } from 'class-validator'

import { ApiHttpException } from '../common/api-http.exception'
import type { RequestWithId } from '../common/request-context'
import { PrismaService } from '../database/prisma.service'
import {
  AuditActorType,
  MatchStatus,
  type Prisma,
  RosterSubmissionStatus,
  StageType,
  TeamMembershipStatus,
  TeamRegistrationStatus,
  TournamentStatus,
} from '../generated/prisma/client'
import { MatchReportService } from '../match-report/match-report.service'
import type { ReportEventDto, ReportFieldsDto } from '../match-report/match-report.dto'
import type { OfficialSheetAiStatus } from '../match-report/official-sheet.dto'
import { OfficialSheetService } from '../match-report/official-sheet.service'
import { parseResultsRules } from '../results/parse-rules'
import { ResultsService } from '../results/results.service'
import { AUTO_START_GRACE_MS } from '../schedule/match-clock.logic'
import { ScheduleService } from '../schedule/schedule.service'
import { TechnicalStatisticsService } from '../technical-statistics/technical-statistics.service'
import type { McpAuthContext } from './mcp-auth.service'
import {
  buildEightASideRuleDocument,
  formatChinaDateTime,
  formatMcpExecutionResult,
  generateCode,
  normalizeLookupText,
  parseDateFilterRange,
  parseDateTimeInput,
  parseDominantFoot,
  parsePlayerPosition,
  teamMatchScore,
  type McpToolExecutionResult,
} from './mcp-helpers'

type JsonObject = Record<string, unknown>

const EVENT_LABELS: Record<string, string> = {
  GOAL: '进球',
  OWN_GOAL: '乌龙球',
  YELLOW_CARD: '黄牌',
  RED_CARD: '红牌',
  SUBSTITUTION: '换人',
}

const MATCH_STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  SCHEDULED: '未开赛',
  LIVE: '进行中',
  FINISHED: '已完赛',
  POSTPONED: '已延期',
  CANCELLED: '已取消',
}

const OUTCOME_LABELS: Record<string, string> = {
  FINISHED: '正常完赛',
  HOME_FORFEIT: '主队弃权判负',
  AWAY_FORFEIT: '客队弃权判负',
  ABANDONED: '比赛中止取消',
}

@Injectable()
export class McpToolsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MatchReportService) private readonly reports: MatchReportService,
    @Inject(ResultsService) private readonly results: ResultsService,
    @Inject(ScheduleService) private readonly schedule: ScheduleService,
    @Optional()
    @Inject(TechnicalStatisticsService)
    private readonly technical?: TechnicalStatisticsService,
    @Optional()
    @Inject(OfficialSheetService)
    private readonly officialSheets?: OfficialSheetService,
  ) {}

  async executeTool(
    auth: McpAuthContext,
    name: string,
    rawArgs: unknown,
    requestId: string,
  ): Promise<McpToolExecutionResult> {
    const args = asObject(rawArgs)
    switch (name) {
      case 'xq_overview_and_search':
        return this.overviewAndSearch(auth, args)
      case 'xq_get_match_context':
        return this.getMatchContext(auth, args)
      case 'xq_record_match_result':
        return this.recordMatchResult(auth, args, requestId)
      case 'xq_manage_schedule':
        return this.manageSchedule(auth, args, requestId)
      case 'xq_manage_tournament':
        return this.manageTournament(auth, args, requestId)
      case 'xq_manage_team_and_roster':
        return this.manageTeamAndRoster(auth, args, requestId)
      case 'xq_manage_player':
        return this.managePlayer(auth, args, requestId)
      case 'xq_official_sheets':
        return this.manageOfficialSheets(auth, args, requestId)
      default:
        throw badRequest(`未知工具：${name}`)
    }
  }

  async overviewAndSearch(auth: McpAuthContext, args: JsonObject): Promise<McpToolExecutionResult> {
    const orgId = auth.session.organizationId
    const scope = readOptionalString(args.scope) ?? 'all'
    const query = readOptionalString(args.query) ?? ''
    const status = readOptionalString(args.status)
    const limit = readInt(args.limit, 1, 100) ?? 30
    const dateRange = query ? parseDateFilterRange(query) : null

    const tournament =
      args.tournamentId || args.tournamentName
        ? await this.resolveTournament(orgId, {
            tournamentId: readOptionalString(args.tournamentId),
            tournamentName: readOptionalString(args.tournamentName),
          })
        : null

    const organization = await this.prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: { id: true, name: true, slug: true },
    })

    const needTournaments = scope === 'all' || scope === 'tournaments'
    const needMatches = scope === 'all' || scope === 'matches'
    const needTeams = scope === 'all' || scope === 'teams'
    const needPlayers = scope === 'all' || scope === 'players'
    const needVenues = scope === 'all' || scope === 'venues'

    const [tournaments, allMatches, allTeams, allPlayers, venues] = await Promise.all([
      needTournaments
        ? this.prisma.tournament.findMany({
            where: {
              organizationId: orgId,
              ...(tournament ? { id: tournament.id } : {}),
            },
            include: {
              season: true,
              competitionDefinition: true,
              _count: { select: { matches: true, teamRegistrations: true, ruleVersions: true } },
            },
            orderBy: [{ featuredAt: 'desc' }, { createdAt: 'desc' }],
            take: limit,
          })
        : [],
      needMatches
        ? this.prisma.match.findMany({
            where: {
              organizationId: orgId,
              ...(tournament ? { tournamentId: tournament.id } : {}),
              ...(status && status !== 'ALL' ? { status: status as MatchStatus } : {}),
              ...(dateRange ? { scheduledStartAt: { gte: dateRange.start, lte: dateRange.end } } : {}),
            },
            include: {
              tournament: { select: { id: true, name: true } },
              stage: { select: { id: true, name: true, type: true } },
              group: { select: { id: true, name: true } },
              round: { select: { id: true, name: true, roundNumber: true } },
              homeTeam: { select: { id: true, teamCode: true, name: true, shortName: true } },
              awayTeam: { select: { id: true, teamCode: true, name: true, shortName: true } },
              venue: { select: { id: true, venueCode: true, name: true } },
            },
            orderBy: [{ scheduledStartAt: 'desc' }, { sortOrder: 'asc' }, { matchCode: 'asc' }],
            take: query && !dateRange ? 200 : limit,
          })
        : [],
      needTeams
        ? this.prisma.team.findMany({
            where: {
              organizationId: orgId,
              ...(tournament
                ? { registrations: { some: { organizationId: orgId, tournamentId: tournament.id } } }
                : {}),
            },
            include: {
              _count: { select: { memberships: { where: { status: 'ACTIVE' } } } },
            },
            orderBy: { name: 'asc' },
            take: query ? 200 : limit,
          })
        : [],
      needPlayers
        ? this.prisma.playerProfile.findMany({
            where: {
              organizationId: orgId,
              ...(query
                ? {
                    OR: [
                      { displayName: { contains: query, mode: 'insensitive' } },
                      { jerseyName: { contains: query, mode: 'insensitive' } },
                      { studentId: { contains: query, mode: 'insensitive' } },
                      {
                        teamMemberships: {
                          some: {
                            status: 'ACTIVE',
                            team: {
                              OR: [
                                { name: { contains: query, mode: 'insensitive' } },
                                { shortName: { contains: query, mode: 'insensitive' } },
                              ],
                            },
                          },
                        },
                      },
                    ],
                  }
                : {}),
            },
            include: {
              teamMemberships: {
                where: { organizationId: orgId, status: 'ACTIVE' },
                include: { team: { select: { id: true, name: true, shortName: true } } },
              },
            },
            orderBy: { displayName: 'asc' },
            take: limit,
          })
        : [],
      needVenues
        ? this.prisma.venue.findMany({
            where: {
              organizationId: orgId,
              ...(query
                ? {
                    OR: [
                      { name: { contains: query, mode: 'insensitive' } },
                      { venueCode: { contains: query, mode: 'insensitive' } },
                    ],
                  }
                : {}),
            },
            orderBy: { name: 'asc' },
            take: limit,
          })
        : [],
    ])

    const qNorm = query ? normalizeLookupText(query) : ''
    const filteredMatches =
      query && !dateRange
        ? allMatches
            .filter((match) => {
              const fields = [
                match.matchCode,
                match.title,
                match.tournament.name,
                match.round?.name ?? '',
                match.group?.name ?? '',
                match.venue?.name ?? '',
              ]
              if (fields.some((f) => normalizeLookupText(f).includes(qNorm))) return true
              if (match.homeTeam && teamMatchScore(match.homeTeam, query) > 0) return true
              if (match.awayTeam && teamMatchScore(match.awayTeam, query) > 0) return true
              return false
            })
            .slice(0, limit)
        : allMatches.slice(0, limit)

    const filteredTeams = query
      ? allTeams
          .filter(
            (team) =>
              teamMatchScore(team, query) > 0 ||
              normalizeLookupText(team.collegeName ?? '').includes(qNorm),
          )
          .slice(0, limit)
      : allTeams.slice(0, limit)

    const details: string[] = []
    if (tournaments.length) {
      details.push(
        `赛事（${tournaments.length}）：` +
          tournaments
            .map(
              (t) =>
                `${t.name} [${t.status}${t.featuredAt ? '·首页推荐' : ''}, ${t._count.matches}场]`,
            )
            .join('；'),
      )
    }
    if (filteredMatches.length) {
      for (const m of filteredMatches.slice(0, 15)) {
        const home = m.homeTeam?.shortName || m.homeTeam?.name || '待定'
        const away = m.awayTeam?.shortName || m.awayTeam?.name || '待定'
        const scoreText =
          m.homeScore !== null && m.awayScore !== null
            ? `${m.homeScore}:${m.awayScore}` +
              (m.homePenaltyScore !== null && m.awayPenaltyScore !== null
                ? `(点${m.homePenaltyScore}:${m.awayPenaltyScore})`
                : '')
            : 'vs'
        details.push(
          `[${m.matchCode}] ${home} ${scoreText} ${away} · ${MATCH_STATUS_LABELS[m.status] ?? m.status} · ${formatChinaDateTime(m.scheduledStartAt) ?? '时间待定'} · ${m.tournament.name} (id:${m.id})`,
        )
      }
      if (filteredMatches.length > 15) {
        details.push(`其余 ${filteredMatches.length - 15} 场比赛见结构化数据`)
      }
    }
    if (filteredTeams.length) {
      details.push(
        `球队（${filteredTeams.length}）：` +
          filteredTeams.map((t) => `${t.name}(${t.teamCode})`).join('、'),
      )
    }
    if (allPlayers.length) {
      details.push(
        `球员（${allPlayers.length}）：` +
          allPlayers
            .slice(0, 20)
            .map(
              (p) =>
                `${p.displayName}[${p.teamMemberships.map((m) => m.team.shortName || m.team.name).join('/') || '无队'}]`,
            )
            .join('、'),
      )
    }
    if (venues.length) {
      details.push(`场地（${venues.length}）：` + venues.map((v) => v.name).join('、'))
    }

    return formatMcpExecutionResult({
      summary: `检索完成（${organization.name}）：赛事 ${tournaments.length} / 比赛 ${filteredMatches.length} / 球队 ${filteredTeams.length} / 球员 ${allPlayers.length}`,
      primary: {
        organization: organization.name,
        counts: {
          tournaments: tournaments.length,
          matches: filteredMatches.length,
          teams: filteredTeams.length,
          players: allPlayers.length,
          venues: venues.length,
        },
      },
      details,
      data: {
        organization,
        tournaments: tournaments.map((t) => ({
          id: t.id,
          name: t.name,
          tournamentCode: t.tournamentCode,
          status: t.status,
          isFeatured: Boolean(t.featuredAt),
          seasonId: t.seasonId,
          seasonName: t.season.name,
          cupName: t.competitionDefinition?.cupName ?? null,
          gender: t.competitionDefinition?.gender ?? null,
          matchCount: t._count.matches,
          teamCount: t._count.teamRegistrations,
          hasRuleVersion: t._count.ruleVersions > 0,
        })),
        matches: filteredMatches.map((m) => ({
          id: m.id,
          matchCode: m.matchCode,
          title: m.title,
          status: m.status,
          tournamentId: m.tournamentId,
          tournamentName: m.tournament.name,
          stageType: m.stage?.type ?? null,
          stageName: m.stage?.name ?? null,
          groupName: m.group?.name ?? null,
          roundName: m.round?.name ?? null,
          scheduledStartAt: m.scheduledStartAt?.toISOString() ?? null,
          scheduledStartAtChina: formatChinaDateTime(m.scheduledStartAt),
          venueId: m.venue?.id ?? null,
          venueName: m.venue?.name ?? null,
          homeTeam: m.homeTeam,
          awayTeam: m.awayTeam,
          homeScore: m.homeScore,
          awayScore: m.awayScore,
          homePenaltyScore: m.homePenaltyScore,
          awayPenaltyScore: m.awayPenaltyScore,
          reportVersion: m.reportVersion,
          confirmedReportVersion: m.confirmedReportVersion,
        })),
        teams: filteredTeams.map((t) => ({
          id: t.id,
          teamCode: t.teamCode,
          name: t.name,
          shortName: t.shortName,
          collegeName: t.collegeName,
          memberCount: t._count.memberships,
        })),
        players: allPlayers.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          jerseyName: p.jerseyName,
          position: p.position,
          dominantFoot: p.dominantFoot,
          heightCm: p.heightCm,
          academicYear: p.academicYear,
          major: p.major,
          ratings: {
            shooting: p.ratingShooting,
            speed: p.ratingSpeed,
            dribbling: p.ratingDribbling,
            passing: p.ratingPassing,
            defending: p.ratingDefending,
          },
          teams: p.teamMemberships.map((m) => m.team),
        })),
        venues,
      },
    })
  }

  async getMatchContext(auth: McpAuthContext, args: JsonObject): Promise<McpToolExecutionResult> {
    const orgId = auth.session.organizationId
    const { match } = await this.resolveMatch(orgId, args)

    const [
      events,
      appearances,
      technicalLog,
      homeMembers,
      awayMembers,
      homeSnapshot,
      awaySnapshot,
      officialSheets,
    ] = await Promise.all([
        this.prisma.matchEvent.findMany({
          where: { organizationId: orgId, matchId: match.id },
          include: {
            player: { select: { id: true, displayName: true } },
            relatedPlayer: { select: { id: true, displayName: true } },
          },
          orderBy: [{ minute: 'asc' }, { stoppageMinute: 'asc' }, { sortOrder: 'asc' }],
        }),
        this.prisma.matchAppearance.findMany({
          where: { organizationId: orgId, matchId: match.id },
          include: { player: { select: { id: true, displayName: true, position: true } } },
          orderBy: [{ starter: 'desc' }, { minutesPlayed: 'desc' }],
        }),
        this.prisma.matchTechnicalLog.findUnique({
          where: {
            organizationId_matchId_recorderUserId: {
              organizationId: orgId,
              matchId: match.id,
              recorderUserId: auth.session.userId,
            },
          },
        }),
        match.homeTeamId
          ? this.prisma.teamMembership.findMany({
              where: {
                organizationId: orgId,
                teamId: match.homeTeamId,
                status: 'ACTIVE',
                playerProfileId: { not: null },
              },
              include: { playerProfile: { select: { id: true, displayName: true, position: true } } },
            })
          : [],
        match.awayTeamId
          ? this.prisma.teamMembership.findMany({
              where: {
                organizationId: orgId,
                teamId: match.awayTeamId,
                status: 'ACTIVE',
                playerProfileId: { not: null },
              },
              include: { playerProfile: { select: { id: true, displayName: true, position: true } } },
            })
          : [],
        match.homeTeamId
          ? this.prisma.rosterSnapshot.findFirst({
              where: {
                organizationId: orgId,
                tournamentId: match.tournamentId,
                teamId: match.homeTeamId,
                lockedAt: { not: null },
              },
              include: { entries: { orderBy: { sortOrder: 'asc' } } },
              orderBy: { snapshotVersion: 'desc' },
            })
          : null,
        match.awayTeamId
          ? this.prisma.rosterSnapshot.findFirst({
              where: {
                organizationId: orgId,
                tournamentId: match.tournamentId,
                teamId: match.awayTeamId,
                lockedAt: { not: null },
              },
              include: { entries: { orderBy: { sortOrder: 'asc' } } },
              orderBy: { snapshotVersion: 'desc' },
            })
          : null,
        this.officialSheets
          ? this.officialSheets.loadMatchItems(this.prisma, orgId, match.id)
          : [],
      ])

    const techOps = (technicalLog?.operations ?? []) as TechnicalOperation[]
    const homeCorners = match.homeTeamId ? technicalTotals(techOps, match.homeTeamId).corners : 0
    const awayCorners = match.awayTeamId ? technicalTotals(techOps, match.awayTeamId).corners : 0

    const homeLabel = match.homeTeam?.name ?? '主队待定'
    const awayLabel = match.awayTeam?.name ?? '客队待定'
    const scoreStr =
      match.homeScore !== null && match.awayScore !== null
        ? `${match.homeScore} : ${match.awayScore}`
        : '暂无比分'

    const details = [
      `赛事：${match.tournament.name}${match.round ? ` · ${match.round.name}` : ''}${match.group ? ` · ${match.group.name}` : ''}`,
      `时间与场地：${formatChinaDateTime(match.scheduledStartAt) ?? '时间待定'} · ${match.venue?.name ?? '场地待定'}`,
      `报告版本：v${match.reportVersion}（已确认：${match.confirmedReportVersion !== null ? `v${match.confirmedReportVersion}` : '无'}）`,
      `主队名单（${homeSnapshot ? `锁定 ${homeSnapshot.entries.length} 人` : `球队成员 ${homeMembers.length} 人`}）：${
        homeSnapshot
          ? homeSnapshot.entries.map((e) => `${e.shirtNumber ? `#${e.shirtNumber} ` : ''}${e.displayName}`).join('、')
          : homeMembers.map((m) => m.playerProfile?.displayName).filter(Boolean).join('、') || '暂无'
      }`,
      `客队名单（${awaySnapshot ? `锁定 ${awaySnapshot.entries.length} 人` : `球队成员 ${awayMembers.length} 人`}）：${
        awaySnapshot
          ? awaySnapshot.entries.map((e) => `${e.shirtNumber ? `#${e.shirtNumber} ` : ''}${e.displayName}`).join('、')
          : awayMembers.map((m) => m.playerProfile?.displayName).filter(Boolean).join('、') || '暂无'
      }`,
    ]

    if (events.length) {
      details.push(
        `已记录事件（${events.length}条）：` +
          events
            .map(
              (e) =>
                `${e.minute}${e.stoppageMinute ? `+${e.stoppageMinute}` : ''}' ${EVENT_LABELS[e.type] ?? e.type} ${e.player?.displayName ?? '匿名'}`,
            )
            .join('；'),
      )
    }
    if (officialSheets.length) {
      details.push(
        `已上传四官表（${officialSheets.length}张）：` +
          officialSheets
            .map((s) => `${s.pageLabel || '四官表'} [${s.aiStatus}, ${s.width}x${s.height}, id:${s.id}]`)
            .join('；'),
      )
    }

    return formatMcpExecutionResult({
      summary: `${homeLabel} ${scoreStr} ${awayLabel}（${MATCH_STATUS_LABELS[match.status] ?? match.status}）`,
      primary: {
        matchId: match.id,
        matchCode: match.matchCode,
        tournamentName: match.tournament.name,
        homeTeam: homeLabel,
        awayTeam: awayLabel,
        homeScore: match.homeScore,
        awayScore: match.awayScore,
        homePenaltyScore: match.homePenaltyScore,
        awayPenaltyScore: match.awayPenaltyScore,
        status: match.status,
      },
      details,
      data: {
        match: {
          id: match.id,
          matchCode: match.matchCode,
          title: match.title,
          status: match.status,
          tournamentId: match.tournamentId,
          tournamentName: match.tournament.name,
          stageId: match.stageId,
          stageType: match.stage?.type ?? null,
          groupId: match.groupId,
          groupName: match.group?.name ?? null,
          roundName: match.round?.name ?? null,
          scheduledStartAt: match.scheduledStartAt?.toISOString() ?? null,
          scheduledStartAtChina: formatChinaDateTime(match.scheduledStartAt),
          venueName: match.venue?.name ?? null,
          reportVersion: match.reportVersion,
          confirmedReportVersion: match.confirmedReportVersion,
        },
        homeTeam: {
          id: match.homeTeamId,
          name: homeLabel,
          rosterSnapshotId: homeSnapshot?.id ?? null,
          corners: homeCorners,
          players: (
            homeSnapshot?.entries.map((e) => ({
              playerId: e.playerProfileId,
              displayName: e.displayName,
              shirtNumber: e.shirtNumber,
            })) ??
            homeMembers
              .filter((m) => m.playerProfile)
              .map((m) => ({
                playerId: m.playerProfile!.id,
                displayName: m.playerProfile!.displayName,
                shirtNumber: null,
              }))
          ),
        },
        awayTeam: {
          id: match.awayTeamId,
          name: awayLabel,
          rosterSnapshotId: awaySnapshot?.id ?? null,
          corners: awayCorners,
          players: (
            awaySnapshot?.entries.map((e) => ({
              playerId: e.playerProfileId,
              displayName: e.displayName,
              shirtNumber: e.shirtNumber,
            })) ??
            awayMembers
              .filter((m) => m.playerProfile)
              .map((m) => ({
                playerId: m.playerProfile!.id,
                displayName: m.playerProfile!.displayName,
                shirtNumber: null,
              }))
          ),
        },
        events: events.map((e) => ({
          id: e.id,
          kind: e.type,
          side: e.teamId === match.homeTeamId ? 'HOME' : 'AWAY',
          minute: e.minute,
          addedMinute: e.stoppageMinute,
          playerId: e.playerId,
          playerName: e.player?.displayName ?? null,
          relatedPlayerId: e.relatedPlayerId,
          relatedPlayerName: e.relatedPlayer?.displayName ?? null,
        })),
        appearances: appearances.map((a) => ({
          side: a.teamId === match.homeTeamId ? 'HOME' : 'AWAY',
          playerId: a.playerId,
          playerName: a.player.displayName,
          shirtNumber: a.shirtNumber,
          starter: a.starter,
          minutesPlayed: a.minutesPlayed,
        })),
        officialSheets,
      },
    })
  }

  async recordMatchResult(
    auth: McpAuthContext,
    args: JsonObject,
    requestId: string,
  ): Promise<McpToolExecutionResult> {
    const orgId = auth.session.organizationId
    const { match: initialMatch, swapped } = await this.resolveMatch(orgId, args)

    if (!initialMatch.homeTeamId || !initialMatch.awayTeamId) {
      throw conflict('该场比赛的主队或客队尚为「待定」，请先用 xq_manage_schedule 设置对阵双方后再录比分')
    }

    const rawOutcome = (readOptionalString(args.outcome) ?? 'FINISHED').toUpperCase()
    if (!['FINISHED', 'HOME_FORFEIT', 'AWAY_FORFEIT', 'ABANDONED'].includes(rawOutcome)) {
      throw badRequest(`不支持的比赛结局：${rawOutcome}`)
    }
    const outcome = (
      swapped
        ? rawOutcome === 'HOME_FORFEIT'
          ? 'AWAY_FORFEIT'
          : rawOutcome === 'AWAY_FORFEIT'
            ? 'HOME_FORFEIT'
            : rawOutcome
        : rawOutcome
    ) as 'FINISHED' | 'HOME_FORFEIT' | 'AWAY_FORFEIT' | 'ABANDONED'

    const rawHomeScore = swapped ? args.awayScore : args.homeScore
    const rawAwayScore = swapped ? args.homeScore : args.awayScore
    const rawHomePenalty = swapped ? args.awayPenaltyScore : args.homePenaltyScore
    const rawAwayPenalty = swapped ? args.homePenaltyScore : args.awayPenaltyScore
    const rawHomeCorners = swapped ? args.awayCorners : args.homeCorners
    const rawAwayCorners = swapped ? args.homeCorners : args.awayCorners
    const rawHomeApps = swapped ? args.awayAppearances : args.homeAppearances
    const rawAwayApps = swapped ? args.homeAppearances : args.awayAppearances

    const rawEvents = Array.isArray(args.events) ? args.events : []
    const homeAppearancesInput = Array.isArray(rawHomeApps) ? rawHomeApps : null
    const awayAppearancesInput = Array.isArray(rawAwayApps) ? rawAwayApps : null
    const homeCorners = readInt(rawHomeCorners, 0, 99)
    const awayCorners = readInt(rawAwayCorners, 0, 99)

    const prep = await this.prisma.$transaction(async (tx) => {
      const match = await tx.match.findFirstOrThrow({
        where: { id: initialMatch.id, organizationId: orgId },
        include: {
          tournament: true,
          stage: true,
          homeTeam: true,
          awayTeam: true,
        },
      })

      const previousReport =
        match.reportVersion > 0
          ? await tx.matchReportRevision.findFirst({
              where: { organizationId: orgId, matchId: match.id, version: match.reportVersion },
            })
          : null

      if (!match.stageId) {
        let stage = await tx.stage.findFirst({
          where: { organizationId: orgId, tournamentId: match.tournamentId },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        })
        if (!stage) {
          stage = await tx.stage.create({
            data: {
              organizationId: orgId,
              tournamentId: match.tournamentId,
              stageCode: 'GROUP',
              name: '小组赛',
              type: StageType.GROUP,
              sortOrder: 1,
            },
          })
        }
        await tx.match.update({
          where: { id: match.id },
          data: { stageId: stage.id },
        })
      }

      let ruleVersion = previousReport
        ? await tx.competitionRuleVersion.findUnique({
            where: { id: previousReport.ruleVersionId },
          })
        : await tx.competitionRuleVersion.findFirst({
            where: { organizationId: orgId, tournamentId: match.tournamentId, status: 'PUBLISHED' },
            orderBy: { version: 'desc' },
          })

      if (!ruleVersion || !hasValidResultsRules(ruleVersion.id, ruleVersion.rules)) {
        const latestVer = await tx.competitionRuleVersion.findFirst({
          where: { organizationId: orgId, tournamentId: match.tournamentId },
          orderBy: { version: 'desc' },
          select: { version: true },
        })
        ruleVersion = await tx.competitionRuleVersion.create({
          data: {
            organizationId: orgId,
            tournamentId: match.tournamentId,
            version: (latestVer?.version ?? 0) + 1,
            name: '八人制标准竞赛规程',
            status: 'PUBLISHED',
            rules: buildEightASideRuleDocument() as Prisma.InputJsonValue,
          },
        })
      }

      const [homeSnapshot, awaySnapshot] = await Promise.all([
        this.ensureLockedRosterSnapshot(
          tx,
          orgId,
          match.tournamentId,
          match.homeTeamId!,
          previousReport?.homeRosterSnapshotId,
        ),
        this.ensureLockedRosterSnapshot(
          tx,
          orgId,
          match.tournamentId,
          match.awayTeamId!,
          previousReport?.awayRosterSnapshotId,
        ),
      ])

      const toMatchSnapshotContext = (snap: {
        id: string
        teamRegistrationId: string
        entries: SnapshotEntryRow[]
      }): MatchSnapshotContext => ({
        id: snap.id,
        teamRegistrationId: snap.teamRegistrationId,
        entries: snap.entries.map((entry) => ({
          playerProfileId: entry.playerProfileId,
          displayName: entry.displayName,
          shirtNumber: entry.shirtNumber,
          studentIdMasked: entry.studentIdMasked,
        })),
        dirty: false,
        frozenByReport: false,
      })

      const homeSnapshotCtx = toMatchSnapshotContext(homeSnapshot)
      const awaySnapshotCtx = toMatchSnapshotContext(awaySnapshot)

      const autoCreatedPlayers: string[] = []
      const resolvedEvents: ReportEventDto[] = []
      const eventDescriptions: string[] = []
      let hasMissingMinute = false

      for (let i = 0; i < rawEvents.length; i++) {
        const item = asObject(rawEvents[i])
        const kind = readOptionalString(item.kind)?.toUpperCase()
        if (!kind || !['GOAL', 'OWN_GOAL', 'YELLOW_CARD', 'RED_CARD', 'SUBSTITUTION'].includes(kind)) {
          throw badRequest(`第 ${i + 1} 条事件的 kind 无效：${String(item.kind)}`)
        }

        const side = this.resolveEventSide(
          readOptionalString(item.team),
          match.homeTeam!,
          match.awayTeam!,
          swapped,
          i + 1,
        )
        const targetSnapshot = side === 'HOME' ? homeSnapshotCtx : awaySnapshotCtx
        const targetTeam = side === 'HOME' ? match.homeTeam! : match.awayTeam!

        const minuteInt =
          item.minute === undefined || item.minute === null || item.minute === ''
            ? null
            : readInt(item.minute, 0, 120)
        if (minuteInt === null) hasMissingMinute = true
        const addedInt =
          item.addedMinute === undefined || item.addedMinute === null || item.addedMinute === ''
            ? null
            : readInt(item.addedMinute, 0, 30)

        const playerIdArg = readOptionalString(item.playerId)
        const playerNameArg = readOptionalString(item.playerName)
        const shirtArg = readOptionalString(item.shirtNumber)

        let playerId: string
        let playerDisplayLabel = '匿名乌龙'
        if (kind === 'OWN_GOAL' && !playerIdArg && !playerNameArg && !shirtArg) {
          playerId = ''
        } else {
          if (!playerIdArg && !playerNameArg && !shirtArg) {
            throw badRequest(`第 ${i + 1} 条 ${EVENT_LABELS[kind]} 事件缺少球员姓名或球衣号`)
          }
          const resolved = await this.resolveOrCreateMatchPlayer(tx, orgId, targetTeam.id, targetSnapshot, {
            playerId: playerIdArg,
            displayName: playerNameArg,
            shirtNumber: shirtArg,
          })
          playerId = resolved.playerId
          playerDisplayLabel = resolved.label
          if (resolved.created) autoCreatedPlayers.push(`${targetTeam.shortName || targetTeam.name} ${resolved.label}`)
        }

        let relatedPlayerId = ''
        let relatedLabel = ''
        const relIdArg = readOptionalString(item.relatedPlayerId)
        const relNameArg = readOptionalString(item.relatedPlayerName)
        const relShirtArg = readOptionalString(item.relatedShirtNumber)
        if (relIdArg || relNameArg || relShirtArg) {
          if (kind !== 'GOAL' && kind !== 'SUBSTITUTION') {
            throw badRequest(`第 ${i + 1} 条事件类型为 ${kind}，不支持关联球员`)
          }
          const resolvedRel = await this.resolveOrCreateMatchPlayer(
            tx,
            orgId,
            targetTeam.id,
            targetSnapshot,
            {
              playerId: relIdArg,
              displayName: relNameArg,
              shirtNumber: relShirtArg,
            },
          )
          relatedPlayerId = resolvedRel.playerId
          relatedLabel = resolvedRel.label
          if (resolvedRel.created) {
            autoCreatedPlayers.push(`${targetTeam.shortName || targetTeam.name} ${resolvedRel.label}`)
          }
        } else if (kind === 'SUBSTITUTION') {
          throw badRequest(`第 ${i + 1} 条换人事件必须填写换上球员（relatedPlayerName / relatedShirtNumber）`)
        }

        resolvedEvents.push({
          clientEventId: `mcp-${i + 1}-${randomUUID().slice(0, 8)}`,
          kind: kind as ReportEventDto['kind'],
          side,
          minute: minuteInt === null ? '' : String(minuteInt),
          addedMinute: addedInt === null ? '' : String(addedInt),
          playerId,
          relatedPlayerId,
        })

        const timeLabel =
          minuteInt === null ? '时间待补' : `${minuteInt}${addedInt !== null ? `+${addedInt}` : ''}'`
        const teamShort = targetTeam.shortName || targetTeam.name
        const relSuffix = relatedLabel
          ? kind === 'GOAL'
            ? `（助攻：${relatedLabel}）`
            : ` → 换上 ${relatedLabel}`
          : ''
        eventDescriptions.push(`${timeLabel} ${teamShort} ${EVENT_LABELS[kind]} ${playerDisplayLabel}${relSuffix}`)
      }

      const resolveAppSide = async (
        items: unknown[] | null,
        team: { id: string; name: string; shortName: string | null },
        snapshot: MatchSnapshotContext,
      ) => {
        if (!items) return null
        const list: Array<{ playerId: string; displayName: string; shirtNumber: string | null; starter: boolean; minutesPlayed: number }> = []
        const seen = new Set<string>()
        for (const raw of items) {
          const obj = asObject(raw)
          const resolved = await this.resolveOrCreateMatchPlayer(tx, orgId, team.id, snapshot, {
            playerId: readOptionalString(obj.playerId),
            displayName: readOptionalString(obj.playerName),
            shirtNumber: readOptionalString(obj.shirtNumber),
          })
          if (resolved.created) autoCreatedPlayers.push(`${team.shortName || team.name} ${resolved.label}`)
          if (seen.has(resolved.playerId)) continue
          seen.add(resolved.playerId)
          list.push({
            playerId: resolved.playerId,
            displayName: resolved.displayName,
            shirtNumber: resolved.shirtNumber,
            starter: typeof obj.starter === 'boolean' ? obj.starter : true,
            minutesPlayed: readInt(obj.minutesPlayed, 0, 150) ?? 0,
          })
        }
        return list
      }

      const resolvedHomeApps = await resolveAppSide(homeAppearancesInput, match.homeTeam!, homeSnapshotCtx)
      const resolvedAwayApps = await resolveAppSide(awayAppearancesInput, match.awayTeam!, awaySnapshotCtx)

      if (homeSnapshotCtx.dirty) {
        await this.publishLockedRosterSnapshotInTx(tx, {
          organizationId: orgId,
          tournamentId: match.tournamentId,
          teamId: match.homeTeamId!,
          teamRegistrationId: homeSnapshotCtx.teamRegistrationId,
          entries: homeSnapshotCtx.entries,
          hashTag: 'mcp-match-add-player',
        })
      }
      if (awaySnapshotCtx.dirty) {
        await this.publishLockedRosterSnapshotInTx(tx, {
          organizationId: orgId,
          tournamentId: match.tournamentId,
          teamId: match.awayTeamId!,
          teamRegistrationId: awaySnapshotCtx.teamRegistrationId,
          entries: awaySnapshotCtx.entries,
          hashTag: 'mcp-match-add-player',
        })
      }

      let homeScoreNum: number
      let awayScoreNum: number
      if (outcome === 'ABANDONED') {
        homeScoreNum = 0
        awayScoreNum = 0
      } else if (outcome === 'HOME_FORFEIT' || outcome === 'AWAY_FORFEIT') {
        const forfeitRule = extractForfeitRule(ruleVersion.rules)
        const defaultHome = outcome === 'HOME_FORFEIT' ? forfeitRule.loserGoals : forfeitRule.winnerGoals
        const defaultAway = outcome === 'HOME_FORFEIT' ? forfeitRule.winnerGoals : forfeitRule.loserGoals
        homeScoreNum = rawHomeScore !== undefined ? readInt(rawHomeScore, 0, 99)! : defaultHome
        awayScoreNum = rawAwayScore !== undefined ? readInt(rawAwayScore, 0, 99)! : defaultAway
      } else {
        const h = readInt(rawHomeScore, 0, 99)
        const a = readInt(rawAwayScore, 0, 99)
        if (h === undefined || a === undefined) {
          throw badRequest('正常完赛必须同时提供主队比分 homeScore 与客队比分 awayScore')
        }
        homeScoreNum = h
        awayScoreNum = a
      }

      const homePenNum =
        rawHomePenalty === undefined || rawHomePenalty === null ? null : readInt(rawHomePenalty, 0, 99)
      const awayPenNum =
        rawAwayPenalty === undefined || rawAwayPenalty === null ? null : readInt(rawAwayPenalty, 0, 99)

      const fields: ReportFieldsDto = {
        homeScore: String(homeScoreNum),
        awayScore: String(awayScoreNum),
        homePenaltyScore: homePenNum === undefined || homePenNum === null ? '' : String(homePenNum),
        awayPenaltyScore: awayPenNum === undefined || awayPenNum === null ? '' : String(awayPenNum),
        outcome,
        events: resolvedEvents,
        notes: (readOptionalString(args.notes) ?? '').slice(0, 800),
      }

      const goalTotals = { HOME: 0, AWAY: 0 }
      for (const ev of resolvedEvents) {
        if (ev.kind === 'GOAL' || ev.kind === 'OWN_GOAL') {
          const scoringSide = ev.kind === 'OWN_GOAL' ? (ev.side === 'HOME' ? 'AWAY' : 'HOME') : ev.side
          goalTotals[scoringSide]++
        }
      }

      const allEventsHaveMinute = resolvedEvents.every((ev) => ev.minute !== '')
      const canUseComplete =
        allEventsHaveMinute &&
        (outcome !== 'FINISHED' ||
          (goalTotals.HOME === homeScoreNum && goalTotals.AWAY === awayScoreNum))
      const reportAction = canUseComplete ? ('COMPLETE' as const) : ('CONFIRM_SCORE' as const)

      const clockStarted =
        !!match.actualStartedAt ||
        (!!match.scheduledStartAt &&
          Date.now() >= match.scheduledStartAt.getTime() + AUTO_START_GRACE_MS)
      const alreadyEnded = match.status === 'FINISHED' || !!match.actualEndedAt

      if (reportAction === 'CONFIRM_SCORE' && !clockStarted && !alreadyEnded) {
        const startedAt =
          match.scheduledStartAt && match.scheduledStartAt.getTime() <= Date.now()
            ? match.scheduledStartAt
            : new Date()
        await tx.match.update({
          where: { id: match.id },
          data: { actualStartedAt: startedAt },
        })
      }

      return {
        match,
        homeScoreNum,
        awayScoreNum,
        homePenNum: homePenNum ?? null,
        awayPenNum: awayPenNum ?? null,
        fields,
        reportAction,
        hasMissingMinute,
        autoCreatedPlayers: [...new Set(autoCreatedPlayers)],
        eventDescriptions,
        resolvedHomeApps,
        resolvedAwayApps,
        progressionVersionBefore: match.tournament.progressionVersion,
      }
    })

    const actionSeed = `mcp-report-${randomUUID()}`
    const defaultReason =
      initialMatch.reportVersion > 0
        ? 'AI管理员直接修正比赛记录与赛果'
        : 'AI管理员直接录入比赛记录与赛果'
    const reason = (readOptionalString(args.reason) || defaultReason).slice(0, 240)

    const editor = (await this.reports.begin(
      auth.authorization,
      prep.match.id,
      `${actionSeed}-begin`,
      requestId,
    )) as {
      reportVersion: number
      editorToken: string
      ruleVersionId: string
      homeTeam: { rosterSnapshotId: string }
      awayTeam: { rosterSnapshotId: string }
    }

    const written = (await this.reports.write(
      auth.authorization,
      prep.match.id,
      {
        editorToken: editor.editorToken,
        clientActionId: `${actionSeed}-write`,
        expectedVersion: editor.reportVersion,
        action: prep.reportAction,
        reason,
        homeRosterSnapshotId: editor.homeTeam.rosterSnapshotId,
        awayRosterSnapshotId: editor.awayTeam.rosterSnapshotId,
        ruleVersionId: editor.ruleVersionId,
        fields: prep.fields,
      },
      requestId,
    )) as { reportVersion: number; confirmedReportVersion: number | null }

    if (this.officialSheets) {
      await this.prisma.matchOfficialSheet.updateMany({
        where: {
          organizationId: orgId,
          matchId: prep.match.id,
          deletedAt: null,
          aiStatus: 'PENDING',
        },
        data: {
          aiStatus: 'PROCESSED',
          aiProcessedAt: new Date(),
          aiNote: 'AI管理员已录入比赛结果',
        },
      })
    }

    if (prep.resolvedHomeApps !== null || prep.resolvedAwayApps !== null) {
      await this.prisma.$transaction(async (tx) => {
        for (const [teamId, list] of [
          [prep.match.homeTeamId!, prep.resolvedHomeApps],
          [prep.match.awayTeamId!, prep.resolvedAwayApps],
        ] as const) {
          if (!list) continue
          await tx.matchAppearance.deleteMany({
            where: { organizationId: orgId, matchId: prep.match.id, teamId },
          })
          if (list.length) {
            await tx.matchAppearance.createMany({
              data: list.map((item) => ({
                organizationId: orgId,
                matchId: prep.match.id,
                teamId,
                playerId: item.playerId,
                shirtNumber: item.shirtNumber,
                starter: item.starter,
                minutesPlayed: item.minutesPlayed,
              })),
            })
          }
        }
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: 'MCP_MATCH_APPEARANCES_UPDATED',
            targetType: 'Match',
            targetId: prep.match.id,
            afterSummary: {
              homeCount: prep.resolvedHomeApps?.length ?? null,
              awayCount: prep.resolvedAwayApps?.length ?? null,
            },
            reason: 'AI管理员录入出场名单',
            requestId,
            source: 'MCP',
          },
        })
      })
    }

    if ((homeCorners !== undefined || awayCorners !== undefined) && outcome !== 'ABANDONED' && this.technical) {
      const currentTech = await this.technical.get(auth.authorization, prep.match.id, 3)
      const ops: Parameters<TechnicalStatisticsService['record']>[2]['operations'] = []
      const buildTotalsOp = (teamId: string, corners: number) => {
        const base: TechnicalTotals = technicalTotals(currentTech.operations, teamId)
        ops.push({
          id: `mcp-corners-${randomUUID()}`,
          kind: 'SET_TOTALS',
          teamId,
          playerId: null,
          occurredAt: new Date().toISOString(),
          reason: 'AI管理员录入角球数据',
          totals: { ...base, corners },
        })
      }
      if (homeCorners !== undefined) buildTotalsOp(prep.match.homeTeamId!, homeCorners)
      if (awayCorners !== undefined) buildTotalsOp(prep.match.awayTeamId!, awayCorners)
      if (ops.length) {
        await this.technical.record(
          auth.authorization,
          prep.match.id,
          { schemaVersion: 3, expectedVersion: currentTech.version, operations: ops },
          requestId,
        )
      }
    }

    const updatedTournament = await this.prisma.tournament.findUnique({
      where: { id: prep.match.tournamentId },
      select: { progressionVersion: true },
    })

    const progressionMessages: string[] = []
    if (
      updatedTournament &&
      updatedTournament.progressionVersion > prep.progressionVersionBefore
    ) {
      const progressions = await this.prisma.tournamentProgression.findMany({
        where: {
          organizationId: orgId,
          tournamentId: prep.match.tournamentId,
          version: { gt: prep.progressionVersionBefore },
        },
        orderBy: { version: 'asc' },
      })
      for (const prog of progressions) {
        const slots = Array.isArray(prog.slots) ? (prog.slots as Array<{ targetMatchId: string; side: string; teamId: string; previousTeamId: string | null }>) : []
        const changed = slots.filter((s) => s.teamId !== s.previousTeamId)
        if (changed.length) {
          const [targetMatches, teams] = await Promise.all([
            this.prisma.match.findMany({
              where: { id: { in: changed.map((c) => c.targetMatchId) } },
              select: { id: true, matchCode: true, title: true },
            }),
            this.prisma.team.findMany({
              where: { id: { in: changed.map((c) => c.teamId) } },
              select: { id: true, name: true, shortName: true },
            }),
          ])
          for (const slot of changed) {
            const tm = targetMatches.find((m) => m.id === slot.targetMatchId)
            const t = teams.find((x) => x.id === slot.teamId)
            progressionMessages.push(
              `${t?.shortName || t?.name || slot.teamId} 已自动晋级填入 [${tm?.matchCode ?? ''} ${tm?.title ?? ''}] ${slot.side === 'HOME' ? '主队' : '客队'}签位`,
            )
          }
        }
      }
    }

    const homeDisplay = prep.match.homeTeam?.shortName || prep.match.homeTeam?.name || '主队'
    const awayDisplay = prep.match.awayTeam?.shortName || prep.match.awayTeam?.name || '客队'
    const penStr =
      prep.homePenNum !== null && prep.awayPenNum !== null
        ? `（点球 ${prep.homePenNum} : ${prep.awayPenNum}）`
        : ''
    const headlineScore =
      outcome === 'ABANDONED' ? '已取消/中止' : `${prep.homeScoreNum} : ${prep.awayScoreNum}${penStr}`
    const summary = `已入库【${prep.match.tournament.name}】${homeDisplay} ${headlineScore} ${awayDisplay}（${OUTCOME_LABELS[outcome]}）`

    const details: string[] = []
    if (swapped) {
      details.push(`主客对齐提示：赛程正式主队为「${homeDisplay}」、客队为「${awayDisplay}」，已自动按队名对齐比分与事件`)
    }
    if (prep.eventDescriptions.length) {
      details.push(`比赛事件（${prep.eventDescriptions.length}条）：`)
      for (const desc of prep.eventDescriptions) {
        details.push(`  · ${desc}`)
      }
    } else if (outcome === 'FINISHED') {
      details.push('比赛事件：本次仅保存了最终比分，未附带进球/牌罚明细（后续可随时补充）')
    }
    if (prep.hasMissingMinute) {
      details.push('分钟提示：部分事件未提供具体分钟，已先保存比分与草稿事件，待补齐分钟后计入个人榜单')
    }
    if (prep.resolvedHomeApps) {
      details.push(
        `${homeDisplay} 出场（${prep.resolvedHomeApps.length}人）：` +
          prep.resolvedHomeApps
            .map((a) => `${a.shirtNumber ? `#${a.shirtNumber}` : ''}${a.displayName}${a.starter ? '(首发)' : '(替补)'}`)
            .join('、'),
      )
    }
    if (prep.resolvedAwayApps) {
      details.push(
        `${awayDisplay} 出场（${prep.resolvedAwayApps.length}人）：` +
          prep.resolvedAwayApps
            .map((a) => `${a.shirtNumber ? `#${a.shirtNumber}` : ''}${a.displayName}${a.starter ? '(首发)' : '(替补)'}`)
            .join('、'),
      )
    }
    if (homeCorners !== undefined || awayCorners !== undefined) {
      details.push(`角球：${homeDisplay} ${homeCorners ?? '-'} : ${awayCorners ?? '-'} ${awayDisplay}`)
    }
    if (prep.fields.notes) {
      details.push(`比赛备注：${prep.fields.notes}`)
    }
    if (prep.autoCreatedPlayers.length) {
      details.push(`自动建档并补入本队名单：${prep.autoCreatedPlayers.join('、')}`)
    }
    if (progressionMessages.length) {
      details.push(`晋级签位联动：${progressionMessages.join('；')}`)
    }
    details.push(
      `场次编号：${prep.match.matchCode} · 战报版本：v${written.reportVersion}（已确认） · 原因：${reason}`,
    )

    return formatMcpExecutionResult({
      summary,
      primary: {
        matchId: prep.match.id,
        matchCode: prep.match.matchCode,
        tournamentName: prep.match.tournament.name,
        homeTeam: homeDisplay,
        awayTeam: awayDisplay,
        homeScore: outcome === 'ABANDONED' ? null : prep.homeScoreNum,
        awayScore: outcome === 'ABANDONED' ? null : prep.awayScoreNum,
        homePenaltyScore: prep.homePenNum,
        awayPenaltyScore: prep.awayPenNum,
        outcome,
        status: outcome === 'ABANDONED' ? 'CANCELLED' : 'FINISHED',
      },
      details,
      data: {
        matchId: prep.match.id,
        reportVersion: written.reportVersion,
        confirmedReportVersion: written.confirmedReportVersion,
        swappedInputOrder: swapped,
        eventsCount: prep.fields.events.length,
        progressionUpdates: progressionMessages,
      },
    })
  }

  async manageOfficialSheets(
    auth: McpAuthContext,
    args: JsonObject,
    requestId: string,
  ): Promise<McpToolExecutionResult> {
    if (!this.officialSheets) {
      throw conflict('四官表服务尚未初始化')
    }
    const orgId = auth.session.organizationId
    const action = readRequiredString(args.action, 'action')

    if (action === 'list') {
      const tournament =
        args.tournamentId || args.tournamentName
          ? await this.resolveTournament(orgId, {
              tournamentId: readOptionalString(args.tournamentId),
              tournamentName: readOptionalString(args.tournamentName),
            })
          : null
      const matchIdArg = readOptionalString(args.matchId)
      const matchCodeArg = readOptionalString(args.matchCode)
      const aiStatus = readOptionalString(args.aiStatus) ?? 'ALL'
      const limit = readInt(args.limit, 1, 100) ?? 30
      const list = await this.officialSheets.listForAiSession(auth.session, {
        tournamentId: tournament?.id,
        matchId: matchIdArg,
        matchCode: matchCodeArg,
        aiStatus,
        limit,
      })
      const details = list.items.slice(0, 20).map(
        (item) =>
          `[${item.match.matchCode}] ${item.match.homeTeamName ?? '待定'} vs ${item.match.awayTeamName ?? '待定'} · ${item.pageLabel || '四官表'} · ${item.width}x${item.height} · ${item.aiStatus} (sheetId:${item.id})`,
      )
      return formatMcpExecutionResult({
        summary: `共查到 ${list.items.length} 张四官表（状态：${aiStatus}）`,
        primary: { total: list.items.length, aiStatus },
        details: details.length ? details : ['暂无符合条件的已上传四官表'],
        data: list,
      })
    }

    if (action === 'get_image') {
      const explicitSheetId = readOptionalString(args.sheetId)
      let targetIds: string[]
      if (explicitSheetId) {
        targetIds = [explicitSheetId]
      } else {
        const { match } = await this.resolveMatch(orgId, args)
        const rows = await this.prisma.matchOfficialSheet.findMany({
          where: { organizationId: orgId, matchId: match.id, deletedAt: null },
          orderBy: [{ createdAt: 'desc' }],
          take: 3,
          select: { id: true },
        })
        if (!rows.length) {
          throw notFound(`比赛「${match.matchCode}」尚未上传四官表图片`)
        }
        targetIds = rows.map((r) => r.id)
      }

      const loaded = await Promise.all(
        targetIds.map((id) => this.officialSheets!.readAiVisionBuffer(auth.session, id)),
      )
      const first = loaded[0]!
      return formatMcpExecutionResult({
        summary: `已读取 [${first.match.matchCode}] ${first.match.homeTeamName ?? '待定'} vs ${first.match.awayTeamName ?? '待定'} 四官表图像（${loaded.length}张）`,
        primary: {
          matchId: first.match.id,
          matchCode: first.match.matchCode,
          count: loaded.length,
          sheetIds: loaded.map((item) => item.sheet.id),
        },
        details: loaded.map(
          (item) =>
            `sheetId=${item.sheet.id} · ${item.sheet.pageLabel || '四官表'} · 原图 ${item.sheet.width}x${item.sheet.height} (${Math.round(item.sheet.byteSize / 1024)} KB) · ${item.scaledForMcp ? '内联已生成2560px高清图，原图见imageUrl' : '内联为无损原图'} · ${item.sheet.aiStatus}`,
        ),
        images: loaded.map((item) => ({
          mimeType: item.inlineMimeType,
          data: item.inlineBase64,
          label: item.sheet.pageLabel || item.match.matchCode,
        })),
        data: {
          match: first.match,
          sheets: loaded.map((item) => item.sheet),
        },
      })
    }

    if (action === 'mark_processed') {
      const targetStatus = (readOptionalString(args.targetStatus)?.toUpperCase() ??
        'PROCESSED') as OfficialSheetAiStatus
      if (!['PENDING', 'PROCESSED', 'ARCHIVED'].includes(targetStatus)) {
        throw badRequest(`不支持的状态：${targetStatus}`)
      }
      const aiNote = readOptionalString(args.aiNote)
      const explicitSheetId = readOptionalString(args.sheetId)
      if (explicitSheetId) {
        const updated = await this.officialSheets.updateAiStatusForSession(
          auth.session,
          explicitSheetId,
          { aiStatus: targetStatus, aiNote },
          requestId,
        )
        return formatMcpExecutionResult({
          summary: `四官表 ${updated.id} 已标记为 ${updated.aiStatus}`,
          primary: { sheetId: updated.id, aiStatus: updated.aiStatus },
          details: [updated.aiNote ? `备注：${updated.aiNote}` : '无备注'],
          data: { sheet: updated },
        })
      }

      const { match } = await this.resolveMatch(orgId, args)
      const rows = await this.prisma.matchOfficialSheet.findMany({
        where: { organizationId: orgId, matchId: match.id, deletedAt: null },
        select: { id: true },
      })
      if (!rows.length) {
        throw notFound(`比赛「${match.matchCode}」尚未上传四官表图片`)
      }
      const updated = []
      for (const row of rows) {
        updated.push(
          await this.officialSheets.updateAiStatusForSession(
            auth.session,
            row.id,
            { aiStatus: targetStatus, aiNote },
            requestId,
          ),
        )
      }
      return formatMcpExecutionResult({
        summary: `已更新 [${match.matchCode}] ${updated.length} 张四官表状态为 ${targetStatus}`,
        primary: { matchId: match.id, count: updated.length, aiStatus: targetStatus },
        details: updated.map((u) => `${u.id} -> ${u.aiStatus}`),
        data: { sheets: updated },
      })
    }

    throw badRequest(`不支持的 xq_official_sheets 操作：${action}`)
  }

  async manageSchedule(
    auth: McpAuthContext,
    args: JsonObject,
    requestId: string,
  ): Promise<McpToolExecutionResult> {
    const orgId = auth.session.organizationId
    const action = readRequiredString(args.action, 'action')

    if (action === 'update_match') {
      const { match } = await this.resolveMatch(orgId, args)
      const data: Prisma.MatchUncheckedUpdateInput = {}
      const changedDescriptions: string[] = []

      const touchesContext =
        args.newHomeTeam !== undefined ||
        args.newAwayTeam !== undefined ||
        args.scheduledStartAt !== undefined ||
        args.stageType !== undefined ||
        args.groupName !== undefined ||
        args.roundNumber !== undefined ||
        args.roundName !== undefined

      if (match.reportVersion > 0 && touchesContext) {
        throw conflict('该场比赛已有战报/赛果记录，不可直接更改对阵、阶段、分组或开球时间；场地、标题与状态备注仍可更新')
      }

      if (args.newMatchCode !== undefined) {
        const code = readRequiredString(args.newMatchCode, 'newMatchCode')
        data.matchCode = code
        changedDescriptions.push(`场次编号 -> ${code}`)
      }
      if (args.title !== undefined) {
        const title = readRequiredString(args.title, 'title')
        data.title = title
        changedDescriptions.push(`标题 -> ${title}`)
      }
      if (args.summary !== undefined) {
        data.summary = readOptionalString(args.summary) ?? null
        changedDescriptions.push('更新赛前/赛后简述')
      }
      if (args.status !== undefined) {
        const status = readRequiredString(args.status, 'status').toUpperCase()
        if (!['DRAFT', 'SCHEDULED', 'POSTPONED', 'CANCELLED'].includes(status)) {
          throw badRequest(`不支持在此修改为状态：${status}（完赛状态请用 xq_record_match_result 录入比分）`)
        }
        data.status = status as MatchStatus
        changedDescriptions.push(`状态 -> ${MATCH_STATUS_LABELS[status] ?? status}`)
      }
      if (args.statusReason !== undefined) {
        data.statusReason = readOptionalString(args.statusReason) ?? null
        if (data.statusReason) changedDescriptions.push(`状态说明：${data.statusReason}`)
      }
      if (args.scheduledStartAt !== undefined) {
        if (
          args.scheduledStartAt === null ||
          args.scheduledStartAt === '' ||
          args.scheduledStartAt === '待定'
        ) {
          data.scheduledStartAt = null
          changedDescriptions.push('开球时间 -> 待定')
        } else {
          const parsed = parseDateTimeInput(String(args.scheduledStartAt))
          data.scheduledStartAt = parsed
          changedDescriptions.push(`开球时间 -> ${formatChinaDateTime(parsed)}`)
        }
      }

      await this.prisma.$transaction(async (tx) => {
        if (args.venueName !== undefined) {
          const vName = readOptionalString(args.venueName)
          if (!vName) {
            data.venueId = null
            changedDescriptions.push('球场 -> 待定')
          } else {
            const venue = await this.findOrCreateVenue(tx, orgId, vName)
            data.venueId = venue.id
            changedDescriptions.push(`球场 -> ${venue.name}`)
          }
        }

        const resolveNewTeam = async (raw: unknown, label: string) => {
          if (raw === null || raw === '' || raw === 'TBD' || raw === '待定') return null
          const t = await this.findOrCreateTeam(tx, orgId, String(raw), match.tournamentId)
          changedDescriptions.push(`${label} -> ${t.name}`)
          return t.id
        }
        if (args.newHomeTeam !== undefined) {
          data.homeTeamId = await resolveNewTeam(args.newHomeTeam, '主队')
        }
        if (args.newAwayTeam !== undefined) {
          data.awayTeamId = await resolveNewTeam(args.newAwayTeam, '客队')
        }

        let stageId = match.stageId
        if (args.stageType !== undefined) {
          const st = readRequiredString(args.stageType, 'stageType').toUpperCase()
          if (st !== 'GROUP' && st !== 'KNOCKOUT') throw badRequest('stageType 仅支持 GROUP 或 KNOCKOUT')
          const stage = await this.findOrCreateStage(tx, orgId, match.tournamentId, st as StageType)
          stageId = stage.id
          data.stageId = stage.id
          changedDescriptions.push(`阶段 -> ${stage.name}`)
        }

        if (args.groupName !== undefined) {
          const gName = readOptionalString(args.groupName)
          if (!gName) {
            data.groupId = null
          } else {
            const targetStageId =
              stageId ?? (await this.findOrCreateStage(tx, orgId, match.tournamentId, StageType.GROUP)).id
            data.stageId = targetStageId
            const group = await this.findOrCreateGroup(tx, orgId, targetStageId, gName)
            data.groupId = group.id
            changedDescriptions.push(`小组 -> ${group.name}`)
          }
        }

        if (args.roundNumber !== undefined || args.roundName !== undefined) {
          const fallbackStageType =
            args.roundName && /决赛|半决赛|淘汰|八强|四强|季军|三四名/.test(String(args.roundName))
              ? StageType.KNOCKOUT
              : StageType.GROUP
          const targetStageId =
            stageId ?? (await this.findOrCreateStage(tx, orgId, match.tournamentId, fallbackStageType)).id
          data.stageId = targetStageId
          const round = await this.findOrCreateRound(
            tx,
            orgId,
            targetStageId,
            readInt(args.roundNumber, 1, 999),
            readOptionalString(args.roundName),
          )
          data.roundId = round.id
          changedDescriptions.push(`轮次 -> ${round.name}`)
        }

        if (!Object.keys(data).length) {
          throw badRequest('请提供至少一个需要修改的赛程字段')
        }

        await tx.match.update({ where: { id: match.id }, data })
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: 'MCP_MATCH_SCHEDULE_UPDATED',
            targetType: 'Match',
            targetId: match.id,
            afterSummary: { changedDescriptions },
            reason: readOptionalString(args.reason) ?? 'AI管理员修改比赛赛程信息',
            requestId,
            source: 'MCP',
          },
        })
      })

      const fresh = await this.prisma.match.findUniqueOrThrow({
        where: { id: match.id },
        include: {
          tournament: { select: { name: true } },
          homeTeam: { select: { name: true, shortName: true } },
          awayTeam: { select: { name: true, shortName: true } },
          venue: { select: { name: true } },
          round: { select: { name: true } },
          group: { select: { name: true } },
        },
      })

      const homeName = fresh.homeTeam?.shortName || fresh.homeTeam?.name || '待定'
      const awayName = fresh.awayTeam?.shortName || fresh.awayTeam?.name || '待定'
      const timeText = formatChinaDateTime(fresh.scheduledStartAt) ?? '时间待定'
      const venueText = fresh.venue?.name ?? '场地待定'

      return formatMcpExecutionResult({
        summary: `赛程已更新【${fresh.tournament.name}】${homeName} vs ${awayName} · ${timeText} @ ${venueText}`,
        primary: {
          matchId: fresh.id,
          matchCode: fresh.matchCode,
          homeTeam: homeName,
          awayTeam: awayName,
          scheduledStartAt: fresh.scheduledStartAt?.toISOString() ?? null,
          scheduledStartAtChina: timeText,
          venueName: venueText,
          status: fresh.status,
        },
        details: [
          ...changedDescriptions,
          `当前状态：${MATCH_STATUS_LABELS[fresh.status] ?? fresh.status} · 轮次：${fresh.round?.name ?? '-'} · 小组：${fresh.group?.name ?? '-'}`,
        ],
        data: { matchId: fresh.id, matchCode: fresh.matchCode, status: fresh.status },
      })
    }

    if (action === 'create_matches') {
      const tournament = await this.resolveTournament(orgId, {
        tournamentId: readOptionalString(args.tournamentId),
        tournamentName: readOptionalString(args.tournamentName),
      })
      const items = Array.isArray(args.matches) ? args.matches : []
      if (!items.length) throw badRequest('create_matches 需要提供非空的 matches 数组')
      const publish = args.publish !== false

      const created = await this.prisma.$transaction(async (tx) => {
        const ruleExists = await tx.competitionRuleVersion.findFirst({
          where: { organizationId: orgId, tournamentId: tournament.id, status: 'PUBLISHED' },
          select: { id: true },
        })
        if (!ruleExists) {
          await tx.competitionRuleVersion.create({
            data: {
              organizationId: orgId,
              tournamentId: tournament.id,
              version: 1,
              name: '八人制标准竞赛规程',
              status: 'PUBLISHED',
              rules: buildEightASideRuleDocument() as Prisma.InputJsonValue,
            },
          })
        }

        const existingCount = await tx.match.count({
          where: { organizationId: orgId, tournamentId: tournament.id },
        })

        const createdRows: Array<{
          id: string
          matchCode: string
          title: string
          homeName: string
          awayName: string
          timeText: string
          venueName: string
        }> = []

        for (let i = 0; i < items.length; i++) {
          const item = asObject(items[i])
          const homeRaw = readOptionalString(item.homeTeam)
          const awayRaw = readOptionalString(item.awayTeam)
          const homeTeam =
            homeRaw && !['TBD', '待定'].includes(homeRaw.toUpperCase())
              ? await this.findOrCreateTeam(tx, orgId, homeRaw, tournament.id)
              : null
          const awayTeam =
            awayRaw && !['TBD', '待定'].includes(awayRaw.toUpperCase())
              ? await this.findOrCreateTeam(tx, orgId, awayRaw, tournament.id)
              : null

          const inferredKnockout =
            item.stageType?.toString().toUpperCase() === 'KNOCKOUT' ||
            (item.roundName && /决赛|半决赛|淘汰|八强|四强|季军|三四名/.test(String(item.roundName)))
          const stageType = inferredKnockout ? StageType.KNOCKOUT : StageType.GROUP
          const stage = await this.findOrCreateStage(
            tx,
            orgId,
            tournament.id,
            stageType,
            readOptionalString(item.stageName),
          )

          const groupName = readOptionalString(item.groupName)
          const group = groupName
            ? await this.findOrCreateGroup(tx, orgId, stage.id, groupName)
            : null

          const roundNumber = readInt(item.roundNumber, 1, 999)
          const roundName = readOptionalString(item.roundName)
          const round =
            roundNumber !== undefined || roundName
              ? await this.findOrCreateRound(tx, orgId, stage.id, roundNumber, roundName)
              : null

          const venueName = readOptionalString(item.venueName)
          const venue = venueName ? await this.findOrCreateVenue(tx, orgId, venueName) : null

          const scheduledStartAt = item.scheduledStartAt
            ? parseDateTimeInput(String(item.scheduledStartAt))
            : null

          const seq = existingCount + i + 1
          const matchCode =
            readOptionalString(item.matchCode) ??
            `${tournament.tournamentCode}-${String(seq).padStart(3, '0')}`.slice(0, 64)
          const homeLabel = homeTeam?.shortName || homeTeam?.name || '待定'
          const awayLabel = awayTeam?.shortName || awayTeam?.name || '待定'
          const title = readOptionalString(item.title) ?? `${homeLabel} vs ${awayLabel}`

          const match = await tx.match.create({
            data: {
              organizationId: orgId,
              tournamentId: tournament.id,
              stageId: stage.id,
              groupId: group?.id ?? null,
              roundId: round?.id ?? null,
              homeTeamId: homeTeam?.id ?? null,
              awayTeamId: awayTeam?.id ?? null,
              venueId: venue?.id ?? null,
              matchCode,
              title,
              status: MatchStatus.DRAFT,
              scheduledStartAt,
              sortOrder: readInt(item.sortOrder, 0, 10000) ?? seq,
            },
          })

          createdRows.push({
            id: match.id,
            matchCode: match.matchCode,
            title: match.title,
            homeName: homeLabel,
            awayName: awayLabel,
            timeText: formatChinaDateTime(scheduledStartAt) ?? '时间待定',
            venueName: venue?.name ?? '场地待定',
          })
        }

        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: 'MCP_SCHEDULE_BATCH_CREATED',
            targetType: 'Tournament',
            targetId: tournament.id,
            afterSummary: { count: createdRows.length, publish },
            reason: readOptionalString(args.reason) ?? 'AI管理员创建赛程比赛',
            requestId,
            source: 'MCP',
          },
        })

        return createdRows
      })

      let revisionVersion: number | null = null
      if (publish && created.length) {
        const plan = await this.schedule.createSchedulePlan(orgId, {
          tournamentId: tournament.id,
          name: `AI管理员赛程发布 ${new Date().toISOString().slice(0, 16)}`,
          matchIds: created.map((c) => c.id),
        })
        const rev = await this.schedule.publishSchedulePlan(orgId, plan.id, {
          requestId,
          authenticatedSession: auth.session,
        } as unknown as RequestWithId)
        revisionVersion = rev.version
      }

      return formatMcpExecutionResult({
        summary: `已${publish ? '创建并发布' : '创建草稿'}【${tournament.name}】共 ${created.length} 场比赛`,
        primary: {
          tournamentId: tournament.id,
          tournamentName: tournament.name,
          createdCount: created.length,
          published: publish,
          scheduleRevisionVersion: revisionVersion,
        },
        details: created.map(
          (c) => `[${c.matchCode}] ${c.homeName} vs ${c.awayName} · ${c.timeText} · ${c.venueName}`,
        ),
        data: { tournamentId: tournament.id, matches: created, published: publish, revisionVersion },
      })
    }

    throw badRequest(`不支持的赛程操作：${action}`)
  }

  async manageTournament(
    auth: McpAuthContext,
    args: JsonObject,
    requestId: string,
  ): Promise<McpToolExecutionResult> {
    const orgId = auth.session.organizationId
    const action = readRequiredString(args.action, 'action')

    if (action === 'create_season') {
      const seasonName = readRequiredString(args.seasonName ?? args.name, 'seasonName')
      const seasonCode =
        readOptionalString(args.seasonCode) ?? generateCode('S', seasonName).slice(0, 32)
      const startsOn = readOptionalString(args.startsOn)
      const endsOn = readOptionalString(args.endsOn)

      const season = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.season.findFirst({
          where: {
            organizationId: orgId,
            OR: [{ seasonCode }, { name: seasonName }],
          },
        })
        if (existing) return existing
        const created = await tx.season.create({
          data: {
            organizationId: orgId,
            seasonCode,
            name: seasonName,
            startsOn: startsOn ? new Date(startsOn) : null,
            endsOn: endsOn ? new Date(endsOn) : null,
          },
        })
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: 'MCP_SEASON_CREATED',
            targetType: 'Season',
            targetId: created.id,
            afterSummary: { seasonCode: created.seasonCode, name: created.name },
            reason: readOptionalString(args.reason) ?? 'AI管理员创建赛季',
            requestId,
            source: 'MCP',
          },
        })
        return created
      })

      return formatMcpExecutionResult({
        summary: `赛季已就绪：${season.name}（${season.seasonCode}）`,
        primary: { seasonId: season.id, seasonCode: season.seasonCode, name: season.name },
        details: [
          `开始日期：${season.startsOn?.toISOString().slice(0, 10) ?? '未设置'}`,
          `结束日期：${season.endsOn?.toISOString().slice(0, 10) ?? '未设置'}`,
        ],
        data: { season },
      })
    }

    if (action === 'create_tournament') {
      const cupName = readOptionalString(args.cupName)
      const tournamentNameArg = readOptionalString(args.tournamentName)
      const baseName = tournamentNameArg || cupName
      if (!baseName) throw badRequest('请提供 tournamentName 或 cupName')
      const gender = (readOptionalString(args.gender) ?? 'UNSPECIFIED').toUpperCase()
      if (!['MALE', 'FEMALE', 'UNSPECIFIED'].includes(gender)) {
        throw badRequest('gender 仅支持 MALE / FEMALE / UNSPECIFIED')
      }
      const publish = args.publish !== false
      const featureOnHome = Boolean(args.featureOnHome)

      const result = await this.prisma.$transaction(async (tx) => {
        const season = await this.resolveOrCreateSeason(tx, orgId, {
          seasonId: readOptionalString(args.seasonId),
          seasonCode: readOptionalString(args.seasonCode),
          seasonName: readOptionalString(args.seasonName),
        })

        let competitionDefinitionId: string | null = null
        let resolvedName = baseName
        if (cupName) {
          const compCode =
            readOptionalString(args.competitionCode) ??
            generateCode('CUP', `${cupName}-${gender}`).slice(0, 64)
          const compName = `${cupName}${gender === 'MALE' ? '（男足）' : gender === 'FEMALE' ? '（女足）' : ''}`
          const comp = await tx.competitionDefinition.upsert({
            where: { organizationId_code: { organizationId: orgId, code: compCode } },
            create: {
              organizationId: orgId,
              code: compCode,
              cupName,
              gender,
              name: compName,
            },
            update: {},
          })
          competitionDefinitionId = comp.id
          resolvedName = tournamentNameArg ?? `${compName} · ${season.name}`
        }

        const tournamentCode =
          readOptionalString(args.tournamentCode) ??
          generateCode('CUP', `${resolvedName}-${season.seasonCode}`).slice(0, 64)

        let tournament = await tx.tournament.findFirst({
          where: {
            organizationId: orgId,
            OR: [
              { tournamentCode },
              ...(competitionDefinitionId
                ? [{ competitionDefinitionId, seasonId: season.id }]
                : [{ name: resolvedName, seasonId: season.id }]),
            ],
          },
        })

        if (!tournament) {
          tournament = await tx.tournament.create({
            data: {
              organizationId: orgId,
              seasonId: season.id,
              competitionDefinitionId,
              tournamentCode,
              name: resolvedName,
              status: publish ? TournamentStatus.PUBLISHED : TournamentStatus.DRAFT,
              ...(featureOnHome && publish ? { featuredAt: new Date() } : {}),
            },
          })
        } else if (featureOnHome && publish) {
          tournament = await tx.tournament.update({
            where: { id: tournament.id },
            data: { status: TournamentStatus.PUBLISHED, featuredAt: new Date() },
          })
        }

        let ruleVersion = await tx.competitionRuleVersion.findFirst({
          where: { organizationId: orgId, tournamentId: tournament.id, status: 'PUBLISHED' },
          orderBy: { version: 'desc' },
        })
        if (!ruleVersion) {
          ruleVersion = await tx.competitionRuleVersion.create({
            data: {
              organizationId: orgId,
              tournamentId: tournament.id,
              version: 1,
              name: '八人制标准竞赛规程',
              status: 'PUBLISHED',
              rules: buildEightASideRuleDocument({
                winPoints: readInt(args.winPoints, 0, 10),
                drawPoints: readInt(args.drawPoints, 0, 10),
                lossPoints: readInt(args.lossPoints, 0, 10),
                forfeitWinnerGoals: readInt(args.forfeitWinnerGoals, 1, 20),
                minPlayers: readInt(args.minPlayers, 1, 50),
                maxPlayers: readInt(args.maxPlayers, 1, 100),
              }) as Prisma.InputJsonValue,
            },
          })
        }

        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: 'MCP_TOURNAMENT_CREATED',
            targetType: 'Tournament',
            targetId: tournament.id,
            afterSummary: {
              name: tournament.name,
              status: tournament.status,
              featured: Boolean(tournament.featuredAt),
            },
            reason: readOptionalString(args.reason) ?? 'AI管理员创建并初始化赛事',
            requestId,
            source: 'MCP',
          },
        })

        return { tournament, season, ruleVersion }
      })

      return formatMcpExecutionResult({
        summary: `赛事已就绪：${result.tournament.name}（${result.tournament.status}）`,
        primary: {
          tournamentId: result.tournament.id,
          name: result.tournament.name,
          seasonName: result.season.name,
          status: result.tournament.status,
          featured: Boolean(result.tournament.featuredAt),
        },
        details: [
          `赛事编号：${result.tournament.tournamentCode}`,
          `规程版本：v${result.ruleVersion.version}（${result.ruleVersion.name}）`,
          `首页推荐：${result.tournament.featuredAt ? '已设为首页推荐赛事' : '否'}`,
        ],
        data: { tournament: result.tournament, season: result.season },
      })
    }

    const tournament = await this.resolveTournament(orgId, {
      tournamentId: readOptionalString(args.tournamentId),
      tournamentName: readOptionalString(args.tournamentName),
    })

    if (action === 'feature_tournament') {
      if (tournament.status !== TournamentStatus.PUBLISHED) {
        await this.prisma.tournament.update({
          where: { id: tournament.id },
          data: { status: TournamentStatus.PUBLISHED, featuredAt: new Date() },
        })
      } else {
        await this.prisma.tournament.update({
          where: { id: tournament.id },
          data: { featuredAt: new Date() },
        })
      }
      await this.prisma.auditLog.create({
        data: {
          organizationId: orgId,
          actorType: AuditActorType.ADMIN,
          actorUserId: auth.session.userId,
          action: 'COMPETITION_FEATURED',
          targetType: 'Tournament',
          targetId: tournament.id,
          reason: readOptionalString(args.reason) ?? 'AI管理员设置首页默认赛事',
          requestId,
          source: 'MCP',
        },
      })
      return formatMcpExecutionResult({
        summary: `已将【${tournament.name}】设为首页默认赛事`,
        primary: { tournamentId: tournament.id, name: tournament.name, featured: true },
        details: [`赛事状态：PUBLISHED`, `已更新推荐时间戳`],
        data: { tournamentId: tournament.id, name: tournament.name },
      })
    }

    if (action === 'publish_rules') {
      const ruleVersion = await this.prisma.$transaction(async (tx) => {
        const latest = await tx.competitionRuleVersion.findFirst({
          where: { organizationId: orgId, tournamentId: tournament.id },
          orderBy: { version: 'desc' },
          select: { version: true },
        })
        const version = (latest?.version ?? 0) + 1
        const doc = buildEightASideRuleDocument({
          winPoints: readInt(args.winPoints, 0, 10),
          drawPoints: readInt(args.drawPoints, 0, 10),
          lossPoints: readInt(args.lossPoints, 0, 10),
          forfeitWinnerGoals: readInt(args.forfeitWinnerGoals, 1, 20),
          minPlayers: readInt(args.minPlayers, 1, 50),
          maxPlayers: readInt(args.maxPlayers, 1, 100),
        })
        const created = await tx.competitionRuleVersion.create({
          data: {
            organizationId: orgId,
            tournamentId: tournament.id,
            version,
            name: `八人制竞赛规程 v${version}`,
            status: 'PUBLISHED',
            rules: doc as Prisma.InputJsonValue,
          },
        })
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: 'COMPETITION_RULE_VERSION_PUBLISHED',
            targetType: 'Tournament',
            targetId: tournament.id,
            afterSummary: { version: created.version },
            reason: readOptionalString(args.reason) ?? 'AI管理员发布竞赛规程',
            requestId,
            source: 'MCP',
          },
        })
        return created
      })
      return formatMcpExecutionResult({
        summary: `已发布【${tournament.name}】规程 v${ruleVersion.version}`,
        primary: { tournamentId: tournament.id, ruleVersionId: ruleVersion.id, version: ruleVersion.version },
        details: [`积分规则：胜 ${readInt(args.winPoints, 0, 10) ?? 3} / 平 ${readInt(args.drawPoints, 0, 10) ?? 1} / 负 ${readInt(args.lossPoints, 0, 10) ?? 0}`],
        data: { ruleVersion },
      })
    }

    if (action === 'advance_progression') {
      const latestRule = await this.prisma.competitionRuleVersion.findFirst({
        where: { organizationId: orgId, tournamentId: tournament.id, status: 'PUBLISHED' },
        orderBy: { version: 'desc' },
        select: { id: true },
      })
      if (!latestRule) {
        throw notFound(`【${tournament.name}】尚未发布竞赛规程，请先用 publish_rules 发布规程`)
      }
      const preview = await this.results.preview(auth.authorization, tournament.id, {
        ruleVersionId: latestRule.id,
      })
      const changed = preview.slots.filter((slot) => slot.teamId !== slot.previousTeamId)
      if (preview.status !== 'READY') {
        return formatMcpExecutionResult({
          summary: `【${tournament.name}】暂不满足自动晋级条件`,
          primary: { tournamentId: tournament.id, status: preview.status, reasons: preview.reasons },
          details: [`阻塞原因：${preview.reasons.join('、') || '尚有未确认赛果'}`],
          data: { preview },
        })
      }
      if (!changed.length) {
        return formatMcpExecutionResult({
          summary: `【${tournament.name}】所有可确定的晋级签位均已就位，无需变更`,
          primary: { tournamentId: tournament.id, updatedSlots: 0 },
          details: ['当前签位与已确认赛果一致'],
          data: { preview },
        })
      }

      const confirmed = (await this.results.confirm(
        auth.authorization,
        tournament.id,
        {
          ruleVersionId: preview.ruleVersionId,
          expectedVersion: preview.version,
          sourceHash: preview.sourceHash,
          reason: readOptionalString(args.reason) ?? 'AI管理员确认晋级签位',
        },
        `mcp-prog-${randomUUID()}`,
        requestId,
      )) as { version: number; slots: Array<{ targetMatchId: string; side: string; teamId: string }> }

      const [matches, teams] = await Promise.all([
        this.prisma.match.findMany({
          where: { id: { in: changed.map((c) => c.targetMatchId) } },
          select: { id: true, matchCode: true, title: true },
        }),
        this.prisma.team.findMany({
          where: { id: { in: changed.map((c) => c.teamId) } },
          select: { id: true, name: true, shortName: true },
        }),
      ])

      const lines = changed.map((c) => {
        const m = matches.find((x) => x.id === c.targetMatchId)
        const t = teams.find((x) => x.id === c.teamId)
        return `[${m?.matchCode ?? ''}] ${c.side === 'HOME' ? '主队' : '客队'} -> ${t?.shortName || t?.name || c.teamId}`
      })

      return formatMcpExecutionResult({
        summary: `已更新【${tournament.name}】晋级签位 ${changed.length} 处（v${confirmed.version}）`,
        primary: { tournamentId: tournament.id, progressionVersion: confirmed.version, updatedSlots: changed.length },
        details: lines,
        data: { confirmed },
      })
    }

    throw badRequest(`不支持的赛事操作：${action}`)
  }

  async manageTeamAndRoster(
    auth: McpAuthContext,
    args: JsonObject,
    requestId: string,
  ): Promise<McpToolExecutionResult> {
    const orgId = auth.session.organizationId
    const action = readRequiredString(args.action, 'action')

    const tournament =
      args.tournamentId || args.tournamentName
        ? await this.resolveTournament(orgId, {
            tournamentId: readOptionalString(args.tournamentId),
            tournamentName: readOptionalString(args.tournamentName),
          })
        : null

    if (action === 'upsert_team') {
      const result = await this.prisma.$transaction(async (tx) => {
        const teamIdArg = readOptionalString(args.teamId)
        const teamCodeArg = readOptionalString(args.teamCode)
        const teamNameArg = readOptionalString(args.teamName)
        const newTeamName = readOptionalString(args.newTeamName)

        let existing = teamIdArg
          ? await tx.team.findFirst({ where: { id: teamIdArg.toLowerCase(), organizationId: orgId } })
          : null

        if (!existing && teamCodeArg) {
          existing = await tx.team.findUnique({
            where: { organizationId_teamCode: { organizationId: orgId, teamCode: teamCodeArg } },
          })
        }
        if (!existing && teamNameArg) {
          existing = await this.findSingleTeamInTx(tx, orgId, teamNameArg)
        }

        const patchData: Prisma.TeamUpdateInput = {}
        if (newTeamName) patchData.name = newTeamName
        else if (!existing && teamNameArg) patchData.name = teamNameArg
        if (args.shortName !== undefined) patchData.shortName = readOptionalString(args.shortName) ?? null
        if (args.collegeName !== undefined) patchData.collegeName = readOptionalString(args.collegeName) ?? null
        if (args.description !== undefined) patchData.description = readOptionalString(args.description) ?? null
        if (args.motto !== undefined) patchData.motto = readOptionalString(args.motto) ?? null
        if (args.primaryColor !== undefined) {
          patchData.primaryColor = validateColor(readOptionalString(args.primaryColor))
        }
        if (args.secondaryColor !== undefined) {
          patchData.secondaryColor = validateColor(readOptionalString(args.secondaryColor))
        }
        if (args.foundedYear !== undefined) {
          patchData.foundedYear = readInt(args.foundedYear, 1800, 2200) ?? null
        }

        let team
        let mode: 'CREATED' | 'UPDATED'
        if (existing) {
          team = Object.keys(patchData).length
            ? await tx.team.update({ where: { id: existing.id }, data: patchData })
            : existing
          mode = 'UPDATED'
        } else {
          const name = newTeamName ?? teamNameArg
          if (!name) throw badRequest('新建球队必须提供 teamName')
          const teamCode = teamCodeArg ?? generateCode('TEAM', name)
          team = await tx.team.create({
            data: {
              organizationId: orgId,
              teamCode,
              name,
              shortName: readOptionalString(args.shortName) ?? null,
              collegeName: readOptionalString(args.collegeName) ?? null,
              description: readOptionalString(args.description) ?? null,
              motto: readOptionalString(args.motto) ?? null,
              primaryColor: validateColor(readOptionalString(args.primaryColor)),
              secondaryColor: validateColor(readOptionalString(args.secondaryColor)),
              foundedYear: readInt(args.foundedYear, 1800, 2200) ?? null,
            },
          })
          mode = 'CREATED'
        }

        let groupName: string | null = null
        if (tournament) {
          const groupArg = readOptionalString(args.groupName)
          let groupId: string | null = null
          if (groupArg) {
            const stage = await this.findOrCreateStage(tx, orgId, tournament.id, StageType.GROUP)
            const group = await this.findOrCreateGroup(tx, orgId, stage.id, groupArg)
            groupId = group.id
            groupName = group.name
          }
          await tx.teamRegistration.upsert({
            where: { tournamentId_teamId: { tournamentId: tournament.id, teamId: team.id } },
            create: {
              organizationId: orgId,
              tournamentId: tournament.id,
              teamId: team.id,
              status: TeamRegistrationStatus.APPROVED,
              approvedAt: new Date(),
              ...(groupId ? { groupId } : {}),
            },
            update: {
              status: TeamRegistrationStatus.APPROVED,
              ...(groupId ? { groupId } : {}),
            },
          })
        }

        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: mode === 'CREATED' ? 'TEAM_CREATED' : 'TEAM_PROFILE_UPDATED',
            targetType: 'Team',
            targetId: team.id,
            afterSummary: { name: team.name, teamCode: team.teamCode, groupName },
            reason: readOptionalString(args.reason) ?? 'AI管理员维护球队资料',
            requestId,
            source: 'MCP',
          },
        })

        return { team, mode, groupName }
      })

      return formatMcpExecutionResult({
        summary: `球队已${result.mode === 'CREATED' ? '新建' : '更新'}：${result.team.name}（${result.team.teamCode}）`,
        primary: {
          teamId: result.team.id,
          teamCode: result.team.teamCode,
          name: result.team.name,
          shortName: result.team.shortName,
          mode: result.mode,
        },
        details: [
          `简称：${result.team.shortName ?? '-'} · 学院：${result.team.collegeName ?? '-'}`,
          ...(tournament
            ? [`已报名赛事：${tournament.name}${result.groupName ? `（${result.groupName}）` : ''}`]
            : []),
        ],
        data: { team: result.team },
      })
    }

    if (action === 'sync_roster') {
      if (!tournament) throw badRequest('sync_roster 必须指定 tournamentId 或 tournamentName')
      const playersInput = Array.isArray(args.players) ? args.players : []
      if (!playersInput.length) throw badRequest('sync_roster 需要提供至少一名球员')
      const replace = Boolean(args.replace)

      const result = await this.prisma.$transaction(async (tx) => {
        const teamQuery = readOptionalString(args.teamId) ?? readOptionalString(args.teamName) ?? readOptionalString(args.teamCode)
        if (!teamQuery) throw badRequest('请提供 teamId、teamName 或 teamCode')
        const team = await this.findOrCreateTeam(tx, orgId, teamQuery, tournament.id)

        const groupArg = readOptionalString(args.groupName)
        let groupId: string | undefined
        if (groupArg) {
          const stage = await this.findOrCreateStage(tx, orgId, tournament.id, StageType.GROUP)
          const group = await this.findOrCreateGroup(tx, orgId, stage.id, groupArg)
          groupId = group.id
        }

        const registration = await tx.teamRegistration.upsert({
          where: { tournamentId_teamId: { tournamentId: tournament.id, teamId: team.id } },
          create: {
            organizationId: orgId,
            tournamentId: tournament.id,
            teamId: team.id,
            status: TeamRegistrationStatus.APPROVED,
            approvedAt: new Date(),
            ...(groupId ? { groupId } : {}),
          },
          update: {
            status: TeamRegistrationStatus.APPROVED,
            ...(groupId ? { groupId } : {}),
          },
        })

        const previousSnapshot = await tx.rosterSnapshot.findFirst({
          where: {
            organizationId: orgId,
            tournamentId: tournament.id,
            teamId: team.id,
            lockedAt: { not: null },
          },
          include: { entries: { orderBy: { sortOrder: 'asc' } } },
          orderBy: { snapshotVersion: 'desc' },
        })

        const mergedEntries = new Map<
          string,
          {
            playerProfileId: string
            displayName: string
            shirtNumber: string | null
            studentIdMasked: string | null
          }
        >()

        if (!replace && previousSnapshot) {
          for (const entry of previousSnapshot.entries) {
            mergedEntries.set(entry.playerProfileId, {
              playerProfileId: entry.playerProfileId,
              displayName: entry.displayName,
              shirtNumber: entry.shirtNumber,
              studentIdMasked: entry.studentIdMasked,
            })
          }
        }

        let createdCount = 0
        for (const raw of playersInput) {
          const item = asObject(raw)
          const displayName = readRequiredString(item.displayName, 'players[].displayName')
          const shirtNumber = readOptionalString(item.shirtNumber) ?? null
          const playerIdArg = readOptionalString(item.playerId)
          const studentIdArg = readOptionalString(item.studentId)

          let player = playerIdArg
            ? await tx.playerProfile.findFirst({
                where: { id: playerIdArg.toLowerCase(), organizationId: orgId },
              })
            : null
          if (!player && studentIdArg) {
            player = await tx.playerProfile.findFirst({
              where: { organizationId: orgId, studentId: studentIdArg },
            })
          }
          if (!player) {
            player = await tx.playerProfile.findFirst({
              where: {
                organizationId: orgId,
                displayName,
                teamMemberships: { some: { organizationId: orgId, teamId: team.id, status: 'ACTIVE' } },
              },
            })
          }

          const parsedPosition = parsePlayerPosition(item.position)
          const parsedFoot = parseDominantFoot(item.dominantFoot)
          const profileUpdate: Prisma.PlayerProfileUpdateInput = {
            ...(parsedPosition !== undefined ? { position: parsedPosition } : {}),
            ...(parsedFoot !== undefined ? { dominantFoot: parsedFoot } : {}),
            ...(item.heightCm !== undefined ? { heightCm: readInt(item.heightCm, 80, 250) ?? null } : {}),
            ...(item.academicYear !== undefined
              ? { academicYear: readOptionalString(item.academicYear) ?? null }
              : {}),
            ...(item.major !== undefined ? { major: readOptionalString(item.major) ?? null } : {}),
            ...(item.ratingShooting !== undefined
              ? { ratingShooting: readInt(item.ratingShooting, 0, 99) ?? null }
              : {}),
            ...(item.ratingSpeed !== undefined
              ? { ratingSpeed: readInt(item.ratingSpeed, 0, 99) ?? null }
              : {}),
            ...(item.ratingDribbling !== undefined
              ? { ratingDribbling: readInt(item.ratingDribbling, 0, 99) ?? null }
              : {}),
            ...(item.ratingPassing !== undefined
              ? { ratingPassing: readInt(item.ratingPassing, 0, 99) ?? null }
              : {}),
            ...(item.ratingDefending !== undefined
              ? { ratingDefending: readInt(item.ratingDefending, 0, 99) ?? null }
              : {}),
          }

          if (!player) {
            player = await tx.playerProfile.create({
              data: {
                organizationId: orgId,
                displayName,
                ...(studentIdArg ? { studentId: studentIdArg, studentIdMasked: maskStudentId(studentIdArg) } : {}),
                ...(profileUpdate as Omit<Prisma.PlayerProfileUncheckedCreateInput, 'organizationId' | 'displayName'>),
              },
            })
            createdCount++
          } else if (Object.keys(profileUpdate).length) {
            player = await tx.playerProfile.update({
              where: { id: player.id },
              data: profileUpdate,
            })
          }

          await tx.teamMembership.upsert({
            where: { teamId_playerProfileId: { teamId: team.id, playerProfileId: player.id } },
            create: {
              organizationId: orgId,
              teamId: team.id,
              playerProfileId: player.id,
              position: player.position,
              status: TeamMembershipStatus.ACTIVE,
            },
            update: {
              status: TeamMembershipStatus.ACTIVE,
              removedAt: null,
              ...(player.position ? { position: player.position } : {}),
            },
          })

          mergedEntries.set(player.id, {
            playerProfileId: player.id,
            displayName: player.displayName,
            shirtNumber: shirtNumber ?? mergedEntries.get(player.id)?.shirtNumber ?? null,
            studentIdMasked:
              player.studentIdMasked ?? mergedEntries.get(player.id)?.studentIdMasked ?? null,
          })
        }

        const entryList = [...mergedEntries.values()]
        const { snapshot } = await this.publishLockedRosterSnapshotInTx(tx, {
          organizationId: orgId,
          tournamentId: tournament.id,
          teamId: team.id,
          teamRegistrationId: registration.id,
          entries: entryList,
          hashTag: 'mcp-sync-roster',
        })

        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorType: AuditActorType.ADMIN,
            actorUserId: auth.session.userId,
            action: 'MCP_ROSTER_SYNCED',
            targetType: 'RosterSnapshot',
            targetId: snapshot.id,
            afterSummary: {
              teamId: team.id,
              tournamentId: tournament.id,
              snapshotVersion: snapshot.snapshotVersion,
              totalPlayers: entryList.length,
              createdCount,
              replace,
            },
            reason: readOptionalString(args.reason) ?? 'AI管理员同步并锁定赛事球队名单',
            requestId,
            source: 'MCP',
          },
        })

        return { team, snapshot, entryList, createdCount }
      })

      return formatMcpExecutionResult({
        summary: `已锁定名单【${tournament.name} · ${result.team.name}】共 ${result.entryList.length} 名球员（v${result.snapshot.snapshotVersion}）`,
        primary: {
          teamId: result.team.id,
          teamName: result.team.name,
          tournamentId: tournament.id,
          rosterSnapshotId: result.snapshot.id,
          snapshotVersion: result.snapshot.snapshotVersion,
          playerCount: result.entryList.length,
        },
        details: [
          `操作模式：${replace ? '全量替换锁定名单' : '追加/更新并生成新锁定快照'}（新建球员 ${result.createdCount} 人）`,
          `名单球员：${result.entryList.map((p) => `${p.shirtNumber ? `#${p.shirtNumber} ` : ''}${p.displayName}`).join('、')}`,
        ],
        data: {
          teamId: result.team.id,
          rosterSnapshotId: result.snapshot.id,
          players: result.entryList,
        },
      })
    }

    throw badRequest(`不支持的球队与名单操作：${action}`)
  }

  async managePlayer(
    auth: McpAuthContext,
    args: JsonObject,
    requestId: string,
  ): Promise<McpToolExecutionResult> {
    const orgId = auth.session.organizationId
    const playerIdArg = readOptionalString(args.playerId)
    const displayNameArg = readOptionalString(args.displayName)
    const newDisplayName = readOptionalString(args.newDisplayName)
    const studentIdArg = readOptionalString(args.studentId)
    const teamQuery = readOptionalString(args.teamId) ?? readOptionalString(args.teamName)
    const shirtNumberArg = readOptionalString(args.shirtNumber)

    const result = await this.prisma.$transaction(async (tx) => {
      const targetTeam = teamQuery ? await this.findOrCreateTeam(tx, orgId, teamQuery) : null

      let existing = playerIdArg
        ? await tx.playerProfile.findFirst({
            where: { id: playerIdArg.toLowerCase(), organizationId: orgId },
          })
        : null
      if (!existing && studentIdArg) {
        existing = await tx.playerProfile.findFirst({
          where: { organizationId: orgId, studentId: studentIdArg },
        })
      }
      if (!existing && displayNameArg) {
        const candidates = await tx.playerProfile.findMany({
          where: {
            organizationId: orgId,
            displayName: displayNameArg,
            ...(targetTeam
              ? { teamMemberships: { some: { organizationId: orgId, teamId: targetTeam.id } } }
              : {}),
          },
          take: 5,
        })
        if (candidates.length === 1) existing = candidates[0]!
        else if (candidates.length > 1) {
          throw conflict(`存在多位同名球员「${displayNameArg}」，请补充 teamName 或 playerId`)
        }
      }

      const patchData: Prisma.PlayerProfileUncheckedUpdateInput = {}
      if (newDisplayName) patchData.displayName = newDisplayName
      else if (!existing && displayNameArg) patchData.displayName = displayNameArg
      if (args.jerseyName !== undefined) patchData.jerseyName = readOptionalString(args.jerseyName) ?? null
      if (args.position !== undefined) {
        const parsed = parsePlayerPosition(args.position)
        if (parsed !== undefined) patchData.position = parsed
      }
      if (args.secondaryPosition !== undefined) {
        const parsed = parsePlayerPosition(args.secondaryPosition)
        if (parsed !== undefined) patchData.secondaryPosition = parsed
      }
      if (args.dominantFoot !== undefined) {
        const parsed = parseDominantFoot(args.dominantFoot)
        if (parsed !== undefined) patchData.dominantFoot = parsed
      }
      if (args.heightCm !== undefined) patchData.heightCm = readInt(args.heightCm, 80, 250) ?? null
      if (args.academicYear !== undefined) {
        patchData.academicYear = readOptionalString(args.academicYear) ?? null
      }
      if (args.major !== undefined) patchData.major = readOptionalString(args.major) ?? null
      if (args.hometown !== undefined) patchData.hometown = readOptionalString(args.hometown) ?? null
      if (args.bio !== undefined) patchData.bio = readOptionalString(args.bio) ?? null
      if (args.profileColor !== undefined) {
        patchData.profileColor = validateColor(readOptionalString(args.profileColor))
      }
      if (args.studentId !== undefined) {
        patchData.studentId = studentIdArg ?? null
        patchData.studentIdMasked = maskStudentId(studentIdArg ?? null)
      }
      if (args.ratingShooting !== undefined) {
        patchData.ratingShooting = readInt(args.ratingShooting, 0, 99) ?? null
      }
      if (args.ratingSpeed !== undefined) {
        patchData.ratingSpeed = readInt(args.ratingSpeed, 0, 99) ?? null
      }
      if (args.ratingDribbling !== undefined) {
        patchData.ratingDribbling = readInt(args.ratingDribbling, 0, 99) ?? null
      }
      if (args.ratingPassing !== undefined) {
        patchData.ratingPassing = readInt(args.ratingPassing, 0, 99) ?? null
      }
      if (args.ratingDefending !== undefined) {
        patchData.ratingDefending = readInt(args.ratingDefending, 0, 99) ?? null
      }

      let player
      let mode: 'CREATED' | 'UPDATED'
      if (existing) {
        player = Object.keys(patchData).length
          ? await tx.playerProfile.update({ where: { id: existing.id }, data: patchData })
          : existing
        mode = 'UPDATED'
      } else {
        const finalName = newDisplayName ?? displayNameArg
        if (!finalName) throw badRequest('新建球员必须提供 displayName')
        player = await tx.playerProfile.create({
          data: {
            organizationId: orgId,
            displayName: finalName,
            ...(patchData as Omit<Prisma.PlayerProfileUncheckedCreateInput, 'organizationId' | 'displayName'>),
          },
        })
        mode = 'CREATED'
      }

      if (targetTeam) {
        await tx.teamMembership.upsert({
          where: { teamId_playerProfileId: { teamId: targetTeam.id, playerProfileId: player.id } },
          create: {
            organizationId: orgId,
            teamId: targetTeam.id,
            playerProfileId: player.id,
            position: player.position,
            status: TeamMembershipStatus.ACTIVE,
          },
          update: {
            status: TeamMembershipStatus.ACTIVE,
            removedAt: null,
            ...(player.position ? { position: player.position } : {}),
          },
        })
      }

      if (shirtNumberArg !== undefined || newDisplayName) {
        const tournamentFilter =
          args.tournamentId || args.tournamentName
            ? await this.resolveTournament(orgId, {
                tournamentId: readOptionalString(args.tournamentId),
                tournamentName: readOptionalString(args.tournamentName),
              })
            : null
        const entryPatch: { shirtNumber?: string | null; displayName?: string } = {
          ...(shirtNumberArg !== undefined ? { shirtNumber: shirtNumberArg || null } : {}),
          ...(newDisplayName ? { displayName: player.displayName } : {}),
        }
        await tx.rosterSnapshotEntry.updateMany({
          where: {
            organizationId: orgId,
            playerProfileId: player.id,
            rosterSnapshot: {
              lockedAt: null,
              ...(tournamentFilter ? { tournamentId: tournamentFilter.id } : {}),
              ...(targetTeam ? { teamId: targetTeam.id } : {}),
            },
          },
          data: entryPatch,
        })

        const lockedSnap = await tx.rosterSnapshot.findFirst({
          where: {
            organizationId: orgId,
            lockedAt: { not: null },
            ...(tournamentFilter ? { tournamentId: tournamentFilter.id } : {}),
            ...(targetTeam ? { teamId: targetTeam.id } : {}),
            entries: { some: { playerProfileId: player.id } },
          },
          include: { entries: { orderBy: { sortOrder: 'asc' } } },
          orderBy: [{ snapshotVersion: 'desc' }, { createdAt: 'desc' }],
        })

        if (lockedSnap) {
          const latestForTeam = await tx.rosterSnapshot.findFirst({
            where: {
              organizationId: orgId,
              tournamentId: lockedSnap.tournamentId,
              teamId: lockedSnap.teamId,
              lockedAt: { not: null },
            },
            orderBy: { snapshotVersion: 'desc' },
            select: { id: true },
          })
          const currentEntry = lockedSnap.entries.find((e) => e.playerProfileId === player.id)
          const targetShirt =
            shirtNumberArg !== undefined ? shirtNumberArg || null : (currentEntry?.shirtNumber ?? null)
          const targetName = newDisplayName
            ? player.displayName
            : (currentEntry?.displayName ?? player.displayName)
          if (
            latestForTeam?.id === lockedSnap.id &&
            currentEntry &&
            (currentEntry.shirtNumber !== targetShirt || currentEntry.displayName !== targetName)
          ) {
            await this.publishLockedRosterSnapshotInTx(tx, {
              organizationId: orgId,
              tournamentId: lockedSnap.tournamentId,
              teamId: lockedSnap.teamId,
              teamRegistrationId: lockedSnap.teamRegistrationId,
              hashTag: 'mcp-player-update',
              entries: lockedSnap.entries.map((entry) =>
                entry.playerProfileId === player.id
                  ? {
                      playerProfileId: entry.playerProfileId,
                      displayName: targetName,
                      shirtNumber: targetShirt,
                      studentIdMasked: player.studentIdMasked ?? entry.studentIdMasked,
                    }
                  : {
                      playerProfileId: entry.playerProfileId,
                      displayName: entry.displayName,
                      shirtNumber: entry.shirtNumber,
                      studentIdMasked: entry.studentIdMasked,
                    },
              ),
            })
          }
        }
      }

      await tx.auditLog.create({
        data: {
          organizationId: orgId,
          actorType: AuditActorType.ADMIN,
          actorUserId: auth.session.userId,
          action: mode === 'CREATED' ? 'PLAYER_CREATED' : 'PLAYER_PROFILE_UPDATED',
          targetType: 'PlayerProfile',
          targetId: player.id,
          afterSummary: {
            displayName: player.displayName,
            position: player.position,
            teamId: targetTeam?.id ?? null,
          },
          reason: readOptionalString(args.reason) ?? 'AI管理员维护球员档案与能力值',
          requestId,
          source: 'MCP',
        },
      })

      return { player, mode, targetTeam }
    })

    const p = result.player
    const ratingsText = [
      p.ratingShooting !== null ? `射门${p.ratingShooting}` : null,
      p.ratingSpeed !== null ? `速度${p.ratingSpeed}` : null,
      p.ratingDribbling !== null ? `盘带${p.ratingDribbling}` : null,
      p.ratingPassing !== null ? `传球${p.ratingPassing}` : null,
      p.ratingDefending !== null ? `防守${p.ratingDefending}` : null,
    ]
      .filter(Boolean)
      .join(' / ')

    return formatMcpExecutionResult({
      summary: `球员档案已${result.mode === 'CREATED' ? '新建' : '更新'}：${p.displayName}${shirtNumberArg ? ` #${shirtNumberArg}` : ''}`,
      primary: {
        playerId: p.id,
        displayName: p.displayName,
        position: p.position,
        shirtNumber: shirtNumberArg ?? null,
        teamName: result.targetTeam?.name ?? null,
        mode: result.mode,
      },
      details: [
        `位置：${p.position ?? '未设'} · 惯用脚：${p.dominantFoot ?? '未设'} · 身高：${p.heightCm ? `${p.heightCm}cm` : '未设'}`,
        ...(ratingsText ? [`五维能力值：${ratingsText}`] : []),
        ...(result.targetTeam ? [`所属球队：${result.targetTeam.name}`] : []),
      ],
      data: { player: p },
    })
  }

  private async resolveTournament(
    organizationId: string,
    selector: { tournamentId?: string | undefined; tournamentName?: string | undefined },
  ) {
    if (selector.tournamentId) {
      const id = selector.tournamentId.trim().toLowerCase()
      if (!isUUID(id)) throw badRequest('tournamentId 必须是有效的 UUID')
      const row = await this.prisma.tournament.findFirst({
        where: { id, organizationId },
      })
      if (!row) throw notFound('未找到指定的赛事')
      return row
    }

    const candidates = await this.prisma.tournament.findMany({
      where: { organizationId },
      include: { season: true, competitionDefinition: true },
      orderBy: [{ featuredAt: 'desc' }, { createdAt: 'desc' }],
    })
    if (!candidates.length) throw notFound('当前组织下尚未创建任何赛事')

    if (!selector.tournamentName) {
      if (candidates.length === 1) return candidates[0]!
      const featured = candidates.find((t) => t.featuredAt && t.status === 'PUBLISHED')
      if (featured) return featured
      const published = candidates.filter((t) => t.status === 'PUBLISHED' && !t.season.isDemo)
      if (published.length === 1) return published[0]!
      throw badRequest(
        `当前存在多个赛事，请指定 tournamentName 或 tournamentId：${candidates
          .slice(0, 8)
          .map((t) => `${t.name}(${t.id})`)
          .join('、')}`,
      )
    }

    const q = normalizeLookupText(selector.tournamentName)
    const exact = candidates.filter(
      (t) =>
        normalizeLookupText(t.name) === q ||
        normalizeLookupText(t.tournamentCode) === q,
    )
    if (exact.length === 1) return exact[0]!

    const matched = candidates.filter(
      (t) =>
        normalizeLookupText(t.name).includes(q) ||
        normalizeLookupText(t.tournamentCode).includes(q) ||
        normalizeLookupText(t.competitionDefinition?.cupName ?? '').includes(q),
    )
    if (matched.length === 1) return matched[0]!
    if (matched.length > 1) {
      const nonDemo = matched.filter((t) => !t.season.isDemo)
      if (nonDemo.length === 1) return nonDemo[0]!
      throw conflict(
        `匹配到多个名称相近的赛事，请更具体或传入 tournamentId：${matched
          .slice(0, 6)
          .map((t) => `${t.name}(${t.id})`)
          .join('、')}`,
      )
    }
    throw notFound(`未找到名称匹配「${selector.tournamentName}」的赛事`)
  }

  private async resolveMatch(organizationId: string, args: JsonObject) {
    const matchIdArg = readOptionalString(args.matchId)
    const matchInclude = {
      tournament: { include: { season: true } },
      stage: true,
      group: true,
      round: true,
      homeTeam: true,
      awayTeam: true,
      venue: true,
    } as const

    if (matchIdArg) {
      if (!isUUID(matchIdArg)) throw badRequest('matchId 必须是有效的 UUID')
      const match = await this.prisma.match.findFirst({
        where: { id: matchIdArg.toLowerCase(), organizationId },
        include: matchInclude,
      })
      if (!match) throw notFound('未找到指定编号的比赛')
      return { match, swapped: false }
    }

    const tournament =
      args.tournamentId || args.tournamentName
        ? await this.resolveTournament(organizationId, {
            tournamentId: readOptionalString(args.tournamentId),
            tournamentName: readOptionalString(args.tournamentName),
          })
        : null

    const matchCodeArg = readOptionalString(args.matchCode)
    const dateArg = readOptionalString(args.date)
    const dateRange = dateArg ? parseDateFilterRange(dateArg) : null
    const homeQuery = readOptionalString(args.homeTeam)
    const awayQuery = readOptionalString(args.awayTeam)
    const singleTeamQuery = readOptionalString(args.team)

    const candidates = await this.prisma.match.findMany({
      where: {
        organizationId,
        ...(tournament ? { tournamentId: tournament.id } : {}),
        ...(dateRange ? { scheduledStartAt: { gte: dateRange.start, lte: dateRange.end } } : {}),
      },
      include: matchInclude,
      orderBy: [{ scheduledStartAt: 'desc' }, { createdAt: 'desc' }],
      take: 300,
    })

    let filtered = candidates
    if (matchCodeArg) {
      const codeNorm = normalizeLookupText(matchCodeArg)
      const exactCode = filtered.filter((m) => normalizeLookupText(m.matchCode) === codeNorm)
      const suffixCode = exactCode.length
        ? exactCode
        : filtered.filter((m) => normalizeLookupText(m.matchCode).endsWith(codeNorm))
      filtered = suffixCode
    }

    const scored = filtered
      .map((match) => {
        if (homeQuery && awayQuery) {
          if (!match.homeTeam || !match.awayTeam) return { match, score: 0, swapped: false }
          const normal =
            Math.min(
              teamMatchScore(match.homeTeam, homeQuery),
              teamMatchScore(match.awayTeam, awayQuery),
            ) > 0
              ? teamMatchScore(match.homeTeam, homeQuery) + teamMatchScore(match.awayTeam, awayQuery)
              : 0
          const swapped =
            Math.min(
              teamMatchScore(match.homeTeam, awayQuery),
              teamMatchScore(match.awayTeam, homeQuery),
            ) > 0
              ? teamMatchScore(match.homeTeam, awayQuery) + teamMatchScore(match.awayTeam, homeQuery)
              : 0
          if (normal === 0 && swapped === 0) return { match, score: 0, swapped: false }
          return swapped > normal
            ? { match, score: swapped, swapped: true }
            : { match, score: normal, swapped: false }
        }
        if (singleTeamQuery) {
          const hs = match.homeTeam ? teamMatchScore(match.homeTeam, singleTeamQuery) : 0
          const as = match.awayTeam ? teamMatchScore(match.awayTeam, singleTeamQuery) : 0
          const best = Math.max(hs, as)
          return { match, score: best, swapped: false }
        }
        return { match, score: matchCodeArg ? 500 : 100, swapped: false }
      })
      .filter((entry) => entry.score > 0)

    if (!scored.length) {
      throw notFound('未找到符合条件的比赛，请先调用 xq_overview_and_search 确认赛程和队名')
    }

    const maxScore = Math.max(...scored.map((s) => s.score))
    let best = scored.filter((s) => s.score === maxScore)

    if (best.length > 1) {
      const nonDemo = best.filter((s) => !s.match.tournament.season.isDemo)
      if (nonDemo.length >= 1) best = nonDemo
    }
    if (best.length > 1) {
      const nonCancelled = best.filter((s) => s.match.status !== 'CANCELLED')
      if (nonCancelled.length >= 1) best = nonCancelled
    }
    if (best.length === 1) {
      return { match: best[0]!.match, swapped: best[0]!.swapped }
    }

    throw conflict(
      `匹配到 ${best.length} 场候选比赛，请补充 matchId、matchCode、tournamentName 或 date：\n` +
        best
          .slice(0, 6)
          .map(
            (s) =>
              `- [${s.match.matchCode}] ${s.match.homeTeam?.name ?? '待定'} vs ${s.match.awayTeam?.name ?? '待定'}（${s.match.tournament.name} · ${formatChinaDateTime(s.match.scheduledStartAt) ?? '时间待定'} · id:${s.match.id}）`,
          )
          .join('\n'),
    )
  }

  private resolveEventSide(
    teamArg: string | undefined,
    homeTeam: { id: string; teamCode: string; name: string; shortName: string | null },
    awayTeam: { id: string; teamCode: string; name: string; shortName: string | null },
    swapped: boolean,
    index: number,
  ): 'HOME' | 'AWAY' {
    if (!teamArg) throw badRequest(`第 ${index} 条事件缺少 team 参数`)
    const upper = teamArg.trim().toUpperCase()
    if (upper === 'HOME') return swapped ? 'AWAY' : 'HOME'
    if (upper === 'AWAY') return swapped ? 'HOME' : 'AWAY'

    const homeScore = teamMatchScore(homeTeam, teamArg)
    const awayScore = teamMatchScore(awayTeam, teamArg)
    if (homeScore > awayScore && homeScore > 0) return 'HOME'
    if (awayScore > homeScore && awayScore > 0) return 'AWAY'
    throw badRequest(
      `第 ${index} 条事件的球队「${teamArg}」无法在本场「${homeTeam.name} vs ${awayTeam.name}」中唯一识别`,
    )
  }

  private async publishLockedRosterSnapshotInTx(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string
      tournamentId: string
      teamId: string
      teamRegistrationId: string
      entries: MatchSnapshotEntryInput[]
      now?: Date | undefined
      hashTag: string
    },
  ) {
    const now = params.now ?? new Date()
    const [latestSub, latestSnap] = await Promise.all([
      tx.rosterSubmission.findFirst({
        where: { teamRegistrationId: params.teamRegistrationId },
        orderBy: { submissionVersion: 'desc' },
        select: { submissionVersion: true },
      }),
      tx.rosterSnapshot.findFirst({
        where: { tournamentId: params.tournamentId, teamId: params.teamId },
        orderBy: { snapshotVersion: 'desc' },
        select: { snapshotVersion: true },
      }),
    ])
    const subVersion = (latestSub?.submissionVersion ?? 0) + 1
    const snapVersion = (latestSnap?.snapshotVersion ?? 0) + 1
    const sourceFileHash = createHash('sha256')
      .update(
        JSON.stringify({
          hashTag: params.hashTag,
          registrationId: params.teamRegistrationId,
          subVersion,
          snapVersion,
          nonce: randomUUID(),
          entries: params.entries.map((e) => ({
            id: e.playerProfileId,
            shirt: e.shirtNumber,
            name: e.displayName,
          })),
        }),
      )
      .digest('hex')

    const submission = await tx.rosterSubmission.create({
      data: {
        organizationId: params.organizationId,
        teamRegistrationId: params.teamRegistrationId,
        submissionVersion: subVersion,
        status: RosterSubmissionStatus.LOCKED,
        sourceFileHash,
        submittedAt: now,
        approvedAt: now,
        lockedAt: now,
      },
    })

    if (params.entries.length > 0) {
      await tx.rosterEntry.createMany({
        data: params.entries.map((entry, sortOrder) => ({
          organizationId: params.organizationId,
          rosterSubmissionId: submission.id,
          playerProfileId: entry.playerProfileId,
          shirtNumber: entry.shirtNumber,
          sortOrder,
        })),
      })
    }

    // Existing PostgreSQL triggers forbid inserting entries into an already-locked snapshot;
    // create unlocked first, populate entries, then transition lockedAt -> now.
    const createdSnapshot = await tx.rosterSnapshot.create({
      data: {
        organizationId: params.organizationId,
        tournamentId: params.tournamentId,
        teamId: params.teamId,
        teamRegistrationId: params.teamRegistrationId,
        rosterSubmissionId: submission.id,
        snapshotVersion: snapVersion,
        sourceFileHash,
        lockedAt: null,
      },
    })

    if (params.entries.length > 0) {
      await tx.rosterSnapshotEntry.createMany({
        data: params.entries.map((entry, sortOrder) => ({
          organizationId: params.organizationId,
          rosterSnapshotId: createdSnapshot.id,
          playerProfileId: entry.playerProfileId,
          displayName: entry.displayName,
          shirtNumber: entry.shirtNumber,
          studentIdMasked: entry.studentIdMasked ?? null,
          sortOrder,
        })),
      })
    }

    const snapshot = await tx.rosterSnapshot.update({
      where: { id: createdSnapshot.id },
      data: { lockedAt: now },
      include: { entries: { orderBy: { sortOrder: 'asc' } } },
    })

    return { submission, snapshot }
  }

  private async ensureLockedRosterSnapshot(
    tx: Prisma.TransactionClient,
    organizationId: string,
    tournamentId: string,
    teamId: string,
    existingSnapshotId?: string,
  ): Promise<{ id: string; teamRegistrationId: string; entries: SnapshotEntryRow[] }> {
    let existingEmpty: { id: string; teamRegistrationId: string; entries: SnapshotEntryRow[] } | null = null
    if (existingSnapshotId) {
      const snap = await tx.rosterSnapshot.findFirst({
        where: { id: existingSnapshotId, organizationId },
        include: { entries: { orderBy: { sortOrder: 'asc' } } },
      })
      if (snap && snap.entries.length > 0) return snap
      if (snap) existingEmpty = snap
    }

    const latestNonEmpty = await tx.rosterSnapshot.findFirst({
      where: {
        organizationId,
        tournamentId,
        teamId,
        lockedAt: { not: null },
        entries: { some: {} },
      },
      include: { entries: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { snapshotVersion: 'desc' },
    })
    if (latestNonEmpty) return latestNonEmpty

    const registration = await tx.teamRegistration.upsert({
      where: { tournamentId_teamId: { tournamentId, teamId } },
      create: {
        organizationId,
        tournamentId,
        teamId,
        status: TeamRegistrationStatus.APPROVED,
        approvedAt: new Date(),
      },
      update: { status: TeamRegistrationStatus.APPROVED },
    })

    const memberships = await tx.teamMembership.findMany({
      where: { organizationId, teamId, status: 'ACTIVE', playerProfileId: { not: null } },
      include: {
        playerProfile: { select: { id: true, displayName: true, studentIdMasked: true } },
      },
      orderBy: { joinedAt: 'asc' },
    })

    const validMembers = memberships.filter((m) => m.playerProfile)
    if (validMembers.length === 0 && existingEmpty) return existingEmpty

    const { snapshot } = await this.publishLockedRosterSnapshotInTx(tx, {
      organizationId,
      tournamentId,
      teamId,
      teamRegistrationId: registration.id,
      hashTag: 'mcp-auto-lock',
      entries: validMembers.map((m) => ({
        playerProfileId: m.playerProfile!.id,
        displayName: m.playerProfile!.displayName,
        shirtNumber: null,
        studentIdMasked: m.playerProfile!.studentIdMasked,
      })),
    })
    return snapshot
  }

  private async resolveOrCreateMatchPlayer(
    tx: Prisma.TransactionClient,
    organizationId: string,
    teamId: string,
    snapshot: MatchSnapshotContext,
    input: {
      playerId?: string | undefined
      displayName?: string | undefined
      shirtNumber?: string | undefined
    },
  ): Promise<{ playerId: string; displayName: string; shirtNumber: string | null; label: string; created: boolean }> {
    const shirt = input.shirtNumber?.trim() || null
    const name = input.displayName?.trim() || ''

    if (input.playerId) {
      if (!isUUID(input.playerId)) throw badRequest(`无效球员 ID：${input.playerId}`)
      const id = input.playerId.toLowerCase()
      const inSnap = snapshot.entries.find((e) => e.playerProfileId === id)
      if (inSnap) {
        return {
          playerId: id,
          displayName: inSnap.displayName,
          shirtNumber: shirt ?? inSnap.shirtNumber,
          label: `${(shirt ?? inSnap.shirtNumber) ? `#${shirt ?? inSnap.shirtNumber} ` : ''}${inSnap.displayName}`,
          created: false,
        }
      }
      const profile = await tx.playerProfile.findFirst({
        where: { id, organizationId },
      })
      if (!profile) throw notFound(`未找到球员 ${input.playerId}`)
      await this.addPlayerToTeamAndSnapshot(tx, organizationId, teamId, snapshot, profile, shirt)
      return {
        playerId: profile.id,
        displayName: profile.displayName,
        shirtNumber: shirt,
        label: `${shirt ? `#${shirt} ` : ''}${profile.displayName}`,
        created: false,
      }
    }

    const nameNorm = name ? normalizeLookupText(name) : ''
    const snapMatches = snapshot.entries.filter((e) => {
      const eName = normalizeLookupText(e.displayName)
      const eShirt = e.shirtNumber?.trim() || ''
      if (nameNorm && shirt) return eName === nameNorm && eShirt === shirt
      if (nameNorm) return eName === nameNorm
      if (shirt) return eShirt === shirt
      return false
    })

    if (snapMatches.length === 1) {
      const m = snapMatches[0]!
      const num = shirt ?? m.shirtNumber
      return {
        playerId: m.playerProfileId,
        displayName: m.displayName,
        shirtNumber: num,
        label: `${num ? `#${num} ` : ''}${m.displayName}`,
        created: false,
      }
    }

    if (nameNorm && shirt) {
      const byNameOnly = snapshot.entries.filter((e) => normalizeLookupText(e.displayName) === nameNorm)
      if (byNameOnly.length === 1) {
        const m = byNameOnly[0]!
        if (!m.shirtNumber && !snapshot.frozenByReport) {
          m.shirtNumber = shirt
          snapshot.dirty = true
        }
        return {
          playerId: m.playerProfileId,
          displayName: m.displayName,
          shirtNumber: shirt,
          label: `#${shirt} ${m.displayName}`,
          created: false,
        }
      }
    }

    if (snapMatches.length > 1) {
      throw conflict(`本队名单中存在多名匹配球员（${snapMatches.map((m) => m.displayName).join('、')}），请补充球衣号或姓名`)
    }

    if (nameNorm) {
      const member = await tx.teamMembership.findFirst({
        where: {
          organizationId,
          teamId,
          status: 'ACTIVE',
          playerProfile: { displayName: name },
        },
        include: { playerProfile: true },
      })
      if (member?.playerProfile) {
        await this.addPlayerToTeamAndSnapshot(
          tx,
          organizationId,
          teamId,
          snapshot,
          member.playerProfile,
          shirt,
        )
        return {
          playerId: member.playerProfile.id,
          displayName: member.playerProfile.displayName,
          shirtNumber: shirt,
          label: `${shirt ? `#${shirt} ` : ''}${member.playerProfile.displayName}`,
          created: false,
        }
      }
    }

    const finalName = name || (shirt ? `${shirt}号` : '')
    if (!finalName) throw badRequest('事件或出场球员缺少姓名与球衣号码')

    const createdProfile = await tx.playerProfile.create({
      data: { organizationId, displayName: finalName },
    })
    await this.addPlayerToTeamAndSnapshot(
      tx,
      organizationId,
      teamId,
      snapshot,
      createdProfile,
      shirt,
    )
    return {
      playerId: createdProfile.id,
      displayName: createdProfile.displayName,
      shirtNumber: shirt,
      label: `${shirt ? `#${shirt} ` : ''}${createdProfile.displayName}`,
      created: true,
    }
  }

  private async addPlayerToTeamAndSnapshot(
    tx: Prisma.TransactionClient,
    organizationId: string,
    teamId: string,
    snapshot: MatchSnapshotContext,
    player: {
      id: string
      displayName: string
      position: Prisma.PlayerProfileGetPayload<Record<string, never>>['position']
      studentIdMasked?: string | null
    },
    shirtNumber: string | null,
  ) {
    await tx.teamMembership.upsert({
      where: { teamId_playerProfileId: { teamId, playerProfileId: player.id } },
      create: {
        organizationId,
        teamId,
        playerProfileId: player.id,
        position: player.position,
        status: TeamMembershipStatus.ACTIVE,
      },
      update: { status: TeamMembershipStatus.ACTIVE, removedAt: null },
    })

    if (!snapshot.entries.some((e) => e.playerProfileId === player.id)) {
      if (snapshot.frozenByReport) {
        throw conflict(
          '该比赛已有历史战报并锁定了原参赛名单，不能直接向已锁定名单追加新球员；请改用本场锁定名单内球员。',
        )
      }
      snapshot.entries.push({
        playerProfileId: player.id,
        displayName: player.displayName,
        shirtNumber,
        studentIdMasked: player.studentIdMasked ?? null,
      })
      snapshot.dirty = true
    }
  }

  private async findSingleTeamInTx(tx: Prisma.TransactionClient, organizationId: string, query: string) {
    const teams = await tx.team.findMany({ where: { organizationId } })
    const scored = teams
      .map((team) => ({ team, score: teamMatchScore(team, query) }))
      .filter((item) => item.score > 0)
    if (!scored.length) return null
    const max = Math.max(...scored.map((s) => s.score))
    const best = scored.filter((s) => s.score === max)
    if (best.length === 1) return best[0]!.team
    throw conflict(`球队「${query}」匹配到多个候选：${best.map((b) => b.team.name).join('、')}`)
  }

  private async findOrCreateTeam(
    tx: Prisma.TransactionClient,
    organizationId: string,
    query: string,
    tournamentId?: string,
  ) {
    const found = await this.findSingleTeamInTx(tx, organizationId, query)
    const team =
      found ??
      (await tx.team.create({
        data: {
          organizationId,
          teamCode: generateCode('TEAM', query),
          name: query.trim(),
        },
      }))

    if (tournamentId) {
      await tx.teamRegistration.upsert({
        where: { tournamentId_teamId: { tournamentId, teamId: team.id } },
        create: {
          organizationId,
          tournamentId,
          teamId: team.id,
          status: TeamRegistrationStatus.APPROVED,
          approvedAt: new Date(),
        },
        update: {},
      })
    }

    return team
  }

  private async findOrCreateVenue(tx: Prisma.TransactionClient, organizationId: string, name: string) {
    const clean = name.trim()
    const existing = await tx.venue.findFirst({
      where: {
        organizationId,
        OR: [{ name: { equals: clean, mode: 'insensitive' } }, { venueCode: { equals: clean, mode: 'insensitive' } }],
      },
    })
    if (existing) return existing
    return tx.venue.create({
      data: {
        organizationId,
        venueCode: generateCode('FIELD', clean),
        name: clean,
      },
    })
  }

  private async findOrCreateStage(
    tx: Prisma.TransactionClient,
    organizationId: string,
    tournamentId: string,
    type: StageType,
    name?: string,
  ) {
    const existing = await tx.stage.findFirst({
      where: { organizationId, tournamentId, type },
      orderBy: { sortOrder: 'asc' },
    })
    if (existing) return existing
    return tx.stage.create({
      data: {
        organizationId,
        tournamentId,
        stageCode: type === StageType.KNOCKOUT ? 'KNOCKOUT' : 'GROUP',
        name: name?.trim() || (type === StageType.KNOCKOUT ? '淘汰赛' : '小组赛'),
        type,
        sortOrder: type === StageType.KNOCKOUT ? 2 : 1,
      },
    })
  }

  private async findOrCreateGroup(
    tx: Prisma.TransactionClient,
    organizationId: string,
    stageId: string,
    name: string,
  ) {
    const clean = name.trim()
    const existing = await tx.tournamentGroup.findFirst({
      where: {
        organizationId,
        stageId,
        OR: [{ name: { equals: clean, mode: 'insensitive' } }, { groupCode: { equals: clean, mode: 'insensitive' } }],
      },
    })
    if (existing) return existing
    const count = await tx.tournamentGroup.count({ where: { organizationId, stageId } })
    const code = clean.replace(/\s|组/g, '').toUpperCase().slice(0, 16) || `G${count + 1}`
    return tx.tournamentGroup.create({
      data: {
        organizationId,
        stageId,
        groupCode: code,
        name: clean,
        sortOrder: count + 1,
      },
    })
  }

  private async findOrCreateRound(
    tx: Prisma.TransactionClient,
    organizationId: string,
    stageId: string,
    roundNumber?: number,
    roundName?: string,
  ) {
    if (roundNumber !== undefined) {
      const existing = await tx.competitionRound.findUnique({
        where: { stageId_roundNumber: { stageId, roundNumber } },
      })
      if (existing) return existing
      return tx.competitionRound.create({
        data: {
          organizationId,
          stageId,
          roundNumber,
          name: roundName?.trim() || `第${roundNumber}轮`,
        },
      })
    }

    const cleanName = roundName?.trim()
    if (!cleanName) throw badRequest('请提供 roundNumber 或 roundName')
    const existing = await tx.competitionRound.findFirst({
      where: { organizationId, stageId, name: { equals: cleanName, mode: 'insensitive' } },
    })
    if (existing) return existing

    const maxRound = await tx.competitionRound.findFirst({
      where: { organizationId, stageId },
      orderBy: { roundNumber: 'desc' },
      select: { roundNumber: true },
    })
    return tx.competitionRound.create({
      data: {
        organizationId,
        stageId,
        roundNumber: (maxRound?.roundNumber ?? 0) + 1,
        name: cleanName,
      },
    })
  }

  private async resolveOrCreateSeason(
    tx: Prisma.TransactionClient,
    organizationId: string,
    selector: {
      seasonId?: string | undefined
      seasonCode?: string | undefined
      seasonName?: string | undefined
    },
  ) {
    if (selector.seasonId) {
      if (!isUUID(selector.seasonId)) throw badRequest('seasonId 必须是有效的 UUID')
      const row = await tx.season.findFirst({
        where: { id: selector.seasonId.toLowerCase(), organizationId },
      })
      if (!row) throw notFound('指定的赛季不存在')
      return row
    }
    if (selector.seasonCode || selector.seasonName) {
      const existing = await tx.season.findFirst({
        where: {
          organizationId,
          OR: [
            ...(selector.seasonCode ? [{ seasonCode: selector.seasonCode.trim() }] : []),
            ...(selector.seasonName ? [{ name: selector.seasonName.trim() }] : []),
          ],
        },
      })
      if (existing) return existing
      const name = selector.seasonName?.trim() || selector.seasonCode!.trim()
      const code = selector.seasonCode?.trim() || generateCode('S', name).slice(0, 32)
      return tx.season.create({
        data: { organizationId, seasonCode: code, name },
      })
    }

    const latest = await tx.season.findFirst({
      where: { organizationId, isDemo: false },
      orderBy: { createdAt: 'desc' },
    })
    if (latest) return latest

    const year = String(new Date().getFullYear())
    return tx.season.upsert({
      where: { organizationId_seasonCode: { organizationId, seasonCode: year } },
      create: { organizationId, seasonCode: year, name: `${year} 赛季` },
      update: {},
    })
  }
}

type SnapshotEntryRow = Prisma.RosterSnapshotEntryGetPayload<Record<string, never>>

interface MatchSnapshotEntryInput {
  playerProfileId: string
  displayName: string
  shirtNumber: string | null
  studentIdMasked?: string | null | undefined
}

interface MatchSnapshotContext {
  id: string
  teamRegistrationId: string
  entries: Array<{
    playerProfileId: string
    displayName: string
    shirtNumber: string | null
    studentIdMasked: string | null
  }>
  dirty: boolean
  frozenByReport: boolean
}

function asObject(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as JsonObject
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

function readRequiredString(value: unknown, label: string): string {
  const s = readOptionalString(value)
  if (!s) throw badRequest(`缺少必填字段：${label}`)
  return s
}

function readInt(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const num = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isInteger(num) || num < min || num > max) {
    throw badRequest(`数值无效（需为 ${min}–${max} 的整数）：${String(value)}`)
  }
  return num
}

function validateColor(value: string | undefined): string | null {
  if (!value) return null
  if (!/^#[0-9a-f]{6}$/i.test(value)) {
    throw badRequest(`颜色须为 #RRGGBB 格式：${value}`)
  }
  return value.toUpperCase()
}

function maskStudentId(value: string | null): string | null {
  if (!value) return null
  return value.length <= 4 ? '****' : `${value.slice(0, 2)}****${value.slice(-2)}`
}

function hasValidResultsRules(ruleVersionId: string, rules: unknown): boolean {
  try {
    parseResultsRules(ruleVersionId, rules)
    return true
  } catch {
    return false
  }
}

function extractForfeitRule(rules: unknown): { winnerGoals: number; loserGoals: number } {
  const results = rules && typeof rules === 'object' ? (rules as Record<string, unknown>).results : null
  const forfeit = results && typeof results === 'object' ? (results as Record<string, unknown>).forfeit : null
  if (
    forfeit &&
    typeof forfeit === 'object' &&
    Number.isSafeInteger((forfeit as Record<string, unknown>).winnerGoals) &&
    Number.isSafeInteger((forfeit as Record<string, unknown>).loserGoals)
  ) {
    return {
      winnerGoals: Number((forfeit as Record<string, unknown>).winnerGoals),
      loserGoals: Number((forfeit as Record<string, unknown>).loserGoals),
    }
  }
  return { winnerGoals: 3, loserGoals: 0 }
}

function badRequest(message: string): ApiHttpException {
  return new ApiHttpException(HttpStatus.BAD_REQUEST, {
    code: ERROR_CODES.VALIDATION_FAILED,
    message,
  })
}

function notFound(message: string): ApiHttpException {
  return new ApiHttpException(HttpStatus.NOT_FOUND, {
    code: ERROR_CODES.NOT_FOUND,
    message,
  })
}

function conflict(message: string): ApiHttpException {
  return new ApiHttpException(HttpStatus.CONFLICT, {
    code: ERROR_CODES.CONFLICT,
    message,
  })
}
