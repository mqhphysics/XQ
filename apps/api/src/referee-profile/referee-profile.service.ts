import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { ERROR_CODES } from '@xiaoqiu/contracts'
import { AccessPolicyService } from '../auth/access-policy.service'
import { AuthService } from '../auth/auth.service'
import { requireActiveReporter } from '../campus/reporter-quality.service'
import { ApiHttpException } from '../common/api-http.exception'
import { PrismaService } from '../database/prisma.service'
import { centerError } from '../admin-center/admin-center.policy'
import {
  loadMatchOfficialEntries,
  maskStudentNumber,
  OFFICIAL_ROLES,
  opaqueRefereeKey,
  type OfficialAssignmentKind,
  type OfficialRole,
} from '../common/official-personnel'
import { defaultAvatar } from '../media/default-media'
import { AuditActorType, type Prisma } from '../generated/prisma/client'
import type {
  MatchOfficialCandidateDto,
  MatchOfficialSlotDto,
  MatchOfficialsWorkspaceDto,
  RefereeAppearanceDto,
  RefereePersonDto,
  RefereeProfileDto,
  SaveMatchOfficialsDto,
  TournamentRefereeSummaryDto,
} from './referee-profile.dto'

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

type Tx = Prisma.TransactionClient

interface RefereeIdentityInput {
  studentRecordId: string | null
  displayName: string
  userId: string | null
  playerId: string | null
  avatarUrl: string | null
}

@Injectable()
export class RefereeProfileService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private async profileForIdentity(
    tx: Tx,
    organizationId: string,
    identity: RefereeIdentityInput,
  ): Promise<RefereeProfileDto> {
    const [allSigned, allScheduled] = await Promise.all([
      loadMatchOfficialEntries(tx, organizationId, 'SIGNED'),
      loadMatchOfficialEntries(tx, organizationId, 'SCHEDULED'),
    ])

    const matchesIdentity = (entry: { studentRecordId: string | null; displayName: string }) =>
      identity.studentRecordId
        ? entry.studentRecordId === identity.studentRecordId
        : entry.studentRecordId === null && entry.displayName.trim() === identity.displayName.trim()

    const signedEntries = allSigned.filter(matchesIdentity)
    const scheduledEntries = allScheduled.filter(matchesIdentity)

    const allMatchIds = [
      ...new Set([
        ...signedEntries.map((item) => item.matchId),
        ...scheduledEntries.map((item) => item.matchId),
      ]),
    ]

    const matches = allMatchIds.length
      ? await tx.match.findMany({
          where: {
            organizationId,
            id: { in: allMatchIds },
            status: { not: 'DRAFT' },
          },
          select: {
            id: true,
            tournamentId: true,
            status: true,
            homeScore: true,
            awayScore: true,
            homePenaltyScore: true,
            awayPenaltyScore: true,
            scheduledStartAt: true,
            confirmedReportVersion: true,
            tournament: { select: { name: true } },
            round: { select: { name: true } },
            stage: { select: { name: true } },
            group: { select: { name: true } },
            homeTeam: { select: { shortName: true, name: true } },
            awayTeam: { select: { shortName: true, name: true } },
          },
          orderBy: [{ scheduledStartAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        })
      : []

    const finishedSigned = matches.filter(
      (match) =>
        match.status === 'FINISHED' && signedEntries.some((entry) => entry.matchId === match.id),
    )

    const upcomingRaw = matches
      .filter((match) => ['SCHEDULED', 'LIVE', 'POSTPONED'].includes(match.status))
      .sort((a, b) => {
        const ta = a.scheduledStartAt?.getTime() ?? Number.MAX_SAFE_INTEGER
        const tb = b.scheduledStartAt?.getTime() ?? Number.MAX_SAFE_INTEGER
        return ta - tb
      })

    const main = finishedSigned.filter((match) =>
      signedEntries.some((item) => item.matchId === match.id && item.role === 'REFEREE'),
    )
    const officialMain = main
      .filter((match) => (match.confirmedReportVersion || 0) > 0)
      .map((match) => match.id)

    const [yellowCards, redCards, description] = await Promise.all([
      officialMain.length
        ? tx.matchEvent.count({
            where: { organizationId, matchId: { in: officialMain }, type: 'YELLOW_CARD' },
          })
        : Promise.resolve(0),
      officialMain.length
        ? tx.matchEvent.count({
            where: { organizationId, matchId: { in: officialMain }, type: 'RED_CARD' },
          })
        : Promise.resolve(0),
      identity.userId
        ? tx.auditLog.findFirst({
            where: {
              organizationId,
              action: 'REFEREE_PROFILE_UPDATED',
              targetType: 'User',
              targetId: identity.userId,
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { afterSummary: true },
          })
        : Promise.resolve(null),
    ])

    const bio =
      object(description?.afterSummary) && typeof description.afterSummary.bio === 'string'
        ? description.afterSummary.bio
        : ''

    const mapAppearance = (
      match: (typeof matches)[number],
      assignment: OfficialAssignmentKind,
      source: typeof signedEntries,
    ): RefereeAppearanceDto => ({
      matchId: match.id,
      tournamentId: match.tournamentId,
      tournamentName: match.tournament.name,
      roundLabel: match.round?.name ?? match.group?.name ?? match.stage?.name ?? null,
      label: `${match.homeTeam?.shortName || match.homeTeam?.name || '主队'} vs ${match.awayTeam?.shortName || match.awayTeam?.name || '客队'}`,
      homeScore: match.homeScore,
      awayScore: match.awayScore,
      homePenaltyScore: match.homePenaltyScore,
      awayPenaltyScore: match.awayPenaltyScore,
      status: match.status,
      assignment,
      scheduledStartAt: match.scheduledStartAt?.toISOString() || null,
      roles: [...new Set(source.filter((item) => item.matchId === match.id).map((item) => item.role))],
    })

    const completedAppearances = finishedSigned.map((match) =>
      mapAppearance(match, 'SIGNED', signedEntries),
    )

    const upcomingAppearances = upcomingRaw.map((match) => {
      const hasSigned = signedEntries.some((entry) => entry.matchId === match.id)
      return mapAppearance(
        match,
        hasSigned ? 'SIGNED' : 'SCHEDULED',
        hasSigned ? signedEntries : scheduledEntries,
      )
    })

    const isReferee = finishedSigned.length > 0

    return {
      isReferee,
      displayName: identity.displayName,
      refereeKey:
        isReferee || upcomingAppearances.length > 0
          ? opaqueRefereeKey(organizationId, identity.studentRecordId, identity.displayName)
          : null,
      userId: identity.userId,
      playerId: identity.playerId,
      avatarUrl: identity.avatarUrl,
      totalMatches: finishedSigned.length,
      refereeMatches: main.length,
      assistantMatches: finishedSigned.filter((match) =>
        signedEntries.some(
          (item) => item.matchId === match.id && item.role.startsWith('ASSISTANT_'),
        ),
      ).length,
      fourthOfficialMatches: finishedSigned.filter((match) =>
        signedEntries.some((item) => item.matchId === match.id && item.role === 'FOURTH_OFFICIAL'),
      ).length,
      yellowCards,
      redCards,
      bio,
      matches: completedAppearances,
      upcomingMatches: upcomingAppearances,
    }
  }

  private async profileByUser(tx: Tx, organizationId: string, userId: string): Promise<RefereeProfileDto> {
    const membership = await tx.organizationMembership.findFirst({
      where: { userId, organizationId, status: 'ACTIVE', user: { status: 'ACTIVE' } },
      select: {
        user: {
          select: {
            id: true,
            displayName: true,
            avatarUrl: true,
            studentRecordId: true,
            studentRecord: { select: { realName: true } },
            playerProfile: { select: { id: true, organizationId: true } },
          },
        },
      },
    })
    const user = membership?.user
    if (!user) throw centerError(404, '人物资料不可用')

    return this.profileForIdentity(tx, organizationId, {
      studentRecordId: user.studentRecordId,
      displayName: user.studentRecord?.realName || user.displayName,
      userId: user.id,
      playerId:
        user.playerProfile?.organizationId === organizationId ? user.playerProfile.id : null,
      avatarUrl: defaultAvatar('user', user.id, user.avatarUrl),
    })
  }

  async read(organizationId: string, userId: string): Promise<RefereeProfileDto> {
    return this.db.$transaction((tx) => this.profileByUser(tx, organizationId, userId))
  }

  async readByPlayer(organizationId: string, playerId: string): Promise<RefereeProfileDto> {
    return this.db.$transaction(async (tx) => {
      const player = await tx.playerProfile.findFirst({
        where: { id: playerId, organizationId },
        select: {
          id: true,
          displayName: true,
          avatarUrl: true,
          studentRecordId: true,
          studentRecord: { select: { realName: true } },
          linkedUser: {
            select: {
              id: true,
              status: true,
              memberships: {
                where: { organizationId, status: 'ACTIVE' },
                select: { id: true },
              },
            },
          },
        },
      })
      if (!player) throw centerError(404, '球员不存在')

      const activeUserId =
        player.linkedUser?.status === 'ACTIVE' && player.linkedUser.memberships.length > 0
          ? player.linkedUser.id
          : null

      return this.profileForIdentity(tx, organizationId, {
        studentRecordId: player.studentRecordId,
        displayName: player.studentRecord?.realName || player.displayName,
        userId: activeUserId,
        playerId: player.id,
        avatarUrl: defaultAvatar('player', player.id, player.avatarUrl),
      })
    })
  }

  async readByRefereeKey(organizationId: string, refereeKey: string): Promise<RefereeProfileDto> {
    const cleanKey = refereeKey.trim()
    if (!/^[sn]_[a-f0-9]{16}$/.test(cleanKey)) {
      throw centerError(404, '裁判档案不存在')
    }
    return this.db.$transaction(async (tx) => {
      const signed = await loadMatchOfficialEntries(tx, organizationId, 'SIGNED')
      let matched = signed.find(
        (entry) => opaqueRefereeKey(organizationId, entry.studentRecordId, entry.displayName) === cleanKey,
      )
      if (!matched) {
        const scheduled = await loadMatchOfficialEntries(tx, organizationId, 'SCHEDULED')
        matched = scheduled.find(
          (entry) =>
            entry.studentRecordId !== null &&
            opaqueRefereeKey(organizationId, entry.studentRecordId, entry.displayName) === cleanKey,
        )
      }
      if (!matched) throw centerError(404, '裁判档案不存在')

      if (matched.studentRecordId) {
        const student = await tx.studentRecord.findFirst({
          where: { id: matched.studentRecordId, organizationId, status: 'ACTIVE' },
          select: {
            id: true,
            realName: true,
            user: {
              select: {
                id: true,
                status: true,
                avatarUrl: true,
                memberships: {
                  where: { organizationId, status: 'ACTIVE' },
                  select: { id: true },
                },
              },
            },
            player: { select: { id: true, organizationId: true, avatarUrl: true } },
          },
        })
        if (!student) throw centerError(404, '裁判档案不存在')
        const activeUser =
          student.user?.status === 'ACTIVE' && student.user.memberships.length > 0
            ? student.user
            : null
        const activePlayer =
          student.player?.organizationId === organizationId ? student.player : null
        return this.profileForIdentity(tx, organizationId, {
          studentRecordId: student.id,
          displayName: student.realName,
          userId: activeUser?.id ?? null,
          playerId: activePlayer?.id ?? null,
          avatarUrl: activeUser
            ? defaultAvatar('user', activeUser.id, activeUser.avatarUrl)
            : activePlayer
              ? defaultAvatar('player', activePlayer.id, activePlayer.avatarUrl)
              : null,
        })
      }

      return this.profileForIdentity(tx, organizationId, {
        studentRecordId: null,
        displayName: matched.displayName,
        userId: null,
        playerId: null,
        avatarUrl: null,
      })
    })
  }

  async save(auth: string | undefined, bio: string, requestId: string): Promise<RefereeProfileDto> {
    const actor = await this.auth.requireSession(auth)
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM app_users WHERE id=${actor.userId}::uuid FOR UPDATE`
      const old = await this.profileByUser(tx, actor.organizationId, actor.userId)
      if (!old.isReferee) throw centerError(403, '实际执裁过比赛后才可编辑裁判介绍')
      if (old.bio !== bio.trim()) {
        await tx.auditLog.create({
          data: {
            organizationId: actor.organizationId,
            actorType: 'USER',
            actorUserId: actor.userId,
            action: 'REFEREE_PROFILE_UPDATED',
            targetType: 'User',
            targetId: actor.userId,
            source: 'SELF_PROFILE',
            requestId: requestId || randomUUID(),
            beforeSummary: { bio: old.bio },
            afterSummary: { bio: bio.trim() },
          },
        })
      }
      return { ...old, bio: bio.trim() }
    })
  }

  async people(organizationId: string, matchId: string): Promise<{ items: RefereePersonDto[] }> {
    const exists = await this.db.match.findFirst({
      where: { id: matchId, organizationId, status: { not: 'DRAFT' } },
      select: { id: true },
    })
    if (!exists) throw centerError(404, '比赛不存在')

    const [signed, scheduled] = await Promise.all([
      loadMatchOfficialEntries(this.db, organizationId, 'SIGNED', [matchId]),
      loadMatchOfficialEntries(this.db, organizationId, 'SCHEDULED', [matchId]),
    ])

    const effective = OFFICIAL_ROLES.flatMap((role) => {
      const s = signed.find((item) => item.role === role)
      if (s) return [s]
      const p = scheduled.find((item) => item.role === role)
      return p ? [p] : []
    })

    const studentIds = [
      ...new Set(effective.flatMap((row) => (row.studentRecordId ? [row.studentRecordId] : []))),
    ]
    const students = studentIds.length
      ? await this.db.studentRecord.findMany({
          where: { organizationId, status: 'ACTIVE', id: { in: studentIds } },
          select: {
            id: true,
            realName: true,
            user: {
              select: {
                id: true,
                status: true,
                memberships: {
                  where: { organizationId, status: 'ACTIVE' },
                  select: { id: true },
                },
              },
            },
            player: { select: { id: true, organizationId: true } },
          },
        })
      : []

    return {
      items: effective.flatMap<RefereePersonDto>((row) => {
        if (row.studentRecordId) {
          const student = students.find((item) => item.id === row.studentRecordId)
          if (!student) return []
          const activeUser =
            student.user?.status === 'ACTIVE' && student.user.memberships.length > 0
              ? student.user
              : null
          return [
            {
              role: row.role,
              displayName: student.realName,
              assignment: row.assignment,
              refereeKey: opaqueRefereeKey(organizationId, student.id, student.realName),
              userId: activeUser?.id ?? null,
              playerId:
                student.player?.organizationId === organizationId ? student.player.id : null,
            },
          ]
        }
        return [
          {
            role: row.role,
            displayName: row.displayName,
            assignment: row.assignment,
            refereeKey:
              row.assignment === 'SIGNED'
                ? opaqueRefereeKey(organizationId, null, row.displayName)
                : null,
            userId: null,
            playerId: null,
          },
        ]
      }),
    }
  }

  async listTournamentReferees(
    organizationId: string,
    tournamentId: string,
    scope: 'tournament' | 'all' = 'tournament',
  ): Promise<{ tournamentId: string; scope: 'tournament' | 'all'; items: TournamentRefereeSummaryDto[] }> {
    const matches = await this.db.match.findMany({
      where: {
        organizationId,
        status: 'FINISHED',
        ...(scope === 'all'
          ? {
              tournament: {
                status: { not: 'DRAFT' },
                tournamentCode: { not: { startsWith: 'DEMO-' } },
                name: { not: { contains: '演示' } },
              },
            }
          : { tournamentId }),
      },
      select: { id: true, confirmedReportVersion: true },
    })
    if (!matches.length) {
      return { tournamentId, scope, items: [] }
    }
    const matchIds = matches.map((m) => m.id)
    const confirmedSet = new Set(
      matches.filter((m) => (m.confirmedReportVersion || 0) > 0).map((m) => m.id),
    )

    const signed = await loadMatchOfficialEntries(this.db, organizationId, 'SIGNED', matchIds)
    if (!signed.length) {
      return { tournamentId, scope, items: [] }
    }

    const officialMainMatchIds = [
      ...new Set(
        signed
          .filter((entry) => entry.role === 'REFEREE' && confirmedSet.has(entry.matchId))
          .map((entry) => entry.matchId),
      ),
    ]

    const cardRows = officialMainMatchIds.length
      ? await this.db.matchEvent.groupBy({
          by: ['matchId', 'type'],
          where: {
            organizationId,
            matchId: { in: officialMainMatchIds },
            type: { in: ['YELLOW_CARD', 'RED_CARD'] },
          },
          _count: { _all: true },
        })
      : []

    const cardsByMatch = new Map<string, { yellow: number; red: number }>()
    for (const row of cardRows) {
      const bucket = cardsByMatch.get(row.matchId) ?? { yellow: 0, red: 0 }
      if (row.type === 'YELLOW_CARD') bucket.yellow += row._count._all
      if (row.type === 'RED_CARD') bucket.red += row._count._all
      cardsByMatch.set(row.matchId, bucket)
    }

    const studentIds = [
      ...new Set(signed.flatMap((entry) => (entry.studentRecordId ? [entry.studentRecordId] : []))),
    ]
    const students = studentIds.length
      ? await this.db.studentRecord.findMany({
          where: { organizationId, status: 'ACTIVE', id: { in: studentIds } },
          select: {
            id: true,
            realName: true,
            user: {
              select: {
                id: true,
                status: true,
                avatarUrl: true,
                memberships: {
                  where: { organizationId, status: 'ACTIVE' },
                  select: { id: true },
                },
              },
            },
            player: { select: { id: true, organizationId: true, avatarUrl: true } },
          },
        })
      : []
    const studentMap = new Map(students.map((s) => [s.id, s]))

    const buckets = new Map<
      string,
      {
        refereeKey: string
        displayName: string
        userId: string | null
        playerId: string | null
        avatarUrl: string | null
        matchIds: Set<string>
        refereeMatchIds: Set<string>
        assistantMatchIds: Set<string>
        fourthMatchIds: Set<string>
      }
    >()

    for (const entry of signed) {
      const key = opaqueRefereeKey(organizationId, entry.studentRecordId, entry.displayName)
      let bucket = buckets.get(key)
      if (!bucket) {
        const student = entry.studentRecordId ? studentMap.get(entry.studentRecordId) : undefined
        const activeUser =
          student?.user?.status === 'ACTIVE' && student.user.memberships.length > 0
            ? student.user
            : null
        const activePlayer =
          student?.player?.organizationId === organizationId ? student.player : null
        bucket = {
          refereeKey: key,
          displayName: student?.realName || entry.displayName,
          userId: activeUser?.id ?? null,
          playerId: activePlayer?.id ?? null,
          avatarUrl: activeUser
            ? defaultAvatar('user', activeUser.id, activeUser.avatarUrl)
            : activePlayer
              ? defaultAvatar('player', activePlayer.id, activePlayer.avatarUrl)
              : null,
          matchIds: new Set(),
          refereeMatchIds: new Set(),
          assistantMatchIds: new Set(),
          fourthMatchIds: new Set(),
        }
        buckets.set(key, bucket)
      }
      bucket.matchIds.add(entry.matchId)
      if (entry.role === 'REFEREE') bucket.refereeMatchIds.add(entry.matchId)
      else if (entry.role.startsWith('ASSISTANT_')) bucket.assistantMatchIds.add(entry.matchId)
      else if (entry.role === 'FOURTH_OFFICIAL') bucket.fourthMatchIds.add(entry.matchId)
    }

    const items: TournamentRefereeSummaryDto[] = [...buckets.values()]
      .map((bucket) => {
        let yellowCards = 0
        let redCards = 0
        for (const mid of bucket.refereeMatchIds) {
          if (!confirmedSet.has(mid)) continue
          const c = cardsByMatch.get(mid)
          if (c) {
            yellowCards += c.yellow
            redCards += c.red
          }
        }
        return {
          refereeKey: bucket.refereeKey,
          displayName: bucket.displayName,
          userId: bucket.userId,
          playerId: bucket.playerId,
          avatarUrl: bucket.avatarUrl,
          totalMatches: bucket.matchIds.size,
          refereeMatches: bucket.refereeMatchIds.size,
          assistantMatches: bucket.assistantMatchIds.size,
          fourthOfficialMatches: bucket.fourthMatchIds.size,
          yellowCards,
          redCards,
        }
      })
      .sort(
        (a, b) =>
          b.totalMatches - a.totalMatches ||
          b.refereeMatches - a.refereeMatches ||
          a.displayName.localeCompare(b.displayName, 'zh-Hans-CN'),
      )

    return { tournamentId, scope, items }
  }

  private async resolveMatchAccess(
    tx: Tx,
    authorization: string | undefined,
    matchId: string,
    requireActiveForReporter: boolean,
  ) {
    const session = await this.auth.requireSession(authorization)
    const match = await tx.match.findFirst({
      where: { id: matchId, organizationId: session.organizationId },
      select: { id: true, tournamentId: true, organizationId: true },
    })
    if (!match) throw centerError(404, '当前组织中没有这场比赛')

    const active = await tx.organizationMembership.findFirst({
      where: {
        userId: session.userId,
        organizationId: session.organizationId,
        status: 'ACTIVE',
        user: { status: 'ACTIVE' },
        organization: { status: 'ACTIVE' },
      },
    })
    if (!active) throw centerError(403, '当前账号或组织已不可用')

    const assignments = await tx.roleAssignment.findMany({
      where: {
        userId: session.userId,
        revokedAt: null,
        OR: [
          { organizationId: session.organizationId },
          { organizationId: null, role: 'PLATFORM_ADMIN' },
        ],
      },
    })
    const roles = assignments
      .filter((item) => item.grantedAt.getTime() <= Date.now())
      .map(({ role, scopeType, scopeId }) => ({ role, scopeType, scopeId }))
    const currentSession = { ...session, user: { ...session.user, roles } }
    const policy = new AccessPolicyService(tx as PrismaService)

    let administrator = true
    try {
      await policy.requireTournamentAdministrator(currentSession, match.tournamentId)
    } catch (cause) {
      if (cause instanceof ApiHttpException && cause.getStatus() === HttpStatus.FORBIDDEN) {
        administrator = false
      } else {
        throw cause
      }
    }

    if (!administrator) {
      await policy.requireMatchReporter(currentSession, match.id)
      if (requireActiveForReporter) {
        await requireActiveReporter(tx, session.organizationId, session.userId)
      }
    }

    return { session: currentSession, match, administrator, roles }
  }

  private async buildWorkspace(
    tx: Tx,
    organizationId: string,
    matchId: string,
    tournamentId: string,
    canEditSigned: boolean,
    canEditScheduled: boolean,
  ): Promise<MatchOfficialsWorkspaceDto> {
    const [signedEntries, scheduledEntries] = await Promise.all([
      loadMatchOfficialEntries(tx, organizationId, 'SIGNED', [matchId]),
      loadMatchOfficialEntries(tx, organizationId, 'SCHEDULED', [matchId]),
    ])

    const studentIds = [
      ...new Set(
        [...signedEntries, ...scheduledEntries].flatMap((entry) =>
          entry.studentRecordId ? [entry.studentRecordId] : [],
        ),
      ),
    ]
    const students = studentIds.length
      ? await tx.studentRecord.findMany({
          where: { organizationId, status: 'ACTIVE', id: { in: studentIds } },
          select: {
            id: true,
            realName: true,
            studentNumber: true,
            collegeName: true,
            user: {
              select: {
                id: true,
                status: true,
                memberships: {
                  where: { organizationId, status: 'ACTIVE' },
                  select: { id: true },
                },
              },
            },
            player: { select: { id: true, organizationId: true } },
          },
        })
      : []
    const studentMap = new Map(students.map((s) => [s.id, s]))

    const mapSlots = (entries: typeof signedEntries): MatchOfficialSlotDto[] =>
      OFFICIAL_ROLES.flatMap<MatchOfficialSlotDto>((role) => {
        const row = entries.find((item) => item.role === role)
        if (!row) return []
        const student = row.studentRecordId ? studentMap.get(row.studentRecordId) : undefined
        const activeUserId =
          student?.user?.status === 'ACTIVE' && student.user.memberships.length > 0
            ? student.user.id
            : null
        return [
          {
            role,
            displayName: student?.realName || row.displayName,
            studentRecordId: student?.id ?? null,
            studentNumberMasked: maskStudentNumber(student?.studentNumber),
            collegeName: student?.collegeName || null,
            userId: activeUserId,
            playerId:
              student?.player?.organizationId === organizationId ? student.player.id : null,
          },
        ]
      })

    return {
      matchId,
      tournamentId,
      canEditSigned,
      canEditScheduled,
      signed: mapSlots(signedEntries),
      scheduled: mapSlots(scheduledEntries),
    }
  }

  async getMatchWorkspace(
    authorization: string | undefined,
    matchId: string,
  ): Promise<MatchOfficialsWorkspaceDto> {
    return this.db.$transaction(async (tx) => {
      const { session, match, administrator } = await this.resolveMatchAccess(
        tx,
        authorization,
        matchId,
        false,
      )
      let canEditSigned = true
      if (!administrator) {
        try {
          await requireActiveReporter(tx, session.organizationId, session.userId)
        } catch (cause) {
          if (cause instanceof ApiHttpException && cause.getStatus() === HttpStatus.FORBIDDEN) {
            canEditSigned = false
          } else {
            throw cause
          }
        }
      }
      return this.buildWorkspace(
        tx,
        session.organizationId,
        match.id,
        match.tournamentId,
        canEditSigned,
        administrator,
      )
    })
  }

  async searchCandidates(
    authorization: string | undefined,
    matchId: string,
    query: string | undefined,
  ): Promise<{ items: MatchOfficialCandidateDto[] }> {
    return this.db.$transaction(async (tx) => {
      const { session } = await this.resolveMatchAccess(tx, authorization, matchId, false)
      const organizationId = session.organizationId
      const q = (query ?? '').trim()

      const pastRows = await tx.matchOfficial.groupBy({
        by: ['studentRecordId'],
        where: {
          organizationId,
          assignment: 'SIGNED',
          studentRecordId: { not: null },
        },
        _count: { _all: true },
      })
      const pastCountByStudent = new Map<string, number>()
      for (const row of pastRows) {
        if (row.studentRecordId) pastCountByStudent.set(row.studentRecordId, row._count._all)
      }

      if (!q) {
        const frequentIds = [...pastCountByStudent.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 20)
          .map(([id]) => id)
        const students = frequentIds.length
          ? await tx.studentRecord.findMany({
              where: { organizationId, status: 'ACTIVE', id: { in: frequentIds } },
              select: {
                id: true,
                realName: true,
                collegeName: true,
                academicYear: true,
                studentNumber: true,
                player: { select: { id: true } },
              },
            })
          : await tx.studentRecord.findMany({
              where: { organizationId, status: 'ACTIVE' },
              select: {
                id: true,
                realName: true,
                collegeName: true,
                academicYear: true,
                studentNumber: true,
                player: { select: { id: true } },
              },
              orderBy: { realName: 'asc' },
              take: 20,
            })

        return {
          items: students
            .map<MatchOfficialCandidateDto>((student) => ({
              studentRecordId: student.id,
              realName: student.realName,
              collegeName: student.collegeName,
              academicYear: student.academicYear,
              studentNumberMasked: maskStudentNumber(student.studentNumber),
              pastMatchesCount: pastCountByStudent.get(student.id) ?? 0,
              hasPlayerProfile: Boolean(student.player?.id),
            }))
            .sort(
              (a, b) =>
                b.pastMatchesCount - a.pastMatchesCount ||
                a.realName.localeCompare(b.realName, 'zh-Hans-CN'),
            ),
        }
      }

      const students = await tx.studentRecord.findMany({
        where: {
          organizationId,
          status: 'ACTIVE',
          OR: [
            { realName: { contains: q, mode: 'insensitive' } },
            { collegeName: { contains: q, mode: 'insensitive' } },
            ...(/^\d{2,12}$/.test(q) ? [{ studentNumber: { endsWith: q } }] : []),
          ],
        },
        select: {
          id: true,
          realName: true,
          collegeName: true,
          academicYear: true,
          studentNumber: true,
          player: { select: { id: true } },
        },
        take: 40,
      })

      return {
        items: students
          .map<MatchOfficialCandidateDto>((student) => ({
            studentRecordId: student.id,
            realName: student.realName,
            collegeName: student.collegeName,
            academicYear: student.academicYear,
            studentNumberMasked: maskStudentNumber(student.studentNumber),
            pastMatchesCount: pastCountByStudent.get(student.id) ?? 0,
            hasPlayerProfile: Boolean(student.player?.id),
          }))
          .sort(
            (a, b) =>
              Number(b.realName === q) - Number(a.realName === q) ||
              b.pastMatchesCount - a.pastMatchesCount ||
              a.realName.localeCompare(b.realName, 'zh-Hans-CN'),
          )
          .slice(0, 20),
      }
    })
  }

  async saveMatchOfficials(
    authorization: string | undefined,
    matchId: string,
    body: SaveMatchOfficialsDto,
    requestId: string,
  ): Promise<MatchOfficialsWorkspaceDto> {
    return this.db.$transaction(async (tx) => {
      const { session, match, administrator, roles } = await this.resolveMatchAccess(
        tx,
        authorization,
        matchId,
        true,
      )
      if (body.assignment === 'SCHEDULED' && !administrator) {
        throw new ApiHttpException(HttpStatus.FORBIDDEN, {
          code: ERROR_CODES.FORBIDDEN,
          message: '只有赛事管理员可以维护赛前裁判排班',
        })
      }

      await tx.$queryRaw`SELECT id FROM matches WHERE id = ${match.id}::uuid AND organization_id = ${session.organizationId}::uuid FOR UPDATE`

      const seenRoles = new Set<OfficialRole>()
      const seenStudentIds = new Set<string>()
      const seenNames = new Set<string>()

      const rawItems = body.officials.filter(
        (item) => Boolean(item.studentRecordId?.trim()) || Boolean(item.displayName?.trim()),
      )

      const requestedStudentIds = [
        ...new Set(
          rawItems.flatMap((item) => (item.studentRecordId?.trim() ? [item.studentRecordId.trim()] : [])),
        ),
      ]
      const students = requestedStudentIds.length
        ? await tx.studentRecord.findMany({
            where: {
              organizationId: session.organizationId,
              status: 'ACTIVE',
              id: { in: requestedStudentIds },
            },
            select: { id: true, realName: true },
          })
        : []
      const studentMap = new Map(students.map((s) => [s.id, s]))

      const normalized: Array<{
        role: OfficialRole
        studentRecordId: string | null
        displayName: string
      }> = []

      for (const item of rawItems) {
        if (seenRoles.has(item.role)) {
          throw new ApiHttpException(HttpStatus.BAD_REQUEST, {
            code: ERROR_CODES.VALIDATION_FAILED,
            message: '同一裁判岗位不可重复提交',
          })
        }
        seenRoles.add(item.role)

        const sid = item.studentRecordId?.trim() || null
        if (sid) {
          const student = studentMap.get(sid)
          if (!student) {
            throw new ApiHttpException(HttpStatus.BAD_REQUEST, {
              code: ERROR_CODES.VALIDATION_FAILED,
              message: '所选裁判不在当前组织的有效人员名单中',
            })
          }
          if (seenStudentIds.has(student.id)) {
            throw new ApiHttpException(HttpStatus.BAD_REQUEST, {
              code: ERROR_CODES.VALIDATION_FAILED,
              message: `${student.realName} 不可同时担任同一场比赛的多个裁判岗位`,
            })
          }
          seenStudentIds.add(student.id)
          seenNames.add(student.realName.trim())
          normalized.push({ role: item.role, studentRecordId: student.id, displayName: student.realName })
        } else {
          const name = (item.displayName ?? '').trim()
          if (!name) continue
          if (seenNames.has(name)) {
            throw new ApiHttpException(HttpStatus.BAD_REQUEST, {
              code: ERROR_CODES.VALIDATION_FAILED,
              message: `${name} 不可同时担任同一场比赛的多个裁判岗位`,
            })
          }
          seenNames.add(name)
          normalized.push({ role: item.role, studentRecordId: null, displayName: name })
        }
      }

      const previousRows = await tx.matchOfficial.findMany({
        where: { organizationId: session.organizationId, matchId: match.id, assignment: body.assignment },
        select: { role: true, studentRecordId: true, displayName: true },
      })

      await tx.matchOfficial.deleteMany({
        where: { organizationId: session.organizationId, matchId: match.id, assignment: body.assignment },
      })
      if (normalized.length > 0) {
        await tx.matchOfficial.createMany({
          data: normalized.map((row) => ({
            organizationId: session.organizationId,
            matchId: match.id,
            role: row.role,
            assignment: body.assignment,
            studentRecordId: row.studentRecordId,
            displayName: row.displayName,
            updatedByUserId: session.userId,
          })),
        })
      }

      const action =
        body.assignment === 'SIGNED' ? 'MATCH_OFFICIALS_RECORDED' : 'MATCH_OFFICIALS_SCHEDULED'
      await tx.auditLog.create({
        data: {
          organizationId: session.organizationId,
          actorType: administrator ? AuditActorType.ADMIN : AuditActorType.MATCH_REPORTER,
          actorUserId: session.userId,
          actorRoleSnapshot: roles,
          action,
          targetType: 'Match',
          targetId: match.id,
          beforeSummary: {
            matchId: match.id,
            officials: previousRows,
          },
          afterSummary: {
            matchId: match.id,
            officials: normalized,
          },
          reason:
            body.reason?.trim() ||
            (body.assignment === 'SIGNED' ? '保存比赛四官表实录裁判' : '更新赛前裁判排班'),
          requestId: requestId || randomUUID(),
          source: 'MATCH_OFFICIALS_API',
        },
      })

      return this.buildWorkspace(
        tx,
        session.organizationId,
        match.id,
        match.tournamentId,
        true,
        administrator,
      )
    })
  }
}
