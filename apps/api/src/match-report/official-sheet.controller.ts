import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { Response } from 'express'

import { AuthService } from '../auth/auth.service'
import { AuthorizeInApplicationService } from '../auth/application-authorization'
import { getRequestId, type RequestWithId } from '../common/request-context'
import { parseVariantWidth, resizeMedia } from '../media/media-variant'
import {
  BeginOfficialSheetUploadDto,
  CompleteOfficialSheetUploadDto,
  ImportOfficialSheetFromUrlDto,
  MAX_OFFICIAL_SHEET_BYTES,
  OfficialSheetAiJobDto,
  OfficialSheetChunkAckDto,
  OfficialSheetChunkDto,
  OfficialSheetCompleteResponseDto,
  OfficialSheetItemDto,
  OfficialSheetListResponseDto,
  OfficialSheetUploadSessionDto,
  StartOfficialSheetRecognitionDto,
  UpdateOfficialSheetAiStatusDto,
} from './official-sheet.dto'
import { OfficialSheetAiService } from './official-sheet-ai.service'
import { OfficialSheetService } from './official-sheet.service'

@ApiTags('official-sheets')
@ApiBearerAuth()
@Controller('matches/:matchId/official-sheets')
@AuthorizeInApplicationService()
export class MatchOfficialSheetsController {
  constructor(
    @Inject(OfficialSheetService) private readonly sheets: OfficialSheetService,
    @Inject(OfficialSheetAiService) private readonly sheetAi: OfficialSheetAiService,
  ) {}

  @Get()
  @ApiOkResponse({ type: OfficialSheetListResponseDto })
  @ApiOperation({ summary: '读取本场比赛已上传的四官表原图列表' })
  list(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
  ) {
    return this.sheets.listForMatch(authorization, matchId)
  }

  @Put('uploads/:uploadId')
  @ApiBody({ type: BeginOfficialSheetUploadDto })
  @ApiOkResponse({ type: OfficialSheetUploadSessionDto })
  @ApiOperation({ summary: '初始化或恢复四官表原图分片上传会话' })
  begin(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
    @Body() body: BeginOfficialSheetUploadDto,
  ) {
    return this.sheets.beginUpload(authorization, matchId, uploadId, body)
  }

  @Put('uploads/:uploadId/chunks/:index')
  @ApiBody({ type: OfficialSheetChunkDto })
  @ApiOkResponse({ type: OfficialSheetChunkAckDto })
  @ApiOperation({ summary: '幂等上传单个四官表原图分片' })
  chunk(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
    @Param('index', ParseIntPipe) index: number,
    @Body() body: OfficialSheetChunkDto,
  ) {
    return this.sheets.uploadChunk(authorization, matchId, uploadId, index, body.dataBase64)
  }

  @Post('uploads/:uploadId/complete')
  @HttpCode(200)
  @ApiBody({ type: CompleteOfficialSheetUploadDto })
  @ApiOkResponse({ type: OfficialSheetCompleteResponseDto })
  @ApiOperation({ summary: '校验合并分片并按原图尺寸保真保存四官表' })
  complete(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
    @Body() body: CompleteOfficialSheetUploadDto,
    @Req() request: RequestWithId,
  ) {
    return this.sheets.completeUpload(
      authorization,
      matchId,
      uploadId,
      body.pageLabel,
      getRequestId(request),
    )
  }

  @Post('from-url')
  @HttpCode(200)
  @ApiBody({ type: ImportOfficialSheetFromUrlDto })
  @ApiOkResponse({ type: OfficialSheetCompleteResponseDto })
  @ApiOperation({ summary: '从微信云存储临时链接高速拉取并保存四官表原图' })
  importFromUrl(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Body() body: ImportOfficialSheetFromUrlDto,
    @Req() request: RequestWithId,
  ) {
    return this.sheets.importFromCloudUrl(authorization, matchId, body, getRequestId(request))
  }

  @Post('direct')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_OFFICIAL_SHEET_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOkResponse({ type: OfficialSheetCompleteResponseDto })
  @ApiOperation({ summary: '单次二进制表单直传四官表原图' })
  directUpload(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @UploadedFile() file: { buffer?: Buffer } | undefined,
    @Body() body: CompleteOfficialSheetUploadDto,
    @Req() request: RequestWithId,
  ) {
    return this.sheets.uploadDirectBuffer(
      authorization,
      matchId,
      file?.buffer,
      body?.pageLabel,
      getRequestId(request),
    )
  }

  @Delete(':sheetId')
  @ApiOkResponse({ type: OfficialSheetListResponseDto })
  @ApiOperation({ summary: '删除已上传的四官表原图记录' })
  remove(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Param('sheetId', ParseUUIDPipe) sheetId: string,
    @Req() request: RequestWithId,
  ) {
    return this.sheets.deleteSheet(authorization, matchId, sheetId, getRequestId(request))
  }

  @Post('recognize')
  @HttpCode(202)
  @ApiBody({ type: StartOfficialSheetRecognitionDto })
  @ApiOkResponse({ type: OfficialSheetAiJobDto })
  @ApiOperation({ summary: '提交本场四官表原图至 DeepSeek AI 异步识别' })
  recognize(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Body() body: StartOfficialSheetRecognitionDto,
    @Req() request: RequestWithId,
  ) {
    return this.sheetAi.startRecognition(authorization, matchId, body, getRequestId(request))
  }

  @Get('recognition-jobs/:jobId')
  @ApiOkResponse({ type: OfficialSheetAiJobDto })
  @ApiOperation({ summary: '轮询四官表 AI 识别任务状态与结构化结果' })
  recognitionJob(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.sheetAi.getJob(authorization, matchId, jobId)
  }

  @Post('recognition-jobs/:jobId/defer')
  @HttpCode(200)
  @ApiOkResponse({ type: OfficialSheetAiJobDto })
  @ApiOperation({ summary: '将四官表 AI 识别转为后台完成并通过站内信通知' })
  deferRecognitionJob(
    @Headers('authorization') authorization: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.sheetAi.deferJob(authorization, matchId, jobId)
  }
}

@ApiTags('official-sheets')
@Controller('media/official-sheets')
export class OfficialSheetMediaController {
  constructor(@Inject(OfficialSheetService) private readonly sheets: OfficialSheetService) {}

  @Get(':sheetId/:fileName')
  @ApiOperation({ summary: '读取四官表原图（无 ?w= 参数时返回 100% 原始文件）' })
  async media(
    @Param('sheetId') sheetId: string,
    @Param('fileName') fileName: string,
    @Query('w') width: string | undefined,
    @Res() response: Response,
  ) {
    const requestedWidth = parseVariantWidth(width)
    const file = await this.sheets.readMediaFile(sheetId, fileName, requestedWidth)
    const variant =
      requestedWidth && !(file.fromPreview && requestedWidth >= 960)
        ? await resizeMedia(file.body, file.mimeType, requestedWidth)
        : file
    response.setHeader('Cache-Control', 'private, max-age=600')
    response.setHeader('X-Xiaoqiu-Media-Guard', '1')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.type(variant.mimeType).send(variant.body)
  }
}

@ApiTags('official-sheets')
@ApiBearerAuth()
@Controller('official-sheets')
@AuthorizeInApplicationService()
export class OfficialSheetsAiController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(OfficialSheetService) private readonly sheets: OfficialSheetService,
  ) {}

  @Get()
  @ApiOperation({ summary: '供管理员及外部 AI 客户端检索待处理或历史四官表原图' })
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-mcp-token') mcpToken: string | undefined,
    @Query('tournamentId') tournamentId: string | undefined,
    @Query('matchId') matchId: string | undefined,
    @Query('matchCode') matchCode: string | undefined,
    @Query('aiStatus') aiStatus: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() request: RequestWithId,
  ) {
    const authHeader = resolveAiAuthHeader(authorization, mcpToken, request)
    const session = await this.auth.requireSession(authHeader)
    return this.sheets.listForAiSession(session, {
      tournamentId,
      matchId,
      matchCode,
      aiStatus,
      limit: limit ? Number(limit) : undefined,
      origin: resolveRequestOrigin(request),
    })
  }

  @Get(':sheetId')
  @ApiOperation({ summary: '按四官表 ID 获取比赛上下文及原图数据（支持 includeBase64=true）' })
  async detail(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-mcp-token') mcpToken: string | undefined,
    @Param('sheetId', ParseUUIDPipe) sheetId: string,
    @Query('includeBase64') includeBase64: string | undefined,
    @Req() request: RequestWithId,
  ) {
    const authHeader = resolveAiAuthHeader(authorization, mcpToken, request)
    const session = await this.auth.requireSession(authHeader)
    return this.sheets.getForAiSession(
      session,
      sheetId,
      includeBase64 === 'true' || includeBase64 === '1',
      resolveRequestOrigin(request),
    )
  }

  @Post(':sheetId/status')
  @HttpCode(200)
  @ApiBody({ type: UpdateOfficialSheetAiStatusDto })
  @ApiOkResponse({ type: OfficialSheetItemDto })
  @ApiOperation({ summary: '更新四官表 AI 识别处理状态与备注' })
  async updateStatus(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-mcp-token') mcpToken: string | undefined,
    @Param('sheetId', ParseUUIDPipe) sheetId: string,
    @Body() body: UpdateOfficialSheetAiStatusDto,
    @Req() request: RequestWithId,
  ) {
    const authHeader = resolveAiAuthHeader(authorization, mcpToken, request)
    const session = await this.auth.requireSession(authHeader)
    return this.sheets.updateAiStatusForSession(
      session,
      sheetId,
      body,
      getRequestId(request),
      resolveRequestOrigin(request),
    )
  }
}

export function resolveAiAuthHeader(
  authorization: string | undefined,
  mcpToken: string | undefined,
  request: RequestWithId,
): string | undefined {
  if (authorization?.trim()) return authorization
  if (mcpToken?.trim()) return `Bearer ${mcpToken.trim()}`
  const q = request.query?.token ?? request.query?.access_token
  if (typeof q === 'string' && q.trim()) return `Bearer ${q.trim()}`
  return undefined
}

export function resolveRequestOrigin(request: RequestWithId): string {
  const hostHeader = request.headers['x-forwarded-host'] ?? request.headers.host
  const host =
    typeof hostHeader === 'string' && hostHeader.trim()
      ? hostHeader.split(',')[0]!.trim()
      : '127.0.0.1:3000'
  const hostname = host.split(':')[0]?.toLowerCase() ?? ''
  const cfVisitor = request.headers['cf-visitor']
  const cfHttps = typeof cfVisitor === 'string' && cfVisitor.toLowerCase().includes('"https"')
  const trustedHttpsHost =
    hostname.endsWith('.trycloudflare.com') ||
    hostname.endsWith('.tcloudbase.com') ||
    hostname.endsWith('.pages.dev')
  const protoHeader = request.headers['x-forwarded-proto']
  const proto =
    cfHttps || trustedHttpsHost
      ? 'https'
      : typeof protoHeader === 'string' && protoHeader.trim()
        ? protoHeader.split(',')[0]!.trim()
        : request.protocol || 'http'
  return `${proto}://${host}`
}
