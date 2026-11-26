import { Button, Input, ScrollView, Text, View } from '@tarojs/components'
import Taro, { getCurrentInstance, useDidHide, useDidShow } from '@tarojs/taro'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { NativeSocialPage } from '../../components/native-social/page-frame.weapp'
import { NativeSocialInput } from '../../components/native-social/input.weapp'
import { UserAvatar } from '../../components/product-ui'
import { PersonTrigger } from '../../components/person-trigger'
import { ReportModal } from '../../components/report-modal/index.weapp'
import { openMessaging, nativeMessageTarget } from '../../components/messaging-drawer/index.weapp'
import { productRepository, createClientActionId } from '../../features/product/product.repository'
import { readSession } from '../../features/product/session'
import { formatDate, formatRelativeTime } from '../../features/product/product.format'
import type { MessageUser } from '../../features/product/product.types'
import { NativeDetailActiveContext } from '../../features/native-navigation/detail-context.weapp'
import { useNativeRouteState } from '../../features/native-navigation/index.weapp'
import { useNativeLeaveProtection } from '../../features/native-navigation/leave-guard.weapp'
import { nativeWriteEnabled } from '../../features/native-social/config.weapp'
import {
  clearNativeDraft,
  nativeSocialApi,
  readNativeDraft,
  saveNativeDraft,
} from '../../features/native-social/runtime.weapp'
import { messageRepository } from '../../features/messages/repository.weapp'
import { refreshInbox, useInbox } from '../../features/messages/inbox.weapp'
import { MessageIcon } from '../../features/messages/icons.weapp'
import { openMessageTarget } from '../../features/messages/navigation.weapp'
import type { MessageThread } from '../../features/messages/types'
import { identityActionId, identityRepository } from '../../features/identity/identity.repository.h5'
import './index.weapp.scss'

export interface NativeMessagesParams {
  conversationId?: string | undefined
  userId?: string | undefined
  notificationId?: string | undefined
  private?: string | undefined
  category?: string | undefined
  new?: string | undefined
}
export default function DirectMessages(supplied: NativeMessagesParams = {}) {
  const params = { ...getCurrentInstance().router?.params, ...supplied }
  return params.new === '1' ? (
    <MessageDirectory />
  ) : (
    <MessageConversation
      conversationId={params.conversationId || ''}
      userId={params.userId || ''}
    />
  )
}
function MessageDirectory() {
  const active = useContext(NativeDetailActiveContext)
  const [query, setQuery] = useState(''),
    [people, setPeople] = useState<MessageUser[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('')
  const sequence = useRef(0)
  useEffect(() => {
    if (!active) return
    const ticket = ++sequence.current,
      token = readSession()?.accessToken
    const timer = setTimeout(
      () => {
        setLoading(true)
        void productRepository
          .getMessageDirectory(query)
          .then((result) => {
            if (ticket === sequence.current && token === readSession()?.accessToken) {
              setPeople(result.items)
              setError('')
            }
          })
          .catch((reason) => {
            if (ticket === sequence.current)
              setError(reason instanceof Error ? reason.message : '搜索失败，请重试')
          })
          .finally(() => {
            if (ticket === sequence.current) setLoading(false)
          })
      },
      query ? 300 : 0,
    )
    return () => {
      clearTimeout(timer)
      sequence.current++
    }
  }, [active, query])
  return (
    <NativeSocialPage title="搜索人物" centerTitle>
      <View className="native-mail-directory">
        <View className="native-message-search">
          <MessageIcon name="search" />
          <Input
            value={query}
            placeholder="搜索昵称或姓名"
            maxlength={80}
            onInput={(event) => setQuery(event.detail.value)}
          />
        </View>
        {error && <Text className="native-social-error">{error}</Text>}
        <ScrollView className="native-social-scroll" scrollY showScrollbar={false}>
          {people.map((person) => (
            <Button
              className="native-message-conversation"
              key={person.id}
              onClick={() => void openMessaging(person)}
            >
              <View className="native-message-avatar">
                <UserAvatar name={person.displayName} avatarUrl={person.avatarUrl} />
              </View>
              <View className="native-message-conversation__copy">
                <Text className="native-message-person-name">{person.displayName}</Text>
              </View>
              <Text className="native-message-chevron">›</Text>
            </Button>
          ))}
          {loading && <Text className="native-mail-empty">正在搜索…</Text>}
          {!loading && !people.length && (
            <Text className="native-mail-empty">没有找到可私信的用户</Text>
          )}
        </ScrollView>
      </View>
    </NativeSocialPage>
  )
}
function MessageConversation({
  conversationId,
  userId,
}: {
  conversationId: string
  userId: string
}) {
  useInbox()
  const active = useContext(NativeDetailActiveContext)
  const [visible, setVisible] = useState(true)
  useDidShow(() => setVisible(true))
  useDidHide(() => setVisible(false))
  const [conversation, setConversation] = useNativeRouteState('mail-conversation', conversationId)
  const [thread, setThread] = useState<MessageThread | null>(null)
  const [recipient, setRecipient] = useState<MessageUser | null>(() => nativeMessageTarget(userId))
  const [canSend, setCanSend] = useState(false),
    [blocked, setBlocked] = useState(false),
    [sendDisabledReason, setSendDisabledReason] = useState<string | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [sending, setSending] = useState(false)
  const [scrollTo, setScrollTo] = useState(''),
    [reportId, setReportId] = useState<string | null>(null)
  const scope = `message:${conversationId || userId}`
  const pending = useRef(readNativeDraft(scope, { body: '', id: '', signature: '' }))
  const [body, setBody] = useState(pending.current.body)
  const busy = useRef(false),
    sequence = useRef(0),
    nearBottom = useRef(true)
  const changeBody = (text: string) => {
    setBody(text)
    saveNativeDraft(scope, { ...pending.current, body: text })
  }
  const discard = () => {
    setBody('')
    clearNativeDraft(scope)
  }
  useNativeLeaveProtection(Boolean(body.trim()), sending, discard, true)
  const load = useCallback(
    async (silent = false) => {
      if (busy.current) return
      const token = readSession()?.accessToken,
        ticket = ++sequence.current
      if (!token) {
        setLoading(false)
        setError('请先登录后查看私信')
        return
      }
      if (!silent) setLoading(true)
      try {
        if (conversation) {
          const result = await messageRepository.readConversation(conversation)
          if (ticket !== sequence.current || token !== readSession()?.accessToken) return
          setThread(result)
          setRecipient(result.conversation.counterpart)
          setBlocked(Boolean(result.conversation.blocked))
          setSendDisabledReason(result.conversation.sendDisabledReason ?? null)
          setCanSend(result.conversation.canSend !== false && !result.conversation.blocked)
          void refreshInbox(true)
        } else {
          const list = await productRepository.getConversations()
          if (ticket !== sequence.current || token !== readSession()?.accessToken) return
          const sessionUser = readSession()?.user
          const viewerAdmin = Boolean(
            sessionUser?.roles?.some(
              (item) => item.role === 'PLATFORM_ADMIN' || item.role === 'ORGANIZATION_ADMIN',
            ),
          )
          const existing = list.items.find((item) => item.counterpart.id === userId)
          const officialAccount = list.officialAccounts?.find((item) => item.id === userId)
          if (existing) {
            setConversation(existing.id)
            setRecipient(existing.counterpart)
            setBlocked(Boolean(existing.blocked))
            setSendDisabledReason(existing.sendDisabledReason ?? null)
            setCanSend(existing.canSend !== false && !existing.blocked)
          } else if (officialAccount) {
            if (officialAccount.existingConversationId) {
              setConversation(officialAccount.existingConversationId)
            }
            setRecipient({
              id: officialAccount.id,
              displayName: officialAccount.displayName,
              avatarUrl: officialAccount.avatarUrl,
              official: true,
              bio: officialAccount.bio,
            })
            setBlocked(false)
            setSendDisabledReason(null)
            setCanSend(list.canSend !== false)
          } else {
            const cachedTarget = nativeMessageTarget(userId)
            let peerOfficial = Boolean(cachedTarget?.official)
            if (!cachedTarget) {
              const person = await productRepository.getPerson(userId)
              if (ticket !== sequence.current || token !== readSession()?.accessToken) return
              peerOfficial = Boolean(person.official)
              setRecipient({
                id: person.id,
                displayName: person.displayName,
                avatarUrl: person.avatarUrl,
                official: peerOfficial,
                bio: person.bio,
              })
            }
            const allowed =
              list.canSend !== false &&
              (peerOfficial ||
                viewerAdmin ||
                (nativeWriteEnabled('privateMessages') && !list.officialOnly))
            setBlocked(false)
            setCanSend(allowed)
            setSendDisabledReason(allowed ? null : '功能暂不开放')
          }
        }
        setError('')
      } catch (reason) {
        if (ticket === sequence.current)
          setError(reason instanceof Error ? reason.message : '私信读取失败')
      } finally {
        if (ticket === sequence.current) setLoading(false)
      }
    },
    [conversation, userId, setConversation],
  )
  useEffect(() => {
    if (!active || !visible) return
    void load()
    const timer = setInterval(() => void load(true), 8000)
    const changed = () => void load(true)
    Taro.eventCenter.on('xiaoqiu:native-blocks-changed', changed)
    return () => {
      clearInterval(timer)
      sequence.current++
      Taro.eventCenter.off('xiaoqiu:native-blocks-changed', changed)
    }
  }, [active, visible, load])
  useEffect(() => {
    if (!nearBottom.current) return
    setScrollTo('')
    Taro.nextTick(() => setScrollTo('native-mail-bottom'))
  }, [thread?.items.length])
  const send = async () => {
    if (!recipient || !body.trim() || busy.current || !canSend) return
    busy.current = true
    sequence.current++
    setSending(true)
    setError('')
    const text = body.trim(),
      token = readSession()?.accessToken
    const signature = `${recipient.id}|${text}`
    if (pending.current.signature !== signature)
      pending.current = { body: text, signature, id: createClientActionId('native-message') }
    saveNativeDraft(scope, pending.current)
    const viewer = readSession()?.user
    const viewerIsAdmin = Boolean(
      viewer?.roles?.some(
        (item) => item.role === 'PLATFORM_ADMIN' || item.role === 'ORGANIZATION_ADMIN',
      ),
    )
    const isOfficialPeer = Boolean(recipient.official)
    try {
      const result = await nativeSocialApi.sendMessage(recipient.id, text, pending.current.id, {
        allowOfficialBypass: isOfficialPeer || viewerIsAdmin,
      })
      if (token !== readSession()?.accessToken) return
      setConversation(result.conversationId)
      const history = await messageRepository.readConversation(result.conversationId)
      if (token !== readSession()?.accessToken) return
      setThread(history)
      setRecipient(history.conversation.counterpart)
      setBlocked(Boolean(history.conversation.blocked))
      setSendDisabledReason(history.conversation.sendDisabledReason ?? null)
      setCanSend(history.conversation.canSend !== false && !history.conversation.blocked)
      pending.current = { body: '', signature: '', id: '' }
      discard()
      nearBottom.current = true
      setScrollTo('')
      Taro.nextTick(() => setScrollTo('native-mail-bottom'))
      void refreshInbox(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '发送失败，文字已保留，可重试')
    } finally {
      busy.current = false
      setSending(false)
    }
  }
  const [handoverBusyId, setHandoverBusyId] = useState('')
  const respondHandover = async (
    handover: NonNullable<MessageThread['items'][number]['handover']>,
    decision: 'ACCEPT' | 'DECLINE',
  ) => {
    if (handoverBusyId) return
    setHandoverBusyId(handover.applicationId)
    setError('')
    try {
      await identityRepository.handover(
        handover.applicationId,
        { decision, expectedVersion: handover.expectedVersion },
        identityActionId(),
      )
      await load()
      void refreshInbox(true)
      void Taro.showToast({
        title: decision === 'ACCEPT' ? '已确认转交' : '已保留当前任职',
        icon: 'none',
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '交接处理失败，请重试')
    } finally {
      setHandoverBusyId('')
    }
  }
  const viewerUser = readSession()?.user
  const viewerIsAdmin = Boolean(
    viewerUser?.roles?.some(
      (item) => item.role === 'PLATFORM_ADMIN' || item.role === 'ORGANIZATION_ADMIN',
    ),
  )
  const isOfficialPeer = Boolean(recipient?.official)
  const allowSend =
    Boolean(recipient) &&
    !blocked &&
    canSend &&
    (isOfficialPeer || viewerIsAdmin || nativeWriteEnabled('privateMessages'))
  const showLockedComposer = Boolean(recipient) && !blocked && !loading && !allowSend
  const notifyLocked = () => {
    void Taro.showToast({ title: sendDisabledReason || '功能暂不开放', icon: 'none' })
  }
  return (
    <NativeSocialPage
      title={recipient?.displayName || '私信'}
      centerTitle
      footer={
        allowSend ? (
          <NativeSocialInput
            maximum={2000}
            adjustPosition={false}
            value={body}
            onChange={changeBody}
            onSend={() => void send()}
            busy={sending}
            placeholder="写私信…"
          />
        ) : showLockedComposer ? (
          <View className="native-mail-locked-composer" onClick={notifyLocked}>
            <View className="native-mail-locked-composer__input">
              <Text>写私信…</Text>
            </View>
            <Button className="native-mail-locked-composer__send" onClick={notifyLocked}>
              <Text>发送</Text>
            </Button>
          </View>
        ) : undefined
      }
    >
      {error && (
        <View className="native-mail-error">
          <Text className="native-social-error">{error}</Text>
          <Button className="native-button" onClick={() => void load()}>
            重试
          </Button>
        </View>
      )}
      <ScrollView
        className="native-social-scroll native-mail-history"
        scrollY
        showScrollbar={false}
        scrollIntoView={scrollTo}
        scrollWithAnimation
        enhanced
        onScroll={(event) => {
          nearBottom.current =
            event.detail.scrollHeight - event.detail.scrollTop <
            Taro.getWindowInfo().windowHeight - 100
        }}
      >
        <View className="native-social-padding">
          {loading && !thread && <Text className="native-note">正在读取私信…</Text>}
          {recipient && (
            <PersonTrigger userId={recipient.id} name={recipient.displayName}>
              <View className="native-mail-person">
                <UserAvatar
                  name={recipient.displayName}
                  avatarUrl={recipient.avatarUrl}
                  size="small"
                />
                <Text>查看个人档案 ›</Text>
              </View>
            </PersonTrigger>
          )}
          {thread?.items.map((message) => (
            <View
              key={message.id}
              className={`native-mail-bubble${message.isMine ? ' is-mine' : ''}${message.kind === 'ADMIN_NOTICE' || message.kind === 'ROLE_HANDOVER' ? ' native-mail-bubble--official' : ''}`}
            >
              <Text className="native-mail-time">{formatRelativeTime(message.createdAt)}</Text>
              {message.kind === 'ADMIN_NOTICE' && message.notice ? (
                <View className="native-message-official-card">
                  <View className="native-message-official-card__label">
                    <MessageIcon name="shield" />
                    <Text>管理员通知</Text>
                  </View>
                  <Text className="native-message-official-card__title">
                    {message.notice.title}
                  </Text>
                  <Text selectable>{message.body}</Text>
                  <Text className="native-message-official-card__deadline">
                    请在 {formatDate(message.notice.deadlineAt)} 前核对并提交更正申请
                  </Text>
                  {!message.isMine && (
                    <Button
                      className="native-message-official-card__action"
                      onClick={() => void openMessageTarget(message.notice?.actionPath)}
                    >
                      前往更正姓名或学号 ›
                    </Button>
                  )}
                </View>
              ) : message.kind === 'ROLE_HANDOVER' && message.handover ? (
                <View className="native-handover-card">
                  <View className="native-handover-card__applicant">
                    <UserAvatar
                      name={message.handover.applicantName}
                      avatarUrl={message.handover.applicantAvatarUrl}
                      size="small"
                    />
                    <View className="native-handover-card__meta">
                      <Text className="native-handover-card__name">
                        {message.handover.applicantName}
                      </Text>
                      <Text className="native-handover-card__role">
                        申请{message.handover.roleKind === 'TEAM_CAPTAIN' ? '队长' : '教练'} ·{' '}
                        {message.handover.teamName}
                      </Text>
                    </View>
                  </View>
                  <Text className="native-handover-card__body" selectable>
                    {message.body}
                  </Text>
                  {message.handover.status === 'PENDING' && !message.isMine ? (
                    <View className="native-handover-card__actions">
                      <Button
                        className="native-handover-card__btn is-primary"
                        disabled={handoverBusyId === message.handover.applicationId}
                        onClick={() => void respondHandover(message.handover!, 'ACCEPT')}
                      >
                        {handoverBusyId === message.handover.applicationId ? '处理中…' : '确认转交'}
                      </Button>
                      <Button
                        className="native-handover-card__btn is-secondary"
                        disabled={handoverBusyId === message.handover.applicationId}
                        onClick={() => void respondHandover(message.handover!, 'DECLINE')}
                      >
                        暂不转交
                      </Button>
                    </View>
                  ) : (
                    <Text className="native-handover-card__status">
                      {message.handover.status === 'ACCEPTED'
                        ? '已确认转交，对方已接任'
                        : message.handover.status === 'DECLINED'
                          ? '已保留原任职，申请转管理员核实'
                          : '等待原负责人确认'}
                    </Text>
                  )}
                </View>
              ) : (
                <View>
                  <Text selectable>{message.body}</Text>
                </View>
              )}
              {message.isMine && (
                <Text className="native-mail-read">{message.readAt ? '已读' : '已发送'}</Text>
              )}
              {!message.isMine && (
                <Button className="native-mail-report" onClick={() => setReportId(message.id)}>
                  举报
                </Button>
              )}
            </View>
          ))}
          {!loading && !thread?.items.length && (
            <Text className="native-mail-empty">还没有私信，打个招呼吧</Text>
          )}
          <View id="native-mail-bottom" />
        </View>
      </ScrollView>
      {blocked && !loading && (
        <Text className="native-mail-readonly">当前无法向此用户发送私信</Text>
      )}
      {reportId && (
        <ReportModal
          targetType="DIRECT_MESSAGE"
          targetId={reportId}
          title="举报私信"
          onClose={() => setReportId(null)}
        />
      )}
    </NativeSocialPage>
  )
}
