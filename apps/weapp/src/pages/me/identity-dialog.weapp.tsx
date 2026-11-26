import { Button, Input, Picker, Text, Textarea, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { UserAvatar } from '../../components/product-ui'
import {
  identityRepository,
  identityActionId,
  identityLabels,
  type IdentityKind,
  type IdentitySnapshot,
  type IncumbentHolder,
} from '../../features/identity/identity.repository.h5'
import { productConfigRepository } from '../../features/product-config/product-config.repository'
import { productRepository } from '../../features/product/product.repository'
import { readSession, saveSession } from '../../features/product/session'
import type { AuthUser } from '../../features/product/product.types'
import { gettingStartedEvent } from '../../features/getting-started/repository.weapp'

const ORDERED_APPLY_KINDS: Array<[IdentityKind, string]> = [
  ['MATCH_REPORTER', '信息管理员'],
  ['TEAM_CAPTAIN', '队长'],
  ['TEAM_COACH', '教练'],
  ['TOURNAMENT_ADMIN', '赛事管理员'],
  ['OTHER', '其他'],
]

export function NativeIdentityDialog({
  user,
  onClose,
  onBack,
  onChanged,
}: {
  user: AuthUser
  onClose: () => void
  onBack?: () => void
  onChanged: (user: AuthUser) => void
}) {
  const [data, setData] = useState<IdentitySnapshot | null>(null),
    [error, setError] = useState('')
  const [kind, setKind] = useState<IdentityKind | ''>(''),
    [customTitle, setCustomTitle] = useState(''),
    [candidateId, setCandidateId] = useState(''),
    [teamId, setTeamId] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [handoverPrompt, setHandoverPrompt] = useState<{
      roleLabel: string
      incumbent: IncumbentHolder
      body: {
        kind: IdentityKind
        customTitle?: string
        candidateId?: string
        teamId?: string
        message: string
      }
    } | null>(null)
  const pending = useRef<{ fingerprint: string; key: string } | null>(null)
  const lock = useRef(false),
    alive = useRef(true)
  const load = useCallback(async () => {
    setError('')
    try {
      const caps = await productConfigRepository.getCapabilities()
      if (!caps.actions['identityApplications.submit'].enabled)
        throw new Error(caps.actions['identityApplications.submit'].reason ?? '身份认证暂未开放')
      const snapshot = await identityRepository.get()
      if (alive.current) setData(snapshot)
    } catch (reason) {
      if (alive.current) setError(reason instanceof Error ? reason.message : '认证信息读取失败')
    }
  }, [])
  useEffect(() => {
    void load()
    return () => {
      alive.current = false
    }
  }, [load])
  const refreshUser = async () => {
    const current = readSession(),
      updated = await productRepository.getMe()
    if (
      current &&
      current.user.id === user.id &&
      readSession()?.accessToken === current.accessToken
    ) {
      saveSession({ ...current, user: updated })
      onChanged(updated)
    }
  }
  const executeSubmit = async (body: {
    kind: IdentityKind
    customTitle?: string
    candidateId?: string
    teamId?: string
    message: string
  }) => {
    if (lock.current) return
    const fingerprint = JSON.stringify(body)
    if (pending.current?.fingerprint !== fingerprint)
      pending.current = { fingerprint, key: identityActionId() }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const result = await identityRepository.apply(body, pending.current.key)
      pending.current = null
      setHandoverPrompt(null)
      setCandidateId('')
      setKind('')
      setCustomTitle('')
      setTeamId('')
      setMessage('')
      await load()
      void Taro.showToast({
        title: result.handoverTarget
          ? `已发送给现任${body.kind === 'TEAM_CAPTAIN' ? '队长' : '教练'}确认`
          : '已提交，等待审核',
        icon: 'none',
      })
    } catch (reason) {
      setHandoverPrompt(null)
      setError(reason instanceof Error ? reason.message : '提交失败')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const submit = async () => {
    if (lock.current) return
    if (!kind) {
      setError('请选择要申请的身份，或选择一个匹配候选')
      return
    }
    const cleanTitle = customTitle.trim()
    if (kind === 'OTHER' && !cleanTitle) {
      setError('请输入具体身份名称')
      return
    }
    if (['TEAM_CAPTAIN', 'TEAM_COACH'].includes(kind) && !teamId) {
      setError('请选择所属球队')
      return
    }
    const cleanMessage =
      message.trim() || (kind === 'OTHER' ? `申请身份：${cleanTitle}` : '')
    if (cleanMessage.length < 2) {
      setError('请填写简短的申请说明')
      return
    }
    const body = {
      kind,
      ...(kind === 'OTHER' ? { customTitle: cleanTitle } : {}),
      ...(candidateId ? { candidateId } : {}),
      ...(teamId ? { teamId } : {}),
      message: cleanMessage,
    }
    if ((kind === 'TEAM_CAPTAIN' || kind === 'TEAM_COACH') && teamId && data) {
      const team = data.teams.find((item) => item.id === teamId)
      const incumbent = kind === 'TEAM_CAPTAIN' ? team?.incumbentCaptain : team?.incumbentCoach
      if (incumbent && incumbent.userId !== user.id) {
        setHandoverPrompt({
          roleLabel: kind === 'TEAM_CAPTAIN' ? '队长' : '教练',
          incumbent,
          body,
        })
        return
      }
    }
    await executeSubmit(body)
  }
  const selfMatch = () => {
    onClose()
    Taro.eventCenter.trigger(gettingStartedEvent, 'match')
  }
  const staffCandidates =
    data?.candidates.filter(
      (candidate) => !['STUDENT', 'PLAYER', 'TEAM_CAPTAIN'].includes(candidate.kind),
    ) || []
  const selectedTeam = data?.teams.find((team) => team.id === teamId)
  const selectedIncumbent =
    kind === 'TEAM_CAPTAIN'
      ? selectedTeam?.incumbentCaptain
      : kind === 'TEAM_COACH'
        ? selectedTeam?.incumbentCoach
        : null
  return (
    <>
      <NativeDialog
        title="认证与关联"
        onBack={onBack}
        bodyHeight={380}
        loading={!data && !error}
        onClose={onClose}
        busy={busy}
        unsavedChanges={Boolean(kind || customTitle.trim() || message.trim())}
        footer={
          <Button
            className="native-button native-button--primary"
            disabled={!data || busy}
            loading={busy}
            onClick={() => void submit()}
          >
            提交申请
          </Button>
        }
      >
        {error && <Text className="native-error">{error}</Text>}
        {!data && !error && <Text className="native-note">正在读取认证信息…</Text>}
        {!data && error && (
          <Button className="native-button" onClick={() => void load()}>
            重新加载
          </Button>
        )}
        {data && (
          <>
            <View className="native-select-row">
              <Text>申请身份</Text>
              <Picker
                mode="selector"
                range={['请选择身份', ...ORDERED_APPLY_KINDS.map((item) => item[1])]}
                value={ORDERED_APPLY_KINDS.findIndex((item) => item[0] === kind) + 1}
                onChange={(event) => {
                  const nextKind =
                    (ORDERED_APPLY_KINDS[Number(event.detail.value) - 1]?.[0] as IdentityKind) ||
                    ''
                  setKind(nextKind)
                  setCustomTitle('')
                  setCandidateId('')
                  setTeamId('')
                  setError('')
                }}
              >
                <View className="native-select">
                  <Text>{kind ? identityLabels[kind] : '请选择身份'}</Text>
                  <View className="native-select__chevron" />
                </View>
              </Picker>
            </View>
            {kind === 'OTHER' && (
              <View className="native-identity-field-group">
                <Text className="native-label">具体身份</Text>
                <Input
                  className="native-field"
                  maxlength={40}
                  value={customTitle}
                  placeholder="请输入具体身份名称（如摄影师、领队）"
                  onInput={(event) => setCustomTitle(event.detail.value)}
                />
              </View>
            )}
            {['TEAM_CAPTAIN', 'TEAM_COACH', 'OTHER'].includes(kind) && (
              <View className="native-select-row">
                <Text>{kind === 'OTHER' ? '关联球队（选填）' : '所属球队'}</Text>
                <Picker
                  mode="selector"
                  disabled={Boolean(candidateId)}
                  range={data.teams}
                  rangeKey="name"
                  onChange={(event) => setTeamId(data.teams[Number(event.detail.value)]?.id ?? '')}
                >
                  <View className="native-select">
                    <Text>
                      {data.teams.find((team) => team.id === teamId)?.name ??
                        (kind === 'OTHER' ? '可选球队' : '选择球队')}
                    </Text>
                    <View className="native-select__chevron" />
                  </View>
                </Picker>
              </View>
            )}
            {selectedIncumbent && selectedIncumbent.userId !== user.id && (
              <View className="native-identity-incumbent">
                <UserAvatar
                  name={selectedIncumbent.displayName}
                  avatarUrl={selectedIncumbent.avatarUrl}
                  size="small"
                />
                <Text>
                  现任{kind === 'TEAM_CAPTAIN' ? '队长' : '教练'}：{selectedIncumbent.displayName}
                </Text>
              </View>
            )}
            <Text className="native-label">申请说明</Text>
            <Textarea
              className="native-field"
              maxlength={1000}
              value={message}
              placeholder={
                kind === 'OTHER'
                  ? '补充说明（选填）'
                  : '简要说明身份与所属球队'
              }
              onInput={(event) => setMessage(event.detail.value)}
            />
            <Button
              className="native-button native-button--primary"
              aria-label={user.linkedPlayer ? '刷新球员与队长身份' : '自助关联球员身份'}
              onClick={selfMatch}
            >
              <Text aria-hidden>↻ </Text>
              {user.linkedPlayer ? '刷新球员与队长身份' : '自助关联球员身份'}
            </Button>
            {data.verifiedCandidates?.map((record) => (
              <View className="native-identity-record" key={record.id}>
                <Text>
                  {identityLabels[record.kind]} · {record.displayName}
                </Text>
                <Text className="native-note">{record.teamName}</Text>
                <Button
                  className="native-button"
                  disabled={busy}
                  onClick={async () => {
                    if (lock.current) return
                    lock.current = true
                    setBusy(true)
                    setError('')
                    try {
                      await identityRepository.confirm(
                        record.id.replace(/^record:/, ''),
                        record.expectedVersion,
                        identityActionId(),
                      )
                      await refreshUser()
                      await load()
                    } catch (reason) {
                      setError(reason instanceof Error ? reason.message : '确认失败')
                    } finally {
                      lock.current = false
                      setBusy(false)
                    }
                  }}
                >
                  启用此身份
                </Button>
              </View>
            ))}
            {Boolean(staffCandidates.length) && (
              <>
                <Text className="native-section-title">可关联任职名单</Text>
                {staffCandidates
                  .filter(
                    (candidate) =>
                      !data.verifiedCandidates?.some((verified) => verified.id === candidate.id),
                  )
                  .map((candidate) => (
                    <Button
                      key={candidate.id}
                      className={`native-button native-identity-candidate${candidateId === candidate.id ? ' is-selected' : ''}`}
                      disabled={busy}
                      onClick={() => {
                        setCandidateId(candidate.id)
                        setKind(candidate.kind)
                        setTeamId(candidate.teamId || '')
                        setError('')
                      }}
                    >
                      <Text>
                        {candidateId === candidate.id ? '✓ ' : ''}
                        {identityLabels[candidate.kind]} · {candidate.displayName}
                      </Text>
                      {candidate.teamName && (
                        <Text className="native-note">{candidate.teamName}</Text>
                      )}
                    </Button>
                  ))}
              </>
            )}
            <Text className="native-section-title">申请记录</Text>
            {data.applications.map((item) => (
              <View className="native-identity-record" key={item.id}>
                <View>
                  <Text>
                    {item.kind === 'OTHER' && item.customTitle
                      ? `其他 · ${item.customTitle}`
                      : identityLabels[item.kind]}
                  </Text>
                  <Text>
                    {{ PENDING: '待审核', APPROVED: '已通过', REJECTED: '未通过' }[item.status]}
                  </Text>
                </View>
                {item.team && <Text className="native-note">{item.team.name}</Text>}
                {item.decisionNote && <Text className="native-note">{item.decisionNote}</Text>}
              </View>
            ))}
            {!data.applications.length && <Text className="native-note">暂无申请记录</Text>}
          </>
        )}
      </NativeDialog>
      {handoverPrompt && (
        <NativeDialog
          title={`确认发送${handoverPrompt.roleLabel}转交申请`}
          bodyHeight={220}
          busy={busy}
          onClose={() => setHandoverPrompt(null)}
          footer={
            <View className="native-handover-confirm__actions">
              <Button
                className="native-button"
                disabled={busy}
                onClick={() => setHandoverPrompt(null)}
              >
                返回修改
              </Button>
              <Button
                className="native-button native-button--primary"
                loading={busy}
                disabled={busy}
                onClick={() => void executeSubmit(handoverPrompt.body)}
              >
                确认发送
              </Button>
            </View>
          }
        >
          <View className="native-handover-confirm">
            <UserAvatar
              name={handoverPrompt.incumbent.displayName}
              avatarUrl={handoverPrompt.incumbent.avatarUrl}
              size="medium"
            />
            <Text className="native-handover-confirm__text">
              你的申请将发送给现任{handoverPrompt.roleLabel} {handoverPrompt.incumbent.displayName}
              ，对方通过后会将{handoverPrompt.roleLabel}身份转交给你，是否确认发送？
            </Text>
          </View>
        </NativeDialog>
      )}
    </>
  )
}
