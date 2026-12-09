import { Button, Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useState } from 'react'
import type { TeamSummary } from '../../features/product/product.types'
import { resolveMediaUrl, sizedMediaUrl } from '../../features/product/product.repository'
import { demoCrestUrl } from '../../features/product/demo-media'
import { openMatch } from '../../features/product/match-navigation'
import { formatDate, formatTime } from '../../features/product/product.format'
import {
  canShowMatchStream,
  resolveMatchStatusBadge,
  resolveMatchStreamBadgeLabel,
} from '../../features/readonly-match/live-status.logic'
import type { NativeMatchRowProps } from './index'
import { nativeFocusLabel } from '../../pages/index/home-display.logic.weapp'
import { TbdCrest } from '../tbd-team'

function Crest({ team }: { team: TeamSummary | null }) {
  const [failedSrc, setFailedSrc] = useState<string>()
  const rawSrc = resolveMediaUrl(team?.crestUrl ?? (team ? demoCrestUrl(team.teamCode) : null))
  const src = sizedMediaUrl(rawSrc, 96) ?? rawSrc
  if (!team) return <TbdCrest className="native-match__crest" size="small" />
  return src && src !== failedSrc ? (
    <Image
      className="native-match__crest"
      mode="aspectFit"
      src={src}
      onError={() => setFailedSrc(src)}
    />
  ) : (
    <TbdCrest className="native-match__crest" size="small" />
  )
}
export function NativeMatchRow({
  match,
  onClick,
  showDate = false,
  competitionLabel,
  appearanceLabel,
  appearanceTeamId,
}: NativeMatchRowProps) {
  const scored = match.homeScore !== null && match.awayScore !== null
  const penalty = match.homePenaltyScore !== null && match.awayPenaltyScore !== null
  const statusBadge = resolveMatchStatusBadge(match)
  const streamVisible = canShowMatchStream(match)
  const homeMatch =
    Boolean(appearanceLabel) &&
    (!appearanceTeamId ||
      match.homeTeam?.id === appearanceTeamId ||
      match.awayTeam?.id !== appearanceTeamId)
  const awayMatch =
    Boolean(appearanceLabel) &&
    Boolean(appearanceTeamId) &&
    match.awayTeam?.id === appearanceTeamId &&
    match.homeTeam?.id !== appearanceTeamId
  const compText =
    competitionLabel ||
    nativeFocusLabel(
      {
        ...match,
        focusCupName: match.cupName || match.title.match(/[\u4e00-\u9fa5]{2,6}杯/)?.[0] || '',
      },
      match.tournamentName || '',
    )
  const timeText = match.scheduledStartAt
    ? `${showDate ? formatDate(match.scheduledStartAt) + ' ' : ''}${formatTime(match.scheduledStartAt)}`
    : ''
  const venueText = match.venue?.name || '场地待定'
  const leftText = compText
  const rightText = [timeText, venueText].filter(Boolean).join(' · ')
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
      className={`native-match${match.status === 'LIVE' ? ' native-match--live' : ''}`}
      onClick={onClick ?? (() => void openMatch(match.id, match.tournamentId))}
      aria-label={`${match.homeTeam?.name ?? '待定'}对${match.awayTeam?.name ?? '待定'}`}
    >
      <View className="native-match__main">
        <View className="native-match__team">
          <Crest team={match.homeTeam} />
          <View className="native-match__team-copy">
            <Text className="native-match__team-name">
              {match.homeTeam?.shortName || match.homeTeam?.name || '待定'}
            </Text>
            {homeMatch && appearanceLabel && (
              <View className="native-match__appearance-tag">
                <Text>{appearanceLabel}</Text>
              </View>
            )}
          </View>
        </View>
        <View className="native-match__score-box">
          <Text className="native-match__score">
            {scored
              ? `${match.homeScore} : ${match.awayScore}`
              : match.status === 'LIVE'
                ? '0 : 0'
              : match.status === 'FINISHED'
                ? '— : —'
                : match.scheduledStartAt
                  ? formatTime(match.scheduledStartAt)
                  : '待定'}
          </Text>
          {penalty && (
            <Text className="native-match__penalty-inline">
              ({match.homePenaltyScore}:{match.awayPenaltyScore})
            </Text>
          )}
        </View>
        <View className="native-match__team native-match__team--away">
          <Crest team={match.awayTeam} />
          <View className="native-match__team-copy">
            {awayMatch && appearanceLabel && (
              <View className="native-match__appearance-tag">
                <Text>{appearanceLabel}</Text>
              </View>
            )}
            <Text className="native-match__team-name">
              {match.awayTeam?.shortName || match.awayTeam?.name || '待定'}
            </Text>
          </View>
        </View>
      </View>
      <View className="native-match__meta native-match__meta--uniform">
        <Text className="native-match__left">{leftText}</Text>
        <View className="native-match__center-pills">
          {streamVisible && match.liveStreamUrl ? (
            <View
              className="native-match__stream-pill"
              onClick={(event) => {
                event.stopPropagation()
                copyStream(match.liveStreamUrl!)
              }}
            >
              <View className="native-live-dot native-live-dot--inverse" />
              <Text>{resolveMatchStreamBadgeLabel(match)}</Text>
            </View>
          ) : (
            <View className={`native-match__status-pill native-match__status-pill--${statusBadge.tone}`}>
              {statusBadge.blinking && <View className="native-live-dot" />}
              <Text>{statusBadge.label}</Text>
            </View>
          )}
        </View>
        <Text className="native-match__venue">{rightText}</Text>
      </View>
    </Button>
  )
}
