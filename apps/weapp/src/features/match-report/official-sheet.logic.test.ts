import assert from 'node:assert/strict'
import test from 'node:test'
import {
  OFFICIAL_SHEET_CHUNK_BYTES,
  formatOfficialSheetBytes,
  isRetriableSheetError,
  newOfficialSheetUploadId,
  officialSheetChunkPlan,
} from './official-sheet.logic.ts'

test('officialSheetChunkPlan computes exact non-overlapping chunk byte ranges', () => {
  assert.equal(OFFICIAL_SHEET_CHUNK_BYTES, 49_152)
  const plan = officialSheetChunkPlan(OFFICIAL_SHEET_CHUNK_BYTES * 2 + 123)
  assert.equal(plan.chunkBytes, OFFICIAL_SHEET_CHUNK_BYTES)
  assert.equal(plan.totalChunks, 3)
  assert.deepEqual(plan.ranges, [
    { index: 0, offset: 0, length: OFFICIAL_SHEET_CHUNK_BYTES },
    { index: 1, offset: OFFICIAL_SHEET_CHUNK_BYTES, length: OFFICIAL_SHEET_CHUNK_BYTES },
    { index: 2, offset: OFFICIAL_SHEET_CHUNK_BYTES * 2, length: 123 },
  ])
  assert.throws(() => officialSheetChunkPlan(0))
  assert.throws(() => officialSheetChunkPlan(30 * 1024 * 1024))
})

test('formatOfficialSheetBytes and isRetriableSheetError handle sizes and client vs network errors', () => {
  assert.equal(formatOfficialSheetBytes(3.8 * 1024 * 1024), '3.8 MB')
  assert.equal(formatOfficialSheetBytes(512 * 1024), '512 KB')
  assert.equal(isRetriableSheetError({ statusCode: 400 }), false)
  assert.equal(isRetriableSheetError({ statusCode: 403 }), false)
  assert.equal(isRetriableSheetError({ statusCode: 429 }), true)
  assert.equal(isRetriableSheetError({ statusCode: 503 }), true)
  assert.equal(isRetriableSheetError(new Error('timeout')), true)
  assert.match(newOfficialSheetUploadId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})
