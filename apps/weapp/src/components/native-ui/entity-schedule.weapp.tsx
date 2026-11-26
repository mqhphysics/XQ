import { Button, Image, ScrollView, Text, View } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MatchSummary, TeamSummary } from '../../features/product/product.types'
import { resolveMediaUrl } from '../../features/product/product.repository'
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
import { TbdCrest } from '../tbd-team'

export interface EntityScheduleRowMeta {
  appearanceLabel?: string | undefined
  appearanceTeamId?: string | null | undefined
}

function EntityCrest({ team }: { team: TeamSummary | null }) {
  const [failed, setFailed] = useState(false)
  const src = resolveMediaUrl(team?.crestUrl ?? (team ? demoCrestUrl(team.teamCode) : null))
  if (!team) return <TbdCrest className="native-entity-row__crest" size="small" />
  return src && !failed ? (
    <Image
      className="native-entity-row__crest"
      mode="aspectFit"
      src={src}
      onError={() => setFailed(true)}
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
  emptyText = '暂无赛程',
  perspectiveTeamIds = [],
  renderMeta,
}: {
  entityKey: string
  matches: readonly T[]
  active: boolean
  wide?: boolean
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

  const {
    groups,
    initialFocusMonth,
    initialFocusMatchId,
    focusMonthIndex,
    focusMatchIndexInMonth,
  } = useMemo(() => groupEntitySchedule(matches, today), [matches, today])

  const totalMatches = useMemo(
    () => groups.reduce((sum, g) => sum + g.matches.length, 0),
    [groups],
  )
  const scrollable = totalMatches > 4 || groups.length > 1
  const anchorToMatch = scrollable && focusMatchIndexInMonth >= 4 && Boolean(initialFocusMatchId)
  const needsScrollAnchor = scrollable && (focusMonthIndex > 0 || anchorToMatch)

  const [scrollHeight, setScrollHeight] = useState(0)
  const [scrollTopValue, setScrollTopValue] = useState(0)
  const [scrollTarget, setScrollTarget] = useState('')
  const [positioned, setPositioned] = useState(() => !needsScrollAnchor)
  const initializedKey = useRef('')

  useEffect(() => {
    initializedKey.current = ''
    setScrollHeight(0)
    setScrollTopValue(0)
    setScrollTarget('')
    setPositioned(!needsScrollAnchor)
  }, [entityKey, needsScrollAnchor])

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
    if (!scrollable || !canAnchor || !initialFocusMonth) return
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
        query.select('.mobile-tabbar').boundingClientRect((rect) => {
          bottom = (rect as { top?: number } | null)?.top ?? 0
        })
        query.exec(() => {
          if (cancelled) return
          const resolvedTop = Math.max(top, nestedTop)
          const windowHeight = Taro.getWindowInfo?.().windowHeight || 720
          const usableBottom = bottom > resolvedTop + 120 ? bottom - 12 : windowHeight - 16
          const computed = Math.max(
            360,
            resolvedTop > 0 ? Math.floor(usableBottom - resolvedTop) : Math.max(360, windowHeight - 180),
          )
          const clamped = wide ? Math.min(540, computed) : computed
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
  }, [scrollable, canAnchor, initialFocusMonth, entityKey, scrollId, wide])

  useEffect(() => {
    if (!scrollable || !scrollHeight || !needsScrollAnchor || !canAnchor || !initialFocusMonth) return
    const anchorDomId = anchorToMatch
      ? `${scrollId}-match-${initialFocusMatchId}`
      : `${scrollId}-month-${initialFocusMonth}`
    const signature = `${entityKey}:${anchorDomId}`
    if (initializedKey.current === signature) return
    let cancelled = false
    const fallbackTimer = setTimeout(() => {
      if (cancelled) return
      initializedKey.current = signature
      setPositioned(true)
      setScrollTarget('')
      measureNativeContent()
    }, 240)
    const timer = setTimeout(() => {
      Taro.nextTick(() => {
        if (cancelled) return
        const query = Taro.createSelectorQuery()
        query.select(`#${scrollId}`).boundingClientRect()
        query.select(`.native-detail-host >>> #${scrollId}`).boundingClientRect()
        query.select(`#${anchorDomId}`).boundingClientRect()
        query.select(`.native-detail-host >>> #${anchorDomId}`).boundingClientRect()
        query.exec((results: Array<{ top?: number } | null>) => {
          if (cancelled) return
          const listRect =
            results?.[0] && typeof results[0].top === 'number'
              ? results[0]
              : results?.[1] && typeof results[1].top === 'number'
                ? results[1]
                : null
          const targetRect =
            results?.[2] && typeof results[2].top === 'number'
              ? results[2]
              : results?.[3] && typeof results[3].top === 'number'
                ? results[3]
                : null
          const stickyClearance = anchorToMatch ? 36 : 0
          const offset =
            listRect && targetRect && targetRect.top! > listRect.top! + stickyClearance
              ? Math.max(0, Math.round(targetRect.top! - listRect.top! - stickyClearance))
              : 0
          setScrollTopValue(offset)
          if (!anchorToMatch) setScrollTarget(anchorDomId)
          Taro.nextTick(() => {
            Taro.createSelectorQuery()
              .select(`#${scrollId}`)
              .scrollOffset()
              .exec(() => {
                if (cancelled) return
                clearTimeout(fallbackTimer)
                initializedKey.current = signature
                setPositioned(true)
                setScrollTarget('')
                measureNativeContent()
              })
          })
        })
      })
    }, 40)
    return () => {
      cancelled = true
      clearTimeout(timer)
      clearTimeout(fallbackTimer)
    }
  }, [
    scrollable,
    scrollHeight,
    needsScrollAnchor,
    anchorToMatch,
    canAnchor,
    initialFocusMonth,
    initialFocusMatchId,
    entityKey,
    scrollId,
  ])

  if (!groups.length) {
    return <Text className="native-profile-copy">{emptyText}</Text>
  }

  const content = groups.map((group) => (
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
          const subMeta = formatEntityRowSubMeta(match)
          return (
            <Button
              key={match.id}
              id={`${scrollId}-match-${match.id}`}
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
                  <View className={`native-entity-row__pill native-entity-row__pill--${pill.tone}`}>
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
            </Button>
          )
        })}
      </View>
    </View>
  ))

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
      scrollTop={scrollTopValue}
      scrollIntoView={scrollTarget}
      scrollWithAnimation={false}
      style={`${scrollHeight ? `height:${scrollHeight}px;` : ''}${positioned ? '' : 'visibility:hidden;'}`}
      onScroll={() => {
        if (initializedKey.current && scrollTarget) setScrollTarget('')
      }}
    >
      {content}
    </ScrollView>
  )
}
