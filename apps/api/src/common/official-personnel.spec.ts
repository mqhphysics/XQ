import assert from 'node:assert/strict'
import test from 'node:test'
import { fixedCaptainFacts, matchOfficials } from './official-personnel'

type Where = { where: { organizationId: string; action?: string; status?: string } }

const team = '00000000-0000-4000-8000-000000000010',
  player = '00000000-0000-4000-8000-000000000011'
test('fixed captains require a stable current same-team player, independent of lineups or accounts', async () => {
  const tx = {
    auditLog: {
      findMany: async ({ where }: Where) => {
        assert.equal(where.organizationId, 'org')
        assert.equal(where.action, 'TEAM_FIXED_CAPTAIN_CONFIRMED')
        return [
          { id: 'new', targetId: team, afterSummary: { teamId: team, playerId: player } },
          { id: 'old', targetId: team, afterSummary: { teamId: team, playerId: 'wrong' } },
        ]
      },
    },
    teamMembership: {
      findMany: async ({ where }: Where) => {
        assert.equal(where.organizationId, 'org')
        assert.equal(where.status, 'ACTIVE')
        return [{ teamId: team, playerProfileId: player }]
      },
    },
  }
  assert.deepEqual(
    await fixedCaptainFacts(tx as unknown as Parameters<typeof fixedCaptainFacts>[0], 'org'),
    [{ teamId: team, playerId: player, matchId: null, auditId: 'new' }],
  )
  tx.teamMembership.findMany = async () => []
  assert.deepEqual(
    await fixedCaptainFacts(tx as unknown as Parameters<typeof fixedCaptainFacts>[0], 'org'),
    [],
  )
})
test('public officials expose names and existing player links, excluding student identity data and unresolved entries', async () => {
  const student = '00000000-0000-4000-8000-000000000012'
  const tx = {
    auditLog: {
      findFirst: async ({ where }: Where) =>
        where.action === 'MATCH_OFFICIALS_SCHEDULED'
          ? {
              afterSummary: {
                matchId: 'match',
                officials: [
                  { role: 'REFEREE', displayName: '原排班裁判' },
                  { role: 'ASSISTANT_REFEREE_1', displayName: '排班边裁' },
                ],
              },
            }
          : {
              afterSummary: {
                matchId: 'match',
                officials: [
                  { role: 'REFEREE', studentRecordId: student, studentNumber: 'private' },
                  { role: 'FOURTH_OFFICIAL', studentRecordId: null, name: '未确认' },
                ],
              },
            },
    },
    studentRecord: {
      findMany: async ({ where }: Where) => {
        assert.equal(where.organizationId, 'org')
        return [{ id: student, realName: '虚构裁判', player: null }]
      },
    },
  }
  assert.deepEqual(
    await matchOfficials(tx as unknown as Parameters<typeof matchOfficials>[0], 'org', 'match'),
    [
      { role: 'REFEREE', displayName: '虚构裁判', playerId: null, assignment: 'SIGNED' },
      {
        role: 'ASSISTANT_REFEREE_1',
        displayName: '排班边裁',
        playerId: null,
        assignment: 'SCHEDULED',
      },
    ],
  )
})
