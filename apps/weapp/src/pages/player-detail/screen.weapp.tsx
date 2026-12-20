import {
  NativeContentPager,
  measureNativeContent,
  useNativePanelViewport,
} from '../../components/native-navigation/content-pager.weapp'
import { Button, Text, View } from '@tarojs/components'
import Taro, { getCurrentInstance } from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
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
import { openMatch } from '../../features/product/match-navigation'
import { openPost } from '../../features/product/post-navigation'
import type { PlayerDetailResponse } from '../../features/product/product.types'
import { NativeSelfPlayerDialog } from '../me/identities.weapp'
import { NativePlayerFace } from '../../components/native-ui/player-face.weapp'
import { NativePlayerRadar } from '../../components/native-ui/player-radar.weapp'
import { useNativeCurrentUser } from '../../features/product/current-user.weapp'
import { ownsNativePlayer } from '../../features/product/native-profile.logic.weapp'
import { refereeApi, type RefereeProfile } from '../../features/referee-profile/repository.weapp'
import { NativeRefereePanel } from '../../features/referee-profile/panel.weapp'
import {
  guidePlayerEvent,
  type GuidePlayerCommand,
} from '../../features/getting-started/flow.logic.weapp'

const baseTabs = ['数据', '赛程', '动态', '资料']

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
  const panel = useNativePanelViewport(!!player, compact ? 66 : 12)
  const [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0),
    [editing, setEditing] = useState(false)
  const [resolvedTournamentId, setResolvedTournamentId] = useState(tournamentId)
  const activeTournamentId = resolvedTournamentId || tournamentId
  const user = useNativeCurrentUser()
  const ownPlayer = ownsNativePlayer(user, player)
  const [referee, setReferee] = useState<RefereeProfile | null>(null)
  useEffect(() => {
    if (!playerId) return
    let active = true
    setReferee(null)
    void refereeApi
      .readByPlayer(playerId)
      .then((value) => {
        if (active) setReferee(value)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [playerId, attempt])
  const hasReferee = Boolean(referee?.isReferee)
  const tabs = hasReferee ? ['数据', '赛程', '执裁', '动态', '资料'] : baseTabs
  const activeTab = Math.min(tab, tabs.length - 1)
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
          <NativeDetailTabs tabs={tabs} selected={activeTab} onSelect={setTab} />
          <NativeContentPager
            index={activeTab}
            onSelect={setTab}
            panelId={panel.id}
            viewportHeight={panel.height}
            ownScrollIndex={1}
            pages={[
              <>
                <NativeStats
                  values={[
                    ['出场', player.stats.appearances],
                    ['首发', player.stats.starts],
                    ['分钟', player.stats.minutes],
                    ['进球', player.stats.goals],
                    ['随队胜场', player.careerHighlights?.wins ?? player.stats.wins ?? 0],
                    ['随队零封', player.careerHighlights?.cleanSheets ?? player.stats.cleanSheets ?? 0],
                  ]}
                />
                <View className="native-career-substats">
                  <Text>助攻 {player.stats.assists}</Text>
                  <Text>
                    黄 / 红牌 {player.stats.yellowCards} / {player.stats.redCards}
                  </Text>
                  {(player.careerHighlights?.seasonsCount ?? player.stats.seasonsCount ?? 0) > 0 && (
                    <Text>
                      {player.careerHighlights?.seasonsCount ?? player.stats.seasonsCount} 个赛季
                    </Text>
                  )}
                </View>
                {player.careerHighlights?.signatureSeason && (
                  <View className="native-career-block">
                    <Text className="native-profile-section-title">代表赛季</Text>
                    <View className="native-career-season">
                      <Text className="native-career-season__cup">
                        {player.careerHighlights.signatureSeason.tournamentName}
                      </Text>
                      <Text className="native-career-season__team">
                        {player.careerHighlights.signatureSeason.teamName}
                      </Text>
                      <Text className="native-career-season__headline">
                        {player.careerHighlights.signatureSeason.headline}
                      </Text>
                      <Text className="native-career-season__summary">
                        {player.careerHighlights.signatureSeason.summary}
                      </Text>
                    </View>
                  </View>
                )}
                {Boolean(player.careerHighlights?.classicMatches?.length) && (
                  <View className="native-career-block">
                    <Text className="native-profile-section-title">经典比赛</Text>
                    {player.careerHighlights!.classicMatches.map((classic) => (
                      <Button
                        key={classic.matchId}
                        className="native-career-classic"
                        onClick={() => void openMatch(classic.matchId, classic.tournamentId)}
                      >
                        <View className="native-career-classic__head">
                          <Text>
                            {[classic.dateLabel, classic.competitionLabel].filter(Boolean).join(' · ')}
                          </Text>
                          <Text className="native-career-classic__tag">个人表现</Text>
                        </View>
                        <View className="native-career-classic__scoreline">
                          <Text className="native-career-classic__team">{classic.homeTeamName}</Text>
                          <Text className="native-career-classic__pill">
                            {classic.homeScore} : {classic.awayScore}
                            {classic.homePenaltyScore !== null && classic.awayPenaltyScore !== null
                              ? ` (${classic.homePenaltyScore}:${classic.awayPenaltyScore})`
                              : ''}
                          </Text>
                          <Text className="native-career-classic__team native-career-classic__team--away">
                            {classic.awayTeamName}
                          </Text>
                        </View>
                        <Text className="native-career-classic__headline">{classic.headline}</Text>
                        <Text className="native-career-classic__summary">{classic.summary}</Text>
                      </Button>
                    ))}
                  </View>
                )}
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
                <NativePlayerRadar abilities={player.abilities} active={activeTab === 0} />
              </>,
              <NativeEntitySchedule
                entityKey={`player:${playerId}`}
                matches={player.recentMatches}
                active={activeTab === 1}
                compact={compact}
                viewportHeight={panel.height}
                emptyText="暂无赛程"
                perspectiveTeamIds={player.team ? [player.team.id] : []}
                renderMeta={(match) => ({
                  appearanceLabel: formatPlayerAppearance(match),
                  appearanceTeamId: match.playerTeamId ?? player.team?.id ?? null,
                })}
              />,
              ...(hasReferee && referee
                ? [
                    <NativeRefereePanel
                      key="player-referee"
                      profile={referee}
                      own={Boolean(user?.id && referee.userId === user.id)}
                      onChange={setReferee}
                    />,
                  ]
                : []),
              <>
                {player.posts?.length ? (
                  player.posts.map((post) => (
                    <PostCard key={post.id} post={post} onOpen={() => void openPost(post.id)} />
                  ))
                ) : (
                  <Text className="native-profile-copy">暂无球员动态</Text>
                )}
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
            ]}
          />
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
