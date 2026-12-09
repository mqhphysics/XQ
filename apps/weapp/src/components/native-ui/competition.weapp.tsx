import { Button, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNativeRefreshTask } from '../../features/product/native-refresh.weapp'
import {
  loadCompetition,
  peekCompetition,
  peekNativeProduct,
  ProductApiError,
  subscribeProductUpdates,
} from '../../features/product/product.repository'
import type { CompetitionDataResponse, HomeResponse } from '../../features/product/product.types'
import { NativeDialog } from './index.weapp'
import { campusRepository } from '../../features/campus/campus.repository.h5'
import {
  realTournaments,
  peekViewerDataTournament,
  viewerDataTournament,
} from '../../features/product/competition-scope.weapp'
import { useNativeCurrentUser } from '../../features/product/current-user.weapp'
import { useNativePanelVisible } from '../native-navigation/panel-context.weapp'
import {
  setNativeTournamentId,
  useNativeTournamentId,
} from '../../features/native-navigation/index.weapp'

type CompetitionState =
  | { phase: 'loading' }
  | { phase: 'failed'; message: string }
  | { phase: 'ready'; data: CompetitionDataResponse }

function connectionUnavailable(error: unknown) {
  return error instanceof ProductApiError && (error.statusCode === 0 || error.statusCode >= 500)
}
export function useNativeCompetition({ viewerDefault = false }: { viewerDefault?: boolean } = {}) {
  const routeId = useNativeTournamentId()
  const user = useNativeCurrentUser()
  const owner = `${user?.organizationId || 'public'}:${user?.id || 'visitor'}:${user?.linkedPlayer?.id || ''}`
  const requested = useRef<string | undefined>(routeId)
  const sequence = useRef(0)
  const [state, setState] = useState<CompetitionState>(() => {
    const id = routeId || (viewerDefault ? peekViewerDataTournament() : undefined)
    const cached = viewerDefault && !id ? undefined : peekCompetition(id)
    return cached ? { phase: 'ready', data: cached } : { phase: 'loading' }
  })
  const load = useCallback(async () => {
    const ticket = ++sequence.current
    const hint = routeId || (viewerDefault ? peekViewerDataTournament() : undefined)
    const cached = viewerDefault && !hint ? undefined : peekCompetition(hint)
    requested.current = hint
    setState((previous) =>
      cached && previous.phase === 'ready' && previous.data === cached
        ? previous
        : cached
          ? { phase: 'ready', data: cached }
          : { phase: 'loading' },
    )
    try {
      const id =
        !routeId && viewerDefault
          ? await viewerDataTournament().catch((error: unknown) => {
              if (error instanceof ProductApiError && [401, 403, 409].includes(error.statusCode))
                throw error
              if (!hint && connectionUnavailable(error)) {
                const home = peekNativeProduct<HomeResponse>('/public/home')
                if (home && !user?.linkedPlayer?.id) return home.tournament.id
                throw error
              }
              return hint
            })
          : routeId
      if (ticket !== sequence.current) return
      requested.current = id
      const data = await loadCompetition(id)
      if (ticket === sequence.current) {
        requested.current = data.tournament.id
        setState({ phase: 'ready', data })
      }
    } catch (error) {
      if (ticket !== sequence.current) return
      if (cached && cached.tournament.id === requested.current && connectionUnavailable(error)) {
        setState({ phase: 'ready', data: cached })
        void Taro.showToast({ title: '暂时无法更新，已显示上次数据', icon: 'none' })
        return
      }
      requested.current = undefined
      setState({
        phase: 'failed',
        message: error instanceof Error ? error.message : '赛事读取失败',
      })
    }
  }, [routeId, viewerDefault, user?.linkedPlayer?.id])
  useNativeRefreshTask(load, true)
  useEffect(
    () =>
      subscribeProductUpdates(
        (path) =>
          !!requested.current &&
          path === `/public/tournaments/${encodeURIComponent(requested.current)}/competition-data`,
        () => {
          const fresh = peekCompetition(requested.current)
          if (fresh && fresh.tournament.id === requested.current)
            setState({ phase: 'ready', data: fresh })
        },
      ),
    [],
  )
  useEffect(() => {
    void load()
    const unsubscribe =
      viewerDefault && !routeId
        ? subscribeProductUpdates(
            (path) => path === '/public/competition-catalog',
            () => {
              if (requested.current && peekViewerDataTournament() !== requested.current) void load()
            },
          )
        : undefined
    return () => {
      sequence.current++
      unsubscribe?.()
    }
  }, [load, routeId, viewerDefault, owner])
  return {
    state,
    load,
    selectTournament: (id: string) => setNativeTournamentId(id),
    tournamentId: state.phase === 'ready' ? state.data.tournament.id : routeId,
  }
}

export function NativeTournamentSelect({
  data,
  onSelect,
  season = false,
}: {
  data: CompetitionDataResponse
  onSelect: (id: string) => void
  season?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [realIds, setRealIds] = useState<Set<string> | null>(null)
  useEffect(() => {
    let active = true
    void campusRepository
      .catalog()
      .then((catalog) => {
        if (active) setRealIds(new Set(realTournaments(catalog).map((t) => t.id)))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  const seasons = data.seasons.filter((season) =>
    realIds
      ? realIds.has(season.tournamentId)
      : !/演示|DEMO/i.test(season.seasonName + ' ' + season.tournamentName),
  )
  return (
    <>
      <Button className="native-select" onClick={() => setOpen(true)} aria-label="切换赛事">
        {season ? (
          <View className="native-season-copy">
            <Text>{data.tournament.seasonName}</Text>
            <Text>{data.tournament.name}</Text>
          </View>
        ) : (
          <Text>{data.tournament.name}</Text>
        )}
        <View className="native-select__chevron" />
      </Button>
      {open && (
        <NativeDialog title="选择赛事" compact={seasons.length <= 4} onClose={() => setOpen(false)}>
          {seasons.map((season) => (
            <Button
              key={season.tournamentId}
              className={`native-tournament-option${season.tournamentId === data.tournament.id ? ' is-selected' : ''}`}
              disabled={season.status === 'DRAFT'}
              onClick={() => {
                setOpen(false)
                onSelect(season.tournamentId)
              }}
            >
              <View>
                <Text>
                  {season.year} · {season.tournamentName}
                </Text>
                <Text className="native-note">
                  {season.status === 'DRAFT' ? '尚未发布' : season.seasonName}
                </Text>
              </View>
              <Text>{season.tournamentId === data.tournament.id ? '✓' : '›'}</Text>
            </Button>
          ))}
        </NativeDialog>
      )}
    </>
  )
}

export function useNativePanelHeight(selector: string) {
  const [height, setHeight] = useState(360)
  const visible = useNativePanelVisible()
  useEffect(() => {
    if (!visible) return
    let alive = true
    const measure = () =>
      Taro.nextTick(() => {
        const query = Taro.createSelectorQuery()
        let top = 0,
          bottom = 0
        query.select(selector).boundingClientRect((rect) => {
          top = (rect as { top?: number })?.top ?? 0
        })
        query.select('.mobile-tabbar').boundingClientRect((rect) => {
          bottom = (rect as { top?: number })?.top ?? 0
        })
        query.exec(() => {
          if (alive && top && bottom) setHeight(Math.max(120, bottom - top - 8))
        })
      })
    const timer = setTimeout(measure, 80)
    Taro.onWindowResize(measure)
    return () => {
      alive = false
      clearTimeout(timer)
      Taro.offWindowResize(measure)
    }
  }, [selector, visible])
  return height
}
