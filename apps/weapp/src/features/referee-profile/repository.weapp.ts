import { request } from '../product/product.repository'

export type OfficialRole =
  | 'REFEREE'
  | 'ASSISTANT_REFEREE_1'
  | 'ASSISTANT_REFEREE_2'
  | 'FOURTH_OFFICIAL'

export interface RefereeAppearance {
  matchId: string
  tournamentId: string
  tournamentName: string
  roundLabel: string | null
  label: string
  homeScore: number | null
  awayScore: number | null
  homePenaltyScore: number | null
  awayPenaltyScore: number | null
  status: string
  assignment: 'SIGNED' | 'SCHEDULED'
  scheduledStartAt: string | null
  roles: string[]
}

export interface RefereeProfile {
  isReferee: boolean
  displayName: string
  refereeKey: string | null
  userId: string | null
  playerId: string | null
  avatarUrl: string | null
  totalMatches: number
  refereeMatches: number
  assistantMatches: number
  fourthOfficialMatches: number
  yellowCards: number
  redCards: number
  bio: string
  matches: RefereeAppearance[]
  upcomingMatches: RefereeAppearance[]
}

export interface TournamentRefereeSummary {
  refereeKey: string
  displayName: string
  userId: string | null
  playerId: string | null
  avatarUrl: string | null
  totalMatches: number
  refereeMatches: number
  assistantMatches: number
  fourthOfficialMatches: number
  yellowCards: number
  redCards: number
}

export interface MatchOfficialSlot {
  role: OfficialRole
  displayName: string
  studentRecordId: string | null
  studentNumberMasked: string | null
  collegeName: string | null
  userId: string | null
  playerId: string | null
}

export interface MatchOfficialsWorkspace {
  matchId: string
  tournamentId: string
  canEditSigned: boolean
  canEditScheduled: boolean
  signed: MatchOfficialSlot[]
  scheduled: MatchOfficialSlot[]
}

export interface MatchOfficialCandidate {
  studentRecordId: string
  realName: string
  collegeName: string
  academicYear: string
  studentNumberMasked: string | null
  pastMatchesCount: number
  hasPlayerProfile: boolean
}

export const OFFICIAL_ROLE_ORDER: readonly OfficialRole[] = [
  'REFEREE',
  'ASSISTANT_REFEREE_1',
  'ASSISTANT_REFEREE_2',
  'FOURTH_OFFICIAL',
]

export const refereeApi = {
  read: (userId: string) =>
    request<RefereeProfile>(`/public/people/${encodeURIComponent(userId)}/referee`, {
      refresh: true,
    }),
  readByPlayer: (playerId: string) =>
    request<RefereeProfile>(`/public/players/${encodeURIComponent(playerId)}/referee`, {
      refresh: true,
    }),
  readByKey: (refereeKey: string) =>
    request<RefereeProfile>(`/public/referees/${encodeURIComponent(refereeKey)}`, {
      refresh: true,
    }),
  listByTournament: (tournamentId: string, scope: 'tournament' | 'all' = 'tournament') =>
    request<{ tournamentId: string; scope: 'tournament' | 'all'; items: TournamentRefereeSummary[] }>(
      `/public/tournaments/${encodeURIComponent(tournamentId)}/referees?scope=${scope}`,
      { refresh: true },
    ),
  save: (bio: string) =>
    request<RefereeProfile>('/me/referee-profile', { method: 'PATCH', data: { bio } }),
  loadMatchWorkspace: (matchId: string) =>
    request<MatchOfficialsWorkspace>(`/matches/${encodeURIComponent(matchId)}/officials`, {
      refresh: true,
    }),
  searchCandidates: (matchId: string, q = '') =>
    request<{ items: MatchOfficialCandidate[] }>(
      `/matches/${encodeURIComponent(matchId)}/officials/candidates${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`,
      { refresh: true },
    ),
  saveMatchOfficials: (
    matchId: string,
    payload: {
      assignment: 'SIGNED' | 'SCHEDULED'
      officials: Array<{ role: OfficialRole; studentRecordId?: string | null; displayName?: string | null }>
      reason?: string
    },
  ) =>
    request<MatchOfficialsWorkspace>(`/matches/${encodeURIComponent(matchId)}/officials`, {
      method: 'PUT',
      data: payload,
    }),
}

export const officialRoleLabels: Record<string, string> = {
  REFEREE: '主裁判',
  ASSISTANT_REFEREE_1: '第一助理裁判',
  ASSISTANT_REFEREE_2: '第二助理裁判',
  FOURTH_OFFICIAL: '第四官员',
}
