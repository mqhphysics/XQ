import { useEffect, useState } from 'react'
import type { OrganizationContext } from '../adminSchedule/types'
import { errorMessage, useWorkflowRead, workflowRequest } from './client'

type OfficialRole =
  | 'REFEREE'
  | 'ASSISTANT_REFEREE_1'
  | 'ASSISTANT_REFEREE_2'
  | 'FOURTH_OFFICIAL'

type OfficialAssignment = 'SIGNED' | 'SCHEDULED'

interface MatchOfficialSlot {
  role: OfficialRole
  displayName: string
  studentRecordId: string | null
  studentNumberMasked: string | null
  collegeName: string | null
  userId: string | null
  playerId: string | null
}

interface MatchOfficialsWorkspace {
  matchId: string
  tournamentId: string
  canEditSigned: boolean
  canEditScheduled: boolean
  signed: MatchOfficialSlot[]
  scheduled: MatchOfficialSlot[]
}

interface MatchOfficialCandidate {
  studentRecordId: string
  realName: string
  collegeName: string
  academicYear: string
  studentNumberMasked: string | null
  pastMatchesCount: number
  hasPlayerProfile: boolean
}

const ROLE_ORDER: readonly OfficialRole[] = [
  'REFEREE',
  'ASSISTANT_REFEREE_1',
  'ASSISTANT_REFEREE_2',
  'FOURTH_OFFICIAL',
]

const ROLE_LABELS: Record<OfficialRole, string> = {
  REFEREE: '主裁判',
  ASSISTANT_REFEREE_1: '第一助理裁判',
  ASSISTANT_REFEREE_2: '第二助理裁判',
  FOURTH_OFFICIAL: '第四官员',
}

type SlotDraft = {
  studentRecordId: string | null
  displayName: string
  meta: string
}
type SlotMap = Partial<Record<OfficialRole, SlotDraft>>

function toSlotMap(items: MatchOfficialSlot[]): SlotMap {
  const map: SlotMap = {}
  for (const item of items) {
    map[item.role] = {
      studentRecordId: item.studentRecordId,
      displayName: item.displayName,
      meta:
        [item.collegeName, item.studentNumberMasked].filter(Boolean).join(' · ') ||
        (item.studentRecordId ? '学生库已关联' : '校外 / 未关联学生库'),
    }
  }
  return map
}

export function MatchOfficialsEditor({
  context,
  matchId,
}: {
  context: OrganizationContext
  matchId: string
}) {
  const path = `/matches/${encodeURIComponent(matchId)}/officials`
  const read = useWorkflowRead<MatchOfficialsWorkspace>(context, path)
  const [mode, setMode] = useState<OfficialAssignment>('SIGNED')
  const [signedDraft, setSignedDraft] = useState<SlotMap>({})
  const [scheduledDraft, setScheduledDraft] = useState<SlotMap>({})
  const [dirty, setDirty] = useState<Record<OfficialAssignment, boolean>>({
    SIGNED: false,
    SCHEDULED: false,
  })
  const [pickingRole, setPickingRole] = useState<OfficialRole | null>(null)
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<MatchOfficialCandidate[]>([])
  const [searching, setSearching] = useState(false)
  const [manualName, setManualName] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!read.data) return
    if (!dirty.SIGNED) setSignedDraft(toSlotMap(read.data.signed))
    if (!dirty.SCHEDULED) setScheduledDraft(toSlotMap(read.data.scheduled))
  }, [read.data, dirty.SIGNED, dirty.SCHEDULED])

  useEffect(() => {
    if (!pickingRole) return
    const controller = new AbortController()
    setSearching(true)
    const timer = window.setTimeout(
      () => {
        const suffix = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''
        void workflowRequest<{ items: MatchOfficialCandidate[] }>(
          context,
          `${path}/candidates${suffix}`,
          { signal: controller.signal },
        )
          .then((res) => {
            if (!controller.signal.aborted) setCandidates(res.items || [])
          })
          .catch(() => {
            if (!controller.signal.aborted) setCandidates([])
          })
          .finally(() => {
            if (!controller.signal.aborted) setSearching(false)
          })
      },
      query.trim() ? 200 : 0,
    )
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [context, path, pickingRole, query])

  const activeSlots = mode === 'SIGNED' ? signedDraft : scheduledDraft
  const setActiveSlots = (updater: (prev: SlotMap) => SlotMap) => {
    if (mode === 'SIGNED') setSignedDraft(updater)
    else setScheduledDraft(updater)
    setDirty((prev) => ({ ...prev, [mode]: true }))
    setError('')
    setNotice('')
  }

  const canEdit =
    mode === 'SIGNED'
      ? Boolean(read.data?.canEditSigned)
      : Boolean(read.data?.canEditScheduled)

  const assignSlot = (role: OfficialRole, draft: SlotDraft | null) => {
    if (draft) {
      const duplicate = ROLE_ORDER.some((other) => {
        if (other === role) return false
        const item = activeSlots[other]
        if (!item) return false
        if (draft.studentRecordId && item.studentRecordId) {
          return item.studentRecordId === draft.studentRecordId
        }
        if (!draft.studentRecordId && !item.studentRecordId) {
          return item.displayName.trim().toLowerCase() === draft.displayName.trim().toLowerCase()
        }
        return false
      })
      if (duplicate) {
        setError('同一名裁判不能兼任本场两个岗位，请先清除原岗位。')
        return
      }
    }
    setActiveSlots((prev) => {
      const next = { ...prev }
      if (draft) next[role] = draft
      else delete next[role]
      return next
    })
    setPickingRole(null)
    setQuery('')
    setManualName('')
  }

  const copyScheduledToSigned = () => {
    setSignedDraft({ ...scheduledDraft })
    setDirty((prev) => ({ ...prev, SIGNED: true }))
    setError('')
    setNotice('已将赛前排班带入四官表实录草稿，确认无误后请点击保存。')
  }

  const save = async () => {
    if (!canEdit || saving) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const updated = await workflowRequest<MatchOfficialsWorkspace>(context, path, {
        method: 'PUT',
        body: {
          assignment: mode,
          officials: ROLE_ORDER.flatMap((role) => {
            const slot = activeSlots[role]
            if (!slot) return []
            return [
              {
                role,
                studentRecordId: slot.studentRecordId,
                displayName: slot.displayName,
              },
            ]
          }),
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
      })
      setSignedDraft(toSlotMap(updated.signed))
      setScheduledDraft(toSlotMap(updated.scheduled))
      setDirty((prev) => ({ ...prev, [mode]: false }))
      setReason('')
      setPickingRole(null)
      setNotice(mode === 'SIGNED' ? '四官表实录裁判已保存并同步执裁统计。' : '赛前裁判排班已保存。')
      read.refresh()
    } catch (issue) {
      setError(errorMessage(issue))
    } finally {
      setSaving(false)
    }
  }

  const signedCount = ROLE_ORDER.filter((r) => Boolean(signedDraft[r])).length
  const scheduledCount = ROLE_ORDER.filter((r) => Boolean(scheduledDraft[r])).length

  return (
    <div className="wf-officials">
      <div className="mc-toolbar">
        <div>
          <h3>比赛裁判员</h3>
          <p className="mc-muted">
            赛前排班用于预告与派单；四官表实录会在完赛后计入裁判执裁履历、榜单与场次统计。
          </p>
        </div>
        <div className="mc-actions">
          {mode === 'SIGNED' && canEdit && scheduledCount > 0 ? (
            <button
              type="button"
              className="secondary-button"
              disabled={saving}
              onClick={copyScheduledToSigned}
            >
              复制排班到实录
            </button>
          ) : null}
          <button
            type="button"
            className="secondary-button"
            disabled={read.loading || saving}
            onClick={() => {
              setDirty({ SIGNED: false, SCHEDULED: false })
              setPickingRole(null)
              read.refresh()
            }}
          >
            刷新裁判
          </button>
        </div>
      </div>

      <div className="wf-officials-tabs" role="tablist" aria-label="裁判记录类型">
        <button
          type="button"
          className={mode === 'SIGNED' ? 'active' : ''}
          onClick={() => {
            setMode('SIGNED')
            setPickingRole(null)
            setError('')
            setNotice('')
          }}
        >
          四官表实录（{signedCount}/4）{dirty.SIGNED ? ' *' : ''}
        </button>
        <button
          type="button"
          className={mode === 'SCHEDULED' ? 'active' : ''}
          onClick={() => {
            setMode('SCHEDULED')
            setPickingRole(null)
            setError('')
            setNotice('')
          }}
        >
          赛前排班（{scheduledCount}/4）{dirty.SCHEDULED ? ' *' : ''}
        </button>
      </div>

      {read.loading && !read.data ? (
        <p className="mc-muted" role="status">
          正在读取裁判信息…
        </p>
      ) : null}
      {read.error ? (
        <p className="mc-alert" role="alert">
          {read.error}
        </p>
      ) : null}
      {error ? (
        <p className="mc-alert" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="wf-success" role="status">
          {notice}
        </p>
      ) : null}

      <div className="wf-officials-grid">
        {ROLE_ORDER.map((role) => {
          const slot = activeSlots[role]
          const picking = pickingRole === role
          return (
            <div className="wf-official-card" key={role}>
              <div className="wf-official-card__head">
                <div>
                  <small className="mc-muted">{ROLE_LABELS[role]}</small>
                  <strong>{slot ? slot.displayName : '未指定'}</strong>
                  {slot?.meta ? <p className="wf-official-card__meta">{slot.meta}</p> : null}
                </div>
                {canEdit ? (
                  <div className="mc-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={saving}
                      onClick={() => {
                        setPickingRole(picking ? null : role)
                        setQuery('')
                        setManualName(
                          !picking && slot && !slot.studentRecordId ? slot.displayName : '',
                        )
                      }}
                    >
                      {picking ? '收起' : slot ? '更换' : '选择'}
                    </button>
                    {slot ? (
                      <button
                        type="button"
                        className="wf-text-button"
                        disabled={saving}
                        onClick={() => assignSlot(role, null)}
                      >
                        清除
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {picking ? (
                <div className="wf-official-picker">
                  <input
                    className="wf-search"
                    aria-label={`搜索${ROLE_LABELS[role]}候选人`}
                    placeholder="按姓名 / 学院 / 学号后几位搜索（留空显示校内高频裁判）"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  {searching ? <p className="mc-muted">正在查询学生裁判库…</p> : null}
                  {!searching && !candidates.length ? (
                    <p className="mc-muted">未查到匹配学生，可在下方直接填写校外裁判姓名。</p>
                  ) : null}
                  {candidates.length > 0 ? (
                    <div className="wf-official-picker__list">
                      {candidates.map((cand) => (
                        <button
                          type="button"
                          key={cand.studentRecordId}
                          className="wf-official-picker__item"
                          onClick={() =>
                            assignSlot(role, {
                              studentRecordId: cand.studentRecordId,
                              displayName: cand.realName,
                              meta: [cand.collegeName, cand.studentNumberMasked]
                                .filter(Boolean)
                                .join(' · '),
                            })
                          }
                        >
                          <strong>{cand.realName}</strong>
                          <small>
                            {[
                              cand.collegeName,
                              cand.studentNumberMasked,
                              cand.pastMatchesCount > 0 ? `执裁 ${cand.pastMatchesCount} 场` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <div className="wf-official-picker__manual">
                    <input
                      placeholder="校外 / 未关联学生库裁判姓名"
                      maxLength={24}
                      value={manualName}
                      onChange={(event) => setManualName(event.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={!manualName.trim()}
                      onClick={() =>
                        assignSlot(role, {
                          studentRecordId: null,
                          displayName: manualName.trim(),
                          meta: '校外 / 未关联学生库',
                        })
                      }
                    >
                      填入校外裁判
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      {canEdit ? (
        <div className="wf-officials-footer">
          <label className="mc-field">
            调整备注（选填）
            <input
              maxLength={240}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={
                mode === 'SIGNED'
                  ? '例如：根据四官表签字补录 / 更正边裁'
                  : '例如：赛前裁委会统一排班'
              }
            />
          </label>
          <div className="mc-actions">
            <button type="button" disabled={saving || !dirty[mode]} onClick={() => void save()}>
              {saving ? '保存中…' : mode === 'SIGNED' ? '保存四官表实录' : '保存赛前排班'}
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={saving || !dirty[mode]}
              onClick={() => {
                if (!read.data) return
                if (mode === 'SIGNED') setSignedDraft(toSlotMap(read.data.signed))
                else setScheduledDraft(toSlotMap(read.data.scheduled))
                setDirty((prev) => ({ ...prev, [mode]: false }))
                setPickingRole(null)
                setError('')
                setNotice('')
              }}
            >
              还原未保存修改
            </button>
          </div>
        </div>
      ) : (
        <p className="mc-muted">
          {mode === 'SCHEDULED'
            ? '当前账号无赛事管理员权限，仅支持查看赛前排班。'
            : '当前账号暂不可修改本场实录裁判。'}
        </p>
      )}
    </div>
  )
}
