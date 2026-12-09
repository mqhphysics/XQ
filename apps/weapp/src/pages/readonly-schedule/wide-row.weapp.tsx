import { Button, Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { knockoutRoundLabel } from '@xiaoqiu/contracts'
import { useState } from 'react'
import { resolveMediaUrl, sizedMediaUrl } from '../../features/product/product.repository'
import { demoCrestUrl } from '../../features/product/demo-media'
import { openMatch } from '../../features/product/match-navigation'
import { formatTime } from '../../features/product/product.format'
import {
  canShowMatchStream,
  resolveMatchStatusBadge,
  resolveMatchStreamBadgeLabel,
} from '../../features/readonly-match/live-status.logic'
import type { MatchSummary, TeamSummary } from '../../features/product/product.types'
import { TbdCrest, TBD_LABEL } from '../../components/tbd-team'

/*
 * Wide windows only: one website schedule row (desktop-schedule.h5.tsx MatchRow) —
 * 时间 | 轮次/小组 | 主队 比分 客队 | 状态 | 场地, with the reason strip underneath.
 * Phones keep NativeMatchRow cards.
 */
function RowCrest({ team }: { team: TeamSummary | null }) {
  const [failedSrc, setFailedSrc] = useState<string>()
  const rawSrc = resolveMediaUrl(team?.crestUrl ?? (team ? demoCrestUrl(team.teamCode) : null))
  const src = sizedMediaUrl(rawSrc, 96) ?? rawSrc
  if (!team) return <TbdCrest className="native-schedule-row__crest" size="small" />
  return src && src !== failedSrc ? (
    <Image
      className="native-schedule-row__crest"
      mode="aspectFit"
      src={src}
      onError={() => setFailedSrc(src)}
    />
  ) : (
    <TbdCrest className="native-schedule-row__crest" size="small" />
  )
}

function RowTeam({ team, away = false }: { team: TeamSummary | null; away?: boolean }) {
  return (
    <View className={`native-schedule-row__team${away ? ' native-schedule-row__team--away' : ''}`}>
      <Text className="native-schedule-row__name">
        {team?.shortName || team?.name || TBD_LABEL}
      </Text>
      <RowCrest team={team} />
    </View>
  )
}

export function WideScheduleRow({
  match,
  competitionLabel,
}: {
  match: MatchSummary
  competitionLabel?: string | undefined
}) {
  const scored = match.homeScore !== null && match.awayScore !== null
  const penalty = match.homePenaltyScore !== null || match.awayPenaltyScore !== null
  const adjudicated = Boolean(match.statusReason?.startsWith('组委会裁定'))
  const statusBadge = resolveMatchStatusBadge(match)
  const streamVisible = canShowMatchStream(match)
  const group = match.groupName ?? match.title
  const copyStream = (url: string) => {
    void Taro.setClipboardData?.({ data: url })
      .then(() => {
        void Taro.showToast?.({ title: '直播网址已复制', icon: 'none' })
      })
      .catch(() => {
        void Taro.showToast?.({ title: '复制失败，请重试', icon: 'none' })
      })
  }
  return (
    <Button
      hoverClass="native-press"
      hoverStartTime={0}
      hoverStayTime={60}
      className="native-schedule-row"
      aria-label={`查看${match.homeTeam?.name ?? TBD_LABEL}对阵${match.awayTeam?.name ?? TBD_LABEL}的比赛详情`}
      onClick={() => void openMatch(match.id, match.tournamentId)}
    >
      <View className="native-schedule-row__body">
        <Text className="native-schedule-row__time">{formatTime(match.scheduledStartAt)}</Text>
        <View className="native-schedule-row__phase">
          <Text className="native-schedule-row__round">
            {knockoutRoundLabel(match) ?? match.roundName ?? match.stageName ?? match.title}
          </Text>
          <Text className="native-schedule-row__group">
            {competitionLabel
              ? competitionLabel.includes(group)
                ? competitionLabel
                : `${competitionLabel} · ${group}`
              : group}
          </Text>
        </View>
        <View className="native-schedule-row__fixture">
          <RowTeam team={match.homeTeam} />
          <View className="native-schedule-row__score">
            <Text className="native-schedule-row__score-main">
              {scored
                ? `${match.homeScore} : ${match.awayScore}`
                : match.status === 'LIVE'
                  ? '0 : 0'
                : match.status === 'FINISHED'
                  ? '— : —'
                  : 'VS'}
            </Text>
            {penalty && (
              <Text className="native-schedule-row__penalty">
                ({match.homePenaltyScore ?? 0}:{match.awayPenaltyScore ?? 0})
              </Text>
            )}
          </View>
          <RowTeam away team={match.awayTeam} />
        </View>
        {adjudicated ? (
          <Text className="native-schedule-row__status native-schedule-row__status--ruled">
            裁定赛果
          </Text>
        ) : (
          <View className="native-schedule-row__status-group">
            {streamVisible && match.liveStreamUrl ? (
              <View
                className="native-schedule-row__stream"
                onClick={(event) => {
                  event.stopPropagation()
                  copyStream(match.liveStreamUrl!)
                }}
              >
                <View className="native-live-dot native-live-dot--inverse" />
                <Text>{resolveMatchStreamBadgeLabel(match)}</Text>
              </View>
            ) : (
              <View
                className={`native-schedule-row__status native-schedule-row__status--${statusBadge.tone}`}
              >
                {statusBadge.blinking && <View className="native-live-dot" />}
                <Text>{statusBadge.label}</Text>
              </View>
            )}
          </View>
        )}
        <View className="native-schedule-row__venue">
          <View className="native-schedule-row__pin" />
          <Text className="native-schedule-row__venue-name">{match.venue?.name ?? '场地待定'}</Text>
        </View>
      </View>
      {match.statusReason && !adjudicated && (
        <Text className="native-schedule-row__reason">{match.statusReason}</Text>
      )}
    </Button>
  )
}
