import type { Prisma, PrismaClient } from '../generated/prisma/client'

export interface OfficialAccountDescriptor {
  username: string
  displayName: string
  bio: string
  defaultAvatarPath: string
}

export const OFFICIAL_ACCOUNTS: readonly OfficialAccountDescriptor[] = [
  {
    username: 'xiaoqiu_notices',
    displayName: '晓球公告',
    bio: '平台公告、新生使用引导与问题协助，欢迎随时私信留言',
    defaultAvatarPath: '/api/media/defaults/official-notices-v3.webp',
  },
  {
    username: 'xiaoqiu_matches',
    displayName: '晓球赛事',
    bio: '赛程编排、报名名单、赛事公告与赛场快报发布',
    defaultAvatarPath: '/api/media/defaults/official-matches-v3.webp',
  },
  {
    username: 'xiaoqiu_community',
    displayName: '晓球社区',
    bio: '校园足球话题、精彩瞬间投稿与互动交流推荐',
    defaultAvatarPath: '/api/media/defaults/official-community-v3.webp',
  },
] as const

export const OFFICIAL_USERNAMES = OFFICIAL_ACCOUNTS.map((item) => item.username)
export const PRIMARY_WELCOME_USERNAME = 'xiaoqiu_notices'

export function officialOnlyDirectMessagesEnabled(
  environment: Record<string, string | undefined> = process.env,
): boolean {
  const value = environment.XIAOQIU_DIRECT_MESSAGES_OFFICIAL_ONLY?.trim().toLowerCase()
  return value === '1' || value === 'true'
}

export function canMessagePair(input: {
  officialOnly: boolean
  senderIsOfficial: boolean
  senderIsAdmin: boolean
  recipientIsOfficial: boolean
}): boolean {
  if (!input.officialOnly) return true
  return input.senderIsOfficial || input.recipientIsOfficial || input.senderIsAdmin
}

export function isAdminRoleSet(roles: ReadonlyArray<{ role: string }> | undefined): boolean {
  return Boolean(
    roles?.some((item) => item.role === 'PLATFORM_ADMIN' || item.role === 'ORGANIZATION_ADMIN'),
  )
}

export interface WelcomeMessageTier {
  accountUsername: 'xiaoqiu_notices' | 'xiaoqiu_matches' | 'xiaoqiu_community'
  key: 'notices' | 'matches' | 'student' | 'player' | 'captain'
  clientPrefix: string
  legacyPrefixes?: readonly string[]
  body: string
  offsetSeconds: number
}

export function buildWelcomeMessageTiers(identity: {
  displayName?: string | null
  hasPlayerProfile: boolean
  isCaptain: boolean
  featuredCupName?: string | null
  featuredSeasonName?: string | null
}): WelcomeMessageTier[] {
  const name = identity.displayName?.trim()
  const greeting = name ? `${name} 同学` : '同学'
  const cupName = identity.featuredCupName?.trim() || '计科杯'
  const seasonPrefix = identity.featuredSeasonName?.trim()
    ? `${identity.featuredSeasonName.trim()} `
    : ''
  const featuredCupLabel = `「${seasonPrefix}${cupName}」`

  const tiers: WelcomeMessageTier[] = [
    {
      accountUsername: 'xiaoqiu_notices',
      key: 'notices',
      clientPrefix: 'welcome:v1:notices',
      legacyPrefixes: ['welcome:v1:student'],
      offsetSeconds: 0,
      body: [
        `${greeting}你好，欢迎使用晓球校园足球平台。`,
        '这里是平台官方通知账号，负责发布系统更新说明、使用指引、赛果核对通知与问题反馈受理。',
        '如在使用中发现赛果数据有误或有功能建议，欢迎随时在此直接给「晓球公告」留言，管理员会及时跟进；当前版本普通用户间私信功能暂不开放。',
      ].join('\n'),
    },
    {
      accountUsername: 'xiaoqiu_matches',
      key: 'matches',
      clientPrefix: 'welcome:v1:matches',
      offsetSeconds: 0,
      body: [
        `${greeting}你好，当前校园焦点赛事${featuredCupLabel}（男足、女足）正在火热进行中！`,
        '· 前往「首页」「赛程」可随时查看各轮次开球时间、球场位置与实时赛况；',
        '· 打开「数据」可查看最新小组积分榜、晋级形势、淘汰赛对阵图及射手助攻榜。',
        '如需咨询赛程安排、反映现场赛况或登记比赛直播网址，欢迎直接私信「晓球赛事」。',
      ].join('\n'),
    },
    {
      accountUsername: 'xiaoqiu_community',
      key: 'student',
      clientPrefix: 'welcome:v1:community',
      offsetSeconds: 0,
      body: [
        `${greeting}你好，欢迎来到晓球社区！你的学生认证身份已就绪。`,
        '· 选定支持的主队与关注球员后，可在「主队」集中追踪专属赛程，并参与赛前打卡与赛后评分；',
        '· 在「首页」绿茵动态中可以浏览校园赛场图文故事与话题分享。',
      ].join('\n'),
    },
  ]
  if (identity.hasPlayerProfile) {
    tiers.push({
      accountUsername: 'xiaoqiu_community',
      key: 'player',
      clientPrefix: 'welcome:v1:community-player',
      offsetSeconds: 1,
      body: [
        '已同步你的认证球员身份！',
        '· 打开「我的 → 我的身份 → 球员」或你的球员主页，可查看个人赛季出场记录、进球助攻及五维能力雷达图；',
        '· 点击「编辑球员资料」可更换球场头像、个人主页封面并维护位置与简介，赛后也会为你记录每场比赛的出场表现。',
      ].join('\n'),
    })
  }
  if (identity.isCaptain) {
    tiers.push({
      accountUsername: 'xiaoqiu_community',
      key: 'captain',
      clientPrefix: 'welcome:v1:community-captain',
      offsetSeconds: 2,
      body: [
        '已识别你的球队队长身份！',
        '· 在「我的 → 管理球队」或球队主页右侧「管理球队」中，可以维护球队简介与背景图、审核入队申请；',
        '· 赛前可提前配置默认阵型与比赛日首发大名单，便于现场信息管理员快速核对。',
      ].join('\n'),
    })
  }
  return tiers
}

type WelcomeClient = Pick<PrismaClient, 'user' | 'directConversation' | 'directMessage'> & {
  tournament?: Pick<PrismaClient['tournament'], 'findFirst'>
}

export async function ensureWelcomeMessagesForUser(
  prisma: WelcomeClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
): Promise<number> {
  if (!organizationId || !userId) return 0
  const userDelegate = prisma.user as Partial<Pick<PrismaClient['user'], 'findMany' | 'findFirst'>>
  const tournamentDelegate = (prisma as WelcomeClient).tournament
  const [senders, recipient, featuredTournament] = await Promise.all([
    typeof userDelegate.findMany === 'function'
      ? userDelegate.findMany({
          where: {
            loginNameNormalized: { in: OFFICIAL_USERNAMES },
            status: 'ACTIVE',
            profileCohort: 'OFFICIAL',
            memberships: { some: { organizationId, status: 'ACTIVE' } },
          },
          select: { id: true, loginNameNormalized: true },
        })
      : typeof userDelegate.findFirst === 'function'
        ? Promise.all(
            OFFICIAL_USERNAMES.map((username) =>
              userDelegate.findFirst!({
                where: {
                  loginNameNormalized: username,
                  status: 'ACTIVE',
                  profileCohort: 'OFFICIAL',
                  memberships: { some: { organizationId, status: 'ACTIVE' } },
                },
                select: { id: true, loginNameNormalized: true },
              }),
            ),
          ).then((rows) => rows.filter((row): row is NonNullable<typeof row> => Boolean(row)))
        : Promise.resolve([]),
    prisma.user.findFirst({
      where: {
        id: userId,
        status: 'ACTIVE',
        memberships: { some: { organizationId, status: 'ACTIVE' } },
      },
      select: {
        id: true,
        displayName: true,
        profileCohort: true,
        playerProfileId: true,
        roleAssignments: {
          where: {
            organizationId,
            revokedAt: null,
            role: 'TEAM_CAPTAIN',
          },
          select: { role: true },
        },
      },
    }),
    tournamentDelegate && typeof tournamentDelegate.findFirst === 'function'
      ? tournamentDelegate.findFirst({
          where: {
            organizationId,
            status: 'PUBLISHED',
            competitionDefinitionId: { not: null },
          },
          include: {
            season: { select: { name: true } },
            competitionDefinition: { select: { cupName: true } },
          },
          orderBy: [
            { featuredAt: { sort: 'desc', nulls: 'last' } },
            { season: { startsOn: { sort: 'desc', nulls: 'last' } } },
            { createdAt: 'desc' },
            { id: 'desc' },
          ],
        })
      : Promise.resolve(null),
  ])
  if (!senders.length || !recipient) return 0
  if (recipient.profileCohort === 'OFFICIAL') return 0

  const featuredCupName =
    featuredTournament?.competitionDefinition?.cupName ??
    (featuredTournament?.name
      ? featuredTournament.name
          .split('·')[0]!
          .replace(/（[男女]足）$/, '')
          .trim()
      : null)

  const tiers = buildWelcomeMessageTiers({
    displayName: recipient.displayName,
    hasPlayerProfile: Boolean(recipient.playerProfileId),
    isCaptain: recipient.roleAssignments.length > 0,
    featuredCupName,
    featuredSeasonName: featuredTournament?.season?.name ?? null,
  })

  const senderByUsername = new Map(
    senders.map((item) => [item.loginNameNormalized, item.id] as const),
  )
  const baseMs = Date.now()
  let insertedCount = 0

  for (const descriptor of OFFICIAL_ACCOUNTS) {
    const senderId = senderByUsername.get(descriptor.username)
    if (!senderId || senderId === recipient.id) continue
    const accountTiers = tiers.filter((tier) => tier.accountUsername === descriptor.username)
    if (!accountTiers.length) continue

    const [userOneId, userTwoId] =
      senderId < recipient.id ? [senderId, recipient.id] : [recipient.id, senderId]
    const conversation = await prisma.directConversation.upsert({
      where: {
        organizationId_userOneId_userTwoId: {
          organizationId,
          userOneId,
          userTwoId,
        },
      },
      create: { organizationId, userOneId, userTwoId },
      update: {},
    })

    const candidateIds = accountTiers.flatMap((tier) => [
      `${tier.clientPrefix}:${recipient.id}`,
      ...(tier.legacyPrefixes ?? []).map((prefix) => `${prefix}:${recipient.id}`),
    ])
    const existing = await prisma.directMessage.findMany({
      where: {
        organizationId,
        conversationId: conversation.id,
        senderUserId: senderId,
        clientMessageId: { in: candidateIds },
      },
      select: { clientMessageId: true },
    })
    const existingKeys = new Set(existing.map((row) => row.clientMessageId))
    const missing = accountTiers.filter((tier) => {
      const ownKey = `${tier.clientPrefix}:${recipient.id}`
      if (existingKeys.has(ownKey)) return false
      return !(tier.legacyPrefixes ?? []).some((prefix) =>
        existingKeys.has(`${prefix}:${recipient.id}`),
      )
    })
    if (!missing.length) continue

    let latestCreatedAt: Date | null = null
    for (const tier of missing) {
      const createdAt = new Date(baseMs + tier.offsetSeconds * 1000)
      const clientMessageId = `${tier.clientPrefix}:${recipient.id}`
      await prisma.directMessage.upsert({
        where: {
          conversationId_senderUserId_clientMessageId: {
            conversationId: conversation.id,
            senderUserId: senderId,
            clientMessageId,
          },
        },
        create: {
          organizationId,
          conversationId: conversation.id,
          senderUserId: senderId,
          clientMessageId,
          body: tier.body,
          createdAt,
        },
        update: {},
      })
      latestCreatedAt = createdAt
      insertedCount += 1
    }
    if (latestCreatedAt) {
      await prisma.directConversation.updateMany({
        where: {
          id: conversation.id,
          organizationId,
          OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: latestCreatedAt } }],
        },
        data: { lastMessageAt: latestCreatedAt },
      })
    }
  }
  return insertedCount
}
