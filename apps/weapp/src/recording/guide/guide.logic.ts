import type { TechnicalWorkspace } from '../../features/technical-statistics/repository.weapp'
import type { WriteMatchReportDto } from '../../../../../packages/api-client/src/generated/index'
import type { MatchLivePhase } from '../../features/readonly-match/live-status.logic'
import type { MatchClockSnapshot } from '../../features/readonly-match/clock.logic.weapp'
import type { MatchExperienceResponse } from '../../features/product/product.types'
import type { ReportFields, ReportWorkspace } from '../../features/match-report/repository.weapp'

export type GuideTarget = 'start' | 'stream' | 'report' | 'tech_stats'

export interface GuideStepMeta {
  index: number
  badge: string
  title: string
  hint: string
  target: GuideTarget
}

export interface GuideEventItem {
  id: string
  side: 'HOME' | 'AWAY'
  kind: 'GOAL' | 'OWN_GOAL' | 'YELLOW_CARD' | 'RED_CARD' | 'SUBSTITUTION'
  minute: number
  addedMinute: number | null
  playerId: string
  relatedPlayerId: string
}

export interface GuideMatchState {
  scheduledStartAt: string
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED'
  livePhase: MatchLivePhase | null
  startedAt: string | null
  phaseUpdatedAt: string | null
  phaseChanged: boolean
  liveStreamUrl: string | null
  homeScore: number | null
  awayScore: number | null
  homePenaltyScore: number | null
  awayPenaltyScore: number | null
  penaltyRounds: number | null
  penaltyKicks: Array<{
    round: number
    side: 'HOME' | 'AWAY'
    outcome: 'SCORED' | 'MISSED'
    playerId: string
  }>
  homeStarters: string[]
  awayStarters: string[]
  startersConfirmed: boolean
  events: GuideEventItem[]
  reviews: MatchExperienceResponse['reviews']
  step: number
  completed: boolean
}

export const GUIDE_STREAM_URL = 'https://live.xiaoqiu.cn/match'
export const GUIDE_TOURNAMENT_ID = 'guide-tournament-jisuanji'
export const GUIDE_MATCH_ID = 'guide-match-01'
export const GUIDE_TECHNICAL_STORAGE_KEY = 'xiaoqiu:guide-technical:v1'

export const GUIDE_STEPS: GuideStepMeta[] = [
  {
    index: 0,
    badge: '信息录入引导 · 2/5',
    title: '确认比赛开始',
    hint: '打开顶部「比赛录入」，在弹窗中点「比赛开始」按哨声计时。',
    target: 'start',
  },
  {
    index: 1,
    badge: '信息录入引导 · 3/5',
    title: '调整比赛阶段',
    hint: '在「比赛录入」中点中场休息或下半场，也可以调整比分与直播设置。',
    target: 'stream',
  },
  {
    index: 2,
    badge: '信息录入引导 · 4/5',
    title: '进入详细统计',
    hint: '打开「比赛录入」后点「详细统计」，选择球员即可记录射门、进球和角球。',
    target: 'tech_stats',
  },
  {
    index: 3,
    badge: '信息录入引导 · 5/5',
    title: '完赛并确认赛果',
    hint: '终场时在「赛况与比分」中点「比赛结束」，核对带入的比分和事件并确认赛果。',
    target: 'report',
  },
]

export const HOME_PLAYERS = [
  { id: 'gh-1', displayName: '陈思远', shirtNumber: '1', position: 'GOALKEEPER' },
  { id: 'gh-2', displayName: '林嘉豪', shirtNumber: '4', position: 'DEFENDER' },
  { id: 'gh-3', displayName: '周子轩', shirtNumber: '5', position: 'DEFENDER' },
  { id: 'gh-4', displayName: '张浩然', shirtNumber: '6', position: 'DEFENDER' },
  { id: 'gh-5', displayName: '王宇航', shirtNumber: '8', position: 'MIDFIELDER' },
  { id: 'gh-6', displayName: '刘泽宇', shirtNumber: '10', position: 'MIDFIELDER' },
  { id: 'gh-7', displayName: '赵铭轩', shirtNumber: '7', position: 'FORWARD' },
  { id: 'gh-8', displayName: '黄俊杰', shirtNumber: '9', position: 'FORWARD' },
  { id: 'gh-9', displayName: '吴天翊', shirtNumber: '11', position: 'MIDFIELDER' },
  { id: 'gh-10', displayName: '郑博闻', shirtNumber: '14', position: 'DEFENDER' },
] as const

export const AWAY_PLAYERS = [
  { id: 'ga-1', displayName: '杨晨曦', shirtNumber: '1', position: 'GOALKEEPER' },
  { id: 'ga-2', displayName: '许嘉诚', shirtNumber: '3', position: 'DEFENDER' },
  { id: 'ga-3', displayName: '孙宇凡', shirtNumber: '5', position: 'DEFENDER' },
  { id: 'ga-4', displayName: '郭子墨', shirtNumber: '6', position: 'DEFENDER' },
  { id: 'ga-5', displayName: '何俊豪', shirtNumber: '8', position: 'MIDFIELDER' },
  { id: 'ga-6', displayName: '罗志远', shirtNumber: '10', position: 'MIDFIELDER' },
  { id: 'ga-7', displayName: '梁宇轩', shirtNumber: '7', position: 'FORWARD' },
  { id: 'ga-8', displayName: '谢明哲', shirtNumber: '9', position: 'FORWARD' },
  { id: 'ga-9', displayName: '宋浩宇', shirtNumber: '12', position: 'MIDFIELDER' },
  { id: 'ga-10', displayName: '唐子昂', shirtNumber: '18', position: 'DEFENDER' },
] as const

function defaultGuideScheduledAt(): string {
  const now = new Date(Date.now() + 8 * 3600 * 1000)
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}T14:00:00+08:00`
}

export function createInitialGuideMatch(): GuideMatchState {
  return {
    scheduledStartAt: defaultGuideScheduledAt(),
    status: 'SCHEDULED',
    livePhase: null,
    startedAt: null,
    phaseUpdatedAt: null,
    phaseChanged: false,
    liveStreamUrl: null,
    homeScore: null,
    awayScore: null,
    homePenaltyScore: null,
    awayPenaltyScore: null,
    penaltyRounds: null,
    penaltyKicks: [],
    homeStarters: HOME_PLAYERS.slice(0, 8).map((p) => p.id),
    awayStarters: AWAY_PLAYERS.slice(0, 8).map((p) => p.id),
    startersConfirmed: false,
    events: [],
    reviews: {
      averageRating: null,
      ratingCount: 0,
      ratingDistribution: [],
      viewerReview: null,
      comments: [],
    },
    step: 0,
    completed: false,
  }
}

export type GuideAction =
  | { type: 'START_MATCH'; nowIso?: string }
  | { type: 'SET_PHASE'; phase: MatchLivePhase; nowIso?: string }
  | { type: 'SET_STARTED_AT'; startedAt: string }
  | { type: 'SET_STREAM'; url: string | null }
  | { type: 'ADVANCE_FROM_CLOCK' }
  | { type: 'RESET_TO_SCHEDULED' }
  | {
      type: 'APPLY_REPORT'
      action: WriteMatchReportDto['action']
      fields: ReportFields
      starters: { HOME: string[]; AWAY: string[] }
    }
  | { type: 'SET_REVIEWS'; reviews: MatchExperienceResponse['reviews'] }
  | { type: 'OPEN_TECH' }
  | { type: 'SET_SCORE'; home: number; away: number }
  | { type: 'FINISH' }
  | {
      type: 'TECH_GOALS'
      goals: { id: string; side: 'HOME' | 'AWAY'; playerId: string; occurredAt: string }[]
    }
  | { type: 'RESET' }

function parseNum(value: string): number | null {
  if (!value.trim()) return null
  const num = Number(value.trim())
  return Number.isInteger(num) && num >= 0 && num <= 99 ? num : null
}

export function reduceGuideMatch(state: GuideMatchState, action: GuideAction): GuideMatchState {
  switch (action.type) {
    case 'RESET':
      return createInitialGuideMatch()
    case 'START_MATCH': {
      const now = action.nowIso ?? new Date().toISOString()
      return {
        ...state,
        status: 'LIVE',
        livePhase: 'FIRST_HALF',
        startedAt: now,
        phaseUpdatedAt: now,
        step: state.step === 0 ? 1 : state.step,
      }
    }
    case 'RESET_TO_SCHEDULED':
      return {
        ...state,
        status: 'SCHEDULED',
        livePhase: null,
        startedAt: null,
        phaseUpdatedAt: null,
        phaseChanged: false,
        step: 0,
      }
    case 'SET_PHASE': {
      const now = action.nowIso ?? new Date().toISOString()
      return {
        ...state,
        status: 'LIVE',
        livePhase: action.phase,
        startedAt: state.startedAt ?? now,
        phaseUpdatedAt: now,
        phaseChanged: true,
      }
    }
    case 'SET_STARTED_AT':
      return {
        ...state,
        startedAt: action.startedAt,
        status: 'LIVE',
        livePhase: state.livePhase || 'FIRST_HALF',
        phaseUpdatedAt:
          !state.livePhase || state.livePhase === 'FIRST_HALF'
            ? action.startedAt
            : state.phaseUpdatedAt,
        step: Math.max(1, state.step),
      }
    case 'SET_STREAM':
      return {
        ...state,
        liveStreamUrl: action.url,
        step: state.step === 1 && action.url ? 2 : state.step,
      }
    case 'ADVANCE_FROM_CLOCK':
      return state.step === 1 && (state.phaseChanged || Boolean(state.liveStreamUrl))
        ? { ...state, step: 2 }
        : state
    case 'SET_SCORE':
      return { ...state, homeScore: action.home, awayScore: action.away }
    case 'FINISH':
      return {
        ...state,
        status: 'FINISHED',
        livePhase: null,
        liveStreamUrl: null,
        step: 3,
      }
    case 'TECH_GOALS': {
      if (
        state.status !== 'LIVE' ||
        (state.livePhase !== 'FIRST_HALF' && state.livePhase !== 'SECOND_HALF')
      )
        return state
      const previous = state.events.filter((event) => event.id.startsWith('guide-tech-'))
      const goals = action.goals.map((goal): GuideEventItem => {
        const id = 'guide-tech-' + goal.id
        const saved = previous.find((event) => event.id === id)
        if (saved) return saved
        const second = state.livePhase === 'SECOND_HALF'
        const start = Date.parse(
          (second ? state.phaseUpdatedAt : state.startedAt) ?? goal.occurredAt,
        )
        const elapsed = Math.max(1, Math.ceil((Date.parse(goal.occurredAt) - start) / 60000))
        return {
          id,
          side: goal.side,
          kind: 'GOAL',
          minute: Math.min(120, (second ? 30 : 0) + elapsed),
          addedMinute: null,
          playerId: goal.playerId,
          relatedPlayerId: '',
        }
      })
      const delta = (side: 'HOME' | 'AWAY') =>
        goals.filter((e) => e.side === side).length - previous.filter((e) => e.side === side).length
      if (goals.length === previous.length && goals.every((goal, i) => goal === previous[i]))
        return state
      return {
        ...state,
        homeScore: Math.max(0, (state.homeScore ?? 0) + delta('HOME')),
        awayScore: Math.max(0, (state.awayScore ?? 0) + delta('AWAY')),
        events: [...state.events.filter((e) => !e.id.startsWith('guide-tech-')), ...goals],
      }
    }
    case 'APPLY_REPORT': {
      const finished = action.action === 'CONFIRM_SCORE' || action.action === 'CONFIRM'
      const events: GuideEventItem[] = action.fields.events.map((ev, index) => ({
        id: ev.clientEventId || `guide-ev-${index + 1}`,
        side: ev.side === 'AWAY' ? 'AWAY' : 'HOME',
        kind: ev.kind,
        minute: parseNum(ev.minute) ?? 1,
        addedMinute: parseNum(ev.addedMinute),
        playerId: ev.playerId || '',
        relatedPlayerId: ev.relatedPlayerId || '',
      }))
      const kicks = (action.fields.penaltyKicks ?? [])
        .filter(
          (k) =>
            (k.side === 'HOME' || k.side === 'AWAY') &&
            (k.outcome === 'SCORED' || k.outcome === 'MISSED'),
        )
        .map((k) => ({
          round: k.round,
          side: k.side,
          outcome: k.outcome,
          playerId: k.playerId || '',
        }))
      return {
        ...state,
        status: finished ? 'FINISHED' : 'LIVE',
        livePhase: finished ? null : (state.livePhase ?? 'FIRST_HALF'),
        liveStreamUrl: finished ? null : state.liveStreamUrl,
        homeScore: parseNum(action.fields.homeScore) ?? 0,
        awayScore: parseNum(action.fields.awayScore) ?? 0,
        homePenaltyScore: parseNum(action.fields.homePenaltyScore),
        awayPenaltyScore: parseNum(action.fields.awayPenaltyScore),
        penaltyRounds: action.fields.penaltyRounds ?? (kicks.length ? 5 : null),
        penaltyKicks: kicks,
        homeStarters: action.starters.HOME.length ? action.starters.HOME : state.homeStarters,
        awayStarters: action.starters.AWAY.length ? action.starters.AWAY : state.awayStarters,
        startersConfirmed:
          state.startersConfirmed ||
          Boolean(action.starters.HOME.length || action.starters.AWAY.length),
        events,
        step: finished ? Math.max(state.step, 3) : state.step,
        completed: finished,
      }
    }
    case 'SET_REVIEWS':
      return {
        ...state,
        reviews: action.reviews,
      }
    case 'OPEN_TECH':
      return {
        ...state,
        step: state.status === 'LIVE' ? GUIDE_STEPS.length - 1 : state.step,
      }
  }
}

export function createGuideClockSnapshot(state: GuideMatchState): MatchClockSnapshot {
  const scheduled = state.scheduledStartAt
  const now = new Date().toISOString()
  const running = state.status === 'LIVE'
  const elapsed = (since: string | null) =>
    since && running ? Math.max(0, Math.floor((Date.parse(now) - Date.parse(since)) / 1000)) : 0
  const phaseElapsed = elapsed(state.phaseUpdatedAt || state.startedAt)
  const phase: MatchClockSnapshot['phase'] =
    state.status === 'FINISHED'
      ? 'FINISHED'
      : state.status === 'LIVE'
        ? state.livePhase || 'FIRST_HALF'
        : 'PENDING'
  return {
    serverNow: now,
    scheduledStartAt: scheduled,
    autoStartsAt: null,
    startedAt: state.startedAt,
    startSource: state.startedAt ? 'MANUAL' : 'PENDING',
    phase,
    livePhase: state.livePhase,
    livePhaseChangedAt: state.phaseUpdatedAt,
    liveStreamUrl: state.liveStreamUrl,
    periodMinutes: 30,
    intervalMinutes: 10,
    periods: 2,
    elapsedSeconds:
      state.livePhase === 'SECOND_HALF'
        ? 1800 + phaseElapsed
        : state.livePhase === 'HALF_TIME'
          ? 1800
          : state.livePhase === 'PENALTY_SHOOTOUT'
            ? 3600
            : elapsed(state.startedAt),
    phaseElapsedSeconds: phaseElapsed,
    expectedEndAt: null,
    halfTimeStartsAt: null,
    secondHalfStartsAt: null,
    endedAt: state.status === 'FINISHED' ? now : null,
    canStart: state.status === 'SCHEDULED',
    canManageLive: state.status !== 'FINISHED',
    canEditStream: state.status !== 'FINISHED',
  }
}

export function createGuideMatchExperience(state: GuideMatchState): MatchExperienceResponse {
  const clock = createGuideClockSnapshot(state)
  const homeTeam = {
    id: 'guide-team-home',
    teamCode: 'GUIDE-HOME',
    name: '晓球一队',
    shortName: '晓球一队',
    collegeName: null,
    crestUrl: null,
    primaryColor: '#29573b',
    secondaryColor: null,
  }
  const awayTeam = {
    id: 'guide-team-away',
    teamCode: 'GUIDE-AWAY',
    name: '晓球二队',
    shortName: '晓球二队',
    collegeName: null,
    crestUrl: null,
    primaryColor: '#36557a',
    secondaryColor: null,
  }
  const findPlayer = (side: 'HOME' | 'AWAY', playerId: string) => {
    const list = side === 'HOME' ? HOME_PLAYERS : AWAY_PLAYERS
    const p = list.find((item) => item.id === playerId)
    return p ? { id: p.id, displayName: p.displayName, shirtNumber: p.shirtNumber } : null
  }
  const homeStarterSet = new Set(state.homeStarters)
  const awayStarterSet = new Set(state.awayStarters)
  return {
    id: GUIDE_MATCH_ID,
    matchCode: 'JSK-KO-01',
    tournamentId: GUIDE_TOURNAMENT_ID,
    tournamentName: '2026 计科杯',
    cupName: '计科杯',
    stageType: 'KNOCKOUT',
    stageName: '淘汰赛',
    roundName: '决赛',
    title: '晓球一队 vs 晓球二队',
    status: state.status,
    ...(state.status === 'FINISHED' ? { resultStatus: 'CONFIRMED' } : {}),
    statusReason: null,
    scheduledStartAt: clock.scheduledStartAt,
    venue: { id: 'guide-venue-ym1', name: '佑铭1' },
    homeTeam,
    awayTeam,
    homeScore: state.homeScore,
    awayScore: state.awayScore,
    homePenaltyScore: state.homePenaltyScore,
    awayPenaltyScore: state.awayPenaltyScore,
    livePhase: state.livePhase,
    liveStreamUrl: state.liveStreamUrl,
    clock,
    summary: null,
    attendance: 0,
    penaltyShootout:
      state.penaltyKicks.length > 0 ||
      (state.homePenaltyScore !== null && state.awayPenaltyScore !== null)
        ? {
            rounds: state.penaltyRounds ?? 5,
            kicks: state.penaltyKicks.map((k) => ({
              round: k.round,
              side: k.side,
              outcome: k.outcome,
              player: k.playerId ? findPlayer(k.side, k.playerId) : null,
            })),
          }
        : null,
    events: state.events.map((ev) => {
      const primary = findPlayer(ev.side, ev.playerId)
      const related = findPlayer(ev.side, ev.relatedPlayerId)
      return {
        id: ev.id,
        type: ev.kind,
        minute: ev.minute,
        stoppageMinute: ev.addedMinute,
        description: null,
        team: ev.side === 'HOME' ? homeTeam : awayTeam,
        player: primary ? { id: primary.id, displayName: primary.displayName } : null,
        relatedPlayer: related ? { id: related.id, displayName: related.displayName } : null,
      }
    }),
    lineups: [
      {
        team: homeTeam,
        formation: '3-3-1',
        lineupSource: state.startersConfirmed ? 'CONFIRMED_MATCH_LINEUP' : 'TEAM_DEFAULT',
        players: HOME_PLAYERS.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          shirtNumber: p.shirtNumber,
          position: p.position,
          avatarUrl: null,
          starter: homeStarterSet.has(p.id),
          minutesPlayed: null,
        })),
      },
      {
        team: awayTeam,
        formation: '2-3-2',
        lineupSource: state.startersConfirmed ? 'CONFIRMED_MATCH_LINEUP' : 'TEAM_DEFAULT',
        players: AWAY_PLAYERS.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          shirtNumber: p.shirtNumber,
          position: p.position,
          avatarUrl: null,
          starter: awayStarterSet.has(p.id),
          minutesPlayed: null,
        })),
      },
    ],
    reviews: state.reviews,
  }
}

export function createGuideTechnicalWorkspace(): TechnicalWorkspace {
  return {
    matchId: GUIDE_MATCH_ID,
    tournamentId: GUIDE_TOURNAMENT_ID,
    title: '晓球一队 vs 晓球二队',
    recorderUserId: 'guide-recorder',
    canRecord: true,
    reason: null,
    version: 1,
    operations: [],
    teams: [
      {
        id: 'guide-team-home',
        name: '晓球一队',
        shortName: '晓球一队',
        players: HOME_PLAYERS.map((p, idx) => ({
          id: p.id,
          displayName: p.displayName,
          shirtNumber: p.shirtNumber,
          avatarUrl: null,
          position: p.position,
          starter: idx < 8,
        })),
      },
      {
        id: 'guide-team-away',
        name: '晓球二队',
        shortName: '晓球二队',
        players: AWAY_PLAYERS.map((p, idx) => ({
          id: p.id,
          displayName: p.displayName,
          shirtNumber: p.shirtNumber,
          avatarUrl: null,
          position: p.position,
          starter: idx < 8,
        })),
      },
    ],
  }
}

export function createGuideReportWorkspace(state: GuideMatchState): ReportWorkspace {
  const now = new Date().toISOString()
  return {
    inline: {
      canStart: true,
      editor: true,
      completed: state.completed,
      changeRequested: false,
    },
    editorToken: 'guide-local-editor-token',
    organizationId: '00000000-0000-4000-8000-000000000001',
    matchId: GUIDE_MATCH_ID,
    title: '晓球一队 vs 晓球二队',
    ruleVersionId: 'guide-rule-v1',
    isKnockout: true,
    reportVersion: 1,
    confirmedReportVersion: state.completed ? 1 : null,
    homeTeam: {
      id: 'guide-team-home',
      name: '晓球一队',
      rosterSnapshotId: 'guide-snap-home',
      players: HOME_PLAYERS.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        shirtNumber: p.shirtNumber,
        position: p.position,
      })) as unknown as ReportWorkspace['homeTeam']['players'],
    },
    awayTeam: {
      id: 'guide-team-away',
      name: '晓球二队',
      rosterSnapshotId: 'guide-snap-away',
      players: AWAY_PLAYERS.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        shirtNumber: p.shirtNumber,
        position: p.position,
      })) as unknown as ReportWorkspace['awayTeam']['players'],
    },
    permissions: {
      isAdministrator: false,
      canRecordTechnical: true,
      canPublish: true,
      canEdit: true,
      canSubmit: true,
      canViewHistory: true,
      canCorrect: true,
      canConfirm: true,
      canReturn: false,
    },
    recordingWindow: {
      serverNow: now,
      opensAt: now,
      estimatedEndAt: now,
      endedAt: null,
      endedAtSource: null,
      technicalClosesAt: now,
      reportCompletedAt: null,
    },
    latest:
      state.homeScore !== null && state.awayScore !== null
        ? ({
            fields: {
              homeScore: String(state.homeScore),
              awayScore: String(state.awayScore),
              homePenaltyScore:
                state.homePenaltyScore !== null ? String(state.homePenaltyScore) : '',
              awayPenaltyScore:
                state.awayPenaltyScore !== null ? String(state.awayPenaltyScore) : '',
              outcome: 'FINISHED',
              notes: '',
              penaltyRounds: state.penaltyRounds,
              penaltyKicks: state.penaltyKicks,
              events: state.events.map((ev) => ({
                clientEventId: ev.id,
                kind: ev.kind,
                side: ev.side,
                minute: String(ev.minute),
                addedMinute: ev.addedMinute !== null ? String(ev.addedMinute) : '',
                playerId: ev.playerId,
                relatedPlayerId: ev.relatedPlayerId,
              })),
            },
          } as unknown as ReportWorkspace['latest'])
        : null,
    reviewNote: null,
    blockingReasons: [],
    officialResult: {
      homeScore: state.homeScore,
      awayScore: state.awayScore,
      homePenaltyScore: state.homePenaltyScore,
      awayPenaltyScore: state.awayPenaltyScore,
      status: state.status === 'FINISHED' ? 'FINISHED' : 'LIVE_PREVIEW',
    },
  }
}
