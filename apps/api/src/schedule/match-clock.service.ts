import {
  type HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common'
import { createHash } from 'node:crypto'
import { ERROR_CODES } from '@xiaoqiu/contracts'
import { PrismaService } from '../database/prisma.service'
import { AuthService } from '../auth/auth.service'
import { AccessPolicyService } from '../auth/access-policy.service'
import { requireActiveReporter } from '../campus/reporter-quality.service'
import { ApiHttpException } from '../common/api-http.exception'
import type { Prisma } from '../generated/prisma/client'
import type { UpdateMatchLiveStateDto } from './match-clock.dto'
import {
  AUTO_START_GRACE_MS,
  MANUAL_START_HOLD,
  clockAdministrator,
  clockStartPermission,
  clockStreamPermission,
  matchClockView,
  type ClockMatch,
} from './match-clock.logic'

@Injectable()
export class MatchClockService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>
  private running = false
  private readonly logger = new Logger(MatchClockService.name)
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}
  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return
    void this.tick()
    this.timer = setInterval(() => void this.tick(), 15000)
    this.timer.unref()
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }
  private clockNow() {
    return Date.now()
  }
  private async rules(
    client: Prisma.TransactionClient,
    match: ClockMatch & { confirmedReportVersion?: number | null },
  ) {
    const binding =
      match.confirmedReportVersion == null
        ? null
        : await client.matchReportRevision.findFirst({
            where: {
              organizationId: match.organizationId,
              matchId: match.id,
              version: match.confirmedReportVersion,
            },
            select: { ruleVersionId: true },
          })
    const rule = await client.competitionRuleVersion.findFirst({
      where: {
        organizationId: match.organizationId,
        tournamentId: match.tournamentId,
        status: 'PUBLISHED',
        ...(binding ? { id: binding.ruleVersionId } : {}),
      },
      orderBy: { version: 'desc' },
      select: { rules: true },
    })
    return rule?.rules
  }
  async read(organizationId: string, matchId: string, authorization?: string) {
    const session = await this.auth.getSession(authorization)
    const match = await this.prisma.match.findFirst({
      where: {
        id: matchId,
        organizationId,
        status: { not: 'DRAFT' },
        tournament: { organizationId, status: 'PUBLISHED' },
      },
    })
    if (!match) throw failure(404, '比赛不存在')
    const now = this.clockNow()
    let permitted = clockStartPermission(session, match, now)
    let streamPermitted = clockStreamPermission(session, match)
    if ((permitted || streamPermitted) && session && !clockAdministrator(session, match)) {
      try {
        await requireActiveReporter(this.prisma, organizationId, session.userId)
      } catch (error) {
        if (error instanceof ApiHttpException && error.getStatus() === 403) {
          permitted = false
          streamPermitted = false
        } else throw error
      }
    }
    return matchClockView(
      match,
      await this.rules(this.prisma, match),
      now,
      permitted,
      streamPermitted,
    )
  }
  async start(
    authorization: string | undefined,
    matchId: string,
    clientActionId: string,
    requestId: string,
  ) {
    const session = await this.auth.requireSession(authorization)
    const route = `POST /matches/${matchId}/start`,
      requestHash = createHash('sha256')
        .update(`${session.organizationId}:${matchId}`)
        .digest('hex')
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM matches WHERE id=${matchId}::uuid AND organization_id=${session.organizationId}::uuid FOR UPDATE`
      const match = await tx.match.findFirst({
        where: { id: matchId, organizationId: session.organizationId },
      })
      if (!match) throw failure(404, '比赛不存在')
      const member = await tx.organizationMembership.findFirst({
        where: {
          organizationId: session.organizationId,
          userId: session.userId,
          status: 'ACTIVE',
          user: { status: 'ACTIVE' },
          organization: { status: 'ACTIVE' },
        },
        select: { id: true },
      })
      if (!member) throw failure(403, '账号或组织已不可用')
      const roles = await tx.roleAssignment.findMany({
        where: {
          userId: session.userId,
          revokedAt: null,
          grantedAt: { lte: new Date() },
          OR: [
            { organizationId: session.organizationId },
            { organizationId: null, role: 'PLATFORM_ADMIN' },
          ],
        },
        select: { role: true, scopeType: true, scopeId: true },
      })
      const fresh = { ...session, user: { ...session.user, roles } }
      await new AccessPolicyService(tx as PrismaService).requireMatchReporter(fresh, matchId)
      const administrator = clockAdministrator(fresh, match)
      if (!administrator) await requireActiveReporter(tx, session.organizationId, session.userId)
      const now = this.clockNow(),
        rules = await this.rules(tx, match)
      const previous = await tx.idempotencyRecord.findUnique({
        where: {
          userId_route_idempotencyKey: {
            userId: session.userId,
            route,
            idempotencyKey: clientActionId,
          },
        },
      })
      if (previous) {
        if (previous.requestHash !== requestHash)
          throw failure(409, '开始比赛的请求编号已用于其他操作')
        const streamPermitted = clockStreamPermission(fresh, match)
        return matchClockView(
          match,
          rules,
          now,
          clockStartPermission(fresh, match, now),
          streamPermitted,
        )
      }
      if (['DRAFT', 'CANCELLED', 'POSTPONED'].includes(match.status))
        throw failure(403, '比赛未发布、已延期或取消，不能开始计时')
      const permitted = clockStartPermission(fresh, match, now)
      const streamPermitted = clockStreamPermission(fresh, match)
      const initial = matchClockView(match, rules, now, permitted, streamPermitted)
      if (!initial.canStart && initial.phase !== 'FINISHED' && initial.startSource !== 'MANUAL')
        throw failure(403, '比赛开始前30分钟才能手动开始')
      let changed = match
      if (initial.canStart) {
        changed = await tx.match.update({
          where: { id: match.id },
          data: {
            actualStartedAt: new Date(now),
            status: 'LIVE',
            livePhase: 'FIRST_HALF',
            livePhaseChangedAt: new Date(now),
          },
        })
        await tx.auditLog.create({
          data: {
            organizationId: session.organizationId,
            actorType: administrator ? 'ADMIN' : 'MATCH_REPORTER',
            actorUserId: session.userId,
            actorRoleSnapshot: roles.map((role) => ({ ...role })),
            action: 'MATCH_CLOCK_STARTED',
            targetType: 'Match',
            targetId: match.id,
            afterSummary: {
              startedAt: new Date(now).toISOString(),
              startSource: 'MANUAL',
              livePhase: 'FIRST_HALF',
            },
            requestId,
            source: 'MATCH_CLOCK',
            reason: '现场确认比赛开始（上半场）',
          },
        })
      }
      const nextPermitted = clockStartPermission(fresh, changed, now)
      const nextStreamPermitted = clockStreamPermission(fresh, changed)
      const response = matchClockView(changed, rules, now, nextPermitted, nextStreamPermitted)
      await tx.idempotencyRecord.create({
        data: {
          organizationId: session.organizationId,
          userId: session.userId,
          route,
          idempotencyKey: clientActionId,
          requestHash,
          responseBody: response as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(now + 86400000),
        },
      })
      return response
    })
  }
  async updateLiveState(
    authorization: string | undefined,
    matchId: string,
    input: UpdateMatchLiveStateDto,
    requestId: string,
  ) {
    const hasScore = input.homeScore !== undefined && input.awayScore !== undefined
    if ((input.homeScore === undefined) !== (input.awayScore === undefined))
      throw badRequest('请同时填写双方比分')
    if (
      (input.resetToScheduled || input.finish) &&
      (input.phase !== undefined ||
        input.startedAt !== undefined ||
        hasScore ||
        (input.resetToScheduled && input.finish))
    )
      throw badRequest('请分开保存比赛阶段、比分和结束操作')
    if (
      input.phase === undefined &&
      input.liveStreamUrl === undefined &&
      input.startedAt === undefined &&
      !input.resetToScheduled &&
      !input.finish &&
      !hasScore
    ) {
      throw badRequest('请提供要更新的比赛阶段、开赛时间或直播网址')
    }
    const session = await this.auth.requireSession(authorization)
    const route = `POST /matches/${matchId}/live-state`
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          organizationId: session.organizationId,
          matchId,
          phase: input.phase ?? null,
          startedAt: input.startedAt ?? null,
          resetToScheduled: Boolean(input.resetToScheduled),
          ...(input.finish ? { finish: true } : {}),
          ...(hasScore ? { homeScore: input.homeScore, awayScore: input.awayScore } : {}),
          liveStreamUrl: input.liveStreamUrl === undefined ? '__OMIT__' : input.liveStreamUrl,
        }),
      )
      .digest('hex')
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM matches WHERE id=${matchId}::uuid AND organization_id=${session.organizationId}::uuid FOR UPDATE`
      const match = await tx.match.findFirst({
        where: { id: matchId, organizationId: session.organizationId },
      })
      if (!match) throw failure(404, '比赛不存在')
      const member = await tx.organizationMembership.findFirst({
        where: {
          organizationId: session.organizationId,
          userId: session.userId,
          status: 'ACTIVE',
          user: { status: 'ACTIVE' },
          organization: { status: 'ACTIVE' },
        },
        select: { id: true },
      })
      if (!member) throw failure(403, '账号或组织已不可用')
      const roles = await tx.roleAssignment.findMany({
        where: {
          userId: session.userId,
          revokedAt: null,
          grantedAt: { lte: new Date() },
          OR: [
            { organizationId: session.organizationId },
            { organizationId: null, role: 'PLATFORM_ADMIN' },
          ],
        },
        select: { role: true, scopeType: true, scopeId: true },
      })
      const fresh = { ...session, user: { ...session.user, roles } }
      await new AccessPolicyService(tx as PrismaService).requireMatchReporter(fresh, matchId)
      const administrator = clockAdministrator(fresh, match)
      if (!administrator) await requireActiveReporter(tx, session.organizationId, session.userId)
      const now = this.clockNow(),
        rules = await this.rules(tx, match)
      const previous = await tx.idempotencyRecord.findUnique({
        where: {
          userId_route_idempotencyKey: {
            userId: session.userId,
            route,
            idempotencyKey: input.clientActionId,
          },
        },
      })
      if (previous) {
        if (previous.requestHash !== requestHash)
          throw failure(409, '更新比赛实时状态的请求编号已用于其他操作')
        return matchClockView(
          match,
          rules,
          now,
          clockStartPermission(fresh, match, now),
          clockStreamPermission(fresh, match),
        )
      }
      if (['DRAFT', 'CANCELLED', 'POSTPONED'].includes(match.status))
        throw failure(403, '比赛未发布、已延期或取消，不能修改实时状态')
      if (match.status === 'FINISHED' || match.actualEndedAt)
        throw failure(403, '比赛已结束，不能再修改实时阶段或直播状态')

      const canManagePhase = clockStartPermission(fresh, match, now)
      if (
        (input.phase !== undefined ||
          input.startedAt !== undefined ||
          input.resetToScheduled ||
          input.finish ||
          hasScore) &&
        !canManagePhase
      )
        throw failure(403, '比赛开始前30分钟内才能控制开赛或切换比赛阶段')

      const nowDate = new Date(now)
      const data: Prisma.MatchUpdateInput = {}
      if (input.resetToScheduled) {
        if (match.confirmedReportVersion !== null) {
          const report = await tx.matchReportRevision.findUnique({
            where: {
              matchId_version: { matchId: match.id, version: match.confirmedReportVersion },
            },
            select: { fields: true },
          })
          if ((report?.fields as { _liveReport?: boolean } | null)?._liveReport !== true)
            throw failure(409, '比赛已有正式赛果，不能恢复待开赛')
        }
        data.status = 'SCHEDULED'
        data.actualStartedAt = null
        data.livePhase = MANUAL_START_HOLD
        data.livePhaseChangedAt = nowDate
      } else if (input.finish) {
        const current = matchClockView(match, rules, now)
        if (!current.startedAt) throw failure(409, '请先开始比赛')
        data.status = 'FINISHED'
        data.actualEndedAt = nowDate
        data.livePhase = null
        data.livePhaseChangedAt = null
        data.liveStreamUrl = null
      } else if (hasScore) {
        if (!matchClockView(match, rules, now).startedAt)
          throw failure(409, '请先开始比赛再设置比分')
        const goals = await tx.matchEvent.groupBy({
          by: ['teamId'],
          where: {
            matchId: match.id,
            organizationId: session.organizationId,
            description: '现场统计',
            type: 'GOAL',
          },
          _count: { _all: true },
        })
        if (
          goals.some(
            (item) =>
              item._count._all >
              (item.teamId === match.homeTeamId ? input.homeScore! : input.awayScore!),
          )
        )
          throw badRequest('比分不能少于已统计的进球，请先撤回误录的进球')
        data.homeScore = input.homeScore!
        data.awayScore = input.awayScore!
      } else {
        let nextActualStartedAt: Date | undefined
        if (input.startedAt !== undefined) {
          const startedDate = new Date(input.startedAt)
          if (Number.isNaN(startedDate.getTime())) {
            throw badRequest('实际开赛时间格式无效')
          }
          if (startedDate.getTime() > now + 60_000) {
            throw badRequest('实际开赛时间不能晚于当前时间')
          }
          const referenceTime = match.scheduledStartAt?.getTime() ?? now
          if (Math.abs(startedDate.getTime() - referenceTime) > 24 * 3600_000) {
            throw badRequest('实际开赛时间不能偏离计划开赛时间超过24小时')
          }
          nextActualStartedAt = startedDate
          data.actualStartedAt = startedDate
          if (match.status === 'SCHEDULED') {
            data.status = 'LIVE'
          }
          if (
            (!match.livePhase || match.livePhase === MANUAL_START_HOLD) &&
            input.phase === undefined
          ) {
            data.livePhase = 'FIRST_HALF'
            data.livePhaseChangedAt = startedDate
          } else if (match.livePhase === 'FIRST_HALF' && input.phase === undefined) {
            data.livePhaseChangedAt = startedDate
          }
        }
        if (input.phase !== undefined) {
          data.livePhase = input.phase
          data.livePhaseChangedAt =
            input.phase === 'FIRST_HALF' && nextActualStartedAt ? nextActualStartedAt : nowDate
          if (match.status === 'SCHEDULED') {
            data.status = 'LIVE'
          }
          if (!match.actualStartedAt && !nextActualStartedAt) {
            const startedAt = matchClockView(match, rules, now).startedAt
            data.actualStartedAt = startedAt ? new Date(startedAt) : nowDate
          }
        }
      }
      if (input.liveStreamUrl !== undefined) {
        data.liveStreamUrl = input.liveStreamUrl
        data.liveStreamUpdatedAt = nowDate
      }
      const changed = await tx.match.update({
        where: { id: match.id },
        data,
      })
      await tx.auditLog.create({
        data: {
          organizationId: session.organizationId,
          actorType: administrator ? 'ADMIN' : 'MATCH_REPORTER',
          actorUserId: session.userId,
          actorRoleSnapshot: roles.map((role) => ({ ...role })),
          action: 'MATCH_LIVE_STATE_UPDATED',
          targetType: 'Match',
          targetId: match.id,
          beforeSummary: {
            status: match.status,
            livePhase: match.livePhase,
            liveStreamUrl: match.liveStreamUrl,
          },
          afterSummary: {
            status: changed.status,
            livePhase: changed.livePhase,
            liveStreamUrl: changed.liveStreamUrl,
          },
          requestId,
          source: 'MATCH_CLOCK',
          reason: input.resetToScheduled
            ? '取消误触开赛，恢复待开赛状态'
            : input.finish
              ? '现场确认比赛结束'
              : hasScore
                ? '手动校正赛中比分'
                : input.phase !== undefined
                  ? `更新赛中阶段：${input.phase}`
                  : input.startedAt !== undefined
                    ? `调整实际开赛时间：${input.startedAt}`
                    : input.liveStreamUrl
                      ? '更新比赛直播网址'
                      : '关闭比赛直播链接',
        },
      })
      const response = matchClockView(
        changed,
        rules,
        now,
        clockStartPermission(fresh, changed, now),
        clockStreamPermission(fresh, changed),
      )
      await tx.idempotencyRecord.create({
        data: {
          organizationId: session.organizationId,
          userId: session.userId,
          route,
          idempotencyKey: input.clientActionId,
          requestHash,
          responseBody: response as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(now + 86400000),
        },
      })
      return response
    })
  }
  async tick(now = new Date()) {
    if (this.running) return
    this.running = true
    try {
      const matches = await this.prisma.match.findMany({
        where: {
          status: { in: ['SCHEDULED', 'LIVE'] },
          OR: [
            { actualStartedAt: { not: null } },
            { scheduledStartAt: { lte: new Date(now.getTime() - AUTO_START_GRACE_MS) } },
            {
              status: 'LIVE',
              scheduledStartAt: { gt: now },
              actualStartedAt: null,
              actualEndedAt: null,
              livePhase: null,
              reportVersion: 0,
              confirmedReportVersion: null,
              homeScore: null,
              awayScore: null,
            },
          ],
          homeTeamId: { not: null },
          awayTeamId: { not: null },
          tournament: { status: 'PUBLISHED', organization: { status: 'ACTIVE' } },
        },
        select: {
          id: true,
          organizationId: true,
          tournamentId: true,
          status: true,
          scheduledStartAt: true,
          actualStartedAt: true,
          actualEndedAt: true,
          livePhase: true,
          livePhaseChangedAt: true,
          liveStreamUrl: true,
          confirmedReportVersion: true,
        },
      })
      if (!matches.length) return
      for (const match of matches) {
        const clock = matchClockView(match, await this.rules(this.prisma, match), now.getTime())
        if (clock.phase === 'UNAVAILABLE') continue
        const restoreScheduled = clock.phase === 'PENDING' && match.status === 'LIVE'
        const status = restoreScheduled
          ? 'SCHEDULED'
          : clock.phase === 'FINISHED'
            ? 'FINISHED'
            : 'LIVE'
        if (clock.phase === 'PENDING' && !restoreScheduled) continue
        if (status === match.status) continue
        await this.prisma.match.updateMany({
          where: {
            id: match.id,
            status: match.status,
            scheduledStartAt: match.scheduledStartAt,
            actualStartedAt: match.actualStartedAt,
            actualEndedAt: match.actualEndedAt,
            livePhase: match.livePhase,
            livePhaseChangedAt: match.livePhaseChangedAt,
            ...(restoreScheduled && {
              scheduledStartAt: { equals: match.scheduledStartAt, gt: now },
              reportVersion: 0,
              confirmedReportVersion: null,
              homeScore: null,
              awayScore: null,
            }),
          },
          data: {
            status,
            ...(status === 'FINISHED' && (match.livePhase || match.liveStreamUrl)
              ? { livePhase: null, livePhaseChangedAt: null, liveStreamUrl: null }
              : {}),
          },
        })
      }
    } catch (error) {
      this.logger.error('比赛时间状态更新失败', error)
    } finally {
      this.running = false
    }
  }
}

function badRequest(message: string) {
  return new ApiHttpException(400 as HttpStatus, {
    code: ERROR_CODES.BAD_REQUEST,
    message,
  })
}

function failure(status: 403 | 404 | 409, message: string) {
  return new ApiHttpException(status as HttpStatus, {
    code:
      status === 404
        ? ERROR_CODES.NOT_FOUND
        : status === 409
          ? ERROR_CODES.CONFLICT
          : ERROR_CODES.FORBIDDEN,
    message,
  })
}
