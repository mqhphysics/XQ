import assert from 'node:assert/strict'
import test from 'node:test'
import { maskStudentNumber, opaqueRefereeKey } from '../common/official-personnel'
import type { AuthService, AuthenticatedSession } from '../auth/auth.service'
import type { PrismaService } from '../database/prisma.service'
import { RefereeProfileService } from './referee-profile.service'

const ORG_ID = '00000000-0000-4000-8000-000000000001'
const TOURNAMENT_ID = '00000000-0000-4000-8000-000000000002'
const MATCH_ID = '00000000-0000-4000-8000-000000000003'
const USER_ID = '00000000-0000-4000-8000-000000000004'
const STUDENT_A = '00000000-0000-4000-8000-000000000101'
const STUDENT_B = '00000000-0000-4000-8000-000000000102'

test('opaqueRefereeKey and maskStudentNumber protect private student identifiers', () => {
  const k1 = opaqueRefereeKey(ORG_ID, STUDENT_A, '张衍衡')
  const k2 = opaqueRefereeKey(ORG_ID, STUDENT_A, '张衍衡')
  const k3 = opaqueRefereeKey(ORG_ID, null, '靳铭源')
  assert.equal(k1, k2)
  assert.match(k1, /^s_[a-f0-9]{16}$/)
  assert.match(k3, /^n_[a-f0-9]{16}$/)
  assert.ok(!k1.includes(STUDENT_A.slice(0, 8)))
  assert.equal(maskStudentNumber('2023210987'), '2023****87')
  assert.equal(maskStudentNumber(null), null)
})

test('RefereeProfileService enforces permissions and rejects duplicate referees in saveMatchOfficials', async () => {
  const stored: Array<Record<string, unknown>> = []
  const audits: Array<Record<string, unknown>> = []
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
    $queryRaw: async () => [{ id: MATCH_ID }],
    match: {
      findFirst: async () => ({ id: MATCH_ID, tournamentId: TOURNAMENT_ID, organizationId: ORG_ID }),
    },
    tournament: { findFirst: async () => ({ id: TOURNAMENT_ID }) },
    organizationMembership: { findFirst: async () => ({ id: 'mem-1' }) },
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
    studentRecord: {
      findMany: async ({ where }: { where: { id?: { in: string[] } } }) => {
        const all = [
          {
            id: STUDENT_A,
            realName: '张衍衡',
            studentNumber: '2023210001',
            collegeName: '物理学院',
            user: null,
            player: null,
          },
          {
            id: STUDENT_B,
            realName: '刘志远',
            studentNumber: '2023210002',
            collegeName: '计算机学院',
            user: null,
            player: null,
          },
        ]
        const ids = where?.id?.in
        return ids ? all.filter((s) => ids.includes(s.id)) : all
      },
    },
    matchOfficial: {
      findMany: async ({ where }: { where?: { assignment?: string } }) =>
        stored.filter((row) => !where?.assignment || row.assignment === where.assignment),
      deleteMany: async ({ where }: { where?: { assignment?: string } }) => {
        for (let i = stored.length - 1; i >= 0; i--) {
          if (!where?.assignment || stored[i]!.assignment === where.assignment) stored.splice(i, 1)
        }
        return { count: 0 }
      },
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        for (const item of data) stored.push({ ...item, updatedAt: new Date() })
        return { count: data.length }
      },
    },
    auditLog: {
      findMany: async () => [],
      create: async ({ data }: { data: Record<string, unknown> }) => {
        audits.push(data)
        return { id: 'audit-1' }
      },
    },
  } as unknown as PrismaService

  const auth = { requireSession: async () => session } as unknown as AuthService
  const service = new RefereeProfileService(prisma, auth)

  // Non-admin match reporter cannot edit SCHEDULED officials
  await assert.rejects(
    () =>
      service.saveMatchOfficials(
        'Bearer x',
        MATCH_ID,
        {
          assignment: 'SCHEDULED',
          officials: [{ role: 'REFEREE', studentRecordId: STUDENT_A }],
        },
        'req-1',
      ),
    /只有赛事管理员可以维护赛前裁判排班/,
  )

  // Rejects assigning the same person to two roles in the same match
  await assert.rejects(
    () =>
      service.saveMatchOfficials(
        'Bearer x',
        MATCH_ID,
        {
          assignment: 'SIGNED',
          officials: [
            { role: 'REFEREE', studentRecordId: STUDENT_A },
            { role: 'ASSISTANT_REFEREE_1', studentRecordId: STUDENT_A },
          ],
        },
        'req-2',
      ),
    /不可同时担任同一场比赛的多个裁判岗位/,
  )

  // Saves valid SIGNED officials (1 linked student + 1 external free-text name)
  const ws = await service.saveMatchOfficials(
    'Bearer x',
    MATCH_ID,
    {
      assignment: 'SIGNED',
      officials: [
        { role: 'REFEREE', studentRecordId: STUDENT_A },
        { role: 'FOURTH_OFFICIAL', studentRecordId: null, displayName: '杨着' },
      ],
    },
    'req-3',
  )
  assert.equal(ws.canEditSigned, true)
  assert.equal(ws.canEditScheduled, false)
  assert.equal(ws.signed.length, 2)
  assert.equal(ws.signed[0]?.displayName, '张衍衡')
  assert.equal(ws.signed[0]?.studentNumberMasked, '2023****01')
  assert.equal(ws.signed[1]?.displayName, '杨着')
  assert.equal(ws.signed[1]?.studentRecordId, null)
  assert.equal(audits.length, 1)
  assert.equal(audits[0]?.action, 'MATCH_OFFICIALS_RECORDED')
})
