import { createClientActionId, request } from '../product/product.repository'
export const identityLabels = {
  STUDENT: '学生',
  PLAYER: '球员',
  TEAM_CAPTAIN: '队长',
  TEAM_COACH: '教练',
  MATCH_REPORTER: '信息管理员',
  TOURNAMENT_ADMIN: '赛事管理员',
  OTHER: '其他',
} as const
export type IdentityKind = keyof typeof identityLabels
export interface IdentityCandidate {
  id: string
  kind: IdentityKind
  displayName: string
  teamId: string | null
  teamName: string | null
}
export interface IncumbentHolder {
  userId: string
  displayName: string
  avatarUrl: string | null
}
export interface IdentityApplication {
  id: string
  kind: IdentityKind
  customTitle?: string | null
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  version: number
  message: string
  decisionNote: string | null
  createdAt: string
  team: { id: string; name: string } | null
  handoverTarget?: IncumbentHolder | null
}
export interface IdentitySnapshot {
  candidates: IdentityCandidate[]
  hasMoreCandidates: boolean
  applications: IdentityApplication[]
  teams: Array<{
    id: string
    name: string
    incumbentCaptain?: IncumbentHolder | null
    incumbentCoach?: IncumbentHolder | null
  }>
  notice: string
  verifiedCandidates?: Array<IdentityCandidate & { expectedVersion: number }>
}
export const identityRepository = {
  get: () => request<IdentitySnapshot>('/me/identity'),
  confirm: (recordId: string, expectedVersion: number, key: string) =>
    request<{ recordId: string; kind: IdentityKind; status: 'CONFIRMED' }>('/me/identity/confirm', {
      method: 'POST',
      data: { recordId, expectedVersion },
      headers: { 'Idempotency-Key': key },
    }),
  apply: (
    body: {
      kind: IdentityKind
      customTitle?: string
      candidateId?: string
      teamId?: string
      message: string
    },
    key: string,
  ) =>
    request<IdentityApplication>('/me/identity/applications', {
      method: 'POST',
      data: body,
      headers: { 'Idempotency-Key': key },
    }),
  handover: (
    applicationId: string,
    body: { decision: 'ACCEPT' | 'DECLINE'; expectedVersion: number; note?: string },
    key: string,
  ) =>
    request<IdentityApplication>(
      `/me/identity/applications/${encodeURIComponent(applicationId)}/handover`,
      {
        method: 'POST',
        data: body,
        headers: { 'Idempotency-Key': key },
      },
    ),
}
export const identityActionId = () => createClientActionId('identity')
export function openIdentity() {
  window.dispatchEvent(new Event('xiaoqiu:identity:open'))
}
