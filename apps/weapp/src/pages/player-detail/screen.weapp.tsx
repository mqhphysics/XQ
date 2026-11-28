import {
  NativeContentPager,
  measureNativeContent,
} from '../../components/native-navigation/content-pager.weapp'
import { Button, ScrollView, Text, View } from '@tarojs/components'
import Taro, { getCurrentInstance } from '@tarojs/taro'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useNativeRefreshTask } from '../../features/product/native-refresh.weapp'
import { PublicShell } from '../../components/public-shell'
import { DataState } from '../../components/public-ui'
import { PostCard, TeamCrest } from '../../components/product-ui'
import { NativeEntitySchedule } from '../../components/native-ui/entity-schedule.weapp'
import {
  NativeDetailTabs,
  NativeFacts,
  NativeProfileCover,
  NativeStats,
} from '../../components/native-navigation/profile-parts.weapp'
import { useNativeRouteState } from '../../features/native-navigation/index.weapp'
import {
  peekNativeProduct,
  subscribeProductUpdates,
} from '../../features/product/product.repository'
import { formatPlayerAppearance } from '../../features/product/entity-tournaments.logic'
import { loadNativePlayerDetail } from '../../features/product/entity-tournaments.weapp'
import { footLabel, positionLabel } from '../../features/product/product.format'
import { openTeam } from '../../features/product/team-navigation'
import { openPost } from '../../features/product/post-navigation'
import type { PlayerDetailResponse } from '../../features/product/product.types'
import { NativeSelfPlayerDialog } from '../me/identities.weapp'
import { NativePlayerFace } from '../../components/native-ui/player-face.weapp'
import { NativePlayerRadar } from '../../components/native-ui/player-radar.weapp'
import { useNativeCurrentUser } from '../../features/product/current-user.weapp'
import { ownsNativePlayer } from '../../features/product/native-profile.logic.weapp'
import {
  guidePlayerEvent,
  type GuidePlayerCommand,
} from '../../features/getting-started/flow.logic.weapp'

const tabs = ['数据', '赛程', '动态', '资料']

export default function NativePlayerScreen({
  playerId: suppliedPlayer,
  tournamentId: suppliedTournament,
  compact = false,
}: { playerId?: string | undefined; tournamentId?: string | undefined; compact?: boolean } = {}) {
  const params = getCurrentInstance().router?.params,
    playerId = suppliedPlayer || params?.playerId || '',
    tournamentId = suppliedTournament || params?.tournamentId || ''
  const playerPath = `/public/players/${encodeURIComponent(playerId)}${tournamentId ? `?tournamentId=${encodeURIComponent(tournamentId)}` : ''}`
  const [player, setPlayer] = useNativeRouteState<PlayerDetailResponse | null>(
      'player-data',
      peekNativeProduct<PlayerDetailResponse>(playerPath) || null,
    ),
    [tab, setTab] = useNativeRouteState('player-tab-v2', 0)
  const panelId = 'player-panels-' + useId().replace(/[^a-z0-9]/gi, '')
  const [panelHeight, setPanelHeight] = useState(() =>
    Math.max(140, Taro.getWindowInfo().windowHeight - 340),
  )
  useEffect(() => {
    if (!player) return
    const measure = () =>
      Taro.nextTick(() => {
        const selector = '#' + panelId
        Taro.createSelectorQuery()
          .select(selector)
          .boundingClientRect()
          .select('.native-detail-host >>> ' + selector)
          .boundingClientRect()
          .exec((values: Array<{ top?: number } | null>) => {
            const top = values.find((value) => typeof value?.top === 'number')?.top
            if (top === undefined || top < 0) return
            const win = Taro.getWindowInfo()
            setPanelHeight(
              Math.max(140, Math.floor((win.safeArea?.bottom ?? win.windowHeight) - top) - 12),
            )
          })
      })
    measure()
    Taro.onWindowResize(measure)
    return () => {
      Taro.offWindowResize(measure)
    }
  }, [panelId, player])
  const [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0),
    [editing, setEditing] = useState(false)
  const [resolvedTournamentId, setResolvedTournamentId] = useState(tournamentId)
  const activeTournamentId = resolvedTournamentId || tournamentId
  const user = useNativeCurrentUser()
  const ownPlayer = ownsNativePlayer(user, player)
  const loadSequence = useRef(0)
  /* The first-use guide opens and closes the own-profile editor while it explains it. */
  useEffect(() => {
    if (!ownPlayer) return
    const command = (kind: GuidePlayerCommand) => {
      if (kind === 'edit') setEditing(true)
      else if (kind === 'close') setEditing(false)
    }
    Taro.eventCenter.on(guidePlayerEvent, command)
    return () => {
      Taro.eventCenter.off(guidePlayerEvent, command)
    }
  }, [ownPlayer])
  const load = useCallback(async () => {
    const ticket = ++loadSequence.current
    try {
      const value = await loadNativePlayerDetail(playerId, tournamentId || undefined)
      if (ticket === loadSequence.current) {
        setPlayer(value.detail)
        setResolvedTournamentId(value.tournamentId || tournamentId)
        setError('')
        Taro.nextTick(measureNativeContent)
      }
    } catch (issue) {
      if (ticket === loadSequence.current)
        setError(issue instanceof Error ? issue.message : '档案读取失败')
    }
  }, [playerId, tournamentId, attempt, setPlayer])
  useNativeRefreshTask(load, true)
  useEffect(() => {
    void load()
    const unsubscribe = subscribeProductUpdates(
      (path) => path === playerPath,
      () => {
        const fresh = peekNativeProduct<PlayerDetailResponse>(playerPath)
        if (fresh) {
          setPlayer(fresh)
          Taro.nextTick(measureNativeContent)
        }
      },
    )
    return () => {
      loadSequence.current++
      unsubscribe()
    }
  }, [load, playerPath, setPlayer])
  return (
    <PublicShell
      active="data"
      showBack
      tournamentId={activeTournamentId}
      nativeBackTitle="球员详情"
    >
      {!player && !error && <DataState kind="loading" title="正在读取球员档案" />}
      {error && (
        <DataState
          kind="error"
          title="球员档案暂不可用"
          description={error}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      )}
      {player && (
        <View className="native-player-detail">
          <NativeProfileCover player src={player.coverUrl} compact={compact}>
            <View className="native-profile-portrait">
              <NativePlayerFace
                playerId={player.id}
                tournamentId={activeTournamentId}
                name={player.displayName}
                avatarUrl={player.avatarUrl}
                portraitUrl={player.portraitUrl}
                preferProvided
                fill
              />
            </View>
            <View className="native-profile-cover__copy">
              <Text>{player.displayName}</Text>
              <Text>
                {player.shirtNumber ? `${player.shirtNumber} 号 · ` : ''}
                {positionLabel(player.position)}
              </Text>
              {player.team && (
                <Button
                  className="native-player-team"
                  onClick={() => void openTeam(player.team!.id, activeTournamentId)}
                >
                  <TeamCrest team={player.team} interactive={false} size="small" />
                  <Text>{player.team.name}</Text>
                </Button>
              )}
            </View>
          </NativeProfileCover>
          {ownPlayer && (
            <Button
              id="native-guide-player-edit"
              className="native-button native-player-edit"
              onClick={() => setEditing(true)}
            >
              编辑球员资料
            </Button>
          )}
          <NativeDetailTabs tabs={tabs} selected={tab} onSelect={setTab} />
          <View id={panelId}>
            <NativeContentPager
              index={tab}
              onSelect={setTab}
              viewportHeight={panelHeight}
              pages={[
                <>
                  {player.posts?.length ? (
                    player.posts.map((post) => (
                      <PostCard key={post.id} post={post} onOpen={() => void openPost(post.id)} />
                    ))
                  ) : (
                    <Text className="native-profile-copy">暂无球员动态</Text>
                  )}
                </>,
                <NativeEntitySchedule
                  entityKey={`player:${playerId}`}
                  matches={player.recentMatches}
                  active={tab === 1}
                  compact={compact}
                  viewportHeight={panelHeight}
                  emptyText="暂无赛程"
                  perspectiveTeamIds={player.team ? [player.team.id] : []}
                  renderMeta={(match) => ({
                    appearanceLabel: formatPlayerAppearance(match),
                    appearanceTeamId: match.playerTeamId ?? player.team?.id ?? null,
                  })}
                />,
                <>
                  <NativeStats
                    values={[
                      ['出场', player.stats.appearances],
                      ['首发', player.stats.starts],
                      ['分钟', player.stats.minutes],
                      ['进球', player.stats.goals],
                      ['助攻', player.stats.assists],
                      ['黄 / 红牌', `${player.stats.yellowCards} / ${player.stats.redCards}`],
                    ]}
                  />
                  <Text className="native-profile-section-title">五维能力</Text>
                  {(
                    [
                      ['射门', player.abilities.shooting],
                      ['速度', player.abilities.speed],
                      ['盘带', player.abilities.dribbling],
                      ['传球', player.abilities.passing],
                      ['防守', player.abilities.defending],
                    ] as const
                  ).map(([label, value]) => (
                    <View className="native-ability" key={label}>
                      <Text>{label}</Text>
                      <View>
                        <View style={`width:${Math.max(0, Math.min(value || 0, 100))}%;`} />
                      </View>
                      <Text>{value ?? '—'}</Text>
                    </View>
                  ))}
                  <NativePlayerRadar abilities={player.abilities} active={tab === 0} />
                </>,
                <>
                  <NativeFacts
                    values={[
                      ['年级', player.academicYear || '未填写'],
                      ['专业', player.major || '未填写'],
                      ['身高', player.heightCm ? `${player.heightCm} cm` : '未填写'],
                      ['惯用脚', footLabel(player.dominantFoot)],
                      ['家乡', player.hometown || '未填写'],
                      ['位置', positionLabel(player.position)],
                    ]}
                  />
                  <Text className="native-profile-section-title">个人简介</Text>
                  <Text className="native-profile-copy">
                    {player.bio || '这位球员暂时没有填写简介'}
                  </Text>
                </>,
              ].map((_, index, list) => {
                const page = list[[2, 1, 0, 3][index]!]
                return index === 1 ? (
                  page
                ) : (
                  <ScrollView
                    scrollY
                    enhanced
                    showScrollbar={false}
                    style={`height:${panelHeight}px;`}
                  >
                    {page}
                  </ScrollView>
                )
              })}
            />
          </View>
          {editing && user && ownPlayer && (
            <NativeSelfPlayerDialog
              playerId={playerId}
              user={user}
              tournamentId={activeTournamentId}
              onClose={() => setEditing(false)}
              onSaved={() => setAttempt((value) => value + 1)}
            />
          )}
        </View>
      )}
    </PublicShell>
  )
}
