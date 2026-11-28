import { Button, Input, Picker, Text, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow } from '@tarojs/taro'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeDetailActiveContext } from '../native-navigation/detail-context.weapp'
import { useNativePanelVisible } from '../../components/native-navigation/panel-context.weapp'
import { leagueDate, leagueTime } from '../product/league-time'
import { readSession } from '../product/session'
import { productRepository } from '../product/product.repository'
import { nativeMatchReportChanged } from '../product/native-refresh.weapp'
import { matchClockRepository } from './clock.repository.weapp'
import { clockDigits, projectMatchClock, type MatchClockSnapshot } from './clock.logic.weapp'
import { isValidStreamUrl, normalizeStreamUrlInput, type MatchLivePhase } from './live-status.logic'

const phaseLabels: Record<string, string> = {
  PENDING: '待确认开赛',
  FIRST_HALF: '上半场',
  HALF_TIME: '中场剩余',
  SECOND_HALF: '下半场',
  PENALTY_SHOOTOUT: '点球大战',
  FINISHED: '比赛结束',
  UNAVAILABLE: '未开启计时',
}

const liveStageButtons: Array<{ phase: MatchLivePhase; label: string }> = [
  { phase: 'FIRST_HALF', label: '上半场' },
  { phase: 'HALF_TIME', label: '中场休息' },
  { phase: 'SECOND_HALF', label: '下半场' },
  { phase: 'PENALTY_SHOOTOUT', label: '点球大战' },
]

const pad2 = (n: number) => String(n).padStart(2, '0')

const actionId = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16)
    return (char === 'x' ? value : (value & 3) | 8).toString(16)
  })

const defaultGuideClockSnapshot = (): MatchClockSnapshot => {
  const nowIso = new Date().toISOString()
  return {
    serverNow: nowIso,
    scheduledStartAt: nowIso,
    autoStartsAt: null,
    startedAt: nowIso,
    startSource: 'MANUAL',
    phase: 'FIRST_HALF',
    livePhase: 'FIRST_HALF',
    livePhaseChangedAt: nowIso,
    liveStreamUrl: null,
    periodMinutes: 30,
    intervalMinutes: 10,
    periods: 2,
    elapsedSeconds: 320,
    phaseElapsedSeconds: 320,
    expectedEndAt: null,
    halfTimeStartsAt: null,
    secondHalfStartsAt: null,
    endedAt: null,
    canStart: false,
    canManageLive: true,
    canEditStream: true,
  }
}

export function NativeMatchClock({
  matchId,
  initial,
  allowStart = false,
  allowLiveControls = false,
  compact = false,
  controlButtonId,
  onDialogOpenChange,
  guideHandlers: propGuideHandlers,
  onChanged,
  openRequest,
  onOpenTechnical,
  beforeFinish,
  onFinished,
  timerOnly = false,
}: {
  matchId: string
  initial?: MatchClockSnapshot | null | undefined
  allowStart?: boolean
  allowLiveControls?: boolean
  compact?: boolean
  controlButtonId?: string | undefined
  onDialogOpenChange?: ((open: boolean) => void) | undefined
  guideHandlers?:
    | {
        onStart: () => MatchClockSnapshot
        onUpdatePhase: (phase: MatchLivePhase) => MatchClockSnapshot
        onUpdateStartedAt: (startedAt: string) => MatchClockSnapshot
        onReset: () => MatchClockSnapshot
        onUpdateStream: (url: string | null) => MatchClockSnapshot
      }
    | undefined
  onChanged?: ((clock: MatchClockSnapshot) => void) | undefined
  openRequest?: number | undefined
  onOpenTechnical?: (() => void) | undefined
  beforeFinish?: (() => Promise<void>) | undefined
  onFinished?: (() => void | Promise<void>) | undefined
  timerOnly?: boolean
}) {
  const active = useContext(NativeDetailActiveContext),
    panelVisible = useNativePanelVisible()
  const [visible, setVisible] = useState(true)
  useDidHide(() => setVisible(false))
  useDidShow(() => setVisible(true))
  const [clock, setClock] = useState<MatchClockSnapshot | null>(
      () =>
        initial ||
        (!propGuideHandlers && matchId === 'guide-match-01' ? defaultGuideClockSnapshot() : null),
    ),
    [receivedAt, setReceivedAt] = useState(Date.now),
    [now, setNow] = useState(Date.now)
  const clockRef = useRef(clock)
  clockRef.current = clock
  const isGuide = Boolean(propGuideHandlers) || matchId === 'guide-match-01'
  const localGuideHandlers =
    !propGuideHandlers && matchId === 'guide-match-01'
      ? {
          onStart: () => {
            const nowIso = new Date().toISOString()
            return {
              ...(clockRef.current || defaultGuideClockSnapshot()),
              startedAt: nowIso,
              startSource: 'MANUAL' as const,
              phase: 'FIRST_HALF' as const,
              livePhase: 'FIRST_HALF' as const,
              livePhaseChangedAt: nowIso,
              canStart: false,
              canManageLive: true,
              canEditStream: true,
            }
          },
          onUpdatePhase: (phase: MatchLivePhase) => {
            const nowIso = new Date().toISOString()
            const cur = clockRef.current || defaultGuideClockSnapshot()
            return {
              ...cur,
              startedAt: cur.startedAt || nowIso,
              phase,
              livePhase: phase,
              livePhaseChangedAt: nowIso,
            }
          },
          onUpdateStartedAt: (startedAt: string) => ({
            ...(clockRef.current || defaultGuideClockSnapshot()),
            startedAt,
          }),
          onReset: () => ({
            ...(clockRef.current || defaultGuideClockSnapshot()),
            startedAt: null,
            startSource: 'PENDING' as const,
            phase: 'PENDING' as const,
            livePhase: null,
            livePhaseChangedAt: null,
            canStart: true,
          }),
          onUpdateStream: (liveStreamUrl: string | null) => ({
            ...(clockRef.current || defaultGuideClockSnapshot()),
            liveStreamUrl,
          }),
        }
      : undefined
  const guideHandlers = propGuideHandlers || localGuideHandlers
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [controlDialogOpen, setControlDialogOpenState] = useState(false),
    [startedAtTimeDraft, setStartedAtTimeDraft] = useState('12:00'),
    [streamDraft, setStreamDraft] = useState(''),
    [streamError, setStreamError] = useState(''),
    [controlError, setControlError] = useState('')
  const dialogChangeRef = useRef(onDialogOpenChange)
  dialogChangeRef.current = onDialogOpenChange
  const setControlDialogOpen = (open: boolean) => {
    setControlDialogOpenState(open)
    dialogChangeRef.current?.(open)
  }
  const sequence = useRef(0),
    alive = useRef(true),
    lock = useRef(false),
    attempt = useRef(''),
    changedCallback = useRef(onChanged),
    initialProvidedOnMount = useRef(Boolean(initial))
  changedCallback.current = onChanged

  const publish = (value: MatchClockSnapshot, notify = false) => {
    setClock(value)
    setReceivedAt(Date.now())
    setNow(Date.now())
    setError('')
    if (notify) changedCallback.current?.(value)
  }

  const load = useCallback(async () => {
    if (isGuide || !matchId || lock.current) return
    const ticket = ++sequence.current,
      token = readSession()?.accessToken
    try {
      const value = await matchClockRepository.load(matchId)
      if (alive.current && ticket === sequence.current && token === readSession()?.accessToken)
        publish(value, true)
    } catch (reason) {
      if (alive.current && ticket === sequence.current)
        setError(reason instanceof Error ? reason.message : '计时暂未刷新')
    }
  }, [matchId, isGuide])

  useEffect(() => {
    alive.current = true
    attempt.current = ''
    initialProvidedOnMount.current = Boolean(initial)
    setClock(
      initial ||
        (!propGuideHandlers && matchId === 'guide-match-01' ? defaultGuideClockSnapshot() : null),
    )
    setReceivedAt(Date.now())
    return () => {
      alive.current = false
      sequence.current++
    }
  }, [matchId, propGuideHandlers])

  useEffect(() => {
    if (initial && !lock.current) {
      setClock(initial)
      setReceivedAt(Date.now())
    }
  }, [initial])

  useEffect(() => {
    if (isGuide && initial) publish(initial, false)
  }, [isGuide, initial])

  useEffect(() => {
    if (isGuide || !active || !panelVisible || !visible) return
    if (initialProvidedOnMount.current) {
      initialProvidedOnMount.current = false
    } else {
      void load()
    }
    const timer = setInterval(() => void load(), 15000)
    const changed = (event: { matchId: string; clock: MatchClockSnapshot }) => {
      if (event.matchId === matchId) {
        sequence.current++
        publish(event.clock)
      }
    }
    Taro.eventCenter.on('xiaoqiu:native-match-clock', changed)
    return () => {
      clearInterval(timer)
      sequence.current++
      Taro.eventCenter.off('xiaoqiu:native-match-clock', changed)
    }
  }, [isGuide, active, panelVisible, visible, load, matchId])

  useEffect(() => {
    if (
      !active ||
      !panelVisible ||
      !visible ||
      !clock?.startedAt ||
      clock.phase === 'FINISHED' ||
      clock.phase === 'UNAVAILABLE' ||
      clock.phase === 'PENALTY_SHOOTOUT'
    )
      return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active, panelVisible, visible, clock?.startedAt, clock?.phase])

  const defaultStartedTime = () => {
    const raw = clock?.startedAt || clock?.scheduledStartAt || clock?.serverNow || null
    const formatted = raw ? leagueTime(raw) : '--:--'
    return /^\d{2}:\d{2}$/.test(formatted) ? formatted : '12:00'
  }

  const openControlModal = () => {
    setStreamDraft(clock?.liveStreamUrl || (guideHandlers ? 'https://live.xiaoqiu.cn/match' : ''))
    setStartedAtTimeDraft(defaultStartedTime())
    setStreamError('')
    setControlError('')
    setControlDialogOpen(true)
    if (onFinished)
      void productRepository
        .getMatch(matchId, true)
        .then((match) => {
          setScore([String(match.homeScore ?? 0), String(match.awayScore ?? 0)])
        })
        .catch(() => {})
  }
  const [score, setScore] = useState<[string, string] | null>(null)
  const [liveScore, setLiveScore] = useState<string | null>(null)
  const workbench = compact && !!onFinished
  useEffect(() => {
    if (!workbench) return
    let active = true
    const refresh = () => {
      void productRepository
        .getMatch(matchId, true)
        .then((match) => {
          if (active) setLiveScore(`${match.homeScore ?? 0} : ${match.awayScore ?? 0}`)
        })
        .catch(() => {})
    }
    refresh()
    Taro.eventCenter.on(nativeMatchReportChanged, refresh)
    return () => {
      active = false
      Taro.eventCenter.off(nativeMatchReportChanged, refresh)
    }
  }, [workbench, matchId])
  const openControls = useRef(openControlModal)
  openControls.current = openControlModal
  useEffect(() => {
    if (openRequest) openControls.current()
  }, [openRequest])

  const start = async () => {
    if (!clock?.canStart || !allowStart || lock.current) return
    if (guideHandlers) {
      const value = guideHandlers.onStart()
      publish(value, true)
      setControlDialogOpen(false)
      void Taro.showToast?.({ title: '比赛已开始', icon: 'none' })
      return
    }
    const token = readSession()?.accessToken
    if (!token) {
      const msg = '请先登录后确认开赛'
      setError(msg)
      setControlError(msg)
      return
    }
    const scheduledMs = clock.scheduledStartAt ? Date.parse(clock.scheduledStartAt) : NaN
    if (
      Number.isFinite(scheduledMs) &&
      scheduledMs - Date.now() > 12 * 3600 * 1000 &&
      typeof Taro.showModal === 'function'
    ) {
      const modal = await Taro.showModal({
        title: '确认提前开赛',
        content: '本场计划开赛时间距今超过 12 小时，确认现在开始比赛吗？',
        confirmText: '确认开赛',
        cancelText: '取消',
      })
      if (!modal.confirm) return
    }
    lock.current = true
    setBusy(true)
    setControlError('')
    sequence.current++
    if (!attempt.current) attempt.current = actionId()
    try {
      const value = await matchClockRepository.start(matchId, attempt.current)
      if (!alive.current || token !== readSession()?.accessToken) return
      publish(value, true)
      attempt.current = ''
      Taro.eventCenter.trigger('xiaoqiu:native-match-clock', { matchId, clock: value })
      const startTime = leagueTime(value.startedAt || value.scheduledStartAt || value.serverNow)
      if (/^\d{2}:\d{2}$/.test(startTime)) setStartedAtTimeDraft(startTime)
      void Taro.showToast?.({ title: '比赛已开始', icon: 'none' })
    } catch (reason) {
      if (alive.current) {
        const msg = reason instanceof Error ? reason.message : '开赛时间未确认，请重试'
        setError(msg)
        setControlError(msg)
      }
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  const updatePhase = async (livePhase: MatchLivePhase) => {
    if (lock.current || !clock?.canManageLive) return
    if (guideHandlers) {
      const value = guideHandlers.onUpdatePhase(livePhase)
      publish(value, true)
      void Taro.showToast?.({ title: '比赛阶段已更新', icon: 'none' })
      return
    }
    const token = readSession()?.accessToken
    if (!token) {
      setControlError('请先登录后切换比赛阶段')
      return
    }
    lock.current = true
    setBusy(true)
    setControlError('')
    sequence.current++
    try {
      const value = await matchClockRepository.updateLiveState(matchId, {
        clientActionId: actionId(),
        phase: livePhase,
      })
      if (!alive.current || token !== readSession()?.accessToken) return
      publish(value, true)
      Taro.eventCenter.trigger('xiaoqiu:native-match-clock', { matchId, clock: value })
      void Taro.showToast?.({ title: '比赛阶段已更新', icon: 'none' })
    } catch (reason) {
      if (alive.current)
        setControlError(reason instanceof Error ? reason.message : '阶段更新失败，请重试')
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  const updateStartedAt = async () => {
    if (lock.current || !clock?.canManageLive) return
    if (!/^\d{2}:\d{2}$/.test(startedAtTimeDraft)) {
      setControlError('请选择有效的开赛时间')
      return
    }
    const toLeagueIso = (iso: string | null | undefined) => {
      const d = iso ? leagueDate(iso) : null
      if (!d) return null
      return new Date(
        `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${startedAtTimeDraft}:00+08:00`,
      ).toISOString()
    }
    let startedAt = toLeagueIso(clock.scheduledStartAt)
    const scheduledMs = clock.scheduledStartAt ? Date.parse(clock.scheduledStartAt) : NaN
    if (startedAt && Number.isFinite(scheduledMs)) {
      const candidateMs = Date.parse(startedAt)
      if (
        candidateMs > Date.now() + 5 * 60 * 1000 ||
        Math.abs(candidateMs - scheduledMs) > 24 * 3600 * 1000
      ) {
        startedAt = null
      }
    }
    if (!startedAt) {
      startedAt = toLeagueIso(clock.startedAt || clock.serverNow)
    }
    if (!startedAt) {
      setControlError('暂无法读取比赛日期')
      return
    }
    if (guideHandlers) {
      const value = guideHandlers.onUpdateStartedAt(startedAt)
      publish(value, true)
      void Taro.showToast?.({ title: '开赛时间已更新', icon: 'none' })
      return
    }
    const token = readSession()?.accessToken
    if (!token) {
      setControlError('请先登录后再修改开赛时间')
      return
    }
    lock.current = true
    setBusy(true)
    setControlError('')
    sequence.current++
    try {
      const value = await matchClockRepository.updateLiveState(matchId, {
        clientActionId: actionId(),
        startedAt,
      })
      if (!alive.current || token !== readSession()?.accessToken) return
      publish(value, true)
      Taro.eventCenter.trigger('xiaoqiu:native-match-clock', { matchId, clock: value })
      void Taro.showToast?.({ title: '开赛时间已更新', icon: 'none' })
    } catch (reason) {
      if (alive.current) {
        const raw = reason instanceof Error ? reason.message : '开赛时间更新失败，请重试'
        setControlError(
          raw.includes('24小时')
            ? `${raw}（如误点提前开赛，请点击下方「取消开赛（恢复待开赛）」重置）`
            : raw,
        )
      }
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  const resetMatchToScheduled = async () => {
    if (lock.current || !clock?.canManageLive) return
    if (guideHandlers) {
      const value = guideHandlers.onReset()
      publish(value, true)
      setControlDialogOpen(false)
      void Taro.showToast?.({ title: '已恢复待开赛', icon: 'none' })
      return
    }
    const token = readSession()?.accessToken
    if (!token) {
      setControlError('请先登录后再操作')
      return
    }
    lock.current = true
    setBusy(true)
    setControlError('')
    try {
      const modal = await Taro.showModal({
        title: '取消开赛',
        content: '比赛将恢复为待开赛，已录入的统计会保留。',
        confirmText: '确定取消',
        confirmColor: '#c83e32',
        cancelText: '暂不',
      })
      if (!modal.confirm) return
      sequence.current++
      const value = await matchClockRepository.updateLiveState(matchId, {
        clientActionId: actionId(),
        resetToScheduled: true,
      })
      if (!alive.current || token !== readSession()?.accessToken) return
      attempt.current = ''
      publish(value, true)
      Taro.eventCenter.trigger('xiaoqiu:native-match-clock', { matchId, clock: value })
      setControlDialogOpen(false)
      void Taro.showToast?.({ title: '已恢复待开赛', icon: 'none' })
    } catch (reason) {
      if (alive.current)
        setControlError(reason instanceof Error ? reason.message : '取消开赛失败，请重试')
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  const updateScoreOrFinish = async (finish: boolean) => {
    if (lock.current || !clock?.canManageLive) return
    if (!finish && (!score || !score.every((value) => /^\d{1,2}$/.test(value)))) {
      setControlError('请填写双方比分')
      return
    }
    lock.current = true
    setBusy(true)
    setControlError('')
    sequence.current++
    try {
      if (finish) await beforeFinish?.()
      const value = await matchClockRepository.updateLiveState(matchId, {
        clientActionId: actionId(),
        ...(finish
          ? { finish: true }
          : { homeScore: Number(score![0]), awayScore: Number(score![1]) }),
      })
      if (!alive.current) return
      publish(value, true)
      Taro.eventCenter.trigger('xiaoqiu:native-match-clock', { matchId, clock: value })
      Taro.eventCenter.trigger(nativeMatchReportChanged)
      if (finish) {
        setControlDialogOpen(false)
        await onFinished?.()
      } else {
        if (score) setLiveScore(score.join(' : '))
        void Taro.showToast({ title: '比分已保存', icon: 'none' })
      }
    } catch (reason) {
      if (alive.current)
        setControlError(reason instanceof Error ? reason.message : '保存失败，请重试')
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  const submitStream = async (clear = false) => {
    if (lock.current || !clock?.canEditStream) return
    const trimmed = clear ? '' : normalizeStreamUrlInput(streamDraft)
    if (!clear && trimmed && !isValidStreamUrl(trimmed)) {
      setStreamError('请输入以 http:// 或 https:// 开头的直播网址')
      return
    }
    if (guideHandlers) {
      const value = guideHandlers.onUpdateStream(clear || !trimmed ? null : trimmed)
      publish(value, true)
      setControlDialogOpen(false)
      void Taro.showToast?.({
        title: value.liveStreamUrl ? '已开启直播中标识' : '已关闭直播标识',
        icon: 'none',
      })
      return
    }
    const token = readSession()?.accessToken
    if (!token) {
      setStreamError('请先登录后再设置直播网址')
      return
    }
    lock.current = true
    setBusy(true)
    setStreamError('')
    setControlError('')
    sequence.current++
    try {
      const value = await matchClockRepository.updateLiveState(matchId, {
        clientActionId: actionId(),
        liveStreamUrl: clear || !trimmed ? null : trimmed,
      })
      if (!alive.current || token !== readSession()?.accessToken) return
      publish(value, true)
      Taro.eventCenter.trigger('xiaoqiu:native-match-clock', { matchId, clock: value })
      setControlDialogOpen(false)
      void Taro.showToast?.({
        title: value.liveStreamUrl ? '已开启直播中标识' : '已关闭直播标识',
        icon: 'none',
      })
    } catch (reason) {
      if (alive.current)
        setStreamError(reason instanceof Error ? reason.message : '直播网址保存失败，请重试')
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  const copyStreamUrl = () => {
    if (!clock?.liveStreamUrl) return
    void Taro.setClipboardData?.({ data: clock.liveStreamUrl })
      .then(() => {
        void Taro.showToast?.({ title: '直播网址已复制', icon: 'none' })
      })
      .catch(() => {
        void Taro.showToast?.({ title: '复制失败，请重试', icon: 'none' })
      })
  }

  const projected = clock ? projectMatchClock(clock, now - receivedAt) : null
  const running = Boolean(
    projected &&
    ['FIRST_HALF', 'HALF_TIME', 'SECOND_HALF', 'PENALTY_SHOOTOUT'].includes(projected.phase),
  )
  const manualHalfTime = projected?.phase === 'HALF_TIME' && clock?.livePhase === 'HALF_TIME'
  const phaseLabel = projected
    ? manualHalfTime
      ? '正在中场休息'
      : phaseLabels[projected.phase] || projected.phase
    : ''
  const blinking =
    projected && ['FIRST_HALF', 'SECOND_HALF', 'PENALTY_SHOOTOUT'].includes(projected.phase)
  const displaySeconds =
    projected?.phase === 'HALF_TIME'
      ? manualHalfTime
        ? projected.phaseElapsedSeconds
        : Math.max(0, (clock?.intervalMinutes || 0) * 60 - projected.phaseElapsedSeconds)
      : projected?.elapsedSeconds || 0
  const hasStreamLink =
    Boolean(clock?.liveStreamUrl && isValidStreamUrl(clock.liveStreamUrl)) &&
    clock?.phase !== 'FINISHED' &&
    projected?.phase !== 'FINISHED'
  const controlScope = allowStart || allowLiveControls
  const canStart = Boolean(allowStart && clock?.canStart)
  const canManageLive = controlScope && Boolean(clock?.canManageLive)
  const canEditStream = controlScope && Boolean(clock?.canEditStream)
  const showError = controlScope && Boolean(error)
  const showUnifiedButton =
    openRequest === undefined &&
    allowLiveControls &&
    Boolean(canStart || canManageLive || canEditStream)
  const showDirectStart = !allowLiveControls && canStart
  const timedDisplay =
    running && Boolean(projected) && projected?.phase !== 'PENALTY_SHOOTOUT' && !manualHalfTime
  if (timerOnly)
    return running ? (
      <View className="native-match-clock__status-time">
        {timedDisplay && <Text>{clockDigits(displaySeconds)}</Text>}
        {hasStreamLink && (
          <Text className="native-match-clock__status-link" onClick={copyStreamUrl}>
            直播
          </Text>
        )}
      </View>
    ) : null

  if (
    !controlDialogOpen &&
    (openRequest !== undefined ||
      (!running && !hasStreamLink && !showError && !showUnifiedButton && !showDirectStart))
  )
    return null

  return (
    <View className={`native-match-clock${compact ? ' native-match-clock--compact' : ''}`}>
      {openRequest === undefined && (
        <View className={workbench ? 'native-match-clock__workbench' : 'native-match-clock__row'}>
          {workbench && (
            <Text className="native-match-clock__workbench-time">
              {running ? clockDigits(displaySeconds) : '—:—'}
            </Text>
          )}
          {!workbench && ((running && !hasStreamLink) || showError) && (
            <View className="native-match-clock__copy">
              {running && !hasStreamLink && projected && (
                <View
                  className="native-match-clock__main"
                  {...(onFinished && canManageLive ? { onClick: openControlModal } : {})}
                >
                  {blinking && <View className="native-live-dot" />}
                  <Text>{phaseLabel}</Text>
                  {timedDisplay && <Text>{clockDigits(displaySeconds)}</Text>}
                </View>
              )}
              {showError && <Text className="native-match-clock__error">{error}</Text>}
            </View>
          )}
          {!workbench && hasStreamLink && (
            <Button
              className="native-match-clock__stream-link"
              onClick={copyStreamUrl}
              aria-label="复制本场比赛直播网址"
            >
              <View className="native-live-dot native-live-dot--inverse" />
              <Text>{running ? `直播中 · ${phaseLabel}` : '直播中 · 点击复制网址'}</Text>
            </Button>
          )}
          {!workbench && hasStreamLink && timedDisplay && (
            <Text className="native-match-clock__timer">{clockDigits(displaySeconds)}</Text>
          )}
          {showDirectStart && (
            <Button
              className="native-match-clock__start"
              disabled={busy}
              loading={busy}
              onClick={() => void start()}
            >
              <View className="native-match-clock__play" />
              <Text>比赛开始</Text>
            </Button>
          )}
          {showUnifiedButton && (
            <Button
              {...(controlButtonId ? { id: controlButtonId } : {})}
              className="native-match-clock__start"
              disabled={busy}
              loading={busy}
              onClick={openControlModal}
            >
              {canStart && !running && <View className="native-match-clock__play" />}
              <Text>
                {onFinished ? '赛况与比分' : canStart && !running ? '比赛开始' : '赛况与直播'}
              </Text>
            </Button>
          )}
          {workbench && (
            <Text className="native-match-clock__workbench-score">{liveScore ?? '— : —'}</Text>
          )}
          {showError && !clock && (
            <Button className="native-match-clock__retry" onClick={() => void load()}>
              重试
            </Button>
          )}
        </View>
      )}

      {controlDialogOpen && (
        <NativeDialog
          title={
            onFinished
              ? '赛况与比分'
              : canStart && !running
                ? '确认比赛开始与直播'
                : '赛况与直播管理'
          }
          compact={!onFinished && !(running && canManageLive)}
          onClose={() => !busy && setControlDialogOpen(false)}
          footer={
            running && canManageLive ? (
              <Button
                className="native-match-clock__reset-btn"
                disabled={busy}
                onClick={() => void resetMatchToScheduled()}
              >
                取消开赛
              </Button>
            ) : undefined
          }
          busy={busy}
        >
          <View className="native-match-clock__modal">
            {controlError && <Text className="native-error">{controlError}</Text>}
            {onFinished && running && canManageLive && score && (
              <View className="native-match-clock__modal-section">
                <Text className="native-match-clock__modal-label">比分（主队 / 客队）</Text>
                <View className="native-match-clock__score-row">
                  <Input
                    className="native-field"
                    type="number"
                    maxlength={2}
                    value={score[0]}
                    disabled={busy}
                    onInput={(event) => setScore([event.detail.value, score[1]])}
                  />
                  <Text className="native-match-clock__score-separator">:</Text>
                  <Input
                    className="native-field"
                    type="number"
                    maxlength={2}
                    value={score[1]}
                    disabled={busy}
                    onInput={(event) => setScore([score[0], event.detail.value])}
                  />
                  <Button
                    className="native-button"
                    disabled={busy}
                    onClick={() => void updateScoreOrFinish(false)}
                  >
                    保存
                  </Button>
                </View>
              </View>
            )}
            {canStart && (
              <View className="native-match-clock__modal-section">
                <Button
                  className="native-button native-button--primary"
                  disabled={busy}
                  loading={busy}
                  onClick={() => void start()}
                >
                  {clock?.startSource === 'AUTO' ? '按现在开始' : '比赛开始'}
                </Button>
              </View>
            )}
            {running && canManageLive && (
              <View className="native-match-clock__modal-section">
                <View className="native-match-clock__phases">
                  {liveStageButtons.map((item) => {
                    const selected =
                      clock?.livePhase === item.phase ||
                      (!clock?.livePhase && projected?.phase === item.phase)
                    return (
                      <Button
                        key={item.phase}
                        className={`native-match-clock__phase-btn${selected ? ' is-active' : ''}`}
                        disabled={busy}
                        onClick={() => void updatePhase(item.phase)}
                      >
                        <Text>{item.label}</Text>
                      </Button>
                    )
                  })}
                </View>
              </View>
            )}
            {canManageLive && (
              <View className="native-match-clock__modal-section">
                <Text className="native-match-clock__modal-label">调整实际开赛时间</Text>
                <View className="native-match-clock__time-row">
                  <Picker
                    mode="time"
                    value={startedAtTimeDraft}
                    disabled={busy}
                    onChange={(event) => setStartedAtTimeDraft(event.detail.value)}
                  >
                    <View className="native-select">
                      <Text>{startedAtTimeDraft}</Text>
                      <View className="native-select__chevron" />
                    </View>
                  </Picker>
                  <Button
                    className="native-button"
                    disabled={busy}
                    onClick={() => void updateStartedAt()}
                  >
                    更新时间
                  </Button>
                </View>
              </View>
            )}
            {onOpenTechnical && (
              <Button
                className="native-button native-button--primary"
                disabled={busy}
                onClick={() => {
                  setControlDialogOpen(false)
                  onOpenTechnical()
                }}
              >
                统计详细信息
              </Button>
            )}
            {onFinished && running && canManageLive && (
              <Button
                className="native-button"
                disabled={busy}
                loading={busy}
                onClick={() => void updateScoreOrFinish(true)}
              >
                {busy ? '正在保存' : '比赛结束'}
              </Button>
            )}
            {canEditStream && (
              <View className="native-match-clock__modal-section">
                <Text className="native-match-clock__modal-label">直播网址</Text>
                <Input
                  className="native-field"
                  value={streamDraft}
                  maxlength={500}
                  placeholder="粘贴直播网址（https://...）"
                  onInput={(event) => {
                    setStreamDraft(event.detail.value)
                    setStreamError('')
                  }}
                />
                {streamError && <Text className="native-error">{streamError}</Text>}
                <View className="native-match-clock__stream-actions">
                  {clock?.liveStreamUrl && (
                    <Button
                      className="native-button"
                      disabled={busy}
                      onClick={() => void submitStream(true)}
                    >
                      取消直播
                    </Button>
                  )}
                  <Button
                    className="native-button native-button--primary"
                    disabled={busy}
                    loading={busy}
                    onClick={() => void submitStream(false)}
                  >
                    保存直播
                  </Button>
                </View>
              </View>
            )}
          </View>
        </NativeDialog>
      )}
    </View>
  )
}
