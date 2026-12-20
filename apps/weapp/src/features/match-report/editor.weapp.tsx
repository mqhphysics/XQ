import { nativeMatchReportChanged } from '../product/native-refresh.weapp'
import { Button, Input, Picker, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { WriteMatchReportDto } from '../../../../../packages/api-client/src/generated/index'
import { DataState } from '../../components/public-ui'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import {
  DIALOG_FOCUS_EVENT,
  reportDialogInputBlur,
} from '../../components/native-ui/dialog-viewport.weapp'
import { lineupPlanRepository } from '../captain-roster/lineup-plan.repository'
import { readSession } from '../product/session'
import { createClientActionId, productRepository } from '../product/product.repository'
import { openOfficialAppeal } from '../messages/official-appeal.weapp'
import type { MatchExperienceResponse } from '../product/product.types'
import {
  nativeReportApi,
  reportId,
  type ReportWorkspace,
  type ReportFields,
  type ReportEvent,
} from './repository.weapp'
import {
  applyAiResultToFields,
  creditedSide,
  effectivePenaltyRounds,
  penaltyFieldState,
  resizeGoals,
  resizePenaltyRounds,
  setPenaltyKickPlayer,
  togglePenaltyKick,
} from './form.logic'
import { NativeOfficialSheetSection } from './official-sheet.weapp'
import { NativeScoreWheel } from '../../components/native-ui/score-wheel.weapp'
import {
  OFFICIAL_ROLE_ORDER,
  officialRoleLabels,
  refereeApi,
  type MatchOfficialCandidate,
  type MatchOfficialSlot,
  type OfficialRole,
} from '../referee-profile/repository.weapp'
import './editor.weapp.scss'

const STARTER_FORMATIONS = [
  [3, 3, 1],
  [2, 3, 2],
  [3, 2, 2],
] as const

function buildStarterLineupPayload(
  players: Array<{ id: string; shirtNumber: string | null }>,
  starterIds: string[],
  seed: string,
) {
  const starterSet = new Set(starterIds)
  const selected = players.filter((p) => starterSet.has(p.id)).slice(0, 8)
  const shape =
    STARTER_FORMATIONS[
      [...seed].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % STARTER_FORMATIONS.length
    ]!
  const slots: Array<{
    slotId: string
    label: string
    x: number
    y: number
    playerId: string | null
  }> = [{ slotId: 'gk', label: 'GK', x: 50, y: 90, playerId: null }]
  for (const [line, count] of shape.entries())
    for (let i = 0; i < count; i++)
      slots.push({
        slotId: `line-${line}-${i}`,
        label: ['DF', 'MF', 'FW'][line]!,
        x: ((i + 1) * 100) / (count + 1),
        y: [68, 44, 20][line]!,
        playerId: null,
      })
  const preference = (p: { shirtNumber: string | null }) =>
    ['0', '00', '1'].includes(p.shirtNumber || '')
      ? 'GK'
      : [2, 3, 4, 5].includes(Number(p.shirtNumber))
        ? 'DF'
        : [7, 9, 10, 11].includes(Number(p.shirtNumber))
          ? 'FW'
          : 'MF'
  const remaining = [...selected].sort(
    (a, b) => Number(preference(b) === 'GK') - Number(preference(a) === 'GK'),
  )
  for (const slot of slots) {
    if (!remaining.length) break
    const preferred = remaining.findIndex((p) => preference(p) === slot.label)
    slot.playerId = remaining.splice(preferred < 0 ? 0 : preferred, 1)[0]!.id
  }
  const assigned = new Set(slots.flatMap((slot) => (slot.playerId ? [slot.playerId] : [])))
  return {
    formation: shape.join('-'),
    format: 8 as const,
    slots,
    benchPlayerIds: players.filter((p) => !assigned.has(p.id)).map((p) => p.id),
  }
}

async function syncStarterLineups(
  workspace: ReportWorkspace,
  tournamentId: string,
  matchId: string,
  starters: { HOME: string[]; AWAY: string[] },
) {
  for (const side of ['HOME', 'AWAY'] as const) {
    const ids = starters[side]
    if (!ids.length) continue
    const team = side === 'HOME' ? workspace.homeTeam : workspace.awayTeam
    if (!team.id) continue
    try {
      const plans = await lineupPlanRepository.list(team.id)
      const payload = buildStarterLineupPayload(team.players, ids, team.id)
      if (ids.length === 8 && team.rosterSnapshotId) {
        const existing = plans.items.find(
          (item) => item.kind === 'MATCH_LINEUP' && item.matchId === matchId,
        )
        const saved = await lineupPlanRepository.save(
          team.id,
          {
            ...(existing ? { planId: existing.id } : {}),
            name: existing?.name || '比赛日首发阵容',
            kind: 'MATCH_LINEUP',
            expectedVersion: existing?.version ?? 0,
            tournamentId,
            matchId,
            rosterSnapshotId: team.rosterSnapshotId,
            payload,
          },
          createClientActionId('lineup'),
        )
        await lineupPlanRepository.publish(
          team.id,
          saved.id,
          'CONFIRM',
          saved.version,
          createClientActionId('lineup'),
        )
      } else if (!plans.items.some((item) => item.isDefault)) {
        const name = '录入勾选首发（站位暂定）'
        const existing = plans.items.find((item) => item.kind === 'TACTIC' && item.name === name)
        const saved = await lineupPlanRepository.save(
          team.id,
          {
            ...(existing ? { planId: existing.id } : {}),
            name,
            kind: 'TACTIC',
            expectedVersion: existing?.version ?? 0,
            tournamentId: null,
            matchId: null,
            rosterSnapshotId: null,
            payload,
          },
          createClientActionId('lineup'),
        )
        if (ids.length === 8) {
          await lineupPlanRepository.publish(
            team.id,
            saved.id,
            'DEFAULT',
            saved.version,
            createClientActionId('lineup'),
          )
        }
      }
    } catch {
      // Non-blocking: reporters without team captain/admin lineup access still keep saved match reports.
    }
  }
}

const labels = {
  GOAL: '进球',
  OWN_GOAL: '乌龙球',
  YELLOW_CARD: '黄牌',
  RED_CARD: '红牌',
  SUBSTITUTION: '换人',
}

type OfficialSlotDraft = {
  studentRecordId: string | null
  displayName: string
  meta?: string
  warn?: string
}
type OfficialSlotMap = Partial<Record<OfficialRole, OfficialSlotDraft>>

function slotsToMap(items: MatchOfficialSlot[]): OfficialSlotMap {
  const map: OfficialSlotMap = {}
  for (const item of items) {
    const meta = [item.collegeName, item.studentNumberMasked].filter(Boolean).join(' · ')
    map[item.role] = {
      studentRecordId: item.studentRecordId,
      displayName: item.displayName,
      ...(meta ? { meta } : {}),
    }
  }
  return map
}

function hasDuplicateOfficial(slots: OfficialSlotMap): boolean {
  const studentIds = new Set<string>()
  const names = new Set<string>()
  for (const role of OFFICIAL_ROLE_ORDER) {
    const slot = slots[role]
    if (!slot) continue
    if (slot.studentRecordId) {
      if (studentIds.has(slot.studentRecordId)) return true
      studentIds.add(slot.studentRecordId)
    } else {
      const key = slot.displayName.trim().toLowerCase()
      if (!key) continue
      if (names.has(key)) return true
      names.add(key)
    }
  }
  return false
}

function NumericComboInput({
  id,
  value,
  maxLength,
  maxNumber,
  placeholder,
  disabled = false,
  allowClear = true,
  onChange,
}: {
  id: string
  value: string
  maxLength: number
  maxNumber: number
  placeholder: string
  disabled?: boolean
  allowClear?: boolean
  onChange: (next: string) => void
}) {
  const options = useMemo(() => {
    const items = Array.from({ length: maxNumber + 1 }, (_, i) => String(i))
    if (allowClear) items.push('清空')
    return items
  }, [maxNumber, allowClear])
  const pickerIndex =
    value !== '' && /^\d+$/.test(value) ? Math.min(maxNumber, Math.max(0, Number(value))) : 0
  return (
    <View className="native-num-combo">
      <Input
        id={id}
        className="native-num-combo__input"
        type="number"
        adjustPosition={false}
        alwaysEmbed
        maxlength={maxLength}
        placeholder={placeholder}
        placeholderStyle="font-size:23rpx;color:#8c9a8d;"
        value={value}
        disabled={disabled}
        onFocus={() => Taro.eventCenter?.trigger(DIALOG_FOCUS_EVENT, id)}
        onBlur={() => reportDialogInputBlur()}
        onInput={(e) => onChange(e.detail.value.replace(/\D/g, '').slice(0, maxLength))}
      />
      <Picker
        className="native-num-combo__picker"
        mode="selector"
        range={options}
        value={pickerIndex}
        disabled={disabled}
        onChange={(e) => {
          const chosen = options[Number(e.detail.value)]
          if (chosen === undefined) return
          onChange(chosen === '清空' ? '' : chosen)
        }}
      >
        <View className="native-num-combo__trigger" aria-label={`选择${placeholder}`}>
          <View className="native-select__chevron" />
        </View>
      </Picker>
    </View>
  )
}

type Draft = { baseVersion: number; fields: ReportFields; pending: WriteMatchReportDto | null }
function initial(match: MatchExperienceResponse, ws: ReportWorkspace): ReportFields {
  const f = ws.latest?.fields
  const liveGoals = match.events.filter((event) => event.description === '现场统计')
  const sourceEvents = f ? liveGoals : match.events
  const projected = sourceEvents
    .filter((e) => e.type in labels)
    .map((e) => ({
      clientEventId: e.id,
      kind: e.type as ReportEvent['kind'],
      side: (e.team.id === match.homeTeam?.id ? 'HOME' : 'AWAY') as ReportEvent['side'],
      minute: String(e.minute),
      addedMinute: e.stoppageMinute === null ? '' : String(e.stoppageMinute),
      playerId: e.player?.id || '',
      relatedPlayerId: e.relatedPlayer?.id || '',
    }))
  const liveScoreKnown = !ws.latest || ws.latest.status === 'CONFIRMED'
  const homeScore = ws.officialResult.homeScore ?? match.homeScore
  const awayScore = ws.officialResult.awayScore ?? match.awayScore
  const fields: ReportFields = {
    homeScore: liveScoreKnown && homeScore !== null ? String(homeScore) : (f?.homeScore ?? ''),
    awayScore: liveScoreKnown && awayScore !== null ? String(awayScore) : (f?.awayScore ?? ''),
    homePenaltyScore:
      f?.homePenaltyScore ??
      (match.homePenaltyScore === null ? '' : String(match.homePenaltyScore)),
    awayPenaltyScore:
      f?.awayPenaltyScore ??
      (match.awayPenaltyScore === null ? '' : String(match.awayPenaltyScore)),
    outcome: f?.outcome || 'FINISHED',
    notes: f?.notes || '',
    events: [
      ...projected,
      ...(f?.events.filter(
        (event) => !projected.some((row) => row.clientEventId === event.clientEventId),
      ) ?? []),
    ],
  }
  return resizeGoals(
    resizeGoals(fields, 'HOME', fields.homeScore, reportId),
    'AWAY',
    fields.awayScore,
    reportId,
  )
}

export function NativeMatchReportDialog({
  matchId,
  match: initialMatch,
  onClose,
  onSaved,
  guideWorkspace,
  onGuideSave,
}: {
  matchId: string
  match?: MatchExperienceResponse | undefined
  onClose: () => void
  onSaved?: (() => void) | undefined
  guideWorkspace?: ReportWorkspace | undefined
  onGuideSave?:
    | ((
        action: WriteMatchReportDto['action'],
        fields: ReportFields,
        starters: { HOME: string[]; AWAY: string[] },
      ) => void)
    | undefined
}) {
  const isGuide = Boolean(guideWorkspace && onGuideSave)
  const [match, setMatch] = useState<MatchExperienceResponse | null>(null),
    [workspace, setWorkspace] = useState<ReportWorkspace | null>(null),
    [fields, setFields] = useState<ReportFields | null>(null),
    [busy, setBusy] = useState(!isGuide),
    [error, setError] = useState(''),
    [reason, setReason] = useState(''),
    [waiting, setWaiting] = useState(false),
    [dirty, setDirty] = useState(false),
    [staleDraft, setStaleDraft] = useState(false),
    [startersOpen, setStartersOpen] = useState(false),
    [startersTouched, setStartersTouched] = useState(false),
    [starters, setStarters] = useState<{ HOME: string[]; AWAY: string[] }>({
      HOME: [],
      AWAY: [],
    }),
    [defaultStarters, setDefaultStarters] = useState<{ HOME: string[]; AWAY: string[] }>({
      HOME: [],
      AWAY: [],
    }),
    [officialsOpen, setOfficialsOpen] = useState(false),
    [officialsTouched, setOfficialsTouched] = useState(false),
    [canEditOfficials, setCanEditOfficials] = useState(false),
    [officialSlots, setOfficialSlots] = useState<OfficialSlotMap>({}),
    [scheduledSlots, setScheduledSlots] = useState<OfficialSlotMap>({}),
    [pickingRole, setPickingRole] = useState<OfficialRole | null>(null),
    [candidateQuery, setCandidateQuery] = useState(''),
    [candidates, setCandidates] = useState<MatchOfficialCandidate[]>([]),
    [candidateLoading, setCandidateLoading] = useState(false),
    [manualOfficialName, setManualOfficialName] = useState(''),
    [aiUncertainItems, setAiUncertainItems] = useState<string[]>([])
  const penaltyState = fields
    ? penaltyFieldState(Boolean(workspace?.isKnockout), fields)
    : 'neutral'
  const lock = useRef(false),
    pending = useRef<WriteMatchReportDto | null>(null)
  const user = readSession()?.user,
    key =
      !isGuide && user
        ? `xiaoqiu.report.native-draft.v1:${user.organizationId}:${user.id}:${matchId}`
        : ''
  const store = (
    f: ReportFields,
    command: WriteMatchReportDto | null = null,
    version = workspace?.reportVersion || 0,
  ) => {
    if (key)
      Taro.setStorageSync(key, {
        baseVersion: version,
        fields: f,
        pending: command,
      } satisfies Draft)
  }
  const load = async (clear = false) => {
    const confirmedSide = (
      matchSource: MatchExperienceResponse,
      teamId: string,
      rosterIds: Set<string>,
    ) => {
      const lineup = matchSource.lineups.find((l) => l.team.id === teamId)
      if (!lineup || lineup.lineupSource === 'TEAM_DEFAULT') return []
      return lineup.players
        .filter((p) => p.starter && rosterIds.has(p.id))
        .map((p) => p.id)
        .slice(0, 8)
    }
    const defaultSide = (
      matchSource: MatchExperienceResponse,
      teamId: string,
      rosterIds: Set<string>,
    ) => {
      const lineup = matchSource.lineups.find((l) => l.team.id === teamId)
      if (!lineup || lineup.lineupSource !== 'TEAM_DEFAULT') return []
      return lineup.players
        .filter((p) => p.starter && rosterIds.has(p.id))
        .map((p) => p.id)
        .slice(0, 8)
    }
    if (isGuide && guideWorkspace && initialMatch) {
      setMatch(initialMatch)
      setWorkspace(guideWorkspace)
      const homeIds = new Set(guideWorkspace.homeTeam.players.map((p) => p.id))
      const awayIds = new Set(guideWorkspace.awayTeam.players.map((p) => p.id))
      setStarters({
        HOME: confirmedSide(initialMatch, guideWorkspace.homeTeam.id, homeIds),
        AWAY: confirmedSide(initialMatch, guideWorkspace.awayTeam.id, awayIds),
      })
      setDefaultStarters({
        HOME: defaultSide(initialMatch, guideWorkspace.homeTeam.id, homeIds),
        AWAY: defaultSide(initialMatch, guideWorkspace.awayTeam.id, awayIds),
      })
      setFields(initial(initialMatch, guideWorkspace))
      setError('')
      setBusy(false)
      setDirty(false)
      return
    }
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setFields(null)
    pending.current = null
    setWaiting(false)
    setDirty(false)
    setStaleDraft(false)
    setStartersOpen(false)
    setStartersTouched(false)
    setOfficialsOpen(false)
    setOfficialsTouched(false)
    setCanEditOfficials(false)
    setOfficialSlots({})
    setScheduledSlots({})
    setPickingRole(null)
    setCandidateQuery('')
    setCandidates([])
    setManualOfficialName('')
    setAiUncertainItems([])
    try {
      const [matchData, loadedWs, officialsWs] = await Promise.all([
        initialMatch ? Promise.resolve(initialMatch) : productRepository.getMatch(matchId, true),
        nativeReportApi.load(matchId),
        refereeApi.loadMatchWorkspace(matchId).catch(() => null),
      ])
      if (officialsWs) {
        setCanEditOfficials(officialsWs.canEditSigned)
        setOfficialSlots(slotsToMap(officialsWs.signed))
        setScheduledSlots(slotsToMap(officialsWs.scheduled))
      }
      setMatch(matchData)
      let ws = loadedWs
      setWorkspace(ws)
      const homeIds = new Set(ws.homeTeam.players.map((p) => p.id))
      const awayIds = new Set(ws.awayTeam.players.map((p) => p.id))
      setStarters({
        HOME: confirmedSide(matchData, ws.homeTeam.id, homeIds),
        AWAY: confirmedSide(matchData, ws.awayTeam.id, awayIds),
      })
      setDefaultStarters({
        HOME: defaultSide(matchData, ws.homeTeam.id, homeIds),
        AWAY: defaultSide(matchData, ws.awayTeam.id, awayIds),
      })
      let draft: Draft | undefined = key ? Taro.getStorageSync<Draft>(key) : undefined
      if (clear) {
        if (key) Taro.removeStorageSync(key)
        draft = undefined
      }
      if (draft?.pending) {
        pending.current = draft.pending
        setFields(draft.fields)
        setWaiting(true)
        return
      }
      if (!ws.inline?.canStart) {
        setError(
          ws.inline?.changeRequested
            ? '修改申请已提交，正在等待赛事管理员审核解锁'
            : ws.blockingReasons?.[0] || '本场记录已锁定，请按原流程申请修改',
        )
        return
      }
      if (draft && draft.baseVersion !== ws.reportVersion) {
        setStaleDraft(true)
        setError('云端记录已更新，本机草稿已保留。可核对后读取云端版本。')
        return
      }
      ws = await nativeReportApi.begin(matchId)
      if (!ws.editorToken) throw Error('未取得编辑凭据，请重试')
      setWorkspace(ws)
      const next = draft?.fields || initial(matchData, ws)
      setFields(next)
      store(next, null, ws.reportVersion || 0)
    } catch (e) {
      setError(e instanceof Error ? e.message : '读取录入信息失败')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    void loadRef.current()
  }, [matchId, isGuide])
  useEffect(() => {
    if (!pickingRole || isGuide) return
    let cancelled = false
    setCandidateLoading(true)
    const timer = setTimeout(
      () => {
        void refereeApi
          .searchCandidates(matchId, candidateQuery)
          .then((res) => {
            if (!cancelled) setCandidates(res.items || [])
          })
          .catch(() => {
            if (!cancelled) setCandidates([])
          })
          .finally(() => {
            if (!cancelled) setCandidateLoading(false)
          })
      },
      candidateQuery.trim() ? 220 : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [pickingRole, candidateQuery, matchId, isGuide])
  const assignOfficial = (role: OfficialRole, draft: OfficialSlotDraft | null) => {
    if (draft) {
      const dup = OFFICIAL_ROLE_ORDER.some((other) => {
        if (other === role) return false
        const item = officialSlots[other]
        if (!item) return false
        if (draft.studentRecordId && item.studentRecordId) {
          return item.studentRecordId === draft.studentRecordId
        }
        if (!draft.studentRecordId && !item.studentRecordId) {
          return item.displayName.trim().toLowerCase() === draft.displayName.trim().toLowerCase()
        }
        return false
      })
      if (dup) {
        void Taro.showToast({ title: '同一名裁判不能兼任本场两个岗位', icon: 'none' })
        return
      }
    }
    setOfficialsTouched(true)
    setDirty(true)
    setOfficialSlots((prev) => {
      const next = { ...prev }
      if (draft) next[role] = draft
      else delete next[role]
      return next
    })
    setPickingRole(null)
    setCandidateQuery('')
    setManualOfficialName('')
  }
  const filledOfficialCount = OFFICIAL_ROLE_ORDER.filter((role) => Boolean(officialSlots[role])).length
  const scheduledOfficialCount = OFFICIAL_ROLE_ORDER.filter((role) => Boolean(scheduledSlots[role])).length
  const edit = (next: ReportFields) => {
    if (lock.current || pending.current) return
    try {
      if (!isGuide) store(next)
      setFields(next)
      setDirty(true)
      setError('')
    } catch {
      setError('本机草稿暂时无法保存，请稍后重试')
    }
  }
  const patch = (event: ReportEvent, value: Partial<ReportEvent>) =>
    fields &&
    edit({
      ...fields,
      events: fields.events.map((e) =>
        e.clientEventId === event.clientEventId ? { ...e, ...value } : e,
      ),
    })
  const save = async (action: WriteMatchReportDto['action']) => {
    if (!fields || !workspace || !match || lock.current) return
    if (!pending.current && (fields.homeScore === '' || fields.awayScore === '')) {
      setError('请填写双方比分')
      return
    }
    if (!pending.current && action === 'CONFIRM_SCORE' && penaltyState !== 'neutral') {
      if (penaltyState === 'required') {
        setError('淘汰赛常规时间平局，请填写双方点球大战比分')
        return
      }
      if (penaltyState === 'tied') {
        setError('点球大战比分不能相同，请填写决出胜负的点球结果')
        return
      }
    }
    if (!pending.current && officialsTouched && hasDuplicateOfficial(officialSlots)) {
      setOfficialsOpen(true)
      setError('同一名裁判不能兼任本场两个岗位，请核对裁判员录入')
      return
    }
    if (isGuide && onGuideSave) {
      setDirty(false)
      onGuideSave(action, fields, starters)
      onClose()
      return
    }
    const command = pending.current || {
      clientActionId: reportId(),
      action,
      expectedVersion: workspace.reportVersion || 0,
      ...(workspace.editorToken ? { editorToken: workspace.editorToken } : {}),
      reason: '信息管理员录入比赛信息',
      fields,
      homeRosterSnapshotId: workspace.homeTeam.rosterSnapshotId!,
      awayRosterSnapshotId: workspace.awayTeam.rosterSnapshotId!,
      ruleVersionId: workspace.ruleVersionId!,
    }
    if (command.action !== action) return
    lock.current = true
    setBusy(true)
    setError('')
    pending.current = command
    setWaiting(true)
    try {
      store(fields, command)
      await nativeReportApi.save(matchId, command)
      if (startersTouched && (starters.HOME.length > 0 || starters.AWAY.length > 0)) {
        await syncStarterLineups(workspace, match.tournamentId, matchId, starters)
      }
      let officialsWarning = ''
      if (officialsTouched && canEditOfficials) {
        try {
          await refereeApi.saveMatchOfficials(matchId, {
            assignment: 'SIGNED',
            officials: OFFICIAL_ROLE_ORDER.flatMap((role) => {
              const slot = officialSlots[role]
              if (!slot) return []
              return [
                {
                  role,
                  studentRecordId: slot.studentRecordId,
                  displayName: slot.displayName,
                },
              ]
            }),
            reason: '信息管理员同步录入执裁裁判',
          })
        } catch {
          officialsWarning = '赛果已保存，但裁判员同步失败，请重新进入补充'
        }
      }
      Taro.eventCenter.trigger(nativeMatchReportChanged)
      pending.current = null
      setWaiting(false)
      setDirty(false)
      if (key) Taro.removeStorageSync(key)
      void Taro.showToast({
        title:
          officialsWarning ||
          (action === 'SAVE_LIVE' || action === 'SAVE_SCORE' ? '信息已暂存' : '赛果已确认'),
        icon: 'none',
      })
      onSaved?.()
      onClose()
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      if (status && status < 500) {
        pending.current = null
        setWaiting(false)
        store(fields)
      }
      setError(e instanceof Error ? e.message : '保存结果未确认，请重试原操作')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const replace = async () => {
    if (
      (
        await Taro.showModal({
          title: '读取云端版本',
          content: '将使用云端版本替换这场比赛的本机草稿，继续吗？',
          confirmText: '读取云端',
          cancelText: '保留草稿',
        })
      ).confirm
    )
      await load(true)
  }
  const footer = fields ? (
    waiting && pending.current ? (
      <Button
        className="native-button native-button--primary"
        disabled={busy}
        onClick={() => pending.current && void save(pending.current.action)}
      >
        重试原保存
      </Button>
    ) : (
      <View className="native-report-page__footer-actions">
        {workspace?.officialResult.status !== 'FINISHED' && (
          <Button
            className="native-button"
            disabled={busy || workspace?.officialResult.status === 'FINISHED'}
            onClick={() => void save('SAVE_LIVE')}
          >
            比赛中 · 暂存信息
          </Button>
        )}
        <Button
          className="native-button native-button--primary"
          disabled={busy}
          {...(isGuide ? { id: 'guide-confirm-result' } : {})}
          onClick={() => void save('CONFIRM_SCORE')}
        >
          已完赛 · 确认赛果
        </Button>
      </View>
    )
  ) : undefined
  return (
    <NativeDialog
      title="录入比赛信息"
      className="native-report-dialog"
      compact={false}
      busy={busy}
      unsavedChanges={!isGuide && dirty}
      onClose={onClose}
      footer={footer}
    >
      {!workspace && !error && busy && <DataState kind="loading" title="正在读取录入信息" />}
      {error && <Text className="native-error">{error}</Text>}
      {!fields && error && (
        <Button
          className="native-button native-report-appeal"
          onClick={() => {
            void openOfficialAppeal()
          }}
        >
          申诉 / 联系官方纠错
        </Button>
      )}
      {!fields && staleDraft && (
        <Button className="native-button" disabled={busy} onClick={() => void replace()}>
          读取云端版本
        </Button>
      )}
      {!fields &&
        workspace?.inline?.editor &&
        workspace.inline.completed &&
        (workspace.inline.changeRequested ? (
          <Text className="native-note">
            已提交修改申请，等待赛事管理员审核解锁后即可重新编辑。
          </Text>
        ) : (
          <>
            <Input
              id="report-change-reason"
              className="native-field"
              adjustPosition={false}
              alwaysEmbed
              placeholder="修改原因"
              value={reason}
              maxlength={240}
              onFocus={() => Taro.eventCenter?.trigger(DIALOG_FOCUS_EVENT, 'report-change-reason')}
              onBlur={() => reportDialogInputBlur()}
              onInput={(e) => setReason(e.detail.value)}
            />
            <Button
              className="native-button"
              disabled={busy || reason.trim().length < 2}
              onClick={() => {
                setBusy(true)
                void nativeReportApi
                  .requestChange(matchId, reason.trim())
                  .then((ws) => {
                    setWorkspace(ws)
                    setError('修改申请已提交')
                  })
                  .catch((e) => setError(e.message))
                  .finally(() => setBusy(false))
              }}
            >
              申请修改
            </Button>
          </>
        ))}
      {fields && workspace && (
        <View className="native-report-form">
          <View className="native-report-score-row">
            {(['HOME', 'AWAY'] as const).map((side) => (
              <Fragment key={side}>
                <Text
                  className={`native-report-score-name native-report-score-${side.toLowerCase()}`}
                >
                  {side === 'HOME' ? workspace.homeTeam.name : workspace.awayTeam.name}
                </Text>
                <View
                  className={`native-report-score-slot native-report-score-${side.toLowerCase()}`}
                >
                  <NativeScoreWheel
                    value={side === 'HOME' ? fields.homeScore : fields.awayScore}
                    label={`${(side === 'HOME' ? workspace.homeTeam : workspace.awayTeam).name}比分`}
                    allowEmpty
                    disabled={busy || waiting}
                    onChange={(next) => edit(resizeGoals(fields, side, next, reportId))}
                  />
                </View>
              </Fragment>
            ))}
            <Text className="native-score-colon native-report-score-separator">:</Text>
          </View>
          {workspace.isKnockout && (
            <>
              <Text className="native-report-penalty-label">点球大战（选填）</Text>
              <View className={`native-report-penalty native-report-penalty--${penaltyState}`}>
                {(['HOME', 'AWAY'] as const).map((side) => (
                  <View
                    className={`native-report-score-slot native-report-score-${side.toLowerCase()}`}
                    key={side}
                  >
                    <NativeScoreWheel
                      value={side === 'HOME' ? fields.homePenaltyScore : fields.awayPenaltyScore}
                      label={`${(side === 'HOME' ? workspace.homeTeam : workspace.awayTeam).name}点球`}
                      allowEmpty
                      disabled={busy || waiting}
                      onChange={(next) =>
                        edit({
                          ...fields,
                          [side === 'HOME' ? 'homePenaltyScore' : 'awayPenaltyScore']: next,
                        })
                      }
                    />
                  </View>
                ))}
                <Text className="native-score-colon native-report-score-separator">:</Text>
              </View>
              {penaltyState === 'required' && (
                <Text className="native-report-penalty-hint">
                  淘汰赛常规时间战平，确认赛果需填写决出胜负的点球比分
                </Text>
              )}
              {penaltyState === 'tied' && (
                <Text className="native-report-penalty-hint">
                  点球大战比分不能相同，请填写决出胜负的点球结果
                </Text>
              )}
              {penaltyState !== 'neutral' &&
                (() => {
                  const rounds = effectivePenaltyRounds(fields)
                  const kicks = fields.penaltyKicks ?? []
                  return (
                    <View className="native-report-shootout">
                      <View className="native-report-shootout__head">
                        <Text className="native-report-shootout__title">
                          点球逐轮（点击记录进/失）
                        </Text>
                        <View className="native-report-shootout__round-btns">
                          {rounds > 5 && (
                            <Button
                              className="native-button native-report-shootout__round-btn"
                              disabled={busy || waiting}
                              onClick={() => edit(resizePenaltyRounds(fields, rounds - 1))}
                            >
                              - 减一轮
                            </Button>
                          )}
                          {rounds < 30 && (
                            <Button
                              className="native-button native-report-shootout__round-btn"
                              disabled={busy || waiting}
                              onClick={() => edit(resizePenaltyRounds(fields, rounds + 1))}
                            >
                              + 加一轮
                            </Button>
                          )}
                        </View>
                      </View>
                      <View className="native-report-shootout__grid">
                        {(['HOME', 'AWAY'] as const).map((side) => {
                          const team = side === 'HOME' ? workspace.homeTeam : workspace.awayTeam
                          const takerOptions = [
                            '未选球员',
                            ...team.players.map(
                              (p) => `${p.shirtNumber || '—'} · ${p.displayName}`,
                            ),
                          ]
                          return (
                            <View className="native-report-shootout__row" key={side}>
                              <Text className="native-report-shootout__side">
                                {team.name.slice(0, 3)}
                              </Text>
                              <View className="native-report-shootout__balls">
                                {Array.from({ length: rounds }, (_, idx) => {
                                  const round = idx + 1
                                  const kick = kicks.find(
                                    (k) => k.round === round && k.side === side,
                                  )
                                  const playerIndex = kick?.playerId
                                    ? team.players.findIndex((p) => p.id === kick.playerId) + 1
                                    : 0
                                  const playerObj = kick?.playerId
                                    ? team.players.find((p) => p.id === kick.playerId)
                                    : undefined
                                  return (
                                    <View className="native-report-shootout__cell" key={round}>
                                      <Button
                                        className={`native-button native-report-shootout__ball${
                                          kick?.outcome === 'SCORED'
                                            ? ' is-scored'
                                            : kick?.outcome === 'MISSED'
                                              ? ' is-missed'
                                              : ''
                                        }`}
                                        disabled={busy || waiting}
                                        onClick={() => edit(togglePenaltyKick(fields, round, side))}
                                      >
                                        {kick?.outcome === 'SCORED'
                                          ? '✓'
                                          : kick?.outcome === 'MISSED'
                                            ? '×'
                                            : `${round}`}
                                      </Button>
                                      <Picker
                                        mode="selector"
                                        range={takerOptions}
                                        value={playerIndex}
                                        disabled={busy || waiting}
                                        onChange={(event) => {
                                          const chosen =
                                            team.players[Number(event.detail.value) - 1]
                                          edit(
                                            setPenaltyKickPlayer(
                                              fields,
                                              round,
                                              side,
                                              chosen?.id ?? '',
                                            ),
                                          )
                                        }}
                                      >
                                        <Text className="native-report-shootout__taker">
                                          {playerObj
                                            ? `${playerObj.shirtNumber || ''} ${playerObj.displayName}`.trim()
                                            : `第${round}轮`}
                                        </Text>
                                      </Picker>
                                    </View>
                                  )
                                })}
                              </View>
                            </View>
                          )
                        })}
                      </View>
                    </View>
                  )
                })()}
            </>
          )}
          <View className={`native-report-starters${startersOpen ? ' is-open' : ''}`}>
            <Button
              className="native-report-starters__toggle"
              disabled={busy || waiting}
              onClick={() => setStartersOpen((value) => !value)}
            >
              <Text className="native-report-starters__toggle-text">
                {`首发名单勾选（选填 · 主 ${starters.HOME.length}/8 · 客 ${starters.AWAY.length}/8）`}
              </Text>
              <View className={`native-select__chevron${startersOpen ? ' is-open' : ''}`} />
            </Button>
            {startersOpen && (
              <>
                {(['HOME', 'AWAY'] as const).map((side) => {
                  const team = side === 'HOME' ? workspace.homeTeam : workspace.awayTeam
                  const selectedIds = starters[side]
                  const presetIds = defaultStarters[side]
                  return (
                    <View className="native-report-starters__team" key={side}>
                      <View className="native-report-starters__team-head">
                        <Text className="native-report-starters__team-title">
                          {team.name}（已选 {selectedIds.length}/8 人）
                        </Text>
                        {presetIds.length > 0 && selectedIds.length === 0 && (
                          <Button
                            className="native-button native-report-starters__preset"
                            disabled={busy || waiting}
                            onClick={() => {
                              setStartersTouched(true)
                              setDirty(true)
                              setStarters((prev) => ({
                                ...prev,
                                [side]: presetIds.slice(0, 8),
                              }))
                            }}
                          >
                            带入常用首发
                          </Button>
                        )}
                      </View>
                      <View className="native-report-starters__chips">
                        {team.players.map((player) => {
                          const picked = selectedIds.includes(player.id)
                          return (
                            <Button
                              key={player.id}
                              className={`native-button native-report-starter-chip${picked ? ' is-selected' : ''}`}
                              disabled={busy || waiting}
                              onClick={() => {
                                if (!picked && selectedIds.length >= 8) {
                                  void Taro.showToast({
                                    title: '每队首发最多勾选8人',
                                    icon: 'none',
                                  })
                                  return
                                }
                                setStartersTouched(true)
                                setDirty(true)
                                setStarters((prev) => ({
                                  ...prev,
                                  [side]: picked
                                    ? prev[side].filter((id) => id !== player.id)
                                    : [...prev[side], player.id],
                                }))
                              }}
                            >
                              {`${player.shirtNumber || '—'} · ${player.displayName}`}
                            </Button>
                          )
                        })}
                      </View>
                    </View>
                  )
                })}
              </>
            )}
          </View>
          {!isGuide && (canEditOfficials || filledOfficialCount > 0) && (
            <View className={`native-report-starters${officialsOpen ? ' is-open' : ''}`}>
              <Button
                className="native-report-starters__toggle"
                disabled={busy || waiting}
                onClick={() => setOfficialsOpen((value) => !value)}
              >
                <Text className="native-report-starters__toggle-text">
                  {`裁判员录入（选填 · 已填 ${filledOfficialCount}/4）`}
                </Text>
                <View className={`native-select__chevron${officialsOpen ? ' is-open' : ''}`} />
              </Button>
              {officialsOpen && (
                <View className="native-report-officials">
                  {canEditOfficials && scheduledOfficialCount > 0 && filledOfficialCount === 0 && (
                    <View className="native-report-officials__bar">
                      <Text className="native-report-officials__hint">
                        本场已有赛前排班（{scheduledOfficialCount} 人）
                      </Text>
                      <Button
                        className="native-button native-report-starters__preset"
                        disabled={busy || waiting}
                        onClick={() => {
                          setOfficialsTouched(true)
                          setDirty(true)
                          setOfficialSlots({ ...scheduledSlots })
                        }}
                      >
                        带入赛前排班
                      </Button>
                    </View>
                  )}
                  {OFFICIAL_ROLE_ORDER.map((role) => {
                    const slot = officialSlots[role]
                    const picking = pickingRole === role
                    return (
                      <View className="native-report-official-slot" key={role}>
                        <View className="native-report-official-slot__head">
                          <View className="native-report-official-slot__info">
                            <Text className="native-report-official-slot__role">
                              {officialRoleLabels[role] || role}
                            </Text>
                            <Text className="native-report-official-slot__name">
                              {slot ? slot.displayName : '未录入'}
                            </Text>
                            {slot?.meta && (
                              <Text className="native-report-official-slot__meta">{slot.meta}</Text>
                            )}
                            {slot?.warn && (
                              <Text className="native-report-official-slot__warn">{slot.warn}</Text>
                            )}
                          </View>
                          {canEditOfficials && (
                            <View className="native-report-official-slot__actions">
                              <Button
                                className="native-button native-report-official-slot__btn"
                                disabled={busy || waiting}
                                onClick={() => {
                                  setPickingRole(picking ? null : role)
                                  setCandidateQuery('')
                                  setManualOfficialName(
                                    !picking && slot && !slot.studentRecordId
                                      ? slot.displayName
                                      : '',
                                  )
                                }}
                              >
                                {picking ? '收起' : slot ? '更换' : '选择'}
                              </Button>
                              {slot && (
                                <Button
                                  className="native-button native-report-official-slot__btn is-clear"
                                  disabled={busy || waiting}
                                  onClick={() => assignOfficial(role, null)}
                                >
                                  清除
                                </Button>
                              )}
                            </View>
                          )}
                        </View>
                        {picking && (
                          <View className="native-report-official-picker">
                            <Input
                              id={`report-official-q-${role}`}
                              className="native-field native-report-official-picker__input"
                              adjustPosition={false}
                              alwaysEmbed
                              placeholder="搜索姓名 / 学院 / 学号后几位"
                              value={candidateQuery}
                              maxlength={32}
                              onFocus={() =>
                                Taro.eventCenter?.trigger(
                                  DIALOG_FOCUS_EVENT,
                                  `report-official-q-${role}`,
                                )
                              }
                              onBlur={() => reportDialogInputBlur()}
                              onInput={(e) => setCandidateQuery(e.detail.value)}
                            />
                            {candidateLoading && (
                              <Text className="native-report-officials__hint">正在查询裁判库…</Text>
                            )}
                            {!candidateLoading && candidates.length === 0 && (
                              <Text className="native-report-officials__hint">
                                未查到匹配学生，可在下方直接填写校外裁判姓名
                              </Text>
                            )}
                            {candidates.length > 0 && (
                              <View className="native-report-official-picker__list">
                                {candidates.map((cand) => (
                                  <Button
                                    key={cand.studentRecordId}
                                    className="native-button native-report-official-picker__item"
                                    onClick={() =>
                                      assignOfficial(role, {
                                        studentRecordId: cand.studentRecordId,
                                        displayName: cand.realName,
                                        meta: [cand.collegeName, cand.studentNumberMasked]
                                          .filter(Boolean)
                                          .join(' · '),
                                      })
                                    }
                                  >
                                    <Text className="native-report-official-picker__name">
                                      {cand.realName}
                                    </Text>
                                    <Text className="native-report-official-picker__sub">
                                      {[
                                        cand.collegeName,
                                        cand.studentNumberMasked,
                                        cand.pastMatchesCount > 0
                                          ? `执裁${cand.pastMatchesCount}场`
                                          : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </Text>
                                  </Button>
                                ))}
                              </View>
                            )}
                            <View className="native-report-official-picker__manual">
                              <Input
                                id={`report-official-ext-${role}`}
                                className="native-field native-report-official-picker__manual-input"
                                adjustPosition={false}
                                alwaysEmbed
                                placeholder="校外/未建档裁判姓名"
                                value={manualOfficialName}
                                maxlength={24}
                                onFocus={() =>
                                  Taro.eventCenter?.trigger(
                                    DIALOG_FOCUS_EVENT,
                                    `report-official-ext-${role}`,
                                  )
                                }
                                onBlur={() => reportDialogInputBlur()}
                                onInput={(e) => setManualOfficialName(e.detail.value)}
                              />
                              <Button
                                className="native-button native-report-official-slot__btn"
                                disabled={!manualOfficialName.trim()}
                                onClick={() =>
                                  assignOfficial(role, {
                                    studentRecordId: null,
                                    displayName: manualOfficialName.trim(),
                                    meta: '校外 / 未关联学生库',
                                  })
                                }
                              >
                                填入
                              </Button>
                            </View>
                          </View>
                        )}
                      </View>
                    )
                  })}
                </View>
              )}
            </View>
          )}
          {aiUncertainItems.length > 0 && (
            <View className="native-report-ai-warn">
              <View className="native-report-ai-warn__head">
                <Text className="native-report-ai-warn__title">AI 识别核对提示</Text>
                <Text
                  className="native-report-ai-warn__dismiss"
                  onClick={() => setAiUncertainItems([])}
                >
                  知道了
                </Text>
              </View>
              {aiUncertainItems.map((item, idx) => (
                <Text className="native-report-ai-warn__item" key={`${idx}-${item}`}>
                  · {item}
                </Text>
              ))}
            </View>
          )}
          <Text className="native-report-events-label">比赛事件（选填）</Text>
          {fields.events.map((event, index) => {
            const team = event.side === 'HOME' ? workspace.homeTeam : workspace.awayTeam,
              players = team.players,
              relatedPlayers = players.filter((p) => p.id !== event.playerId),
              beneficiary =
                creditedSide(event) === 'HOME' ? workspace.homeTeam : workspace.awayTeam,
              isGoal = event.kind === 'GOAL' || event.kind === 'OWN_GOAL',
              ownGoalPlaceholder = `球员待确认（${team.name}乌龙，选填）`
            return (
              <View className="native-report-event" key={event.clientEventId}>
                <View className="native-report-event-heading">
                  <Text>
                    {beneficiary.name} · {labels[event.kind]} {index + 1}
                  </Text>
                  {isGoal ? (
                    <Picker
                      range={['进球', '乌龙球']}
                      value={event.kind === 'OWN_GOAL' ? 1 : 0}
                      disabled={busy || waiting}
                      onChange={(e) => {
                        const own = Number(e.detail.value) === 1,
                          credit = creditedSide(event)
                        patch(event, {
                          kind: own ? 'OWN_GOAL' : 'GOAL',
                          side: own ? (credit === 'HOME' ? 'AWAY' : 'HOME') : credit,
                          playerId: '',
                          relatedPlayerId: '',
                        })
                      }}
                    >
                      <View className="native-select">
                        <Text>{labels[event.kind]}</Text>
                        <View className="native-select__chevron" />
                      </View>
                    </Picker>
                  ) : (
                    <View className="native-report-event-actions">
                      <Picker
                        range={[workspace.homeTeam.name, workspace.awayTeam.name]}
                        value={event.side === 'AWAY' ? 1 : 0}
                        disabled={busy || waiting}
                        onChange={(e) =>
                          patch(event, {
                            side: Number(e.detail.value) === 1 ? 'AWAY' : 'HOME',
                            playerId: '',
                            relatedPlayerId: '',
                          })
                        }
                      >
                        <View className="native-select">
                          <Text>{team.name}</Text>
                          <View className="native-select__chevron" />
                        </View>
                      </Picker>
                      <Button
                        className="native-button native-report-remove"
                        disabled={busy || waiting}
                        onClick={() =>
                          edit({
                            ...fields,
                            events: fields.events.filter(
                              (e) => e.clientEventId !== event.clientEventId,
                            ),
                          })
                        }
                      >
                        删除
                      </Button>
                    </View>
                  )}
                </View>
                <View className="native-report-event-clock">
                  <NumericComboInput
                    id={`report-event-min-${event.clientEventId.replace(/[^a-zA-Z0-9_-]/g, '')}`}
                    value={event.minute}
                    maxLength={3}
                    maxNumber={120}
                    placeholder="分钟"
                    disabled={busy || waiting}
                    onChange={(next) => patch(event, { minute: next })}
                  />
                  <Text>+</Text>
                  <NumericComboInput
                    id={`report-event-add-${event.clientEventId.replace(/[^a-zA-Z0-9_-]/g, '')}`}
                    value={event.addedMinute}
                    maxLength={2}
                    maxNumber={30}
                    placeholder="补时"
                    disabled={busy || waiting}
                    onChange={(next) => patch(event, { addedMinute: next })}
                  />
                </View>
                <Picker
                  range={[
                    event.kind === 'OWN_GOAL'
                      ? ownGoalPlaceholder
                      : event.kind === 'SUBSTITUTION'
                        ? '选择换下球员'
                        : '选择球员',
                    ...players.map((p) => `${p.shirtNumber || '—'} · ${p.displayName}`),
                  ]}
                  value={Math.max(0, players.findIndex((p) => p.id === event.playerId) + 1)}
                  disabled={busy || waiting}
                  onChange={(e) => {
                    const id = players[Number(e.detail.value) - 1]?.id || ''
                    patch(event, {
                      playerId: id,
                      relatedPlayerId: event.relatedPlayerId === id ? '' : event.relatedPlayerId,
                    })
                  }}
                >
                  <View className="native-select">
                    <Text>
                      {players.find((p) => p.id === event.playerId)?.displayName ||
                        (event.kind === 'OWN_GOAL'
                          ? ownGoalPlaceholder
                          : event.kind === 'SUBSTITUTION'
                            ? '选择换下球员'
                            : '选择球员')}
                    </Text>
                    <View className="native-select__chevron" />
                  </View>
                </Picker>
                {(event.kind === 'GOAL' || event.kind === 'SUBSTITUTION') && (
                  <Picker
                    range={[
                      event.kind === 'GOAL' ? '助攻（选填）' : '选择换上球员',
                      ...relatedPlayers.map((p) => `${p.shirtNumber || '—'} · ${p.displayName}`),
                    ]}
                    value={Math.max(
                      0,
                      relatedPlayers.findIndex((p) => p.id === event.relatedPlayerId) + 1,
                    )}
                    disabled={busy || waiting}
                    onChange={(e) =>
                      patch(event, {
                        relatedPlayerId: relatedPlayers[Number(e.detail.value) - 1]?.id || '',
                      })
                    }
                  >
                    <View className="native-select">
                      <Text>
                        {relatedPlayers.find((p) => p.id === event.relatedPlayerId)?.displayName ||
                          (event.kind === 'GOAL' ? '助攻（选填）' : '选择换上球员')}
                      </Text>
                      <View className="native-select__chevron" />
                    </View>
                  </Picker>
                )}
              </View>
            )
          })}
          <View className="native-report-add-row">
            {(
              [
                ['YELLOW_CARD', '+ 黄牌'],
                ['RED_CARD', '+ 红牌'],
                ['SUBSTITUTION', '+ 换人'],
              ] as const
            ).map(([kind, text]) => (
              <Button
                key={kind}
                className="native-button native-report-add"
                disabled={busy || waiting || fields.events.length >= 500}
                onClick={() =>
                  edit({
                    ...fields,
                    events: [
                      ...fields.events,
                      {
                        clientEventId: reportId(),
                        kind,
                        side: 'HOME',
                        minute: '',
                        addedMinute: '',
                        playerId: '',
                        relatedPlayerId: '',
                      },
                    ],
                  })
                }
              >
                {text}
              </Button>
            ))}
          </View>
        </View>
      )}
      <NativeOfficialSheetSection
        matchId={matchId}
        guideMode={isGuide}
        onApplyAiResult={(ai) => {
          if (!fields) return
          edit(applyAiResultToFields(fields, ai, reportId))
          if (ai.homeStarters.length || ai.awayStarters.length) {
            setStartersTouched(true)
            setStarters((prev) => ({
              HOME: ai.homeStarters.length ? ai.homeStarters.slice(0, 8) : prev.HOME,
              AWAY: ai.awayStarters.length ? ai.awayStarters.slice(0, 8) : prev.AWAY,
            }))
          }
          if (ai.officials?.length) {
            setOfficialsTouched(true)
            setOfficialsOpen(true)
            setDirty(true)
            setOfficialSlots((prev) => {
              const next = { ...prev }
              for (const item of ai.officials!) {
                const name = (item.displayName || item.rawName || '').trim()
                if (!name) continue
                const warn = item.ambiguous
                  ? '同名待核对'
                  : item.confidence === 'LOW'
                    ? '字迹待核对'
                    : !item.studentRecordId
                      ? '未匹配学生库'
                      : undefined
                next[item.role] = {
                  studentRecordId: item.studentRecordId,
                  displayName: name,
                  ...(warn ? { warn } : {}),
                }
              }
              return next
            })
          }
          setAiUncertainItems((ai.uncertainItems || []).filter(Boolean))
        }}
      />
    </NativeDialog>
  )
}
