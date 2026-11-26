import 'reflect-metadata'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { AppModule } from '../app.module'
import { configureApp } from '../app.setup'
import { PrismaService } from '../database/prisma.service'
import { PrismaClient } from '../generated/prisma/client'
import { McpAuthService } from './mcp-auth.service'

function disposableDatabase(): string {
  const value = process.env.TEST_DATABASE_URL
  assert.ok(value, 'MCP PostgreSQL integration requires a dedicated TEST_DATABASE_URL')
  const parsed = new URL(value)
  const database = decodeURIComponent(parsed.pathname.slice(1))
  assert.match(database, /(?:^|_)(?:test|ci)(?:_|$)/, 'Never use the daily application database')
  if (process.env.DATABASE_URL) {
    const daily = new URL(process.env.DATABASE_URL)
    assert.ok(
      daily.hostname !== parsed.hostname ||
        (daily.port || '5432') !== (parsed.port || '5432') ||
        daily.pathname !== parsed.pathname ||
        (process.env.CI === 'true' && database === 'xiaoqiu_ci'),
      'Test and application databases must be different',
    )
  }
  return value
}

test(
  'MCP end-to-end PostgreSQL flow: token link auth, AI管理员 account, schedule, direct match recording and player updates',
  { timeout: 120_000 },
  async () => {
    const databaseUrl = disposableDatabase()
    const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
    const suffix = randomUUID().replaceAll('-', '').slice(0, 8)
    let app: INestApplication | undefined
    const previousEnvToken = process.env.XIAOQIU_MCP_TOKEN

    try {
      const org = await prisma.organization.create({
        data: { slug: `mcp-test-${suffix}`, name: `FICTIONAL_MCP_${suffix}` },
      })

      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .compile()

      app = moduleRef.createNestApplication({ logger: false })
      configureApp(app)
      await app.init()

      const mcpAuth = app.get(McpAuthService)
      const issued = await mcpAuth.provisionToken({ organizationId: org.id, ttlDays: 30 })
      assert.equal(issued.displayName, 'AI管理员')
      assert.ok(issued.token.startsWith('xq_mcp_'))

      const http = request(app.getHttpServer())
      const mcpEndpoint = `/api/mcp/${issued.token}`

      const callMcp = async (name: string, args: Record<string, unknown>) => {
        const res = await http
          .post(mcpEndpoint)
          .send({
            jsonrpc: '2.0',
            id: randomUUID(),
            method: 'tools/call',
            params: { name, arguments: args },
          })
          .expect(200)
        assert.equal(res.body.result.isError, false, res.body.result.content?.[0]?.text)
        return res.body.result
      }

      // 1. Initialize & list tools without logging in
      const init = await http
        .post(mcpEndpoint)
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
        .expect(200)
      assert.equal(init.body.result.serverInfo.name, 'xiaoqiu-mcp')

      const list = await http
        .post(mcpEndpoint)
        .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
        .expect(200)
      assert.equal(list.body.result.tools.length, 7)

      // 2. Create season & tournament
      await callMcp('xq_manage_tournament', {
        action: 'create_season',
        seasonCode: `2026-${suffix}`,
        seasonName: '2026赛季',
      })
      const createdTournament = await callMcp('xq_manage_tournament', {
        action: 'create_tournament',
        seasonCode: `2026-${suffix}`,
        cupName: '技科杯',
        competitionCode: `TECH-${suffix}`,
        gender: 'MALE',
        publish: true,
        featureOnHome: true,
      })
      const tournamentId = createdTournament.structuredContent.data.tournament.id as string

      // 3. Upsert teams & sync locked rosters
      await callMcp('xq_manage_team_and_roster', {
        action: 'upsert_team',
        teamCode: `PHY-${suffix}`,
        teamName: '物理科学与技术学院',
        shortName: '物院',
        tournamentId,
        groupName: 'A组',
      })
      await callMcp('xq_manage_team_and_roster', {
        action: 'sync_roster',
        tournamentId,
        teamName: '物院',
        players: [
          { displayName: '张三', shirtNumber: '10', position: 'FW' },
          { displayName: '赵六', shirtNumber: '8', position: 'MF' },
        ],
      })
      await callMcp('xq_manage_team_and_roster', {
        action: 'sync_roster',
        tournamentId,
        teamName: '城公',
        groupName: 'A组',
        players: [
          { displayName: '李四', shirtNumber: '7', position: 'FW' },
          { displayName: '王五', shirtNumber: '4', position: 'DF' },
        ],
      })

      // 4. Create & publish match schedule, then update schedule time & venue
      const createdSchedule = await callMcp('xq_manage_schedule', {
        action: 'create_matches',
        tournamentId,
        publish: true,
        matches: [
          {
            matchCode: `001-${suffix}`,
            homeTeam: '物院',
            awayTeam: '城公',
            scheduledStartAt: '2026-11-25 12:00',
            venueName: '南区操场',
            groupName: 'A组',
            roundName: '小组赛第1轮',
          },
        ],
      })
      const matchId = createdSchedule.structuredContent.data.matches[0].id as string

      await callMcp('xq_manage_schedule', {
        action: 'update_match',
        matchId,
        scheduledStartAt: '2026-11-26 12:30',
        venueName: '东区足球场',
      })

      // 5. Search & inspect context
      const overview = await callMcp('xq_overview_and_search', { query: '物院' })
      assert.ok(overview.structuredContent.data.matches.some((m: { id: string }) => m.id === matchId))

      const ctx = await callMcp('xq_get_match_context', { matchId })
      assert.equal(ctx.structuredContent.data.homeTeam.players.length, 2)

      // 6. Direct match result entry (even with swapped casual team order: 城公 1 : 2 物院)
      const recorded = await callMcp('xq_record_match_result', {
        tournamentId,
        homeTeam: '城公',
        awayTeam: '物院',
        homeScore: 1,
        awayScore: 2,
        homeCorners: 2,
        awayCorners: 5,
        events: [
          { kind: 'GOAL', team: '物院', minute: 15, playerName: '张三', relatedPlayerName: '赵六' },
          { kind: 'GOAL', team: '物院', minute: 40, shirtNumber: '10' },
          { kind: 'GOAL', team: '城公', minute: 55, playerName: '李四' },
          { kind: 'YELLOW_CARD', team: '城公', minute: 60, playerName: '王五' },
        ],
        homeAppearances: [{ playerName: '李四', shirtNumber: '7', starter: true, minutesPlayed: 80 }],
      })

      assert.match(recorded.content[0].text, /^## 已入库【.*】物院 2 : 1 城公/)
      assert.equal(recorded.structuredContent.operator, 'AI管理员')
      assert.equal(recorded.structuredContent.data.swappedInputOrder, true)

      const dbMatch = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
        include: {
          events: true,
          appearances: true,
          reportRevisions: { include: { createdBy: true }, orderBy: { version: 'desc' } },
          technicalLogs: true,
        },
      })
      assert.equal(dbMatch.status, 'FINISHED')
      assert.equal(dbMatch.homeScore, 2)
      assert.equal(dbMatch.awayScore, 1)
      assert.equal(dbMatch.events.length, 4)
      assert.equal(dbMatch.appearances.length, 1)
      assert.equal(dbMatch.technicalLogs.length, 1)
      assert.equal(dbMatch.reportRevisions[0]!.createdBy.displayName, 'AI管理员')

      // 7. Direct modification of an already finished match (score-only correction to 3:1)
      const corrected = await callMcp('xq_record_match_result', {
        matchId,
        homeScore: 3,
        awayScore: 1,
        reason: '补正主队第三球比分',
      })
      assert.match(corrected.content[0].text, /物院 3 : 1 城公/)
      const updatedMatch = await prisma.match.findUniqueOrThrow({ where: { id: matchId } })
      assert.equal(updatedMatch.homeScore, 3)
      assert.equal(updatedMatch.awayScore, 1)
      assert.equal(updatedMatch.reportVersion, 2)
      assert.equal(updatedMatch.confirmedReportVersion, 2)

      // 8. Manage player profile & ratings
      const playerUpdated = await callMcp('xq_manage_player', {
        displayName: '张三',
        teamName: '物院',
        position: '前锋',
        dominantFoot: '右脚',
        ratingShooting: 92,
        ratingSpeed: 88,
      })
      assert.equal(playerUpdated.structuredContent.data.player.ratingShooting, 92)
      assert.equal(playerUpdated.structuredContent.data.player.position, 'FORWARD')

      // 9. Verify env token mode + audit logs attributed to AI管理员
      const envSecret = `env-mcp-secret-${suffix}`
      process.env.XIAOQIU_MCP_TOKEN = envSecret
      const envRes = await http
        .post(`/api/mcp/${envSecret}/tools/xq_overview_and_search`)
        .set('x-organization-id', org.id)
        .send({ scope: 'matches' })
        .expect(200)
      assert.equal(envRes.body.operator, 'AI管理员')

      const audits = await prisma.auditLog.findMany({
        where: { organizationId: org.id, actorUserId: issued.userId },
      })
      assert.ok(audits.length >= 4)
    } finally {
      if (previousEnvToken === undefined) delete process.env.XIAOQIU_MCP_TOKEN
      else process.env.XIAOQIU_MCP_TOKEN = previousEnvToken
      await app?.close()
      await prisma.$disconnect()
    }
  },
)
