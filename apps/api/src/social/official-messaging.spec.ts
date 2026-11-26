import 'reflect-metadata'
import assert from 'node:assert/strict'
import test from 'node:test'
import { HttpStatus } from '@nestjs/common'
import type { AuthenticatedSession, AuthService } from '../auth/auth.service'
import { ApiHttpException } from '../common/api-http.exception'
import type { PrismaService } from '../database/prisma.service'
import { MessagingService } from './messaging.service'
import { SocialService } from './social.service'
import {
  buildWelcomeMessageTiers,
  canMessagePair,
  ensureWelcomeMessagesForUser,
} from './official-accounts'

const ORG_ID = '00000000-0000-4000-8000-000000000001'
const STUDENT_ID = '00000000-0000-4000-8000-000000000011'
const OTHER_STUDENT_ID = '00000000-0000-4000-8000-000000000012'
const OFFICIAL_NOTICES_ID = '00000000-0000-4000-8000-000000000021'

test('official-only mode allows user <-> official direct messages and blocks ordinary user <-> user', async () => {
  assert.equal(
    canMessagePair({
      officialOnly: true,
      senderIsOfficial: false,
      senderIsAdmin: false,
      recipientIsOfficial: true,
    }),
    true,
  )
  assert.equal(
    canMessagePair({
      officialOnly: true,
      senderIsOfficial: false,
      senderIsAdmin: false,
      recipientIsOfficial: false,
    }),
    false,
  )

  const previousFlag = process.env.XIAOQIU_DIRECT_MESSAGES_OFFICIAL_ONLY
  process.env.XIAOQIU_DIRECT_MESSAGES_OFFICIAL_ONLY = 'true'
  try {
    const cohorts = new Map<string, string>([
      [STUDENT_ID, 'CURRENT'],
      [OTHER_STUDENT_ID, 'CURRENT'],
      [OFFICIAL_NOTICES_ID, 'OFFICIAL'],
    ])
    const conversations: Array<{ id: string; userOneId: string; userTwoId: string }> = []
    const messages: Array<{
      id: string
      conversationId: string
      senderUserId: string
      clientMessageId: string
      body: string
      createdAt: Date
    }> = []

    const prisma = {
      userBlock: { findMany: async () => [], findFirst: async () => null },
      user: {
        findUnique: async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          profileCohort: cohorts.get(where.id) ?? 'CURRENT',
        }),
      },
      organizationMembership: {
        findFirst: async ({ where }: { where: { userId: string } }) =>
          cohorts.has(where.userId)
            ? {
                userId: where.userId,
                user: { profileCohort: cohorts.get(where.userId) },
              }
            : null,
      },
      directConversation: {
        upsert: async ({ create }: { create: { userOneId: string; userTwoId: string } }) => {
          const found = conversations.find(
            (c) => c.userOneId === create.userOneId && c.userTwoId === create.userTwoId,
          )
          if (found) return found
          const created = { id: `conv-${conversations.length + 1}`, ...create }
          conversations.push(created)
          return created
        },
        updateMany: async () => ({ count: 1 }),
      },
      directMessage: {
        upsert: async ({
          create,
        }: {
          create: {
            conversationId: string
            senderUserId: string
            clientMessageId: string
            body: string
          }
        }) => {
          const row = {
            ...create,
            id: `msg-${messages.length + 1}`,
            createdAt: new Date(),
          }
          messages.push(row)
          return row
        },
      },
      userNotification: {
        upsert: async () => ({}),
        create: async () => ({}),
      },
      $executeRaw: async () => 0,
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma),
    } as unknown as PrismaService

    const auth = {
      requireSession: async (): Promise<AuthenticatedSession> =>
        ({
          sessionId: 's1',
          userId: STUDENT_ID,
          organizationId: ORG_ID,
          user: { id: STUDENT_ID, roles: [], displayName: '普通学生' },
        }) as unknown as AuthenticatedSession,
    } as unknown as AuthService

    const service = new MessagingService(prisma, auth, new SocialService(prisma, auth))

    await assert.rejects(
      service.sendMessage('Bearer t', OTHER_STUDENT_ID, {
        body: '给同学发私信',
        clientMessageId: 'dm-block-0001',
      }),
      (err: unknown) =>
        err instanceof ApiHttpException &&
        err.getStatus() === HttpStatus.FORBIDDEN &&
        err.message === '功能暂不开放',
    )
    assert.equal(messages.length, 0)

    const ok = await service.sendMessage('Bearer t', OFFICIAL_NOTICES_ID, {
      body: '你好官方助手',
      clientMessageId: 'dm-official-0001',
    })
    assert.equal(ok.message.body, '你好官方助手')
    assert.equal(messages.length, 1)
  } finally {
    if (previousFlag === undefined) delete process.env.XIAOQIU_DIRECT_MESSAGES_OFFICIAL_ONLY
    else process.env.XIAOQIU_DIRECT_MESSAGES_OFFICIAL_ONLY = previousFlag
  }
})

test('welcome messages send distinct tailored copy from all three official accounts and deduplicate safely', async () => {
  const studentTiers = buildWelcomeMessageTiers({
    displayName: '李华',
    hasPlayerProfile: false,
    isCaptain: false,
    featuredCupName: '计科杯',
    featuredSeasonName: '2026',
  })
  assert.deepEqual(
    studentTiers.map((t) => [t.accountUsername, t.key]),
    [
      ['xiaoqiu_notices', 'notices'],
      ['xiaoqiu_matches', 'matches'],
      ['xiaoqiu_community', 'student'],
    ],
  )
  assert.match(studentTiers[0]!.body, /官方通知/)
  assert.match(studentTiers[1]!.body, /「2026 计科杯」/)
  assert.match(studentTiers[2]!.body, /学生认证身份已就绪/)

  const playerTiers = buildWelcomeMessageTiers({
    displayName: '张伟',
    hasPlayerProfile: true,
    isCaptain: false,
  })
  assert.deepEqual(
    playerTiers.map((t) => [t.accountUsername, t.key]),
    [
      ['xiaoqiu_notices', 'notices'],
      ['xiaoqiu_matches', 'matches'],
      ['xiaoqiu_community', 'student'],
      ['xiaoqiu_community', 'player'],
    ],
  )
  assert.match(playerTiers[3]!.body, /认证球员身份/)

  const captainTiers = buildWelcomeMessageTiers({
    displayName: '王强',
    hasPlayerProfile: true,
    isCaptain: true,
  })
  assert.deepEqual(
    captainTiers.map((t) => [t.accountUsername, t.key]),
    [
      ['xiaoqiu_notices', 'notices'],
      ['xiaoqiu_matches', 'matches'],
      ['xiaoqiu_community', 'student'],
      ['xiaoqiu_community', 'player'],
      ['xiaoqiu_community', 'captain'],
    ],
  )
  assert.match(captainTiers[4]!.body, /球队队长身份/)

  const officialMatchesId = '00000000-0000-4000-8000-000000000022'
  const officialCommunityId = '00000000-0000-4000-8000-000000000023'
  const sent: Array<{ senderUserId: string; clientMessageId: string; body: string }> = []
  const fakePrisma = {
    user: {
      findMany: async () => [
        { id: OFFICIAL_NOTICES_ID, loginNameNormalized: 'xiaoqiu_notices' },
        { id: officialMatchesId, loginNameNormalized: 'xiaoqiu_matches' },
        { id: officialCommunityId, loginNameNormalized: 'xiaoqiu_community' },
      ],
      findFirst: async () => ({
        id: STUDENT_ID,
        displayName: '李华',
        profileCohort: 'CURRENT',
        playerProfileId: 'p1',
        roleAssignments: [{ role: 'TEAM_CAPTAIN' }],
      }),
    },
    tournament: {
      findFirst: async () => ({
        name: '计科杯（男足）·2026',
        season: { name: '2026' },
        competitionDefinition: { cupName: '计科杯' },
      }),
    },
    directConversation: {
      upsert: async ({ create }: { create: { userOneId: string; userTwoId: string } }) => ({
        id: `conv-${create.userOneId}-${create.userTwoId}`,
      }),
      updateMany: async () => ({ count: 1 }),
    },
    directMessage: {
      findMany: async ({
        where,
      }: {
        where: { senderUserId: string; clientMessageId: { in: string[] } }
      }) =>
        sent
          .filter(
            (item) =>
              item.senderUserId === where.senderUserId &&
              where.clientMessageId.in.includes(item.clientMessageId),
          )
          .map((item) => ({ clientMessageId: item.clientMessageId })),
      upsert: async ({
        create,
      }: {
        create: { senderUserId: string; clientMessageId: string; body: string }
      }) => {
        if (
          !sent.some(
            (item) =>
              item.senderUserId === create.senderUserId &&
              item.clientMessageId === create.clientMessageId,
          )
        ) {
          sent.push({
            senderUserId: create.senderUserId,
            clientMessageId: create.clientMessageId,
            body: create.body,
          })
        }
        return create
      },
    },
  }

  const firstInserted = await ensureWelcomeMessagesForUser(
    fakePrisma as unknown as Parameters<typeof ensureWelcomeMessagesForUser>[0],
    ORG_ID,
    STUDENT_ID,
  )
  assert.equal(firstInserted, 5)
  assert.equal(sent.length, 5)
  assert.equal(sent.filter((m) => m.senderUserId === OFFICIAL_NOTICES_ID).length, 1)
  assert.equal(sent.filter((m) => m.senderUserId === officialMatchesId).length, 1)
  assert.equal(sent.filter((m) => m.senderUserId === officialCommunityId).length, 3)

  const secondInserted = await ensureWelcomeMessagesForUser(
    fakePrisma as unknown as Parameters<typeof ensureWelcomeMessagesForUser>[0],
    ORG_ID,
    STUDENT_ID,
  )
  assert.equal(secondInserted, 0)
  assert.equal(sent.length, 5)

  // Existing user with legacy welcome:v1:student from xiaoqiu_notices does not receive duplicate notices message
  sent.length = 0
  sent.push({
    senderUserId: OFFICIAL_NOTICES_ID,
    clientMessageId: `welcome:v1:student:${STUDENT_ID}`,
    body: 'legacy student welcome',
  })
  const migratedInserted = await ensureWelcomeMessagesForUser(
    fakePrisma as unknown as Parameters<typeof ensureWelcomeMessagesForUser>[0],
    ORG_ID,
    STUDENT_ID,
  )
  assert.equal(migratedInserted, 4)
  assert.equal(sent.filter((m) => m.senderUserId === OFFICIAL_NOTICES_ID).length, 1)
})
