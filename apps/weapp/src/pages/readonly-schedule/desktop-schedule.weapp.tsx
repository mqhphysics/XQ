import { Button, Picker, RootPortal, ScrollView, Switch, Text, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow } from '@tarojs/taro'
import { useNativePanelVisible } from '../../components/native-navigation/panel-context.weapp'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNativeRefreshTask } from '../../features/product/native-refresh.weapp'
import { nativeFocusLabel } from '../index/home-display.logic.weapp'
import {
  clearReporterGuideArmed,
  isReporterGuideArmed,
  openNativeReporterGuidePage,
  reporterGuideEntryEvent,
  switchNativeSection,
  useNativeDetailHistory,
} from '../../features/native-navigation/index.weapp'
import { NativeRefreshScroll } from '../../features/product/native-refresh.weapp'
import { PublicShell } from '../../components/public-shell'
import { DataState } from '../../components/public-ui'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeMatchRow } from '../../components/native-match-row/index.weapp'
import { TeamCrest } from '../../components/product-ui'
import { WideScheduleRow } from './wide-row.weapp'
import { useNativeViewport } from '../../features/native-navigation/viewport.weapp'
import { nativeWideWindow } from '../../features/native-navigation/viewport.logic.weapp'
import { openTeam } from '../../features/product/team-navigation.weapp'
import {
  peekNativeProduct,
  productRepository,
  subscribeProductUpdates,
} from '../../features/product/product.repository'
import { readSession } from '../../features/product/session'
import { formatDate, formatTime } from '../../features/product/product.format'
import type {
  MatchSummary,
  PublicScheduleResponse,
  PublicScheduleTournament,
  TeamSummary,
} from '../../features/product/product.types'
import '../../features/getting-started/spotlight.weapp.scss'
import {
  emptyScheduleFilter,
  filterNativeSchedule,
  nativeInitialScheduleDay,
  nativeMatchDate,
  nativeRelativeDay,
  nativeMatchStage,
  nativeScheduleDayGroups,
  type NativeScheduleFilter,
} from './native-schedule.logic.weapp'
import './index.weapp.scss'

type ScheduleData = {
  tournamentId: string
  tournaments: PublicScheduleTournament[]
  schedule: MatchSummary[]
  labels: Record<string, string>
  scopeKey: string
}

function scheduleDefer(fn: () => void, ms: number): ReturnType<typeof setTimeout> | undefined {
  if (typeof setTimeout === 'function') return setTimeout(fn, ms)
  fn()
  return undefined
}

function cancelScheduleDefer(id: ReturnType<typeof setTimeout> | undefined): void {
  if (id !== undefined && typeof clearTimeout === 'function') clearTimeout(id)
}

function buildScheduleData(response: PublicScheduleResponse, scopeKey: string): ScheduleData {
  const byTournament = new Map(response.tournaments.map((t) => [t.id, t]))
  const labels: Record<string, string> = {}
  for (const match of response.schedule) {
    const tournament = byTournament.get(match.tournamentId)
    labels[match.id] = nativeFocusLabel(
      {
        ...match,
        focusCupName: tournament?.cupName || match.cupName || '',
      },
      tournament?.name || match.tournamentName || '',
    ).replace(/小组([A-Z])/, '$1组')
  }
  return {
    tournamentId: response.defaultTournamentId || response.tournaments[0]?.id || '',
    tournaments: response.tournaments,
    schedule: response.schedule,
    labels,
    scopeKey,
  }
}

export default function NativeSchedulePage() {
  const [scope, setScope] = useState('all')
  const schedulePath = `/public/schedule${scope === 'all' ? '' : `?tournamentId=${encodeURIComponent(scope)}`}`
  const initialCached = peekNativeProduct<PublicScheduleResponse>(schedulePath)
  const [state, setState] = useState<{ data: ScheduleData | null; error: string; loading: boolean }>(
    () => ({
      data: initialCached ? buildScheduleData(initialCached, scope) : null,
      error: '',
      loading: !initialCached,
    }),
  )
  const [options, setOptions] = useState<Array<{ id: string; name: string }>>(() =>
    scope === 'all' && initialCached
      ? initialCached.tournaments.map((t) => ({ id: t.id, name: t.name }))
      : [],
  )
  const sequence = useRef(0)
  const lastRead = useRef(0)
  const load = useCallback(async (refresh = false) => {
    const ticket = ++sequence.current
    lastRead.current = Date.now()
    try {
      const response = await productRepository.getPublicSchedule(scope === 'all' ? undefined : scope, refresh)
      if (ticket !== sequence.current) return
      if (!response.tournaments.length && !response.schedule.length) {
        throw Error('暂无已发布的正式赛事')
      }
      if (scope === 'all') {
        setOptions(response.tournaments.map((t) => ({ id: t.id, name: t.name })))
      }
      setState({
        data: buildScheduleData(response, scope),
        error: '',
        loading: false,
      })
    } catch (error) {
      if (ticket === sequence.current)
        setState((old) => ({
          ...old,
          error: error instanceof Error ? error.message : '赛程读取失败',
          loading: false,
        }))
    }
  }, [scope])
  useNativeRefreshTask(load, true)
  const [shown, setShown] = useState(true)
  useDidShow(() => setShown(true))
  useDidHide(() => setShown(false))
  const visible = useNativePanelVisible()
  const detailOpen = useNativeDetailHistory().cursor >= 0
  const matchesRef = useRef(state.data?.schedule)
  matchesRef.current = state.data?.schedule
  useEffect(() => {
    if (!visible || !shown || detailOpen) return
    if (lastRead.current && Date.now() - lastRead.current >= 30000) void load(true)
    const timer = setInterval(() => {
      const now = Date.now()
      if (now - lastRead.current < 25000) return
      const needsLiveData = matchesRef.current?.some((match) => {
        if (match.status === 'LIVE') return true
        if (match.status !== 'SCHEDULED' || !match.scheduledStartAt) return false
        const minutes = (now - Date.parse(match.scheduledStartAt)) / 60000
        return minutes >= -30 && minutes < 180
      })
      if (needsLiveData) void load(true)
    }, 30000)
    return () => clearInterval(timer)
  }, [visible, shown, detailOpen, load])
  useEffect(() => {
    void load()
    const unsubscribe = subscribeProductUpdates(
      (path) => path === schedulePath,
      () => {
        const fresh = peekNativeProduct<PublicScheduleResponse>(schedulePath)
        if (!fresh) return
        if (scope === 'all') {
          setOptions(fresh.tournaments.map((t) => ({ id: t.id, name: t.name })))
        }
        setState({
          data: buildScheduleData(fresh, scope),
          error: '',
          loading: false,
        })
      },
    )
    return () => {
      sequence.current++
      unsubscribe()
    }
  }, [load, schedulePath, scope])
  return (
    <PublicShell active="schedule">
      {state.loading && !state.data && <DataState kind="loading" title="正在读取所有赛程" />}
      {state.error && !state.data && (
        <DataState kind="error" title="赛程暂不可用" description={state.error} onRetry={() => void load(true)} />
      )}
      {state.data && (
        <ScheduleContent
          key={state.data.scopeKey}
          data={state.data}
          scope={state.data.scopeKey}
          options={options}
          onTournament={setScope}
        />
      )}
    </PublicShell>
  )
}
function ScheduleContent({
  data,
  scope,
  options,
  onTournament,
}: {
  data: ScheduleData
  scope: string
  options: Array<{ id: string; name: string }>
  onTournament: (id: string) => void
}) {
  const [filter, setFilter] = useState(emptyScheduleFilter)
  const visible = useNativePanelVisible()
  const [today, setToday] = useState(() => nativeMatchDate(new Date().toISOString()))
  const [draft, setDraft] = useState(emptyScheduleFilter)
  const [filterOpen, setFilterOpen] = useState(false)
  const [selectOpen, setSelectOpen] = useState(false)
  const [primary, setPrimary] = useState<TeamSummary | null>(() =>
    readSession()
      ? peekNativeProduct<{ primaryTeam: TeamSummary | null }>('/me/team-preferences')?.primaryTeam ?? null
      : null,
  )
  const routeTournamentId =
    data.tournamentId || (data as { tournament?: { id?: string } }).tournament?.id || ''
  useEffect(() => {
    let current = true
    if (readSession())
      void productRepository
        .getTeamPreferences(routeTournamentId || undefined)
        .then((value) => {
          if (current) setPrimary(value.primaryTeam)
        })
        .catch(() => {})
    return () => {
      current = false
    }
  }, [routeTournamentId])
  const wide = nativeWideWindow(useNativeViewport())
  const matches = useMemo(
    () => filterNativeSchedule(data.schedule, filter, primary?.id),
    [data.schedule, filter, primary?.id],
  )
  const groups = useMemo(
    () => nativeScheduleDayGroups(matches, filter, today),
    [matches, filter, today],
  )
  const initialDay = useMemo(() => nativeInitialScheduleDay(groups, today), [groups, today])
  const defaultFocusDay = useMemo(() => {
    const baseMatches = filterNativeSchedule(data.schedule, emptyScheduleFilter, primary?.id)
    const baseGroups = nativeScheduleDayGroups(baseMatches, emptyScheduleFilter, today)
    return nativeInitialScheduleDay(baseGroups, today)
  }, [data.schedule, primary?.id, today])
  const guideTargetDay = useMemo(() => {
    if (!groups.length) return ''
    const initialGroup = groups.find(([date, items]) => date === initialDay && items.length > 0)
    if (initialGroup) return initialGroup[0]
    const upcomingGroup = groups.find(
      ([date, items]) => date >= initialDay && date !== 'TBD' && items.length > 0,
    )
    if (upcomingGroup) return upcomingGroup[0]
    return groups.find(([, items]) => items.length > 0)?.[0] || ''
  }, [groups, initialDay])
  const guideTargetMatchId = useMemo(
    () => groups.find(([date]) => date === guideTargetDay)?.[1]?.[0]?.id || '',
    [groups, guideTargetDay],
  )
  const [listTarget, setListTarget] = useState('')
  const [listScrollTop, setListScrollTop] = useState<number | undefined>(undefined)
  const [dateRailTarget, setDateRailTarget] = useState('')
  const [listHeight, setListHeight] = useState(0)
  const [positioned, setPositioned] = useState(false)
  const [guideArmed, setGuideArmed] = useState(isReporterGuideArmed)
  const [guideBox, setGuideBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const initialized = useRef(false)
  const listClearTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const sync = (next: boolean) => setGuideArmed(Boolean(next))
    Taro.eventCenter?.on?.(reporterGuideEntryEvent, sync)
    return () => {
      Taro.eventCenter?.off?.(reporterGuideEntryEvent, sync)
    }
  }, [])
  useEffect(() => () => cancelScheduleDefer(listClearTimer.current), [])
  const jumpToDay = (date: string) => {
    cancelScheduleDefer(listClearTimer.current)
    setListTarget('')
    Taro.nextTick(() => {
      setListTarget(`native-schedule-day-${date}`)
      let listRect: { top?: number } | null = null
      let offset: { scrollTop?: number } | null = null
      let dayRect: { top?: number } | null = null
      Taro.createSelectorQuery()
        .select('#native-guide-schedule-list')
        .boundingClientRect((rect) => {
          listRect = (rect as { top?: number } | null) ?? null
        })
        .select('#native-guide-schedule-list')
        .scrollOffset((rect) => {
          offset = (rect as { scrollTop?: number } | null) ?? null
        })
        .select(`#native-schedule-day-${date}`)
        .boundingClientRect((rect) => {
          dayRect = (rect as { top?: number } | null) ?? null
        })
        .exec(() => {
          if (
            listRect &&
            typeof listRect.top === 'number' &&
            dayRect &&
            typeof dayRect.top === 'number'
          ) {
            const nextTop = Math.max(
              0,
              Math.round((offset?.scrollTop ?? 0) + (dayRect.top - listRect.top)),
            )
            setListScrollTop((prev) => (prev === nextTop ? nextTop + 1 : nextTop))
          }
        })
      listClearTimer.current = scheduleDefer(() => {
        setListTarget('')
      }, 320)
    })
  }
  const jumpToDayRef = useRef(jumpToDay)
  jumpToDayRef.current = jumpToDay
  useEffect(() => {
    if (!visible) return
    const targetRail = `native-date-${filter.date || initialDay}`
    setDateRailTarget('')
    Taro.nextTick(() => setDateRailTarget(targetRail))
  }, [visible, filter.date, initialDay])
  useEffect(() => {
    if (guideArmed && visible && positioned && guideTargetDay) {
      jumpToDayRef.current(guideTargetDay)
    }
  }, [guideArmed, visible, positioned, guideTargetDay])
  useEffect(() => {
    const recenter = () => {
      setFilter((value) => ({ ...value, date: '' }))
      setDateRailTarget('')
      Taro.nextTick(() => {
        setDateRailTarget(`native-date-${defaultFocusDay}`)
        jumpToDayRef.current(defaultFocusDay)
      })
    }
    Taro.eventCenter?.on?.('xiaoqiu:native-schedule-recenter', recenter)
    return () => {
      Taro.eventCenter?.off?.('xiaoqiu:native-schedule-recenter', recenter)
    }
  }, [defaultFocusDay])
  useDidShow(() => setToday(nativeMatchDate(new Date().toISOString())))
  useEffect(() => {
    if (!visible || initialized.current) return
    let cancelled = false
    const safetyTimer =
      typeof setTimeout === 'function'
        ? setTimeout(() => {
            if (cancelled) return
            initialized.current = true
            setPositioned(true)
          }, 380)
        : undefined
    const timer = scheduleDefer(() => {
      Taro.nextTick(() => {
        if (cancelled) return
        Taro.createSelectorQuery()
          .select('.native-schedule-list')
          .boundingClientRect((rect) => {
            if (cancelled) return
            const height = (rect as { height?: number } | null)?.height
            if (height) setListHeight(Math.ceil(height))
          })
          .exec(() => {
            if (cancelled) return
            jumpToDayRef.current(initialDay)
            scheduleDefer(() => {
              if (cancelled) return
              cancelScheduleDefer(safetyTimer)
              initialized.current = true
              setPositioned(true)
            }, 90)
          })
      })
    }, 40)
    return () => {
      cancelled = true
      cancelScheduleDefer(timer)
      cancelScheduleDefer(safetyTimer)
    }
  }, [visible, initialDay])
  const dates = [
    ...new Set([
      today,
      ...data.schedule
        .map((match) => nativeMatchDate(match.scheduledStartAt))
        .filter((date) => date !== 'TBD'),
    ]),
  ].sort()
  useEffect(() => {
    if (!guideArmed || !visible || !positioned || !guideTargetMatchId) {
      setGuideBox(null)
      return
    }
    let alive = true
    let samples = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const win = Taro.getWindowInfo()
    const w = win.windowWidth || 375
    const h = win.windowHeight || 760
    const safeTop = (win.statusBarHeight || 20) + 44
    const inWindow = (rect: { left: number; top: number; width: number; height: number } | null | undefined) =>
      Boolean(
        rect &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.left > -2 &&
          rect.left + rect.width < w + 2 &&
          rect.top >= safeTop &&
          rect.top + rect.height <= h - 40,
      )
    const measure = () => {
      if (!alive) return
      Taro.createSelectorQuery()
        .select('#native-reporter-guide-first-match')
        .boundingClientRect()
        .select('.native-main-root >>> #native-reporter-guide-first-match')
        .boundingClientRect()
        .exec((results: Array<{ left: number; top: number; width: number; height: number } | null>) => {
          if (!alive) return
          const rect = results?.find((item) => inWindow(item))
          if (rect) {
            setGuideBox({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })
            return
          }
          if (++samples < 24) timer = setTimeout(measure, 80)
        })
    }
    timer = setTimeout(measure, 120)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [guideArmed, visible, positioned, guideTargetMatchId])
  const teams = new Map<string, TeamSummary>()
  data.schedule.forEach((match) => {
    if (match.homeTeam) teams.set(match.homeTeam.id, match.homeTeam)
    if (match.awayTeam) teams.set(match.awayTeam.id, match.awayTeam)
  })
  const stages = [...new Set(data.schedule.map(nativeMatchStage))]
  const count =
    Number(Boolean(filter.team)) +
    Number(Boolean(filter.stage)) +
    Number(filter.status !== 'all') +
    Number(filter.primaryOnly) +
    Number(filter.descending)
  const openProgress = () => {
    void switchNativeSection('data', undefined, 1).then(() =>
      Taro.nextTick(() => Taro.eventCenter.trigger('xiaoqiu:data:standings')),
    )
  }
  return (
    <View className={`native-schedule${wide ? ' native-schedule--wide' : ''}`}>
      <View className="native-page-top">
        <Text className="native-page-title">赛程</Text>
        <View className="native-schedule-controls" id="native-guide-schedule-controls">
          <Button
            className={`native-schedule-filter${count ? ' is-active' : ''}`}
            aria-label="筛选赛程"
            onClick={() => {
              setDraft(filter)
              setFilterOpen(true)
            }}
          >
            <View className="native-schedule-filter__icon" />
            {wide && <Text className="native-schedule-filter__label">筛选</Text>}
            {count > 0 && <Text className="native-schedule-filter__count">{count}</Text>}
          </Button>
          {wide && (
            <Button className="native-schedule-bracket" onClick={openProgress}>
              <View className="native-schedule-bracket__icon" />
              <Text>对阵图</Text>
            </Button>
          )}
          <Button className="native-select" onClick={() => setSelectOpen(true)}>
            <Text>
              {scope === 'all' ? '所有赛事' : options.find((o) => o.id === scope)?.name || '赛事'}
            </Text>
            <View className="native-select__chevron" />
          </Button>
        </View>
      </View>
      <ScrollView
        id="native-guide-schedule-dates"
        className="native-date-rail"
        onTouchStart={(event) => event.stopPropagation()}
        onTouchMove={(event) => event.stopPropagation()}
        onTouchEnd={(event) => event.stopPropagation()}
        scrollX
        showScrollbar={false}
        enhanced
        scrollIntoView={dateRailTarget}
        scrollWithAnimation={false}
      >
        <View className="native-date-rail__items">
          <Button
            id="native-date-all"
            className={!filter.date ? 'is-active' : ''}
            onClick={() => {
              setFilter((value) => ({ ...value, date: '' }))
              jumpToDay(initialDay)
            }}
          >
            <Text>全部</Text>
            <Text>日期</Text>
          </Button>
          {dates.map((date) => (
            <Button
              id={`native-date-${date}`}
              key={date}
              className={`${filter.date === date ? 'is-active' : ''}${date === today ? ' is-today' : ''}`}
              onClick={() => {
                setFilter((value) => ({ ...value, date }))
                jumpToDay(date)
              }}
            >
              <Text>{date.slice(5).replace('-', '/')}</Text>
              <Text>
                {nativeRelativeDay(date, today) || formatDate(`${date}T12:00:00+08:00`).slice(-2)}
              </Text>
            </Button>
          ))}
        </View>
      </ScrollView>
      <View className="native-schedule-summary" id="native-guide-schedule-summary">
        <Text>
          {`${filter.date ? filter.date.slice(5).replace('-', '/') : '全部日期'} · ${matches.length} 场比赛`}
        </Text>
        <Button className="native-button native-button--quiet" onClick={openProgress}>
          赛事进度 ›
        </Button>
      </View>
      <NativeRefreshScroll
        id="native-guide-schedule-list"
        className="native-schedule-list"
        style={positioned ? '' : 'visibility:hidden;'}
        {...(listScrollTop !== undefined ? { scrollTop: listScrollTop } : {})}
        scrollIntoView={listTarget}
        scrollWithAnimation={false}
        onScroll={() => {
          if (initialized.current && listTarget) setListTarget('')
        }}
        onTouchStart={() => {
          if (initialized.current && listTarget) setListTarget('')
        }}
        scrollY
        showScrollbar={false}
        enhanced
      >
        {groups.length ? (
          groups.map(([date, items]) => (
            <View
              className="native-schedule-day"
              id={`native-schedule-day-${date}`}
              key={date}
              style={
                date === groups[groups.length - 1]?.[0] && listHeight
                  ? `min-height:${listHeight}px;`
                  : ''
              }
            >
              <View className="native-schedule-day__title">
                <Text>
                  {date === 'TBD'
                    ? '日期待定'
                    : `${nativeRelativeDay(date, today) ? nativeRelativeDay(date, today) + ' · ' : ''}${formatDate(`${date}T12:00:00+08:00`)}`}
                </Text>
                <Text>{items.length} 场</Text>
              </View>
              {!items.length && (
                <View className="native-schedule-day__empty">
                  <Text>今天暂无{count ? '符合筛选的' : ''}比赛</Text>
                  <Text>可以上下查看其他日期</Text>
                </View>
              )}
              {items.map((match) => {
                const row = wide ? (
                  <WideScheduleRow
                    key={match.id}
                    match={match}
                    competitionLabel={data.labels[match.id]}
                  />
                ) : (
                  <NativeMatchRow
                    key={match.id}
                    match={match}
                    competitionLabel={data.labels[match.id]}
                  />
                )
                return match.id === guideTargetMatchId ? (
                  <View key={match.id} id="native-reporter-guide-first-match">
                    {row}
                  </View>
                ) : (
                  row
                )
              })}
            </View>
          ))
        ) : (
          <DataState kind="empty" title="没有符合条件的比赛" />
        )}
      </NativeRefreshScroll>
      {guideArmed && guideBox && (() => {
        const win = Taro.getWindowInfo()
        const w = win.windowWidth || 375
        const h = win.windowHeight || 760
        const pad = 6
        const l = Math.max(4, guideBox.left - pad)
        const t = Math.max(4, guideBox.top - pad)
        const r = Math.min(w - 4, guideBox.left + guideBox.width + pad)
        const b = Math.min(h - 4, guideBox.top + guideBox.height + pad)
        const holeW = Math.max(0, r - l)
        const holeH = Math.max(0, b - t)
        const cardWidth = Math.min(w - 48, 460)
        const cardLeft = Math.round((w - cardWidth) / 2)
        const placeBelow = b + 250 + 30 <= h
        const cardStyle = placeBelow
          ? `left:${cardLeft}px;width:${cardWidth}px;top:${b + 30}px;`
          : `left:${cardLeft}px;width:${cardWidth}px;bottom:${h - t + 30}px;`
        const pointerX = Math.max(28, Math.min(w - 28, l + holeW / 2))
        const pointerStyle = placeBelow
          ? `left:${pointerX}px;top:${b + 4}px;`
          : `left:${pointerX}px;top:${t - 16}px;`
        return (
          <RootPortal>
            <View className="native-guide is-ready" style={`height:${h}px;`} catchMove>
              <View className="native-guide__mask" style={`left:0;top:0;width:${w}px;height:${t}px;`} />
              <View className="native-guide__mask" style={`left:0;top:${t}px;width:${l}px;height:${holeH}px;`} />
              <View
                className="native-guide__mask"
                style={`left:${l + holeW}px;top:${t}px;width:${Math.max(0, w - l - holeW)}px;height:${holeH}px;`}
              />
              <View
                className="native-guide__mask"
                style={`left:0;top:${t + holeH}px;width:${w}px;height:${Math.max(0, h - t - holeH)}px;`}
              />
              <View
                className="native-guide__ring"
                style={`left:${l}px;top:${t}px;width:${holeW}px;height:${holeH}px;`}
              >
                <View className="native-guide__pulse" />
              </View>
              <Button
                className="native-guide__target"
                aria-label="进入信息录入引导"
                style={`left:${l}px;top:${t}px;width:${holeW}px;height:${holeH}px;`}
                onClick={() => void openNativeReporterGuidePage()}
              />
              <View className="native-guide__layer">
                <View
                  className={`native-guide__pointer${placeBelow ? '' : ' is-down'}`}
                  style={pointerStyle}
                />
                <View
                  className={`native-guide__card native-guide__card--${placeBelow ? 'below' : 'above'}`}
                  style={cardStyle}
                >
                  <View className="native-guide__meta">
                    <Text className="native-guide__page">信息录入引导 · 1/5</Text>
                    <Button
                      className="native-guide__skip"
                      hoverClass="is-pressed"
                      onClick={(event) => {
                        event.stopPropagation()
                        clearReporterGuideArmed()
                      }}
                    >
                      跳过引导
                    </Button>
                  </View>
                  <Text className="native-guide__title">选择一场比赛进入</Text>
                  <Text className="native-guide__body">
                    点击高亮的比赛卡片，前往比赛详情页体验开赛、赛况设置与赛果录入。
                  </Text>
                  <View className="native-guide__tap">
                    <View className="native-guide__tap-dot" />
                    <Text>点击高亮比赛进入</Text>
                  </View>
                </View>
              </View>
            </View>
          </RootPortal>
        )
      })()}
      {wide && (
        <WideScheduleAside
          primary={primary}
          schedule={data.schedule}
          tournamentId={data.tournamentId}
          today={today}
        />
      )}
      {filterOpen && (
        <NativeDialog
          title="筛选赛程"
          compact
          onClose={() => setFilterOpen(false)}
          footer={
            <>
              <Button
                className="native-button"
                onClick={() => setDraft({ ...emptyScheduleFilter, date: filter.date })}
              >
                重置
              </Button>
              <Button
                className="native-button native-button--primary"
                onClick={() => {
                  const hasSecondary = Boolean(
                    draft.team || draft.stage || draft.status !== 'all' || draft.primaryOnly,
                  )
                  const nextMatches = filterNativeSchedule(data.schedule, draft, primary?.id)
                  const nextGroups = nativeScheduleDayGroups(nextMatches, draft, today)
                  setFilter(draft)
                  jumpToDay(draft.date || (hasSecondary ? nextGroups[0]?.[0] || today : today))
                  setFilterOpen(false)
                }}
              >
                应用筛选
              </Button>
            </>
          }
        >
          <SelectRow
            label="球队"
            value={draft.team}
            options={[
              { value: '', label: '全部球队' },
              ...[...teams.values()].map((team) => ({ value: team.id, label: team.name })),
            ]}
            onChange={(team) => setDraft((value) => ({ ...value, team }))}
          />
          <SelectRow
            label="比赛阶段"
            value={draft.stage}
            options={[
              { value: '', label: '全部阶段' },
              ...stages.map((stage) => ({
                value: stage,
                label: stage === 'GROUP' ? '小组赛' : stage === 'KNOCKOUT' ? '淘汰赛' : stage,
              })),
            ]}
            onChange={(stage) => setDraft((value) => ({ ...value, stage }))}
          />
          <SelectRow
            label="比赛状态"
            value={draft.status}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'upcoming', label: '未开始' },
              { value: 'live', label: '进行中' },
              { value: 'finished', label: '已结束' },
            ]}
            onChange={(status) =>
              setDraft((value) => ({ ...value, status: status as NativeScheduleFilter['status'] }))
            }
          />
          <SelectRow
            label="日期排序"
            value={draft.descending ? 'desc' : 'asc'}
            options={[
              { value: 'asc', label: '正序' },
              { value: 'desc', label: '倒序' },
            ]}
            onChange={(order) => setDraft((value) => ({ ...value, descending: order === 'desc' }))}
          />
          <View className="native-select-row">
            <View>
              <Text>只看我的主队</Text>
              <Text className="native-note">{primary?.name ?? '登录并选择主队后可用'}</Text>
            </View>
            <Switch
              color="#376b45"
              checked={draft.primaryOnly}
              onChange={(event) => {
                if (event.detail.value && !primary) {
                  void Taro.showToast({ title: '请先登录并选择主队', icon: 'none' })
                  return
                }
                setDraft((value) => ({ ...value, primaryOnly: event.detail.value }))
              }}
            />
          </View>
        </NativeDialog>
      )}
      {selectOpen && (
        <NativeDialog title="选择赛程" onClose={() => setSelectOpen(false)}>
          {[{ id: 'all', name: '所有赛事' }, ...options].map((option) => (
            <Button
              key={option.id}
              className={
                scope === option.id
                  ? 'native-tournament-option is-selected'
                  : 'native-tournament-option'
              }
              onClick={() => {
                setSelectOpen(false)
                onTournament(option.id)
              }}
            >
              {option.name}
              {scope === option.id ? ' ✓' : ''}
            </Button>
          ))}
        </NativeDialog>
      )}
    </View>
  )
}
function SelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (value: string) => void
}) {
  const index = Math.max(
    0,
    options.findIndex((item) => item.value === value),
  )
  return (
    <View className="native-select-row">
      <Text>{label}</Text>
      <Picker
        mode="selector"
        range={options}
        rangeKey="label"
        value={index}
        onChange={(event) => onChange(options[Number(event.detail.value)]?.value ?? '')}
      >
        <View className="native-select">
          <Text>{options[index]?.label}</Text>
          <View className="native-select__chevron" />
        </View>
      </Picker>
    </View>
  )
}

/** Wide windows only: the website's right column (我的主队 + 赛事进程). */
function WideScheduleAside({
  primary,
  schedule,
  tournamentId,
  today,
}: {
  primary: TeamSummary | null
  schedule: ScheduleData['schedule']
  tournamentId: string
  today: string
}) {
  const next = primary
    ? schedule
        .filter(
          (match) =>
            (match.homeTeam?.id === primary.id || match.awayTeam?.id === primary.id) &&
            !['FINISHED', 'CONFIRMED', 'CANCELLED', 'ABANDONED'].includes(match.status) &&
            nativeMatchDate(match.scheduledStartAt) >= today,
        )
        .sort((a, b) => String(a.scheduledStartAt).localeCompare(String(b.scheduledStartAt)))[0]
    : undefined
  const knockout = schedule.filter(
    (match) =>
      match.stageType === 'KNOCKOUT' ||
      nativeMatchStage(match) === 'KNOCKOUT' ||
      nativeMatchStage(match).includes('淘汰'),
  ).length
  return (
    <View className="native-schedule-aside">
      <View className="native-schedule-aside__card">
        <View className="native-schedule-aside__head">
          <Text className="native-schedule-aside__title">我的主队</Text>
          {primary && (
            <Text
              className="native-schedule-aside__link"
              onClick={() => void openTeam(primary.id, tournamentId)}
            >
              查看球队主页 →
            </Text>
          )}
        </View>
        {primary ? (
          <View className="native-schedule-aside__team">
            <View className="native-schedule-aside__crest">
              <TeamCrest team={primary} size="medium" interactive={false} />
            </View>
            <View className="native-schedule-aside__copy">
              <Text className="native-schedule-aside__name">{primary.name}</Text>
              <Text className="native-schedule-aside__note">为每一场热爱而战</Text>
            </View>
          </View>
        ) : (
          <Text className="native-schedule-aside__empty">
            登录并选择主队后，这里会显示下一场比赛。
          </Text>
        )}
        {next && (
          <View className="native-schedule-aside__next">
            <Text className="native-schedule-aside__label">下一场比赛</Text>
            <Text className="native-schedule-aside__meta">
              {next.scheduledStartAt
                ? `${formatDate(next.scheduledStartAt)} · ${formatTime(next.scheduledStartAt)}`
                : '时间待定'}
            </Text>
            <Text className="native-schedule-aside__vs">
              {`${next.homeTeam?.shortName || next.homeTeam?.name || '待定'}  VS  ${next.awayTeam?.shortName || next.awayTeam?.name || '待定'}`}
            </Text>
            {next.venue && <Text className="native-schedule-aside__meta">{next.venue.name}</Text>}
          </View>
        )}
      </View>
      <View className="native-schedule-aside__card">
        <View className="native-schedule-aside__head">
          <Text className="native-schedule-aside__title">赛事进程</Text>
          <Text
            className="native-schedule-aside__link"
            onClick={() => {
              void switchNativeSection('data', undefined, 1).then(() =>
                Taro.nextTick(() => Taro.eventCenter.trigger('xiaoqiu:data:standings')),
              )
            }}
          >
            查看完整赛程 →
          </Text>
        </View>
        <Text className="native-schedule-aside__empty">
          {knockout ? `淘汰赛共 ${knockout} 场` : '暂无淘汰赛安排'}
        </Text>
      </View>
    </View>
  )
}
