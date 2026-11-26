import { Button, Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { productRequest, resolveMediaUrl } from '../product/product.repository'
import { readSession } from '../product/session'
import type { OfficialSheetAiJob, OfficialSheetAiResult } from './repository.weapp'
import {
  formatOfficialSheetBytes,
  isRetriableSheetError,
  newOfficialSheetUploadId,
  officialSheetChunkPlan,
} from './official-sheet.logic'

export interface OfficialSheetItem {
  id: string
  matchId: string
  tournamentId: string
  fileName: string
  mimeType: string
  byteSize: number
  width: number
  height: number
  pageLabel: string | null
  aiStatus: string
  aiProcessedAt: string | null
  aiNote: string | null
  aiResult?: OfficialSheetAiResult | null
  uploadedByUserId: string
  uploadedByName: string
  createdAt: string
  imageUrl: string
  previewUrl: string
}

interface UploadSessionResponse {
  uploadId: string
  chunkBytes: number
  totalChunks: number
  receivedChunks: number[]
}

interface UploadProgress {
  fileIndex: number
  fileTotal: number
  percent: number
  label: string
}

const MAX_RETRIES = 3

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

async function readOriginalFileBytes(filePath: string): Promise<ArrayBuffer> {
  const fs = Taro.getFileSystemManager()
  const raw = await new Promise<string | ArrayBuffer>((resolve, reject) => {
    fs.readFile({
      filePath,
      success: (res) => resolve(res.data),
      fail: reject,
    })
  })
  if (raw instanceof ArrayBuffer) return raw
  if (typeof raw === 'string') return Taro.base64ToArrayBuffer(raw)
  throw new Error('无法读取四官表图片二进制数据')
}

async function pickOriginalSheetPaths(): Promise<string[]> {
  if (typeof Taro.chooseMedia === 'function') {
    const result = await Taro.chooseMedia({
      count: 4,
      mediaType: ['image'],
      sizeType: ['original'],
      sourceType: ['album', 'camera'],
    })
    return (result.tempFiles || []).map((item) => item.tempFilePath).filter(Boolean)
  }
  const choice = await Taro.chooseImage({
    count: 4,
    sizeType: ['original'],
    sourceType: ['album', 'camera'],
  })
  return (choice.tempFilePaths || []).filter(Boolean)
}

async function resolveUploadableOriginal(rawPath: string): Promise<{
  path: string
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
}> {
  const info = await Taro.getImageInfo({ src: rawPath })
  const type = String(info.type || '').toLowerCase()
  if (type === 'png') return { path: rawPath, mimeType: 'image/png' }
  if (type === 'webp') return { path: rawPath, mimeType: 'image/webp' }
  if (type === 'jpeg' || type === 'jpg') return { path: rawPath, mimeType: 'image/jpeg' }

  // HEIC/HEIF or unknown container: convert at exact original pixel dimensions to high-quality JPEG.
  const converted = await Taro.compressImage({
    src: rawPath,
    quality: 96,
    ...(info.width > 0 && info.height > 0
      ? { compressedWidth: info.width, compressedHeight: info.height }
      : {}),
  })
  return { path: converted.tempFilePath, mimeType: 'image/jpeg' }
}

async function putWithRetry<T>(
  path: string,
  data: unknown,
  verifyToken: string,
  attemptLimit = MAX_RETRIES,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < attemptLimit; attempt++) {
    if (readSession()?.accessToken !== verifyToken) {
      throw new Error('登录状态已变更，请重新打开弹窗再试')
    }
    try {
      return await productRequest<T>(path, {
        method: 'PUT',
        data,
        timeout: 15000,
      })
    } catch (error) {
      lastError = error
      if (attempt + 1 >= attemptLimit || !isRetriableSheetError(error)) throw error
      await sleep(600 * (attempt + 1))
    }
  }
  throw lastError
}

function aiStatusLabel(status: string): string {
  if (status === 'PROCESSED') return 'AI 已识别'
  if (status === 'FAILED') return '识别失败'
  if (status === 'ARCHIVED') return '已归档'
  return '待识别'
}

export function NativeOfficialSheetSection({
  matchId,
  guideMode = false,
  onApplyAiResult,
}: {
  matchId: string
  guideMode?: boolean
  onApplyAiResult?: (result: OfficialSheetAiResult) => void
}) {
  const [items, setItems] = useState<OfficialSheetItem[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(!guideMode)
  const [uploading, setUploading] = useState<UploadProgress | null>(null)
  const [recognizing, setRecognizing] = useState(false)
  const [deletingId, setDeletingId] = useState('')
  const [error, setError] = useState('')
  const busyRef = useRef(false)
  const mountedRef = useRef(true)

  const loadList = useCallback(async () => {
    if (guideMode) {
      setLoading(false)
      return [] as OfficialSheetItem[]
    }
    setLoading(true)
    try {
      const res = await productRequest<{ items: OfficialSheetItem[] }>(
        `/matches/${encodeURIComponent(matchId)}/official-sheets`,
        { refresh: true, timeout: 12000 },
      )
      if (!mountedRef.current) return []
      const next = res.items || []
      setItems(next)
      setSelectedId((prev) => (prev && next.some((i) => i.id === prev) ? prev : next[0]?.id || ''))
      setError('')
      return next
    } catch (issue) {
      if (!mountedRef.current) return []
      setError(issue instanceof Error ? issue.message : '四官表列表读取失败')
      return []
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [matchId, guideMode])

  useEffect(() => {
    mountedRef.current = true
    if (!guideMode) void loadList()
    return () => {
      mountedRef.current = false
    }
  }, [loadList, guideMode])

  const upload = async () => {
    if (guideMode) {
      void Taro.showToast({ title: '引导模式不会上传真实图片，请在真实比赛页体验', icon: 'none' })
      return
    }
    if (busyRef.current || recognizing) return
    const session = readSession()
    const token = session?.accessToken
    if (!token) {
      setError('请先登录后再上传四官表')
      return
    }
    let paths: string[]
    try {
      paths = await pickOriginalSheetPaths()
    } catch (issue) {
      if (!/cancel/i.test(String((issue as { errMsg?: string })?.errMsg))) {
        setError(issue instanceof Error ? issue.message : '选择图片失败')
      }
      return
    }
    if (!paths.length) return

    busyRef.current = true
    setError('')
    try {
      for (let fileIdx = 0; fileIdx < paths.length; fileIdx++) {
        const rawPath = paths[fileIdx]!
        setUploading({
          fileIndex: fileIdx + 1,
          fileTotal: paths.length,
          percent: 0,
          label: `正在准备第 ${fileIdx + 1}/${paths.length} 张原图…`,
        })
        const { path, mimeType } = await resolveUploadableOriginal(rawPath)
        const buffer = await readOriginalFileBytes(path)
        const uploadId = newOfficialSheetUploadId()
        const base = `/matches/${encodeURIComponent(matchId)}/official-sheets`
        const sessionInfo = await putWithRetry<UploadSessionResponse>(
          `${base}/uploads/${uploadId}`,
          { totalBytes: buffer.byteLength, mimeType },
          token,
        )
        const plan = officialSheetChunkPlan(buffer.byteLength, sessionInfo.chunkBytes)
        const received = new Set(sessionInfo.receivedChunks || [])
        const pending = plan.ranges.filter((r) => !received.has(r.index))
        let doneCount = plan.totalChunks - pending.length
        let cursor = 0
        const worker = async () => {
          while (cursor < pending.length) {
            const range = pending[cursor++]!
            const chunkBase64 = Taro.arrayBufferToBase64(
              buffer.slice(range.offset, range.offset + range.length),
            )
            await putWithRetry(
              `${base}/uploads/${uploadId}/chunks/${range.index}`,
              { dataBase64: chunkBase64 },
              token,
            )
            doneCount += 1
            if (!mountedRef.current) return
            const percent = Math.min(99, Math.round((doneCount / plan.totalChunks) * 100))
            setUploading({
              fileIndex: fileIdx + 1,
              fileTotal: paths.length,
              percent,
              label: `原图分片上传中 ${fileIdx + 1}/${paths.length}（${percent}%）`,
            })
          }
        }
        await Promise.all(
          Array.from({ length: Math.min(2, Math.max(1, pending.length)) }, () => worker()),
        )
        setUploading({
          fileIndex: fileIdx + 1,
          fileTotal: paths.length,
          percent: 100,
          label: `正在云端校验保存第 ${fileIdx + 1}/${paths.length} 张…`,
        })
        const beforeCount = items.length + fileIdx
        let completed: { sheet?: OfficialSheetItem | undefined; items: OfficialSheetItem[] }
        try {
          completed = await productRequest<{
            sheet?: OfficialSheetItem | undefined
            items: OfficialSheetItem[]
          }>(`${base}/uploads/${uploadId}/complete`, {
            method: 'POST',
            data: paths.length > 1 ? { pageLabel: `第${items.length + fileIdx + 1}页` } : {},
            timeout: 30000,
          })
        } catch (completeIssue) {
          if (isRetriableSheetError(completeIssue)) {
            const refreshed = await loadList()
            if (refreshed.length > beforeCount) {
              completed = refreshed[0]
                ? { sheet: refreshed[0], items: refreshed }
                : { items: refreshed }
            } else {
              throw completeIssue
            }
          } else {
            throw completeIssue
          }
        }
        if (!mountedRef.current) return
        const nextItems = completed.items || []
        setItems(nextItems)
        if (completed.sheet?.id) setSelectedId(completed.sheet.id)
      }
      void Taro.showToast({ title: '四官表原图已保存', icon: 'none' })
    } catch (issue) {
      if (!mountedRef.current) return
      setError(issue instanceof Error ? issue.message : '四官表上传失败，请检查网络后重试')
    } finally {
      busyRef.current = false
      if (mountedRef.current) setUploading(null)
    }
  }

  const recognize = async () => {
    if (busyRef.current || recognizing || !items.length) return
    setRecognizing(true)
    setError('')
    const base = `/matches/${encodeURIComponent(matchId)}/official-sheets`
    try {
      const started = await productRequest<OfficialSheetAiJob>(`${base}/recognize`, {
        method: 'POST',
        data: {},
        timeout: 15000,
      })
      const deadline = Date.now() + 20_000
      let current = started
      while (mountedRef.current && current.status === 'PENDING' && Date.now() < deadline) {
        await sleep(1500)
        if (!mountedRef.current) return
        current = await productRequest<OfficialSheetAiJob>(
          `${base}/recognition-jobs/${encodeURIComponent(current.jobId)}`,
          { refresh: true, timeout: 12000 },
        )
      }
      if (!mountedRef.current) return
      if (current.status === 'COMPLETED' && current.result) {
        onApplyAiResult?.(current.result)
        await loadList()
        void Taro.showToast({ title: 'AI 识别结果已填入，请核对保存', icon: 'none' })
        return
      }
      if (current.status === 'FAILED') {
        setError(current.error || 'AI 识别未能解析出完整数据，请重试或手动录入')
        await loadList()
        return
      }
      await productRequest(`${base}/recognition-jobs/${encodeURIComponent(current.jobId)}/defer`, {
        method: 'POST',
        data: {},
        timeout: 10000,
      })
      if (!mountedRef.current) return
      void Taro.showModal({
        title: '已转入后台识别',
        content: '四官表原图已成功提交，AI 正在后台继续识别。完成后将发送站内通知，届时返回此页面即可查看并一键填入结果。',
        showCancel: false,
      })
    } catch (issue) {
      if (mountedRef.current) {
        setError(issue instanceof Error ? issue.message : 'AI 识别请求失败，请稍后重试')
      }
    } finally {
      if (mountedRef.current) setRecognizing(false)
    }
  }

  const remove = async (sheet: OfficialSheetItem) => {
    if (busyRef.current || deletingId || recognizing) return
    const modal = await Taro.showModal({
      title: '删除四官表',
      content: '确认移除这张已上传的四官表原图吗？',
      confirmText: '确认删除',
      cancelText: '保留',
    })
    if (!modal.confirm) return
    setDeletingId(sheet.id)
    setError('')
    try {
      const res = await productRequest<{ items: OfficialSheetItem[] }>(
        `/matches/${encodeURIComponent(matchId)}/official-sheets/${encodeURIComponent(sheet.id)}`,
        { method: 'DELETE', timeout: 12000 },
      )
      if (!mountedRef.current) return
      const next = res.items || []
      setItems(next)
      setSelectedId((prev) => (prev && next.some((i) => i.id === prev) ? prev : next[0]?.id || ''))
    } catch (issue) {
      if (mountedRef.current) {
        setError(issue instanceof Error ? issue.message : '删除四官表失败')
      }
    } finally {
      if (mountedRef.current) setDeletingId('')
    }
  }

  const previewOriginal = (activeUrl: string) => {
    const urls = items
      .map((item) => resolveMediaUrl(item.imageUrl))
      .filter((url): url is string => Boolean(url))
    if (!urls.length) return
    const current = resolveMediaUrl(activeUrl) || urls[0]!
    void Taro.previewImage({ urls, current })
  }

  const activeSheet = items.find((i) => i.id === selectedId) ?? items[0] ?? null
  const activeUrl = activeSheet ? resolveMediaUrl(activeSheet.imageUrl) || resolveMediaUrl(activeSheet.previewUrl) || '' : ''
  const cachedAiSheet = items.find((i) => i.aiStatus === 'PROCESSED' && i.aiResult) ?? null

  return (
    <View className="native-official-sheet-card">
      <View className="native-official-sheet-card__head">
        <Text className="native-official-sheet-card__title">四官表原图</Text>
        <Text className="native-official-sheet-card__count">已存 {items.length} 张</Text>
      </View>
      <Button
        className="native-button native-official-sheet-card__upload"
        disabled={Boolean(uploading) || Boolean(deletingId) || recognizing}
        loading={Boolean(uploading)}
        onClick={() => void upload()}
      >
        {uploading ? uploading.label : '选择 / 拍摄四官表'}
      </Button>
      {uploading && (
        <View className="native-official-sheet-card__progress">
          <View
            className="native-official-sheet-card__progress-bar"
            style={`width:${uploading.percent}%;`}
          />
        </View>
      )}
      {error && <Text className="native-error">{error}</Text>}
      {loading && !items.length && <Text className="native-note">正在读取已传四官表…</Text>}
      {activeSheet && (
        <View className="native-official-sheet-stage">
          <View
            className="native-official-sheet-stage__preview"
            onClick={() => previewOriginal(activeSheet.imageUrl)}
          >
            {activeUrl && (
              <Image
                className="native-official-sheet-stage__img"
                src={activeUrl}
                mode="aspectFit"
              />
            )}
            <Text className="native-official-sheet-stage__zoom">点击全屏查看原图</Text>
          </View>
          <View className="native-official-sheet-stage__meta">
            <Text className="native-official-sheet-item__sub">
              {activeSheet.pageLabel || '四官表'} · {activeSheet.width}×{activeSheet.height} ·{' '}
              {formatOfficialSheetBytes(activeSheet.byteSize)}
            </Text>
            <View className="native-official-sheet-item__foot">
              <Text
                className={`native-official-sheet-item__status${activeSheet.aiStatus === 'PROCESSED' ? ' is-done' : ''}`}
              >
                {aiStatusLabel(activeSheet.aiStatus)}
              </Text>
              <Button
                className="native-button native-official-sheet-item__delete"
                disabled={deletingId === activeSheet.id || Boolean(uploading) || recognizing}
                onClick={() => void remove(activeSheet)}
              >
                {deletingId === activeSheet.id ? '删除中…' : '删除'}
              </Button>
            </View>
          </View>
          {items.length > 1 && (
            <View className="native-official-sheet-tabs">
              {items.map((sheet, idx) => (
                <Button
                  key={sheet.id}
                  className={`native-button native-official-sheet-tab${sheet.id === activeSheet.id ? ' is-active' : ''}`}
                  onClick={() => setSelectedId(sheet.id)}
                >
                  {sheet.pageLabel || `第${idx + 1}张`}
                </Button>
              ))}
            </View>
          )}
          <Button
            className="native-button native-button--primary native-official-sheet-card__recognize"
            disabled={Boolean(uploading) || Boolean(deletingId) || recognizing}
            loading={recognizing}
            onClick={() => void recognize()}
          >
            {recognizing ? 'AI 正在识别四官表…' : '确认提交 · AI 识别'}
          </Button>
          {cachedAiSheet?.aiResult && !recognizing && (
            <Button
              className="native-button native-official-sheet-card__apply-cached"
              onClick={() => {
                onApplyAiResult?.(cachedAiSheet.aiResult!)
                void Taro.showToast({ title: '已填入上次 AI 识别结果', icon: 'none' })
              }}
            >
              填入上次 AI 识别结果
            </Button>
          )}
        </View>
      )}
    </View>
  )
}
