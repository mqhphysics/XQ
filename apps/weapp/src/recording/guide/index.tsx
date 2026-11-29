import { Button, PageMeta, RootPortal, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PublicShell } from '../../components/public-shell'
import { NativeBackGuard } from '../../components/native-navigation/native-back-guard.weapp'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeMatchReportDialog } from '../../features/match-report/editor.weapp'
import { NativeTechnicalScreen } from '../../features/technical-statistics/screen.weapp'
import { NativeMatchClock } from '../../features/readonly-match/clock.weapp'
import { useNativeBackLayer } from '../../features/native-navigation/leave-guard.weapp'
import { NativeMatchContent } from '../../pages/readonly-match-detail/screen.weapp'
import '../../features/technical-statistics/entry.weapp.scss'
import '../../features/getting-started/spotlight.weapp.scss'
import '../../pages/readonly-match-detail/index.weapp.scss'
import {
  GUIDE_MATCH_ID,
  GUIDE_STEPS,
  type GuideAction,
  GUIDE_TECHNICAL_STORAGE_KEY,
  createGuideMatchExperience,
  createGuideReportWorkspace,
  createInitialGuideMatch,
  reduceGuideMatch,
} from './guide.logic'
import './index.scss'

type Box = { left: number; top: number; width: number; height: number }

function spotlightMasks(box: Box, width: number, height: number): string[] {
  const pad = 6
  const left = Math.max(4, box.left - pad)
  const top = Math.max(4, box.top - pad)
  const right = Math.min(width - 4, box.left + box.width + pad)
  const bottom = Math.min(height - 4, box.top + box.height + pad)
  const w = Math.max(0, right - left)
  const h = Math.max(0, bottom - top)
  return [
    `left:0;top:0;width:${width}px;height:${top}px;`,
    `left:0;top:${top}px;width:${left}px;height:${h}px;`,
    `left:${left + w}px;top:${top}px;width:${Math.max(0, width - left - w)}px;height:${h}px;`,
    `left:0;top:${top + h}px;width:${width}px;height:${Math.max(0, height - top - h)}px;`,
  ]
}

export default function NativeReporterGuidePage() {
  const [state, setState] = useState(createInitialGuideMatch)
  const [clockModalOpen, setClockModalOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [completionModalOpen, setCompletionModalOpen] = useState(false)
  const [spotlightDismissed, setSpotlightDismissed] = useState(false)
  const [targetBox, setTargetBox] = useState<Box | null>(null)
  const [windowInfo, setWindowInfo] = useState(() => Taro.getWindowInfo())
  const [techOpen, setTechOpen] = useState(false)
  const [clockRequest, setClockRequest] = useState(0)

  const dispatch = useCallback((action: Parameters<typeof reduceGuideMatch>[1]) => {
    setState((prev) => reduceGuideMatch(prev, action))
  }, [])

  const guideMatch = useMemo(() => createGuideMatchExperience(state), [state])
  const guideWorkspace = useMemo(() => createGuideReportWorkspace(state), [state])
  const stepMeta = GUIDE_STEPS[state.step] ?? GUIDE_STEPS[0]!

  const targetSelector = '#guide-target-record'

  const modalOpen = clockModalOpen || reportOpen || techOpen || completionModalOpen
  const spotlightVisible = !state.completed && !modalOpen && !spotlightDismissed

  useEffect(() => {
    if (!spotlightVisible) {
      setTargetBox(null)
      return
    }
    let alive = true
    let samples = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const win = Taro.getWindowInfo()
    setWindowInfo(win)
    const w = win.windowWidth || 375
    const h = win.windowHeight || 760
    const inWindow = (rect: Box | null | undefined): rect is Box =>
      Boolean(
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.left > -2 &&
        rect.left + rect.width < w + 2 &&
        rect.top > 12 &&
        rect.top + rect.height < h - 12,
      )
    const measure = () => {
      if (!alive) return
      Taro.createSelectorQuery()
        .select(targetSelector)
        .boundingClientRect()
        .select(`.public-app >>> ${targetSelector}`)
        .boundingClientRect()
        .select(`.native-detail-host >>> ${targetSelector}`)
        .boundingClientRect()
        .exec((results: Array<Box | null>) => {
          if (!alive) return
          const rect = results?.find((item) => inWindow(item))
          if (rect) {
            setTargetBox({
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            })
            return
          }
          if (++samples < 24) timer = setTimeout(measure, 80)
        })
    }
    timer = setTimeout(measure, 90)
    const onResize = () => measure()
    Taro.onWindowResize(onResize)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      Taro.offWindowResize(onResize)
    }
  }, [spotlightVisible, targetSelector, state.step, state.status, state.liveStreamUrl])

  const clockHandlers = useMemo(
    () => ({
      score: [state.homeScore, state.awayScore] as const,
      onScore: (home: number, away: number) => dispatch({ type: 'SET_SCORE', home, away }),
      onStart: () => {
        const next = reduceGuideMatch(state, { type: 'START_MATCH' })
        setState(next)
        return createGuideMatchExperience(next).clock!
      },
      onUpdatePhase: (phase: NonNullable<typeof state.livePhase>) => {
        const next = reduceGuideMatch(state, { type: 'SET_PHASE', phase })
        setState(next)
        return createGuideMatchExperience(next).clock!
      },
      onUpdateStartedAt: (startedAt: string) => {
        const next = reduceGuideMatch(state, { type: 'SET_STARTED_AT', startedAt })
        setState(next)
        return createGuideMatchExperience(next).clock!
      },
      onReset: () => {
        const next = reduceGuideMatch(state, { type: 'RESET_TO_SCHEDULED' })
        setState(next)
        return createGuideMatchExperience(next).clock!
      },
      onUpdateStream: (url: string | null) => {
        const next = reduceGuideMatch(state, { type: 'SET_STREAM', url })
        setState(next)
        return createGuideMatchExperience(next).clock!
      },
    }),
    [state, dispatch],
  )

  const handleReplayGuide = () => {
    try {
      Taro.removeStorageSync(GUIDE_TECHNICAL_STORAGE_KEY)
    } catch {
      /* ignore local storage cleanup failure */
    }
    setTechOpen(false)
    setClockRequest(0)
    setCompletionModalOpen(false)
    setSpotlightDismissed(false)
    dispatch({ type: 'RESET' })
  }

  useEffect(() => {
    Taro.removeStorageSync(GUIDE_TECHNICAL_STORAGE_KEY)
  }, [])
  useNativeBackLayer(async () => {
    setTechOpen(false)
    return true
  }, techOpen)
  const handleTechClick = () => {
    setClockRequest(0)
    dispatch({ type: 'OPEN_TECH' })
    setTechOpen(true)
  }
  const handleFinish = async () => {
    dispatch({ type: 'FINISH' })
    setTechOpen(false)
    setClockModalOpen(false)
    setReportOpen(true)
  }
  const onGoals = useCallback(
    (goals: Extract<GuideAction, { type: 'TECH_GOALS' }>['goals']) =>
      dispatch({ type: 'TECH_GOALS', goals }),
    [dispatch],
  )
  const guideClock = { initial: guideMatch.clock, guideHandlers: clockHandlers }
  if (techOpen)
    return (
      <>
        <PageMeta pageStyle="height:100%;overflow:hidden;" />
        <PublicShell active="schedule" showBack nativeWorkbench>
          <NativeTechnicalScreen
            matchId={GUIDE_MATCH_ID}
            guide={{
              clockProps: guideClock,
              onFinished: handleFinish,
              onGoals,
            }}
          />
        </PublicShell>
        <NativeBackGuard />
      </>
    )

  const w = windowInfo.windowWidth || 375
  const h = windowInfo.windowHeight || 760
  const safeTop = (windowInfo.statusBarHeight || 20) + 46
  const safeBottom = windowInfo.safeArea?.bottom ? Math.max(0, h - windowInfo.safeArea.bottom) : 0
  const boxCenterY = targetBox ? targetBox.top + targetBox.height / 2 : h / 2
  const placeBelow = targetBox ? boxCenterY < h * 0.56 : false
  const cardWidth = Math.min(w - 48, 460)
  const cardLeft = Math.round((w - cardWidth) / 2)
  const cardStyle = targetBox
    ? placeBelow
      ? `left:${cardLeft}px;width:${cardWidth}px;top:${Math.min(h - safeBottom - 230, targetBox.top + targetBox.height + 28)}px;`
      : `left:${cardLeft}px;width:${cardWidth}px;bottom:${Math.min(h - safeTop - 160, h - targetBox.top + 28)}px;`
    : `left:${cardLeft}px;width:${cardWidth}px;bottom:88px;`
  const pointerX = targetBox
    ? Math.max(28, Math.min(w - 28, targetBox.left + targetBox.width / 2))
    : w / 2
  const pointerStyle = targetBox
    ? placeBelow
      ? `left:${pointerX}px;top:${targetBox.top + targetBox.height + 8}px;`
      : `left:${pointerX}px;top:${targetBox.top - 16}px;`
    : ''

  return (
    <>
      <PublicShell
        active="schedule"
        showBack
        nativeBackActions={
          <View className="native-recording-tools">
            <Button
              id="guide-target-record"
              className="native-recording-tool"
              onClick={() =>
                state.status === 'FINISHED' ? setReportOpen(true) : setClockRequest((n) => n + 1)
              }
            >
              <View className="native-recording-tool__pen" aria-hidden />
              <Text>{state.status === 'FINISHED' ? '录入赛果' : '比赛录入'}</Text>
            </Button>
            {state.status !== 'FINISHED' && (
              <NativeMatchClock
                {...guideClock}
                matchId={GUIDE_MATCH_ID}
                teamNames={[
                  guideMatch.homeTeam?.name || '待定',
                  guideMatch.awayTeam?.name || '待定',
                ]}
                allowStart
                allowLiveControls
                openRequest={clockRequest}
                onOpenTechnical={handleTechClick}
                onFinished={handleFinish}
                onDialogOpenChange={(open) => {
                  setClockModalOpen(open)
                  if (!open) {
                    setClockRequest(0)
                    dispatch({ type: 'ADVANCE_FROM_CLOCK' })
                  }
                }}
              />
            )}
          </View>
        }
      >
        <NativeMatchContent
          match={guideMatch}
          onUpdated={(updated) => {
            dispatch({ type: 'SET_REVIEWS', reviews: updated.reviews })
            if (updated.reviews.viewerReview) {
              void Taro.showToast({ title: '已记录本次体验评分', icon: 'none' })
            }
          }}
          onRefresh={async () => {}}
          guide
        />
        {state.completed && (
          <View className="native-reporter-guide__summary">
            <View className="native-reporter-guide__summary-copy">
              <Text className="native-reporter-guide__summary-title">已完成信息录入引导</Text>
              <Text className="native-reporter-guide__summary-desc">
                本页数据仅保留在本机，可继续测试打卡、评分、录入信息与技术统计，左滑即可退出。
              </Text>
            </View>
            <Button className="native-button" onClick={handleReplayGuide}>
              重来一遍
            </Button>
          </View>
        )}
      </PublicShell>

      {spotlightVisible && targetBox && (
        <RootPortal>
          <View className="native-guide is-ready" style={`height:${h}px;`} catchMove>
            {spotlightMasks(targetBox, w, h).map((maskStyle, idx) => (
              <View
                key={`mask-${idx}`}
                className="native-guide__mask"
                style={maskStyle}
                catchMove
              />
            ))}
            <View
              className="native-guide__ring"
              style={`left:${Math.max(4, targetBox.left - 6)}px;top:${Math.max(4, targetBox.top - 6)}px;width:${targetBox.width + 12}px;height:${targetBox.height + 12}px;`}
            >
              <View key={stepMeta.index} className="native-guide__pulse" />
            </View>
            <View className="native-guide__layer">
              {pointerStyle && (
                <View
                  key={`pointer-${stepMeta.index}`}
                  className={`native-guide__pointer${placeBelow ? '' : ' is-down'}`}
                  style={pointerStyle}
                />
              )}
              <View
                key={`card-${stepMeta.index}`}
                className={`native-guide__card native-guide__card--${placeBelow ? 'below' : 'above'}`}
                style={cardStyle}
              >
                <View className="native-guide__meta">
                  <Text className="native-guide__page">{stepMeta.badge}</Text>
                  <Button
                    className="native-guide__skip"
                    hoverClass="is-pressed"
                    onClick={() => setSpotlightDismissed(true)}
                  >
                    跳过引导
                  </Button>
                </View>
                <Text className="native-guide__title">{stepMeta.title}</Text>
                <Text className="native-guide__body">{stepMeta.hint}</Text>
                <View className="native-guide__tap">
                  <View className="native-guide__tap-dot" />
                  <Text>点击高亮按钮继续</Text>
                </View>
              </View>
            </View>
          </View>
        </RootPortal>
      )}

      {reportOpen && (
        <NativeMatchReportDialog
          matchId={guideMatch.id}
          match={guideMatch}
          guideWorkspace={guideWorkspace}
          onClose={() => setReportOpen(false)}
          onGuideSave={(action, fields, starters) => {
            dispatch({
              type: 'APPLY_REPORT',
              action,
              fields,
              starters,
            })
            if (action === 'CONFIRM_SCORE' || action === 'CONFIRM') setCompletionModalOpen(true)
            void Taro.showToast({
              title: action === 'CONFIRM_SCORE' ? '赛果已确认' : '信息已暂存',
              icon: 'none',
            })
          }}
        />
      )}
      {completionModalOpen && (
        <NativeDialog
          title="已完成信息录入引导"
          compact
          onClose={() => setCompletionModalOpen(false)}
          footer={
            <>
              <Button className="native-button" onClick={handleReplayGuide}>
                重来一遍
              </Button>
              <Button
                className="native-button native-button--primary"
                onClick={() => setCompletionModalOpen(false)}
              >
                知道了
              </Button>
            </>
          }
        >
          <Text className="native-note">
            已体验开赛确认、赛况与直播设置、比赛信息录入与技术统计。点击「知道了」可继续停留在当前页面测试打卡、评分、录入信息或技术统计，左滑即可退出引导。
          </Text>
        </NativeDialog>
      )}
      <NativeBackGuard />
    </>
  )
}
