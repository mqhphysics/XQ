import { Button, Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { initializeCloudApi } from '../cloud-api/request.weapp'
import { getApiBaseUrl, productRequest, resolveMediaUrl } from '../product/product.repository'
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
const DEFAULT_ORG_ID = '00000000-0000-4000-8000-000000000001'
const localPreviewBySheetId = new Map<string, string>()

async function buildLocalPortraitPreview(rawPath: string): Promise<string> {
  try {
    const info = await Taro.getImageInfo({ src: rawPath })
    if (!info.width || !info.height || info.width <= info.height) return rawPath
    const createCanvas = (
      Taro as unknown as {
        createOffscreenCanvas?: (opts: { type: '2d'; width: number; height: number }) => {
          getContext: (type: '2d') => {
            translate: (x: number, y: number) => void
            rotate: (rad: number) => void
            drawImage: (img: unknown, dx: number, dy: number, dw: number, dh: number) => void
          } | null
          createImage: () => {
            onload: (() => void) | null
            onerror: (() => void) | null
            src: string
          }
          toDataURL: (type?: string, quality?: number) => string
        }
      }
    ).createOffscreenCanvas
    const userDataDir = (Taro as unknown as { env?: { USER_DATA_PATH?: string } }).env?.USER_DATA_PATH
    if (typeof createCanvas !== 'function' || !userDataDir) return rawPath
    const scale = Math.min(1, 1600 / Math.max(info.width, info.height))
    const srcW = Math.max(1, Math.round(info.width * scale))
    const srcH = Math.max(1, Math.round(info.height * scale))
    const canvas = createCanvas({ type: '2d', width: srcH, height: srcW })
    const ctx = canvas.getContext('2d')
    if (!ctx) return rawPath
    const img = canvas.createImage()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('preview decode failed'))
      img.src = rawPath
    })
    ctx.translate(srcH / 2, srcW / 2)
    ctx.rotate(Math.PI / 2)
    ctx.drawImage(img, -srcW / 2, -srcH / 2, srcW, srcH)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88)
    const comma = dataUrl.indexOf(',')
    if (comma < 0) return rawPath
    const outPath = `${userDataDir}/xq_sheet_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`
    const fs = Taro.getFileSystemManager()
    fs.writeFileSync(outPath, dataUrl.slice(comma + 1), 'base64')
    fs.readdir?.({
      dirPath: userDataDir,
      success: ({ files }) => {
        const stale = files
          .filter((name) => /^xq_sheet_\d+_/.test(name))
          .sort()
          .slice(0, -12)
        for (const name of stale) {
          fs.unlink?.({ filePath: `${userDataDir}/${name}` })
        }
      },
    })
    return outPath
  } catch {
    return rawPath
  }
}

function sheetTabLabel(pageLabel: string | null | undefined, index: number): string {
  const clean = pageLabel?.trim() || ''
  if (!clean || /^第\d+页$/.test(clean)) return `第${index + 1}页`
  return clean
}

class UploadAbortedError extends Error {
  constructor() {
    super('已取消上传')
    this.name = 'UploadAbortedError'
  }
}

interface AbortableTask {
  abort?: () => void
}

function sheetExtension(mimeType: 'image/jpeg' | 'image/png' | 'image/webp'): string {
  if (mimeType === 'image/png') return 'png'
  if (mimeType === 'image/webp') return 'webp'
  return 'jpg'
}

type WxCloudStorage = {
  Cloud?: new (options: { resourceEnv: string }) => WxCloudStorage & {
    init?: () => Promise<void>
  }
  uploadFile?: (options: {
    cloudPath: string
    filePath: string
    config?: { env?: string }
    success?: (res: { fileID: string }) => void
    fail?: (err: unknown) => void
  }) => AbortableTask | undefined
  getTempFileURL?: (options: {
    fileList: string[]
    config?: { env?: string }
  }) => Promise<{ fileList?: Array<{ fileID?: string; tempFileURL?: string; errMsg?: string }> }>
  deleteFile?: (options: {
    fileList: string[]
    config?: { env?: string }
  }) => Promise<unknown>
}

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
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState('')
  const [, setPreviewTick] = useState(0)
  const busyRef = useRef(false)
  const mountedRef = useRef(true)
  const abortedRef = useRef(false)
  const activeTaskRef = useRef<AbortableTask | null>(null)
  const syncTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const itemsCountRef = useRef(0)
  itemsCountRef.current = items.length

  const clearSyncTimers = useCallback(() => {
    for (const t of syncTimersRef.current) clearTimeout(t)
    syncTimersRef.current = []
  }, [])

  const abortUpload = () => {
    abortedRef.current = true
    try {
      activeTaskRef.current?.abort?.()
    } catch {
      /* ignore abort errors */
    }
    activeTaskRef.current = null
  }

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
      clearSyncTimers()
      abortUpload()
    }
  }, [loadList, guideMode, clearSyncTimers])

  const scheduleOrientationSync = useCallback(
    (uploadedId: string, uploadedFileName: string) => {
      if (!uploadedId) return
      clearSyncTimers()
      for (const delay of [3500, 8500]) {
        const timer = setTimeout(() => {
          if (!mountedRef.current) return
          void productRequest<{ items: OfficialSheetItem[] }>(
            `/matches/${encodeURIComponent(matchId)}/official-sheets`,
            { refresh: true, timeout: 10000 },
          )
            .then((res) => {
              if (!mountedRef.current) return
              const next = res.items || []
              setItems(next)
              const updated = next.find((item) => item.id === uploadedId)
              if (updated && updated.fileName !== uploadedFileName) {
                const remoteUrl = resolveMediaUrl(updated.previewUrl) || resolveMediaUrl(updated.imageUrl)
                if (remoteUrl) {
                  void Taro.getImageInfo({ src: remoteUrl })
                    .then((info) => {
                      if (!mountedRef.current || !info.path) return
                      localPreviewBySheetId.set(updated.id, info.path)
                      setPreviewTick((n) => n + 1)
                    })
                    .catch(() => {
                      localPreviewBySheetId.delete(updated.id)
                      if (mountedRef.current) setPreviewTick((n) => n + 1)
                    })
                }
              }
            })
            .catch(() => {})
        }, delay)
        syncTimersRef.current.push(timer)
      }
    },
    [matchId, clearSyncTimers],
  )

  const uploadSingleViaCloudStorage = async (
    filePath: string,
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
    uploadId: string,
    fileIdx: number,
    fileTotal: number,
    pageLabel: string | undefined,
  ): Promise<{ sheet?: OfficialSheetItem | undefined; items: OfficialSheetItem[] }> => {
    const cloudEnv = process.env.TARO_APP_API_PROXY_ENV?.trim()
    const baseCloud = typeof wx !== 'undefined' ? (wx as { cloud?: WxCloudStorage }).cloud : undefined
    if (!cloudEnv || !baseCloud) {
      throw new Error('cloud storage unavailable')
    }
    await initializeCloudApi()
    if (abortedRef.current) throw new UploadAbortedError()
    let storageClient: WxCloudStorage = baseCloud
    let useExplicitConfig = true
    if (typeof baseCloud.Cloud === 'function') {
      try {
        const instance = new baseCloud.Cloud({ resourceEnv: cloudEnv })
        if (typeof instance.init === 'function') await instance.init()
        if (typeof instance.uploadFile === 'function' && typeof instance.getTempFileURL === 'function') {
          storageClient = instance
          useExplicitConfig = false
        }
      } catch {
        storageClient = baseCloud
        useExplicitConfig = true
      }
    }
    if (!storageClient.uploadFile || !storageClient.getTempFileURL) {
      throw new Error('cloud storage unavailable')
    }
    const ext = sheetExtension(mimeType)
    const cloudPath = `official-sheets/${matchId}/${uploadId}.${ext}`
    const uploadResult = await new Promise<{ fileID: string }>((resolve, reject) => {
      const task = storageClient.uploadFile!({
        cloudPath,
        filePath,
        ...(useExplicitConfig ? { config: { env: cloudEnv } } : {}),
        success: (res) => resolve(res),
        fail: (err) => reject(err),
      }) as AbortableTask & {
        onProgressUpdate?: (cb: (res: { progress?: number }) => void) => void
      }
      activeTaskRef.current = task ?? null
      task?.onProgressUpdate?.((res) => {
        if (!mountedRef.current || abortedRef.current) return
        const pct = Math.min(92, Math.max(5, Number(res.progress ?? 0)))
        setUploading({
          fileIndex: fileIdx + 1,
          fileTotal,
          percent: pct,
          label: `正在极速上传原图 ${fileIdx + 1}/${fileTotal}（${pct}%）`,
        })
      })
    })
    activeTaskRef.current = null
    if (abortedRef.current) {
      void storageClient
        .deleteFile?.({
          fileList: [uploadResult.fileID],
          ...(useExplicitConfig ? { config: { env: cloudEnv } } : {}),
        })
        .catch(() => {})
      throw new UploadAbortedError()
    }
    try {
      setUploading({
        fileIndex: fileIdx + 1,
        fileTotal,
        percent: 96,
        label: `正在保存第 ${fileIdx + 1}/${fileTotal} 张原图…`,
      })
      const tempRes = await storageClient.getTempFileURL({
        fileList: [uploadResult.fileID],
        ...(useExplicitConfig ? { config: { env: cloudEnv } } : {}),
      })
      const tempFileUrl = tempRes.fileList?.[0]?.tempFileURL || ''
      if (!/^https:\/\//i.test(tempFileUrl)) {
        throw new Error('云存储临时链接获取失败')
      }
      if (abortedRef.current) throw new UploadAbortedError()
      return await productRequest<{
        sheet?: OfficialSheetItem | undefined
        items: OfficialSheetItem[]
      }>(`/matches/${encodeURIComponent(matchId)}/official-sheets/from-url`, {
        method: 'POST',
        data: { tempFileUrl, ...(pageLabel ? { pageLabel } : {}) },
        timeout: 30000,
      })
    } finally {
      void storageClient
        .deleteFile?.({
          fileList: [uploadResult.fileID],
          ...(useExplicitConfig ? { config: { env: cloudEnv } } : {}),
        })
        .catch(() => {})
    }
  }

  const uploadSingleViaDirectMultipart = async (
    filePath: string,
    token: string,
    organizationId: string,
    fileIdx: number,
    fileTotal: number,
    pageLabel: string | undefined,
  ): Promise<{ sheet?: OfficialSheetItem | undefined; items: OfficialSheetItem[] }> => {
    if (abortedRef.current) throw new UploadAbortedError()
    const baseUrl = getApiBaseUrl()
    const url = `${baseUrl}/matches/${encodeURIComponent(matchId)}/official-sheets/direct`
    return await new Promise((resolve, reject) => {
      const task = Taro.uploadFile({
        url,
        filePath,
        name: 'file',
        header: {
          Authorization: `Bearer ${token}`,
          'x-organization-id': organizationId,
        },
        ...(pageLabel ? { formData: { pageLabel } } : {}),
        success: (res) => {
          activeTaskRef.current = null
          try {
            const payload =
              typeof res.data === 'string' ? (JSON.parse(res.data) as Record<string, unknown>) : (res.data as Record<string, unknown>)
            if (res.statusCode >= 200 && res.statusCode < 300 && payload && Array.isArray(payload.items)) {
              resolve(payload as { sheet?: OfficialSheetItem | undefined; items: OfficialSheetItem[] })
              return
            }
            const err = new Error(
              typeof payload?.message === 'string' ? payload.message : `直传失败（HTTP ${res.statusCode}）`,
            ) as Error & { statusCode?: number }
            err.statusCode = res.statusCode
            reject(err)
          } catch {
            reject(new Error(`直传响应异常（HTTP ${res.statusCode}）`))
          }
        },
        fail: (err) => {
          activeTaskRef.current = null
          reject(new Error(String((err as { errMsg?: string })?.errMsg || '直传失败')))
        },
      })
      activeTaskRef.current = task as unknown as AbortableTask
      task.onProgressUpdate?.((res) => {
        if (!mountedRef.current || abortedRef.current) return
        const pct = Math.min(95, Math.max(5, Number(res.progress ?? 0)))
        setUploading({
          fileIndex: fileIdx + 1,
          fileTotal,
          percent: pct,
          label: `正在直传第 ${fileIdx + 1}/${fileTotal} 张（${pct}%）`,
        })
      })
    })
  }

  const uploadSingleViaChunks = async (
    filePath: string,
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
    uploadId: string,
    token: string,
    fileIdx: number,
    fileTotal: number,
    beforeCount: number,
    pageLabel: string | undefined,
  ): Promise<{ sheet?: OfficialSheetItem | undefined; items: OfficialSheetItem[] }> => {
    const buffer = await readOriginalFileBytes(filePath)
    if (abortedRef.current) throw new UploadAbortedError()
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
        if (abortedRef.current) throw new UploadAbortedError()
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
        if (abortedRef.current) throw new UploadAbortedError()
        const percent = Math.min(99, Math.round((doneCount / plan.totalChunks) * 100))
        setUploading({
          fileIndex: fileIdx + 1,
          fileTotal,
          percent,
          label: `正在上传第 ${fileIdx + 1}/${fileTotal} 张原图（${percent}%）`,
        })
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(6, Math.max(1, pending.length)) }, () => worker()),
    )
    if (abortedRef.current) throw new UploadAbortedError()
    setUploading({
      fileIndex: fileIdx + 1,
      fileTotal,
      percent: 100,
      label: `正在保存第 ${fileIdx + 1}/${fileTotal} 张…`,
    })
    try {
      return await productRequest<{
        sheet?: OfficialSheetItem | undefined
        items: OfficialSheetItem[]
      }>(`${base}/uploads/${uploadId}/complete`, {
        method: 'POST',
        data: pageLabel ? { pageLabel } : {},
        timeout: 30000,
      })
    } catch (completeIssue) {
      if (isRetriableSheetError(completeIssue)) {
        const refreshed = await loadList()
        if (refreshed.length > beforeCount) {
          return refreshed[0]
            ? { sheet: refreshed[0], items: refreshed }
            : { items: refreshed }
        }
      }
      throw completeIssue
    }
  }

  const upload = async () => {
    if (guideMode) {
      void Taro.showToast({ title: '本页图片不上传云端，正式比赛可直接上传并识别', icon: 'none' })
      return
    }
    if (busyRef.current || recognizing) return
    const session = readSession()
    const token = session?.accessToken
    if (!token) {
      setError('请先登录后再上传四官表')
      return
    }
    const organizationId =
      session?.user.organizationId ||
      process.env.TARO_APP_ORGANIZATION_ID?.trim() ||
      DEFAULT_ORG_ID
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
    abortedRef.current = false
    setError('')
    try {
      for (let fileIdx = 0; fileIdx < paths.length; fileIdx++) {
        if (abortedRef.current) throw new UploadAbortedError()
        const rawPath = paths[fileIdx]!
        setUploading({
          fileIndex: fileIdx + 1,
          fileTotal: paths.length,
          percent: 0,
          label: `正在准备第 ${fileIdx + 1}/${paths.length} 张原图…`,
        })
        setPendingPreviewUrl(rawPath)
        const previewPathPromise = buildLocalPortraitPreview(rawPath).then((p) => {
          if (mountedRef.current) setPendingPreviewUrl(p)
          return p
        })
        const { path, mimeType } = await resolveUploadableOriginal(rawPath)
        const localPreviewPath = await previewPathPromise
        const uploadId = newOfficialSheetUploadId()
        const beforeCount = itemsCountRef.current + fileIdx
        const pageLabel = `第${itemsCountRef.current + 1}页`
        let completed: { sheet?: OfficialSheetItem | undefined; items: OfficialSheetItem[] } | null = null

        try {
          completed = await uploadSingleViaCloudStorage(
            path,
            mimeType,
            uploadId,
            fileIdx,
            paths.length,
            pageLabel,
          )
        } catch (tier1Error) {
          if (abortedRef.current || tier1Error instanceof UploadAbortedError) throw tier1Error
        }

        if (!completed) {
          try {
            completed = await uploadSingleViaDirectMultipart(
              path,
              token,
              organizationId,
              fileIdx,
              paths.length,
              pageLabel,
            )
          } catch (tier2Error) {
            if (abortedRef.current || tier2Error instanceof UploadAbortedError) throw tier2Error
          }
        }

        if (!completed) {
          completed = await uploadSingleViaChunks(
            path,
            mimeType,
            uploadId,
            token,
            fileIdx,
            paths.length,
            beforeCount,
            pageLabel,
          )
        }

        if (!mountedRef.current) return
        const nextItems = completed.items || []
        if (completed.sheet?.id) {
          localPreviewBySheetId.set(completed.sheet.id, localPreviewPath)
          setSelectedId(completed.sheet.id)
          scheduleOrientationSync(completed.sheet.id, completed.sheet.fileName)
        }
        setPendingPreviewUrl('')
        setItems(nextItems)
      }
      void Taro.showToast({ title: '四官表原图已保存', icon: 'none' })
    } catch (issue) {
      if (!mountedRef.current) return
      if (abortedRef.current || issue instanceof UploadAbortedError) {
        void Taro.showToast({ title: '已取消四官表上传', icon: 'none' })
      } else {
        setError(issue instanceof Error ? issue.message : '四官表上传失败，请检查网络后重试')
      }
    } finally {
      activeTaskRef.current = null
      abortedRef.current = false
      busyRef.current = false
      if (mountedRef.current) {
        setPendingPreviewUrl('')
        setUploading(null)
      }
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

  const sheetStageUrl = (sheet: OfficialSheetItem) =>
    localPreviewBySheetId.get(sheet.id) ||
    resolveMediaUrl(sheet.previewUrl) ||
    resolveMediaUrl(sheet.imageUrl) ||
    ''

  const sheetOriginalUrl = (sheet: OfficialSheetItem) =>
    localPreviewBySheetId.get(sheet.id) ||
    resolveMediaUrl(sheet.imageUrl) ||
    resolveMediaUrl(sheet.previewUrl) ||
    ''

  const previewOriginal = (sheet: OfficialSheetItem) => {
    const urls = items.map(sheetOriginalUrl).filter(Boolean)
    if (!urls.length) return
    const current = sheetOriginalUrl(sheet) || urls[0]!
    void Taro.previewImage({ urls, current })
  }

  const activeIndex = Math.max(0, items.findIndex((i) => i.id === selectedId))
  const activeSheet = items[activeIndex] ?? items[0] ?? null
  const activeUrl = pendingPreviewUrl || (activeSheet ? sheetStageUrl(activeSheet) : '')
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
        <View className="native-official-sheet-card__upload-status">
          <View className="native-official-sheet-card__progress">
            <View
              className="native-official-sheet-card__progress-bar"
              style={`width:${uploading.percent}%;`}
            />
          </View>
          <Button
            className="native-button native-official-sheet-card__cancel"
            onClick={abortUpload}
          >
            取消上传
          </Button>
        </View>
      )}
      {error && <Text className="native-error">{error}</Text>}
      {loading && !items.length && !pendingPreviewUrl && (
        <Text className="native-note">正在读取已传四官表…</Text>
      )}
      {!activeSheet && pendingPreviewUrl && (
        <View className="native-official-sheet-stage">
          <View className="native-official-sheet-stage__preview">
            <Image
              className="native-official-sheet-stage__img"
              src={pendingPreviewUrl}
              mode="aspectFit"
            />
            <Text className="native-official-sheet-stage__zoom">本地原图预览（上传保存中…）</Text>
          </View>
        </View>
      )}
      {activeSheet && (
        <View className="native-official-sheet-stage">
          <View
            className="native-official-sheet-stage__preview"
            onClick={() => previewOriginal(activeSheet)}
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
              {sheetTabLabel(activeSheet.pageLabel, activeIndex)} · {activeSheet.width}×{activeSheet.height} ·{' '}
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
                  {sheetTabLabel(sheet.pageLabel, idx)}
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
