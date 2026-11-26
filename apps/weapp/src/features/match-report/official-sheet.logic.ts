export const OFFICIAL_SHEET_CHUNK_BYTES = 49_152
export const OFFICIAL_SHEET_MAX_BYTES = 26_214_400

export function officialSheetChunkPlan(totalBytes: number, chunkBytes = OFFICIAL_SHEET_CHUNK_BYTES) {
  if (!Number.isInteger(totalBytes) || totalBytes < 1 || totalBytes > OFFICIAL_SHEET_MAX_BYTES) {
    throw new Error('四官表原图大小需在 1 B 至 25 MiB 之间')
  }
  const safeChunk = Math.max(1024, Math.min(80_000, Math.trunc(chunkBytes)))
  const totalChunks = Math.ceil(totalBytes / safeChunk)
  const ranges: Array<{ index: number; offset: number; length: number }> = []
  for (let i = 0; i < totalChunks; i++) {
    const offset = i * safeChunk
    ranges.push({
      index: i,
      offset,
      length: Math.min(safeChunk, totalBytes - offset),
    })
  }
  return { chunkBytes: safeChunk, totalChunks, ranges }
}

export function formatOfficialSheetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function isRetriableSheetError(error: unknown): boolean {
  const statusCode =
    error && typeof error === 'object' && 'statusCode' in error
      ? Number((error as { statusCode?: unknown }).statusCode)
      : 0
  if (statusCode >= 400 && statusCode < 500 && statusCode !== 408 && statusCode !== 429) {
    return false
  }
  return true
}

export function newOfficialSheetUploadId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16)
    return (c === 'x' ? n : (n & 3) | 8).toString(16)
  })
}
