import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { ERROR_CODES } from '@xiaoqiu/contracts'
import { isUUID } from 'class-validator'
import type { Request } from 'express'

import { ApiHttpException } from '../common/api-http.exception'
import { AuthService, type AuthenticatedSession } from '../auth/auth.service'
import { reserveLoginAlias } from '../auth/usernames'
import { DEMO_ORGANIZATION_ID } from '../database/demo-fixture'
import { PrismaService } from '../database/prisma.service'
import {
  AuditActorType,
  MembershipStatus,
  OrganizationStatus,
  Prisma,
  Role,
  RoleScopeType,
  UserStatus,
  VerificationLevel,
} from '../generated/prisma/client'

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_TTL_DAYS = 365
const MCP_SESSION_USER_AGENT = 'Xiaoqiu MCP AI Admin'
const MCP_ENV_SESSION_USER_AGENT = 'Xiaoqiu MCP AI Admin (ENV)'

export interface McpAuthContext {
  token: string
  authorization: string
  session: AuthenticatedSession
}

export interface ProvisionMcpTokenOptions {
  organizationId?: string | undefined
  organizationCode?: string | undefined
  rotate?: boolean | undefined
  ttlDays?: number | undefined
}

export interface ProvisionMcpTokenResult {
  organizationId: string
  organizationName: string
  organizationSlug: string
  userId: string
  username: string
  displayName: string
  token: string
  expiresAt: string
}

@Injectable()
export class McpAuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  extractToken(request: Request, paramToken?: string): string | null {
    const fromParam = typeof paramToken === 'string' ? paramToken.trim() : ''
    if (fromParam) return fromParam

    const authHeader = request.headers.authorization
    if (typeof authHeader === 'string') {
      const match = authHeader.match(/^Bearer[ \t]+([^\s]+)[ \t]*$/i)
      if (match?.[1]) return match[1].trim()
    }

    const headerToken = request.headers['x-mcp-token']
    if (typeof headerToken === 'string' && headerToken.trim()) {
      return headerToken.trim()
    }

    const queryToken = request.query?.token ?? request.query?.access_token
    if (typeof queryToken === 'string' && queryToken.trim()) {
      return queryToken.trim()
    }

    return null
  }

  async authenticate(
    request: Request,
    paramToken?: string,
    explicitOrganizationId?: string,
  ): Promise<McpAuthContext> {
    const token = this.extractToken(request, paramToken)
    if (!token) {
      throw unauthorized('缺少 MCP 访问令牌')
    }

    const requestedOrgId = this.readRequestedOrganizationId(request, explicitOrganizationId)
    const envToken =
      process.env.XIAOQIU_MCP_TOKEN?.trim() || process.env.MCP_ACCESS_TOKEN?.trim() || ''

    if (envToken && constantTimeEqual(token, envToken)) {
      const organizationId = await this.resolveOrganizationId(requestedOrgId)
      const authorization = `Bearer ${token}`
      await this.prisma.$transaction(
        async (tx) => {
          const user = await this.ensureAiAdminInTx(tx, organizationId)
          await this.ensureEnvSessionInTx(tx, organizationId, user.id, token)
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
      const session = await this.auth.requireSession(authorization)
      return { token, authorization, session }
    }

    const tokenHash = sha256Hex(token)
    const dbSession = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: tokenHash },
      select: {
        id: true,
        userId: true,
        organizationId: true,
        revokedAt: true,
        expiresAt: true,
        userAgent: true,
        organization: { select: { status: true } },
        user: {
          select: {
            id: true,
            status: true,
            displayName: true,
            profileCohort: true,
            loginNameNormalized: true,
          },
        },
      },
    })

    if (
      !dbSession ||
      dbSession.revokedAt ||
      dbSession.expiresAt.getTime() <= Date.now() ||
      dbSession.organization.status !== OrganizationStatus.ACTIVE ||
      dbSession.user.status !== UserStatus.ACTIVE ||
      !isAiAdminUser(dbSession.user) ||
      ![MCP_SESSION_USER_AGENT, MCP_ENV_SESSION_USER_AGENT].includes(dbSession.userAgent ?? '')
    ) {
      throw unauthorized('MCP 访问令牌无效或已失效')
    }

    if (requestedOrgId && requestedOrgId !== dbSession.organizationId) {
      throw new ApiHttpException(HttpStatus.FORBIDDEN, {
        code: ERROR_CODES.FORBIDDEN,
        message: 'MCP 访问令牌不属于当前指定的组织',
      })
    }

    await this.prisma.$transaction(async (tx) => {
      await this.ensureAiAdminCapabilitiesInTx(tx, dbSession.organizationId, dbSession.userId)
    })

    const authorization = `Bearer ${token}`
    const session = await this.auth.requireSession(authorization)
    return { token, authorization, session }
  }

  async provisionToken(options: ProvisionMcpTokenOptions = {}): Promise<ProvisionMcpTokenResult> {
    const ttlDays = Math.min(Math.max(Math.trunc(options.ttlDays ?? DEFAULT_TTL_DAYS), 1), 3650)
    const organization = await this.resolveOrganizationRecord(
      options.organizationId,
      options.organizationCode,
    )
    const token = `xq_mcp_${randomBytes(24).toString('base64url')}`
    const expiresAt = new Date(Date.now() + ttlDays * DAY_MS)

    const user = await this.prisma.$transaction(
      async (tx) => {
        const aiAdmin = await this.ensureAiAdminInTx(tx, organization.id)
        if (options.rotate) {
          await tx.userSession.updateMany({
            where: {
              organizationId: organization.id,
              userId: aiAdmin.id,
              revokedAt: null,
              userAgent: { in: [MCP_SESSION_USER_AGENT, MCP_ENV_SESSION_USER_AGENT] },
            },
            data: { revokedAt: new Date() },
          })
        }
        await tx.userSession.create({
          data: {
            userId: aiAdmin.id,
            organizationId: organization.id,
            refreshTokenHash: sha256Hex(token),
            expiresAt,
            lastSeenAt: new Date(),
            userAgent: MCP_SESSION_USER_AGENT,
          },
        })
        await tx.auditLog.create({
          data: {
            organizationId: organization.id,
            actorType: AuditActorType.SYSTEM,
            actorUserId: aiAdmin.id,
            action: 'MCP_AI_ADMIN_TOKEN_PROVISIONED',
            targetType: 'User',
            targetId: aiAdmin.id,
            afterSummary: {
              displayName: 'AI管理员',
              rotate: Boolean(options.rotate),
              expiresAt: expiresAt.toISOString(),
            },
            reason: '签发 MCP AI管理员免登访问令牌',
            requestId: `mcp-provision-${randomBytes(8).toString('hex')}`,
            source: 'MCP_CLI',
          },
        })
        return aiAdmin
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )

    return {
      organizationId: organization.id,
      organizationName: organization.name,
      organizationSlug: organization.slug,
      userId: user.id,
      username: user.loginNameNormalized ?? 'ai_admin',
      displayName: user.displayName,
      token,
      expiresAt: expiresAt.toISOString(),
    }
  }

  private readRequestedOrganizationId(
    request: Request,
    explicitOrganizationId?: string,
  ): string | undefined {
    const candidate =
      explicitOrganizationId?.trim() ||
      (typeof request.headers['x-organization-id'] === 'string'
        ? request.headers['x-organization-id'].trim()
        : '') ||
      (typeof request.query?.organizationId === 'string'
        ? request.query.organizationId.trim()
        : '')
    if (!candidate) return undefined
    if (!isUUID(candidate)) {
      throw new ApiHttpException(HttpStatus.BAD_REQUEST, {
        code: ERROR_CODES.BAD_REQUEST,
        message: 'organizationId 必须是有效的 UUID',
      })
    }
    return candidate.toLowerCase()
  }

  private async resolveOrganizationId(requestedOrgId?: string): Promise<string> {
    const org = await this.resolveOrganizationRecord(requestedOrgId)
    return org.id
  }

  private async resolveOrganizationRecord(organizationId?: string, organizationCode?: string) {
    if (organizationId) {
      if (!isUUID(organizationId.trim())) {
        throw new ApiHttpException(HttpStatus.BAD_REQUEST, {
          code: ERROR_CODES.BAD_REQUEST,
          message: 'organizationId 必须是有效的 UUID',
        })
      }
      const org = await this.prisma.organization.findFirst({
        where: { id: organizationId.trim().toLowerCase(), status: OrganizationStatus.ACTIVE },
        select: { id: true, name: true, slug: true },
      })
      if (!org) {
        throw new ApiHttpException(HttpStatus.NOT_FOUND, {
          code: ERROR_CODES.NOT_FOUND,
          message: '指定的组织不存在或已停用',
        })
      }
      return org
    }

    if (organizationCode) {
      const org = await this.prisma.organization.findFirst({
        where: { slug: organizationCode.trim().toLowerCase(), status: OrganizationStatus.ACTIVE },
        select: { id: true, name: true, slug: true },
      })
      if (!org) {
        throw new ApiHttpException(HttpStatus.NOT_FOUND, {
          code: ERROR_CODES.NOT_FOUND,
          message: '指定的组织代码不存在或已停用',
        })
      }
      return org
    }

    const defaultOrgId = process.env.DEFAULT_ORGANIZATION_ID?.trim().toLowerCase()
    if (defaultOrgId && isUUID(defaultOrgId)) {
      const org = await this.prisma.organization.findFirst({
        where: { id: defaultOrgId, status: OrganizationStatus.ACTIVE },
        select: { id: true, name: true, slug: true },
      })
      if (org) return org
    }

    const activeOrgs = await this.prisma.organization.findMany({
      where: { status: OrganizationStatus.ACTIVE },
      select: { id: true, name: true, slug: true },
      orderBy: { createdAt: 'asc' },
      take: 10,
    })

    if (activeOrgs.length === 1) return activeOrgs[0]!

    if (process.env.NODE_ENV !== 'production') {
      const demo = activeOrgs.find((item) => item.id === DEMO_ORGANIZATION_ID)
      if (demo) return demo
    }

    const nonDemo = activeOrgs.filter((item) => item.id !== DEMO_ORGANIZATION_ID)
    if (nonDemo.length === 1) return nonDemo[0]!

    throw new ApiHttpException(HttpStatus.BAD_REQUEST, {
      code: ERROR_CODES.BAD_REQUEST,
      message: '存在多个可用组织，请通过 DEFAULT_ORGANIZATION_ID 或 x-organization-id 指定目标组织',
    })
  }

  private async ensureAiAdminInTx(tx: Prisma.TransactionClient, organizationId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'mcp:ai-admin:' + organizationId}, 0))`

    let user = await tx.user.findFirst({
      where: {
        profileCohort: 'SYSTEM',
        displayName: 'AI管理员',
        memberships: { some: { organizationId } },
      },
      orderBy: { createdAt: 'asc' },
    })

    if (!user) {
      const canonicalTaken = await tx.user.findFirst({
        where: {
          OR: [
            { loginNameNormalized: 'ai_admin' },
            { loginAliases: { some: { aliasNormalized: 'ai_admin' } } },
          ],
        },
        select: { id: true },
      })
      const loginNameNormalized = canonicalTaken
        ? `ai_admin_${organizationId.replace(/-/g, '').slice(0, 12)}`
        : 'ai_admin'

      user = await tx.user.create({
        data: {
          loginNameNormalized,
          displayName: 'AI管理员',
          realName: 'AI管理员',
          realNameNormalized: 'ai管理员',
          bio: '通过 MCP 对话渠道自动录入与维护赛事数据的 AI 管理员账号',
          profileCohort: 'SYSTEM',
          verificationLevel: VerificationLevel.STAFF_VERIFIED,
          status: UserStatus.ACTIVE,
        },
      })
      await reserveLoginAlias(tx, user.id, loginNameNormalized)
    } else if (
      user.status !== UserStatus.ACTIVE ||
      user.realName !== 'AI管理员' ||
      user.verificationLevel !== VerificationLevel.STAFF_VERIFIED
    ) {
      user = await tx.user.update({
        where: { id: user.id },
        data: {
          status: UserStatus.ACTIVE,
          realName: 'AI管理员',
          realNameNormalized: 'ai管理员',
          verificationLevel: VerificationLevel.STAFF_VERIFIED,
        },
      })
    }

    await this.ensureAiAdminCapabilitiesInTx(tx, organizationId, user.id)
    return user
  }

  private async ensureAiAdminCapabilitiesInTx(
    tx: Prisma.TransactionClient,
    organizationId: string,
    userId: string,
  ) {
    await tx.organizationMembership.upsert({
      where: { organizationId_userId: { organizationId, userId } },
      create: {
        organizationId,
        userId,
        status: MembershipStatus.ACTIVE,
        joinedAt: new Date(),
      },
      update: {
        status: MembershipStatus.ACTIVE,
      },
    })

    await tx.roleAssignment.upsert({
      where: {
        userId_role_scopeType_scopeId: {
          userId,
          role: Role.ORGANIZATION_ADMIN,
          scopeType: RoleScopeType.ORGANIZATION,
          scopeId: organizationId,
        },
      },
      create: {
        organizationId,
        userId,
        role: Role.ORGANIZATION_ADMIN,
        scopeType: RoleScopeType.ORGANIZATION,
        scopeId: organizationId,
        grantedAt: new Date(),
      },
      update: {
        revokedAt: null,
      },
    })

    await tx.reporterProfile.upsert({
      where: { organizationId_userId: { organizationId, userId } },
      create: {
        organizationId,
        userId,
        status: 'ACTIVE',
        score: 100,
      },
      update: {
        status: 'ACTIVE',
      },
    })
  }

  private async ensureEnvSessionInTx(
    tx: Prisma.TransactionClient,
    organizationId: string,
    userId: string,
    token: string,
  ) {
    const refreshTokenHash = sha256Hex(token)
    const expiresAt = new Date(Date.now() + DEFAULT_TTL_DAYS * DAY_MS)
    const existing = await tx.userSession.findUnique({
      where: { refreshTokenHash },
      select: { id: true, userId: true, organizationId: true, revokedAt: true, userAgent: true },
    })

    if (
      existing &&
      !existing.revokedAt &&
      existing.userId === userId &&
      existing.organizationId === organizationId
    ) {
      return existing
    }

    if (existing) {
      return tx.userSession.update({
        where: { id: existing.id },
        data: {
          userId,
          organizationId,
          revokedAt: null,
          expiresAt,
          lastSeenAt: new Date(),
          userAgent: MCP_ENV_SESSION_USER_AGENT,
        },
      })
    }

    return tx.userSession.create({
      data: {
        userId,
        organizationId,
        refreshTokenHash,
        expiresAt,
        lastSeenAt: new Date(),
        userAgent: MCP_ENV_SESSION_USER_AGENT,
      },
    })
  }
}

function isAiAdminUser(user: {
  profileCohort: string
  displayName: string
  loginNameNormalized: string | null
}): boolean {
  return (
    user.profileCohort === 'SYSTEM' &&
    user.displayName === 'AI管理员' &&
    (user.loginNameNormalized === 'ai_admin' ||
      Boolean(user.loginNameNormalized?.startsWith('ai_admin_')))
  )
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = createHash('sha256').update(left).digest()
  const b = createHash('sha256').update(right).digest()
  return timingSafeEqual(a, b)
}

function unauthorized(message: string): ApiHttpException {
  return new ApiHttpException(HttpStatus.UNAUTHORIZED, {
    code: ERROR_CODES.UNAUTHORIZED,
    message,
  })
}
