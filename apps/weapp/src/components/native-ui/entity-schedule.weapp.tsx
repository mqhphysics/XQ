import { Image, ScrollView, Text, View } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MatchSummary, TeamSummary } from '../../features/product/product.types'
import { resolveMediaUrl, sizedMediaUrl } from '../../features/product/product.repository'
import { demoCrestUrl } from '../../features/product/demo-media'
import { openMatch } from '../../features/product/match-navigation'
import {
  compactAppearanceTag,
  entityMatchDate,
  formatEntityRowDateTime,
  formatEntityRowSubMeta,
  groupEntitySchedule,
  resolveEntityScorePill,
} from '../../features/product/entity-schedule.logic'
import { NativeDetailActiveContext } from '../../features/native-navigation/detail-context.weapp'
import { useNativePanelVisible } from '../native-navigation/panel-context.weapp'
import { measureNativeContent } from '../native-navigation/content-pager.weapp'
import { nativeHeaderMetrics } from '../public-shell/native-header-metrics.weapp'
import { TbdCrest } from '../tbd-team'

export interface EntityScheduleRowMeta {
  appearanceLabel?: string | undefined
  appearanceTeamId?: string | null | undefined
}

const sessionPositions = new Map<string, number>()
const DESIGN_MONTH_HEADER_HEIGHT = 58
const DESIGN_ENTITY_ROW_HEIGHT = 108

function EntityCrest({ team }: { team: TeamSummary | null }) {
  const [failedSrc, setFailedSrc] = useState<string>()
  const rawSrc = resolveMediaUrl(team?.crestUrl ?? (team ? demoCrestUrl(team.teamCode) : null))
  const src = sizedMediaUrl(rawSrc, 96) ?? rawSrc
  if (!team) return <TbdCrest className="native-entity-row__crest" size="small" />
  return src && src !== failedSrc ? (
    <Image
      className="native-entity-row__crest"
      mode="aspectFit"
      src={src}
      onError={() => setFailedSrc(src)}
    />
  ) : (
    <TbdCrest className="native-entity-row__crest" size="small" />
  )
}

export function NativeEntitySchedule<T extends MatchSummary>({
  entityKey,
  matches,
  active,
  wide = false,
  compact = false,
  viewportHeight,
  emptyText = '暂无赛程',
  perspectiveTeamIds = [],
  renderMeta,
}: {
  entityKey: string
  matches: readonly T[]
  active: boolean
  wide?: boolean
  compact?: boolean
  viewportHeight?: number
  emptyText?: string
  perspectiveTeamIds?: readonly string[] | undefined
  renderMeta?: ((match: T) => EntityScheduleRowMeta) | undefined
}) {
  const rawId = useId().replace(/[^a-z0-9]/gi, '')
  const scrollId = `native-entity-sched-${rawId}`
  const panelVisible = useNativePanelVisible()
  const detailActive = useContext(NativeDetailActiveContext)
  const canAnchor = active && panelVisible && detailActive
  const [today, setToday] = useState(() => entityMatchDate(new Date().toISOString()))
  useDidShow(() => setToday(entityMatchDate(new Date().toISOString())))

  const { groups, initialFocusMonth, focusMonthIndex, inferredRounds } = useMemo(
    () => groupEntitySchedule(matches, today),
    [matches, today],
  )

  const totalMatches = useMemo(() => groups.reduce((sum, g) => sum + g.matches.length, 0), [groups])
  const scrollable = !!viewportHeight || totalMatches > 4 || groups.length > 1
  const needsScrollAnchor = scrollable && focusMonthIndex > 0

  const [scrollHeight, setScrollHeight] = useState(0)
  const manuallyScrolled = useRef(false)
  const initialPosition = useRef<{ key: string; top: number } | null>(null)

  const layoutMetrics = useMemo(() => {
    const win = Taro.getWindowInfo?.()
    const winW = win?.windowWidth || 375
    const winH = win?.windowHeight || 720
    const unit = wide ? 0.5 : winW / 750
    const headerH = nativeHeaderMetrics().height
    const estimatedTop = Math.round(headerH + (compact ? 380 * unit : 44 + 410 * unit))
    const maxBottom = compact
      ? winH - Math.round(136 * unit) - 12
      : (win?.safeArea?.bottom || winH) - 16
    const maxScrollHeight = Math.max(260, Math.floor(maxBottom - estimatedTop))
    const precedingPx = Math.round(
      groups
        .slice(0, Math.max(0, focusMonthIndex))
        .reduce(
          (sum, g) =>
            sum + DESIGN_MONTH_HEADER_HEIGHT + g.matches.length * DESIGN_ENTITY_ROW_HEIGHT,
          0,
        ) * unit,
    )
    const focusAndAfterPx = Math.round(
      groups
        .slice(Math.max(0, focusMonthIndex))
        .reduce(
          (sum, g) =>
            sum + DESIGN_MONTH_HEADER_HEIGHT + g.matches.length * DESIGN_ENTITY_ROW_HEIGHT,
          0,
        ) * unit,
    )
    return {
      unit,
      winH,
      maxBottom,
      maxScrollHeight,
      precedingPx,
      focusAndAfterPx,
    }
  }, [compact, wide, groups, focusMonthIndex])

  useEffect(() => {
    if (!canAnchor) return
    const timer = setTimeout(() => {
      Taro.nextTick(() => {
        measureNativeContent()
      })
    }, 80)
    return () => clearTimeout(timer)
  }, [canAnchor, entityKey, groups.length, totalMatches])

  useEffect(() => {
    if (viewportHeight || !scrollable || !canAnchor || !initialFocusMonth) return
    let cancelled = false
    const timer = setTimeout(() => {
      Taro.nextTick(() => {
        if (cancelled) return
        const query = Taro.createSelectorQuery()
        let top = 0
        let nestedTop = 0
        let bottom = 0
        query.select(`#${scrollId}`).boundingClientRect((rect) => {
          top = (rect as { top?: number } | null)?.top ?? 0
        })
        query.select(`.native-detail-host >>> #${scrollId}`).boundingClientRect((rect) => {
          nestedTop = (rect as { top?: number } | null)?.top ?? 0
        })
        if (compact) {
          query.select('.mobile-tabbar').boundingClientRect((rect) => {
            bottom = (rect as { top?: number } | null)?.top ?? 0
          })
        }
        query.exec(() => {
          if (cancelled) return
          const resolvedTop = Math.max(top, nestedTop)
          const usableBottom =
            compact && bottom > resolvedTop + 120 ? bottom - 12 : layoutMetrics.maxBottom
          const measured =
            resolvedTop > 40
              ? Math.floor(usableBottom - resolvedTop)
              : layoutMetrics.maxScrollHeight
          const computed = Math.max(260, Math.min(measured, layoutMetrics.maxScrollHeight + 48))
          const clamped = viewportHeight || (wide ? Math.min(540, computed) : computed)
          setScrollHeight(clamped)
          Taro.nextTick(() => {
            measureNativeContent()
          })
        })
      })
    }, 60)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    scrollable,
    canAnchor,
    initialFocusMonth,
    entityKey,
    scrollId,
    wide,
    compact,
    layoutMetrics,
    viewportHeight,
  ])

  // Set one initial native offset. Refreshes and panel visibility never reposition a mounted list.
  if (groups.length && initialPosition.current?.key !== entityKey) {
    manuallyScrolled.current = false
    initialPosition.current = {
      key: entityKey,
      top: sessionPositions.get(entityKey + today) ?? layoutMetrics.precedingPx,
    }
  }

  if (!groups.length) {
    return <Text className="native-profile-copy">{emptyText}</Text>
  }

  const listHeight = viewportHeight || scrollHeight || layoutMetrics.maxScrollHeight
  const bottomSpacer =
    scrollable && needsScrollAnchor ? Math.max(0, listHeight - layoutMetrics.focusAndAfterPx) : 0

  const content = (
    <View className="native-entity-schedule__card">
      {groups.map((group) => (
        <View
          className="native-entity-month"
          id={`${scrollId}-month-${group.month}`}
          key={group.month}
        >
          <View className="native-entity-month__header">
            <Text>{group.title}</Text>
          </View>
          <View className="native-entity-month__list">
            {group.matches.map((match) => {
              const extra = renderMeta?.(match)
              const rowPerspective = [
                ...(extra?.appearanceTeamId ? [extra.appearanceTeamId] : []),
                ...perspectiveTeamIds,
              ]
              const pill = resolveEntityScorePill(match, rowPerspective)
              const appTag = compactAppearanceTag(extra?.appearanceLabel)
              const subMeta = formatEntityRowSubMeta(match, inferredRounds[match.id])
              return (
                <View
                  key={match.id}
                  id={`${scrollId}-match-${match.id}`}
                  role="button"
                  className={`native-entity-row${match.status === 'LIVE' ? ' is-live' : ''}`}
                  hoverClass="native-entity-row--press"
                  hoverStartTime={0}
                  hoverStayTime={60}
                  onClick={() => void openMatch(match.id, match.tournamentId)}
                  aria-label={`${match.homeTeam?.name ?? '待定'}对${match.awayTeam?.name ?? '待定'}`}
                >
                  <View className="native-entity-row__info">
                    <Text className="native-entity-row__datetime">
                      {formatEntityRowDateTime(match.scheduledStartAt)}
                    </Text>
                    {(subMeta || appTag) && (
                      <View className="native-entity-row__sub">
                        {subMeta ? (
                          <Text className="native-entity-row__meta-text">{subMeta}</Text>
                        ) : null}
                        {appTag ? <Text className="native-entity-row__app">{appTag}</Text> : null}
                      </View>
                    )}
                  </View>
                  <View className="native-entity-row__matchup">
                    <View className="native-entity-row__side native-entity-row__side--home">
                      <Text className="native-entity-row__team">
                        {match.homeTeam?.shortName || match.homeTeam?.name || '待定'}
                      </Text>
                      <EntityCrest team={match.homeTeam} />
                    </View>
                    <View className="native-entity-row__center">
                      <View
                        className={`native-entity-row__pill native-entity-row__pill--${pill.tone}`}
                      >
                        <Text>{pill.label}</Text>
                      </View>
                      {pill.penaltyText ? (
                        <Text className="native-entity-row__pen">{pill.penaltyText}</Text>
                      ) : null}
                    </View>
                    <View className="native-entity-row__side native-entity-row__side--away">
                      <EntityCrest team={match.awayTeam} />
                      <Text className="native-entity-row__team">
                        {match.awayTeam?.shortName || match.awayTeam?.name || '待定'}
                      </Text>
                    </View>
                  </View>
                </View>
              )
            })}
          </View>
        </View>
      ))}
    </View>
  )

  if (!scrollable) {
    return <View className="native-entity-schedule native-entity-schedule--card">{content}</View>
  }

  return (
    <ScrollView
      id={scrollId}
      className="native-entity-schedule native-entity-schedule--scroll"
      scrollY
      enhanced
      showScrollbar={false}
      key={entityKey}
      scrollTop={initialPosition.current?.top ?? 0}
      onTouchMove={() => {
        manuallyScrolled.current = true
      }}
      onScroll={(event) => {
        if (!manuallyScrolled.current || !canAnchor) return
        const key = entityKey + today
        if (!sessionPositions.has(key) && sessionPositions.size >= 40)
          sessionPositions.delete(sessionPositions.keys().next().value!)
        sessionPositions.set(key, event.detail.scrollTop)
      }}
      scrollWithAnimation={false}
      style={`height:${listHeight}px;`}
    >
      {content}
      {bottomSpacer > 0 && (
        <View className="native-entity-schedule__spacer" style={`height:${bottomSpacer}px;`} />
      )}
    </ScrollView>
  )
}
