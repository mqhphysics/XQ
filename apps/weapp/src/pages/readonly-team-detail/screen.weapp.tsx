import { requestNativeLogin } from '../../features/product/login-return.weapp'
import {
  NativeContentPager,
  measureNativeContent,
  useNativePanelViewport,
} from '../../components/native-navigation/content-pager.weapp'
import { Button, Input, Picker, Text, View } from '@tarojs/components'
import Taro, { getCurrentInstance } from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNativeRefreshTask } from '../../features/product/native-refresh.weapp'
import { PublicShell, updatePrimaryTeamCache } from '../../components/public-shell'
import { DataState } from '../../components/public-ui'
import { PostCard, TeamCrest } from '../../components/product-ui'
import { NativeEntitySchedule } from '../../components/native-ui/entity-schedule.weapp'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativePlayerFace } from '../../components/native-ui/player-face.weapp'
import {
  NativeDetailTabs,
  NativeFacts,
  NativeProfileCover,
  NativeStats,
} from '../../components/native-navigation/profile-parts.weapp'
import { openNativeDetail, useNativeRouteState } from '../../features/native-navigation/index.weapp'
import { useNativeCurrentUser } from '../../features/product/current-user.weapp'
import { managedTeamIds } from '../me/profile.logic'
import { useNativeViewport } from '../../features/native-navigation/viewport.weapp'
import { nativeWideWindow } from '../../features/native-navigation/viewport.logic.weapp'
import {
  productRepository,
  peekNativeProduct,
  subscribeProductUpdates,
} from '../../features/product/product.repository'
import { loadNativeTeamDashboard } from '../../features/product/entity-tournaments.weapp'
import { openPlayer } from '../../features/product/player-navigation'
import { openTeam } from '../../features/product/team-navigation'
import { openPost } from '../../features/product/post-navigation'
import { positionLabel } from '../../features/product/product.format'
import { readSession } from '../../features/product/session'
import type {
  TeamDashboardResponse,
  TeamPreferencesResponse,
  TeamRelationshipResponse,
} from '../../features/product/product.types'

const tabs = ['赛程', '球员', '数据', '动态', '资料']
const wideTabs = ['动态与赛程', '球员与数据', '资料与转会']
export default function NativeTeamScreen({
  teamId: suppliedTeam,
  tournamentId: suppliedTournament,
  initialPrefs = null,
  compact = false,
}: {
  teamId?: string | undefined
  tournamentId?: string | undefined
  initialPrefs?: TeamPreferencesResponse | null | undefined
  compact?: boolean
} = {}) {
  const params = getCurrentInstance().router?.params
  const teamId = suppliedTeam || params?.teamId || '',
    tournamentId = suppliedTournament || params?.tournamentId || ''
  const dashboardPath = `/public/teams/${encodeURIComponent(teamId)}/dashboard${tournamentId ? `?tournamentId=${encodeURIComponent(tournamentId)}` : ''}`
  const [data, setData] = useNativeRouteState<TeamDashboardResponse | null>(
    'team-data',
    peekNativeProduct<TeamDashboardResponse>(dashboardPath) || null,
  )
  const [tab, setTab] = useNativeRouteState('team-tab-v2', 0)
  const [wideTab, setWideTab] = useNativeRouteState('team-tab-wide', 0)
  const wide = nativeWideWindow(useNativeViewport())
  const panel = useNativePanelViewport(!!data && !wide, compact ? 66 : 12)
  const viewer = useNativeCurrentUser()
  const canManage =
    data?.team.id === teamId && viewer && managedTeamIds(viewer, [teamId]).includes(teamId)
  const [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0)
  const loadSequence = useRef(0)
  const load = useCallback(async () => {
    const ticket = ++loadSequence.current
    try {
      const value = await loadNativeTeamDashboard(teamId, tournamentId || undefined)
      if (ticket === loadSequence.current) {
        setData(value)
        setError('')
        Taro.nextTick(measureNativeContent)
      }
    } catch (issue) {
      if (ticket === loadSequence.current)
        setError(issue instanceof Error ? issue.message : '档案读取失败')
    }
  }, [teamId, tournamentId, attempt, setData])
  useNativeRefreshTask(load, true)
  useEffect(() => {
    void load()
    const unsubscribe = subscribeProductUpdates(
      (path) => path === dashboardPath,
      () => {
        const fresh = peekNativeProduct<TeamDashboardResponse>(dashboardPath)
        if (fresh) {
          setData(fresh)
          Taro.nextTick(measureNativeContent)
        }
      },
    )
    return () => {
      loadSequence.current++
      unsubscribe()
    }
  }, [load, dashboardPath, setData])
  return (
    <PublicShell active="team" showBack tournamentId={tournamentId} nativeBackTitle="球队详情">
      {!data && !error && <DataState kind="loading" title="正在读取球队档案" />}
      {error && (
        <DataState
          kind="error"
          title="球队档案暂不可用"
          description={error}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      )}
      {data && (
        <View>
          <TeamActions
            data={data}
            compact={compact}
            initialPrefs={initialPrefs}
            onManage={
              canManage
                ? () => {
                    const selected = data.tournamentId || tournamentId
                    void openNativeDetail(
                      `/pages/team-manage/index?teamId=${encodeURIComponent(teamId)}&tournamentId=${encodeURIComponent(selected)}`,
                    )
                  }
                : undefined
            }
          />
          {(() => {
            const posts = (
              <>
                {data.posts.length ? (
                  data.posts.map((post) => (
                    <PostCard key={post.id} post={post} onOpen={() => void openPost(post.id)} />
                  ))
                ) : (
                  <Text className="native-profile-copy">暂无球队动态</Text>
                )}
              </>
            )
            const perspectiveTeamIds = [
              teamId,
              ...(data.constituentColleges?.length
                ? []
                : (data.relatedTeams ?? []).map((item) => item.id)),
            ]
            const schedule = (
              <NativeEntitySchedule
                entityKey={`team:${teamId}`}
                matches={[...data.recentMatches, ...data.upcomingMatches]}
                active={wide ? wideTab === 0 : tab === 0}
                wide={wide}
                compact={compact}
                {...(!wide ? { viewportHeight: panel.height } : {})}
                emptyText="暂无已公布赛程"
                perspectiveTeamIds={perspectiveTeamIds}
              />
            )
            const roster = (
              <>
                <View className="native-profile-roster">
                  {data.roster.map((player) => (
                    <Button
                      key={player.id}
                      onClick={() => void openPlayer(player.id, data.tournamentId || tournamentId)}
                    >
                      <NativePlayerFace
                        playerId={player.id}
                        tournamentId={data.tournamentId || tournamentId}
                        loadPortrait={wide ? wideTab === 1 : tab === 1}
                        avatarUrl={player.avatarUrl}
                        name={player.displayName}
                      />
                      <View>
                        <Text>
                          {player.shirtNumber ? `${player.shirtNumber} · ` : ''}
                          {player.displayName}
                        </Text>
                        <Text>
                          {positionLabel(player.position)} · {player.appearances} 场
                        </Text>
                      </View>
                      <Text>
                        {player.goals} 球 · {player.assists} 助
                      </Text>
                    </Button>
                  ))}
                </View>
              </>
            )
            const stats = (
              <NativeStats
                values={[
                  ['场次', data.stats.played],
                  ['胜 / 平 / 负', `${data.stats.won}/${data.stats.drawn}/${data.stats.lost}`],
                  ['积分', data.stats.points],
                  ['进球', data.stats.goalsFor],
                  ['失球', data.stats.goalsAgainst],
                  ['净胜球', data.stats.goalDifference],
                ]}
              />
            )
            const facts = (
              <>
                {Boolean(data.constituentColleges?.length) && (
                  <>
                    <Text className="native-profile-section-title">联队组成学院</Text>
                    <View className="native-team-colleges">
                      <View className="native-team-colleges__tags">
                        {data.constituentColleges!.map((college) => (
                          <Text className="native-team-college-chip" key={college}>
                            {college}
                          </Text>
                        ))}
                      </View>
                      {Boolean(data.relatedTeams?.length) && (
                        <View className="native-team-related">
                          <Text className="native-team-related__hint">关联学院代表队</Text>
                          {data.relatedTeams!.map((item) => (
                            <Button
                              className="native-team-related__row"
                              key={item.id}
                              onClick={() => void openTeam(item.id)}
                            >
                              <TeamCrest
                                team={{
                                  id: item.id,
                                  teamCode: item.id,
                                  name: item.name,
                                  shortName: item.shortName,
                                  collegeName: item.collegeName,
                                  primaryColor: null,
                                  secondaryColor: null,
                                  crestUrl: item.crestUrl,
                                }}
                                size="small"
                                interactive={false}
                              />
                              <View className="native-team-related__copy">
                                <Text>{item.name}</Text>
                                <Text>{item.collegeName || '学院球队'}</Text>
                              </View>
                              <Text className="native-team-related__arrow">查看 ›</Text>
                            </Button>
                          ))}
                        </View>
                      )}
                    </View>
                  </>
                )}
                {!data.constituentColleges?.length && Boolean(data.relatedTeams?.length) && (
                  <>
                    <Text className="native-profile-section-title">所属联队</Text>
                    <View className="native-team-colleges">
                      <View className="native-team-related">
                        <Text className="native-team-related__hint">
                          本队赛程已同步包含以下联队比赛
                        </Text>
                        {data.relatedTeams!.map((item) => (
                          <Button
                            className="native-team-related__row"
                            key={item.id}
                            onClick={() => void openTeam(item.id)}
                          >
                            <TeamCrest
                              team={{
                                id: item.id,
                                teamCode: item.id,
                                name: item.name,
                                shortName: item.shortName,
                                collegeName: item.collegeName,
                                primaryColor: null,
                                secondaryColor: null,
                                crestUrl: item.crestUrl,
                              }}
                              size="small"
                              interactive={false}
                            />
                            <View className="native-team-related__copy">
                              <Text>{item.name}</Text>
                              <Text>{item.collegeName || '联队'}</Text>
                            </View>
                            <Text className="native-team-related__arrow">查看 ›</Text>
                          </Button>
                        ))}
                      </View>
                    </View>
                  </>
                )}
                <NativeFacts
                  values={[
                    ['成立', data.team.foundedYear || '未登记'],
                    [
                      '院系',
                      data.constituentColleges?.length
                        ? data.constituentColleges.join(' · ')
                        : data.team.collegeName || '未登记',
                    ],
                    ['队长', data.team.captainName || '未登记'],
                    ['教练', data.team.coachName || '未登记'],
                  ]}
                />
                <Text className="native-profile-section-title">球队简介</Text>
                <Text className="native-profile-copy">
                  {data.team.description || '暂无球队简介'}
                </Text>
                {!!data.teamHistory?.length && (
                  <>
                    <Text className="native-profile-section-title">参赛沿革</Text>
                    <View className="native-team-history">
                      {data.teamHistory.map((item) => (
                        <View
                          key={item.tournamentId + item.teamId}
                          className="native-team-history__item"
                        >
                          <Text>{item.tournamentName}</Text>
                          <Text>
                            {item.colleges.length
                              ? `${item.teamName} · ${item.colleges.join('、')}`
                              : `${item.teamName} · 独立参赛`}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </>
                )}
                {Boolean(data.honors?.length) && (
                  <>
                    <Text className="native-profile-section-title">荣誉记录</Text>
                    <View className="native-team-honors">
                      {data.honors!.map((honor) => (
                        <View
                          className={`native-team-honor native-team-honor--${honor.place.toLowerCase()}`}
                          key={`${honor.tournamentId}:${honor.place}`}
                        >
                          <View
                            className={`native-trophy-icon native-trophy-icon--${honor.place.toLowerCase()}`}
                            aria-hidden
                          />
                          <View className="native-team-honor__copy">
                            <Text className="native-team-honor__label">{honor.label}</Text>
                            <Text className="native-team-honor__cup">{honor.tournamentName}</Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  </>
                )}
              </>
            )
            if (wide)
              return (
                <>
                  <NativeDetailTabs tabs={wideTabs} selected={wideTab} onSelect={setWideTab} />
                  <NativeContentPager
                    index={wideTab}
                    onSelect={setWideTab}
                    pages={[
                      <View className="native-team-wide" key="feed">
                        <View className="native-team-wide__card">
                          <Text className="native-team-wide__title">球队动态</Text>
                          {posts}
                        </View>
                        <View className="native-team-wide__card">
                          <Text className="native-team-wide__title">球队赛程</Text>
                          {schedule}
                        </View>
                      </View>,
                      <View className="native-team-wide" key="players">
                        <View className="native-team-wide__card">
                          <Text className="native-team-wide__title">球员名单</Text>
                          {roster}
                        </View>
                        <View className="native-team-wide__card">
                          <Text className="native-team-wide__title">球队数据</Text>
                          {stats}
                        </View>
                      </View>,
                      <View className="native-team-wide native-team-wide--single" key="facts">
                        <View className="native-team-wide__card">{facts}</View>
                      </View>,
                    ]}
                  />
                </>
              )
            return (
              <>
                <NativeDetailTabs tabs={tabs} selected={tab} onSelect={setTab} />
                <NativeContentPager
                  index={tab}
                  onSelect={setTab}
                  panelId={panel.id}
                  viewportHeight={panel.height}
                  ownScrollIndex={0}
                  pages={[posts, schedule, roster, stats, facts].map(
                    (_, index, list) => list[[1, 2, 3, 0, 4][index]!],
                  )}
                />
              </>
            )
          })()}
        </View>
      )}
    </PublicShell>
  )
}
function TeamActions({
  data,
  compact,
  initialPrefs = null,
  onManage,
}: {
  data: TeamDashboardResponse
  compact: boolean
  initialPrefs?: TeamPreferencesResponse | null | undefined
  onManage?: (() => void) | undefined
}) {
  const [prefs, setPrefs] = useState<TeamPreferencesResponse | null>(
      () =>
        initialPrefs ??
        (readSession()
          ? peekNativeProduct<TeamPreferencesResponse>('/me/team-preferences') || null
          : null),
    ),
    [relation, setRelation] = useState<TeamRelationshipResponse | null>(null)
  const [busy, setBusy] = useState(false),
    [join, setJoin] = useState(false),
    [message, setMessage] = useState(''),
    [position, setPosition] = useState(2)
  const [relationshipError, setRelationshipError] = useState(''),
    [retry, setRetry] = useState(0)
  const positions = ['GOALKEEPER', 'DEFENDER', 'MIDFIELDER', 'FORWARD']
  useEffect(() => {
    if (initialPrefs) setPrefs(initialPrefs)
  }, [initialPrefs])
  useEffect(() => {
    let current = true
    if (readSession()) {
      setRelationshipError('')
      setRelation(null)
      void productRepository
        .getTeamPreferences()
        .then((value) => {
          if (current) setPrefs(value)
        })
        .catch((issue) => {
          if (current)
            setRelationshipError(issue instanceof Error ? issue.message : '球队关系读取失败')
        })
      void productRepository
        .getTeamRelationship(data.team.id)
        .then((value) => {
          if (current) setRelation(value)
        })
        .catch((issue) => {
          if (current)
            setRelationshipError(issue instanceof Error ? issue.message : '球队关系读取失败')
        })
    }
    return () => {
      current = false
    }
  }, [data.team.id, retry])
  const act = async (mode: 'primary' | 'follow' | 'join') => {
    if (busy) return
    if (!readSession()) {
      void requestNativeLogin('登录后可以操作')
      return
    }
    if (mode === 'join') {
      setJoin(true)
      return
    }
    setBusy(true)
    try {
      const before = await productRepository.getTeamPreferences()
      const primary = mode === 'primary' ? data.team.id : before.primaryTeam?.id || null
      const ids = before.followedTeams.map((team) => team.id)
      const followed =
        mode === 'follow'
          ? ids.includes(data.team.id)
            ? ids.filter((id) => id !== data.team.id)
            : [...ids, data.team.id]
          : ids
      const next = await productRepository.updateTeamPreferences(
        primary,
        followed.filter((id) => id !== primary),
      )
      setPrefs(next)
      updatePrimaryTeamCache(next.primaryTeam)
      Taro.eventCenter.trigger('xiaoqiu:native-team-preferences')
    } catch (issue) {
      void Taro.showToast({
        title: issue instanceof Error ? issue.message : '操作失败',
        icon: 'none',
      })
    } finally {
      setBusy(false)
    }
  }
  const apply = async () => {
    if (busy) return
    setBusy(true)
    try {
      setRelation(await productRepository.applyToTeam(data.team.id, positions[position]!, message))
      setJoin(false)
      void Taro.showToast({ title: '申请已提交', icon: 'none' })
    } catch (issue) {
      void Taro.showToast({
        title: issue instanceof Error ? issue.message : '申请失败',
        icon: 'none',
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <View className="native-team-cover">
        <NativeProfileCover src={data.team.coverUrl} compact={compact}>
          <TeamCrest team={data.team} size="large" interactive={false} />
          <View className="native-profile-cover__copy">
            <Text>{data.team.name}</Text>
            <Text>
              {data.constituentColleges?.length
                ? data.constituentColleges.join(' · ')
                : data.team.collegeName || '校园足球球队'}
            </Text>
            <Text>{data.team.motto || '每一次奔跑，都为共同的热爱'}</Text>
          </View>
          <View className="native-profile-actions native-team-cover-actions">
            <Button
              disabled={
                busy || (!!readSession() && !prefs) || prefs?.primaryTeam?.id === data.team.id
              }
              onClick={async () => {
                const followed = prefs?.followedTeams.some((team) => team.id === data.team.id)
                if (followed) {
                  const result = await Taro.showActionSheet({
                    itemList: ['设为我的主队', '取消关注'],
                  }).catch(() => null)
                  if (result) void act(result.tapIndex === 0 ? 'primary' : 'follow')
                } else if (!prefs?.primaryTeam) {
                  const result = await Taro.showActionSheet({ itemList: ['设为我的主队'] }).catch(
                    () => null,
                  )
                  if (result) void act('primary')
                } else void act('follow')
              }}
            >
              {prefs?.primaryTeam?.id === data.team.id
                ? '我的主队'
                : prefs?.followedTeams.some((team) => team.id === data.team.id)
                  ? '已关注'
                  : readSession() && !prefs
                    ? '读取中…'
                    : '关注球队'}
            </Button>
            {onManage ? (
              <Button className="native-team-cover-manage" onClick={onManage}>
                管理球队
              </Button>
            ) : (
              <Button
                disabled={
                  busy ||
                  (!!readSession() && !relation) ||
                  relation?.membershipStatus === 'ACTIVE' ||
                  relation?.application?.status === 'PENDING'
                }
                onClick={() => void act('join')}
              >
                {relation?.membershipStatus === 'ACTIVE'
                  ? '已在队中'
                  : relation?.application?.status === 'PENDING'
                    ? '申请中'
                    : readSession() && !relation
                      ? '读取中…'
                      : '申请加入'}
              </Button>
            )}
          </View>
        </NativeProfileCover>
      </View>
      {relationshipError && (
        <View>
          <Text className="native-error">{relationshipError}</Text>
          <Button className="native-button" onClick={() => setRetry((n) => n + 1)}>
            重新读取球队关系
          </Button>
        </View>
      )}
      {join && (
        <NativeDialog
          title="申请加入球队"
          className="native-dialog--team-join"
          bodyHeight={150}
          busy={busy}
          onClose={() => setJoin(false)}
          footer={
            <Button
              className="native-button native-button--primary native-team-join-submit"
              loading={busy}
              onClick={() => void apply()}
            >
              提交申请
            </Button>
          }
        >
          <View className="native-team-join-form">
            <View className="native-team-join-position-row">
              <Text className="native-label">位置</Text>
              <Picker
                range={positions.map(positionLabel)}
                value={position}
                onChange={(event) => setPosition(Number(event.detail.value))}
              >
                <View className="native-select native-team-join-position">
                  <Text>{positionLabel(positions[position]!)}</Text>
                  <View className="native-select__chevron" />
                </View>
              </Picker>
            </View>
            <Input
              className="native-field native-team-join-message"
              value={message}
              maxlength={500}
              placeholder="给队长留言（选填）"
              placeholderStyle="text-align:center;"
              onInput={(event) => setMessage(event.detail.value)}
            />
          </View>
        </NativeDialog>
      )}
    </>
  )
}
