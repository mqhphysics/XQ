import { NativeSocialInput } from '../../components/native-social/input.weapp'
import { nativeWriteEnabled } from '../../features/native-social/config.weapp'
import {
  readNativeDraft,
  saveNativeDraft,
  clearNativeDraft,
  nativeSocialApi,
} from '../../features/native-social/runtime.weapp'
import { useNativeLeaveProtection } from '../../features/native-navigation/leave-guard.weapp'
import { useNativeRefreshTask } from '../../features/product/native-refresh.weapp'
import {
  NativeContentPager,
  measureNativeContent,
} from '../../components/native-navigation/content-pager.weapp'
import { Button, Image, Text, Video, View } from '@tarojs/components'
import Taro, { getCurrentInstance, useDidShow } from '@tarojs/taro'
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react'
import { PublicShell } from '../../components/public-shell'
import { DataState } from '../../components/public-ui'
import { TeamCrest, UserAvatar } from '../../components/product-ui'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeGoalClip } from '../../features/managed-media/goal-clip.weapp'
import { prepareMatchGif } from '../../features/managed-media/gif-cache.weapp'
import {
  productRepository,
  resolveMediaUrl,
  peekNativeProduct,
  subscribeProductUpdates,
} from '../../features/product/product.repository'
import { NativeDetailActiveContext } from '../../features/native-navigation/detail-context.weapp'
import { useNativeMatchInterest } from '../../features/recommendation/match-interest.weapp'
import { readSession } from '../../features/product/session'
import { eventLabel, formatDate, formatTime } from '../../features/product/product.format'
import { openPlayer } from '../../features/product/player-navigation'
import { openTeam } from '../../features/product/team-navigation'
import { nativeMatchMedia, ownMediaImage } from '../../features/managed-media/native-media.weapp'
import type { MediaAsset } from '../../features/managed-media/repository.h5'
import type {
  MatchExperienceResponse,
  TeamSummary,
  PostSummary,
} from '../../features/product/product.types'
import {
  nativeTimeline,
  type NativeMatchEvent,
} from '../../features/readonly-match/match-detail.logic.weapp'
import { minuteLabel } from '../../features/readonly-match/lineup.logic'
import { NativeLineups } from '../../components/native-ui/match-lineups.weapp'
import { NativeMatchIcon } from '../../features/readonly-match/match-icons.weapp'
import { NativeMatchCheckin } from '../../features/readonly-match/checkin.weapp'
import { NativeMatchClock } from '../../features/readonly-match/clock.weapp'
import { resolveMatchStatusBadge } from '../../features/readonly-match/live-status.logic'
import { isGoalEventType } from '../../features/readonly-match/match-bulletin.logic'
import { knockoutMatchTime } from '../data-center/knockout-display.logic'
import './index.weapp.scss'
import { openPost } from '../../features/product/post-navigation'

import {
  openNativeTechnical,
  useNativeRouteState,
} from '../../features/native-navigation/index.weapp'
import { nativeTechnicalUrl } from '../../features/native-navigation/technical-route.logic.weapp'
import { NativeTechnicalEntry } from '../../features/technical-statistics/entry.weapp'
import { nativeFocusLabel } from '../index/home-display.logic.weapp'

type State =
  | { phase: 'loading' }
  | { phase: 'failed'; message: string }
  | { phase: 'ready'; match: MatchExperienceResponse }
export default function NativeMatchScreen({
  matchId: suppliedMatch,
  technical: suppliedTechnical,
}: { matchId?: string | undefined; technical?: boolean } = {}) {
  const matchId = suppliedMatch || getCurrentInstance().router?.params.matchId || ''
  const technical = suppliedTechnical || getCurrentInstance().router?.params.technical === '1'
  const openReport = getCurrentInstance().router?.params.openReport === '1'
  const [technicalError, setTechnicalError] = useState('')
  const openTechnical = useCallback(async () => {
    if (!matchId) {
      setTechnicalError('缺少比赛信息')
      return
    }
    try {
      if (suppliedTechnical) await openNativeTechnical(matchId)
      else await Taro.redirectTo({ url: nativeTechnicalUrl(matchId) })
    } catch {
      setTechnicalError('技术统计暂未打开，请重试')
    }
  }, [matchId, suppliedTechnical])
  useEffect(() => {
    if (technical) void openTechnical()
  }, [technical, openTechnical])
  const matchPath = `/public/matches/${encodeURIComponent(matchId)}/experience`
  const cachedMatch = peekNativeProduct<MatchExperienceResponse>(matchPath)
  const [state, setState] = useNativeRouteState<State>(
    'match-data',
    cachedMatch ? { phase: 'ready', match: cachedMatch } : { phase: 'loading' },
  )
  const [refreshError, setRefreshError] = useState('')
  const requestSequence = useRef(0),
    refreshedAt = useRef(0)
  const active = useContext(NativeDetailActiveContext)
  useNativeMatchInterest(matchId, active && !technical && state.phase === 'ready')
  const load = useCallback(async () => {
    const ticket = ++requestSequence.current
    refreshedAt.current = Date.now()
    if (!matchId) {
      setState({ phase: 'failed', message: '缺少比赛信息' })
      return
    }
    try {
      const match = await productRepository.getMatch(matchId, true)
      if (ticket !== requestSequence.current) return
      setState({ phase: 'ready', match })
      setRefreshError('')
    } catch (issue) {
      if (ticket !== requestSequence.current) return
      const message = issue instanceof Error ? issue.message : '比赛读取失败'
      const denied = [401, 403, 404].includes(Number((issue as { statusCode?: number }).statusCode))
      setRefreshError(message)
      setState((previous) =>
        !denied && previous.phase === 'ready' && previous.match.id === matchId
          ? previous
          : { phase: 'failed', message },
      )
    }
  }, [matchId])
  const refreshVisible = () => {
    if (active && !technical && Date.now() - refreshedAt.current > 15000) void load()
  }
  useDidShow(refreshVisible)
  useEffect(refreshVisible, [active, technical, load])
  useNativeRefreshTask(async () => {
    if (!technical) await load()
  }, true)
  useEffect(() => {
    if (!technical) void load()
    const unsubscribe = technical
      ? undefined
      : subscribeProductUpdates(
          (path) => path === matchPath,
          () => {
            const fresh = peekNativeProduct<MatchExperienceResponse>(matchPath)
            if (fresh) {
              setState({ phase: 'ready', match: fresh })
              setRefreshError('')
            }
          },
        )
    return () => {
      requestSequence.current++
      unsubscribe?.()
    }
  }, [load, technical, matchPath])
  if (technical)
    return (
      <PublicShell active="schedule" showBack>
        <DataState
          kind={technicalError ? 'error' : 'loading'}
          title={technicalError || '正在打开技术统计'}
          onRetry={() => void openTechnical()}
        />
      </PublicShell>
    )
  return (
    <PublicShell
      active="schedule"
      showBack
      nativeBackActions={
        state.phase === 'ready' ? (
          <NativeTechnicalEntry
            matchId={state.match.id}
            tournamentId={state.match.tournamentId}
            match={state.match}
            autoOpenReport={openReport}
          />
        ) : undefined
      }
      {...(state.phase === 'ready' ? { tournamentId: state.match.tournamentId } : {})}
    >
      {state.phase === 'loading' && <DataState kind="loading" title="正在读取比赛" />}
      {state.phase === 'failed' && (
        <DataState
          kind="error"
          title="比赛暂不可用"
          description={state.message}
          onRetry={() => void load()}
        />
      )}
      {state.phase === 'ready' && refreshError && (
        <View>
          <Text className="native-note">更新未完成，暂显示上次读取的比赛信息：{refreshError}</Text>
          <Button className="native-button" onClick={() => void load()}>
            重新更新
          </Button>
        </View>
      )}
      {state.phase === 'ready' && (
        <NativeMatchContent
          key={state.match.id}
          match={state.match}
          onUpdated={(match) => setState({ phase: 'ready', match })}
          onRefresh={load}
        />
      )}
    </PublicShell>
  )
}

export interface MatchDetailGuideAdapter {
  clockButtonId?: string
  onClockDialogChange?: (open: boolean) => void
  clockHandlers: NonNullable<ComponentProps<typeof NativeMatchClock>['guideHandlers']>
}

export function NativeMatchContent({
  match,
  onUpdated,
  onRefresh,
  guide,
}: {
  match: MatchExperienceResponse
  onUpdated: (match: MatchExperienceResponse) => void
  onRefresh: () => Promise<void>
  guide?: MatchDetailGuideAdapter
}) {
  const guideMode = Boolean(guide)
  const defaultTab: 'events' | 'lineups' | 'ratings' =
    match.status === 'LIVE' || match.events.length > 0 ? 'events' : 'ratings'
  const [tab, setTab] = useNativeRouteState<'events' | 'lineups' | 'ratings'>(
    'match-tab',
    defaultTab,
  )
  const [liveClock, setLiveClock] = useState(match.clock ?? null)
  useEffect(() => {
    setLiveClock(match.clock ?? null)
  }, [match.id, match.clock])
  const effectiveStatus =
    liveClock &&
    match.status === 'SCHEDULED' &&
    ['FIRST_HALF', 'HALF_TIME', 'SECOND_HALF', 'PENALTY_SHOOTOUT'].includes(liveClock.phase)
      ? 'LIVE'
      : liveClock?.phase === 'FINISHED' && match.status === 'LIVE'
        ? 'FINISHED'
        : match.status
  const statusBadge = resolveMatchStatusBadge({
    status: effectiveStatus,
    livePhase: liveClock?.livePhase ?? match.livePhase,
  })
  const scored = match.homeScore !== null && match.awayScore !== null
  return (
    <View className="native-match-detail">
      <View className="native-match-hero">
        <View className="native-match-meta">
          <Text className="native-match-meta__phase">
            {nativeFocusLabel(
              {
                ...match,
                focusCupName:
                  match.cupName || match.title.match(/[\u4e00-\u9fa5]{2,6}杯/)?.[0] || '',
              },
              match.tournamentName || '',
            )}
          </Text>
          <View className="native-match-meta__status-wrap">
            <View
              className={`native-match__status-pill native-match__status-pill--${statusBadge.tone}`}
            >
              {statusBadge.blinking && <View className="native-live-dot" />}
              <Text>{statusBadge.label}</Text>
            </View>
            {!guideMode && (
              <NativeMatchClock
                matchId={match.id}
                initial={match.clock}
                timerOnly
                onChanged={(clock) => {
                  setLiveClock(clock)
                  const running = [
                    'FIRST_HALF',
                    'HALF_TIME',
                    'SECOND_HALF',
                    'PENALTY_SHOOTOUT',
                    'FINISHED',
                  ].includes(clock.phase)
                  if (
                    !guideMode &&
                    ((match.status === 'SCHEDULED' && running) ||
                      (match.status === 'LIVE' &&
                        (clock.phase === 'FINISHED' || clock.phase === 'PENDING')))
                  )
                    void onRefresh()
                }}
              />
            )}
          </View>
          <Text className="native-match-meta__venue">{match.venue?.name || '场地待定'}</Text>
        </View>
        <View className="native-match-scoreboard">
          <TeamSide
            team={match.homeTeam}
            tournamentId={match.tournamentId}
            interactive={!guideMode}
          />
          <View className="native-match-result">
            <Text>
              {scored
                ? `${match.homeScore} : ${match.awayScore}`
                : effectiveStatus === 'LIVE'
                  ? '0 : 0'
                  : effectiveStatus === 'FINISHED'
                    ? '— : —'
                    : match.scheduledStartAt
                      ? formatTime(match.scheduledStartAt)
                      : '待定'}
            </Text>
            {(match.homePenaltyScore !== null || match.awayPenaltyScore !== null) && (
              <Text className="native-match-penalty">
                点球 {match.homePenaltyScore ?? 0} : {match.awayPenaltyScore ?? 0}
              </Text>
            )}
          </View>
          <TeamSide
            team={match.awayTeam}
            tournamentId={match.tournamentId}
            interactive={!guideMode}
          />
        </View>
        <Text className="native-match-kickoff">{knockoutMatchTime(match.scheduledStartAt)}</Text>
        {guideMode && (
          <NativeMatchClock
            matchId={match.id}
            initial={match.clock}
            allowStart={guideMode}
            allowLiveControls={guideMode}
            controlButtonId={guide?.clockButtonId}
            onDialogOpenChange={guide?.onClockDialogChange}
            guideHandlers={guide?.clockHandlers}
            onChanged={(clock) => {
              setLiveClock(clock)
              const running = [
                'FIRST_HALF',
                'HALF_TIME',
                'SECOND_HALF',
                'PENALTY_SHOOTOUT',
                'FINISHED',
              ].includes(clock.phase)
              if (
                !guideMode &&
                ((match.status === 'SCHEDULED' && running) ||
                  (match.status === 'LIVE' &&
                    (clock.phase === 'FINISHED' || clock.phase === 'PENDING')))
              )
                void onRefresh()
            }}
          />
        )}
        {match.statusReason && <Text className="native-match-reason">{match.statusReason}</Text>}
        {match.status === 'FINISHED' && match.resultStatus === 'LIVE_PREVIEW' && (
          <Text className="native-match-reason">
            当前为赛中暂存比分，待确认最终赛果后计入榜单与晋级
          </Text>
        )}
      </View>
      <View className="native-match-tabs" role="tablist">
        {(
          [
            ['ratings', '比赛评分'],
            ['events', '比赛事件'],
            ['lineups', '首发阵容'],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            className={tab === key ? 'is-active' : ''}
            aria-selected={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
          </Button>
        ))}
      </View>
      <NativeContentPager
        index={['ratings', 'events', 'lineups'].indexOf(tab)}
        onSelect={(index) => setTab((['ratings', 'events', 'lineups'] as const)[index]!)}
        pages={[
          <NativeRatings match={match} onUpdated={onUpdated} guideMode={guideMode} />,
          <NativeEvents match={match} active={tab === 'events'} guideMode={guideMode} />,
          <NativeLineups match={match} guideMode={guideMode} />,
        ]}
      />
    </View>
  )
}
function TeamSide({
  team,
  tournamentId,
  interactive = true,
}: {
  team: TeamSummary | null
  tournamentId: string
  interactive?: boolean
}) {
  return (
    <Button
      className="native-match-team"
      disabled={!team}
      onClick={() => {
        if (team && interactive) void openTeam(team.id, tournamentId)
      }}
    >
      <TeamCrest team={team} size="large" interactive={false} />
      <Text>{team?.shortName || team?.name || '待定'}</Text>
    </Button>
  )
}

type Playing = { source: string; title: string; video: boolean } | null
function NativeEvents({
  match,
  active,
  guideMode = false,
}: {
  match: MatchExperienceResponse
  active: boolean
  guideMode?: boolean
}) {
  const [media, setMedia] = useState<MediaAsset[]>([]),
    [error, setError] = useState(''),
    [playing, setPlaying] = useState<Playing>(null)
  const rows = useMemo(() => nativeTimeline(match), [match])
  const load = useCallback(() => {
    setError('')
    if (guideMode || !match.events.length || !readSession()) {
      setMedia([])
      return
    }
    void nativeMatchMedia(match.id)
      .then((data) =>
        setMedia(
          data.items.filter(
            (item) =>
              item.visibility !== 'HIDDEN' &&
              item.visibility !== 'DELETED' &&
              item.associationState !== 'REMOVED_OR_CHANGED',
          ),
        ),
      )
      .catch(() => setError('比赛片段暂未读取，点击重试'))
  }, [match.id, match.events.length])
  useEffect(load, [load])
  useEffect(() => {
    measureNativeContent()
  }, [media, error])
  const play = async (event: NativeMatchEvent, asset: MediaAsset, cachedSource?: string) => {
    try {
      const source =
        asset.status === 'PENDING'
          ? await ownMediaImage(asset.contentUrl)
          : asset.mimeType === 'video/mp4'
            ? resolveMediaUrl(asset.contentUrl)!
            : cachedSource || (await prepareMatchGif(asset))
      setPlaying({
        source,
        title: `${minuteLabel(event)} ${eventLabel(event.type)}`,
        video: asset?.mimeType === 'video/mp4',
      })
    } catch (issue) {
      void Taro.showToast({
        title: issue instanceof Error ? issue.message : '片段读取失败',
        icon: 'none',
      })
    }
  }
  return (
    <View className="native-match-events">
      {error && (
        <Button className="native-match-media-error" onClick={load}>
          {error}
        </Button>
      )}
      {match.penaltyShootout &&
        (match.penaltyShootout.kicks.length > 0 ||
          (match.homePenaltyScore !== null && match.awayPenaltyScore !== null)) && (
          <View className="native-match-shootout">
            <View className="native-match-shootout__head">
              <Text className="native-match-shootout__title">点球大战</Text>
              <Text className="native-match-shootout__score">
                {match.homeTeam?.shortName || match.homeTeam?.name || '主队'}{' '}
                {match.homePenaltyScore ?? 0} : {match.awayPenaltyScore ?? 0}{' '}
                {match.awayTeam?.shortName || match.awayTeam?.name || '客队'}
              </Text>
            </View>
            {match.penaltyShootout.kicks.length > 0 && (
              <View className="native-match-shootout__rows">
                {(['HOME', 'AWAY'] as const).map((side) => {
                  const sideKicks = match.penaltyShootout!.kicks.filter((k) => k.side === side)
                  const teamLabel =
                    side === 'HOME'
                      ? match.homeTeam?.shortName || match.homeTeam?.name || '主队'
                      : match.awayTeam?.shortName || match.awayTeam?.name || '客队'
                  return (
                    <View className="native-match-shootout__row" key={side}>
                      <Text className="native-match-shootout__team">{teamLabel}</Text>
                      <View className="native-match-shootout__kicks">
                        {Array.from({ length: match.penaltyShootout!.rounds }, (_, idx) => {
                          const round = idx + 1
                          const kick = sideKicks.find((k) => k.round === round)
                          return (
                            <View className="native-match-shootout__kick" key={round}>
                              <Text
                                className={`native-match-shootout__dot${kick?.outcome === 'SCORED' ? ' is-scored' : kick?.outcome === 'MISSED' ? ' is-missed' : ''}`}
                              >
                                {kick?.outcome === 'SCORED'
                                  ? '✓'
                                  : kick?.outcome === 'MISSED'
                                    ? '×'
                                    : `${round}`}
                              </Text>
                              {kick?.player && (
                                <Text className="native-match-shootout__player">
                                  {kick.player.shirtNumber ? `#${kick.player.shirtNumber}` : ''}
                                  {kick.player.displayName}
                                </Text>
                              )}
                            </View>
                          )
                        })}
                      </View>
                    </View>
                  )
                })}
              </View>
            )}
          </View>
        )}
      {!match.events.length && !match.penaltyShootout?.kicks.length && (
        <Text className="native-match-empty">比赛事件尚未公布</Text>
      )}
      {match.events.length > 0 && (
        <View className="native-match-timeline">
          {rows.map((row) => {
            if (row.kind === 'marker')
              return (
                <View className="native-timeline-marker" key={row.id}>
                  <Text>{row.label}</Text>
                </View>
              )
            const first = row.events[0]!,
              asset = media.find((item) => row.events.some((event) => event.id === item.targetId)),
              goal = isGoalEventType(first.type)
            return (
              <View className={`native-timeline-row native-timeline-row--${row.side}`} key={row.id}>
                <Text className="native-timeline-minute">{minuteLabel(first)}</Text>
                <View
                  className={`native-timeline-card${goal ? ' native-timeline-card--goal' : ''}`}
                >
                  {row.events.map((event) => (
                    <View key={event.id}>
                      {event.type === 'SUBSTITUTION' ? (
                        <>
                          <EventPerson
                            event={event}
                            related
                            icon="ON"
                            tournamentId={match.tournamentId}
                            interactive={!guideMode}
                          />
                          <EventPerson
                            event={event}
                            icon="OFF"
                            tournamentId={match.tournamentId}
                            interactive={!guideMode}
                          />
                        </>
                      ) : (
                        <>
                          <EventPerson
                            event={event}
                            icon={event.type}
                            tournamentId={match.tournamentId}
                            interactive={!guideMode}
                          />
                          {event.relatedPlayer && event.type === 'GOAL' && (
                            <EventPerson
                              event={event}
                              related
                              icon="ASSIST"
                              tournamentId={match.tournamentId}
                              interactive={!guideMode}
                            />
                          )}
                        </>
                      )}
                      {event.description &&
                        !isGoalEventType(event.type) &&
                        event.type !== 'SUBSTITUTION' && (
                          <Text className="native-event-description">{event.description}</Text>
                        )}
                    </View>
                  ))}
                  {asset && (
                    <NativeGoalClip
                      key={`${asset.id}:${asset.version || 0}`}
                      asset={asset}
                      active={active}
                      onPlay={(source) => void play(first, asset, source)}
                    />
                  )}
                </View>
              </View>
            )
          })}
        </View>
      )}
      {playing && (
        <NativeMatchPlayback
          key={playing.source}
          playing={playing}
          onClose={() => setPlaying(null)}
        />
      )}
    </View>
  )
}
function NativeMatchPlayback({
  playing,
  onClose,
}: {
  playing: NonNullable<Playing>
  onClose: () => void
}) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [fullScreen, setFullScreen] = useState(false)
  return (
    <NativeDialog
      title={playing.title}
      onClose={onClose}
      fullScreen={fullScreen}
      className="native-dialog--match-playback"
      footer={
        !playing.video && (
          <Button
            className="native-button native-match-fullscreen"
            onClick={() => setFullScreen((value) => !value)}
          >
            {fullScreen ? '退出全屏' : '全屏播放'}
          </Button>
        )
      }
    >
      {playing.video ? (
        <Video
          className="native-match-media-player"
          src={playing.source}
          controls
          autoplay
          loop
          showFullscreenBtn
          objectFit="contain"
        />
      ) : (
        <View className="native-match-media-frame">
          <Image
            key={attempt}
            className="native-match-media-player"
            src={
              attempt && !playing.source.startsWith(Taro.env.USER_DATA_PATH!)
                ? `${playing.source}${playing.source.includes('?') ? '&' : '?'}retry=${attempt}`
                : playing.source
            }
            mode="aspectFit"
            onLoad={() => setPhase('ready')}
            onError={() => setPhase('failed')}
          />
          {phase !== 'ready' && (
            <View className="native-match-media-state">
              <Text>{phase === 'loading' ? '正在加载 GIF…' : 'GIF 加载失败'}</Text>
              {phase === 'failed' && (
                <Button
                  className="native-button"
                  onClick={() => {
                    setPhase('loading')
                    setAttempt((value) => value + 1)
                  }}
                >
                  重试
                </Button>
              )}
            </View>
          )}
        </View>
      )}
    </NativeDialog>
  )
}
function EventPerson({
  event,
  related = false,
  icon,
  tournamentId,
  interactive = true,
}: {
  event: NativeMatchEvent
  related?: boolean
  icon?: string
  tournamentId: string
  interactive?: boolean
}) {
  const player = related ? event.relatedPlayer : event.player
  return (
    <Button
      className={`native-event-person${icon === 'OFF' || icon === 'ASSIST' ? ' is-muted' : ''}`}
      disabled={!player}
      onClick={() => {
        if (player && interactive) void openPlayer(player.id, tournamentId)
      }}
    >
      <Text>
        {player?.displayName || (event.type === 'OWN_GOAL' ? '球员待确认' : '球员待补充')}
      </Text>
      {icon && <NativeMatchIcon kind={icon} />}
    </Button>
  )
}

function NativeRatings({
  match,
  onUpdated,
  guideMode = false,
}: {
  match: MatchExperienceResponse
  onUpdated: (match: MatchExperienceResponse) => void
  guideMode?: boolean
}) {
  const [rating, setRating] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const saved = match.reviews.viewerReview?.rating || 0
  const finished = ['FINISHED', 'CONFIRMED'].includes(match.status)
  const scope = `match-comment:${match.id}`
  const [body, setBody] = useState(() => (guideMode ? '' : readNativeDraft(scope, '')))
  const lock = useRef(false)
  const commentsEnabled = nativeWriteEnabled('matchComments')
  useEffect(() => {
    measureNativeContent()
  }, [error])
  const changeBody = (text: string) => {
    setBody(text)
    if (!guideMode) saveNativeDraft(scope, text)
  }
  const clearBody = () => {
    setBody('')
    if (!guideMode) clearNativeDraft(scope)
  }
  useNativeLeaveProtection(
    !guideMode && commentsEnabled && Boolean(body.trim()),
    busy,
    clearBody,
    true,
  )
  const applyLocalReview = (stars: number | undefined, commentBody: string | null) => {
    const prev = match.reviews
    const nextStars = stars && !saved ? stars : undefined
    const nextCount = nextStars ? prev.ratingCount + 1 : prev.ratingCount
    const prevTotal = prev.averageRating !== null ? prev.averageRating * prev.ratingCount : 0
    const nextAverage = nextStars
      ? Math.round(((prevTotal + nextStars) / nextCount) * 10) / 10
      : prev.averageRating
    const counts = new Map<number, number>(
      [5, 4, 3, 2, 1].map((n) => [
        n,
        prev.ratingDistribution?.find((item) => item.rating === n)?.count || 0,
      ]),
    )
    if (nextStars) counts.set(nextStars, (counts.get(nextStars) || 0) + 1)
    const session = readSession()
    const nextComments = commentBody
      ? [
          {
            id: `guide-comment-${Date.now()}`,
            rating: nextStars || saved || rating || 5,
            body: commentBody,
            createdAt: new Date().toISOString(),
            author: {
              id: session?.user.id || 'guide-viewer',
              displayName: session?.user.displayName || '我',
              verificationLevel: session?.user.verificationLevel || 'VERIFIED',
              avatarUrl: session?.user.avatarUrl || null,
              messageable: false,
              official: false,
            },
          },
          ...prev.comments,
        ]
      : prev.comments
    onUpdated({
      ...match,
      reviews: {
        averageRating: nextAverage,
        ratingCount: nextCount,
        ratingDistribution: [5, 4, 3, 2, 1].map((n) => ({
          rating: n,
          count: counts.get(n) || 0,
        })),
        viewerReview: nextStars ? { rating: nextStars, body: commentBody } : prev.viewerReview,
        comments: nextComments,
      },
    })
  }
  const submit = async () => {
    if (!rating || busy || lock.current || saved || !finished) return
    const text = commentsEnabled ? body.trim() : ''
    if (guideMode) {
      applyLocalReview(rating, text || null)
      if (text) clearBody()
      return
    }
    if (!readSession()) {
      void Taro.showToast({ title: '登录后可以评分', icon: 'none' })
      return
    }
    setBusy(true)
    lock.current = true
    setError('')
    try {
      onUpdated(await productRepository.reviewMatch(match.id, rating, text || undefined))
      if (text) clearBody()
      void Taro.showToast({ title: '评分已保存', icon: 'success' })
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : '评分保存失败')
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  const comment = async () => {
    if (lock.current || !body.trim() || !finished) return
    if (guideMode) {
      applyLocalReview(!saved && rating ? rating : undefined, body.trim())
      clearBody()
      await Taro.hideKeyboard().catch(() => {})
      void Taro.showToast({ title: '已记录本次体验评论', icon: 'none' })
      return
    }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      onUpdated(
        await nativeSocialApi.commentMatch(
          match.id,
          saved ? undefined : rating || undefined,
          body.trim(),
        ),
      )
      clearBody()
      await Taro.hideKeyboard().catch(() => {})
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : '评论未发出，文字已保留')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <View className="native-match-ratings">
      {Boolean(match.flashReports?.length) && (
        <View className="native-review-card">
          <Text className="native-match-section-title">比赛快报</Text>
          {match.flashReports!.map((post) => (
            <FlashPreview key={post.id} post={post} />
          ))}
        </View>
      )}
      <View className="native-review-card">
        <View className="native-match-rating-summary">
          <Text>
            {match.reviews.averageRating === null ? '—' : match.reviews.averageRating.toFixed(1)}
          </Text>
          <View>
            <Text>比赛评分</Text>
            <Text>{match.reviews.ratingCount} 人评分</Text>
          </View>
          <Text className="native-match-rating-summary__prompt">
            {saved ? '我的评分' : '为这场比赛评分'}
          </Text>
        </View>
        {Boolean(saved) &&
          (match.reviews.ratingDistribution || []).map((item) => (
            <View className="native-rating-distribution" key={item.rating}>
              <Text>{item.rating} 星</Text>
              <View className="native-rating-track">
                <View
                  style={`width:${match.reviews.ratingCount ? (item.count / match.reviews.ratingCount) * 100 : 0}%;`}
                />
              </View>
              <Text>{item.count}</Text>
            </View>
          ))}
        <View className="native-rating-stars" role="group" aria-label="1至5星评分">
          {[1, 2, 3, 4, 5].map((value) => (
            <Button
              key={value}
              disabled={Boolean(saved) || !finished || busy}
              className={(saved || rating) >= value ? 'is-selected' : ''}
              aria-label={`${value}星`}
              aria-pressed={(saved || rating) === value}
              onClick={() => setRating(value)}
            >
              ★
            </Button>
          ))}
        </View>
        {error && <Text className="native-error">{error}</Text>}
        {saved ? (
          <Text className="native-note">已评分 {saved} 星</Text>
        ) : finished ? (
          <Button
            className="native-button native-button--primary"
            disabled={!rating || busy}
            loading={busy}
            onClick={() => void submit()}
          >
            确认评分
          </Button>
        ) : (
          <Text className="native-note">比赛结束后可以评分</Text>
        )}
      </View>
      <NativeMatchCheckin matchId={match.id} guideMode={guideMode} />
      <View className="native-review-card native-match-comment-card">
        <Text className="native-match-section-title">评论</Text>
        {commentsEnabled && finished && (guideMode || readSession()) && (
          <NativeSocialInput
            value={body}
            onChange={changeBody}
            onSend={() => void comment()}
            maximum={500}
            busy={busy}
            label="发表评论"
            placeholder={!saved && rating ? '写评论，也可以随评分一起提交…' : '聊聊这场比赛…'}
          />
        )}
        {match.reviews.comments.length ? (
          match.reviews.comments.map((comment) => (
            <View className="native-review-comment" key={comment.id}>
              <View className="native-review-comment__author">
                <UserAvatar
                  name={comment.author.displayName}
                  avatarUrl={comment.author.avatarUrl}
                  size="small"
                />
                <Text>{comment.author.displayName}</Text>
                <Text className="native-review-comment__stars" aria-label={`${comment.rating}星`}>
                  {'★'.repeat(Math.max(0, Math.min(5, Math.round(comment.rating))))}
                </Text>
              </View>
              <Text className="native-review-comment__body">{comment.body}</Text>
              <Text className="native-note">{formatDate(comment.createdAt)}</Text>
            </View>
          ))
        ) : (
          <Text className="native-match-comment-empty">暂无评论</Text>
        )}
      </View>
    </View>
  )
}
function FlashPreview({ post }: { post: PostSummary }) {
  const [failed, setFailed] = useState(false)
  const cover = [...(post.imageUrls || []), post.imageUrl].find(
    (url) => url && !url.includes('/demo/album:'),
  )
  const image = !failed ? resolveMediaUrl(cover) : undefined
  return (
    <Button className="native-match-flash" onClick={() => void openPost(post.id)}>
      {image && <Image mode="aspectFill" src={image} onError={() => setFailed(true)} />}
      <Text>{post.title || '比赛快报'}</Text>
    </Button>
  )
}
