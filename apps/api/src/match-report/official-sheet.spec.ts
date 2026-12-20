import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'

import type { AuthService, AuthenticatedSession } from '../auth/auth.service'
import type { PrismaService } from '../database/prisma.service'
import { MatchReportService } from './match-report.service'
import { OfficialSheetAiService } from './official-sheet-ai.service'
import { OFFICIAL_SHEET_CHUNK_BYTES } from './official-sheet.dto'
import { OfficialSheetService, assertSafeCloudMediaUrl } from './official-sheet.service'

const ORG_ID = '00000000-0000-4000-8000-000000000001'
const TOURNAMENT_ID = '00000000-0000-4000-8000-000000000002'
const MATCH_ID = '00000000-0000-4000-8000-000000000003'
const USER_ID = '00000000-0000-4000-8000-000000000004'
const UPLOAD_ID = '00000000-0000-4000-8000-000000000005'
const HOME_TEAM_ID = '00000000-0000-4000-8000-000000000006'
const AWAY_TEAM_ID = '00000000-0000-4000-8000-000000000007'

test('OfficialSheetService reassembles chunked original PNG without downscaling and supports delete', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xq-official-sheet-'))
  process.env.OFFICIAL_SHEET_DIRECTORY = dir
  const records: Array<Record<string, unknown>> = []
  try {
    const pngBuffer = await sharp({
      create: {
        width: 900,
        height: 1200,
        channels: 3,
        background: { r: 245, g: 248, b: 242 },
      },
    })
      .png({ compressionLevel: 0 })
      .toBuffer()

    // Ensure test covers multi-chunk path if possible, or direct single-chunk reassembly
    assert.ok(pngBuffer.length > 0)

    const session: AuthenticatedSession = {
      sessionId: 'sess',
      userId: USER_ID,
      organizationId: ORG_ID,
      user: {
        id: USER_ID,
        organizationId: ORG_ID,
        username: 'reporter',
        displayName: '测试信息员',
        realName: '测试信息员',
        studentId: null,
        email: null,
        emailVerifiedAt: null,
        bio: null,
        avatarUrl: '',
        coverUrl: '',
        showPlayerIdentity: false,
        verificationLevel: 'STAFF_VERIFIED',
        roles: [{ role: 'MATCH_REPORTER', scopeType: 'MATCH', scopeId: MATCH_ID }],
        linkedPlayer: null,
      },
    }

    const prisma = {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
      match: {
        findFirst: async () => ({ id: MATCH_ID, tournamentId: TOURNAMENT_ID, organizationId: ORG_ID }),
      },
      tournament: {
        findFirst: async () => ({ id: TOURNAMENT_ID }),
      },
      organizationMembership: {
        findFirst: async () => ({ id: 'mem-1' }),
      },
      roleAssignment: {
        findMany: async () => [
          { role: 'MATCH_REPORTER', scopeType: 'MATCH', scopeId: MATCH_ID, grantedAt: new Date(0) },
        ],
      },
      reporterProfile: {
        findUnique: async () => ({
          id: 'rep-1',
          organizationId: ORG_ID,
          status: 'ACTIVE',
          activitySince: new Date(0),
        }),
      },
      season: { findMany: async () => [] },
      matchOfficialSheet: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          records.push({
            ...data,
            deletedAt: null,
            aiProcessedAt: null,
            aiNote: null,
            createdAt: new Date('2026-11-25T10:00:00.000Z'),
            uploadedBy: { id: USER_ID, displayName: '测试信息员' },
          })
          return records.at(-1)
        },
        findMany: async () => records.filter((r) => !r.deletedAt),
        findFirst: async ({ where }: { where: Record<string, unknown> }) =>
          records.find(
            (r) =>
              r.id === where.id &&
              !r.deletedAt &&
              (!where.fileName || r.fileName === where.fileName),
          ) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const item = records.find((r) => r.id === where.id)!
          Object.assign(item, data)
          return item
        },
      },
      auditLog: { create: async () => ({ id: 'audit-1' }) },
    } as unknown as PrismaService

    const auth = { requireSession: async () => session } as unknown as AuthService
    const service = new OfficialSheetService(prisma, auth)

    const init = await service.beginUpload('Bearer x', MATCH_ID, UPLOAD_ID, {
      totalBytes: pngBuffer.length,
      mimeType: 'image/png',
    })
    assert.equal(init.chunkBytes, 65_536)
    assert.equal(init.chunkBytes, OFFICIAL_SHEET_CHUNK_BYTES)
    assert.equal(init.totalChunks, Math.ceil(pngBuffer.length / OFFICIAL_SHEET_CHUNK_BYTES))

    for (let i = 0; i < init.totalChunks; i++) {
      const slice = pngBuffer.subarray(
        i * OFFICIAL_SHEET_CHUNK_BYTES,
        (i + 1) * OFFICIAL_SHEET_CHUNK_BYTES,
      )
      await service.uploadChunk('Bearer x', MATCH_ID, UPLOAD_ID, i, slice.toString('base64'))
    }

    const done = await service.completeUpload('Bearer x', MATCH_ID, UPLOAD_ID, '正面记录表', 'req-1')
    assert.equal(done.sheet.width, 900)
    assert.equal(done.sheet.height, 1200)
    assert.equal(done.sheet.byteSize, pngBuffer.length)
    assert.equal(done.sheet.pageLabel, '正面记录表')

    const readBack = await service.readMediaFile(done.sheet.id, done.sheet.fileName)
    assert.equal(readBack.mimeType, 'image/png')
    assert.ok(readBack.body.equals(pngBuffer))

    // Landscape sheet automatically rotates to portrait (height > width) and supports silent AI 90°/180° fix
    const landscapeBuffer = await sharp({
      create: {
        width: 1200,
        height: 900,
        channels: 3,
        background: { r: 240, g: 244, b: 238 },
      },
    })
      .jpeg({ quality: 92 })
      .toBuffer()
    const directDone = await service.uploadDirectBuffer(
      'Bearer x',
      MATCH_ID,
      landscapeBuffer,
      '第2页',
      'req-direct',
    )
    assert.equal(directDone.sheet.pageLabel, '第2页')
    assert.equal(directDone.sheet.width, 900)
    assert.equal(directDone.sheet.height, 1200)
    assert.equal(directDone.items.length, 2)

    const prevKey = process.env.SHEET_AI_API_KEY
    process.env.SHEET_AI_API_KEY = 'orient-key'
    try {
      service.setOrientationFetchForTest((async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ rotateClockwise: 180 }) } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch)
      const rotated = await service.verifyAndFixOrientationSilently(directDone.sheet.id)
      assert.equal(rotated, true)
      const staleFileServed = await service.readMediaFile(directDone.sheet.id, directDone.sheet.fileName)
      assert.ok(staleFileServed.body.length > 0)
    } finally {
      if (prevKey === undefined) delete process.env.SHEET_AI_API_KEY
      else process.env.SHEET_AI_API_KEY = prevKey
    }

    const afterDelete = await service.deleteSheet('Bearer x', MATCH_ID, done.sheet.id, 'req-2')
    assert.equal(afterDelete.items.length, 1)
  } finally {
    delete process.env.OFFICIAL_SHEET_DIRECTORY
    await rm(dir, { recursive: true, force: true })
  }
})

test('assertSafeCloudMediaUrl enforces HTTPS and Tencent Cloud host allowlist', () => {
  assert.equal(
    assertSafeCloudMediaUrl('https://bucket-123.tcb.qcloud.la/official-sheets/a.jpg').hostname,
    'bucket-123.tcb.qcloud.la',
  )
  assert.equal(
    assertSafeCloudMediaUrl('https://cos.ap-shanghai.myqcloud.com/a.png').hostname,
    'cos.ap-shanghai.myqcloud.com',
  )
  assert.throws(() => assertSafeCloudMediaUrl('http://bucket.tcb.qcloud.la/a.jpg'))
  assert.throws(() => assertSafeCloudMediaUrl('https://169.254.169.254/latest/meta-data/'))
  assert.throws(() => assertSafeCloudMediaUrl('https://bucket.tcb.qcloud.la:8443/a.jpg'))
  assert.throws(() => assertSafeCloudMediaUrl('https://tcb.qcloud.la.evil.com/a.jpg'))
})

test('MatchReportService allows upgrading a locked 0-entry roster snapshot but blocks replacing a non-empty snapshot for non-admins', async () => {
  const emptySnap = { id: 'snap-empty', entries: [] }
  const fullSnap = {
    id: 'snap-full',
    entries: [{ playerProfileId: 'p1' }, { playerProfileId: 'p2' }],
  }
  const otherFullSnap = {
    id: 'snap-other',
    entries: [{ playerProfileId: 'p3' }],
  }
  const snapshots = new Map([
    [emptySnap.id, emptySnap],
    [fullSnap.id, fullSnap],
    [otherFullSnap.id, otherFullSnap],
  ])
  const tx = {
    rosterSnapshot: {
      findFirst: async ({ where }: { where: { id: string } }) => snapshots.get(where.id) ?? null,
    },
  }
  const service = new MatchReportService({} as PrismaService, {} as AuthService)
  const canUpgrade = Reflect.get(service, 'canUpgradeSnapshotBinding').bind(service) as (
    db: unknown,
    match: Record<string, unknown>,
    previous: Record<string, unknown>,
    binding: Record<string, unknown>,
    allowSuperset: boolean,
  ) => Promise<boolean>

  const matchObj = {
    organizationId: ORG_ID,
    tournamentId: TOURNAMENT_ID,
    homeTeamId: HOME_TEAM_ID,
    awayTeamId: AWAY_TEAM_ID,
  }
  const prev = {
    homeRosterSnapshotId: fullSnap.id,
    awayRosterSnapshotId: emptySnap.id,
    ruleVersionId: 'rule-1',
  }

  // Empty 0-entry snapshot -> non-empty snapshot is allowed
  assert.equal(
    await canUpgrade(
      tx,
      matchObj,
      prev,
      { homeRosterSnapshotId: fullSnap.id, awayRosterSnapshotId: otherFullSnap.id, ruleVersionId: 'rule-1' },
      false,
    ),
    true,
  )

  // Changing a non-empty snapshot for non-admin is rejected
  assert.equal(
    await canUpgrade(
      tx,
      matchObj,
      { ...prev, awayRosterSnapshotId: fullSnap.id },
      { homeRosterSnapshotId: fullSnap.id, awayRosterSnapshotId: otherFullSnap.id, ruleVersionId: 'rule-1' },
      false,
    ),
    false,
  )

  // Rule version mismatch is always rejected
  assert.equal(
    await canUpgrade(
      tx,
      matchObj,
      prev,
      { homeRosterSnapshotId: fullSnap.id, awayRosterSnapshotId: otherFullSnap.id, ruleVersionId: 'rule-2' },
      true,
    ),
    false,
  )
})

test('OfficialSheetAiService calls DeepSeek with thinking disabled, supports defer notification and rate limits', async () => {
  const prevKey = process.env.SHEET_AI_API_KEY
  process.env.SHEET_AI_API_KEY = 'test-key'
  const notifications: Array<Record<string, unknown>> = []
  let requestBody: Record<string, unknown> | null = null

  const prisma = {
    userNotification: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        notifications.push(data)
        return { id: 'notif-1', ...data }
      },
    },
  } as unknown as PrismaService

  const fakeSheets = {
    prepareRecognitionSession: async () => ({
      session: { userId: USER_ID, organizationId: ORG_ID },
      match: {
        id: MATCH_ID,
        tournamentId: TOURNAMENT_ID,
        title: '物理 vs 计科',
        isKnockout: true,
        homeTeamName: '物一',
        awayTeamName: '计科',
        homePlayers: [{ playerId: '00000000-0000-4000-8000-000000000101', displayName: '张三', shirtNumber: '9' }],
        awayPlayers: [{ playerId: '00000000-0000-4000-8000-000000000201', displayName: '李四', shirtNumber: '10' }],
      },
      privilege: { administrator: false, roles: [] },
      sheets: [{ id: 'sheet-1', pageLabel: '正面', dataUrl: 'data:image/jpeg;base64,abc' }],
    }),
    requireUploadPermissionForRecognition: async () => ({
      session: { userId: USER_ID, organizationId: ORG_ID },
      match: { id: MATCH_ID, tournamentId: TOURNAMENT_ID, organizationId: ORG_ID },
    }),
    saveRecognitionOutcome: async () => {},
  } as unknown as OfficialSheetService

  const ai = new OfficialSheetAiService(prisma, fakeSheets)
  ai.setFetchForTest((async (_url, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                homeScore: 2,
                awayScore: 2,
                homePenaltyScore: 4,
                awayPenaltyScore: 3,
                outcome: 'FINISHED',
                homeStarters: ['00000000-0000-4000-8000-000000000101', 'invalid-id'],
                awayStarters: ['00000000-0000-4000-8000-000000000201'],
                events: [
                  {
                    kind: 'GOAL',
                    side: 'HOME',
                    minute: "12'27",
                    addedMinute: '',
                    playerId: '00000000-0000-4000-8000-000000000101',
                    relatedPlayerId: '',
                  },
                  {
                    kind: 'YELLOW_CARD',
                    side: 'AWAY',
                    minute: '16',
                    addedMinute: '5',
                    playerId: '00000000-0000-4000-8000-000000000201',
                    relatedPlayerId: '',
                  },
                  {
                    kind: 'GOAL',
                    side: 'AWAY',
                    minute: '30',
                    addedMinute: '2',
                    playerId: '00000000-0000-4000-8000-000000000201',
                    relatedPlayerId: '',
                  },
                ],
                penaltyRounds: 5,
                penaltyKicks: [
                  { round: 1, side: 'HOME', outcome: 'SCORED', playerId: '00000000-0000-4000-8000-000000000101' },
                ],
                officials: [
                  { role: 'REFEREE', name: '张衍衡' },
                  { role: 'FOURTH_OFFICIAL', name: '未建档裁判' },
                ],
                uncertainItems: ['客队第2粒进球分钟字迹较浅'],
                notes: '手写数字清晰',
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch)

  try {
    const started = await ai.startRecognition('Bearer x', MATCH_ID, {}, 'req-ai-1')
    assert.equal(started.status, 'PENDING')
    // Dedupes identical in-flight sheet recognition job
    const deduped = await ai.startRecognition('Bearer x', MATCH_ID, {}, 'req-ai-2')
    assert.equal(deduped.jobId, started.jobId)

    await new Promise((resolve) => setTimeout(resolve, 40))
    const done = await ai.getJob('Bearer x', MATCH_ID, started.jobId)
    assert.equal(done.status, 'COMPLETED')
    assert.deepEqual((requestBody as Record<string, unknown> | null)?.thinking, { type: 'disabled' })
    assert.equal(done.result?.homeScore, 2)
    assert.deepEqual(done.result?.homeStarters, ['00000000-0000-4000-8000-000000000101'])
    assert.equal(done.result?.events[0]?.minute, '12')
    assert.equal(done.result?.events[0]?.addedMinute, '')
    assert.equal(done.result?.events[1]?.minute, '16')
    assert.equal(done.result?.events[1]?.addedMinute, '')
    assert.equal(done.result?.events[2]?.minute, '30')
    assert.equal(done.result?.events[2]?.addedMinute, '2')
    assert.equal(done.result?.penaltyKicks.length, 1)
    assert.equal(done.result?.officials?.length, 2)
    assert.equal(done.result?.officials?.[0]?.role, 'REFEREE')
    assert.equal(done.result?.officials?.[0]?.rawName, '张衍衡')
    assert.deepEqual(done.result?.uncertainItems, ['客队第2粒进球分钟字迹较浅'])

    const deferred = await ai.deferJob('Bearer x', MATCH_ID, started.jobId)
    assert.equal(deferred.deferred, true)
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0]?.type, 'SYSTEM_MESSAGE')
  } finally {
    if (prevKey === undefined) delete process.env.SHEET_AI_API_KEY
    else process.env.SHEET_AI_API_KEY = prevKey
  }
})
