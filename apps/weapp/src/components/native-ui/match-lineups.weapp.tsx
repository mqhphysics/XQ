import { Button, Text, View } from '@tarojs/components'
import { useEffect, useState, type ReactNode } from 'react'
import { TeamCrest } from '../product-ui'
import { NativeDialog } from './index.weapp'
import { request } from '../../features/product/product.repository'
import { openPlayer } from '../../features/product/player-navigation'
import { positionLabel } from '../../features/product/product.format.weapp'
import type { MatchExperienceResponse } from '../../features/product/product.types'
import {
  collectPlayerEvents,
  lineupGroups,
  playerEventDetails,
} from '../../features/readonly-match/lineup.logic'
import type { PlayerMatchEvents } from '../../features/readonly-match/lineup.logic'
import { createLineupDisplay } from '../../features/readonly-match/lineup-display.h5'
import { NativeMatchIcon } from '../../features/readonly-match/match-icons.weapp'
import { NativePlayerFace } from './player-face.weapp'
import { lineupBadges } from '../../features/readonly-match/lineup-badges.weapp'
import { openPerson } from '../../features/product/person-navigation'
import { NativeRefereeModal } from '../../features/referee-profile/panel.weapp'

type Player = MatchExperienceResponse['lineups'][number]['players'][number]
export function NativePlayerPortrait({
  player,
  color,
  keeper = false,
  empty = false,
  badges,
}: {
  player: {
    id?: string
    avatarUrl?: string | null
    shirtNumber: string | null
    displayName?: string
  }
  color: string
  keeper?: boolean
  empty?: boolean
  badges?: ReactNode
}) {
  return (
    <View className="native-pitch-portrait">
      <View
        className={`native-pitch-shirt${keeper ? ' native-pitch-shirt--keeper' : ''}`}
        style={`background-color:${color};`}
      >
        {!empty && (
          <NativePlayerFace
            playerId={player.id || ''}
            avatarUrl={player.avatarUrl ?? null}
            name={player.displayName || player.shirtNumber || '球'}
            loadPortrait
            fill
          />
        )}
      </View>
      {!empty && <Text className="native-pitch-player__number">{player.shirtNumber || '·'}</Text>}
      {!empty && badges}
    </View>
  )
}
export function NativeLineups({
  match,
  guideMode = false,
}: {
  match: MatchExperienceResponse
  guideMode?: boolean
}) {
  const [officials, setOfficials] = useState<
    Array<{
      role: string
      displayName: string
      playerId: string | null
      userId?: string | null
      refereeKey?: string | null | undefined
      assignment?: 'SIGNED' | 'SCHEDULED' | undefined
    }>
  >(match.officials || [])
  const [selectedOfficial, setSelectedOfficial] = useState<{
    displayName: string
    refereeKey: string
  } | null>(null)
  useEffect(() => {
    const base = match.officials || []
    setOfficials(base)
    if (guideMode || !base.length) return
    let active = true
    void request<{ items: typeof officials }>(
      `/public/matches/${encodeURIComponent(match.id)}/referee-people`,
    )
      .then((result) => {
        if (active)
          setOfficials(
            base.map((official) => {
              const hit =
                result.items.find(
                  (item) =>
                    item.role === official.role && item.displayName === official.displayName,
                ) ?? result.items.find((item) => item.role === official.role)
              return {
                ...official,
                userId: hit?.userId ?? null,
                playerId: hit?.playerId ?? official.playerId,
                refereeKey: hit?.refereeKey ?? null,
                assignment: hit?.assignment ?? official.assignment,
              }
            }),
          )
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [match.id, guideMode, match.officials])
  const [selected, setSelected] = useState<Player | null>(null)
  const sides = [match.homeTeam, match.awayTeam].map((team, side) => {
    const lineup = match.lineups.find((item) => item.team.id === team?.id)
    const groups = lineup ? lineupGroups(lineup) : { starters: [], substitutes: [] }
    const events = collectPlayerEvents(match.events, team?.id || '')
    return {
      team,
      side,
      lineup,
      ...groups,
      display: createLineupDisplay(groups.starters, !lineup?.formation, events),
      events,
    }
  })
  const sideColor = (side: number) => {
    const team = sides[side]?.team
    return team?.primaryColor && (side === 0 || team.primaryColor !== sides[0]?.team?.primaryColor)
      ? team.primaryColor
      : side
        ? '#2c5bb8'
        : '#bf3a32'
  }
  const selectedSide = sides.find((side) => side.lineup?.players.some((p) => p.id === selected?.id))
  const details = selected ? playerEventDetails(selectedSide?.events.get(selected.id)) : []
  return (
    <View className="native-match-lineups">
      <View className="native-lineup-note native-lineup-note--teams">
        {sides.map(({ team, lineup, side }) => (
          <View key={side}>
            {side === 0 && (
              <View
                className="native-lineup-team-dot"
                style={`background-color:${sideColor(side)};`}
              />
            )}
            <TeamCrest team={team} size="small" interactive={false} />
            <Text>
              {team?.shortName || team?.name || '待定'}
              {lineup?.formation ? ` · ${lineup.formation}` : ''}
              {lineup?.lineupSource === 'DOCUMENT_PREVIEW' && !lineup.formation
                ? ` · 四官表 ${lineup.players.filter((player) => player.starter).length}人`
                : ''}
            </Text>
            {side === 1 && (
              <View
                className="native-lineup-team-dot"
                style={`background-color:${sideColor(side)};`}
              />
            )}
          </View>
        ))}
      </View>
      <View className="native-football-pitch native-football-pitch--both" aria-label="双方首发阵容">
        <View className="native-pitch-border" />
        <View className="native-pitch-midline" />
        <View className="native-pitch-circle" />
        <View className="native-pitch-spot" />
        <View className="native-pitch-penalty native-pitch-penalty--top" />
        <View className="native-pitch-penalty native-pitch-penalty--bottom" />
        <View className="native-pitch-goal native-pitch-goal--top" />
        <View className="native-pitch-goal native-pitch-goal--bottom" />
        <View className="native-pitch-penalty-spot native-pitch-penalty-spot--top" />
        <View className="native-pitch-penalty-spot native-pitch-penalty-spot--bottom" />
        {sides.map(({ side, display, events, substitutes }) => (
          <View key={side}>
            {!display.players.length && (
              <Text className={`native-pitch-unavailable native-pitch-unavailable--${side}`}>
                {substitutes.length ? '首发待确认 · 名单见下方' : '首发待确认'}
              </Text>
            )}
            {display.players.map(({ player, point, lane }) => (
              <Button
                key={player.id}
                className="native-pitch-player"
                style={`left:${Math.max(16, Math.min(84, 50 + ((side ? 100 - point.x : point.x) - 50) * 1.2))}%;top:${side ? 96 - point.y * 0.42 : 4 + point.y * 0.42}%;`}
                aria-label={`${player.displayName} ${player.shirtNumber || ''}号`}
                onClick={() => setSelected(player)}
              >
                <NativePlayerPortrait
                  player={player}
                  keeper={lane === 'GOALKEEPER'}
                  color={sideColor(side)}
                  badges={<PlayerBadges events={events.get(player.id)} />}
                />
                <Text className="native-pitch-player__name">{player.displayName}</Text>
              </Button>
            ))}
          </View>
        ))}
      </View>
      <View className="native-match-benches">
        {sides.map(({ team, substitutes, side, lineup }) => (
          <View key={side}>
            <Text className="native-match-section-title">
              {team?.shortName || team?.name || '待定'} ·{' '}
              {lineup?.lineupSource === 'TEAM_ROSTER' ? '报名名单' : '替补'}
            </Text>
            {!substitutes.length && (
              <Text className="native-note">
                {lineup?.appearanceRecorded ? '暂无已记录的替补出场' : '名单待确认'}
              </Text>
            )}
            <View className="native-match-bench">
              {substitutes.map((player) => (
                <Button key={player.id} onClick={() => setSelected(player)}>
                  <Text className="native-bench-number">{player.shirtNumber || '·'}</Text>
                  <View className="native-bench-player-copy">
                    <Text>{player.displayName}</Text>
                    <Text className="native-bench-meta">
                      {positionLabel(player.position)}
                      {player.minutesPlayed === null ? '' : ` · ${player.minutesPlayed}分钟`}
                    </Text>
                  </View>
                </Button>
              ))}
            </View>
          </View>
        ))}
      </View>
      <View className="native-match-officials">
        <Text className="native-match-section-title">裁判员</Text>
        {(
          ['REFEREE', 'ASSISTANT_REFEREE_1', 'ASSISTANT_REFEREE_2', 'FOURTH_OFFICIAL'] as const
        ).map((role, index) => {
          const official = officials.find((item) => item.role === role)
          if (!official && role === 'ASSISTANT_REFEREE_2' && match.tournamentName?.includes('女足'))
            return null
          return (
            <View className="native-match-official" key={role}>
              <Text>{['主裁判', '第一助理裁判', '第二助理裁判', '第四官员'][index]}</Text>
              {official ? (
                <Button
                  disabled={!official.refereeKey && !official.userId && !official.playerId}
                  onClick={() => {
                    if (official.refereeKey) {
                      setSelectedOfficial({
                        displayName: official.displayName,
                        refereeKey: official.refereeKey,
                      })
                    } else if (official.userId) {
                      void openPerson(official.userId, match.tournamentId)
                    } else if (official.playerId) {
                      void openPlayer(official.playerId, match.tournamentId)
                    }
                  }}
                >
                  {official.displayName}
                  {official.assignment === 'SCHEDULED' ? '（排班）' : ''}
                  {official.refereeKey || official.userId || official.playerId ? ' ›' : ''}
                </Button>
              ) : (
                <Text>待定</Text>
              )}
            </View>
          )
        })}
      </View>
      {selected && (
        <NativeDialog
          title={`${selected.displayName}${selected.shirtNumber ? ` · ${selected.shirtNumber}号` : ''}`}
          onClose={() => setSelected(null)}
          footer={
            guideMode ? undefined : (
              <Button
                className="native-button"
                onClick={() => {
                  void openPlayer(selected.id, match.tournamentId)
                  setSelected(null)
                }}
              >
                球员档案
              </Button>
            )
          }
        >
          <Text className="native-note">
            {positionLabel(selected.position)} ·{' '}
            {selected.minutesPlayed === null ? '出场时长未记录' : `${selected.minutesPlayed}分钟`}
          </Text>
          {details.length ? (
            details.map((label) => (
              <Text key={label} className="native-player-event-detail">
                {label}
              </Text>
            ))
          ) : (
            <Text className="native-note">本场暂无个人事件记录</Text>
          )}
        </NativeDialog>
      )}
      {selectedOfficial && (
        <NativeRefereeModal
          refereeKey={selectedOfficial.refereeKey}
          displayName={selectedOfficial.displayName}
          tournamentId={match.tournamentId}
          onClose={() => setSelectedOfficial(null)}
        />
      )}
    </View>
  )
}
function PlayerBadges({ events }: { events: PlayerMatchEvents | undefined }) {
  const { scores, discipline } = lineupBadges(events),
    kind = {
      goals: 'GOAL',
      assists: 'ASSIST',
      ownGoals: 'OWN_GOAL',
      yellowCards: 'YELLOW_CARD',
      redCards: 'RED_CARD',
      on: 'ON',
      off: 'OFF',
    } as const
  return (
    <>
      {scores.length > 0 && (
        <View className="native-pitch-events native-pitch-events--scores">
          {scores.map((event) => (
            <View className="native-pitch-score-badge" key={event.id}>
              <NativeMatchIcon kind={kind[event.kind]} />
            </View>
          ))}
        </View>
      )}
      {discipline.length > 0 && (
        <View className="native-pitch-events native-pitch-events--discipline">
          {discipline.map((event) => (
            <View className="native-pitch-event" key={event.id}>
              <NativeMatchIcon kind={kind[event.kind]} />
              {(event.kind === 'on' || event.kind === 'off') && <Text>{event.minute}</Text>}
            </View>
          ))}
        </View>
      )}
    </>
  )
}
