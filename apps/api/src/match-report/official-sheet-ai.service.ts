import { randomUUID } from 'node:crypto'

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common'
import { ERROR_CODES } from '@xiaoqiu/contracts'

import { ApiHttpException } from '../common/api-http.exception'
import { PrismaService } from '../database/prisma.service'
import type {
  OfficialSheetAiEventResultDto,
  OfficialSheetAiJobDto,
  OfficialSheetAiParsedResultDto,
  OfficialSheetAiPenaltyKickResultDto,
  StartOfficialSheetRecognitionDto,
} from './official-sheet.dto'
import { OfficialSheetService } from './official-sheet.service'

const USER_TEN_MINUTE_WINDOW_MS = 10 * 60 * 1000
const USER_TEN_MINUTE_LIMIT = 10
const USER_DAY_WINDOW_MS = 24 * 60 * 60 * 1000
const USER_DAY_LIMIT = 40
const MATCH_HOUR_WINDOW_MS = 60 * 60 * 1000
const MATCH_HOUR_LIMIT = 8
const JOB_TTL_MS = 2 * 60 * 60 * 1000

const VALID_EVENT_KINDS = new Set([
  'GOAL',
  'OWN_GOAL',
  'YELLOW_CARD',
  'RED_CARD',
  'SUBSTITUTION',
] as const)

type JobRecord = OfficialSheetAiJobDto & {
  organizationId: string
  userId: string
  matchTitleCache: string
  dedupeKey: string
  deferredUserId: string | null
  notificationSent: boolean
}

type RecognitionContext = Awaited<ReturnType<OfficialSheetService['prepareRecognitionSession']>>

@Injectable()
export class OfficialSheetAiService {
  private readonly logger = new Logger(OfficialSheetAiService.name)
  private readonly jobs = new Map<string, JobRecord>()
  private readonly userUsage = new Map<string, number[]>()
  private readonly matchUsage = new Map<string, number[]>()
  private fetchImpl: typeof fetch = fetch

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OfficialSheetService) private readonly sheets: OfficialSheetService,
  ) {}

  setFetchForTest(fn: typeof fetch) {
    this.fetchImpl = fn
  }

  async startRecognition(
    authorization: string | undefined,
    matchId: string,
    body: StartOfficialSheetRecognitionDto,
    requestId: string,
  ): Promise<OfficialSheetAiJobDto> {
    const context = await this.sheets.prepareRecognitionSession(authorization, matchId, body.sheetIds)
    const sheetIds = context.sheets.map((sheet) => sheet.id)
    const dedupeKey = `${context.session.organizationId}:${context.match.id}:${[...sheetIds].sort().join(',')}`
    this.pruneExpiredJobs()

    for (const existing of this.jobs.values()) {
      if (existing.dedupeKey === dedupeKey && existing.status === 'PENDING') {
        return this.serializeJob(existing)
      }
    }

    const apiKey = process.env.SHEET_AI_API_KEY?.trim()
    if (!apiKey) {
      throw new ApiHttpException(HttpStatus.SERVICE_UNAVAILABLE, {
        code: ERROR_CODES.CONFLICT,
        message: '服务器暂未配置四官表 AI 识别密钥，请联系管理员处理',
      })
    }

    this.assertAndRecordQuota(context.session.userId, context.match.id)

    const job: JobRecord = {
      jobId: randomUUID(),
      matchId: context.match.id,
      organizationId: context.session.organizationId,
      userId: context.session.userId,
      matchTitleCache: context.match.title,
      dedupeKey,
      status: 'PENDING',
      deferred: false,
      deferredUserId: null,
      notificationSent: false,
      sheetIds,
      error: null,
      result: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    }
    this.jobs.set(job.jobId, job)

    void this.executeRecognition(job, context, apiKey, requestId)
    return this.serializeJob(job)
  }

  async getJob(
    authorization: string | undefined,
    matchId: string,
    jobId: string,
  ): Promise<OfficialSheetAiJobDto> {
    const { session, match } = await this.sheets.requireUploadPermissionForRecognition(
      authorization,
      matchId,
    )
    const job = this.jobs.get(jobId)
    if (!job || job.organizationId !== session.organizationId || job.matchId !== match.id) {
      throw new ApiHttpException(HttpStatus.NOT_FOUND, {
        code: ERROR_CODES.NOT_FOUND,
        message: '识别任务不存在或已过期',
      })
    }
    return this.serializeJob(job)
  }

  async deferJob(
    authorization: string | undefined,
    matchId: string,
    jobId: string,
  ): Promise<OfficialSheetAiJobDto> {
    const { session, match } = await this.sheets.requireUploadPermissionForRecognition(
      authorization,
      matchId,
    )
    const job = this.jobs.get(jobId)
    if (!job || job.organizationId !== session.organizationId || job.matchId !== match.id) {
      throw new ApiHttpException(HttpStatus.NOT_FOUND, {
        code: ERROR_CODES.NOT_FOUND,
        message: '识别任务不存在或已过期',
      })
    }
    job.deferred = true
    job.deferredUserId = session.userId
    if (job.status !== 'PENDING' && !job.notificationSent) {
      await this.notifyDeferredUser(job, job.matchTitleCache)
    }
    return this.serializeJob(job)
  }

  private assertAndRecordQuota(userId: string, matchId: string) {
    const now = Date.now()
    const userTimestamps = (this.userUsage.get(userId) ?? []).filter(
      (t) => now - t < USER_DAY_WINDOW_MS,
    )
    const recent10m = userTimestamps.filter((t) => now - t < USER_TEN_MINUTE_WINDOW_MS)
    if (recent10m.length >= USER_TEN_MINUTE_LIMIT) {
      throw new ApiHttpException(HttpStatus.TOO_MANY_REQUESTS, {
        code: ERROR_CODES.CONFLICT,
        message: '10 分钟内四官表 AI 识别次数较多，请稍后再试或直接手动录入',
      })
    }
    if (userTimestamps.length >= USER_DAY_LIMIT) {
      throw new ApiHttpException(HttpStatus.TOO_MANY_REQUESTS, {
        code: ERROR_CODES.CONFLICT,
        message: '今日四官表 AI 识别已达上限（40 次），请明日再试或直接手动录入',
      })
    }

    const matchTimestamps = (this.matchUsage.get(matchId) ?? []).filter(
      (t) => now - t < MATCH_HOUR_WINDOW_MS,
    )
    if (matchTimestamps.length >= MATCH_HOUR_LIMIT) {
      throw new ApiHttpException(HttpStatus.TOO_MANY_REQUESTS, {
        code: ERROR_CODES.CONFLICT,
        message: '本场 1 小时内 AI 识别次数已达上限，请稍后再试或直接手动录入',
      })
    }

    userTimestamps.push(now)
    matchTimestamps.push(now)
    this.userUsage.set(userId, userTimestamps)
    this.matchUsage.set(matchId, matchTimestamps)
  }

  private async executeRecognition(
    job: JobRecord & { matchTitleCache?: string },
    context: RecognitionContext,
    apiKey: string,
    requestId: string,
  ) {
    job.matchTitleCache = context.match.title
    const baseUrl = (process.env.SHEET_AI_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')
    const model = process.env.SHEET_AI_MODEL || 'deepseek-flash'
    const startedAt = Date.now()
    try {
      const prompt = this.buildPrompt(context)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 90_000)
      let rawText = ''
      try {
        const response = await this.fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            thinking: { type: 'disabled' },
            temperature: 0.1,
            max_tokens: 4096,
            messages: [
              { role: 'system', content: prompt.system },
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt.user },
                  ...context.sheets.map((sheet) => ({
                    type: 'image_url',
                    image_url: { url: sheet.dataUrl },
                  })),
                ],
              },
            ],
          }),
        })
        if (!response.ok) {
          const text = await response.text().catch(() => '')
          throw new Error(`AI 服务返回 HTTP ${response.status}${text ? `: ${text.slice(0, 180)}` : ''}`)
        }
        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>
        }
        rawText = payload.choices?.[0]?.message?.content?.trim() ?? ''
      } finally {
        clearTimeout(timer)
      }

      const parsed = normalizeRecognizedResult(rawText, context)
      job.status = 'COMPLETED'
      job.result = parsed
      job.error = null
      job.completedAt = new Date().toISOString()

      await this.sheets.saveRecognitionOutcome({
        organizationId: job.organizationId,
        userId: job.userId,
        matchId: job.matchId,
        sheetIds: job.sheetIds,
        status: 'PROCESSED',
        note: `DeepSeek AI 识别完成（${Date.now() - startedAt}ms）`,
        result: parsed as unknown as Record<string, unknown>,
        requestId,
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message.slice(0, 240) : '四官表 AI 识别失败，请人工核对录入'
      this.logger.warn(`Official sheet AI failed (${job.matchId}): ${message}`)
      job.status = 'FAILED'
      job.error = message
      job.completedAt = new Date().toISOString()

      await this.sheets
        .saveRecognitionOutcome({
          organizationId: job.organizationId,
          userId: job.userId,
          matchId: job.matchId,
          sheetIds: job.sheetIds,
          status: 'FAILED',
          note: message,
          result: null,
          requestId,
        })
        .catch(() => undefined)
    }

    if (job.deferred && !job.notificationSent) {
      await this.notifyDeferredUser(job, context.match.title)
    }
  }

  private async notifyDeferredUser(
    job: JobRecord & { matchTitleCache?: string },
    matchTitle: string,
  ) {
    const recipientUserId = job.deferredUserId ?? job.userId
    job.notificationSent = true
    const titlePrefix = job.status === 'COMPLETED' ? '四官表 AI 识别已完成' : '四官表 AI 识别未成功'
    const label = matchTitle || job.matchTitleCache || '本场比赛'
    const summary =
      job.status === 'COMPLETED' && job.result
        ? `${label} · 识别比分 ${job.result.homeScore ?? '-'}:${job.result.awayScore ?? '-'}，点击进入战报查看并确认`
        : `${label} · ${job.error ?? '识别超时或图片不够清晰，请重拍上传或手动录入'}`
    try {
      await this.prisma.userNotification.create({
        data: {
          organizationId: job.organizationId,
          recipientUserId,
          actorUserId: recipientUserId,
          type: 'SYSTEM_MESSAGE',
          title: titlePrefix,
          body: summary.slice(0, 500),
          linkPath: `/pages/readonly-match-detail/index?matchId=${encodeURIComponent(job.matchId)}&openReport=1`,
          deduplicationKey: `sheet-ai:${job.jobId}:${recipientUserId}`,
          metadata: {
            matchId: job.matchId,
            jobId: job.jobId,
            status: job.status,
          },
        },
      })
    } catch (error) {
      this.logger.warn(
        `Failed to create deferred AI notification (${job.jobId}): ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  private buildPrompt(context: RecognitionContext) {
    const formatRoster = (
      players: Array<{ playerId: string; displayName: string; shirtNumber: string | null }>,
    ) =>
      players
        .map((p) => `${p.shirtNumber ? `#${p.shirtNumber}` : '#-'} ${p.displayName} (id:${p.playerId})`)
        .join('\n') || '（暂无名单）'

    return {
      system: [
        '你是校园八人制足球赛事“四官表（第四官员比赛记录表）”视觉识别助手。',
        '请仔细阅读照片中的所有信息，并与提供的主客队名单（球衣号码与姓名）准确匹配后，仅输出合法的 JSON 对象（不要使用 markdown 代码块或多余解释）。',
        '无法辨认的字段请填 null 或空数组，禁止编造名单以外的 playerId。',
        '重要计时与首发规则：',
        '1. 表中常见的读秒格式如 12\'27、16\'05、38\'34、47\'27、52\'38、57\'35，表示“第12分27秒”等秒表计时，撇号前的数字是 minute（12、16、38、47、52、57），撇号后的两位数字是秒数，绝对不能填入 addedMinute！addedMinute 仅当表中在半场或全场节点明确标注 +X（如 30+2、60+1、20+1、40+2）时填写，其余情况一律填 ""。',
        '2. 若事件时间写为当日现实钟点（如 12:38），请对照表头“上半场开始时间/下半场开始时间”换算为比赛分钟（校园八人制通常男足半场30分钟/全场60分钟，女足半场20分钟/全场40分钟）。',
        '3. homeStarters / awayStarters：校园八人制每队首发最多 8 人，只收入表内有明确手写对勾（✓ / √ / 圈标）的首发球员（每队最多 8 人）；若整队名单完全没有勾选标记，则返回 []，禁止把整份印刷大名单全部塞入首发。',
      ].join('\n'),
      user: [
        `比赛：${context.match.title}（${context.match.isKnockout ? '淘汰赛' : '小组赛/常规赛'}）`,
        `主队（HOME）：${context.match.homeTeamName}`,
        formatRoster(context.match.homePlayers),
        '',
        `客队（AWAY）：${context.match.awayTeamName}`,
        formatRoster(context.match.awayPlayers),
        '',
        '请严格按如下 JSON 结构输出：',
        '{',
        '  "homeScore": number | null,',
        '  "awayScore": number | null,',
        '  "homePenaltyScore": number | null,',
        '  "awayPenaltyScore": number | null,',
        '  "outcome": "FINISHED" | "HOME_FORFEIT" | "AWAY_FORFEIT" | "ABANDONED" | null,',
        '  "homeStarters": ["最多8个明确勾选首发的 playerId"],',
        '  "awayStarters": ["最多8个明确勾选首发的 playerId"],',
        '  "events": [',
        '    {',
        '      "kind": "GOAL" | "OWN_GOAL" | "YELLOW_CARD" | "RED_CARD" | "SUBSTITUTION",',
        '      "side": "HOME" | "AWAY",',
        '      "minute": "仅比赛分钟数字字符串，如 12\'27 填 12；未知填空串",',
        '      "addedMinute": "仅半场/全场补时分钟字符串（如 30+2 填 2），秒数禁止填此字段，无补时填空串",',
        '      "playerId": "主事件球员 id（乌龙球未确定填目标方/空串；换人为下场球员 id）",',
        '      "relatedPlayerId": "助攻或换上球员 id，无则空串"',
        '    }',
        '  ],',
        '  "penaltyRounds": number | null,',
        '  "penaltyKicks": [',
        '    { "round": 1, "side": "HOME" | "AWAY", "outcome": "SCORED" | "MISSED", "playerId": "playerId or null" }',
        '  ],',
        '  "notes": "识别到的补充备注或不确定项说明"',
        '}',
      ].join('\n'),
    }
  }

  private pruneExpiredJobs() {
    const cutoff = Date.now() - JOB_TTL_MS
    for (const [id, job] of this.jobs.entries()) {
      if (new Date(job.createdAt).getTime() < cutoff) this.jobs.delete(id)
    }
  }

  private serializeJob(job: JobRecord): OfficialSheetAiJobDto {
    return {
      jobId: job.jobId,
      matchId: job.matchId,
      status: job.status,
      deferred: job.deferred,
      sheetIds: [...job.sheetIds],
      error: job.error,
      result: job.result,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
    }
  }
}

function normalizeRecognizedResult(
  rawText: string,
  context: RecognitionContext,
): OfficialSheetAiParsedResultDto {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const jsonStart = cleaned.indexOf('{')
  const jsonEnd = cleaned.lastIndexOf('}')
  if (jsonStart === -1 || jsonEnd <= jsonStart) {
    throw new Error('AI 未返回有效 JSON 结果，请重试或手动录入')
  }
  const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>

  const homeIds = new Set(context.match.homePlayers.map((p) => p.playerId))
  const awayIds = new Set(context.match.awayPlayers.map((p) => p.playerId))
  const clampScore = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,2}$/.test(v.trim()) ? Number(v.trim()) : NaN
    return Number.isInteger(n) && n >= 0 && n <= 99 ? n : null
  }
  const pickPlayer = (side: 'HOME' | 'AWAY', id: unknown): string => {
    if (typeof id !== 'string') return ''
    const valid = side === 'HOME' ? homeIds : awayIds
    return valid.has(id) ? id : ''
  }

  const homeStarters = Array.isArray(parsed.homeStarters)
    ? [...new Set(parsed.homeStarters.filter((id): id is string => typeof id === 'string' && homeIds.has(id)))]
    : []
  const awayStarters = Array.isArray(parsed.awayStarters)
    ? [...new Set(parsed.awayStarters.filter((id): id is string => typeof id === 'string' && awayIds.has(id)))]
    : []

  const events: OfficialSheetAiEventResultDto[] = []
  if (Array.isArray(parsed.events)) {
    for (const raw of parsed.events) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const side = item.side === 'HOME' || item.side === 'AWAY' ? item.side : null
      const kind =
        typeof item.kind === 'string' && VALID_EVENT_KINDS.has(item.kind as OfficialSheetAiEventResultDto['kind'])
          ? (item.kind as OfficialSheetAiEventResultDto['kind'])
          : null
      if (!side || !kind) continue
      const parsedTime = parseSheetEventMinute(item.minute, item.addedMinute)
      const playerId = pickPlayer(side, item.playerId)
      const relatedPlayerId = pickPlayer(side, item.relatedPlayerId)
      events.push({
        kind,
        side,
        minute: parsedTime.minute,
        addedMinute: parsedTime.addedMinute,
        playerId,
        relatedPlayerId: relatedPlayerId === playerId ? '' : relatedPlayerId,
      })
    }
  }

  const penaltyKicks: OfficialSheetAiPenaltyKickResultDto[] = []
  if (Array.isArray(parsed.penaltyKicks)) {
    for (const raw of parsed.penaltyKicks) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const side = item.side === 'HOME' || item.side === 'AWAY' ? item.side : null
      const outcome = item.outcome === 'SCORED' || item.outcome === 'MISSED' ? item.outcome : null
      const round = Number(item.round)
      if (!side || !outcome || !Number.isInteger(round) || round < 1 || round > 30) continue
      const pid = pickPlayer(side, item.playerId)
      penaltyKicks.push({ round, side, outcome, playerId: pid || null })
    }
  }

  const maxRound = penaltyKicks.reduce((max, k) => Math.max(max, k.round), 0)
  const rawRounds = Number(parsed.penaltyRounds)
  const penaltyRounds =
    Number.isInteger(rawRounds) && rawRounds >= 1 && rawRounds <= 30
      ? Math.max(rawRounds, maxRound)
      : maxRound > 0
        ? Math.max(5, maxRound)
        : null

  const outcome =
    parsed.outcome === 'FINISHED' ||
    parsed.outcome === 'HOME_FORFEIT' ||
    parsed.outcome === 'AWAY_FORFEIT' ||
    parsed.outcome === 'ABANDONED'
      ? parsed.outcome
      : null

  return {
    homeScore: clampScore(parsed.homeScore),
    awayScore: clampScore(parsed.awayScore),
    homePenaltyScore: clampScore(parsed.homePenaltyScore),
    awayPenaltyScore: clampScore(parsed.awayPenaltyScore),
    outcome,
    homeStarters,
    awayStarters,
    events,
    penaltyRounds,
    penaltyKicks,
    notes: typeof parsed.notes === 'string' ? parsed.notes.slice(0, 600) : '',
  }
}

const STOPPAGE_MINUTE_BOUNDARIES = new Set([20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 105, 120])

function parseSheetEventMinute(
  rawMinute: unknown,
  rawAddedMinute: unknown,
): { minute: string; addedMinute: string } {
  let minute = ''
  let addedMinute = ''

  if (typeof rawMinute === 'number' && Number.isInteger(rawMinute) && rawMinute >= 0 && rawMinute <= 120) {
    minute = String(rawMinute)
  } else if (typeof rawMinute === 'string') {
    const trimmed = rawMinute.trim()
    const stoppageMatch = trimmed.match(/^(\d{1,3})\s*\+\s*(\d{1,2})$/)
    const stopwatchMatch = trimmed.match(/^(\d{1,3})\s*['′"″分]\s*(\d{1,2})["″秒]?$/)
    if (stoppageMatch) {
      const m = Number(stoppageMatch[1])
      const a = Number(stoppageMatch[2])
      if (Number.isInteger(m) && m >= 0 && m <= 120) minute = String(m)
      if (Number.isInteger(a) && a > 0 && a <= 15) addedMinute = String(a)
    } else if (stopwatchMatch) {
      const m = Number(stopwatchMatch[1])
      if (Number.isInteger(m) && m >= 0 && m <= 120) minute = String(m)
    } else if (/^\d{1,3}$/.test(trimmed)) {
      const m = Number(trimmed)
      if (Number.isInteger(m) && m >= 0 && m <= 120) minute = String(m)
    }
  }

  if (!addedMinute && rawAddedMinute !== '' && rawAddedMinute != null) {
    const addNum = Number(String(rawAddedMinute).trim())
    if (Number.isInteger(addNum) && addNum > 0 && addNum <= 15) {
      addedMinute = String(addNum)
    }
  }

  // Stoppage time only occurs at regulation half/full-time boundaries (never e.g. 12+27 from 12'27 stopwatch seconds).
  const minVal = minute ? Number(minute) : NaN
  if (!Number.isInteger(minVal) || !STOPPAGE_MINUTE_BOUNDARIES.has(minVal)) {
    addedMinute = ''
  }

  return { minute, addedMinute }
}
