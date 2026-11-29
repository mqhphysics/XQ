import 'reflect-metadata'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { AppModule } from '../app.module'
import { configureApp } from '../app.setup'
import { PrismaService } from '../database/prisma.service'
import { PrismaClient } from '../generated/prisma/client'
import { hashPassword } from '../auth/password'
import { MatchReportService } from './match-report.service'
import { TechnicalStatisticsService } from '../technical-statistics/technical-statistics.service'
import type {
  ReportEventDto,
  ReportOverviewItemDto,
  ReportWorkspaceResponseDto,
} from './match-report.dto'
import { MatchClockService } from '../schedule/match-clock.service'
import { ResultsService } from '../results/results.service'
import { technicalTotals, type TechnicalOperation } from '@xiaoqiu/contracts'

test(
  'recording HTTP windows, official scores and automatic knockout progression',
  { timeout: 90000 },
  async (t) => {
    const url = process.env.TEST_DATABASE_URL!
    assert.match(new URL(url).pathname, /_test_/)
    assert.notEqual(url, process.env.DATABASE_URL)
    const db = new PrismaClient({ datasources: { db: { url } } }),
      suffix = randomUUID()
    const org = await db.organization.create({
      data: { slug: 'recording-window-' + suffix, name: 'FICTIONAL_TEST 录入窗口' },
    })
    const season = await db.season.create({
      data: { organizationId: org.id, seasonCode: suffix, name: 'FICTIONAL_TEST' },
    })
    const tournament = await db.tournament.create({
      data: {
        organizationId: org.id,
        seasonId: season.id,
        tournamentCode: suffix,
        name: 'FICTIONAL_TEST',
        status: 'PUBLISHED',
      },
    })
    const stage = await db.stage.create({
      data: {
        organizationId: org.id,
        tournamentId: tournament.id,
        stageCode: 'GROUP',
        name: 'FICTIONAL_TEST',
        type: 'GROUP',
      },
    })
    await db.competitionRuleVersion.create({
      data: {
        organizationId: org.id,
        tournamentId: tournament.id,
        version: 1,
        name: 'FICTIONAL_TEST',
        status: 'PUBLISHED',
        rules: {
          match: { periods: 2, periodMinutes: 30, intervalMinutes: 10 },
          results: {
            points: { win: 3, draw: 1, loss: 0 },
            tieBreakers: ['GOAL_DIFFERENCE', 'GOALS_FOR'],
            headToHead: { criteria: [], reapplyToRemainingTeams: false },
            groupShootout: 'REJECT',
            knockoutShootout: 'ALLOWED',
            forfeit: { winnerGoals: 3, loserGoals: 0, loserPoints: 0, both: null },
          },
        },
      },
    })
    const teams = await Promise.all(
      ['HOME', 'AWAY', 'SECOND-HOME', 'SECOND-AWAY'].map((side) =>
        db.team.create({
          data: { organizationId: org.id, teamCode: side, name: 'FICTIONAL_TEST ' + side },
        }),
      ),
    )
    for (const [index, team] of teams.entries()) {
      const player = await db.playerProfile.create({
        data: { organizationId: org.id, displayName: 'FICTIONAL_TEST 球员' + index },
      })
      const registration = await db.teamRegistration.create({
        data: {
          organizationId: org.id,
          tournamentId: tournament.id,
          teamId: team.id,
          status: 'APPROVED',
        },
      })
      const submission = await db.rosterSubmission.create({
        data: {
          organizationId: org.id,
          teamRegistrationId: registration.id,
          submissionVersion: 1,
          status: 'DRAFT',
          sourceFileHash: String(index).repeat(64),
        },
      })
      const snapshot = await db.rosterSnapshot.create({
        data: {
          organizationId: org.id,
          tournamentId: tournament.id,
          teamId: team.id,
          teamRegistrationId: registration.id,
          rosterSubmissionId: submission.id,
          snapshotVersion: 1,
          sourceFileHash: String(index).repeat(64),
        },
      })
      await db.rosterSnapshotEntry.create({
        data: {
          organizationId: org.id,
          rosterSnapshotId: snapshot.id,
          playerProfileId: player.id,
          displayName: player.displayName,
          shirtNumber: '8',
          sortOrder: 0,
        },
      })
      await db.rosterSubmission.update({
        where: { id: submission.id },
        data: { status: 'LOCKED', lockedAt: new Date() },
      })
      await db.rosterSnapshot.update({ where: { id: snapshot.id }, data: { lockedAt: new Date() } })
    }
    const kickoff = new Date(Date.now() + 35 * 60000)
    const createMatch = (
      code: string,
      start: Date | null,
      status: 'SCHEDULED' | 'FINISHED' | 'DRAFT' | 'POSTPONED' | 'CANCELLED' = 'SCHEDULED',
    ) =>
      db.match.create({
        data: {
          organizationId: org.id,
          tournamentId: tournament.id,
          stageId: stage.id,
          homeTeamId: teams[0]!.id,
          awayTeamId: teams[1]!.id,
          matchCode: code,
          title: 'FICTIONAL_TEST ' + code,
          status,
          scheduledStartAt: start,
        },
      })
    const match = await createMatch('ACTUAL', kickoff)
    const legacy = await createMatch(
      'LATE-UNFINISHED',
      new Date(kickoff.getTime() - 3 * 86400000),
      'FINISHED',
    )
    const unscheduled = await createMatch('UNKNOWN', null)
    const manual = await createMatch('MANUAL-START', kickoff)
    const automatic = await createMatch('AUTO-START', kickoff)
    const inactive = await Promise.all(
      (['DRAFT', 'POSTPONED', 'CANCELLED'] as const).map((status) =>
        createMatch(status, kickoff, status),
      ),
    )
    const credential = await hashPassword('Fictional-Window-090!')
    const users = await Promise.all(
      ['reporter', 'admin', 'student'].map((label) =>
        db.user.create({
          data: {
            displayName: 'FICTIONAL_TEST ' + label,
            loginNameNormalized: label + '-' + suffix,
            memberships: { create: { organizationId: org.id, status: 'ACTIVE' } },
            passwordCredential: {
              create: { passwordHash: credential.hash, passwordSalt: credential.salt },
            },
          },
        }),
      ),
    )
    await db.roleAssignment.createMany({
      data: [
        {
          organizationId: org.id,
          userId: users[0]!.id,
          role: 'MATCH_REPORTER',
          scopeType: 'TOURNAMENT',
          scopeId: tournament.id,
        },
        {
          organizationId: org.id,
          userId: users[1]!.id,
          role: 'TOURNAMENT_ADMIN',
          scopeType: 'TOURNAMENT',
          scopeId: tournament.id,
        },
      ],
    })
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .compile()
    const app = module.createNestApplication({ logger: false })
    configureApp(app)
    await app.init()
    let now = kickoff.getTime() - 30 * 60000 - 1
    t.mock.method(
      app.get(MatchReportService) as unknown as { clockNow(): number },
      'clockNow',
      () => now,
    )
    t.mock.method(
      app.get(TechnicalStatisticsService) as unknown as { clockNow(): number },
      'clockNow',
      () => now,
    )
    const clockService = app.get(MatchClockService)
    clockService.onModuleDestroy()
    t.mock.method(clockService as unknown as { clockNow(): number }, 'clockNow', () => now)
    const http = request(app.getHttpServer())
    try {
      const tokens = await Promise.all(
        users.map(async (user) => {
          const login = await http
            .post('/api/auth/login')
            .set('x-organization-id', org.id)
            .send({ username: user.loginNameNormalized, password: 'Fictional-Window-090!' })
            .expect(200)
          return 'Bearer ' + login.body.accessToken
        }),
      )
      const read = async (id = match.id, who = 0) =>
        (await http.get(`/api/matches/${id}/report`).set('authorization', tokens[who]!).expect(200))
          .body
      const begin = async (id = match.id) =>
        (
          await http
            .post(`/api/matches/${id}/report/editor`)
            .set('authorization', tokens[0]!)
            .send({ clientActionId: randomUUID() })
            .expect(200)
        ).body
      const stats = async (who = 0, id = match.id) =>
        (
          await http
            .get(`/api/matches/${id}/technical-statistics?schemaVersion=2`)
            .set('authorization', tokens[who]!)
            .expect(200)
        ).body
      const operation = () => ({
        id: randomUUID(),
        kind: 'COUNT',
        teamId: teams[0]!.id,
        metric: 'PASS',
        outcome: 'SUCCESS',
        occurredAt: new Date(now).toISOString(),
      })
      const writeStats = (version: number, who = 0, id = match.id) =>
        http
          .post(`/api/matches/${id}/technical-statistics`)
          .set('authorization', tokens[who]!)
          .send({ schemaVersion: 2, expectedVersion: version, operations: [operation()] })
      const fields = {
        homeScore: '0',
        awayScore: '0',
        homePenaltyScore: '',
        awayPenaltyScore: '',
        outcome: 'FINISHED',
        events: [] as ReportEventDto[],
        notes: '',
      }
      const command = (
        workspace: ReportWorkspaceResponseDto,
        action: 'SAVE_SCORE' | 'COMPLETE' | 'SAVE_LIVE' | 'CONFIRM_SCORE',
      ) => ({
        clientActionId: randomUUID(),
        expectedVersion: workspace.reportVersion,
        editorToken: workspace.editorToken,
        action,
        fields,
        homeRosterSnapshotId: workspace.homeTeam.rosterSnapshotId,
        awayRosterSnapshotId: workspace.awayTeam.rosterSnapshotId,
        ruleVersionId: workspace.ruleVersionId,
        reason: '',
      })
      const early = await read()
      const manualKey = randomUUID()
      const startManual = () =>
        http
          .post(`/api/matches/${manual.id}/start`)
          .set('authorization', tokens[0]!)
          .send({ clientActionId: manualKey })
      await startManual().expect(403)
      await http
        .post(`/api/matches/${manual.id}/start`)
        .send({ clientActionId: randomUUID() })
        .expect(401)
      await http
        .post(`/api/matches/${manual.id}/start`)
        .set('authorization', tokens[2]!)
        .send({ clientActionId: randomUUID() })
        .expect(403)
      assert.equal(early.permissions.canEdit, false)
      assert.equal(early.inline.completed, false)
      assert.equal(early.permissions.canRecordTechnical, false)
      assert.equal((await stats()).canRecord, false)
      await writeStats(0).expect(403)
      await http.get(`/api/matches/${match.id}/report`).set('authorization', tokens[2]!).expect(403)
      const adminEarly = await read(match.id, 1)
      assert.equal(adminEarly.permissions.isAdministrator, true)
      assert.equal(adminEarly.permissions.canEdit, true)
      assert.equal(adminEarly.permissions.canRecordTechnical, true)
      now = kickoff.getTime() - 30 * 60000
      const manuallyStarted = (await startManual().expect(200)).body
      assert.equal(manuallyStarted.startSource, 'MANUAL')
      assert.equal(manuallyStarted.startedAt, new Date(now).toISOString())
      const manualBasis = now
      assert.equal((await read()).permissions.canEdit, true)
      assert.equal((await stats()).canRecord, true)
      const prestart = await begin()
      await http
        .post(`/api/matches/${match.id}/report`)
        .set('authorization', tokens[0]!)
        .send(command(prestart, 'CONFIRM_SCORE'))
        .expect(403)
      await http
        .post(`/api/matches/${match.id}/report`)
        .set('authorization', tokens[0]!)
        .send(command(prestart, 'COMPLETE'))
        .expect(403)
      const saved = (
        await http
          .post(`/api/matches/${match.id}/report`)
          .set('authorization', tokens[0]!)
          .send(command(prestart, 'SAVE_SCORE'))
          .expect(200)
      ).body
      assert.equal(saved.inline.completed, false)
      assert.equal(saved.inline.canStart, true)
      assert.equal(saved.officialResult.status, 'SCHEDULED')
      now = kickoff.getTime() + 10 * 60000
      assert.equal(
        (await startManual().expect(200)).body.startedAt,
        new Date(manualBasis).toISOString(),
      )
      await clockService.tick(new Date(now))
      const automaticClock = (
        await http
          .get(`/api/public/matches/${automatic.id}/clock`)
          .set('authorization', tokens[0]!)
          .set('x-organization-id', org.id)
          .expect(200)
      ).body
      assert.equal(automaticClock.startSource, 'AUTO')
      assert.equal(automaticClock.startedAt, new Date(kickoff.getTime() + 5 * 60000).toISOString())
      assert.equal(automaticClock.elapsedSeconds, 300)
      assert.equal(automaticClock.canStart, true)
      const lateStart = (
        await http
          .post(`/api/matches/${automatic.id}/start`)
          .set('authorization', tokens[0]!)
          .send({ clientActionId: randomUUID() })
          .expect(200)
      ).body
      assert.equal(lateStart.startedAt, new Date(now).toISOString())
      assert.equal(lateStart.startSource, 'MANUAL')
      const scheduleRow = async () => {
        const { body } = await http.get('/api/public/schedule')
          .set('x-organization-id', org.id).expect(200)
        return body.schedule.find((item: { id: string }) => item.id === automatic.id)
      }
      assert.equal((await scheduleRow()).status, 'LIVE')
      const liveState = (data: Record<string, unknown>, actor = 0) =>
        http
          .post(`/api/matches/${automatic.id}/live-state`)
          .set('authorization', tokens[actor]!)
          .send({ clientActionId: randomUUID(), ...data })
      await liveState({ resetToScheduled: true }, 2).expect(403)
      const reset = (await liveState({ resetToScheduled: true }).expect(200)).body
      assert.equal(reset.phase, 'PENDING')
      await clockService.tick(new Date(now + 60000))
      const automaticRow = await db.match.findUniqueOrThrow({ where: { id: automatic.id } })
      assert.equal(automaticRow.actualStartedAt, null)
      assert.equal(automaticRow.status, 'SCHEDULED')
      const afterReset = await scheduleRow()
      assert.equal(afterReset.status, 'SCHEDULED')
      assert.equal(afterReset.livePhase, null)
      assert.equal(automaticRow.homeScore, null)
      assert.equal(automaticRow.confirmedReportVersion, null)
      await http
        .post(`/api/matches/${automatic.id}/start`)
        .set('authorization', tokens[0]!)
        .send({ clientActionId: randomUUID() })
        .expect(200)
      const corner = { ...operation(), metric: 'CORNER', playerId: null }
      const cornerPath = `/api/matches/${automatic.id}/technical-statistics`
      await http
        .post(cornerPath)
        .set('authorization', tokens[0]!)
        .send({ schemaVersion: 2, expectedVersion: 0, operations: [corner] })
        .expect(409)
      const cornerResult = (
        await http
          .post(cornerPath)
          .set('authorization', tokens[0]!)
          .send({ schemaVersion: 3, expectedVersion: 0, operations: [corner] })
          .expect(200)
      ).body
      assert.equal(
        technicalTotals(cornerResult.operations as TechnicalOperation[], teams[0]!.id).corners,
        1,
      )
      await http
        .post(cornerPath)
        .set('authorization', tokens[0]!)
        .send({ schemaVersion: 3, expectedVersion: 0, operations: [corner] })
        .expect(200)
      await http
        .get(cornerPath + '?schemaVersion=2')
        .set('authorization', tokens[0]!)
        .expect(409)
      await http
        .post(cornerPath)
        .set('authorization', tokens[0]!)
        .send({ schemaVersion: 2, expectedVersion: 1, operations: [operation()] })
        .expect(409)
      await http
        .get(cornerPath + '?schemaVersion=3')
        .set('authorization', tokens[0]!)
        .expect(200)
      const goalWorkspace = await read(automatic.id)
      const scorer = goalWorkspace.homeTeam.players[0].id
      now += 6 * 60000
      const goal = { ...operation(), playerId: scorer, metric: 'SHOT', outcome: 'GOAL' }
      const appendGoal = (version: number, operations: unknown[]) =>
        http
          .post(cornerPath)
          .set('authorization', tokens[0]!)
          .send({ schemaVersion: 3, expectedVersion: version, operations })
      await appendGoal(1, [goal]).expect(200)
      await appendGoal(1, [goal]).expect(200)
      const event = await db.matchEvent.findUniqueOrThrow({ where: { id: goal.id } })
      assert.equal(event.playerId, scorer)
      assert.equal(event.minute, 6)
      assert.equal((await read(automatic.id)).officialResult.homeScore, 1)
      await appendGoal(2, [
        {
          id: randomUUID(),
          kind: 'UNDO',
          targetId: goal.id,
          occurredAt: new Date(now).toISOString(),
        },
      ]).expect(200)
      assert.equal((await read(automatic.id)).officialResult.homeScore, 0)
      assert.equal(await db.matchEvent.count({ where: { id: goal.id } }), 0)
      await appendGoal(3, [{ ...goal, id: randomUUID() }]).expect(200)
      assert.equal((await liveState({ phase: 'HALF_TIME' }).expect(200)).body.phase, 'HALF_TIME')
      assert.equal(
        (await liveState({ phase: 'SECOND_HALF' }).expect(200)).body.phase,
        'SECOND_HALF',
      )
      assert.equal((await liveState({ finish: true }).expect(200)).body.phase, 'FINISHED')
      const reportAfterFinish = await read(automatic.id)
      assert.equal(reportAfterFinish.officialResult.homeScore, 1)
      assert.equal(reportAfterFinish.confirmedReportVersion, null)
      const overviewRow = async () => {
        const response = await http
          .get('/api/match-reports/overview?tournamentId=' + tournament.id)
          .set('authorization', tokens[0]!)
          .expect(200)
        return response.body.items.find((item: { matchId: string }) => item.matchId === automatic.id)
      }
      const unconfirmed = await overviewRow()
      assert.equal(unconfirmed.recorded, false)
      assert.equal(unconfirmed.pendingReason, '待确认赛果')
      assert.equal(await db.matchEvent.count({ where: { matchId: automatic.id, type: 'GOAL' } }), 1)
      const handoff = (
        await http
          .get(`/api/public/matches/${automatic.id}/experience`)
          .set('x-organization-id', org.id)
          .set('authorization', tokens[0]!)
          .expect(200)
      ).body
      assert.equal(handoff.events.length, 1)
      assert.equal(handoff.events[0].player.id, scorer)
      const finalEditor = await begin(automatic.id)
      const finalReport = {
        ...command(finalEditor, 'CONFIRM_SCORE'),
        fields: {
          ...fields,
          homeScore: '1',
          events: [
            {
              clientEventId: handoff.events[0].id,
              side: 'HOME',
              kind: 'GOAL',
              playerId: scorer,
              minute: String(handoff.events[0].minute),
              addedMinute: '',
              relatedPlayerId: '',
            },
          ],
        },
      }
      const finalSave = await http
        .post(`/api/matches/${automatic.id}/report`)
        .set('authorization', tokens[0]!)
        .send(finalReport)
        .expect(200)
      assert.equal(finalSave.body.inline.completed, true)
      const confirmed = await overviewRow()
      assert.equal(confirmed.recorded, true)
      assert.equal(confirmed.pendingReason, null)
      const finalEvents = await db.matchEvent.findMany({ where: { matchId: automatic.id } })
      assert.deepEqual(
        finalEvents.map((item) => [item.type, item.playerId, item.minute]),
        [['GOAL', scorer, 6]],
      )
      for (const fixture of inactive) {
        const workspace = await read(fixture.id)
        assert.equal(workspace.permissions.canEdit, false)
        assert.equal(workspace.inline.canStart, false)
        await http
          .post(`/api/matches/${fixture.id}/report`)
          .set('authorization', tokens[0]!)
          .send({ ...command(workspace, 'SAVE_SCORE'), action: 'SAVE', editorToken: undefined })
          .expect(403)
        await http
          .post(`/api/matches/${fixture.id}/start`)
          .set('authorization', tokens[0]!)
          .send({ clientActionId: randomUUID() })
          .expect(403)
        assert.equal((await read(fixture.id, 1)).permissions.isAdministrator, true)
      }
      const started = await begin(),
        complete = command(started, 'COMPLETE')
      const completed = (
        await http
          .post(`/api/matches/${match.id}/report`)
          .set('authorization', tokens[0]!)
          .send(complete)
          .expect(200)
      ).body
      assert.equal(completed.inline.completed, true)
      assert.equal(completed.permissions.canEdit, false)
      assert.equal(completed.permissions.canRecordTechnical, true)
      assert.equal(completed.recordingWindow.endedAt, new Date(now).toISOString())
      assert.equal(completed.recordingWindow.endedAtSource, 'ACTUAL')
      await http
        .post(`/api/matches/${match.id}/report`)
        .set('authorization', tokens[0]!)
        .send(complete)
        .expect(200)
      assert.equal(await db.matchReportRevision.count({ where: { matchId: match.id } }), 2)
      await http
        .post(`/api/matches/${match.id}/report/editor`)
        .set('authorization', tokens[0]!)
        .send({ clientActionId: randomUUID() })
        .expect(409)
      const ended = now
      now = ended + 30 * 60000 - 1
      assert.equal((await stats()).canRecord, true)
      await writeStats(0).expect(200)
      now = ended + 30 * 60000
      assert.equal((await stats()).canRecord, false)
      assert.equal((await read()).permissions.canRecordTechnical, false)
      await writeStats(1).expect(403)
      assert.equal((await stats(1)).canRecord, true)
      await writeStats(0, 1).expect(200)
      const fact = await db.match.findUniqueOrThrow({ where: { id: match.id } })
      assert.equal(fact.confirmedReportVersion, 2)
      assert.equal(fact.homeScore, 0)
      assert.equal(fact.awayScore, 0)
      assert.equal(fact.actualEndedAt?.getTime(), ended)
      const old = await read(legacy.id)
      assert.equal(old.permissions.canEdit, true)
      assert.equal(old.permissions.canRecordTechnical, false)
      assert.equal(old.recordingWindow.endedAtSource, 'ESTIMATED')
      const oldBegin = await begin(legacy.id)
      const oldSaved = (
        await http
          .post(`/api/matches/${legacy.id}/report`)
          .set('authorization', tokens[0]!)
          .send(command(oldBegin, 'SAVE_SCORE'))
          .expect(200)
      ).body
      assert.equal(oldSaved.inline.completed, false)
      assert.equal(oldSaved.permissions.canEdit, true)
      const oldComplete = await begin(legacy.id)
      const oldDone = (
        await http
          .post(`/api/matches/${legacy.id}/report`)
          .set('authorization', tokens[0]!)
          .send(command(oldComplete, 'COMPLETE'))
          .expect(200)
      ).body
      assert.equal(oldDone.inline.completed, true)
      assert.equal(oldDone.permissions.canRecordTechnical, false)
      assert.equal(oldDone.recordingWindow.endedAtSource, 'ESTIMATED')
      assert.equal(
        (await db.match.findUniqueOrThrow({ where: { id: legacy.id } })).actualEndedAt,
        null,
      )
      assert.equal((await read(unscheduled.id)).permissions.canEdit, false)
      assert.equal((await read(unscheduled.id, 1)).permissions.canEdit, true)

      const knockout = await db.stage.create({
        data: {
          organizationId: org.id,
          tournamentId: tournament.id,
          stageCode: 'KO',
          name: '淘汰赛',
          type: 'KNOCKOUT',
        },
      })
      const knockoutMatch = (code: string, title: string, clubs?: number[]) =>
        db.match.create({
          data: {
            organizationId: org.id,
            tournamentId: tournament.id,
            stageId: knockout.id,
            matchCode: `TEST-KO-${code}`,
            title,
            status: clubs ? 'FINISHED' : 'SCHEDULED',
            scheduledStartAt: clubs ? new Date(now - 86400000) : new Date(now + 86400000),
            homeTeamId: clubs ? teams[clubs[0]!]!.id : null,
            awayTeamId: clubs ? teams[clubs[1]!]!.id : null,
          },
        })
      const [semi1, semi2, final, third] = await Promise.all([
        knockoutMatch('SF-01', '半决赛 1'),
        knockoutMatch('SF-02', '半决赛 2'),
        knockoutMatch('FINAL', '决赛：半决赛1胜队 vs 半决赛2胜队'),
        knockoutMatch('THIRD', '三四名赛：半决赛1负队 vs 半决赛2负队'),
      ])
      const saveOfficialScore = async (id: string, score: Partial<typeof fields>) => {
        const editor = (
          await http
            .post(`/api/matches/${id}/report/editor`)
            .set('authorization', tokens[1]!)
            .send({ clientActionId: randomUUID() })
            .expect(200)
        ).body
        const payload = {
          ...command(editor, 'SAVE_SCORE'),
          fields: { ...fields, ...score },
        }
        const save = () =>
          http
            .post(`/api/matches/${id}/report`)
            .set('authorization', tokens[1]!)
            .send(payload)
            .expect(200)
        assert.deepEqual((await save()).body, (await save()).body)
      }
      const groupFixtures = []
      for (const [index, groupCode] of ['A', 'B'].entries()) {
        const group = await db.tournamentGroup.create({
          data: { organizationId: org.id, stageId: stage.id, groupCode, name: `${groupCode}组` },
        })
        const home = teams[index * 2]!,
          away = teams[index * 2 + 1]!
        await db.teamRegistration.updateMany({
          where: {
            organizationId: org.id,
            tournamentId: tournament.id,
            teamId: { in: [home.id, away.id] },
          },
          data: { groupId: group.id },
        })
        groupFixtures.push(
          await db.match.create({
            data: {
              organizationId: org.id,
              tournamentId: tournament.id,
              stageId: stage.id,
              groupId: group.id,
              matchCode: `TEST-GROUP-${groupCode}`,
              title: `${groupCode}组 小组赛`,
              status: 'FINISHED',
              scheduledStartAt: new Date(now - 3 * 86400000),
              homeTeamId: home.id,
              awayTeamId: away.id,
            },
          }),
        )
      }
      await saveOfficialScore(groupFixtures[0]!.id, { homeScore: '1' })
      const firstGroup = await db.match.findUniqueOrThrow({ where: { id: semi1.id } })
      assert.deepEqual([firstGroup.homeTeamId, firstGroup.awayTeamId], [teams[0]!.id, null])
      await saveOfficialScore(groupFixtures[1]!.id, { homeScore: '1' })
      const cross = await db.match.findUniqueOrThrow({ where: { id: semi1.id } })
      assert.deepEqual([cross.homeTeamId, cross.awayTeamId], [teams[0]!.id, teams[3]!.id])
      await db.match.updateMany({
        where: { id: { in: [semi1.id, semi2.id] } },
        data: { status: 'FINISHED', scheduledStartAt: new Date(now - 86400000) },
      })
      await db.match.update({
        where: { id: semi1.id },
        data: { status: 'LIVE', scheduledStartAt: new Date(now - 15 * 60000) },
      })
      const writeSemi = (id: string, payload: ReturnType<typeof command>, who = 0) =>
        http.post(`/api/matches/${id}/report`).set('authorization', tokens[who]!).send(payload)
      const firstEditor = await begin(semi1.id)
      const pendingGoal = {
        clientEventId: randomUUID(),
        kind: 'GOAL' as const,
        side: 'HOME' as const,
        playerId: firstEditor.homeTeam.players[0].id,
        minute: '',
        addedMinute: '',
        relatedPlayerId: '',
      }
      const homeWin = { ...fields, homeScore: '1', events: [pendingGoal] }
      const live = await writeSemi(semi1.id, {
        ...command(firstEditor, 'SAVE_LIVE'),
        fields: homeWin,
      }).expect(200)
      assert.equal(live.body.officialResult.status, 'LIVE')
      assert.equal((await db.match.findUniqueOrThrow({ where: { id: final.id } })).homeTeamId, null)
      const finalCommand = { ...command(await begin(semi1.id), 'CONFIRM_SCORE'), fields: homeWin }
      await writeSemi(semi1.id, finalCommand, 2).expect(403)
      const scoreOnly = (await writeSemi(semi1.id, finalCommand).expect(200)).body
      assert.deepEqual((await writeSemi(semi1.id, finalCommand).expect(200)).body, scoreOnly)
      assert.equal(scoreOnly.officialResult.status, 'FINISHED')
      assert.equal(scoreOnly.inline.canStart, true)
      assert.equal(scoreOnly.inline.completed, false)
      assert.equal(scoreOnly.latest.fields.events[0].playerId, pendingGoal.playerId)
      assert.equal(scoreOnly.latest.fields.events[0].minute, '')
      await db.roleAssignment.create({
        data: {
          organizationId: org.id,
          userId: users[2]!.id,
          role: 'MATCH_REPORTER',
          scopeType: 'MATCH',
          scopeId: semi1.id,
        },
      })
      const scopedOverview = async () => {
        const res = await http
          .get('/api/match-reports/overview?tournamentId=' + tournament.id)
          .set('authorization', tokens[2]!)
          .expect(200)
        const rows: ReportOverviewItemDto[] = res.body.items
        assert.deepEqual(
          rows.map((row) => row.matchId),
          [semi1.id],
        )
        return rows[0]!
      }
      assert.equal((await scopedOverview()).pendingReason, '待补进球时间')
      assert.equal(await db.matchEvent.count({ where: { matchId: semi1.id } }), 0)
      const partial = await db.match.findUniqueOrThrow({ where: { id: final.id } })
      assert.deepEqual([partial.homeTeamId, partial.awayTeamId], [teams[0]!.id, null])
      const supplement = await begin(semi1.id)
      await writeSemi(semi1.id, { ...command(supplement, 'SAVE_LIVE'), fields: homeWin }).expect(
        409,
      )
      await writeSemi(semi1.id, {
        ...command(supplement, 'CONFIRM_SCORE'),
        fields: { ...homeWin, homeScore: '2' },
      }).expect(409)
      const supplemented = (
        await writeSemi(semi1.id, {
          ...command(supplement, 'CONFIRM_SCORE'),
          fields: { ...homeWin, events: [{ ...pendingGoal, minute: '15' }] },
        }).expect(200)
      ).body
      assert.equal(supplemented.inline.completed, true)
      const completedOverview = await scopedOverview()
      assert.equal(completedOverview.recorded, true)
      assert.equal(completedOverview.pendingReason, null)
      assert.equal(await db.matchEvent.count({ where: { matchId: semi1.id } }), 1)
      const secondEditor = await begin(semi2.id)
      await writeSemi(semi2.id, command(secondEditor, 'CONFIRM_SCORE')).expect(400)
      await writeSemi(semi2.id, {
        ...command(secondEditor, 'CONFIRM_SCORE'),
        fields: { ...fields, homePenaltyScore: '3', awayPenaltyScore: '4' },
      }).expect(200)
      const [finalFixture, thirdFixture] = await Promise.all(
        [final.id, third.id].map((id) => db.match.findUniqueOrThrow({ where: { id } })),
      )
      assert.deepEqual(
        [finalFixture!.homeTeamId, finalFixture!.awayTeamId],
        [teams[0]!.id, teams[1]!.id],
      )
      assert.deepEqual(
        [thirdFixture!.homeTeamId, thirdFixture!.awayTeamId],
        [teams[3]!.id, teams[2]!.id],
      )
      assert.equal(
        await db.tournamentProgression.count({ where: { tournamentId: tournament.id } }),
        4,
      )
      // Model reports confirmed before automatic advancement was enabled.
      await db.match.updateMany({
        where: { id: { in: [final.id, third.id] } },
        data: { homeTeamId: null, awayTeamId: null },
      })
      await db.user.update({
        where: { id: users[1]!.id },
        data: { profileCohort: 'SYSTEM', displayName: '晓球管理员' },
      })
      await db.roleAssignment.create({
        data: {
          organizationId: org.id,
          userId: users[1]!.id,
          role: 'ORGANIZATION_ADMIN',
          scopeType: 'ORGANIZATION',
          scopeId: org.id,
        },
      })
      const replay = app.get(ResultsService)
      const codes = [final.matchCode, third.matchCode]
      const plan = await replay.reconcileKnockoutSlots(org.id, tournament.id, codes)
      assert.equal(plan.changes.length, 4)
      assert.equal((await db.match.findUniqueOrThrow({ where: { id: final.id } })).homeTeamId, null)
      await assert.rejects(
        replay.reconcileKnockoutSlots(org.id, tournament.id, codes, '0'.repeat(64)),
        /来源已变化/,
      )
      await replay.reconcileKnockoutSlots(org.id, tournament.id, codes, plan.sourceHash)
      assert.equal(
        (await db.match.findUniqueOrThrow({ where: { id: final.id } })).awayTeamId,
        teams[1]!.id,
      )
      assert.equal(
        (await db.match.findUniqueOrThrow({ where: { id: third.id } })).homeTeamId,
        teams[3]!.id,
      )
      assert.deepEqual(
        (await replay.reconcileKnockoutSlots(org.id, tournament.id, codes, plan.sourceHash))
          .changes,
        [],
      )
      assert.equal(
        await db.auditLog.count({
          where: {
            organizationId: org.id,
            targetId: tournament.id,
            source: 'CLI',
            action: 'TOURNAMENT_PROGRESSION_CONFIRMED',
          },
        }),
        1,
      )
    } finally {
      await app.close()
      await db.$disconnect()
    }
  },
)
