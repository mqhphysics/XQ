/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node container, no build dependencies. */
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const path = require('node:path')
const { Transform } = require('node:stream')
const zlib = require('node:zlib')

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const REQUEST_HEADERS = new Set([
  'authorization',
  'content-type',
  'x-organization-id',
  'idempotency-key',
  'if-none-match',
  'if-modified-since',
  'x-request-id',
  'x-request-source',
  'range',
])
const RESPONSE_HEADERS = new Set([
  'content-type',
  'etag',
  'cache-control',
  'last-modified',
  'retry-after',
  'x-request-id',
  'content-range',
  'accept-ranges',
  'content-disposition',
])
const MAX_REQUEST_BYTES = 24 * 1024 * 1024
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024

function origin(value, { allowCustomPort = false } = {}) {
  const url = new URL(value)
  const portNumber = url.port ? Number(url.port) : 443
  const validPort =
    Number.isInteger(portNumber) &&
    portNumber >= 1 &&
    portNumber <= 65535 &&
    (allowCustomPort || !url.port || url.port === '443')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['/', '/api', '/api/'].includes(url.pathname) ||
    !validPort
  )
    throw new Error('Invalid HTTPS upstream origin')
  return url.origin
}

function loadCustomCa(environment) {
  let pem
  if (environment.XIAOQIU_ORIGIN_CA_B64 && environment.XIAOQIU_ORIGIN_CA_B64.trim()) {
    pem = Buffer.from(environment.XIAOQIU_ORIGIN_CA_B64.trim(), 'base64').toString('utf8')
  } else if (environment.XIAOQIU_ORIGIN_CA_FILE && environment.XIAOQIU_ORIGIN_CA_FILE.trim()) {
    pem = fs.readFileSync(environment.XIAOQIU_ORIGIN_CA_FILE.trim(), 'utf8')
  } else {
    const defaultCaPath = path.join(__dirname, 'origin-ca.crt')
    if (fs.existsSync(defaultCaPath)) {
      pem = fs.readFileSync(defaultCaPath, 'utf8')
    } else {
      return undefined
    }
  }
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error('Invalid origin CA certificate')
  }
  return pem
}

function extractClientIp(headers) {
  const forwarded = headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const first = forwarded.split(',')[0].trim()
    if (net.isIP(first) > 0) return first
  }
  const realIp = headers['x-real-ip']
  if (typeof realIp === 'string' && realIp.trim()) {
    const candidate = realIp.trim()
    if (net.isIP(candidate) > 0) return candidate
  }
  return undefined
}

function selectHeaders(input, allowed) {
  return Object.fromEntries(
    Object.entries(input).filter(
      ([key, value]) =>
        allowed.has(key.toLowerCase()) &&
        typeof value === 'string' &&
        !/[\r\n]/.test(value) &&
        value.length <= 8192,
    ),
  )
}

function limiter(maximum) {
  let size = 0
  return new Transform({
    transform(chunk, encoding, done) {
      size += chunk.length
      done(size > maximum ? new Error('Payload too large') : null, chunk)
    },
  })
}

function createProxyServer({ environment = process.env, request = https.request, agent } = {}) {
  // Invalid configuration fails before the server becomes healthy.
  const upstreamOrigin = origin(environment.XIAOQIU_API_ORIGIN, { allowCustomPort: true })
  const publicOrigin = environment.XIAOQIU_PUBLIC_ORIGIN
    ? origin(environment.XIAOQIU_PUBLIC_ORIGIN)
    : ''
  const publicHost = publicOrigin ? new URL(publicOrigin).host : ''
  const originSecret =
    typeof environment.XIAOQIU_ORIGIN_SECRET === 'string'
      ? environment.XIAOQIU_ORIGIN_SECRET.trim()
      : ''
  const customCa = loadCustomCa(environment)
  const ownAgent = agent
    ? undefined
    : new https.Agent({
        keepAlive: true,
        keepAliveMsecs: 30000,
        maxSockets: 64,
        ...(customCa ? { ca: customCa, rejectUnauthorized: true } : {}),
      })
  const upstreamAgent = agent || ownAgent
  const timeout = Math.min(
    14000,
    Math.max(1000, Number(environment.XIAOQIU_PROXY_TIMEOUT_MS) || 11500),
  )
  const server = http.createServer((incoming, outgoing) => {
    const fail = (status, message) => {
      if (outgoing.destroyed || outgoing.writableEnded) return
      if (outgoing.headersSent) {
        outgoing.destroy()
        return
      }
      outgoing.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      outgoing.end(JSON.stringify({ message }))
    }
    if (incoming.url === '/healthz' && ['GET', 'HEAD'].includes(incoming.method)) {
      outgoing.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      outgoing.end(
        incoming.method === 'HEAD'
          ? undefined
          : JSON.stringify({ status: 'ok', service: 'xiaoqiu-api-proxy' }),
      )
      return
    }
    let target
    try {
      const requestPath = incoming.url || ''
      const decoded = decodeURIComponent(requestPath.split('?')[0])
      if (
        !/^\/api(?:\/|$)/.test(decoded) ||
        /[\\\r\n#]/.test(requestPath) ||
        /[\\\r\n#]/.test(decoded) ||
        decoded.includes('//') ||
        /(^|\/)\.\.?($|\/)/.test(decoded)
      )
        throw new Error('Invalid path')
      target = new URL(requestPath, upstreamOrigin)
      if (target.origin !== upstreamOrigin || !/^\/api(?:\/|$)/.test(target.pathname))
        throw new Error('Invalid target')
    } catch {
      fail(400, '只能访问晓球 API 路径')
      incoming.resume()
      return
    }
    if (!METHODS.has(incoming.method)) {
      fail(405, '不支持的请求方法')
      incoming.resume()
      return
    }
    if (Number(incoming.headers['content-length']) > MAX_REQUEST_BYTES) {
      fail(413, '请求内容过大')
      incoming.resume()
      return
    }
    const headers = selectHeaders(incoming.headers, REQUEST_HEADERS)
    headers['accept-encoding'] = incoming.headers['range'] ? 'identity' : 'gzip'
    if (originSecret) headers['x-xiaoqiu-proxy-key'] = originSecret
    if (publicHost) headers['x-forwarded-host'] = publicHost
    const clientIp = extractClientIp(incoming.headers)
    if (clientIp) headers['x-xiaoqiu-client-ip'] = clientIp
    if (incoming.headers['content-length'])
      headers['content-length'] = incoming.headers['content-length']
    else if (!['GET', 'HEAD'].includes(incoming.method)) headers['transfer-encoding'] = 'chunked'
    const body = limiter(MAX_REQUEST_BYTES)
    let active
    let gunzip
    let responseBody
    const timer = setTimeout(() => {
      fail(504, '连接晓球后端超时，请重试')
      active?.destroy()
      gunzip?.destroy()
      responseBody?.destroy()
    }, timeout)
    outgoing.on('close', () => {
      clearTimeout(timer)
      active?.destroy()
      body.destroy()
      gunzip?.destroy()
      responseBody?.destroy()
    })
    incoming.on('aborted', () => active?.destroy())
    incoming.on('error', () => {
      fail(400, '请求读取失败')
      active?.destroy()
    })
    body.on('error', () => {
      fail(413, '请求内容过大')
      active?.destroy()
    })
    try {
      active = request(target, { method: incoming.method, headers, agent: upstreamAgent }, (response) => {
        const status = response.statusCode || 502
        if (status >= 300 && status < 400 && status !== 304) {
          fail(502, '后端发生跳转，请管理员更新云端后端地址')
          response.destroy()
          return
        }
        const replyHeaders = selectHeaders(response.headers, RESPONSE_HEADERS)
        if (publicOrigin) replyHeaders['x-xiaoqiu-media-origin'] = publicOrigin
        replyHeaders['x-content-type-options'] = 'nosniff'
        outgoing.writeHead(status, replyHeaders)
        const isBodyless =
          incoming.method === 'HEAD' ||
          status === 204 ||
          status === 304 ||
          (status >= 100 && status < 200)
        if (isBodyless) {
          response.resume()
          outgoing.end()
          return
        }
        const isGzip = /\bgzip\b/i.test(String(response.headers['content-encoding'] || ''))
        responseBody = limiter(MAX_RESPONSE_BYTES)
        response.on('error', () => {
          fail(502, '读取晓球后端失败')
          gunzip?.destroy()
          responseBody.destroy()
        })
        responseBody.on('error', () => {
          fail(502, '后端响应过大')
          gunzip?.destroy()
          response.destroy()
        })
        if (isGzip) {
          gunzip = zlib.createGunzip()
          gunzip.on('error', () => {
            fail(502, '读取晓球后端失败')
            response.destroy()
            responseBody.destroy()
          })
          response.pipe(gunzip).pipe(responseBody).pipe(outgoing)
        } else {
          response.pipe(responseBody).pipe(outgoing)
        }
      })
      active.on('error', (error) => {
        console.error('xiaoqiu-api-proxy upstream error:', error?.code || error?.message || 'unknown')
        fail(502, '无法连接晓球后端，请重试')
      })
      incoming.pipe(body).pipe(active)
    } catch {
      fail(502, '无法连接晓球后端，请重试')
    }
  })
  server.on('close', () => {
    ownAgent?.destroy()
  })
  return server
}

module.exports = { createProxyServer, origin, loadCustomCa, extractClientIp }
if (require.main === module) {
  const server = createProxyServer()
  server.listen(Number(process.env.PORT) || 80, '0.0.0.0', () =>
    console.log('xiaoqiu-api-proxy ready'),
  )
  const stop = () => {
    server.close(() => process.exit(0))
    server.closeIdleConnections()
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}
