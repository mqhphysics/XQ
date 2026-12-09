/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node test suite for api-proxy. */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')
const { after, before, describe, it } = require('node:test')
const zlib = require('node:zlib')

const { createProxyServer, extractClientIp, origin } = require('./server.cjs')

function resolveOpenssl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
  ]
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' })
      return bin
    } catch {
      // Try next candidate.
    }
  }
  throw new Error('OpenSSL binary not found for TLS proxy tests')
}

function listen(server, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, () => {
      server.removeListener('error', reject)
      resolve(server.address())
    })
  })
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve())
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections()
    }
  })
}

function httpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'GET', headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    req.on('error', reject)
    req.end()
  })
}

function httpRequest(url, method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    req.on('error', reject)
    req.end()
  })
}

describe('xiaoqiu api-proxy', () => {
  let tempDir
  let caCertPath
  let wrongCaCertPath
  let serverKeyPem
  let serverCertPem
  let upstreamServer
  let upstreamPort
  let lastUpstreamHeaders = null

  before(async () => {
    const openssl = resolveOpenssl()
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xq-proxy-test-'))
    const caKey = path.join(tempDir, 'ca.key')
    caCertPath = path.join(tempDir, 'ca.crt')
    const wrongCaKey = path.join(tempDir, 'wrong-ca.key')
    wrongCaCertPath = path.join(tempDir, 'wrong-ca.crt')
    const serverKey = path.join(tempDir, 'server.key')
    const serverCsr = path.join(tempDir, 'server.csr')
    const serverCrt = path.join(tempDir, 'server.crt')
    const extFile = path.join(tempDir, 'ext.cnf')

    execFileSync(openssl, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', caKey])
    execFileSync(openssl, [
      'req',
      '-x509',
      '-new',
      '-key',
      caKey,
      '-sha256',
      '-days',
      '2',
      '-subj',
      '/CN=Test Origin CA',
      '-addext',
      'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext',
      'keyUsage=critical,keyCertSign,cRLSign',
      '-out',
      caCertPath,
    ])

    execFileSync(openssl, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', wrongCaKey])
    execFileSync(openssl, [
      'req',
      '-x509',
      '-new',
      '-key',
      wrongCaKey,
      '-sha256',
      '-days',
      '2',
      '-subj',
      '/CN=Wrong Test CA',
      '-addext',
      'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext',
      'keyUsage=critical,keyCertSign,cRLSign',
      '-out',
      wrongCaCertPath,
    ])

    execFileSync(openssl, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', serverKey])
    execFileSync(openssl, [
      'req',
      '-new',
      '-key',
      serverKey,
      '-subj',
      '/CN=127.0.0.1',
      '-out',
      serverCsr,
    ])
    fs.writeFileSync(
      extFile,
      [
        'basicConstraints=critical,CA:FALSE',
        'keyUsage=critical,digitalSignature',
        'extendedKeyUsage=serverAuth',
        'subjectAltName=IP:127.0.0.1',
      ].join('\n'),
    )
    execFileSync(openssl, [
      'x509',
      '-req',
      '-in',
      serverCsr,
      '-CA',
      caCertPath,
      '-CAkey',
      caKey,
      '-CAcreateserial',
      '-out',
      serverCrt,
      '-days',
      '2',
      '-sha256',
      '-extfile',
      extFile,
    ])

    serverKeyPem = fs.readFileSync(serverKey, 'utf8')
    serverCertPem = fs.readFileSync(serverCrt, 'utf8')

    upstreamServer = https.createServer({ key: serverKeyPem, cert: serverCertPem }, (req, res) => {
      lastUpstreamHeaders = req.headers
      if (req.headers['x-xiaoqiu-proxy-key'] !== 'top-secret-origin-key') {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('Forbidden')
        return
      }
      if (req.url === '/api/gzip-schedule' && /\bgzip\b/i.test(req.headers['accept-encoding'] || '')) {
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-encoding': 'gzip',
        })
        res.end(zlib.gzipSync(Buffer.from(JSON.stringify({ ok: true, compressed: true, count: 115 }))))
        return
      }
      if (req.url === '/api/not-modified') {
        res.writeHead(304, {
          etag: '"v1"',
          'content-encoding': 'gzip',
        })
        res.end()
        return
      }
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'x-request-id': 'req-123',
      })
      res.end(JSON.stringify({ ok: true, path: req.url }))
    })
    const address = await listen(upstreamServer)
    upstreamPort = address.port
  })

  after(async () => {
    if (upstreamServer) await closeServer(upstreamServer)
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('validates origin URLs and custom port allowance', () => {
    assert.throws(() => origin('http://117.72.215.74:9988'), /Invalid HTTPS upstream origin/)
    assert.throws(
      () => origin('https://express-5g68.sh.run.tcloudbase.com:8443'),
      /Invalid HTTPS upstream origin/,
    )
    assert.throws(
      () => origin('https://user:pass@117.72.215.74:9988', { allowCustomPort: true }),
      /Invalid HTTPS upstream origin/,
    )
    assert.throws(
      () => origin('https://117.72.215.74:9988/v1', { allowCustomPort: true }),
      /Invalid HTTPS upstream origin/,
    )
    assert.equal(
      origin('https://117.72.215.74:9988/api', { allowCustomPort: true }),
      'https://117.72.215.74:9988',
    )
    assert.equal(
      origin('https://express-5g68-334157-12-1515521260.sh.run.tcloudbase.com'),
      'https://express-5g68-334157-12-1515521260.sh.run.tcloudbase.com',
    )
  })

  it('extracts valid client IP from forwarding headers', () => {
    assert.equal(extractClientIp({ 'x-forwarded-for': '122.51.82.119, 10.0.0.1' }), '122.51.82.119')
    assert.equal(extractClientIp({ 'x-real-ip': '183.95.249.174' }), '183.95.249.174')
    assert.equal(extractClientIp({ 'x-forwarded-for': 'not-an-ip' }), undefined)
  })

  it('proxies HTTPS upstream with XIAOQIU_ORIGIN_CA_FILE and injects trusted headers', async () => {
    const proxy = createProxyServer({
      environment: {
        XIAOQIU_API_ORIGIN: `https://127.0.0.1:${upstreamPort}`,
        XIAOQIU_PUBLIC_ORIGIN: 'https://express-5g68-334157-12-1515521260.sh.run.tcloudbase.com',
        XIAOQIU_ORIGIN_CA_FILE: caCertPath,
        XIAOQIU_ORIGIN_SECRET: 'top-secret-origin-key',
      },
    })
    const { port } = await listen(proxy)
    try {
      const res = await httpGet(`http://127.0.0.1:${port}/api/health?probe=1`, {
        'x-xiaoqiu-proxy-key': 'spoofed-client-key',
        'x-forwarded-for': '183.95.249.174, 10.0.0.5',
        'x-request-id': 'trace-abc',
      })
      assert.equal(res.status, 200)
      assert.deepEqual(JSON.parse(res.body), { ok: true, path: '/api/health?probe=1' })
      assert.equal(
        res.headers['x-xiaoqiu-media-origin'],
        'https://express-5g68-334157-12-1515521260.sh.run.tcloudbase.com',
      )
      assert.equal(res.headers['x-content-type-options'], 'nosniff')
      assert.equal(lastUpstreamHeaders['x-xiaoqiu-proxy-key'], 'top-secret-origin-key')
      assert.equal(
        lastUpstreamHeaders['x-forwarded-host'],
        'express-5g68-334157-12-1515521260.sh.run.tcloudbase.com',
      )
      assert.equal(lastUpstreamHeaders['x-xiaoqiu-client-ip'], '183.95.249.174')
      assert.equal(lastUpstreamHeaders['x-request-id'], 'trace-abc')
    } finally {
      await closeServer(proxy)
    }
  })

  it('supports XIAOQIU_ORIGIN_CA_B64', async () => {
    const caB64 = Buffer.from(fs.readFileSync(caCertPath, 'utf8'), 'utf8').toString('base64')
    const proxy = createProxyServer({
      environment: {
        XIAOQIU_API_ORIGIN: `https://127.0.0.1:${upstreamPort}`,
        XIAOQIU_ORIGIN_CA_B64: caB64,
        XIAOQIU_ORIGIN_SECRET: 'top-secret-origin-key',
      },
    })
    const { port } = await listen(proxy)
    try {
      const res = await httpGet(`http://127.0.0.1:${port}/api/public/home`)
      assert.equal(res.status, 200)
      assert.deepEqual(JSON.parse(res.body), { ok: true, path: '/api/public/home' })
    } finally {
      await closeServer(proxy)
    }
  })

  it('rejects untrusted or wrong CA strictly with 502', async () => {
    const proxy = createProxyServer({
      environment: {
        XIAOQIU_API_ORIGIN: `https://127.0.0.1:${upstreamPort}`,
        XIAOQIU_ORIGIN_CA_FILE: wrongCaCertPath,
        XIAOQIU_ORIGIN_SECRET: 'top-secret-origin-key',
      },
    })
    const { port } = await listen(proxy)
    try {
      const res = await httpGet(`http://127.0.0.1:${port}/api/health`)
      assert.equal(res.status, 502)
      assert.equal(JSON.parse(res.body).message, '无法连接晓球后端，请重试')
    } finally {
      await closeServer(proxy)
    }
  })

  it('handles /healthz, path traversal rejection, and method validation', async () => {
    const proxy = createProxyServer({
      environment: {
        XIAOQIU_API_ORIGIN: `https://127.0.0.1:${upstreamPort}`,
        XIAOQIU_ORIGIN_CA_FILE: caCertPath,
      },
    })
    const { port } = await listen(proxy)
    try {
      const healthz = await httpGet(`http://127.0.0.1:${port}/healthz`)
      assert.equal(healthz.status, 200)
      assert.deepEqual(JSON.parse(healthz.body), { status: 'ok', service: 'xiaoqiu-api-proxy' })

      const traversal = await httpGet(`http://127.0.0.1:${port}/api/../secret`)
      assert.equal(traversal.status, 400)

      const doubleSlash = await httpGet(`http://127.0.0.1:${port}//api/health`)
      assert.equal(doubleSlash.status, 400)

      const badMethod = await httpRequest(`http://127.0.0.1:${port}/api/health`, 'TRACE')
      assert.equal(badMethod.status, 405)
    } finally {
      await closeServer(proxy)
    }
  })

  it('requests upstream gzip, gunzips transparently, preserves identity for Range, and handles 304 empty gzip responses', async () => {
    const proxy = createProxyServer({
      environment: {
        XIAOQIU_API_ORIGIN: `https://127.0.0.1:${upstreamPort}`,
        XIAOQIU_ORIGIN_CA_FILE: caCertPath,
        XIAOQIU_ORIGIN_SECRET: 'top-secret-origin-key',
      },
    })
    const { port } = await listen(proxy)
    try {
      const gzipRes = await httpGet(`http://127.0.0.1:${port}/api/gzip-schedule`)
      assert.equal(gzipRes.status, 200)
      assert.equal(gzipRes.headers['content-encoding'], undefined)
      assert.equal(lastUpstreamHeaders['accept-encoding'], 'gzip')
      assert.deepEqual(JSON.parse(gzipRes.body), { ok: true, compressed: true, count: 115 })

      const rangeRes = await httpGet(`http://127.0.0.1:${port}/api/media/slice`, {
        Range: 'bytes=0-63',
      })
      assert.equal(rangeRes.status, 200)
      assert.equal(lastUpstreamHeaders['accept-encoding'], 'identity')

      const notModified = await httpGet(`http://127.0.0.1:${port}/api/not-modified`, {
        'if-none-match': '"v1"',
      })
      assert.equal(notModified.status, 304)
      assert.equal(notModified.headers.etag, '"v1"')
      assert.equal(notModified.body, '')
    } finally {
      await closeServer(proxy)
    }
  })
})
