import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import process from 'node:process'

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    token: { type: 'string' },
    'organization-id': { type: 'string' },
  },
})

const endpointUrl = values.url || process.env.XIAOQIU_MCP_URL || 'http://127.0.0.1:3001/api/mcp'
const bearerToken = values.token || process.env.XIAOQIU_MCP_TOKEN || ''
const organizationId = values['organization-id'] || process.env.XIAOQIU_ORGANIZATION_ID || ''

let mcpSessionId = ''

async function forwardJsonRpc(line) {
  const trimmed = line.trim()
  if (!trimmed) return

  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      }) + '\n',
    )
    return
  }

  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  if (bearerToken) headers.authorization = `Bearer ${bearerToken}`
  if (organizationId) headers['x-organization-id'] = organizationId
  if (mcpSessionId) headers['mcp-session-id'] = mcpSessionId

  try {
    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(parsed),
    })

    const nextSessionId = response.headers.get('mcp-session-id')
    if (nextSessionId) mcpSessionId = nextSessionId

    if (response.status === 202 || response.status === 204) return

    const contentType = response.headers.get('content-type') || ''
    const text = await response.text()
    if (!text.trim()) return

    if (contentType.includes('text/event-stream')) {
      for (const chunk of text.split(/\r?\n\r?\n/)) {
        const dataLines = chunk
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
        if (dataLines.length) {
          process.stdout.write(dataLines.join('') + '\n')
        }
      }
      return
    }

    process.stdout.write(text.trim() + '\n')
  } catch (error) {
    const id = parsed && typeof parsed === 'object' && 'id' in parsed ? parsed.id : null
    if (id !== undefined && id !== null) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : 'MCP remote request failed',
          },
        }) + '\n',
      )
    }
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
let chain = Promise.resolve()
rl.on('line', (line) => {
  chain = chain.then(() => forwardJsonRpc(line))
})
rl.on('close', () => {
  chain.finally(() => process.exit(0))
})
