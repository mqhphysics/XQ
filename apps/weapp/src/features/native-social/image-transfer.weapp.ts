import { productRequest } from '../product/product.repository'
import { readSession } from '../product/session'
import { nativeImageData, type NativeDraftImage } from './images.weapp'

interface Transfer {
  id: string
  partCharacters: number
  parts: number
  received: number[]
}
const newId = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16)
    return (c === 'x' ? n : (n & 3) | 8).toString(16)
  })

const INLINE_IMAGE_CHARACTERS = 55_000
const UPLOAD_CONCURRENCY = 2
const TRANSFER_TIMEOUT_MS = 15_000
const TRANSFER_RETRY_DELAYS = [600, 1200, 2400] as const

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function isRetriableTransferError(error: unknown): boolean {
  const statusCode =
    error && typeof error === 'object' && 'statusCode' in error
      ? Number((error as { statusCode?: unknown }).statusCode)
      : 0
  if (statusCode >= 400 && statusCode < 500 && statusCode !== 408 && statusCode !== 429) {
    return false
  }
  return true
}

async function putTransferWithRetry<T>(url: string, data: unknown, token: string): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= TRANSFER_RETRY_DELAYS.length; attempt++) {
    if (token !== readSession()?.accessToken) throw new Error('账号已切换，请重新打开页面')
    try {
      return await productRequest<T>(url, {
        method: 'PUT',
        data,
        timeout: TRANSFER_TIMEOUT_MS,
      })
    } catch (error) {
      lastError = error
      const delay = TRANSFER_RETRY_DELAYS[attempt]
      if (delay === undefined || !isRetriableTransferError(error)) throw error
      await sleep(delay)
    }
  }
  throw lastError
}

async function uploadSingleDataUrlChunks(
  content: string,
  token: string,
  transferId: string,
  onSliceUploaded: (deltaCharacters: number) => void,
): Promise<string> {
  const url = `/me/image-transfers/${transferId}`
  const state = await putTransferWithRetry<Transfer>(url, { characters: content.length }, token)
  if (state.partCharacters < 1 || state.partCharacters > 750_000)
    throw new Error('图片上传配置异常，请重试')

  const pending: number[] = []
  let uploadedChars = 0
  for (let part = 0; part < state.parts; part++) {
    const start = part * state.partCharacters
    const end = Math.min(content.length, start + state.partCharacters)
    if (state.received.includes(part)) {
      uploadedChars += end - start
    } else {
      pending.push(part)
    }
  }
  if (uploadedChars > 0) onSliceUploaded(uploadedChars)

  let cursor = 0
  const worker = async () => {
    while (cursor < pending.length) {
      if (token !== readSession()?.accessToken) throw new Error('账号已切换，请重新打开页面')
      const part = pending[cursor++]!
      const start = part * state.partCharacters
      const value = content.slice(start, start + state.partCharacters)
      await putTransferWithRetry(`${url}/parts/${part}`, { content: value }, token)
      onSliceUploaded(value.length)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(UPLOAD_CONCURRENCY, Math.max(1, pending.length)) }, () =>
      worker(),
    ),
  )
  if (token !== readSession()?.accessToken) throw new Error('账号已切换，请重新打开页面')
  return transferId
}

/** Uploads via /me/image-transfers when inline JSON would risk WeChat CloudRun 100 KB limit. */
export async function uploadDataUrlIfNeeded(
  dataUrl: string,
  onProgress: (percent: number) => void = () => {},
  existingId?: string,
): Promise<{ dataUrl?: string; imageUploadId?: string; transferId?: string }> {
  const token = readSession()?.accessToken
  if (!token) throw new Error('请先登录后上传图片')
  if (dataUrl.length <= INLINE_IMAGE_CHARACTERS) {
    onProgress(100)
    return { dataUrl }
  }
  const transferId = existingId || newId()
  let sent = 0
  await uploadSingleDataUrlChunks(dataUrl, token, transferId, (delta) => {
    sent += delta
    onProgress(Math.min(100, Math.round((sent / dataUrl.length) * 100)))
  })
  if (token !== readSession()?.accessToken) throw new Error('账号已切换，请重新打开页面')
  return { imageUploadId: transferId, transferId }
}

/** Small payloads keep the old request; large images resume authenticated, idempotent parts. */
export async function nativeImageSubmission(
  images: NativeDraftImage[],
  progress: (percent: number) => void = () => {},
  allocated: () => void = () => {},
): Promise<{ imageDataUrls?: string[]; imageUploadIds?: string[] }> {
  const token = readSession()?.accessToken
  if (!token) throw new Error('请先登录后上传图片')
  const data = await Promise.all(images.map(nativeImageData))
  if (token !== readSession()?.accessToken) throw new Error('账号已切换，请重新打开页面')
  const characters = data.reduce((total, value) => total + value.length, 0)
  if (characters > 24_000_000) throw new Error('图片合计过大，请减少图片后再发布')
  if (characters <= INLINE_IMAGE_CHARACTERS) return { imageDataUrls: data }
  const ids: string[] = []
  let completed = 0
  for (let i = 0; i < images.length; i++) {
    if (token !== readSession()?.accessToken) throw new Error('账号已切换，请重新打开页面')
    const image = images[i]!,
      content = data[i]!
    if (!image.transferId) {
      image.transferId = newId()
      allocated()
    }
    await uploadSingleDataUrlChunks(content, token, image.transferId, (delta) => {
      completed += delta
      progress(Math.min(100, Math.round((completed / characters) * 100)))
    })
    ids.push(image.transferId)
  }
  if (token !== readSession()?.accessToken) throw new Error('账号已切换，请重新打开页面')
  return { imageUploadIds: ids }
}
