import { Button, Swiper, SwiperItem, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useCallback, useEffect, useState } from 'react'
import { NativeRefreshScroll } from '../../features/product/native-refresh.weapp'
import { PublicShell } from '../../components/public-shell'
import { DataState } from '../../components/public-ui'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import {
  NativeTournamentSelect,
  useNativeCompetition,
  useNativePanelHeight,
} from '../../components/native-ui/competition.weapp'
import { NativeKnockout } from '../../components/native-ui/knockout.weapp'
import { hasReachedKnockout } from '../../components/native-ui/mobile-cup.logic.weapp'
import { cupQualifyingPlaces } from '../../components/native-ui/cup-preview.logic'
import { TeamCrest } from '../../components/product-ui'
import { openPlayer } from '../../features/product/player-navigation'
import { openTeam } from '../../features/product/team-navigation'
import {
  refereeApi,
  type TournamentRefereeSummary,
} from '../../features/referee-profile/repository.weapp'
import { NativeRefereeModal } from '../../features/referee-profile/panel.weapp'
import type {
  CompetitionDataResponse,
  PlayerStats,
  StandingRow,
  TeamSummary,
} from '../../features/product/product.types'
import {
  buildTeamRankings,
  formatTeamRankingValue,
  type TeamRankingMetric,
} from './team-ranking.logic'
import { useNativeViewport } from '../../features/native-navigation/viewport.weapp'
import { nativeWideWindow } from '../../features/native-navigation/viewport.logic.weapp'
import './index.weapp.scss'
import {
  takeNativeDataEntry,
  registerNativePanelBack,
  useNestedNativeSwipe,
} from '../../features/native-navigation/index.weapp'
import { useNativePanelVisible } from '../../components/native-navigation/panel-context.weapp'

const tabs = ['积分', '射手榜', '球队榜', '裁判榜']
export default function NativeDataScreen() {
  const { state, load, selectTournament, tournamentId } = useNativeCompetition({
    viewerDefault: true,
  })
  return (
    <>
      <PublicShell active="data" tournamentId={tournamentId}>
        {state.phase === 'loading' && <DataState kind="loading" title="正在读取赛事数据" />}
        {state.phase === 'failed' && (
          <DataState
            kind="error"
            title="数据暂不可用"
            description={state.message}
            onRetry={() => void load()}
          />
        )}
        {state.phase === 'ready' && (
          <NativeDataContent
            key={state.data.tournament.id}
            data={state.data}
            onTournament={selectTournament}
          />
        )}
      </PublicShell>
    </>
  )
}
/** Wide windows only: the website's 赛事数据 title and three KPI tags (index.h5.tsx DataHero). */
function WideDataHero({ data }: { data: CompetitionDataResponse }) {
  const teams = new Set<string>()
  for (const match of data.schedule) {
    if (match.homeTeam) teams.add(match.homeTeam.id)
    if (match.awayTeam) teams.add(match.awayTeam.id)
  }
  for (const group of data.groups) for (const row of group.standings) teams.add(row.teamId)
  const finished = data.schedule.filter(
    (match) =>
      ['FINISHED', 'CONFIRMED'].includes(match.status) &&
      match.homeScore !== null &&
      match.awayScore !== null,
  )
  const goals = finished.reduce(
    (total, match) => total + (match.homeScore ?? 0) + (match.awayScore ?? 0),
    0,
  )
  const stats: Array<[string, string, number, string]> = [
    ['teams', '参赛球队', teams.size, '支'],
    ['pitch', '已赛场次', finished.length, '场'],
    ['ball', '总进球', goals, '个'],
  ]
  return (
    <View className="native-data-hero">
      <Text className="native-data-hero__title">赛事数据</Text>
      <View className="native-data-hero__kpis">
        {stats.map(([icon, label, value, unit]) => (
          <View className="native-data-hero__stat" key={icon}>
            <View className={`native-data-hero__icon native-data-hero__icon--${icon}`} />
            <View className="native-data-hero__copy">
              <Text className="native-data-hero__label">{label}</Text>
              <View className="native-data-hero__line">
                <Text className="native-data-hero__value">{value}</Text>
                <Text className="native-data-hero__unit">{unit}</Text>
              </View>
            </View>
          </View>
        ))}
      </View>
    </View>
  )
}

function NativeDataContent({
  data,
  onTournament,
}: {
  data: CompetitionDataResponse
  onTournament: (id: string) => void
}) {
  const [{ tab, visited }, setTabs] = useState(() => {
    const tab = takeNativeDataEntry() === -1 ? tabs.length - 1 : 0
    return { tab, visited: [tab] }
  })
  const setTab = useCallback(
    (tab: number) =>
      setTabs((previous) =>
        previous.tab === tab
          ? previous
          : {
              tab,
              visited: previous.visited.includes(tab)
                ? previous.visited
                : [...previous.visited, tab],
            },
      ),
    [],
  )
  const visible = useNativePanelVisible()
  useEffect(() => {
    const show = () => setTab(0)
    Taro.eventCenter.on('xiaoqiu:data:standings', show)
    return () => {
      Taro.eventCenter.off('xiaoqiu:data:standings', show)
    }
  }, [])
  useEffect(() => {
    if (!visible) return
    const direction = takeNativeDataEntry()
    if (direction) setTab(direction === -1 ? tabs.length - 1 : 0)
    return registerNativePanelBack(() => {
      if (!tab) return false
      setTab(tab - 1)
      return true
    })
  }, [visible, tab])
  const showKnockout = hasReachedKnockout(data)
  const height = useNativePanelHeight('.native-data-swiper')
  const gestures = useNestedNativeSwipe(tab, tabs.length, setTab, false, true)
  const wide = nativeWideWindow(useNativeViewport())
  return (
    <View className="native-data">
      {wide && <WideDataHero data={data} />}
      <View className="native-data-toolbar" id="native-guide-data-toolbar">
        <NativeTournamentSelect data={data} onSelect={onTournament} season />
        <View className="native-data-tabs" role="tablist">
          {tabs.map((title, index) => (
            <Button
              hoverClass="native-press"
              hoverStartTime={0}
              hoverStayTime={60}
              key={title}
              className={tab === index ? 'is-active' : ''}
              aria-selected={tab === index}
              onClick={() => setTab(index)}
            >
              {index === 0 && showKnockout ? '对阵' : title}
            </Button>
          ))}
        </View>
      </View>
      <Swiper
        {...gestures}
        id="native-guide-data-board"
        className={`native-data-swiper${showKnockout ? ' native-data-swiper--cup' : ''}`}
        current={tab}
        duration={280}
        easingFunction="easeOutCubic"
        onChange={(event) => {
          event.stopPropagation()
          setTab(event.detail.current)
        }}
        style={`height:${height}px;`}
      >
        <SwiperItem>
          <NativeRefreshScroll
            id="native-data-groups"
            className="native-data-scroll"
            scrollY
            showScrollbar={false}
          >
            {visited.includes(0) && showKnockout && <NativeKnockout data={data} />}
            {visited.includes(0) && (
              <View className={showKnockout ? 'native-data-after-cup' : ''}>
                {showKnockout && data.groups.length > 0 && (
                  <Text className="native-section-title">小组赛积分</Text>
                )}
                {(!showKnockout || data.groups.length > 0) && <Groups data={data} />}
              </View>
            )}
          </NativeRefreshScroll>
        </SwiperItem>
        <SwiperItem>
          <NativeRefreshScroll
            id="native-data-scorers"
            className={`native-data-scroll${showKnockout ? ' native-data-scroll--inset' : ''}`}
            scrollY
            showScrollbar={false}
          >
            {visited.includes(1) && (
              <LeaderTable
                rows={data.leaders.scorers}
                mode="goals"
                tournamentId={data.tournament.id}
              />
            )}
          </NativeRefreshScroll>
        </SwiperItem>
        <SwiperItem>
          <NativeRefreshScroll
            id="native-data-teams"
            className={`native-data-scroll${showKnockout ? ' native-data-scroll--inset' : ''}`}
            scrollY
            showScrollbar={false}
          >
            {visited.includes(2) && <TeamRankingTable data={data} />}
          </NativeRefreshScroll>
        </SwiperItem>
        <SwiperItem>
          <NativeRefreshScroll
            id="native-data-referees"
            className={`native-data-scroll${showKnockout ? ' native-data-scroll--inset' : ''}`}
            scrollY
            showScrollbar={false}
          >
            {visited.includes(3) && <RefereeRankingTable tournamentId={data.tournament.id} />}
          </NativeRefreshScroll>
        </SwiperItem>
      </Swiper>
    </View>
  )
}
function Groups({ data }: { data: CompetitionDataResponse }) {
  const qualifyingPlaces = cupQualifyingPlaces(data)
  const [detail, setDetail] = useState<StandingRow | null>(null)
  const teams = new Map<string, TeamSummary>()
  data.schedule.forEach((match) => {
    if (match.homeTeam) teams.set(match.homeTeam.id, match.homeTeam)
    if (match.awayTeam) teams.set(match.awayTeam.id, match.awayTeam)
  })
  return (
    <View className="native-data-panel">
      {data.groups.length === 0 && <Text className="native-note">小组积分尚未发布</Text>}
      {data.groups.map((group) => (
        <View className="native-group" key={group.id}>
          <View className="native-group__title">
            <Text>{group.name}</Text>
            <Text className="native-group__count">{group.standings.length} 支球队</Text>
          </View>
          <View className="native-standing native-standing--head">
            <Text>#</Text>
            <Text>球队</Text>
            <Text>场</Text>
            <Text>胜</Text>
            <Text>平</Text>
            <Text>负</Text>
            <Text>净</Text>
            <Text>分</Text>
          </View>
          {group.standings.map((row, index) => (
            <Button
              hoverClass="native-press"
              hoverStartTime={0}
              hoverStayTime={60}
              key={row.teamId}
              className={`native-standing${index < qualifyingPlaces ? ' native-standing--qualified' : ''}`}
              onClick={() => setDetail(row)}
            >
              <Text
                className={`native-standing__rank${row.rank === 1 ? ' native-standing__rank--first' : ''}`}
              >
                {row.rank}
              </Text>
              <View className="native-standing__team">
                <TeamCrest team={teams.get(row.teamId) ?? null} interactive={false} size="small" />
                <Text>{row.shortName || row.teamName}</Text>
              </View>
              <Text>{row.played}</Text>
              <Text>{row.won}</Text>
              <Text>{row.drawn}</Text>
              <Text>{row.lost}</Text>
              <Text>{row.goalDifference}</Text>
              <Text className="native-standing__points">{row.points}</Text>
            </Button>
          ))}
        </View>
      ))}
      <Text className="native-note native-data-footnote">
        {qualifyingPlaces === 1 ? '小组第一名晋级' : '小组前两名晋级'} · 胜 3 分，平 1 分
      </Text>
      {detail && (
        <NativeDialog
          title={detail.teamName}
          compact
          onClose={() => setDetail(null)}
          footer={
            <Button
              hoverClass="native-press"
              hoverStartTime={0}
              hoverStayTime={60}
              className="native-button native-button--primary"
              onClick={() => {
                void openTeam(detail.teamId, data.tournament.id)
                setDetail(null)
              }}
            >
              球队档案
            </Button>
          }
        >
          <View className="native-stats-grid">
            {[
              ['排名', detail.rank],
              ['积分', detail.points],
              ['比赛', detail.played],
              ['胜', detail.won],
              ['平', detail.drawn],
              ['负', detail.lost],
              ['进球', detail.goalsFor],
              ['失球', detail.goalsAgainst],
              ['净胜球', detail.goalDifference],
            ].map(([label, value]) => (
              <View key={String(label)}>
                <Text>{value}</Text>
                <Text>{label}</Text>
              </View>
            ))}
          </View>
        </NativeDialog>
      )}
    </View>
  )
}
function LeaderTable({
  rows,
  mode,
  tournamentId,
}: {
  rows: PlayerStats[]
  mode: 'goals' | 'assists'
  tournamentId: string
}) {
  return (
    <View className="native-data-panel">
      <Text className="native-section-title">{mode === 'goals' ? '射手榜' : '助攻榜'}</Text>
      <View className="native-leader native-leader--head">
        <Text>#</Text>
        <Text>球员 / 球队</Text>
        <Text>出场</Text>
        <Text>{mode === 'goals' ? '进球' : '助攻'}</Text>
      </View>
      {rows.length === 0 && (
        <Text className="native-note">暂无{mode === 'goals' ? '进球' : '助攻'}记录</Text>
      )}
      {rows.map((player, index) => {
        const rank =
          mode === 'goals'
            ? (player.rank ?? rows.findIndex((row) => row.goals === player.goals) + 1)
            : index + 1
        return (
          <Button
            hoverClass="native-press"
            hoverStartTime={0}
            hoverStayTime={60}
            className="native-leader"
            key={player.id}
            onClick={() => void openPlayer(player.id, tournamentId)}
          >
            <Text className={`native-leader__rank native-leader__rank--${rank}`}>{rank}</Text>
            <View>
              <Text className="native-leader__name">{player.displayName}</Text>
              <View className="native-leader__team">
                <TeamCrest team={player.team} interactive={false} size="small" />
                <Text>{player.team?.name ?? '未分配球队'}</Text>
              </View>
            </View>
            <Text>{player.appearances}</Text>
            <Text className="native-leader__value">{player[mode]}</Text>
          </Button>
        )
      })}
    </View>
  )
}
const teamRankingTabs: Array<{ key: TeamRankingMetric; label: string; colTitle: string }> = [
  { key: 'goals', label: '进球榜', colTitle: '进球' },
  { key: 'defense', label: '防守榜', colTitle: '失球' },
  { key: 'winRate', label: '胜率榜', colTitle: '胜率' },
]
function TeamRankingTable({ data }: { data: CompetitionDataResponse }) {
  const [metric, setMetric] = useState<TeamRankingMetric>('goals')
  const rows = buildTeamRankings(data, metric)
  const activeTab = teamRankingTabs.find((item) => item.key === metric) ?? teamRankingTabs[0]!
  return (
    <View className="native-data-panel">
      <View className="native-team-ranking__head">
        <Text className="native-section-title">球队榜</Text>
        <View className="native-team-ranking__pills" role="tablist">
          {teamRankingTabs.map((item) => (
            <Button
              key={item.key}
              className={`native-team-ranking__pill${metric === item.key ? ' is-active' : ''}`}
              aria-selected={metric === item.key}
              onClick={() => setMetric(item.key)}
            >
              {item.label}
            </Button>
          ))}
        </View>
      </View>
      <View className="native-leader native-leader--head native-team-ranking__head-row">
        <Text>#</Text>
        <Text>球队</Text>
        <Text className="native-team-ranking__played">场次</Text>
        <Text className="native-team-ranking__stat">{activeTab.colTitle}</Text>
      </View>
      {rows.length === 0 && <Text className="native-note">暂无参赛球队统计</Text>}
      {rows.map((row) => (
        <Button
          hoverClass="native-press"
          hoverStartTime={0}
          hoverStayTime={60}
          className="native-leader native-team-ranking__row"
          key={row.teamId}
          onClick={() => void openTeam(row.teamId, data.tournament.id)}
        >
          <Text className={`native-leader__rank native-leader__rank--${row.rank}`}>{row.rank}</Text>
          <View className="native-team-ranking__team">
            <TeamCrest team={row.team} interactive={false} size="small" />
            <View>
              <Text className="native-leader__name">{row.shortName || row.teamName}</Text>
              <Text className="native-team-ranking__meta">
                {row.played > 0
                  ? `${row.won}胜 ${row.drawn}平 ${row.lost}负 · 零封${row.cleanSheets}`
                  : '暂未完赛'}
              </Text>
            </View>
          </View>
          <Text className="native-team-ranking__played">{row.played}</Text>
          <Text className="native-leader__value native-team-ranking__stat">
            {formatTeamRankingValue(row, metric)}
          </Text>
        </Button>
      ))}
    </View>
  )
}

function RefereeRankingTable({ tournamentId }: { tournamentId: string }) {
  const [scope, setScope] = useState<'tournament' | 'all'>('tournament')
  const [rows, setRows] = useState<TournamentRefereeSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<TournamentRefereeSummary | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    void refereeApi
      .listByTournament(tournamentId, scope)
      .then((res) => {
        if (active) setRows(res.items || [])
      })
      .catch((issue) => {
        if (active) setError(issue instanceof Error ? issue.message : '裁判榜暂不可用')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [tournamentId, scope])

  return (
    <View className="native-data-panel">
      <View className="native-team-ranking__head">
        <Text className="native-section-title">裁判执裁榜</Text>
        <View className="native-team-ranking__pills" role="tablist">
          {(
            [
              ['tournament', '本赛事'],
              ['all', '全部赛事'],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              className={`native-team-ranking__pill${scope === key ? ' is-active' : ''}`}
              aria-selected={scope === key}
              onClick={() => setScope(key)}
            >
              {label}
            </Button>
          ))}
        </View>
      </View>
      <View className="native-leader native-leader--head native-team-ranking__head-row">
        <Text>#</Text>
        <Text>裁判员</Text>
        <Text className="native-team-ranking__played">主裁</Text>
        <Text className="native-team-ranking__stat">场次</Text>
      </View>
      {loading && <Text className="native-note">正在读取裁判执裁统计…</Text>}
      {!loading && error && <Text className="native-error">{error}</Text>}
      {!loading && !error && rows.length === 0 && (
        <Text className="native-note">当前范围暂无已签字完赛的裁判执裁记录</Text>
      )}
      {!loading &&
        !error &&
        rows.map((row, idx) => (
          <Button
            hoverClass="native-press"
            hoverStartTime={0}
            hoverStayTime={60}
            className="native-leader native-team-ranking__row"
            key={row.refereeKey}
            onClick={() => setSelected(row)}
          >
            <Text className={`native-leader__rank native-leader__rank--${idx + 1}`}>{idx + 1}</Text>
            <View className="native-team-ranking__team">
              <View>
                <Text className="native-leader__name">{row.displayName}</Text>
                <Text className="native-team-ranking__meta">
                  边裁 {row.assistantMatches} · 四官 {row.fourthOfficialMatches}
                  {row.yellowCards > 0 || row.redCards > 0
                    ? ` · 黄${row.yellowCards} 红${row.redCards}`
                    : ''}
                </Text>
              </View>
            </View>
            <Text className="native-team-ranking__played">{row.refereeMatches}</Text>
            <Text className="native-leader__value native-team-ranking__stat">{row.totalMatches}</Text>
          </Button>
        ))}
      {selected && (
        <NativeRefereeModal
          refereeKey={selected.refereeKey}
          displayName={selected.displayName}
          tournamentId={tournamentId}
          onClose={() => setSelected(null)}
        />
      )}
    </View>
  )
}
