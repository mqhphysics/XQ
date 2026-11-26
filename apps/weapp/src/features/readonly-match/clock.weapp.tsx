import { Button, Input, Picker, Text, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow } from '@tarojs/taro'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeDetailActiveContext } from '../native-navigation/detail-context.weapp'
import { useNativePanelVisible } from '../../components/native-navigation/panel-context.weapp'
import { leagueDate, leagueTime } from '../product/league-time'
import { readSession } from '../product/session'
import { matchClockRepository } from './clock.repository.weapp'
import { clockDigits, projectMatchClock, type MatchClockSnapshot } from './clock.logic.weapp'
import {
  isValidStreamUrl,
  normalizeStreamUrlInput,
  type MatchLivePhase,
} from './live-status.logic'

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

export function NativeMatchClock({
  matchId,
  initial,
  allowStart = false,
  allowLiveControls = false,
  compact = false,
  controlButtonId,
  onDialogOpenChange,
  guideHandlers,
  onChanged,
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
}) {
  const active = useContext(NativeDetailActiveContext),
    panelVisible = useNativePanelVisible()
  const [visible, setVisible] = useState(true)
  useDidHide(() => setVisible(false))
  useDidShow(() => setVisible(true))
  const [clock, setClock] = useState<MatchClockSnapshot | null>(initial || null),
    [receivedAt, setReceivedAt] = useState(Date.now),
    [now, setNow] = useState(Date.now)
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
    changedCallback = useRef(onChanged)
  changedCallback.current = onChanged

  const publish = (value: MatchClockSnapshot, notify = false) => {
    setClock(value)
    setReceivedAt(Date.now())
    setNow(Date.now())
    setError('')
    if (notify) changedCallback.current?.(value)
  }

  const load = useCallback(async () => {
    if (guideHandlers || !matchId || lock.current) return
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
  }, [matchId, guideHandlers])

  useEffect(() => {
    alive.current = true
    attempt.current = ''
    setClock(initial || null)
    setReceivedAt(Date.now())
    return () => {
      alive.current = false
      sequence.current++
    }
  }, [matchId])

  useEffect(() => {
    if (guideHandlers && initial) publish(initial, false)
  }, [guideHandlers, initial])

  useEffect(() => {
    if (guideHandlers || !active || !panelVisible || !visible) return
    void load()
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
  }, [guideHandlers, active, panelVisible, visible, load, matchId])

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
  }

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
    lock.current = true
    setBusy(true)
    setControlError('')
    sequence.current++
    if (!attempt.current) attempt.current = actionId()
    try {
      const value = await matchClockRepository.start(matchId, attempt.current)
      if (!alive.current || token !== readSession()?.accessToken) return
      publish(value, true)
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
    const baseIso = clock.startedAt || clock.scheduledStartAt || clock.serverNow
    const baseDate = baseIso ? leagueDate(baseIso) : null
    if (!baseDate) {
      setControlError('暂无法读取比赛日期')
      return
    }
    const startedAt = new Date(
      `${baseDate.getUTCFullYear()}-${pad2(baseDate.getUTCMonth() + 1)}-${pad2(baseDate.getUTCDate())}T${startedAtTimeDraft}:00+08:00`,
    ).toISOString()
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
      if (alive.current)
        setControlError(reason instanceof Error ? reason.message : '开赛时间更新失败，请重试')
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
    if (typeof Taro.showModal === 'function') {
      const modal = await Taro.showModal({
        title: '确认取消开赛',
        content: '确认将本场比赛恢复为「待开赛」并清空开赛计时与阶段吗？',
        confirmText: '恢复待开赛',
        confirmColor: '#c83e32',
        cancelText: '暂不',
      })
      if (!modal.confirm) return
    }
    lock.current = true
    setBusy(true)
    setControlError('')
    sequence.current++
    try {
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
  const running =
    Boolean(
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
  const showUnifiedButton = allowLiveControls && Boolean(canStart || canManageLive || canEditStream)
  const showDirectStart = !allowLiveControls && canStart
  const timedDisplay =
    running && Boolean(projected) && projected?.phase !== 'PENALTY_SHOOTOUT' && !manualHalfTime

  if (!running && !hasStreamLink && !showError && !showUnifiedButton && !showDirectStart)
    return null

  return (
    <View className={`native-match-clock${compact ? ' native-match-clock--compact' : ''}`}>
      <View className="native-match-clock__row">
        {((running && !hasStreamLink) || showError) && (
          <View className="native-match-clock__copy">
            {running && !hasStreamLink && projected && (
              <View className="native-match-clock__main">
                {blinking && <View className="native-live-dot" />}
                <Text>{phaseLabel}</Text>
                {timedDisplay && <Text>{clockDigits(displaySeconds)}</Text>}
              </View>
            )}
            {showError && <Text className="native-match-clock__error">{error}</Text>}
          </View>
        )}
        {hasStreamLink && (
          <Button
            className="native-match-clock__stream-link"
            onClick={copyStreamUrl}
            aria-label="复制本场比赛直播网址"
          >
            <View className="native-live-dot native-live-dot--inverse" />
            <Text>{running ? `直播中 · ${phaseLabel}` : '直播中 · 点击复制网址'}</Text>
          </Button>
        )}
        {hasStreamLink && timedDisplay && (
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
            <Text>{canStart && !running ? '比赛开始' : '赛况与直播'}</Text>
          </Button>
        )}
        {showError && !clock && (
          <Button className="native-match-clock__retry" onClick={() => void load()}>
            重试
          </Button>
        )}
      </View>

      {controlDialogOpen && (
        <NativeDialog
          title={canStart && !running ? '确认比赛开始与直播' : '赛况与直播管理'}
          onClose={() => !busy && setControlDialogOpen(false)}
          busy={busy}
        >
          <View className="native-match-clock__modal">
            {controlError && <Text className="native-error">{controlError}</Text>}
            {canStart && !running && (
              <View className="native-match-clock__modal-section">
                <Text className="native-note">确认开赛后，将按当前时间进入「上半场」计时。</Text>
                <Button
                  className="native-button native-button--primary"
                  disabled={busy}
                  loading={busy}
                  onClick={() => void start()}
                >
                  确认比赛开始
                </Button>
              </View>
            )}
            {running && canManageLive && (
              <View className="native-match-clock__modal-section">
                <Text className="native-match-clock__modal-label">赛中阶段</Text>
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
            {running && canManageLive && (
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
            {running && canManageLive && (
              <View className="native-match-clock__modal-section native-match-clock__modal-danger">
                <Button
                  className="native-match-clock__reset-btn"
                  disabled={busy}
                  onClick={() => void resetMatchToScheduled()}
                >
                  取消开赛（恢复待开赛）
                </Button>
              </View>
            )}
          </View>
        </NativeDialog>
      )}
    </View>
  )
}
