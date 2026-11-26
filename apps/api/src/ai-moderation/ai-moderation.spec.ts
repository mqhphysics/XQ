import 'reflect-metadata'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { policies, humanReviewRequired, endpoint } from './ai-policy'
import { sealKey, openKey } from './ai-vault'
import { AiModerationService, mediaModerationDescription } from './ai-moderation.service'
import type { PrismaService } from '../database/prisma.service'
import type { AiModerationSetting } from '../generated/prisma/client'
test('review policies preserve abnormal-content review and a bounded sampling rate', () => {
  const p = policies({ POST: { enabled: true, human: 'SAMPLE', sampleRate: 20 } })
  assert.equal(humanReviewRequired(p.POST, 'ALLOW', 0.19), true)
  assert.equal(humanReviewRequired(p.POST, 'ALLOW', 0.21), false)
  assert.equal(humanReviewRequired(p.POST, 'BLOCK', 0.99), true)
  assert.equal(p.USER_AVATAR.human, 'ALL')
  assert.equal(policies({ POST: { sampleRate: 999 } }).POST.sampleRate, 100)
  assert.throws(() => endpoint('https://secret:password@example.test/v1'))
  assert.throws(() => endpoint('https://example.test/v1?api_key=secret'))
})
test('AI service never reads or queues private-message resources', async () => {
  const db = new Proxy(
    {},
    {
      get() {
        throw Error('Private data must not be read')
      },
    },
  ) as PrismaService
  const service = new AiModerationService(db)
  assert.equal(await service.source(db, 'org', 'DIRECT_MESSAGE', 'id'), null)
  await service.enqueue(db, 'org', 'DIRECT_MESSAGE' as 'POST', 'id')
})
test('provider keys stay encrypted and are bound to the organization', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'xiaoqiu-ai-')),
    file = join(directory, 'key'),
    old = process.env.AI_REVIEW_KEY_FILE
  process.env.AI_REVIEW_KEY_FILE = file
  try {
    const value = await sealKey('FICTIONAL_TEST_KEY', 'org-a')
    assert(!value.includes('FICTIONAL_TEST_KEY'))
    assert.equal(await openKey(value, 'org-a'), 'FICTIONAL_TEST_KEY')
    await assert.rejects(openKey(value, 'org-b'))
  } finally {
    if (old === undefined) delete process.env.AI_REVIEW_KEY_FILE
    else process.env.AI_REVIEW_KEY_FILE = old
    await unlink(file)
    await rmdir(directory)
  }
})
test('OpenAI-compatible provider contract validates its result and fails closed on malformed output', async () => {
  let malformed = false,
    received: { model?: string; messages: Array<{ content: Array<{ type?: string }> }> } | null =
      null
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += String(chunk)
    received = JSON.parse(raw) as {
      model?: string
      messages: Array<{ content: Array<{ type?: string }> }>
    }
    assert.equal(req.url, '/v1/chat/completions')
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: malformed
                ? 'not-json'
                : JSON.stringify({ decision: 'ALLOW', summary: '模拟服务测试通过' }),
            },
          },
        ],
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert(address && typeof address !== 'string')
    const setting = {
        organizationId: 'test',
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        protocol: 'CHAT_COMPLETIONS',
        model: 'fixture-model',
        encryptedKey: null,
      } as AiModerationSetting,
      service = new AiModerationService({} as PrismaService)
    assert.equal(
      (await service.ask(setting, 'FICTIONAL_PUBLIC_TEXT', ['data:image/webp;base64,Zg==']))
        .decision,
      'ALLOW',
    )
    assert(received)
    const parsedReceived = received as {
      model?: string
      messages: Array<{ content: Array<{ type?: string }> }>
    }
    assert.equal(parsedReceived.model, 'fixture-model')
    assert.equal(parsedReceived.messages[1]?.content[1]?.type, 'image_url')
    malformed = true
    await assert.rejects(service.ask(setting, 'FICTIONAL_PUBLIC_TEXT', []), /JSON/)
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
test('media moderation prompts allow non-football healthy avatars/backgrounds and PUBLIC_FIRST REVIEW stays visible', async () => {
  assert.match(mediaModerationDescription('PLAYER_BACKGROUND'), /不要求与足球相关/)
  assert.match(mediaModerationDescription('USER_BACKGROUND'), /动漫/)
  assert.match(mediaModerationDescription('PLAYER_AVATAR'), /不要求与足球相关/)

  for (const decision of ['REVIEW', 'BLOCK'] as const) {
    const assetUpdates: Array<Record<string, unknown>> = []
    let currentCover = '/api/media-assets/14b6f007-db46-4ed5-9061-750bcc58daba/content'
    const jobRow = {
      id: 'job-1',
      organizationId: 'org-1',
      resourceType: 'MEDIA',
      targetId: '14b6f007-db46-4ed5-9061-750bcc58daba',
      purpose: 'PLAYER_BACKGROUND',
      contentVersion: '1',
      status: 'RUNNING',
      reviewedAt: null,
      attempts: 1,
      source: {
        text: mediaModerationDescription('PLAYER_BACKGROUND'),
        urls: ['/api/media-assets/14b6f007-db46-4ed5-9061-750bcc58daba/poster'],
        ownerId: 'user-1',
        version: '1',
        purpose: 'PLAYER_BACKGROUND',
        animated: false,
        previousUrl: '/api/media/defaults/player-cover-v1.webp',
      },
    }
    const reviewUpdates: Array<Record<string, unknown>> = []
    const db = {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
      $executeRaw: async () => 1,
      aiModerationReview: {
        findUniqueOrThrow: async () => jobRow,
        update: async ({ data }: { data: Record<string, unknown> }) => {
          reviewUpdates.push(data)
          return data
        },
        updateMany: async () => ({ count: 1 }),
      },
      aiModerationSetting: {
        findUnique: async () => ({
          organizationId: 'org-1',
          enabled: true,
          protocol: 'CHAT_COMPLETIONS',
          baseUrl: 'https://mock.invalid/v1',
          model: 'mock',
          encryptedKey: null,
          policies: {
            PLAYER_BACKGROUND: { enabled: true, publication: 'PUBLIC_FIRST', human: 'ALL', sampleRate: 10 },
          },
        }),
      },
      managedMediaAsset: {
        findFirst: async () => ({
          id: '14b6f007-db46-4ed5-9061-750bcc58daba',
          organizationId: 'org-1',
          purpose: 'PLAYER_BACKGROUND',
          targetId: 'player-1',
          uploaderUserId: 'user-1',
          version: 1,
          frames: 1,
          mimeType: 'image/jpeg',
          createdAt: new Date(1000),
        }),
        update: async ({ data }: { data: Record<string, unknown> }) => {
          assetUpdates.push(data)
          return {
            id: '14b6f007-db46-4ed5-9061-750bcc58daba',
            organizationId: 'org-1',
            purpose: 'PLAYER_BACKGROUND',
            targetId: 'player-1',
            version: 2,
            createdAt: new Date(1000),
          }
        },
      },
      playerProfile: {
        findUnique: async () => ({ coverUrl: currentCover }),
        updateMany: async ({ data }: { data: { coverUrl?: string | null } }) => {
          if (data.coverUrl !== undefined) currentCover = String(data.coverUrl)
          return { count: 1 }
        },
      },
    } as unknown as PrismaService

    const service = new AiModerationService(db)
    service.image = async () => 'data:image/webp;base64,Zg=='
    service.ask = async () => ({ decision, summary: decision === 'REVIEW' ? '需人工复核' : '违规内容' })

    await service.process('job-1')
    assert.equal(assetUpdates[0]?.visibility, decision === 'REVIEW' ? 'ACTIVE' : 'HIDDEN')
    assert.equal(reviewUpdates[0]?.needsHumanReview, true)
    assert.equal(reviewUpdates[0]?.decision, decision)
  }

  let hiddenPostStatus: unknown = null
  const postDb = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(postDb),
    $executeRaw: async () => 1,
    aiModerationReview: {
      findUniqueOrThrow: async () => ({
        id: 'job-post',
        organizationId: 'org-1',
        resourceType: 'POST',
        targetId: 'post-1',
        purpose: 'POST',
        contentVersion: '2026-11-26T00:00:00.000Z',
        status: 'RUNNING',
        reviewedAt: null,
        attempts: 1,
        source: { text: '测试帖', urls: [], ownerId: 'user-1', version: '2026-11-26T00:00:00.000Z', purpose: 'POST', animated: false },
      }),
      update: async () => ({}),
      updateMany: async () => ({ count: 1 }),
    },
    aiModerationSetting: {
      findUnique: async () => ({
        organizationId: 'org-1',
        enabled: true,
        protocol: 'CHAT_COMPLETIONS',
        baseUrl: 'https://mock.invalid/v1',
        model: 'mock',
        encryptedKey: null,
        policies: { POST: { enabled: true, publication: 'AI_FIRST', human: 'ALL', sampleRate: 10 } },
      }),
    },
    post: {
      findFirst: async () => ({
        id: 'post-1',
        title: '标题',
        body: '测试帖',
        imageUrl: null,
        authorUserId: 'user-1',
        tags: [],
        updatedAt: new Date('2026-11-26T00:00:00.000Z'),
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        hiddenPostStatus = data.status
        return { updatedAt: new Date('2026-11-26T00:00:01.000Z') }
      },
    },
  } as unknown as PrismaService
  const postService = new AiModerationService(postDb)
  postService.ask = async () => ({ decision: 'REVIEW', summary: 'AI_FIRST 需复核' })
  await postService.process('job-post')
  assert.equal(hiddenPostStatus, 'HIDDEN')
})
