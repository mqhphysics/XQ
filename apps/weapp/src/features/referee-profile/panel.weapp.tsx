import { Button, Text, Textarea, View } from '@tarojs/components'
import { useEffect, useState } from 'react'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { NativeStats } from '../../components/native-navigation/profile-parts.weapp'
import { openMatch } from '../product/match-navigation'
import { openPerson } from '../product/person-navigation'
import { openPlayer } from '../product/player-navigation'
import { formatDate } from '../product/product.format'
import {
  refereeApi,
  officialRoleLabels,
  type RefereeAppearance,
  type RefereeProfile,
} from './repository.weapp'

function formatRefMatchScore(match: RefereeAppearance): string {
  if (match.homeScore === null || match.awayScore === null) return ''
  const base = `${match.homeScore}:${match.awayScore}`
  if (match.homePenaltyScore !== null && match.awayPenaltyScore !== null) {
    return `${base} (点 ${match.homePenaltyScore}:${match.awayPenaltyScore})`
  }
  return base
}

export function NativeRefereePanel({
  profile,
  own,
  onChange,
  onNavigate,
}: {
  profile: RefereeProfile
  own: boolean
  onChange: (next: RefereeProfile) => void
  onNavigate?: () => void
}) {
  const [editing, setEditing] = useState(false),
    [bio, setBio] = useState(profile.bio),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const upcoming = profile.upcomingMatches || []

  return (
    <View className="native-referee-panel">
      <NativeStats
        values={[
          ['执裁场次', profile.totalMatches],
          ['主裁', profile.refereeMatches],
          ['边裁', profile.assistantMatches],
          ['第四官员', profile.fourthOfficialMatches],
          ['出示黄牌', profile.yellowCards],
          ['出示红牌', profile.redCards],
        ]}
      />
      <Text className="native-note">黄红牌仅统计担任主裁时的正式比赛记录</Text>
      {upcoming.length > 0 && (
        <>
          <Text className="native-profile-section-title">待执裁安排</Text>
          {upcoming.map((match) => (
            <Button
              className="native-referee-match native-referee-match--upcoming"
              key={`up-${match.matchId}`}
              onClick={() => {
                onNavigate?.()
                void openMatch(match.matchId, match.tournamentId)
              }}
            >
              <View>
                <Text className="native-referee-match__meta">
                  {[match.tournamentName, match.roundLabel].filter(Boolean).join(' · ')}
                  {match.assignment === 'SCHEDULED' ? ' · 排班' : ''}
                </Text>
                <Text>{match.label}</Text>
                <Text>{match.roles.map((role) => officialRoleLabels[role] || role).join(' / ')}</Text>
              </View>
              <Text>{formatDate(match.scheduledStartAt)} ›</Text>
            </Button>
          ))}
        </>
      )}
      <View className="native-referee-heading">
        <Text className="native-profile-section-title">执裁特点</Text>
        {own && (
          <Button
            className="native-button native-button--quiet"
            onClick={() => {
              setBio(profile.bio)
              setEditing(true)
            }}
          >
            编辑介绍
          </Button>
        )}
      </View>
      <Text className="native-profile-copy">{profile.bio || '暂未填写执裁介绍'}</Text>
      <Text className="native-profile-section-title">执裁记录（{profile.matches.length}）</Text>
      {profile.matches.length === 0 && (
        <Text className="native-note">暂无已完赛的正式执裁记录</Text>
      )}
      {profile.matches.map((match) => {
        const score = formatRefMatchScore(match)
        return (
          <Button
            className="native-referee-match"
            key={match.matchId}
            onClick={() => {
              onNavigate?.()
              void openMatch(match.matchId, match.tournamentId)
            }}
          >
            <View>
              {(match.tournamentName || match.roundLabel) && (
                <Text className="native-referee-match__meta">
                  {[match.tournamentName, match.roundLabel].filter(Boolean).join(' · ')}
                </Text>
              )}
              <Text>
                {match.label}
                {score ? `  ${score}` : ''}
              </Text>
              <Text>{match.roles.map((role) => officialRoleLabels[role] || role).join(' / ')}</Text>
            </View>
            <Text>{formatDate(match.scheduledStartAt)} ›</Text>
          </Button>
        )
      })}
      {editing && (
        <NativeDialog
          title="执裁特点介绍"
          compact={false}
          busy={busy}
          unsavedChanges={bio !== profile.bio}
          onClose={() => setEditing(false)}
          footer={
            <Button
              className="native-button native-button--primary"
              disabled={busy}
              onClick={() => {
                setBusy(true)
                setError('')
                void refereeApi
                  .save(bio)
                  .then((next) => {
                    onChange(next)
                    setEditing(false)
                  })
                  .catch((issue) => setError(issue instanceof Error ? issue.message : '保存失败'))
                  .finally(() => setBusy(false))
              }}
            >
              保存
            </Button>
          }
        >
          <Textarea
            value={bio}
            maxlength={500}
            placeholder="介绍你的执裁风格、擅长的比赛或个人经历"
            onInput={(event) => setBio(event.detail.value)}
          />
          {error && <Text className="native-error">{error}</Text>}
        </NativeDialog>
      )}
    </View>
  )
}

export function NativeRefereeModal({
  refereeKey,
  initialProfile,
  displayName,
  tournamentId,
  own = false,
  onUpdated,
  onClose,
}: {
  refereeKey?: string | null
  initialProfile?: RefereeProfile | null
  displayName?: string
  tournamentId?: string
  own?: boolean
  onUpdated?: (next: RefereeProfile) => void
  onClose: () => void
}) {
  const [profile, setProfile] = useState<RefereeProfile | null>(initialProfile ?? null)
  const [loading, setLoading] = useState(!initialProfile && Boolean(refereeKey))
  const [error, setError] = useState('')

  useEffect(() => {
    if (initialProfile) {
      setProfile(initialProfile)
      setLoading(false)
      setError('')
      return
    }
    if (!refereeKey) return
    let active = true
    setLoading(true)
    setError('')
    void refereeApi
      .readByKey(refereeKey)
      .then((res) => {
        if (active) setProfile(res)
      })
      .catch((issue) => {
        if (active) setError(issue instanceof Error ? issue.message : '裁判档案暂不可用')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [refereeKey, initialProfile])

  const title = `${profile?.displayName || displayName || '裁判员'} · 执裁档案`
  const hasFooterLinks = Boolean(profile && (profile.userId || profile.playerId) && !own)

  return (
    <NativeDialog
      title={title}
      compact={false}
      loading={loading}
      onClose={onClose}
      footer={
        hasFooterLinks && profile ? (
          <View className="native-referee-modal-actions">
            {profile.playerId && (
              <Button
                className="native-button"
                onClick={() => {
                  onClose()
                  void openPlayer(profile.playerId!, tournamentId)
                }}
              >
                球员档案
              </Button>
            )}
            {profile.userId && (
              <Button
                className="native-button native-button--primary"
                onClick={() => {
                  onClose()
                  void openPerson(profile.userId!, tournamentId)
                }}
              >
                个人主页
              </Button>
            )}
          </View>
        ) : undefined
      }
    >
      {error && <Text className="native-error">{error}</Text>}
      {!loading && !error && profile && (
        <NativeRefereePanel
          profile={profile}
          own={own}
          onNavigate={onClose}
          onChange={(next) => {
            setProfile(next)
            onUpdated?.(next)
          }}
        />
      )}
    </NativeDialog>
  )
}
