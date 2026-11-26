import 'reflect-metadata'
import assert from 'node:assert/strict'
import test, { after, afterEach, before } from 'node:test'
import { HttpStatus, Module, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ERROR_CODES } from '@xiaoqiu/contracts'
import request from 'supertest'

import { configureApp } from '../app.setup'
import { ApiHttpException } from '../common/api-http.exception'
import { parseResultsRules } from '../results/parse-rules'
import { parseRosterPolicy } from '../roster/roster-workflow.rules'
import { eightASideRuleDocument } from '../schedule/eight-a-side-rules'
import { McpAuthService } from './mcp-auth.service'
import { McpController } from './mcp.controller'
import {
  buildEightASideRuleDocument,
  formatChinaDateTime,
  formatMcpExecutionResult,
  parseDateFilterRange,
  parseDateTimeInput,
  parseDominantFoot,
  parsePlayerPosition,
  teamMatchScore,
} from './mcp-helpers'
import { MCP_TOOLS } from './mcp-tools.schema'
import { McpToolsService } from './mcp-tools.service'

const VALID_TOKEN = 'xq_mcp_unit_test_token_123456'
const ORG_ID = '00000000-0000-4000-8000-000000000011'
const USER_ID = '00000000-0000-4000-8000-000000000022'

let failToolWithError: string | null = null
const recordedToolCalls: Array<{ name: string; args: unknown; requestId: string }> = []

const fakeAuth = {
  authenticate: async (_req: unknown, paramToken?: string) => {
    const headerAuth =
      typeof (_req as { headers?: Record<string, unknown> }).headers?.authorization === 'string'
        ? String((_req as { headers?: Record<string, unknown> }).headers?.authorization)
        : ''
    const token = paramToken || headerAuth.replace(/^Bearer\s+/i, '')
    if (token !== VALID_TOKEN) {
      throw new ApiHttpException(HttpStatus.UNAUTHORIZED, {
        code: ERROR_CODES.UNAUTHORIZED,
        message: 'MCP 访问令牌无效或已失效',
      })
    }
    return {
      token: VALID_TOKEN,
      authorization: `Bearer ${VALID_TOKEN}`,
      session: {
        sessionId: 'sess-1',
        userId: USER_ID,
        organizationId: ORG_ID,
        user: {
          id: USER_ID,
          organizationId: ORG_ID,
          username: 'ai_admin',
          displayName: 'AI管理员',
          realName: 'AI管理员',
          studentId: null,
          email: null,
          emailVerifiedAt: null,
          bio: null,
          avatarUrl: '',
          coverUrl: '',
          showPlayerIdentity: false,
          verificationLevel: 'STAFF_VERIFIED',
          roles: [{ role: 'ORGANIZATION_ADMIN', scopeType: 'ORGANIZATION', scopeId: ORG_ID }],
          linkedPlayer: null,
        },
      },
    }
  },
}

const fakeTools = {
  executeTool: async (_auth: unknown, name: string, rawArgs: unknown, requestId: string) => {
    recordedToolCalls.push({ name, args: rawArgs, requestId })
    if (failToolWithError) {
      throw new Error(failToolWithError)
    }
    return formatMcpExecutionResult({
      summary: '已入库【技科杯】物院 2 : 1 城公（正常完赛）',
      primary: { homeTeam: '物院', awayTeam: '城公', homeScore: 2, awayScore: 1 },
      details: ["15' 物院 进球 #10 张三", "55' 城公 进球 #7 李四", '战报版本：v1（已确认）'],
      data: { tool: name, echo: rawArgs },
      ...(name === 'xq_official_sheets'
        ? { images: [{ mimeType: 'image/png', data: 'aGVsbG8=', label: '第1页' }] }
        : {}),
    })
  },
}

@Module({
  controllers: [McpController],
  providers: [
    { provide: McpAuthService, useValue: fakeAuth },
    { provide: McpToolsService, useValue: fakeTools },
  ],
})
class TestMcpModule {}

let app: INestApplication

before(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [TestMcpModule],
  }).compile()
  app = moduleRef.createNestApplication()
  configureApp(app)
  await app.init()
})

after(async () => {
  await app.close()
})

afterEach(() => {
  failToolWithError = null
  recordedToolCalls.length = 0
})

test('mcp-helpers match team aliases, parse China dates, enums, and build valid 8-a-side rules', () => {
  const phy = {
    id: '00000000-0000-4000-8000-000000000101',
    teamCode: 'PHY',
    name: '物理科学与技术学院',
    shortName: '物院',
    collegeName: '物理科学与技术学院',
  }
  assert.ok(teamMatchScore(phy, '物院') >= 650)
  assert.ok(teamMatchScore(phy, '物理学院') >= 650)
  assert.ok(teamMatchScore(phy, 'PHY') >= 900)
  assert.equal(teamMatchScore(phy, '计算机学院'), 0)

  const parsed = parseDateTimeInput('2026-11-26 12:30')
  assert.equal(parsed.toISOString(), '2026-11-26T04:30:00.000Z')
  assert.match(formatChinaDateTime(parsed) ?? '', /12:30/)

  const range = parseDateFilterRange('2026-11-26')
  assert.ok(range)
  assert.equal(range.start.toISOString(), '2026-11-25T16:00:00.000Z')
  assert.equal(range.end.toISOString(), '2026-11-26T15:59:59.999Z')

  assert.equal(parsePlayerPosition('GK'), 'GOALKEEPER')
  assert.equal(parsePlayerPosition('前锋'), 'FORWARD')
  assert.equal(parseDominantFoot('左脚'), 'LEFT')
  assert.throws(() => parsePlayerPosition('BAD'))

  const rules = buildEightASideRuleDocument()
  assert.doesNotThrow(() => parseResultsRules('rule-1', rules))
  assert.ok(parseRosterPolicy(rules))
  assert.equal((eightASideRuleDocument(rules).roster as { playersOnPitch: number }).playersOnPitch, 8)
})

test('MCP HTTP endpoints reject unauthorized access and expose OpenAPI & discovery without Swagger pollution', async () => {
  await request(app.getHttpServer()).get('/api/mcp/bad-token').expect(401)
  await request(app.getHttpServer())
    .post('/api/mcp')
    .send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    .expect(401)

  const info = await request(app.getHttpServer()).get(`/api/mcp/${VALID_TOKEN}`).expect(200)
  assert.equal(info.body.server.name, 'xiaoqiu-mcp')
  assert.equal(info.body.operator, 'AI管理员')
  assert.equal(info.body.tools.length, MCP_TOOLS.length)

  const openapi = await request(app.getHttpServer())
    .get(`/api/mcp/${VALID_TOKEN}/openapi.json`)
    .expect(200)
  assert.equal(openapi.body.openapi, '3.1.0')
  assert.match(openapi.body.servers[0].url, new RegExp(`/api/mcp/${VALID_TOKEN}$`))
  for (const tool of MCP_TOOLS) {
    const pathSpec = openapi.body.paths[`/tools/${tool.name}`]?.post
    assert.ok(pathSpec, `missing ${tool.name} in MCP OpenAPI`)
    assert.equal(pathSpec['x-openai-isConsequential'], false)
  }

  const proxiedOpenapi = await request(app.getHttpServer())
    .get(`/api/mcp/${VALID_TOKEN}/openapi.json`)
    .set('host', 'walter-latter-dont-productive.trycloudflare.com')
    .set('x-forwarded-proto', 'http')
    .set('cf-visitor', '{"scheme":"https"}')
    .expect(200)
  assert.equal(
    proxiedOpenapi.body.servers[0].url,
    `https://walter-latter-dont-productive.trycloudflare.com/api/mcp/${VALID_TOKEN}`,
  )

  const preflight = await request(app.getHttpServer())
    .options(`/api/mcp/${VALID_TOKEN}`)
    .set('origin', 'https://claude.ai')
    .expect(204)
  assert.equal(preflight.headers['access-control-allow-origin'], '*')

  const mainOpenApi = await request(app.getHttpServer()).get('/api/openapi.json').expect(200)
  assert.equal(mainOpenApi.body.paths['/api/mcp'], undefined)
})

test('MCP Streamable HTTP JSON-RPC 2.0 supports initialize, notifications, tools/list, tools/call and REST tool route', async () => {
  const initRes = await request(app.getHttpServer())
    .post(`/api/mcp/${VALID_TOKEN}`)
    .send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', clientInfo: { name: 'gemini-test' } },
    })
    .expect(200)

  assert.equal(initRes.body.jsonrpc, '2.0')
  assert.equal(initRes.body.id, 1)
  assert.equal(initRes.body.result.protocolVersion, '2025-03-26')
  assert.equal(initRes.body.result.serverInfo.name, 'xiaoqiu-mcp')
  assert.match(initRes.body.result.instructions, /AI管理员/)
  assert.ok(initRes.headers['mcp-session-id'])

  await request(app.getHttpServer())
    .post(`/api/mcp/${VALID_TOKEN}`)
    .set('mcp-session-id', initRes.headers['mcp-session-id'])
    .send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    .expect(202)

  const listRes = await request(app.getHttpServer())
    .post('/api/mcp')
    .set('authorization', `Bearer ${VALID_TOKEN}`)
    .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    .expect(200)
  assert.equal(listRes.body.result.tools.length, MCP_TOOLS.length)

  const callRes = await request(app.getHttpServer())
    .post(`/api/mcp/${VALID_TOKEN}`)
    .send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'xq_record_match_result',
        arguments: { homeTeam: '物院', awayTeam: '城公', homeScore: 2, awayScore: 1 },
      },
    })
    .expect(200)

  assert.equal(callRes.body.result.isError, false)
  assert.match(callRes.body.result.content[0].text, /^## 已入库【技科杯】物院 2 : 1 城公/)
  assert.match(callRes.body.result.content[0].text, /操作账号：AI管理员/)
  assert.equal(callRes.body.result.structuredContent.operator, 'AI管理员')
  assert.equal(recordedToolCalls.length, 1)

  failToolWithError = '比赛尚未找到'
  const errRes = await request(app.getHttpServer())
    .post(`/api/mcp/${VALID_TOKEN}`)
    .send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'xq_record_match_result', arguments: {} },
    })
    .expect(200)
  assert.equal(errRes.body.result.isError, true)
  assert.match(errRes.body.result.content[0].text, /比赛尚未找到/)

  failToolWithError = null
  const restRes = await request(app.getHttpServer())
    .post(`/api/mcp/${VALID_TOKEN}/tools/xq_record_match_result`)
    .send({ homeTeam: '物院', awayTeam: '城公', homeScore: 2, awayScore: 1 })
    .expect(200)
  assert.equal(restRes.body.ok, true)
  assert.equal(restRes.body.operator, 'AI管理员')

  const imageCallRes = await request(app.getHttpServer())
    .post(`/api/mcp/${VALID_TOKEN}`)
    .send({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'xq_official_sheets', arguments: { action: 'get_image', sheetId: 's1' } },
    })
    .expect(200)
  assert.equal(imageCallRes.body.result.isError, false)
  assert.equal(imageCallRes.body.result.content[1].type, 'image')
  assert.equal(imageCallRes.body.result.content[1].mimeType, 'image/png')
  assert.equal(imageCallRes.body.result.content[1].data, 'aGVsbG8=')
})
