import { NativeComposeEntry } from '../../components/native-social/compose-entry.weapp'
import { Button, Image, Input, Text, View } from '@tarojs/components'
import Taro, { getCurrentInstance, useDidHide, useDidShow } from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNativeRefreshTask } from '../../features/product/native-refresh.weapp'
import { markNativeHomeReady } from '../../features/getting-started/home-ready.weapp'
import { PublicShell } from '../../components/public-shell'
import { DataState } from '../../components/public-ui'
import { PostCard, ProductSection, TeamCrest } from '../../components/product-ui'
import { NativePlayerFace } from '../../components/native-ui/player-face.weapp'
import {
  DEFAULT_HERO_PHOTOS,
  HeroCarousel,
} from '../../components/hero-carousel/index.weapp'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeMatchRow } from '../../components/native-match-row/index.weapp'
import {
  productRepository,
  resolveMediaUrl,
  peekNativeProduct,
} from '../../features/product/product.repository'
import { readSession } from '../../features/product/session'
import { viewerDataTournament } from '../../features/product/competition-scope.weapp'
import { openPost } from '../../features/product/post-navigation'
import { openTeam } from '../../features/product/team-navigation'
import { openPlayer } from '../../features/product/player-navigation'
import { openMatch } from '../../features/product/match-navigation'
import { formatDate } from '../../features/product/product.format'
import type {
  HomeResponse,
  PostSummary,
  SearchCategory,
  SearchResponse,
} from '../../features/product/product.types'
import { buildHomeHeroSlides, tournamentHeroSlides } from './home-announcements'
import { balancedHomeFeedColumns } from './home-feed-layout'
import {
  nativeAnnouncements,
  nativeFocusLabel,
  nativeFocusMatches,
  nativeFocusValue,
  type NativeFocusMatch,
} from './home-display.logic.weapp'
import { loadNativeFocusPool } from '../../features/recommendation/focus.repository.weapp'
import { leagueDay } from '../../features/product/league-time'
import { focusPending } from '@xiaoqiu/contracts'
import {
  loadNativeFeed,
  NativeFeedExposure,
  flushFeedEvents,
  type NativeFeed,
} from '../../features/recommendation/feed.weapp'
import { useNativePanelVisible } from '../../components/native-navigation/panel-context.weapp'
import { nativeRecommendationConfig } from '../../features/recommendation/config.weapp'
import { useNativeCurrentUser } from '../../features/product/current-user.weapp'
import { useNativeDetailHistory } from '../../features/native-navigation/index.weapp'
import { recordSearchHistory, removeSearchHistoryItem } from './search-history.logic'
import './index.weapp.scss'
import { useNativeViewport } from '../../features/native-navigation/viewport.weapp'
import { nativeWideWindow } from '../../features/native-navigation/viewport.logic.weapp'
import {
  switchNativeSection,
  useNativeTournamentId,
} from '../../features/native-navigation/index.weapp'

const categories: Array<{ key: SearchCategory; label: string }> = [
  { key: 'ALL', label: '全部' },
  { key: 'PLAYER', label: '球员' },
  { key: 'TEAM', label: '球队' },
  { key: 'MATCH', label: '比赛' },
  { key: 'POST', label: '动态' },
]
function initialQuery() {
  const raw = getCurrentInstance().router?.params.query ?? ''
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '))
  } catch {
    return raw
  }
}

function readSearchHistory(storageKey: string): string[] {
  try {
    const raw = Taro.getStorageSync<unknown>(storageKey)
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function writeSearchHistory(storageKey: string, items: string[]) {
  try {
    Taro.setStorageSync(storageKey, items)
  } catch {
    /* Optional local history persistence. */
  }
}
export default function NativeHomeScreen() {
  const wide = nativeWideWindow(useNativeViewport())
  const feedUser = useNativeCurrentUser()
  const visible = useNativePanelVisible(),
    history = useNativeDetailHistory()
  const [appShown, setAppShown] = useState(true)
  useDidHide(() => {
    setAppShown(false)
    void flushFeedEvents()
  })
  const [feed, setFeed] = useState<NativeFeed | null>(null),
    [feedBusy, setFeedBusy] = useState(false),
    [feedError, setFeedError] = useState('')
  const feedTicket = useRef(0),
    feedLock = useRef(false),
    feedStarted = useRef(false)
  const routeTournamentId = useNativeTournamentId()
  useEffect(() => {
    if (!visible || !appShown || history.cursor >= 0) return
    let active = true
    // Warm the selected competition without mounting the schedule, team or data screens.
    const selection = routeTournamentId
      ? Promise.resolve(routeTournamentId)
      : viewerDataTournament()
    void selection
      .then((id) => {
        if (active && id) return productRepository.getCompetitionData(id)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [
    visible,
    appShown,
    history.cursor,
    routeTournamentId,
    feedUser?.id,
    feedUser?.organizationId,
    feedUser?.linkedPlayer?.id,
  ])
  const refreshFeed = useCallback(
    async (more = false) => {
      if (!nativeRecommendationConfig.enabled || feedLock.current) return
      feedLock.current = true
      const ticket = ++feedTicket.current
      setFeedBusy(true)
      try {
        void flushFeedEvents()
        const next = await loadNativeFeed(
          routeTournamentId,
          more ? feed?.batchId : undefined,
          more ? (feed?.nextCursor ?? undefined) : undefined,
        )
        if (ticket !== feedTicket.current) return
        setFeed((previous) =>
          more && previous
            ? {
                ...next,
                items: [
                  ...previous.items,
                  ...next.items.filter((p) => !previous.items.some((old) => old.id === p.id)),
                ],
              }
            : next,
        )
        setFeedError('')
      } catch (issue) {
        if (ticket === feedTicket.current)
          setFeedError(issue instanceof Error ? issue.message : '动态推荐暂时不可用，请重试')
      } finally {
        if (ticket === feedTicket.current) {
          feedLock.current = false
          setFeedBusy(false)
        }
      }
    },
    [routeTournamentId, feed?.batchId, feed?.nextCursor],
  )
  useEffect(() => {
    feedLock.current = false
    feedStarted.current = false
    setFeed(null)
    setFeedBusy(false)
    setFeedError('')
    return () => {
      feedTicket.current++
    }
  }, [routeTournamentId, feedUser?.id, feedUser?.organizationId])
  const [home, setHome] = useState<HomeResponse | null>(
      () =>
        peekNativeProduct<HomeResponse>(
          `/public/home${routeTournamentId ? `?tournamentId=${encodeURIComponent(routeTournamentId)}` : ''}`,
        ) || null,
    ),
    [error, setError] = useState('')
  useEffect(() => {
    if (
      !home ||
      (routeTournamentId && home.tournament.id !== routeTournamentId) ||
      !visible ||
      !appShown ||
      feedStarted.current
    )
      return
    feedStarted.current = true
    void refreshFeed()
  }, [
    home,
    visible,
    appShown,
    routeTournamentId,
    feedUser?.id,
    feedUser?.organizationId,
    refreshFeed,
  ])
  const [query, setQuery] = useState(initialQuery),
    [searchMode, setSearchMode] = useState(() => getCurrentInstance().router?.params.search === '1')
  const [category, setCategory] = useState<SearchCategory>('ALL'),
    [results, setResults] = useState<SearchResponse | null>(null)
  const [searching, setSearching] = useState(false),
    [searchError, setSearchError] = useState(''),
    [announcement, setAnnouncement] = useState<PostSummary | null>(null)
  const historyKey = `xiaoqiu.home.search-history.v1:${feedUser?.organizationId || 'public'}:${feedUser?.id || 'guest'}`
  const [historyList, setHistoryList] = useState<string[]>(() => readSearchHistory(historyKey))
  useEffect(() => {
    setHistoryList(readSearchHistory(historyKey))
  }, [historyKey])
  const [noticesOpen, setNoticesOpen] = useState(false)
  const [focusPool, setFocusPool] = useState<{
    tournamentId: string
    userKey: string
    matches: NativeFocusMatch[]
  } | null>(null)
  const focusSequence = useRef(0)
  const focusUserKey = `${feedUser?.organizationId || ''}:${feedUser?.id || ''}`
  const refreshFocus = useCallback(async () => {
    if (!home) return
    const ticket = ++focusSequence.current
    const token = readSession()?.accessToken
    try {
      const matches = await loadNativeFocusPool(home.tournament.id)
      if (ticket === focusSequence.current && token === readSession()?.accessToken)
        setFocusPool({ tournamentId: home.tournament.id, userKey: focusUserKey, matches })
    } catch {
      /* Keep the last shortlist for this account during a temporary outage. */
    }
  }, [home?.tournament.id, focusUserKey])
  useEffect(() => {
    if (visible && appShown && history.cursor < 0) void refreshFocus()
    return () => {
      focusSequence.current++
    }
  }, [visible, appShown, history.cursor, refreshFocus])
  useEffect(() => {
    const refresh = () => {
      void refreshFocus()
    }
    Taro.eventCenter.on('xiaoqiu:native-team-preferences', refresh)
    return () => {
      Taro.eventCenter.off('xiaoqiu:native-team-preferences', refresh)
    }
  }, [refreshFocus])
  const sequence = useRef(0),
    homeSequence = useRef(0),
    loaded = useRef(false),
    likes = useRef(new Set<string>())
  const load = useCallback(async () => {
    const ticket = ++homeSequence.current
    try {
      const data = await productRepository.getHome(routeTournamentId)
      if (ticket !== homeSequence.current) return
      setHome(data)
      setError('')
      loaded.current = true
      markNativeHomeReady()
    } catch (reason) {
      if (ticket === homeSequence.current)
        setError(reason instanceof Error ? reason.message : '首页读取失败')
    }
  }, [routeTournamentId])
  useNativeRefreshTask(async () => {
    await Promise.all([load(), refreshFeed(), refreshFocus()])
    if (searchMode && query.trim()) await search(query, category)
  }, () => Promise.all([load(), refreshFocus()]))
  useEffect(() => {
    const published = (post: PostSummary) => {
      setFeed((current) =>
        current
          ? { ...current, items: [post, ...current.items.filter((item) => item.id !== post.id)] }
          : current,
      )
      setHome((current) =>
        current && (!post.tournamentId || post.tournamentId === current.tournament.id)
          ? { ...current, posts: [post, ...current.posts.filter((item) => item.id !== post.id)] }
          : current,
      )
    }
    Taro.eventCenter.on('xiaoqiu:native-post-published', published)
    return () => {
      Taro.eventCenter.off('xiaoqiu:native-post-published', published)
    }
  }, [])
  useEffect(() => {
    void load()
    return () => {
      sequence.current++
      homeSequence.current++
    }
  }, [load])
  useDidShow(() => {
    setAppShown(true)
    if (loaded.current) void load()
  })
  const search = useCallback(
    async (text: string, selected: SearchCategory) => {
      const trimmed = text.trim()
      if (!trimmed) {
        void Taro.showToast({ title: '请输入搜索内容', icon: 'none' })
        return
      }
      const ticket = ++sequence.current
      setHistoryList((previous) => {
        const next = recordSearchHistory(previous, trimmed)
        writeSearchHistory(historyKey, next)
        return next
      })
      setSearchMode(true)
      setSearching(true)
      setResults(null)
      setSearchError('')
      void Taro.hideKeyboard()
      try {
        const result = await productRepository.search(trimmed, selected, home?.tournament.id)
        if (sequence.current === ticket) setResults(result)
      } catch (reason) {
        if (sequence.current === ticket)
          setSearchError(reason instanceof Error ? reason.message : '搜索失败')
      } finally {
        if (sequence.current === ticket) setSearching(false)
      }
    },
    [home?.tournament.id, historyKey],
  )
  useEffect(() => {
    if (getCurrentInstance().router?.params.search === '1' && query.trim())
      void search(query, category)
  }, [])
  const clearSearchQuery = useCallback(() => {
    sequence.current++
    setQuery('')
    setResults(null)
    setSearchError('')
    setSearching(false)
  }, [])
  const closeSearch = useCallback(() => {
    sequence.current++
    setQuery('')
    setCategory('ALL')
    setSearchMode(false)
    setResults(null)
    setSearchError('')
    setSearching(false)
    void Taro.hideKeyboard().catch(() => {})
  }, [])
  useEffect(() => {
    const onHomeSection = (section: string) => {
      if (section === 'home') closeSearch()
    }
    Taro.eventCenter.on('xiaoqiu:native-section-reselect', onHomeSection)
    Taro.eventCenter.on('xiaoqiu:native-main-section', onHomeSection)
    return () => {
      Taro.eventCenter.off('xiaoqiu:native-section-reselect', onHomeSection)
      Taro.eventCenter.off('xiaoqiu:native-main-section', onHomeSection)
    }
  }, [closeSearch])
  const like = async (post: PostSummary) => {
    if (!readSession()) {
      void Taro.showToast({ title: '登录后可以点赞', icon: 'none' })
      return
    }
    if (likes.current.has(post.id)) return
    likes.current.add(post.id)
    try {
      const result = await productRepository.setLike(post.id, !post.likedByMe)
      setFeed((current) =>
        current
          ? {
              ...current,
              items: current.items.map((item) =>
                item.id === post.id
                  ? { ...item, likedByMe: result.liked, likeCount: result.likeCount }
                  : item,
              ),
            }
          : current,
      )
      setHome((current) =>
        current
          ? {
              ...current,
              posts: current.posts.map((item) =>
                item.id === post.id
                  ? { ...item, likedByMe: result.liked, likeCount: result.likeCount }
                  : item,
              ),
            }
          : current,
      )
    } catch (reason) {
      void Taro.showToast({
        title: reason instanceof Error ? reason.message : '点赞失败',
        icon: 'none',
      })
    } finally {
      likes.current.delete(post.id)
    }
  }
  const announcements = home ? nativeAnnouncements(home) : []
  const heroEntries = home
    ? buildHomeHeroSlides(
        tournamentHeroSlides(home.announcements),
        announcements,
        DEFAULT_HERO_PHOTOS,
        resolveMediaUrl,
      )
    : []
  return (
    <PublicShell
      active="home"
      tournamentId={home?.tournament.id}
      headerSearch={null}
      onActiveReselect={() => {
        closeSearch()
        void Taro.pageScrollTo({ scrollTop: 0, duration: 180 })
      }}
    >
      <View className="native-home-page">
        {!home && !error && <DataState kind="loading" title="正在进入晓球" />}
        {error && (
          <DataState kind="error" title="首页暂不可用" description={error} onRetry={load} />
        )}
        {!searchMode && (
          <View id="native-guide-home-hero">
            <HeroCarousel
              cupName={
                home?.tournament.cupName ||
                home?.tournament.name
                  .split('·')[0]
                  ?.replace(/（[男女]足）$/, '')
                  .trim()
              }
              seasonName={home?.tournament.seasonName}
              {...(heroEntries.length
                ? {
                    photos: heroEntries,
                    onSelect: (index: number) => {
                      const post = heroEntries[index]?.post
                      if (post) setAnnouncement(post)
                    },
                  }
                : {})}
            />
          </View>
        )}
        <View className="native-home-search" id="native-guide-home-search">
          {searchMode ? (
            <Button
              hoverClass="native-press"
              hoverStartTime={0}
              hoverStayTime={60}
              className="native-home-search__back"
              aria-label="返回首页"
              onClick={closeSearch}
            >
              <View className="native-home-search__back-icon" />
            </Button>
          ) : (
            <View className="native-home-search__icon" />
          )}
          <Input
            id="native-home-search-input"
            className="native-search__input"
            confirmType="search"
            placeholder="搜索球员、球队、比赛或动态"
            value={query}
            onFocus={() => setSearchMode(true)}
            onInput={(event) => {
              setQuery(event.detail.value)
              if (!event.detail.value.trim()) {
                sequence.current++
                setResults(null)
                setSearchError('')
                setSearching(false)
              }
            }}
            onConfirm={() => void search(query, category)}
          />
          {query.length > 0 && (
            <Button
              hoverClass="native-press"
              hoverStartTime={0}
              hoverStayTime={60}
              className="native-home-search__clear"
              aria-label="清空搜索关键词"
              onClick={clearSearchQuery}
            >
              ×
            </Button>
          )}
          <Button
            hoverClass="native-press"
            hoverStartTime={0}
            hoverStayTime={60}
            className="native-home-search__submit"
            onClick={() => void search(query, category)}
          >
            搜索
          </Button>
        </View>
        {searchMode ? (
          <View className="native-home-search-results">
            {(searching || results || searchError) && (
              <View className="native-search-toolbar">
                <View className="native-search-categories">
                  {categories.map((item) => (
                    <Button
                      hoverClass="native-press"
                      hoverStartTime={0}
                      hoverStayTime={60}
                      className={category === item.key ? 'is-active' : ''}
                      key={item.key}
                      onClick={() => {
                        setCategory(item.key)
                        if (query.trim()) void search(query, item.key)
                      }}
                    >
                      {item.label}
                    </Button>
                  ))}
                </View>
              </View>
            )}
            {!searching && !results && !searchError && (
              <View className="native-search-history">
                <View className="native-search-history__head">
                  <Text className="native-search-history__title">搜索历史</Text>
                  {historyList.length > 0 && (
                    <Button
                      hoverClass="native-press"
                      hoverStartTime={0}
                      hoverStayTime={60}
                      className="native-search-history__clear"
                      onClick={() => {
                        setHistoryList([])
                        writeSearchHistory(historyKey, [])
                      }}
                    >
                      清空
                    </Button>
                  )}
                </View>
                {historyList.length > 0 ? (
                  <View className="native-search-history__items">
                    {historyList.map((term) => (
                      <View className="native-search-history__chip" key={term}>
                        <Button
                          hoverClass="native-press"
                          hoverStartTime={0}
                          hoverStayTime={60}
                          className="native-search-history__term"
                          onClick={() => {
                            setQuery(term)
                            void search(term, category)
                          }}
                        >
                          {term}
                        </Button>
                        <Button
                          hoverClass="native-press"
                          hoverStartTime={0}
                          hoverStayTime={60}
                          className="native-search-history__remove"
                          aria-label={`删除搜索历史 ${term}`}
                          onClick={() => {
                            setHistoryList((previous) => {
                              const next = removeSearchHistoryItem(previous, term)
                              writeSearchHistory(historyKey, next)
                              return next
                            })
                          }}
                        >
                          ×
                        </Button>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text className="native-note">暂无搜索历史</Text>
                )}
              </View>
            )}
            {searching && <DataState kind="loading" title="正在搜索" />}
            {searchError && (
              <DataState
                kind="error"
                title="搜索失败"
                description={searchError}
                onRetry={() => void search(query, category)}
              />
            )}
            {results && <SearchResults data={results} tournamentId={home?.tournament.id ?? ''} />}
          </View>
        ) : (
          home && (
            <>
              <View className="native-home-section" id="native-guide-home-focus">
                <ProductSection
                  kicker="MATCH CENTRE"
                  title="焦点赛事"
                  actionLabel="查看全部"
                  onAction={() => void switchNativeSection('schedule', home.tournament.id)}
                />
                <View className="native-home-focus">
                  {(focusPool?.tournamentId === home.tournament.id &&
                  focusPool.userKey === focusUserKey
                    ? focusPool.matches
                    : nativeFocusMatches(home.focusMatches)
                  ).map((match) => (
                    <FocusCard key={match.id} match={match} tournamentName={home.tournament.name} />
                  ))}
                </View>
              </View>
              {announcements.length > 0 && (
                <Button
                  className="native-home-announcement"
                  id="native-guide-home-notice"
                  onClick={() => setNoticesOpen(true)}
                >
                  <View className="native-home-announcement__icon" />
                  <Text>{announcements[0]!.title || '官方公告'}</Text>
                  <Text>›</Text>
                </Button>
              )}
              <View className="native-home-section" id="native-home-feed-start">
                <NativeComposeEntry tournamentId={home?.tournament.id} />
                <View id="native-guide-home-feed">
                  <View className="native-feed-heading">
                    <ProductSection kicker="CAMPUS FEED" title="绿茵动态" />
                    {nativeRecommendationConfig.enabled && (
                      <Button
                        hoverClass="native-press"
                        hoverStartTime={0}
                        hoverStayTime={60}
                        className="native-feed-change"
                        disabled={feedBusy}
                        onClick={() => void refreshFeed()}
                      >
                        <View
                          className={`native-feed-refresh${feedBusy ? ' is-spinning' : ''}`}
                          aria-hidden
                        />
                        <Text>换一批</Text>
                      </Button>
                    )}
                  </View>
                </View>
                {feedError && (
                  <View className="native-feed-error">
                    <Text>{feedError}</Text>
                    <Button disabled={feedBusy} onClick={() => void refreshFeed()}>
                      重试
                    </Button>
                  </View>
                )}
                {(feed?.items ?? home.posts).length ? (
                  <View className="native-home-feed">
                    {balancedHomeFeedColumns(
                      feed?.items ?? home.posts,
                      wide ? 3 : 2,
                      (post) => Boolean(post.imageUrl || post.imageUrls?.length),
                      (post) => {
                        const hasImg = Boolean(post.imageUrl || post.imageUrls?.length)
                        const titleLines = post.title ? Math.min(2, Math.max(1, Math.ceil(post.title.length / 10))) : 0
                        const bodyLines = Math.min(4, Math.max(1, Math.ceil((post.body?.length ?? 0) / 13)))
                        return (
                          56 +
                          (hasImg ? 216 : 0) +
                          (titleLines ? titleLines * 38 + 12 : 0) +
                          bodyLines * 34 +
                          12 +
                          (post.tags?.length ? 40 : 0) +
                          52 +
                          18
                        )
                      },
                    ).map((posts, column) => (
                      <View className="native-home-feed__column" key={column}>
                        {posts.map((post) => (
                          <NativeFeedExposure
                            key={post.id}
                            postId={post.id}
                            batchId={feed?.batchId || ''}
                            active={
                              Boolean(feed) &&
                              appShown &&
                              visible &&
                              history.cursor < 0 &&
                              !noticesOpen &&
                              !announcement
                            }
                          >
                            <PostCard
                              post={post}
                              variant="home"
                              onOpen={() => void openPost(post.id)}
                              onLike={() => void like(post)}
                            />
                          </NativeFeedExposure>
                        ))}
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text className="native-note">暂无绿茵动态</Text>
                )}
                {feed?.nextCursor !== null && feed?.nextCursor !== undefined && (
                  <Button
                    hoverClass="native-press"
                    hoverStartTime={0}
                    hoverStayTime={60}
                    className="native-feed-more"
                    disabled={feedBusy}
                    loading={feedBusy}
                    onClick={() => void refreshFeed(true)}
                  >
                    加载更多
                  </Button>
                )}
              </View>
            </>
          )
        )}
      </View>
      {noticesOpen && (
        <NativeDialog title="官方公告" compact={false} onClose={() => setNoticesOpen(false)}>
          {announcements.map((post) => (
            <Button
              hoverClass="native-press"
              hoverStartTime={0}
              hoverStayTime={60}
              className="native-announcement-row"
              key={post.id}
              onClick={() => {
                setNoticesOpen(false)
                setAnnouncement(post)
              }}
            >
              <Text>{post.title || '官方公告'}</Text>
              <Text>{leagueDay(post.publishedAt)}</Text>
            </Button>
          ))}
        </NativeDialog>
      )}
      {announcement && (
        <NativeDialog
          title={announcement.title || '赛事公告'}
          onClose={() => setAnnouncement(null)}
        >
          <Text className="native-note">{formatDate(announcement.publishedAt)}</Text>
          <Text className="native-announcement-body">{announcement.body}</Text>
          {(() => {
            const images = (
              announcement.imageUrls?.length
                ? announcement.imageUrls
                : announcement.imageUrl
                  ? [announcement.imageUrl]
                  : []
            )
              .map((u) => resolveMediaUrl(u))
              .filter((u): u is string => Boolean(u))
            return images.map((src) => (
              <Image
                key={src}
                className="native-announcement-image"
                mode="widthFix"
                src={src}
                onClick={() => void Taro.previewImage({ current: src, urls: images })}
              />
            ))
          })()}
        </NativeDialog>
      )}
    </PublicShell>
  )
}
function FocusCard({ match, tournamentName }: { match: NativeFocusMatch; tournamentName: string }) {
  const scored = match.status === 'LIVE' || (match.homeScore !== null && match.awayScore !== null)
  return (
    <Button
      hoverClass="native-press"
      hoverStartTime={0}
      hoverStayTime={60}
      className={`native-focus-card${scored ? ' native-focus-card--scored' : ''}${focusPending(match.status) ? ' native-focus-card--pending' : ''}`}
      onClick={() => void openMatch(match.id, match.tournamentId)}
    >
      <Text className="native-focus-card__label">{nativeFocusLabel(match, tournamentName)}</Text>
      <View className="native-focus-card__teams">
        <View>
          <TeamCrest team={match.homeTeam} interactive={false} size="small" />
          <Text>{match.homeTeam?.shortName || match.homeTeam?.name || '待定'}</Text>
        </View>
        <View>
          <TeamCrest team={match.awayTeam} interactive={false} size="small" />
          <Text>{match.awayTeam?.shortName || match.awayTeam?.name || '待定'}</Text>
        </View>
        <Text
          className={`native-focus-card__value${scored ? '' : ' native-focus-card__value--time'}`}
        >
          {nativeFocusValue(match)}
        </Text>
      </View>
    </Button>
  )
}
function SearchResults({ data, tournamentId }: { data: SearchResponse; tournamentId: string }) {
  const count = data.players.length + data.teams.length + data.matches.length + data.posts.length
  return (
    <View>
      <Text className="native-note native-search-count">{count} 项结果</Text>
      {count === 0 && <DataState kind="empty" title="没有找到相关内容" />}
      {data.players.map((player) => (
        <Button
          hoverClass="native-press"
          hoverStartTime={0}
          hoverStayTime={60}
          className="native-search-result-row"
          key={player.id}
          onClick={() => void openPlayer(player.id, tournamentId)}
        >
          <NativePlayerFace
            playerId={player.id}
            tournamentId={tournamentId}
            name={player.displayName}
            avatarUrl={player.avatarUrl}
            loadPortrait
          />
          <View className="native-search-result-copy">
            <Text>{player.displayName}</Text>
            <Text className="native-note">{player.team?.name ?? '球员'}</Text>
          </View>
          <Text>›</Text>
        </Button>
      ))}
      {data.teams.map((team) => (
        <Button
          hoverClass="native-press"
          hoverStartTime={0}
          hoverStayTime={60}
          className="native-search-result-row"
          key={team.id}
          onClick={() => void openTeam(team.id, tournamentId)}
        >
          <TeamCrest team={team} interactive={false} size="small" />
          <Text>{team.name}</Text>
          <Text>›</Text>
        </Button>
      ))}
      {data.matches.map((match) => (
        <NativeMatchRow key={match.id} match={match} showDate />
      ))}
      {data.posts.map((post) => (
        <PostCard key={post.id} post={post} onOpen={() => void openPost(post.id)} />
      ))}
    </View>
  )
}
