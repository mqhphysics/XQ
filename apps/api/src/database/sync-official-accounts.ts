import { randomBytes, randomUUID } from 'node:crypto'
import { hashPassword } from '../auth/password'
import { PrismaClient } from '../generated/prisma/client'
import { OFFICIAL_ACCOUNTS } from '../social/official-accounts'

export interface SyncOfficialAccountsResult {
  organizations: Array<{
    organizationId: string
    accounts: Array<{ username: string; id: string; created: boolean; passwordCreated: boolean }>
    backfilledOfficialPosts: number
  }>
}

function classifyOfficialPostAuthor(post: {
  tournamentId: string | null
  title: string | null
  body: string
}): 'xiaoqiu_matches' | 'xiaoqiu_notices' | 'xiaoqiu_community' {
  const text = `${post.title ?? ''}\n${post.body}`
  if (/现场照片|动态分享/.test(text)) return 'xiaoqiu_community'
  if (
    post.tournamentId !== null ||
    /快报|新生杯|小组赛|赛程|参赛名单|男足|女足/.test(text)
  ) {
    return 'xiaoqiu_matches'
  }
  return 'xiaoqiu_notices'
}

export async function syncOfficialAccounts(
  prisma: PrismaClient,
  organizationIds?: string[],
): Promise<SyncOfficialAccountsResult> {
  const orgs = await prisma.organization.findMany({
    where: {
      status: 'ACTIVE',
      ...(organizationIds?.length ? { id: { in: organizationIds } } : {}),
    },
    select: { id: true },
  })
  const output: SyncOfficialAccountsResult = { organizations: [] }

  for (const org of orgs) {
    const accountsSummary: SyncOfficialAccountsResult['organizations'][number]['accounts'] = []
    const byUsername = new Map<string, string>()
    let backfilledOfficialPosts = 0

    await prisma.$transaction(async (tx) => {
      for (const descriptor of OFFICIAL_ACCOUNTS) {
        let user = await tx.user.findFirst({
          where: {
            OR: [
              { loginNameNormalized: descriptor.username },
              { loginAliases: { some: { aliasNormalized: descriptor.username } } },
            ],
          },
          select: { id: true, passwordCredential: { select: { userId: true } } },
        })
        let created = false
        let passwordCreated = false
        if (!user) {
          created = true
          passwordCreated = true
          const digest = hashPassword(randomBytes(18).toString('base64url'))
          user = await tx.user.create({
            data: {
              loginNameNormalized: descriptor.username,
              displayName: descriptor.displayName,
              bio: descriptor.bio,
              avatarUrl: descriptor.defaultAvatarPath,
              profileCohort: 'OFFICIAL',
              verificationLevel: 'STAFF_VERIFIED',
              status: 'ACTIVE',
              loginAliases: { create: { aliasNormalized: descriptor.username } },
              passwordCredential: {
                create: {
                  passwordHash: digest.hash,
                  passwordSalt: digest.salt,
                  algorithm: digest.algorithm,
                },
              },
            },
            select: { id: true, passwordCredential: { select: { userId: true } } },
          })
        } else {
          await tx.user.update({
            where: { id: user.id },
            data: {
              loginNameNormalized: descriptor.username,
              displayName: descriptor.displayName,
              bio: descriptor.bio,
              avatarUrl: descriptor.defaultAvatarPath,
              profileCohort: 'OFFICIAL',
              verificationLevel: 'STAFF_VERIFIED',
              status: 'ACTIVE',
            },
          })
          if (!user.passwordCredential) {
            passwordCreated = true
            const digest = hashPassword(randomBytes(18).toString('base64url'))
            await tx.passwordCredential.create({
              data: {
                userId: user.id,
                passwordHash: digest.hash,
                passwordSalt: digest.salt,
                algorithm: digest.algorithm,
              },
            })
          }
        }
        await tx.organizationMembership.upsert({
          where: {
            organizationId_userId: { organizationId: org.id, userId: user.id },
          },
          create: {
            organizationId: org.id,
            userId: user.id,
            status: 'ACTIVE',
            joinedAt: new Date(),
          },
          update: { status: 'ACTIVE' },
        })
        await tx.roleAssignment.upsert({
          where: {
            userId_role_scopeType_scopeId: {
              userId: user.id,
              role: 'ORGANIZATION_ADMIN',
              scopeType: 'ORGANIZATION',
              scopeId: org.id,
            },
          },
          create: {
            organizationId: org.id,
            userId: user.id,
            role: 'ORGANIZATION_ADMIN',
            scopeType: 'ORGANIZATION',
            scopeId: org.id,
          },
          update: { revokedAt: null },
        })
        byUsername.set(descriptor.username, user.id)
        accountsSummary.push({
          username: descriptor.username,
          id: user.id,
          created,
          passwordCreated,
        })
      }

      const orphanPosts = await tx.post.findMany({
        where: {
          organizationId: org.id,
          type: 'OFFICIAL',
          authorUserId: null,
        },
        select: { id: true, tournamentId: true, title: true, body: true },
      })
      for (const post of orphanPosts) {
        const targetUsername = classifyOfficialPostAuthor(post)
        const authorUserId = byUsername.get(targetUsername)
        if (!authorUserId) continue
        await tx.post.update({
          where: { id: post.id },
          data: { authorUserId },
        })
        backfilledOfficialPosts += 1
      }

      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          actorType: 'SYSTEM',
          actorRoleSnapshot: [],
          action: 'OFFICIAL_ACCOUNTS_SYNCED',
          targetType: 'Organization',
          targetId: org.id,
          afterSummary: {
            accounts: accountsSummary,
            backfilledOfficialPosts,
          },
          reason: '统一官方账号头像、真实凭据与官方公告署名',
          requestId: `sync-official-${randomUUID()}`,
          source: 'SYSTEM_SYNC',
        },
      })
    })

    output.organizations.push({
      organizationId: org.id,
      accounts: accountsSummary,
      backfilledOfficialPosts,
    })
  }
  return output
}

if (require.main === module) {
  const prisma = new PrismaClient()
  void syncOfficialAccounts(prisma)
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error: unknown) => {
      console.error(error)
      process.exitCode = 1
    })
    .finally(() => prisma.$disconnect())
}
