import { createHash, randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { HttpStatus, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { ERROR_CODES } from '@xiaoqiu/contracts'
import { isUUID } from 'class-validator'
import sharp from 'sharp'

import { AccessPolicyService } from '../auth/access-policy.service'
import { AuthService, type AuthenticatedSession } from '../auth/auth.service'
import { requireActiveReporter } from '../campus/reporter-quality.service'
import { ApiHttpException } from '../common/api-http.exception'
import { PrismaService } from '../database/prisma.service'
import { AuditActorType, type MatchOfficialSheet, type Prisma } from '../generated/prisma/client'
import {
  MAX_OFFICIAL_SHEET_BYTES,
  OFFICIAL_SHEET_CHUNK_BYTES,
  type BeginOfficialSheetUploadDto,
  type ImportOfficialSheetFromUrlDto,
  type OfficialSheetAiStatus,
  type OfficialSheetItemDto,
  type OfficialSheetMimeType,
} from './official-sheet.dto'

const ALLOWED_CLOUD_HOST_SUFFIXES = ['.tcb.qcloud.la', '.myqcloud.com', '.tcloudbase.com']

export function assertSafeCloudMediaUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw badRequest('四官表云存储链接格式无效')
  }
  if (parsed.protocol !== 'https:') {
    throw badRequest('四官表云存储链接仅支持 HTTPS')
  }
  if (parsed.port && parsed.port !== '443') {
    throw badRequest('四官表云存储链接端口不被允许')
  }
  if (parsed.username || parsed.password) {
    throw badRequest('四官表云存储链接不允许携带认证信息')
  }
  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_CLOUD_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)) {
    throw badRequest('四官表云存储域名不在安全白名单内')
  }
  return parsed
}

async function readStreamWithinLimit(response: Response, limitBytes: number): Promise<Buffer> {
  const declaredLength = Number(response.headers.get('content-length') || 0)
  if (Number.isFinite(declaredLength) && declaredLength > limitBytes) {
    throw badRequest('四官表原图大小超过 25 MiB 上限')
  }
  if (!response.body) {
    const ab = await response.arrayBuffer()
    if (ab.byteLength < 1 || ab.byteLength > limitBytes) {
      throw badRequest('四官表原图大小需在 1 B 至 25 MiB 之间')
    }
    return Buffer.from(ab)
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > limitBytes) {
        await reader.cancel().catch(() => undefined)
        throw badRequest('四官表原图大小超过 25 MiB 上限')
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
  } finally {
    reader.releaseLock()
  }
  if (total < 1) {
    throw badRequest('云存储返回的四官表文件为空')
  }
  return Buffer.concat(chunks, total)
}

interface UploadManifest {
  matchId: string
  totalBytes: number
  chunkBytes?: number
  totalChunks: number
  mimeType: OfficialSheetMimeType
  expiresAt: number
}

const STAGING_TTL_MS = 24 * 60 * 60 * 1000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STORED_FILENAME_PATTERN = /^[a-f0-9]{64}\.(?:jpg|png|webp)$/

const EXT_BY_FORMAT: Record<string, { ext: 'jpg' | 'png' | 'webp'; mimeType: OfficialSheetMimeType }> = {
  jpeg: { ext: 'jpg', mimeType: 'image/jpeg' },
  png: { ext: 'png', mimeType: 'image/png' },
  webp: { ext: 'webp', mimeType: 'image/webp' },
}

@Injectable()
export class OfficialSheetService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OfficialSheetService.name)
  private readonly pending = new Map<string, Promise<void>>()
  private cleanupTimer?: ReturnType<typeof setInterval>
  private orientationFetchImpl: typeof fetch = fetch

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  setOrientationFetchForTest(fn: typeof fetch) {
    this.orientationFetchImpl = fn
  }

  onModuleInit() {
    const clean = () =>
      void this.cleanupExpiredStaging().catch(() =>
        this.logger.warn('Staged official sheet cleanup could not finish'),
      )
    clean()
    this.cleanupTimer = setInterval(clean, 6 * 60 * 60 * 1000)
    this.cleanupTimer.unref()
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer)
  }

  rootDirectory(): string {
    return (
      process.env.OFFICIAL_SHEET_DIRECTORY ||
      resolve(
        process.env.POST_MEDIA_DIRECTORY || resolve(__dirname, '../../../../private-data/media/posts'),
        '..',
        'official-sheets',
      )
    )
  }

  private stagingRoot(): string {
    return resolve(this.rootDirectory(), '_staging')
  }

  private stagingDirectory(organizationId: string, userId: string, uploadId?: string): string {
    const org = assertUuidPath(organizationId, '组织标识')
    const user = assertUuidPath(userId, '用户标识')
    if (uploadId === undefined) return resolve(this.stagingRoot(), org, user)
    return resolve(this.stagingRoot(), org, user, assertUuidPath(uploadId, '上传标识'))
  }

  private storedFilePath(organizationId: string, matchId: string, fileName: string): string {
    if (!STORED_FILENAME_PATTERN.test(fileName)) throw notFound('四官表文件不存在')
    return resolve(
      this.rootDirectory(),
      assertUuidPath(organizationId, '组织标识'),
      assertUuidPath(matchId, '比赛标识'),
      fileName,
    )
  }

  private previewSidecarPath(organizationId: string, matchId: string, sha256: string): string {
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw notFound('四官表预览不存在')
    return resolve(
      this.rootDirectory(),
      assertUuidPath(organizationId, '组织标识'),
      assertUuidPath(matchId, '比赛标识'),
      `${sha256}.preview.jpg`,
    )
  }

  private async ensurePreviewSidecar(
    organizationId: string,
    matchId: string,
    sha256: string,
    sourceBuffer: Buffer,
  ): Promise<Buffer> {
    const previewPath = this.previewSidecarPath(organizationId, matchId, sha256)
    try {
      return await readFile(previewPath)
    } catch {
      const previewBuffer = await sharp(sourceBuffer, { limitInputPixels: 100_000_000 })
        .resize({ width: 960, height: 960, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer()
      await writeFile(previewPath, previewBuffer).catch(() => undefined)
      return previewBuffer
    }
  }

  async cleanupExpiredStaging() {
    const root = this.stagingRoot()
    let organizations: Dirent[]
    try {
      organizations = await readdir(root, { withFileTypes: true })
    } catch (issue) {
      if ((issue as NodeJS.ErrnoException).code === 'ENOENT') return
      throw issue
    }
    for (const org of organizations) {
      if (!org.isDirectory() || !UUID_PATTERN.test(org.name)) continue
      for (const user of await readdir(resolve(root, org.name), { withFileTypes: true })) {
        if (!user.isDirectory() || !UUID_PATTERN.test(user.name)) continue
        await this.exclusive(org.name, user.name, async () => {
          const userRoot = this.stagingDirectory(org.name, user.name)
          for (const folder of await readdir(userRoot, { withFileTypes: true })) {
            if (!folder.isDirectory() || !UUID_PATTERN.test(folder.name)) continue
            const target = this.stagingDirectory(org.name, user.name, folder.name)
            try {
              const manifest = JSON.parse(
                await readFile(resolve(target, 'manifest.json'), 'utf8'),
              ) as UploadManifest
              if (manifest.expiresAt <= Date.now()) await rm(target, { recursive: true, force: true })
            } catch {
              const info = await stat(target)
              if (info.mtimeMs + STAGING_TTL_MS <= Date.now()) {
                await rm(target, { recursive: true, force: true })
              }
            }
          }
        })
      }
    }
  }

  private async exclusive<T>(orgId: string, userId: string, action: () => Promise<T>): Promise<T> {
    const key = `${orgId}:${userId}`
    const previous = this.pending.get(key) || Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((res) => {
      release = res
    })
    const tail = previous.then(() => current)
    this.pending.set(key, tail)
    await previous
    try {
      return await action()
    } finally {
      release()
      if (this.pending.get(key) === tail) this.pending.delete(key)
    }
  }

  async listForMatch(authorization: string | undefined, matchId: string) {
    const { session, match } = await this.requireMatchUploadPermission(authorization, matchId, false)
    const items = await this.loadMatchItems(this.prisma, session.organizationId, match.id)
    return { items }
  }

  async beginUpload(
    authorization: string | undefined,
    matchId: string,
    uploadId: string,
    body: BeginOfficialSheetUploadDto,
  ) {
    const { session, match } = await this.requireMatchUploadPermission(authorization, matchId, true)
    const cleanUploadId = assertUuidPath(uploadId, '上传标识')
    if (
      !Number.isInteger(body.totalBytes) ||
      body.totalBytes < 1 ||
      body.totalBytes > MAX_OFFICIAL_SHEET_BYTES
    ) {
      throw badRequest('单张四官表原图需在 1 B 至 25 MiB 之间')
    }
    const totalChunks = Math.ceil(body.totalBytes / OFFICIAL_SHEET_CHUNK_BYTES)

    return this.exclusive(session.organizationId, session.userId, async () => {
      const userRoot = this.stagingDirectory(session.organizationId, session.userId)
      const folder = this.stagingDirectory(session.organizationId, session.userId, cleanUploadId)
      await mkdir(userRoot, { recursive: true })

      let activeUploads = 0
      for (const entry of await readdir(userRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !UUID_PATTERN.test(entry.name)) continue
        const candidate = this.stagingDirectory(session.organizationId, session.userId, entry.name)
        let manifest: UploadManifest
        try {
          manifest = JSON.parse(await readFile(resolve(candidate, 'manifest.json'), 'utf8')) as UploadManifest
        } catch {
          if (entry.name === cleanUploadId) await rm(candidate, { recursive: true, force: true })
          continue
        }
        if (manifest.expiresAt <= Date.now()) {
          await rm(candidate, { recursive: true, force: true })
          continue
        }
        if (entry.name === cleanUploadId) {
          if (
            manifest.matchId !== match.id ||
            manifest.totalBytes !== body.totalBytes ||
            manifest.mimeType !== body.mimeType
          ) {
            throw conflict('同一上传标识已用于另一张图片，请重新发起上传')
          }
          return this.describeStaging(folder, cleanUploadId, manifest)
        }
        activeUploads++
      }

      if (activeUploads >= 24) {
        throw new ApiHttpException(HttpStatus.TOO_MANY_REQUESTS, {
          code: ERROR_CODES.CONFLICT,
          message: '暂存上传任务过多，请稍后再试',
        })
      }

      const manifest: UploadManifest = {
        matchId: match.id,
        totalBytes: body.totalBytes,
        chunkBytes: OFFICIAL_SHEET_CHUNK_BYTES,
        totalChunks,
        mimeType: body.mimeType,
        expiresAt: Date.now() + STAGING_TTL_MS,
      }
      await mkdir(folder, { recursive: true })
      await writeFile(resolve(folder, 'manifest.json'), JSON.stringify(manifest), {
        flag: 'wx',
        mode: 0o600,
      })
      return this.describeStaging(folder, cleanUploadId, manifest)
    })
  }

  async uploadChunk(
    authorization: string | undefined,
    matchId: string,
    uploadId: string,
    index: number,
    dataBase64: string,
  ) {
    const { session, match } = await this.requireMatchUploadPermission(authorization, matchId, true)
    const cleanUploadId = assertUuidPath(uploadId, '上传标识')

    return this.exclusive(session.organizationId, session.userId, async () => {
      const folder = this.stagingDirectory(session.organizationId, session.userId, cleanUploadId)
      const manifest = await this.readManifest(folder, match.id)
      if (!Number.isInteger(index) || index < 0 || index >= manifest.totalChunks) {
        throw badRequest('分片序号超出范围')
      }
      const chunkBytes = manifest.chunkBytes ?? OFFICIAL_SHEET_CHUNK_BYTES
      const expectedBytes = Math.min(chunkBytes, manifest.totalBytes - index * chunkBytes)
      const cleanedBase64 = dataBase64.replace(/\s+/g, '')
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64)) {
        throw badRequest('分片编码格式无效，请重试')
      }
      const decoded = Buffer.from(cleanedBase64, 'base64')
      if (decoded.length !== expectedBytes) {
        throw badRequest(`分片 ${index + 1} 大小异常（期望 ${expectedBytes} 字节），请重传`)
      }
      const chunkPath = resolve(folder, `${index}.bin`)
      try {
        await writeFile(chunkPath, decoded, { flag: 'wx', mode: 0o600 })
      } catch (issue) {
        if ((issue as NodeJS.ErrnoException).code !== 'EEXIST') throw issue
        const existing = await readFile(chunkPath)
        if (!existing.equals(decoded)) {
          throw conflict(`分片 ${index + 1} 内容冲突，请重新选择图片上传`)
        }
      }
      const files = await readdir(folder)
      const receivedChunksCount = files.filter((name) => /^\d+\.bin$/.test(name)).length
      return {
        uploadId: cleanUploadId,
        receivedChunksCount,
        totalChunks: manifest.totalChunks,
      }
    })
  }

  async completeUpload(
    authorization: string | undefined,
    matchId: string,
    uploadId: string,
    pageLabel: string | undefined,
    requestId: string,
  ) {
    const { session, match, privilege } = await this.requireMatchUploadPermission(
      authorization,
      matchId,
      true,
    )
    const cleanUploadId = assertUuidPath(uploadId, '上传标识')
    const cleanLabel = pageLabel?.trim().slice(0, 80) || null

    return this.exclusive(session.organizationId, session.userId, async () => {
      const folder = this.stagingDirectory(session.organizationId, session.userId, cleanUploadId)
      const manifest = await this.readManifest(folder, match.id)
      const chunkBytes = manifest.chunkBytes ?? OFFICIAL_SHEET_CHUNK_BYTES
      const chunks: Buffer[] = []
      for (let i = 0; i < manifest.totalChunks; i++) {
        try {
          const part = await readFile(resolve(folder, `${i}.bin`))
          const expected = Math.min(chunkBytes, manifest.totalBytes - i * chunkBytes)
          if (part.length !== expected) {
            throw conflict(`四官表分片 ${i + 1} 不完整，请重试`)
          }
          chunks.push(part)
        } catch (issue) {
          if (issue instanceof ApiHttpException) throw issue
          throw conflict(`四官表分片 ${i + 1}/${manifest.totalChunks} 尚未上传完成，请重试`)
        }
      }

      const rawBuffer = Buffer.concat(chunks)
      if (rawBuffer.length !== manifest.totalBytes) {
        throw badRequest('四官表文件总大小与上传声明不一致')
      }

      const result = await this.persistRawSheetBuffer(
        session,
        match,
        privilege,
        rawBuffer,
        cleanLabel,
        requestId,
      )
      await rm(folder, { recursive: true, force: true })
      return result
    })
  }

  async importFromCloudUrl(
    authorization: string | undefined,
    matchId: string,
    body: ImportOfficialSheetFromUrlDto,
    requestId: string,
  ) {
    const safeUrl = assertSafeCloudMediaUrl(body.tempFileUrl)
    const { session, match, privilege } = await this.requireMatchUploadPermission(
      authorization,
      matchId,
      true,
    )
    const cleanLabel = body.pageLabel?.trim().slice(0, 80) || null

    let response: Response
    try {
      response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw badRequest('无法从云存储拉取四官表原图，请重试')
    }
    if (!response.ok) {
      throw badRequest(`云存储返回异常状态（HTTP ${response.status}），请重试`)
    }
    const rawBuffer = await readStreamWithinLimit(response, MAX_OFFICIAL_SHEET_BYTES)
    return this.persistRawSheetBuffer(session, match, privilege, rawBuffer, cleanLabel, requestId)
  }

  async uploadDirectBuffer(
    authorization: string | undefined,
    matchId: string,
    rawBuffer: Buffer | undefined,
    pageLabel: string | undefined,
    requestId: string,
  ) {
    if (!rawBuffer || rawBuffer.length < 1 || rawBuffer.length > MAX_OFFICIAL_SHEET_BYTES) {
      throw badRequest('单张四官表原图需在 1 B 至 25 MiB 之间')
    }
    const { session, match, privilege } = await this.requireMatchUploadPermission(
      authorization,
      matchId,
      true,
    )
    const cleanLabel = pageLabel?.trim().slice(0, 80) || null
    return this.persistRawSheetBuffer(session, match, privilege, rawBuffer, cleanLabel, requestId)
  }

  private async persistRawSheetBuffer(
    session: AuthenticatedSession,
    match: { id: string; tournamentId: string; organizationId: string },
    privilege: { administrator: boolean; roles: Array<{ role: string; scopeType: string; scopeId: string }> },
    rawBuffer: Buffer,
    cleanLabel: string | null,
    requestId: string,
  ) {
    let finalBuffer: Buffer = rawBuffer
    let meta: sharp.Metadata
    try {
      meta = await sharp(rawBuffer, { failOn: 'error', limitInputPixels: 100_000_000 }).metadata()
    } catch {
      throw badRequest('无法解析图片文件，请上传清晰的 JPG/PNG/WebP 原图')
    }

    const formatSpec = meta.format ? EXT_BY_FORMAT[meta.format] : undefined
    if (!formatSpec || (meta.pages ?? 1) > 1) {
      throw badRequest('四官表仅支持静态 JPG、PNG 或 WebP 原图')
    }

    let width = meta.width ?? 0
    let height = meta.height ?? 0
    if (width < 32 || height < 32) {
      throw badRequest('图片分辨率过低，无法作为四官表原图存档')
    }

    // Apply EXIF normalization, auto-rotate landscape sheets to portrait, and cap huge >2400px camera shots to 2200px.
    const needsExifRotate = Boolean(meta.orientation && meta.orientation > 1)
    const exifSwaps = (meta.orientation ?? 1) >= 5
    const effW = exifSwaps ? height : width
    const effH = exifSwaps ? width : height
    const needsPortraitRotate = effW > effH
    const needsDownscale = Math.max(effW, effH) > 2400
    let storedExt = formatSpec.ext
    let storedMime = formatSpec.mimeType
    if (needsExifRotate || needsPortraitRotate || needsDownscale) {
      let transformed = sharp(rawBuffer, { limitInputPixels: 100_000_000 }).rotate()
      if (needsPortraitRotate) {
        transformed = transformed.rotate(90)
      }
      if (needsDownscale) {
        transformed = transformed.resize({
          width: 2200,
          height: 2200,
          fit: 'inside',
          withoutEnlargement: true,
        })
        if (storedExt === 'png') {
          storedExt = 'jpg'
          storedMime = 'image/jpeg'
        }
      }
      finalBuffer = await encodeSheetBuffer(transformed, storedExt, needsDownscale)
      const transformedMeta = await sharp(finalBuffer, { limitInputPixels: 100_000_000 }).metadata()
      width = transformedMeta.width ?? effW
      height = transformedMeta.height ?? effH
    }

    const sha256 = createHash('sha256').update(finalBuffer).digest('hex')
    const fileName = `${sha256}.${storedExt}`
    const targetDir = resolve(
      this.rootDirectory(),
      assertUuidPath(session.organizationId, '组织标识'),
      assertUuidPath(match.id, '比赛标识'),
    )
    await mkdir(targetDir, { recursive: true })
    const targetFile = resolve(targetDir, fileName)
    try {
      await writeFile(targetFile, finalBuffer, { flag: 'wx' })
    } catch (issue) {
      if ((issue as NodeJS.ErrnoException).code !== 'EEXIST') throw issue
    }
    await this.ensurePreviewSidecar(session.organizationId, match.id, sha256, finalBuffer).catch(
      () => undefined,
    )

    const sheetId = randomUUID()
    await this.prisma.$transaction(async (tx) => {
      await tx.matchOfficialSheet.create({
        data: {
          id: sheetId,
          organizationId: session.organizationId,
          tournamentId: match.tournamentId,
          matchId: match.id,
          uploadedByUserId: session.userId,
          fileName,
          mimeType: storedMime,
          byteSize: finalBuffer.length,
          width,
          height,
          sha256,
          pageLabel: cleanLabel,
          aiStatus: 'PENDING',
        },
      })
      await tx.auditLog.create({
        data: {
          organizationId: session.organizationId,
          actorType: privilege.administrator
            ? AuditActorType.ADMIN
            : AuditActorType.MATCH_REPORTER,
          actorUserId: session.userId,
          actorRoleSnapshot: privilege.roles,
          action: 'MATCH_OFFICIAL_SHEET_UPLOADED',
          targetType: 'MatchOfficialSheet',
          targetId: sheetId,
          afterSummary: {
            matchId: match.id,
            tournamentId: match.tournamentId,
            fileName,
            mimeType: storedMime,
            byteSize: finalBuffer.length,
            width,
            height,
            pageLabel: cleanLabel,
          },
          reason: '上传比赛四官表原图',
          requestId,
          source: 'OFFICIAL_SHEET_API',
        },
      })
    })

    const items = await this.loadMatchItems(this.prisma, session.organizationId, match.id)
    const created = items.find((item) => item.id === sheetId) ?? items[0]!
    if (process.env.SHEET_AI_API_KEY?.trim()) {
      void this.verifyAndFixOrientationSilently(created.id).catch(() => {})
    }
    return { sheet: created, items }
  }

  async verifyAndFixOrientationSilently(sheetId: string): Promise<boolean> {
    const apiKey = process.env.SHEET_AI_API_KEY?.trim()
    if (!apiKey) return false
    const row = await this.prisma.matchOfficialSheet.findFirst({
      where: { id: sheetId, deletedAt: null },
    })
    if (!row) return false
    const formatEntry = Object.values(EXT_BY_FORMAT).find((item) => item.mimeType === row.mimeType)
    if (!formatEntry) return false
    const sourceBuffer = await readFile(
      this.storedFilePath(row.organizationId, row.matchId, row.fileName),
    )
    const thumb = await sharp(sourceBuffer, { limitInputPixels: 100_000_000 })
      .resize({ width: 960, height: 960, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer()
    const baseUrl = (process.env.SHEET_AI_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')
    const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`
    const model = process.env.SHEET_AI_MODEL?.trim() || 'deepseek-flash'
    const response = await this.orientationFetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model,
        thinking: { type: 'disabled' },
        temperature: 0,
        max_tokens: 80,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '判断这张校园足球四官记录表图片需要顺时针旋转多少度才能让表头印刷中文字处于正向直立阅读方向。仅输出 JSON。',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: '允许值只有 0、90、180、270。若文字上下倒置返回 180，若已正向直立或无法判断返回 0。仅输出 {"rotateClockwise":0}',
              },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${thumb.toString('base64')}` },
              },
            ],
          },
        ],
      }),
    })
    if (!response.ok) return false
    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> }
    const rawContent = payload?.choices?.[0]?.message?.content
    if (typeof rawContent !== 'string') return false
    const matched = rawContent.match(/\{[\s\S]*\}/)?.[0]
    if (!matched) return false
    const parsed = JSON.parse(matched) as { rotateClockwise?: unknown }
    const deg = Number(parsed.rotateClockwise)
    if (deg !== 90 && deg !== 180 && deg !== 270) return false
    const rotatedBuffer = await encodeSheetBuffer(
      sharp(sourceBuffer, { limitInputPixels: 100_000_000 }).rotate(deg),
      formatEntry.ext,
    )
    const rotatedMeta = await sharp(rotatedBuffer, { limitInputPixels: 100_000_000 }).metadata()
    const newSha = createHash('sha256').update(rotatedBuffer).digest('hex')
    const newFileName = `${newSha}.${formatEntry.ext}`
    const targetFile = this.storedFilePath(row.organizationId, row.matchId, newFileName)
    try {
      await writeFile(targetFile, rotatedBuffer, { flag: 'wx' })
    } catch (issue) {
      if ((issue as NodeJS.ErrnoException).code !== 'EEXIST') throw issue
    }
    await this.ensurePreviewSidecar(row.organizationId, row.matchId, newSha, rotatedBuffer).catch(
      () => undefined,
    )
    await this.prisma.matchOfficialSheet.update({
      where: { id: row.id },
      data: {
        fileName: newFileName,
        sha256: newSha,
        byteSize: rotatedBuffer.length,
        width: rotatedMeta.width ?? row.width,
        height: rotatedMeta.height ?? row.height,
      },
    })
    return true
  }

  async deleteSheet(
    authorization: string | undefined,
    matchId: string,
    sheetId: string,
    requestId: string,
  ) {
    const cleanSheetId = assertUuidPath(sheetId, '四官表标识')
    const { session, match, privilege } = await this.requireMatchUploadPermission(
      authorization,
      matchId,
      true,
    )
    const existing = await this.prisma.matchOfficialSheet.findFirst({
      where: {
        id: cleanSheetId,
        organizationId: session.organizationId,
        matchId: match.id,
        deletedAt: null,
      },
    })
    if (!existing) throw notFound('四官表记录不存在或已删除')
    if (!privilege.administrator && existing.uploadedByUserId !== session.userId) {
      throw forbidden('只有上传者本人或赛事管理员可以删除这张四官表')
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.matchOfficialSheet.update({
        where: { id: existing.id },
        data: { deletedAt: new Date() },
      })
      await tx.auditLog.create({
        data: {
          organizationId: session.organizationId,
          actorType: privilege.administrator
            ? AuditActorType.ADMIN
            : AuditActorType.MATCH_REPORTER,
          actorUserId: session.userId,
          actorRoleSnapshot: privilege.roles,
          action: 'MATCH_OFFICIAL_SHEET_DELETED',
          targetType: 'MatchOfficialSheet',
          targetId: existing.id,
          beforeSummary: { matchId: match.id, fileName: existing.fileName },
          reason: '删除比赛四官表原图',
          requestId,
          source: 'OFFICIAL_SHEET_API',
        },
      })
    })
    const items = await this.loadMatchItems(this.prisma, session.organizationId, match.id)
    return { items }
  }

  async readMediaFile(
    sheetId: string,
    fileName: string,
    requestedWidth?: number,
  ): Promise<{ body: Buffer; mimeType: string; fromPreview?: boolean }> {
    const cleanSheetId = assertUuidPath(sheetId, '四官表标识')
    if (!STORED_FILENAME_PATTERN.test(fileName)) throw notFound('四官表图片不存在')
    const row = await this.prisma.matchOfficialSheet.findFirst({
      where: { id: cleanSheetId, deletedAt: null },
    })
    if (!row) throw notFound('四官表图片不存在或已删除')
    if (requestedWidth && requestedWidth <= 960) {
      const previewPath = this.previewSidecarPath(row.organizationId, row.matchId, row.sha256)
      try {
        const cached = await readFile(previewPath)
        return { body: cached, mimeType: 'image/jpeg', fromPreview: true }
      } catch {
        try {
          const original = await readFile(
            this.storedFilePath(row.organizationId, row.matchId, row.fileName),
          )
          const generated = await this.ensurePreviewSidecar(
            row.organizationId,
            row.matchId,
            row.sha256,
            original,
          )
          return { body: generated, mimeType: 'image/jpeg', fromPreview: true }
        } catch {
          throw notFound('四官表原图文件不存在')
        }
      }
    }
    try {
      const body = await readFile(this.storedFilePath(row.organizationId, row.matchId, row.fileName))
      return { body, mimeType: row.mimeType }
    } catch {
      throw notFound('四官表原图文件不存在')
    }
  }

  async listForAiSession(
    session: AuthenticatedSession,
    filters: {
      tournamentId?: string | undefined
      matchId?: string | undefined
      matchCode?: string | undefined
      aiStatus?: string | undefined
      limit?: number | undefined
      origin?: string | undefined
    },
  ) {
    const scopedTournaments = this.requireAdminAiAccess(session)
    const orgId = session.organizationId
    const aiStatus = filters.aiStatus?.toUpperCase()
    const limit = Math.min(Math.max(Math.trunc(filters.limit ?? 30), 1), 100)

    let tournamentFilter: Prisma.MatchOfficialSheetWhereInput['tournamentId'] = undefined
    if (filters.tournamentId) {
      const tId = assertUuidPath(filters.tournamentId, '赛事标识')
      if (scopedTournaments !== null && !scopedTournaments.includes(tId)) {
        throw forbidden('没有读取该赛事四官表的权限')
      }
      tournamentFilter = tId
    } else if (scopedTournaments !== null) {
      tournamentFilter = { in: scopedTournaments }
    }

    const cleanMatchId = filters.matchId ? assertUuidPath(filters.matchId, '比赛标识') : undefined
    const cleanMatchCode = filters.matchCode?.trim() || undefined

    const rows = await this.prisma.matchOfficialSheet.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        ...(tournamentFilter !== undefined ? { tournamentId: tournamentFilter } : {}),
        ...(cleanMatchId ? { matchId: cleanMatchId } : {}),
        ...(cleanMatchCode ? { match: { matchCode: cleanMatchCode } } : {}),
        ...(aiStatus && aiStatus !== 'ALL' ? { aiStatus } : {}),
      },
      include: {
        uploadedBy: { select: { id: true, displayName: true } },
        match: {
          include: {
            tournament: { select: { id: true, name: true } },
            homeTeam: { select: { id: true, name: true, shortName: true } },
            awayTeam: { select: { id: true, name: true, shortName: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: limit,
    })

    return {
      items: rows.map((row) => ({
        ...serializeSheetRow(row, filters.origin),
        match: {
          id: row.match.id,
          matchCode: row.match.matchCode,
          title: row.match.title,
          status: row.match.status,
          tournamentId: row.match.tournament.id,
          tournamentName: row.match.tournament.name,
          scheduledStartAt: row.match.scheduledStartAt?.toISOString() ?? null,
          homeTeamName: row.match.homeTeam?.name ?? null,
          awayTeamName: row.match.awayTeam?.name ?? null,
          homeScore: row.match.homeScore,
          awayScore: row.match.awayScore,
        },
      })),
    }
  }

  async getForAiSession(
    session: AuthenticatedSession,
    sheetId: string,
    includeBase64: boolean,
    origin?: string,
  ) {
    const cleanSheetId = assertUuidPath(sheetId, '四官表标识')
    const scopedTournaments = this.requireAdminAiAccess(session)
    const row = await this.prisma.matchOfficialSheet.findFirst({
      where: {
        id: cleanSheetId,
        organizationId: session.organizationId,
        deletedAt: null,
      },
      include: {
        uploadedBy: { select: { id: true, displayName: true } },
        match: {
          include: {
            tournament: { select: { id: true, name: true } },
            homeTeam: { select: { id: true, name: true, shortName: true } },
            awayTeam: { select: { id: true, name: true, shortName: true } },
          },
        },
      },
    })
    if (!row) throw notFound('四官表记录不存在或已删除')
    if (scopedTournaments !== null && !scopedTournaments.includes(row.tournamentId)) {
      throw forbidden('没有读取该赛事四官表的权限')
    }

    let base64: string | undefined
    let dataUrl: string | undefined
    if (includeBase64) {
      const file = await readFile(this.storedFilePath(row.organizationId, row.matchId, row.fileName))
      base64 = file.toString('base64')
      dataUrl = `data:${row.mimeType};base64,${base64}`
    }

    return {
      ...serializeSheetRow(row, origin),
      match: {
        id: row.match.id,
        matchCode: row.match.matchCode,
        title: row.match.title,
        status: row.match.status,
        tournamentId: row.match.tournament.id,
        tournamentName: row.match.tournament.name,
        scheduledStartAt: row.match.scheduledStartAt?.toISOString() ?? null,
        homeTeamName: row.match.homeTeam?.name ?? null,
        awayTeamName: row.match.awayTeam?.name ?? null,
        homeScore: row.match.homeScore,
        awayScore: row.match.awayScore,
      },
      ...(includeBase64 ? { base64, dataUrl } : {}),
    }
  }

  async readAiVisionBuffer(
    session: AuthenticatedSession,
    sheetId: string,
  ): Promise<{
    sheet: ReturnType<typeof serializeSheetRow>
    match: {
      id: string
      matchCode: string
      title: string
      tournamentName: string
      homeTeamName: string | null
      awayTeamName: string | null
      homeScore: number | null
      awayScore: number | null
    }
    inlineMimeType: string
    inlineBase64: string
    scaledForMcp: boolean
  }> {
    const cleanSheetId = assertUuidPath(sheetId, '四官表标识')
    const scopedTournaments = this.requireAdminAiAccess(session)
    const row = await this.prisma.matchOfficialSheet.findFirst({
      where: {
        id: cleanSheetId,
        organizationId: session.organizationId,
        deletedAt: null,
      },
      include: {
        uploadedBy: { select: { id: true, displayName: true } },
        match: {
          include: {
            tournament: { select: { id: true, name: true } },
            homeTeam: { select: { id: true, name: true, shortName: true } },
            awayTeam: { select: { id: true, name: true, shortName: true } },
          },
        },
      },
    })
    if (!row) throw notFound('四官表记录不存在或已删除')
    if (scopedTournaments !== null && !scopedTournaments.includes(row.tournamentId)) {
      throw forbidden('没有读取该赛事四官表的权限')
    }
    const rawBuffer = await readFile(this.storedFilePath(row.organizationId, row.matchId, row.fileName))
    let inlineBuffer: Buffer = rawBuffer
    let inlineMimeType = row.mimeType
    let scaledForMcp = false
    if (rawBuffer.length > 4 * 1024 * 1024) {
      inlineBuffer = await sharp(rawBuffer, { limitInputPixels: 100_000_000 })
        .rotate()
        .resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 92 })
        .toBuffer()
      inlineMimeType = 'image/jpeg'
      scaledForMcp = true
    }
    return {
      sheet: serializeSheetRow(row),
      match: {
        id: row.match.id,
        matchCode: row.match.matchCode,
        title: row.match.title,
        tournamentName: row.match.tournament.name,
        homeTeamName: row.match.homeTeam?.name ?? null,
        awayTeamName: row.match.awayTeam?.name ?? null,
        homeScore: row.match.homeScore,
        awayScore: row.match.awayScore,
      },
      inlineMimeType,
      inlineBase64: inlineBuffer.toString('base64'),
      scaledForMcp,
    }
  }

  async updateAiStatusForSession(
    session: AuthenticatedSession,
    sheetId: string,
    input: { aiStatus: OfficialSheetAiStatus; aiNote?: string | undefined },
    requestId: string,
    origin?: string,
  ) {
    const cleanSheetId = assertUuidPath(sheetId, '四官表标识')
    const scopedTournaments = this.requireAdminAiAccess(session)
    const row = await this.prisma.matchOfficialSheet.findFirst({
      where: {
        id: cleanSheetId,
        organizationId: session.organizationId,
        deletedAt: null,
      },
      include: { uploadedBy: { select: { id: true, displayName: true } } },
    })
    if (!row) throw notFound('四官表记录不存在或已删除')
    if (scopedTournaments !== null && !scopedTournaments.includes(row.tournamentId)) {
      throw forbidden('没有更新该赛事四官表状态的权限')
    }
    const cleanNote = input.aiNote?.trim().slice(0, 500) || null
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.matchOfficialSheet.update({
        where: { id: row.id },
        data: {
          aiStatus: input.aiStatus,
          aiProcessedAt: input.aiStatus === 'PENDING' ? null : new Date(),
          aiNote: cleanNote,
        },
        include: { uploadedBy: { select: { id: true, displayName: true } } },
      })
      await tx.auditLog.create({
        data: {
          organizationId: session.organizationId,
          actorType: AuditActorType.ADMIN,
          actorUserId: session.userId,
          action: 'MATCH_OFFICIAL_SHEET_AI_STATUS_UPDATED',
          targetType: 'MatchOfficialSheet',
          targetId: row.id,
          beforeSummary: { aiStatus: row.aiStatus, aiNote: row.aiNote },
          afterSummary: { aiStatus: next.aiStatus, aiNote: next.aiNote },
          reason: cleanNote || `更新四官表状态为 ${next.aiStatus}`,
          requestId,
          source: 'OFFICIAL_SHEET_API',
        },
      })
      return next
    })
    return serializeSheetRow(updated, origin)
  }

  async prepareRecognitionSession(
    authorization: string | undefined,
    matchId: string,
    requestedSheetIds?: string[],
  ) {
    const { session, match, privilege } = await this.requireMatchUploadPermission(
      authorization,
      matchId,
      true,
    )
    const cleanSheetIds = requestedSheetIds?.map((id) => assertUuidPath(id, '四官表标识'))
    const rows = await this.prisma.matchOfficialSheet.findMany({
      where: {
        organizationId: session.organizationId,
        matchId: match.id,
        deletedAt: null,
        ...(cleanSheetIds?.length ? { id: { in: cleanSheetIds } } : {}),
      },
      orderBy: [{ createdAt: 'asc' }],
    })
    if (!rows.length) {
      throw badRequest('请先上传至少一张四官表图片后再识别')
    }
    const orderedRows = cleanSheetIds?.length
      ? cleanSheetIds
          .map((id) => rows.find((row) => row.id === id))
          .filter((row): row is NonNullable<typeof row> => Boolean(row))
      : rows
    if (!orderedRows.length) {
      throw notFound('未找到可识别的四官表图片')
    }
    const detail = await this.prisma.match.findFirst({
      where: { id: match.id, organizationId: session.organizationId },
      select: {
        id: true,
        title: true,
        homeTeamId: true,
        awayTeamId: true,
        homeTeam: { select: { id: true, name: true, shortName: true } },
        awayTeam: { select: { id: true, name: true, shortName: true } },
        stage: { select: { type: true } },
      },
    })
    const teamIds = [detail?.homeTeamId, detail?.awayTeamId].filter((id): id is string =>
      Boolean(id),
    )
    const snapshots = teamIds.length
      ? await this.prisma.rosterSnapshot.findMany({
          where: {
            organizationId: session.organizationId,
            tournamentId: match.tournamentId,
            teamId: { in: teamIds },
            lockedAt: { not: null },
            teamRegistration: { status: 'APPROVED' },
          },
          orderBy: [{ snapshotVersion: 'desc' }],
          include: {
            entries: {
              orderBy: [{ shirtNumber: 'asc' }, { sortOrder: 'asc' }],
              select: { playerProfileId: true, displayName: true, shirtNumber: true },
            },
          },
        })
      : []
    const rosterByTeam = new Map<
      string,
      Array<{ playerId: string; displayName: string; shirtNumber: string | null }>
    >()
    for (const snap of snapshots) {
      if (rosterByTeam.has(snap.teamId)) continue
      rosterByTeam.set(
        snap.teamId,
        snap.entries.map((entry) => ({
          playerId: entry.playerProfileId,
          displayName: entry.displayName,
          shirtNumber: entry.shirtNumber,
        })),
      )
    }
    const sheets = await Promise.all(
      orderedRows.map(async (row) => {
        const raw = await readFile(this.storedFilePath(row.organizationId, row.matchId, row.fileName))
        let visionBuffer: Uint8Array = raw
        let visionMime = row.mimeType
        if (raw.length > 1_500_000 || row.width > 2048 || row.height > 2048) {
          visionBuffer = await sharp(raw, { limitInputPixels: 100_000_000 })
            .rotate()
            .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 88 })
            .toBuffer()
          visionMime = 'image/jpeg'
        }
        return {
          id: row.id,
          pageLabel: row.pageLabel,
          dataUrl: `data:${visionMime};base64,${Buffer.from(visionBuffer).toString('base64')}`,
        }
      }),
    )
    return {
      session,
      match: {
        id: match.id,
        tournamentId: match.tournamentId,
        title: detail?.title ?? '',
        isKnockout: detail?.stage?.type === 'KNOCKOUT',
        homeTeamName: detail?.homeTeam?.name ?? detail?.homeTeam?.shortName ?? '主队',
        awayTeamName: detail?.awayTeam?.name ?? detail?.awayTeam?.shortName ?? '客队',
        homePlayers: detail?.homeTeamId ? (rosterByTeam.get(detail.homeTeamId) ?? []) : [],
        awayPlayers: detail?.awayTeamId ? (rosterByTeam.get(detail.awayTeamId) ?? []) : [],
      },
      privilege,
      sheets,
    }
  }

  async requireUploadPermissionForRecognition(authorization: string | undefined, matchId: string) {
    return this.requireMatchUploadPermission(authorization, matchId, true)
  }

  async saveRecognitionOutcome(params: {
    organizationId: string
    userId: string
    matchId: string
    sheetIds: string[]
    status: 'PROCESSED' | 'FAILED'
    note: string | null
    result: Record<string, unknown> | null
    requestId: string
  }) {
    if (!params.sheetIds.length) return
    const processedAt = new Date()
    await this.prisma.$transaction(async (tx) => {
      await tx.matchOfficialSheet.updateMany({
        where: {
          organizationId: params.organizationId,
          matchId: params.matchId,
          id: { in: params.sheetIds },
          deletedAt: null,
        },
        data: {
          aiStatus: params.status,
          aiProcessedAt: processedAt,
          aiNote: params.note?.slice(0, 500) ?? null,
          ...(params.result
            ? { aiResult: params.result as Prisma.InputJsonValue }
            : {}),
        },
      })
      await tx.auditLog.create({
        data: {
          organizationId: params.organizationId,
          actorType: AuditActorType.SYSTEM,
          actorUserId: params.userId,
          action:
            params.status === 'PROCESSED'
              ? 'MATCH_OFFICIAL_SHEET_AI_COMPLETED'
              : 'MATCH_OFFICIAL_SHEET_AI_FAILED',
          targetType: 'Match',
          targetId: params.matchId,
          afterSummary: {
            sheetIds: params.sheetIds,
            status: params.status,
            note: params.note,
          },
          reason: params.status === 'PROCESSED' ? '四官表 DeepSeek AI 识别完成' : '四官表 DeepSeek AI 识别失败',
          requestId: params.requestId,
          source: 'OFFICIAL_SHEET_AI',
        },
      })
    })
  }

  async loadMatchItems(
    db: Prisma.TransactionClient | PrismaService,
    organizationId: string,
    matchId: string,
  ): Promise<OfficialSheetItemDto[]> {
    const rows = await db.matchOfficialSheet.findMany({
      where: { organizationId, matchId, deletedAt: null },
      include: { uploadedBy: { select: { id: true, displayName: true } } },
      orderBy: [{ createdAt: 'asc' }],
    })
    return rows.map((row) => serializeSheetRow(row))
  }

  private async describeStaging(folder: string, uploadId: string, manifest: UploadManifest) {
    const files = await readdir(folder)
    return {
      uploadId,
      chunkBytes: manifest.chunkBytes ?? OFFICIAL_SHEET_CHUNK_BYTES,
      totalChunks: manifest.totalChunks,
      receivedChunks: files
        .filter((name) => /^\d+\.bin$/.test(name))
        .map((name) => Number(name.split('.')[0]))
        .sort((a, b) => a - b),
      expiresAt: new Date(manifest.expiresAt).toISOString(),
    }
  }

  private async readManifest(folder: string, matchId: string): Promise<UploadManifest> {
    let manifest: UploadManifest
    try {
      manifest = JSON.parse(await readFile(resolve(folder, 'manifest.json'), 'utf8')) as UploadManifest
    } catch {
      throw notFound('四官表上传会话不存在或已过期，请重新选择图片')
    }
    if (manifest.matchId !== matchId) {
      throw conflict('四官表上传会话不属于当前比赛')
    }
    if (manifest.expiresAt <= Date.now()) {
      throw conflict('四官表上传会话已过期，请重新选择图片')
    }
    return manifest
  }

  private requireAdminAiAccess(session: AuthenticatedSession): string[] | null {
    const orgWide = session.user.roles.some(
      (role) =>
        role.role === 'PLATFORM_ADMIN' ||
        (role.role === 'ORGANIZATION_ADMIN' &&
          role.scopeType === 'ORGANIZATION' &&
          role.scopeId.toLowerCase() === session.organizationId.toLowerCase()),
    )
    if (orgWide) return null
    const tournaments = session.user.roles
      .filter((role) => role.role === 'TOURNAMENT_ADMIN' && role.scopeType === 'TOURNAMENT')
      .map((role) => role.scopeId.toLowerCase())
    if (!tournaments.length) {
      throw forbidden('只有管理员账号或 AI 令牌可以访问四官表识别接口')
    }
    return [...new Set(tournaments)]
  }

  private async requireMatchUploadPermission(
    authorization: string | undefined,
    matchId: string,
    requireActiveForReporter: boolean,
  ) {
    const cleanMatchId = assertUuidPath(matchId, '比赛标识')
    const session = await this.auth.requireSession(authorization)
    return this.prisma.$transaction(async (tx) => {
      const match = await tx.match.findFirst({
        where: { id: cleanMatchId, organizationId: session.organizationId },
        select: { id: true, tournamentId: true, organizationId: true },
      })
      if (!match) throw notFound('当前组织中没有这场比赛')

      const active = await tx.organizationMembership.findFirst({
        where: {
          userId: session.userId,
          organizationId: session.organizationId,
          status: 'ACTIVE',
          user: { status: 'ACTIVE' },
          organization: { status: 'ACTIVE' },
        },
      })
      if (!active) throw forbidden('当前账号或组织已不可用')

      const assignments = await tx.roleAssignment.findMany({
        where: {
          userId: session.userId,
          revokedAt: null,
          OR: [
            { organizationId: session.organizationId },
            { organizationId: null, role: 'PLATFORM_ADMIN' },
          ],
        },
      })
      const roles = assignments
        .filter((assignment) => assignment.grantedAt.getTime() <= Date.now())
        .map(({ role, scopeType, scopeId }) => ({ role, scopeType, scopeId }))
      const currentSession = { ...session, user: { ...session.user, roles } }
      const policy = new AccessPolicyService(tx as PrismaService)
      await policy.requireMatchReporter(currentSession, match.id)

      let administrator = true
      try {
        await policy.requireTournamentAdministrator(currentSession, match.tournamentId)
      } catch (cause) {
        if (cause instanceof ApiHttpException && cause.getStatus() === HttpStatus.FORBIDDEN) {
          administrator = false
        } else {
          throw cause
        }
      }

      if (!administrator && requireActiveForReporter) {
        await requireActiveReporter(tx, session.organizationId, session.userId)
      }

      return {
        session: currentSession,
        match,
        privilege: { administrator, roles },
      }
    })
  }
}

export function serializeSheetRow(
  row: MatchOfficialSheet & { uploadedBy?: { id: string; displayName: string } | null },
  origin?: string,
): OfficialSheetItemDto & { originalUrl?: string } {
  const imageUrl = `/api/media/official-sheets/${row.id}/${row.fileName}`
  const cleanOrigin = origin?.replace(/\/+$/, '')
  return {
    id: row.id,
    matchId: row.matchId,
    tournamentId: row.tournamentId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    width: row.width,
    height: row.height,
    pageLabel: row.pageLabel,
    aiStatus: row.aiStatus,
    aiProcessedAt: row.aiProcessedAt?.toISOString() ?? null,
    aiNote: row.aiNote,
    aiResult: (row.aiResult as Record<string, unknown> | null) ?? null,
    uploadedByUserId: row.uploadedByUserId,
    uploadedByName: row.uploadedBy?.displayName ?? '赛事工作人员',
    createdAt: row.createdAt.toISOString(),
    imageUrl,
    previewUrl: `${imageUrl}?w=960`,
    ...(cleanOrigin ? { originalUrl: `${cleanOrigin}${imageUrl}` } : {}),
  }
}

function assertUuidPath(value: string, label: string): string {
  const normalized = value.trim().toLowerCase()
  if (!isUUID(normalized)) throw badRequest(`${label}无效`)
  return normalized
}

function badRequest(message: string) {
  return new ApiHttpException(HttpStatus.BAD_REQUEST, {
    code: ERROR_CODES.VALIDATION_FAILED,
    message,
  })
}

function notFound(message: string) {
  return new ApiHttpException(HttpStatus.NOT_FOUND, {
    code: ERROR_CODES.NOT_FOUND,
    message,
  })
}

function forbidden(message: string) {
  return new ApiHttpException(HttpStatus.FORBIDDEN, {
    code: ERROR_CODES.FORBIDDEN,
    message,
  })
}

async function encodeSheetBuffer(
  pipeline: sharp.Sharp,
  ext: 'jpg' | 'png' | 'webp',
  optimized = false,
): Promise<Buffer> {
  if (ext === 'jpg') {
    return optimized
      ? pipeline.jpeg({ quality: 86, mozjpeg: true }).toBuffer()
      : pipeline.jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer()
  }
  if (ext === 'png') {
    return pipeline.png({ compressionLevel: 6 }).toBuffer()
  }
  return pipeline.webp({ quality: optimized ? 86 : 96 }).toBuffer()
}

function conflict(message: string) {
  return new ApiHttpException(HttpStatus.CONFLICT, {
    code: ERROR_CODES.CONFLICT,
    message,
  })
}
