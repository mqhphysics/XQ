import { Button, PageMeta, RootPortal, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PublicShell } from '../../components/public-shell'
import { NativeBackGuard } from '../../components/native-navigation/native-back-guard.weapp'
import { DialogSpotlight, NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeMatchReportDialog } from '../../features/match-report/editor.weapp'
import { NativeTechnicalScreen } from '../../features/technical-statistics/screen.weapp'
import { NativeMatchClock } from '../../features/readonly-match/clock.weapp'
import { useNativeBackLayer } from '../../features/native-navigation/leave-guard.weapp'
import { NativeMatchContent } from '../../pages/readonly-match-detail/screen.weapp'
import '../../features/technical-statistics/entry.weapp.scss'
import {
  SpotlightLayer,
  type GuideRect as Box,
} from '../../features/getting-started/spotlight-layer.weapp'
import '../../pages/readonly-match-detail/index.weapp.scss'
import {
  GUIDE_MATCH_ID,
  reporterSpotlight,
  type GuideAction,
  GUIDE_TECHNICAL_STORAGE_KEY,
  createGuideMatchExperience,
  createGuideReportWorkspace,
  createInitialGuideMatch,
  reduceGuideMatch,
} from './guide.logic'

export default function NativeReporterGuidePage() {
  const [state, setState] = useState(createInitialGuideMatch)
  const [clockModalOpen, setClockModalOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [completionModalOpen, setCompletionModalOpen] = useState(false)
  const [spotlightDismissed, setSpotlightDismissed] = useState(false)
  const [measured, setMeasured] = useState<(Box & { selector: string }) | null>(null)
  const [scoreEdited, setScoreEdited] = useState(false)
  const [playerSelected, setPlayerSelected] = useState(false)
  const [windowInfo, setWindowInfo] = useState(() => Taro.getWindowInfo())
  const [scorePracticed, setScorePracticed] = useState(false)
  const [techOpen, setTechOpen] = useState(false)
  const [clockRequest, setClockRequest] = useState(0)

  const dispatch = useCallback((action: Parameters<typeof reduceGuideMatch>[1]) => {
    setState((prev) => reduceGuideMatch(prev, action))
  }, [])

  const guideMatch = useMemo(() => createGuideMatchExperience(state), [state])
  const guideWorkspace = useMemo(() => createGuideReportWorkspace(state), [state])
  const hasGoal = state.events.some((e) => e.id.startsWith('guide-tech-'))
  const step = reporterSpotlight({
    reportOpen,
    techOpen,
    clockModalOpen,
    status: state.status,
    scorePracticed,
    scoreEdited,
    phaseChanged: state.phaseChanged,
    playerSelected,
    hasGoal,
  })
  const targetSelector = step.selector
  const targetBox = measured?.selector === targetSelector ? measured : null
  const spotlightVisible = !state.completed && !completionModalOpen && !spotlightDismissed
  useEffect(() => {
    if (!spotlightVisible) {
      setMeasured(null)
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
        .select(`.native-dialog >>> ${targetSelector}`)
        .boundingClientRect()
        .select(`.native-record-board >>> ${targetSelector}`)
        .boundingClientRect()
        .select(`.public-app >>> ${targetSelector}`)
        .boundingClientRect()
        .select(`.native-detail-host >>> ${targetSelector}`)
        .boundingClientRect()
        .exec((results: Array<Box | null>) => {
          if (!alive) return
          clearTimeout(timer)
          const rect = results?.find((item) => inWindow(item))
          if (rect) {
            setMeasured((previous) => {
              if (
                previous?.selector === targetSelector &&
                Math.abs(previous.top - rect.top) < 0.5 &&
                Math.abs(previous.left - rect.left) < 0.5 &&
                Math.abs(previous.width - rect.width) < 0.5 &&
                Math.abs(previous.height - rect.height) < 0.5
              )
                return previous
              return {
                selector: targetSelector,
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              }
            })
            // The clock and result dialogs can finish resizing after the first measurement.
            // Track their actual controls without issuing any scroll commands.
            timer = setTimeout(measure, 420)
            return
          }
          timer = setTimeout(measure, Math.min(400, 80 + 40 * samples++))
        })
    }
    timer = setTimeout(measure, 90)
    const onResize = () => {
      clearTimeout(timer)
      timer = setTimeout(measure, 80)
    }
    Taro.onWindowResize(onResize)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      Taro.offWindowResize(onResize)
    }
  }, [spotlightVisible, targetSelector, clockModalOpen, techOpen, reportOpen])

  const clockHandlers = useMemo(
    () => ({
      score: [state.homeScore, state.awayScore] as const,
      onScoreEdit: () => setScoreEdited(true),
      onSelectPlayer: () => setPlayerSelected(true),
      onScore: (home: number, away: number) => {
        setScorePracticed(true)
        dispatch({ type: 'SET_SCORE', home, away })
      },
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
        setScoreEdited(false)
        setPlayerSelected(false)
        setScorePracticed(false)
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
    setReportOpen(false)
    setScoreEdited(false)
    setPlayerSelected(false)
    setScorePracticed(false)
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
  const guideClock = {
    initial: guideMatch.clock,
    guideHandlers: clockHandlers,
    onDialogOpenChange: setClockModalOpen,
  }
  const dialogTitle = reportOpen ? '录入比赛信息' : clockModalOpen ? '赛况与比分' : null
  const layer =
    spotlightVisible && targetBox ? (
      <SpotlightLayer
        rects={[targetBox]}
        window={windowInfo}
        stepKey={step.selector}
        page={`信息录入引导 · ${step.number + 1}/12`}
        title={step.title}
        body={step.hint}
        caption={step.gesture ?? '点击高亮按钮继续'}
        onSkip={() => setSpotlightDismissed(true)}
      />
    ) : null
  return (
    <DialogSpotlight.Provider value={dialogTitle ? { title: dialogTitle, layer } : null}>
      {techOpen ? (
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
        </>
      ) : (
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
        </PublicShell>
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
            if (action === 'CONFIRM_SCORE' || action === 'CONFIRM') {
              setReportOpen(false)
              setCompletionModalOpen(true)
            }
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
      {!dialogTitle && layer && <RootPortal>{layer}</RootPortal>}

      <NativeBackGuard />
    </DialogSpotlight.Provider>
  )
}
