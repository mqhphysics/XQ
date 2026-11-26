import { randomUUID } from 'node:crypto'
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  type OnModuleDestroy,
} from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import type { Response } from 'express'

import { ERROR_CODES } from '@xiaoqiu/contracts'
import { ApiHttpException } from '../common/api-http.exception'
import { getRequestId, type RequestWithId } from '../common/request-context'
import { OfficialSheetService } from '../match-report/official-sheet.service'
import type { OfficialSheetAiStatus } from '../match-report/official-sheet.dto'
import { McpAuthService, type McpAuthContext } from './mcp-auth.service'
import {
  MCP_SERVER_INFO,
  MCP_SERVER_INSTRUCTIONS,
  MCP_TOOLS,
  buildMcpOpenApiDocument,
} from './mcp-tools.schema'
import { McpToolsService } from './mcp-tools.service'

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
])

interface JsonRpcRequest {
  jsonrpc?: unknown
  id?: string | number | null
  method?: unknown
  params?: Record<string, unknown>
}

interface SseClient {
  response: Response
  heartbeat: ReturnType<typeof setInterval>
}

@ApiExcludeController()
@Controller('mcp')
export class McpController implements OnModuleDestroy {
  private readonly sseClients = new Map<string, SseClient>()

  constructor(
    @Inject(McpAuthService) private readonly auth: McpAuthService,
    @Inject(McpToolsService) private readonly tools: McpToolsService,
    @Optional() @Inject(OfficialSheetService) private readonly officialSheets?: OfficialSheetService,
  ) {}

  onModuleDestroy(): void {
    for (const [sessionId, client] of this.sseClients.entries()) {
      clearInterval(client.heartbeat)
      this.sseClients.delete(sessionId)
      if (!client.response.writableEnded) {
        client.response.end()
      }
    }
  }

  @Get()
  async getRoot(@Req() request: RequestWithId, @Res() response: Response) {
    return this.handleGetEndpoint(request, response)
  }

  @Post()
  async postRoot(@Req() request: RequestWithId, @Res() response: Response) {
    return this.handleJsonRpcEndpoint(request, response)
  }

  @Delete()
  async deleteRoot(@Req() request: RequestWithId, @Res() response: Response) {
    return this.handleDeleteSession(request, response)
  }

  @Get('openapi.json')
  async getOpenApiRoot(@Req() request: RequestWithId) {
    await this.auth.authenticate(request)
    const origin = resolveOrigin(request)
    return buildMcpOpenApiDocument(`${origin}/api/mcp`, false)
  }

  @Post('messages')
  async postMessagesRoot(@Req() request: RequestWithId, @Res() response: Response) {
    return this.handleJsonRpcEndpoint(request, response)
  }

  @Post('tools/:toolName')
  @HttpCode(200)
  async callToolRestRoot(
    @Param('toolName') toolName: string,
    @Req() request: RequestWithId,
  ) {
    const auth = await this.auth.authenticate(request)
    return this.tools.executeTool(auth, toolName, request.body ?? {}, getRequestId(request))
  }

  @Get(':token/openapi.json')
  async getOpenApiWithToken(
    @Param('token') token: string,
    @Req() request: RequestWithId,
  ) {
    await this.auth.authenticate(request, token)
    const origin = resolveOrigin(request)
    return buildMcpOpenApiDocument(`${origin}/api/mcp/${encodeURIComponent(token)}`, true)
  }

  @Post(':token/messages')
  async postMessagesWithToken(
    @Param('token') token: string,
    @Req() request: RequestWithId,
    @Res() response: Response,
  ) {
    return this.handleJsonRpcEndpoint(request, response, token)
  }

  @Post(':token/tools/:toolName')
  @HttpCode(200)
  async callToolRestWithToken(
    @Param('token') token: string,
    @Param('toolName') toolName: string,
    @Req() request: RequestWithId,
  ) {
    const auth = await this.auth.authenticate(request, token)
    return this.tools.executeTool(auth, toolName, request.body ?? {}, getRequestId(request))
  }

  @Get('official-sheets')
  async listOfficialSheetsRoot(
    @Req() request: RequestWithId,
    @Query('tournamentId') tournamentId?: string,
    @Query('matchId') matchId?: string,
    @Query('matchCode') matchCode?: string,
    @Query('aiStatus') aiStatus?: string,
    @Query('limit') limit?: string,
  ) {
    const auth = await this.auth.authenticate(request)
    if (!this.officialSheets) throw new ApiHttpException(503, { code: ERROR_CODES.INTERNAL_ERROR, message: '四官表服务不可用' })
    return this.officialSheets.listForAiSession(auth.session, {
      tournamentId,
      matchId,
      matchCode,
      aiStatus,
      limit: limit ? Number(limit) : undefined,
      origin: resolveOrigin(request),
    })
  }

  @Get('official-sheets/:sheetId')
  async getOfficialSheetRoot(
    @Param('sheetId', ParseUUIDPipe) sheetId: string,
    @Query('includeBase64') includeBase64: string | undefined,
    @Req() request: RequestWithId,
  ) {
    const auth = await this.auth.authenticate(request)
    if (!this.officialSheets) throw new ApiHttpException(503, { code: ERROR_CODES.INTERNAL_ERROR, message: '四官表服务不可用' })
    return this.officialSheets.getForAiSession(
      auth.session,
      sheetId,
      includeBase64 === 'true' || includeBase64 === '1',
      resolveOrigin(request),
    )
  }

  @Post('official-sheets/:sheetId/status')
  @HttpCode(200)
  async updateOfficialSheetStatusRoot(
    @Param('sheetId', ParseUUIDPipe) sheetId: string,
    @Body() body: { aiStatus?: OfficialSheetAiStatus; aiNote?: string },
    @Req() request: RequestWithId,
  ) {
    const auth = await this.auth.authenticate(request)
    if (!this.officialSheets) throw new ApiHttpException(503, { code: ERROR_CODES.INTERNAL_ERROR, message: '四官表服务不可用' })
    return this.officialSheets.updateAiStatusForSession(
      auth.session,
      sheetId,
      { aiStatus: body.aiStatus ?? 'PROCESSED', aiNote: body.aiNote },
      getRequestId(request),
      resolveOrigin(request),
    )
  }

  @Get(':token/official-sheets')
  async listOfficialSheetsWithToken(
    @Param('token') token: string,
    @Req() request: RequestWithId,
    @Query('tournamentId') tournamentId?: string,
    @Query('matchId') matchId?: string,
    @Query('matchCode') matchCode?: string,
    @Query('aiStatus') aiStatus?: string,
    @Query('limit') limit?: string,
  ) {
    const auth = await this.auth.authenticate(request, token)
    if (!this.officialSheets) throw new ApiHttpException(503, { code: ERROR_CODES.INTERNAL_ERROR, message: '四官表服务不可用' })
    return this.officialSheets.listForAiSession(auth.session, {
      tournamentId,
      matchId,
      matchCode,
      aiStatus,
      limit: limit ? Number(limit) : undefined,
      origin: resolveOrigin(request),
    })
  }

  @Get(':token/official-sheets/:sheetId')
  async getOfficialSheetWithToken(
    @Param('token') token: string,
    @Param('sheetId', ParseUUIDPipe) sheetId: string,
    @Query('includeBase64') includeBase64: string | undefined,
    @Req() request: RequestWithId,
  ) {
    const auth = await this.auth.authenticate(request, token)
    if (!this.officialSheets) throw new ApiHttpException(503, { code: ERROR_CODES.INTERNAL_ERROR, message: '四官表服务不可用' })
    return this.officialSheets.getForAiSession(
      auth.session,
      sheetId,
      includeBase64 === 'true' || includeBase64 === '1',
      resolveOrigin(request),
    )
  }

  @Post(':token/official-sheets/:sheetId/status')
  @HttpCode(200)
  async updateOfficialSheetStatusWithToken(
    @Param('token') token: string,
    @Param('sheetId', ParseUUIDPipe) sheetId: string,
    @Body() body: { aiStatus?: OfficialSheetAiStatus; aiNote?: string },
    @Req() request: RequestWithId,
  ) {
    const auth = await this.auth.authenticate(request, token)
    if (!this.officialSheets) throw new ApiHttpException(503, { code: ERROR_CODES.INTERNAL_ERROR, message: '四官表服务不可用' })
    return this.officialSheets.updateAiStatusForSession(
      auth.session,
      sheetId,
      { aiStatus: body.aiStatus ?? 'PROCESSED', aiNote: body.aiNote },
      getRequestId(request),
      resolveOrigin(request),
    )
  }

  @Get(':token')
  async getWithToken(
    @Param('token') token: string,
    @Req() request: RequestWithId,
    @Res() response: Response,
  ) {
    return this.handleGetEndpoint(request, response, token)
  }

  @Post(':token')
  async postWithToken(
    @Param('token') token: string,
    @Req() request: RequestWithId,
    @Res() response: Response,
  ) {
    return this.handleJsonRpcEndpoint(request, response, token)
  }

  @Delete(':token')
  async deleteWithToken(
    @Param('token') token: string,
    @Req() request: RequestWithId,
    @Res() response: Response,
  ) {
    return this.handleDeleteSession(request, response, token)
  }

  private async handleGetEndpoint(
    request: RequestWithId,
    response: Response,
    paramToken?: string,
  ) {
    const auth = await this.auth.authenticate(request, paramToken)
    const accept = typeof request.headers.accept === 'string' ? request.headers.accept : ''

    if (accept.includes('text/event-stream')) {
      const sessionId = randomUUID()
      response.status(200)
      response.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      response.setHeader('Cache-Control', 'no-cache, no-transform')
      response.setHeader('Connection', 'keep-alive')
      response.setHeader('X-Accel-Buffering', 'no')
      response.setHeader('Mcp-Session-Id', sessionId)
      response.flushHeaders()

      const endpointPath = paramToken
        ? `/api/mcp/${encodeURIComponent(paramToken)}/messages?sessionId=${encodeURIComponent(sessionId)}`
        : `/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`

      response.write(`event: endpoint\ndata: ${endpointPath}\n\n`)

      const heartbeat = setInterval(() => {
        if (!response.writableEnded) {
          response.write(': keepalive\n\n')
        }
      }, 20_000)
      heartbeat.unref()

      this.sseClients.set(sessionId, { response, heartbeat })
      request.on('close', () => {
        const existing = this.sseClients.get(sessionId)
        if (existing) {
          clearInterval(existing.heartbeat)
          this.sseClients.delete(sessionId)
        }
      })
      return
    }

    const origin = resolveOrigin(request)
    const base = paramToken ? `${origin}/api/mcp/${encodeURIComponent(paramToken)}` : `${origin}/api/mcp`
    response.status(200).json({
      server: MCP_SERVER_INFO,
      status: 'ready',
      operator: auth.session.user.displayName,
      organizationId: auth.session.organizationId,
      endpoints: {
        mcpStreamableHttp: base,
        openApiSpec: `${base}/openapi.json`,
        restToolBase: `${base}/tools/{toolName}`,
      },
      tools: MCP_TOOLS.map((t) => ({ name: t.name, title: t.title })),
    })
  }

  private async handleDeleteSession(
    request: RequestWithId,
    response: Response,
    paramToken?: string,
  ) {
    await this.auth.authenticate(request, paramToken)
    const sessionId = readSessionId(request)
    if (sessionId) {
      const client = this.sseClients.get(sessionId)
      if (client) {
        clearInterval(client.heartbeat)
        this.sseClients.delete(sessionId)
        if (!client.response.writableEnded) client.response.end()
      }
    }
    response.status(204).send()
  }

  private async handleJsonRpcEndpoint(
    request: RequestWithId,
    response: Response,
    paramToken?: string,
  ) {
    const auth = await this.auth.authenticate(request, paramToken)
    const body = request.body as unknown

    if (!body || typeof body !== 'object') {
      response.status(400).json(jsonRpcError(null, -32600, '无效的 JSON-RPC 请求体'))
      return
    }

    const sessionId = readSessionId(request)
    const sseClient = sessionId ? this.sseClients.get(sessionId) : undefined

    if (Array.isArray(body)) {
      if (!body.length) {
        response.status(400).json(jsonRpcError(null, -32600, '空的 JSON-RPC 批处理请求'))
        return
      }
      const replies: unknown[] = []
      for (const item of body) {
        const reply = await this.dispatchRpcMessage(auth, item, request, response)
        if (reply !== null) replies.push(reply)
      }
      if (!replies.length) {
        response.status(202).send()
        return
      }
      if (sseClient && !sseClient.response.writableEnded) {
        sseClient.response.write(`event: message\ndata: ${JSON.stringify(replies)}\n\n`)
        response.status(202).send()
        return
      }
      response.status(200).json(replies)
      return
    }

    const reply = await this.dispatchRpcMessage(auth, body, request, response)
    if (reply === null) {
      response.status(202).send()
      return
    }
    if (sseClient && !sseClient.response.writableEnded) {
      sseClient.response.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`)
      response.status(202).send()
      return
    }
    response.status(200).json(reply)
  }

  private async dispatchRpcMessage(
    auth: McpAuthContext,
    raw: unknown,
    request: RequestWithId,
    response: Response,
  ): Promise<Record<string, unknown> | null> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return jsonRpcError(null, -32600, '无效的 JSON-RPC 消息对象')
    }

    const msg = raw as JsonRpcRequest
    const hasId = Object.hasOwn(msg, 'id') && msg.id !== undefined
    const id = hasId ? (msg.id ?? null) : null
    const method = typeof msg.method === 'string' ? msg.method : ''

    if (!method) {
      return jsonRpcError(id, -32600, '缺少 JSON-RPC method 字段')
    }

    if (!hasId || method.startsWith('notifications/')) {
      return null
    }

    const params =
      msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
        ? msg.params
        : {}

    switch (method) {
      case 'initialize': {
        const requestedVersion =
          typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
          ? requestedVersion
          : '2025-03-26'
        const sessionId = readSessionId(request) ?? randomUUID()
        response.setHeader('Mcp-Session-Id', sessionId)
        return jsonRpcResult(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: MCP_SERVER_INFO,
          instructions: MCP_SERVER_INSTRUCTIONS,
        })
      }

      case 'ping':
      case 'logging/setLevel':
        return jsonRpcResult(id, {})

      case 'tools/list':
        return jsonRpcResult(id, { tools: MCP_TOOLS })

      case 'resources/list':
        return jsonRpcResult(id, { resources: [] })

      case 'prompts/list':
        return jsonRpcResult(id, { prompts: [] })

      case 'tools/call': {
        const toolName = typeof params.name === 'string' ? params.name : ''
        if (!toolName) {
          return jsonRpcError(id, -32602, '缺少 tools/call 的工具名称 name')
        }
        try {
          const result = await this.tools.executeTool(
            auth,
            toolName,
            params.arguments ?? {},
            getRequestId(request),
          )
          const content: Array<Record<string, unknown>> = [
            { type: 'text', text: result.markdown },
          ]
          for (const image of result.images ?? []) {
            content.push({ type: 'image', data: image.data, mimeType: image.mimeType })
          }
          const structuredContent = result.images
            ? { ...result, images: result.images.map(({ data: _data, ...rest }) => rest) }
            : result
          return jsonRpcResult(id, {
            content,
            structuredContent,
            isError: false,
          })
        } catch (error) {
          const message = extractErrorMessage(error)
          return jsonRpcResult(id, {
            content: [{ type: 'text', text: `❌ 操作未完成：${message}` }],
            isError: true,
          })
        }
      }

      default:
        return jsonRpcError(id, -32601, `不支持的方法：${method}`)
    }
  }
}

function readSessionId(request: RequestWithId): string | undefined {
  const header = request.headers['mcp-session-id']
  if (typeof header === 'string' && header.trim()) return header.trim()
  const query = request.query?.sessionId
  if (typeof query === 'string' && query.trim()) return query.trim()
  return undefined
}

function resolveOrigin(request: RequestWithId): string {
  const hostHeader = request.headers['x-forwarded-host'] ?? request.headers.host
  const host =
    typeof hostHeader === 'string' && hostHeader.trim()
      ? hostHeader.split(',')[0]!.trim()
      : '127.0.0.1:3001'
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

function jsonRpcResult(id: string | number | null, result: Record<string, unknown>) {
  return {
    jsonrpc: '2.0',
    id,
    result,
  }
}

function jsonRpcError(id: string | number | null, code: number, message: string) {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  }
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof ApiHttpException) {
    const body = error.getResponse() as { message?: unknown } | string
    if (typeof body === 'object' && body !== null && typeof body.message === 'string') {
      return body.message
    }
    return error.message
  }
  if (error instanceof Error) return error.message
  return '执行失败，请检查输入参数后重试'
}
