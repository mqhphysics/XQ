import { createHash } from 'node:crypto'
import type { Prisma } from '../generated/prisma/client'

type Reader = Pick<Prisma.TransactionClient, 'auditLog' | 'teamMembership' | 'studentRecord'> & {
  matchOfficial?: Pick<Prisma.TransactionClient['matchOfficial'], 'findMany'>
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)

export interface FixedCaptainFact {
  teamId: string
  playerId: string
  matchId: string | null
  auditId: string
}

/** Signed team identity is independent of match starters, lineups and account roles. */
export async function fixedCaptainFacts(
  tx: Reader,
  organizationId: string,
  teamIds?: string[],
): Promise<FixedCaptainFact[]> {
  const logs = await tx.auditLog.findMany({
    where: {
      organizationId,
      action: 'TEAM_FIXED_CAPTAIN_CONFIRMED',
      actorType: 'ADMIN',
      source: 'OFFICIAL_MATCH_DOCUMENT',
      targetType: 'Team',
      ...(teamIds ? { targetId: { in: teamIds } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 4000,
    select: { id: true, targetId: true, afterSummary: true },
  })
  const latest = new Map<string, FixedCaptainFact>()
  for (const log of logs) {
    const data = log.afterSummary
    if (
      latest.has(log.targetId) ||
      !record(data) ||
      data.teamId !== log.targetId ||
      !uuid(data.playerId)
    )
      continue
    latest.set(log.targetId, {
      teamId: log.targetId,
      playerId: data.playerId,
      matchId: uuid(data.sourceMatchId) ? data.sourceMatchId : null,
      auditId: log.id,
    })
  }
  if (!latest.size) return []
  const memberships = await tx.teamMembership.findMany({
    where: {
      organizationId,
      status: 'ACTIVE',
      OR: [...latest.values()].map((fact) => ({
        teamId: fact.teamId,
        playerProfileId: fact.playerId,
      })),
      playerProfile: { organizationId },
    },
    select: { teamId: true, playerProfileId: true },
  })
  return [...latest.values()].filter((fact) =>
    memberships.some(
      (member) => member.teamId === fact.teamId && member.playerProfileId === fact.playerId,
    ),
  )
}

export const OFFICIAL_ROLES = [
  'REFEREE',
  'ASSISTANT_REFEREE_1',
  'ASSISTANT_REFEREE_2',
  'FOURTH_OFFICIAL',
] as const

export type OfficialRole = (typeof OFFICIAL_ROLES)[number]
export type OfficialAssignmentKind = 'SIGNED' | 'SCHEDULED'

export interface ResolvedOfficialEntry {
  matchId: string
  role: OfficialRole
  assignment: OfficialAssignmentKind
  studentRecordId: string | null
  displayName: string
}

/** Opaque public identifier for a referee without leaking student_record_id or student numbers. */
export function opaqueRefereeKey(
  organizationId: string,
  studentRecordId: string | null,
  displayName: string,
): string {
  const cleanName = displayName.trim()
  if (studentRecordId) {
    const digest = createHash('sha256')
      .update(`xq-ref-student:${organizationId}:${studentRecordId}`)
      .digest('hex')
      .slice(0, 16)
    return `s_${digest}`
  }
  const digest = createHash('sha256')
    .update(`xq-ref-name:${organizationId}:${cleanName}`)
    .digest('hex')
    .slice(0, 16)
  return `n_${digest}`
}

export function maskStudentNumber(studentNumber: string | null | undefined): string | null {
  const clean = studentNumber?.trim()
  if (!clean) return null
  if (clean.length <= 4) return clean
  return `${clean.slice(0, 4)}****${clean.slice(-2)}`
}

function parseAuditOfficials(
  matchId: string,
  assignment: OfficialAssignmentKind,
  afterSummary: unknown,
): Array<{ role: OfficialRole; studentRecordId: string | null; displayName: string }> {
  if (!record(afterSummary) || afterSummary.matchId !== matchId || !Array.isArray(afterSummary.officials))
    return []
  const seenRoles = new Set<string>()
  const out: Array<{ role: OfficialRole; studentRecordId: string | null; displayName: string }> = []
  for (const item of afterSummary.officials) {
    if (!record(item) || !OFFICIAL_ROLES.includes(item.role as OfficialRole)) continue
    const role = item.role as OfficialRole
    if (seenRoles.has(role)) continue
    const studentRecordId = uuid(item.studentRecordId) ? item.studentRecordId : null
    const displayName = typeof item.displayName === 'string' ? item.displayName.trim() : ''
    if (!studentRecordId && !displayName) continue
    if (assignment === 'SIGNED' && !studentRecordId && item.studentRecordId !== null && item.studentRecordId !== undefined)
      continue
    seenRoles.add(role)
    out.push({ role, studentRecordId, displayName })
  }
  return out
}

/**
 * Loads latest SIGNED or SCHEDULED official rows per match from `match_officials`,
 * transparently merging any newer direct `audit_logs` records (e.g. scripts or legacy test fixtures).
 */
export async function loadMatchOfficialEntries(
  tx: Pick<Prisma.TransactionClient, 'auditLog' | 'studentRecord'> & {
    matchOfficial?: Pick<Prisma.TransactionClient['matchOfficial'], 'findMany'>
  },
  organizationId: string,
  assignment: OfficialAssignmentKind,
  matchIds?: string[],
): Promise<ResolvedOfficialEntry[]> {
  const action = assignment === 'SIGNED' ? 'MATCH_OFFICIALS_RECORDED' : 'MATCH_OFFICIALS_SCHEDULED'
  const sources =
    assignment === 'SIGNED'
      ? ['OFFICIAL_MATCH_DOCUMENT', 'MATCH_OFFICIALS_API']
      : ['OFFICIAL_COMPETITION_SCHEDULE', 'MATCH_OFFICIALS_API']

  const [tableRows, auditRows] = await Promise.all([
    tx.matchOfficial
      ? tx.matchOfficial.findMany({
          where: {
            organizationId,
            assignment,
            ...(matchIds ? { matchId: { in: matchIds } } : {}),
          },
          select: {
            matchId: true,
            role: true,
            studentRecordId: true,
            displayName: true,
            updatedAt: true,
          },
        })
      : Promise.resolve([]),
    tx.auditLog.findMany({
      where: {
        organizationId,
        action,
        targetType: 'Match',
        actorType: { in: ['ADMIN', 'MATCH_REPORTER'] },
        source: { in: sources },
        ...(matchIds ? { targetId: { in: matchIds } } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { targetId: true, createdAt: true, afterSummary: true },
      take: matchIds ? Math.max(matchIds.length * 4, 20) : 4000,
    }),
  ])

  const tableByMatch = new Map<
    string,
    { maxUpdatedAt: number; rows: Array<{ role: OfficialRole; studentRecordId: string | null; displayName: string }> }
  >()
  for (const row of tableRows) {
    if (!OFFICIAL_ROLES.includes(row.role as OfficialRole)) continue
    const bucket = tableByMatch.get(row.matchId) ?? { maxUpdatedAt: 0, rows: [] }
    bucket.maxUpdatedAt = Math.max(bucket.maxUpdatedAt, row.updatedAt.getTime())
    bucket.rows.push({
      role: row.role as OfficialRole,
      studentRecordId: row.studentRecordId,
      displayName: row.displayName,
    })
    tableByMatch.set(row.matchId, bucket)
  }

  const latestAuditByMatch = new Map<
    string,
    { createdAt: number; rows: Array<{ role: OfficialRole; studentRecordId: string | null; displayName: string }> }
  >()
  for (const log of auditRows) {
    if (latestAuditByMatch.has(log.targetId)) continue
    latestAuditByMatch.set(log.targetId, {
      createdAt: log.createdAt.getTime(),
      rows: parseAuditOfficials(log.targetId, assignment, log.afterSummary),
    })
  }

  const allMatchIds = new Set<string>([...tableByMatch.keys(), ...latestAuditByMatch.keys()])
  const rawEntries: ResolvedOfficialEntry[] = []
  for (const matchId of allMatchIds) {
    const tableBucket = tableByMatch.get(matchId)
    const auditBucket = latestAuditByMatch.get(matchId)
    // Prefer match_officials unless a newer auditLog was appended directly after match_officials.
    const chosen =
      tableBucket && (!auditBucket || tableBucket.maxUpdatedAt >= auditBucket.createdAt - 1000)
        ? tableBucket.rows
        : (auditBucket?.rows ?? [])
    for (const item of chosen) {
      rawEntries.push({
        matchId,
        role: item.role,
        assignment,
        studentRecordId: item.studentRecordId,
        displayName: item.displayName,
      })
    }
  }

  const studentIds = [
    ...new Set(
      rawEntries.flatMap((entry) => (entry.studentRecordId ? [entry.studentRecordId] : [])),
    ),
  ]
  const students = studentIds.length
    ? await tx.studentRecord.findMany({
        where: { organizationId, status: 'ACTIVE', id: { in: studentIds } },
        select: { id: true, realName: true },
      })
    : []
  const studentMap = new Map(students.map((s) => [s.id, s.realName]))

  return rawEntries.flatMap((entry) => {
    if (entry.studentRecordId) {
      const realName = studentMap.get(entry.studentRecordId)
      if (!realName) return []
      return [{ ...entry, displayName: realName }]
    }
    const clean = entry.displayName.trim()
    return clean ? [{ ...entry, displayName: clean }] : []
  })
}

async function recordedMatchOfficials(tx: Reader, organizationId: string, matchId: string) {
  const [tableRows, log] = await Promise.all([
    tx.matchOfficial
      ? tx.matchOfficial.findMany({
          where: { organizationId, matchId, assignment: 'SIGNED' },
          select: { role: true, studentRecordId: true, displayName: true, updatedAt: true },
        })
      : Promise.resolve([]),
    tx.auditLog.findFirst({
      where: {
        organizationId,
        action: 'MATCH_OFFICIALS_RECORDED',
        targetType: 'Match',
        targetId: matchId,
        actorType: { in: ['ADMIN', 'MATCH_REPORTER'] },
        source: { in: ['OFFICIAL_MATCH_DOCUMENT', 'MATCH_OFFICIALS_API'] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true, afterSummary: true },
    }),
  ])

  const tableMax = tableRows.reduce((max, row) => Math.max(max, row.updatedAt.getTime()), 0)
  const auditTime = log?.createdAt instanceof Date ? log.createdAt.getTime() : 0
  const useTable = tableRows.length > 0 && (!log || tableMax >= auditTime - 1000)

  const rows: Array<{ role: OfficialRole; studentRecordId: string | null; displayName: string }> = useTable
    ? tableRows
        .filter((row) => OFFICIAL_ROLES.includes(row.role as OfficialRole))
        .map((row) => ({
          role: row.role as OfficialRole,
          studentRecordId: row.studentRecordId,
          displayName: row.displayName,
        }))
    : parseAuditOfficials(matchId, 'SIGNED', log?.afterSummary)

  if (!rows.length) return []
  const studentIds = rows.flatMap((row) => (row.studentRecordId ? [row.studentRecordId] : []))
  const students = studentIds.length
    ? await tx.studentRecord.findMany({
        where: { organizationId, status: 'ACTIVE', id: { in: studentIds } },
        select: { id: true, realName: true, player: { select: { id: true } } },
      })
    : []
  return rows.flatMap((row) => {
    const student = row.studentRecordId
      ? students.find((item) => item.id === row.studentRecordId)
      : undefined
    return student
      ? [
          {
            role: row.role,
            displayName: student.realName,
            playerId: student.player?.id ?? null,
          },
        ]
      : row.studentRecordId == null && row.displayName.trim()
        ? [
            {
              role: row.role,
              displayName: row.displayName.trim(),
              playerId: null,
            },
          ]
        : []
  })
}

export async function matchOfficials(tx: Reader, organizationId: string, matchId: string) {
  const [recorded, tableScheduled, scheduleLog] = await Promise.all([
    recordedMatchOfficials(tx, organizationId, matchId),
    tx.matchOfficial
      ? tx.matchOfficial.findMany({
          where: { organizationId, matchId, assignment: 'SCHEDULED' },
          select: { role: true, studentRecordId: true, displayName: true, updatedAt: true },
        })
      : Promise.resolve([]),
    tx.auditLog.findFirst({
      where: {
        organizationId,
        targetType: 'Match',
        targetId: matchId,
        actorType: 'ADMIN',
        action: 'MATCH_OFFICIALS_SCHEDULED',
        source: { in: ['OFFICIAL_COMPETITION_SCHEDULE', 'MATCH_OFFICIALS_API'] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true, afterSummary: true },
    }),
  ])

  const schedTableMax = tableScheduled.reduce((max, row) => Math.max(max, row.updatedAt.getTime()), 0)
  const schedAuditTime = scheduleLog?.createdAt instanceof Date ? scheduleLog.createdAt.getTime() : 0
  const useSchedTable =
    tableScheduled.length > 0 && (!scheduleLog || schedTableMax >= schedAuditTime - 1000)

  const planned: Array<{ role: OfficialRole; studentRecordId: string | null; displayName: string }> =
    useSchedTable
      ? tableScheduled
          .filter((row) => OFFICIAL_ROLES.includes(row.role as OfficialRole))
          .map((row) => ({
            role: row.role as OfficialRole,
            studentRecordId: row.studentRecordId,
            displayName: row.displayName,
          }))
      : parseAuditOfficials(matchId, 'SCHEDULED', scheduleLog?.afterSummary)

  const plannedStudentIds = planned.flatMap((row) => (row.studentRecordId ? [row.studentRecordId] : []))
  const plannedStudents = plannedStudentIds.length
    ? await tx.studentRecord.findMany({
        where: { organizationId, status: 'ACTIVE', id: { in: plannedStudentIds } },
        select: { id: true, realName: true, player: { select: { id: true } } },
      })
    : []

  return OFFICIAL_ROLES.flatMap<{
    role: OfficialRole
    displayName: string
    playerId: string | null
    assignment: OfficialAssignmentKind
  }>((role) => {
    const verified = recorded.find((item) => item.role === role)
    if (verified) return [{ ...verified, assignment: 'SIGNED' as const }]
    const row = planned.find((item) => item.role === role)
    if (!row) return []
    const linked = row.studentRecordId
      ? plannedStudents.find((s) => s.id === row.studentRecordId)
      : undefined
    const name = linked ? linked.realName : row.displayName.trim()
    return name
      ? [
          {
            role,
            displayName: name,
            playerId: linked?.player?.id ?? null,
            assignment: 'SCHEDULED' as const,
          },
        ]
      : []
  })
}
