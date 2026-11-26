import { isUUID } from 'class-validator'
import { DominantFoot, PlayerPosition } from '../generated/prisma/client'

export interface McpResultImage {
  mimeType: string
  data: string
  label?: string | undefined
}

export interface McpToolExecutionResult<T = Record<string, unknown>> {
  ok: boolean
  operator: 'AI管理员'
  summary: string
  primary: Record<string, unknown>
  details: string[]
  markdown: string
  data: T
  images?: McpResultImage[] | undefined
}

const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000

const TEAM_ALIASES: Record<string, string[]> = {
  物院: ['物理科学与技术学院', '物理学院'],
  物一: ['物理一队', '物理学院一队'],
  物二: ['物理二队', '物理学院二队'],
  数院: ['数学与统计学学院', '数学学院'],
  数一: ['数学一队', '数学学院一队'],
  数二: ['数学二队', '数学学院二队'],
  城公: ['城市与环境科学学院', '城乡与公共管理学院', '公管'],
  计科: ['计算机学院'],
  文院: ['文学院'],
  教院: ['教育学院'],
  化院: ['化学学院'],
  历院: ['历史文化学院'],
  人智: ['人工智能教育学部', '人工智能学院'],
  信管: ['信息管理学院'],
}

export function normalizeLookupText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, '').toLowerCase()
}

export function stripParens(value: string): string {
  return value.replace(/[（(][^）)]*[）)]/g, '').trim()
}

export function teamMatchScore(
  team: { id: string; teamCode: string; name: string; shortName: string | null; collegeName?: string | null },
  query: string,
): number {
  const raw = query.trim()
  if (!raw) return 0
  if (isUUID(raw) && team.id.toLowerCase() === raw.toLowerCase()) return 1000
  const q = normalizeLookupText(raw)
  const qClean = normalizeLookupText(stripParens(raw))
  const code = normalizeLookupText(team.teamCode)
  const name = normalizeLookupText(team.name)
  const nameClean = normalizeLookupText(stripParens(team.name))
  const shortName = team.shortName ? normalizeLookupText(team.shortName) : ''
  const college = team.collegeName ? normalizeLookupText(team.collegeName) : ''

  if (q === code || q === name || (shortName && q === shortName)) return 900
  if (qClean && (qClean === nameClean || (shortName && qClean === shortName))) return 850

  for (const [alias, expansions] of Object.entries(TEAM_ALIASES)) {
    const aliasNorm = normalizeLookupText(alias)
    const expNorms = expansions.map(normalizeLookupText)
    const qMatchesAlias = q === aliasNorm || expNorms.some((item) => q.includes(item))
    const teamMatchesAlias =
      name.includes(aliasNorm) ||
      shortName === aliasNorm ||
      expNorms.some((item) => name.includes(item) || college.includes(item))
    if (qMatchesAlias && teamMatchesAlias) return 750
  }

  if (name.includes(q) || q.includes(name)) return 650
  if (shortName && (shortName.includes(q) || q.includes(shortName))) return 620
  if (college && (college.includes(q) || q.includes(college))) return 550

  if (qClean.length >= 2 && orderedSubsequence(qClean, nameClean)) return 400
  return 0
}

function orderedSubsequence(needle: string, haystack: string): boolean {
  let cursor = 0
  for (const char of needle) {
    const idx = haystack.indexOf(char, cursor)
    if (idx < 0) return false
    cursor = idx + 1
  }
  return true
}

export function parseDateTimeInput(raw: string): Date {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('日期时间不能为空')

  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed)
    if (!Number.isFinite(parsed.getTime())) throw new Error(`无效的日期时间格式：${raw}`)
    return parsed
  }

  const normalized = trimmed.replace(/\//g, '-').replace(' ', 'T')
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(
    normalized,
  )
  if (!match) {
    const parsed = new Date(trimmed)
    if (!Number.isFinite(parsed.getTime())) throw new Error(`无法解析日期时间：${raw}`)
    return parsed
  }

  const year = Number(match[1])
  const month = match[2]!.padStart(2, '0')
  const day = match[3]!.padStart(2, '0')
  const hour = (match[4] ?? '00').padStart(2, '0')
  const minute = (match[5] ?? '00').padStart(2, '0')
  const second = (match[6] ?? '00').padStart(2, '0')
  const parsed = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}+08:00`)
  if (!Number.isFinite(parsed.getTime())) throw new Error(`无效的日期时间：${raw}`)
  return parsed
}

export function parseDateFilterRange(raw: string): { start: Date; end: Date } | null {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return null

  const nowChina = new Date(Date.now() + CHINA_OFFSET_MS)
  const currentYear = nowChina.getUTCFullYear()

  const dayBounds = (year: number, month: number, day: number) => {
    const m = String(month).padStart(2, '0')
    const d = String(day).padStart(2, '0')
    return {
      start: new Date(`${year}-${m}-${d}T00:00:00.000+08:00`),
      end: new Date(`${year}-${m}-${d}T23:59:59.999+08:00`),
    }
  }

  if (['today', '今天', '今日'].includes(trimmed)) {
    return dayBounds(currentYear, nowChina.getUTCMonth() + 1, nowChina.getUTCDate())
  }
  if (['yesterday', '昨天', '昨日'].includes(trimmed)) {
    const y = new Date(nowChina.getTime() - 86_400_000)
    return dayBounds(y.getUTCFullYear(), y.getUTCMonth() + 1, y.getUTCDate())
  }
  if (['tomorrow', '明天', '明日'].includes(trimmed)) {
    const t = new Date(nowChina.getTime() + 86_400_000)
    return dayBounds(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
  }

  const fullMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(trimmed)
  if (fullMatch) {
    return dayBounds(Number(fullMatch[1]), Number(fullMatch[2]), Number(fullMatch[3]))
  }

  const shortMatch = /^(\d{1,2})[-/.月](\d{1,2})日?$/.exec(trimmed)
  if (shortMatch) {
    return dayBounds(currentYear, Number(shortMatch[1]), Number(shortMatch[2]))
  }

  return null
}

export function formatChinaDateTime(date: Date | null | undefined): string | null {
  if (!date) return null
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function parsePlayerPosition(raw: unknown): PlayerPosition | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw === '') return null
  const value = String(raw).trim().toUpperCase()
  if (['GK', 'GOALKEEPER', '门将', '守门员'].includes(value)) return PlayerPosition.GOALKEEPER
  if (['DF', 'DEFENDER', '后卫', '中卫', '边后卫'].includes(value)) return PlayerPosition.DEFENDER
  if (['MF', 'MIDFIELDER', '中场', '后腰', '前腰', '边前卫'].includes(value))
    return PlayerPosition.MIDFIELDER
  if (['FW', 'FORWARD', '前锋', '中锋', '边锋'].includes(value)) return PlayerPosition.FORWARD
  throw new Error(`不支持的球员位置：${String(raw)}（请使用 GK/DF/MF/FW 或 门将/后卫/中场/前锋）`)
}

export function parseDominantFoot(raw: unknown): DominantFoot | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw === '') return null
  const value = String(raw).trim().toUpperCase()
  if (['LEFT', 'L', '左', '左脚'].includes(value)) return DominantFoot.LEFT
  if (['RIGHT', 'R', '右', '右脚'].includes(value)) return DominantFoot.RIGHT
  if (['BOTH', '双', '双脚', '左右脚'].includes(value)) return DominantFoot.BOTH
  throw new Error(`不支持的惯用脚：${String(raw)}（请使用 LEFT/RIGHT/BOTH 或 左脚/右脚/双脚）`)
}

export function buildEightASideRuleDocument(options?: {
  winPoints?: number | undefined
  drawPoints?: number | undefined
  lossPoints?: number | undefined
  forfeitWinnerGoals?: number | undefined
  minPlayers?: number | undefined
  maxPlayers?: number | undefined
  summary?: string | undefined
}) {
  const minPlayers = options?.minPlayers ?? 8
  const maxPlayers = Math.max(options?.maxPlayers ?? 30, minPlayers)
  return {
    summary: options?.summary ?? '八人制校园足球标准规程（AI管理员初始化）',
    results: {
      points: {
        win: options?.winPoints ?? 3,
        draw: options?.drawPoints ?? 1,
        loss: options?.lossPoints ?? 0,
      },
      tieBreakers: ['HEAD_TO_HEAD', 'GOAL_DIFFERENCE', 'GOALS_FOR'],
      headToHead: {
        criteria: ['POINTS', 'GOAL_DIFFERENCE', 'GOALS_FOR'],
        reapplyToRemainingTeams: true,
      },
      groupShootout: 'REJECT',
      knockoutShootout: 'ALLOWED',
      forfeit: {
        winnerGoals: options?.forfeitWinnerGoals ?? 3,
        loserGoals: 0,
        loserPoints: 0,
        both: null,
      },
    },
    roster: {
      playersOnPitch: 8,
      minPlayers,
      maxPlayers,
      submissionDeadline: '2099-12-31T23:59:59+08:00',
      eligiblePlayerIds: [],
    },
  }
}

export function formatMcpExecutionResult<T extends Record<string, unknown>>(params: {
  summary: string
  primary: Record<string, unknown>
  details: string[]
  data: T
  images?: McpResultImage[] | undefined
}): McpToolExecutionResult<T> {
  const lines: string[] = [`## ${params.summary}`, '']
  const detailLines = params.details.filter((item) => item.trim().length > 0)
  if (detailLines.length) {
    lines.push('### 明细信息')
    for (const line of detailLines) {
      lines.push(`- ${line}`)
    }
    lines.push('')
  }
  lines.push('> 操作账号：AI管理员（已直接入库并保留审计日志）')

  return {
    ok: true,
    operator: 'AI管理员',
    summary: params.summary,
    primary: params.primary,
    details: detailLines,
    markdown: lines.join('\n'),
    data: params.data,
    ...(params.images?.length ? { images: params.images } : {}),
  }
}

export function generateCode(prefix: string, seed: string): string {
  const ascii = seed
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase()
  return `${prefix}-${ascii || 'ITEM'}-${suffix}`.slice(0, 64)
}
