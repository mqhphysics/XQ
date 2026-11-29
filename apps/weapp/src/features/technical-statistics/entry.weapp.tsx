import { Button, Input, Picker, Text, View } from '@tarojs/components'
import { useContext, useEffect, useRef, useState } from 'react'
import Taro, { useDidHide, useDidShow } from '@tarojs/taro'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeDetailActiveContext } from '../native-navigation/detail-context.weapp'
import { productConfigRepository } from '../product-config/product-config.repository'
import { canReportMatch } from '../identity/entry-scope'
import { openOfficialAppeal } from '../messages/official-appeal.weapp'
import { useNativeCurrentUser } from '../product/current-user.weapp'
import { NativeMatchClock } from '../readonly-match/clock.weapp'
import { nativeRecordingFinished } from './recording-events.weapp'
import { NativeMatchReportDialog } from '../match-report/editor.weapp'
import { openNativeTechnical } from '../native-navigation/index.weapp'
import { request } from '../product/product.repository'
import { campusRepository } from '../campus/campus.repository.h5'
import { realTournaments } from '../product/competition-scope.weapp'
import { openMatch } from '../product/match-navigation'
import { formatDate, formatTime } from '../product/product.format'
import { technicalApi } from './repository.weapp'
import type { MatchExperienceResponse } from '../product/product.types'
import type { AccountCapabilities } from '../../../../../packages/contracts/src/product-config'
import {
  COMBINED_ONGOING_TOURNAMENT_ID,
  filterReporterMatches,
  reporterTournamentTag,
  selectOngoingReporterTournaments,
  sortReporterMatches,
  reporterMatchKind,
  reporterMatchLabel,
} from './reporter-matches.logic.weapp'

interface ReportPermissionWorkspace {
  blockingReasons: string[]
  permissions: {
    isAdministrator: boolean
    canRecordTechnical: boolean
  }
  inline: {
    canStart: boolean
    editor: boolean
    completed: boolean
    changeRequested: boolean
  }
}

const RECORDER_ROLES = new Set([
  'MATCH_REPORTER',
  'TOURNAMENT_ADMIN',
  'ORGANIZATION_ADMIN',
  'PLATFORM_ADMIN',
])

interface EntryPermState {
  phase: 'loading' | 'ready' | 'error'
  hasScope: boolean
  infoAllowed: boolean
  infoReason: string
  techAllowed: boolean
  techReason: string
}

export function NativeTechnicalEntry({
  matchId,
  tournamentId,
  match,
  autoOpenReport = false,
}: {
  matchId: string
  tournamentId: string
  match?: MatchExperienceResponse
  autoOpenReport?: boolean
}) {
  const user = useNativeCurrentUser()
  const hasRecorderRole = Boolean(user?.roles?.some((item) => RECORDER_ROLES.has(item.role)))
  const [entry, setEntry] = useState<EntryPermState>(() => ({
    phase: hasRecorderRole ? 'loading' : 'ready',
    hasScope: false,
    infoAllowed: false,
    infoReason: '',
    techAllowed: false,
    techReason: '',
  }))
  const [checkingInfo, setCheckingInfo] = useState(false)
  const [clockRequest, setClockRequest] = useState(0)
  const [reportOpen, setReportOpen] = useState(false)
  const [clockOpen, setClockOpen] = useState(false)
  const [lockModal, setLockModal] = useState<{ title: string; reason: string } | null>(null)
  const pendingInfoTap = useRef(false)
  const usedAutoOpen = useRef(false)
  const [finishedHere, setFinishedHere] = useState(false)
  const finished = finishedHere || match?.status === 'FINISHED' || match?.status === 'CONFIRMED'
  const enter = (next: EntryPermState) => {
    if (!finished && (next.infoAllowed || next.techAllowed)) setClockRequest((n) => n + 1)
    else if (next.infoAllowed) setReportOpen(true)
    else setLockModal({ title: '录入暂不可用', reason: next.infoReason })
  }
  const handoff = () => {
    setFinishedHere(true)
    setReportOpen(true)
  }
  useEffect(() => {
    const finish = (id: string) => {
      if (id === matchId) handoff()
    }
    Taro.eventCenter.on(nativeRecordingFinished, finish)
    return () => {
      Taro.eventCenter.off(nativeRecordingFinished, finish)
    }
  }, [matchId])
  const modalOpenRef = useRef(false)
  modalOpenRef.current = Boolean(reportOpen || lockModal || clockOpen)
  const active = useContext(NativeDetailActiveContext)
  const [shown, setShown] = useState(true)
  useDidShow(() => setShown(true))
  useDidHide(() => setShown(false))
  useEffect(() => {
    usedAutoOpen.current = false
  }, [matchId])
  useEffect(() => {
    if (autoOpenReport && !usedAutoOpen.current && entry.phase === 'ready' && entry.infoAllowed) {
      usedAutoOpen.current = true
      enter(entry)
    }
  }, [autoOpenReport, entry.phase, entry.infoAllowed, finished])
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    if (!modalOpenRef.current) {
      setEntry((previous) => ({
        phase: hasRecorderRole ? 'loading' : 'ready',
        hasScope: previous.hasScope,
        infoAllowed: false,
        infoReason: '',
        techAllowed: false,
        techReason: '',
      }))
    }
    const resolveTap = (next: EntryPermState) => {
      if (pendingInfoTap.current) {
        pendingInfoTap.current = false
        setCheckingInfo(false)
        enter(next)
      }
    }
    const refresh = async () => {
      try {
        const caps = await productConfigRepository.getCapabilities()
        if (!alive) return
        if (
          !caps.modules.matchReporting?.enabled ||
          !canReportMatch(caps.actions['matchReports.write'], caps.organizationId, {
            id: matchId,
            tournamentId,
          })
        ) {
          const reason =
            caps.actions['matchReports.write']?.reason || '当前账号暂未获得本场比赛的记录权限'
          const next: EntryPermState = {
            phase: 'ready',
            hasScope: false,
            infoAllowed: false,
            infoReason: reason,
            techAllowed: false,
            techReason: reason,
          }
          setEntry(next)
          resolveTap(next)
          return
        }
        const workspace = await request<ReportPermissionWorkspace>(
          `/matches/${encodeURIComponent(matchId)}/report`,
        )
        if (!alive) return
        const administrator = workspace.permissions.isAdministrator
        const infoAllowed =
          administrator ||
          Boolean(
            workspace.inline.canStart || (workspace.inline.editor && workspace.inline.completed),
          )
        const infoReason = infoAllowed
          ? ''
          : workspace.inline?.changeRequested
            ? '修改申请已提交，正在等待赛事管理员审核解锁'
            : workspace.blockingReasons?.[0] || '本场信息录入已锁定，暂无法直接编辑'
        const techAllowed = administrator || workspace.permissions.canRecordTechnical
        const techReason = techAllowed
          ? ''
          : workspace.blockingReasons?.[0] || '当前尚未开放技术统计记录或本场已锁定'
        const next: EntryPermState = {
          phase: 'ready',
          hasScope: true,
          infoAllowed,
          infoReason,
          techAllowed,
          techReason,
        }
        setEntry(next)
        resolveTap(next)
      } catch {
        if (!alive) return
        const next: EntryPermState = {
          phase: 'error',
          hasScope: hasRecorderRole,
          infoAllowed: false,
          infoReason: '录入权限校验失败，可稍后重试或联系官方核实',
          techAllowed: false,
          techReason: '技术统计权限校验失败，可稍后重试或联系官方核实',
        }
        setEntry(next)
        resolveTap(next)
      } finally {
        if (alive) {
          timer = setTimeout(() => {
            if (!alive) return
            if (modalOpenRef.current) {
              timer = setTimeout(() => void refresh(), 5000)
              return
            }
            void refresh()
          }, 15000)
        }
      }
    }
    if (user && shown && active) void refresh()
    return () => {
      alive = false
      pendingInfoTap.current = false
      setCheckingInfo(false)
      if (timer) clearTimeout(timer)
    }
  }, [
    user?.id,
    user?.organizationId,
    hasRecorderRole,
    matchId,
    tournamentId,
    shown,
    active,
    finished,
  ])

  const showTools = Boolean(user) && (hasRecorderRole || entry.hasScope)
  if (!showTools) return null
  const infoLocked =
    entry.phase !== 'loading' && !entry.infoAllowed && (finished || !entry.techAllowed)

  return (
    <>
      <View className="native-recording-tools">
        <Button
          className={`native-recording-tool${infoLocked ? ' is-locked' : ''}`}
          loading={checkingInfo}
          onClick={() => {
            if (entry.phase === 'loading') {
              pendingInfoTap.current = true
              setCheckingInfo(true)
              return
            }
            enter(entry)
          }}
        >
          <View className="native-recording-tool__pen" aria-hidden />
          <Text>{finished ? '录入赛果' : '比赛录入'}</Text>
        </Button>
      </View>
      {!finished && (
        <NativeMatchClock
          matchId={matchId}
          initial={match?.clock}
          initialScore={match?.id === matchId ? [match.homeScore, match.awayScore] : undefined}
          teamNames={[
            match?.homeTeam?.name || match?.homeTeam?.shortName || '待定',
            match?.awayTeam?.name || match?.awayTeam?.shortName || '待定',
          ]}
          allowStart
          allowLiveControls
          openRequest={clockRequest}
          onDialogOpenChange={setClockOpen}
          onOpenTechnical={entry.techAllowed ? () => void openNativeTechnical(matchId) : undefined}
          onFinished={handoff}
        />
      )}
      {reportOpen && (
        <NativeMatchReportDialog matchId={matchId} onClose={() => setReportOpen(false)} />
      )}
      {lockModal && (
        <NativeDialog
          title={lockModal.title}
          onClose={() => setLockModal(null)}
          footer={
            <View className="native-recording-lock-actions">
              <Button className="native-button" onClick={() => setLockModal(null)}>
                知道了
              </Button>
              <Button
                className="native-button native-button--primary"
                onClick={() => {
                  setLockModal(null)
                  void openOfficialAppeal()
                }}
              >
                申诉 / 联系官方纠错
              </Button>
            </View>
          }
        >
          <Text className="native-note">{lockModal.reason}</Text>
        </NativeDialog>
      )}
    </>
  )
}
type EntryMatch = {
  recordingComplete?: boolean
  pendingReason?: string | null | undefined
  id: string
  tournamentId?: string
  competitionTag?: string
  scheduledStartAt: string | null
  status: string
  homeScore: number | null
  awayScore: number | null
  homeTeam: { shortName?: string; name: string } | null
  awayTeam: { shortName?: string; name: string } | null
}
export function NativeReporterMatches({
  tournamentId: _initialTournamentId,
  onSelect,
}: {
  tournamentId: string
  onSelect: () => void
}) {
  const [catalog, setCatalog] = useState<Array<{ id: string; name: string }>>([]),
    [ongoingTournaments, setOngoingTournaments] = useState<Array<{ id: string; name: string }>>([]),
    [caps, setCaps] = useState<AccountCapabilities | null>(null)
  const [selected, setSelected] = useState(''),
    [matches, setMatches] = useState<EntryMatch[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [pendingOnly, setPendingOnly] = useState(false)
  useEffect(() => {
    let alive = true
    setLoading(true)
    void Promise.all([campusRepository.catalog(), productConfigRepository.getCapabilities()])
      .then(([data, capabilities]) => {
        if (!alive) return
        const capability = capabilities.actions['matchReports.write']
        if (!capabilities.modules.matchReporting?.enabled || !capability?.enabled)
          throw Error(capability?.reason || '当前没有比赛记录权限')
        const tournaments = realTournaments(data).filter(
          (t) =>
            t.status !== 'DRAFT' &&
            capability.scopes.some(
              (s) =>
                (s.type === 'ORGANIZATION' && s.id === capabilities.organizationId) ||
                (s.type === 'TOURNAMENT' && s.id === t.id) ||
                s.type === 'MATCH',
            ),
        )
        const ongoing = selectOngoingReporterTournaments(data, tournaments)
        const hasCombined = ongoing.length > 1
        const pickerList = hasCombined
          ? [{ id: COMBINED_ONGOING_TOURNAMENT_ID, name: '进行中' }, ...tournaments]
          : tournaments
        setCaps(capabilities)
        setOngoingTournaments(ongoing)
        setCatalog(pickerList)
        setSelected((current) => {
          if (current && pickerList.some((t) => t.id === current)) return current
          return hasCombined ? COMBINED_ONGOING_TOURNAMENT_ID : tournaments[0]?.id || ''
        })
      })
      .catch((issue) => {
        if (alive) setError(issue instanceof Error ? issue.message : '比赛读取失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [attempt])
  useEffect(() => {
    if (!selected || !caps) return
    let alive = true
    setLoading(true)
    setError('')
    setMatches([])
    setExpanded(false)
    const isCombined = selected === COMBINED_ONGOING_TOURNAMENT_ID
    const targets = isCombined ? ongoingTournaments : catalog.filter((t) => t.id === selected)
    const cupCount = new Set(
      targets.map((t) =>
        t.name
          .split('·')[0]!
          .replace(/（[男女]足）$/, '')
          .trim(),
      ),
    ).size
    const loadOneTournament = async (target: { id: string; name: string }) => {
      const [data, overview] = await Promise.all([
        request<{ schedule: EntryMatch[] }>(
          `/public/tournaments/${encodeURIComponent(target.id)}/competition-data`,
        )
          .then((competition) => ({ matches: competition.schedule }))
          .catch(() =>
            request<{ matches: EntryMatch[] }>(
              `/public/tournaments/${encodeURIComponent(target.id)}/schedule`,
            ),
          ),
        technicalApi.overview(target.id),
      ])
      const recorded = new Map(overview.items.map((item) => [item.matchId, item]))
      const tag = isCombined ? reporterTournamentTag(target.name, cupCount > 1) : ''
      return data.matches
        .filter((match) =>
          canReportMatch(caps.actions['matchReports.write'], caps.organizationId, {
            id: match.id,
            tournamentId: target.id,
          }),
        )
        .map((match) => {
          const entry = recorded.get(match.id)
          return {
            ...match,
            tournamentId: target.id,
            ...(tag ? { competitionTag: tag } : {}),
            homeScore: entry?.homeScore ?? match.homeScore,
            awayScore: entry?.awayScore ?? match.awayScore,
            recordingComplete: entry?.recorded === true,
            pendingReason: entry?.pendingReason,
          }
        })
    }
    void Promise.allSettled(targets.map((target) => loadOneTournament(target)))
      .then((results) => {
        if (!alive) return
        const merged: EntryMatch[] = []
        let firstError = ''
        for (const res of results) {
          if (res.status === 'fulfilled') merged.push(...res.value)
          else if (!firstError) {
            firstError = res.reason instanceof Error ? res.reason.message : '赛程读取失败'
          }
        }
        if (!merged.length && firstError) setError(firstError)
        else setMatches(sortReporterMatches(merged))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [selected, caps, ongoingTournaments, catalog, attempt])
  const filtered = filterReporterMatches(matches, query, pendingOnly)
  const hasFilter = Boolean(query.trim() || pendingOnly)
  return (
    <View className="native-reporter-matches">
      <View className="native-reporter-title-row">
        <Text className="native-section-title">录入比赛信息</Text>
        {catalog.length > 0 && (
          <Picker
            range={catalog.map((t) => t.name)}
            value={Math.max(
              0,
              catalog.findIndex((t) => t.id === selected),
            )}
            onChange={(e) => setSelected(catalog[Number(e.detail.value)]!.id)}
          >
            <View className="native-select">
              <Text>{catalog.find((t) => t.id === selected)?.name}</Text>
              <View className="native-select__chevron" />
            </View>
          </Picker>
        )}
      </View>
      {matches.length > 0 && (
        <View className="native-reporter-filter">
          <Input
            className="native-field"
            placeholder="搜索球队名称…"
            value={query}
            onInput={(e) => setQuery(e.detail.value)}
          />
          <Button
            className={`native-button${pendingOnly ? ' native-button--primary' : ''}`}
            onClick={() => setPendingOnly((v) => !v)}
          >
            {pendingOnly ? '仅看待办 ✓' : '仅看待办'}
          </Button>
        </View>
      )}
      {loading && <Text className="native-note">正在读取授权比赛…</Text>}
      {error && (
        <>
          <Text className="native-error">{error}</Text>
          <Button onClick={() => setAttempt((x) => x + 1)}>重试</Button>
        </>
      )}
      {!loading && !error && !matches.length && (
        <Text className="native-note">暂无可记录的比赛</Text>
      )}
      {!loading && !error && matches.length > 0 && !filtered.length && (
        <Text className="native-note">没有符合条件的比赛</Text>
      )}
      {(expanded || hasFilter ? filtered : filtered.slice(0, 3)).map((match) => (
        <Button
          key={match.id}
          className={`native-reporter-match is-${reporterMatchKind(match)}`}
          onClick={() => {
            onSelect()
            void openMatch(match.id, match.tournamentId)
          }}
        >
          <View className="native-reporter-match__copy">
            <Text>
              {match.homeTeam?.shortName || match.homeTeam?.name || '待定'} vs{' '}
              {match.awayTeam?.shortName || match.awayTeam?.name || '待定'}
            </Text>
            <Text>
              {match.competitionTag ? `${match.competitionTag} · ` : ''}
              {match.scheduledStartAt
                ? `${formatDate(match.scheduledStartAt)} ${formatTime(match.scheduledStartAt)}`
                : '时间待定'}{' '}
            </Text>
          </View>
          <Text className={`native-reporter-match__state is-${reporterMatchKind(match)}`}>
            {reporterMatchLabel(match)}
          </Text>
        </Button>
      ))}
      {!hasFilter && filtered.length > 3 && (
        <Button
          className="native-button native-reporter-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <Text>{expanded ? '收起' : `展开全部（${filtered.length} 场）`}</Text>
          <View className={`native-reporter-expand__chevron${expanded ? ' is-expanded' : ''}`} />
        </Button>
      )}
    </View>
  )
}
