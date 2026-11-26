import { parseArgs } from 'node:util'

import { AuthService } from '../auth/auth.service'
import type { PrismaService } from '../database/prisma.service'
import { PrismaClient } from '../generated/prisma/client'
import { McpAuthService } from './mcp-auth.service'

async function main() {
  const { values } = parseArgs({
    options: {
      'organization-id': { type: 'string' },
      'organization-code': { type: 'string' },
      'base-url': { type: 'string' },
      'ttl-days': { type: 'string' },
      rotate: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  })

  if (values.help) {
    console.log(
      '用法: pnpm --filter @xiaoqiu/api mcp:token -- [--organization-id UUID | --organization-code SLUG] [--base-url https://your-api-origin] [--ttl-days 365] [--rotate] [--json]',
    )
    console.log('为指定组织初始化专属「AI管理员」账号并签发免登录 MCP 访问链接与 OpenAPI Actions 链接。')
    return
  }

  const ttlRaw = values['ttl-days'] ? Number(values['ttl-days']) : 365
  if (!Number.isInteger(ttlRaw) || ttlRaw < 1 || ttlRaw > 3650) {
    throw new Error('--ttl-days 须为 1–3650 的整数')
  }

  const baseUrl = (values['base-url'] ?? 'http://127.0.0.1:3001').replace(/\/+$/, '')
  const prisma = new PrismaClient()
  try {
    const authService = new AuthService(prisma as unknown as PrismaService)
    const mcpAuth = new McpAuthService(prisma as unknown as PrismaService, authService)
    const issued = await mcpAuth.provisionToken({
      organizationId: values['organization-id'],
      organizationCode: values['organization-code'],
      rotate: values.rotate,
      ttlDays: ttlRaw,
    })

    const mcpUrl = `${baseUrl}/api/mcp/${issued.token}`
    const openApiUrl = `${baseUrl}/api/mcp/${issued.token}/openapi.json`
    const headerEndpoint = `${baseUrl}/api/mcp`
    const chatPrompt = [
      `请连接晓球（XQ）比赛数据录入 MCP 服务（Streamable HTTP，无需登录）：`,
      `- 单链接直连地址：${mcpUrl}`,
      `- 或使用端点 ${headerEndpoint} 配合请求头 Authorization: Bearer ${issued.token}`,
      `- 如果需要 OpenAPI Actions 描述文件，请读取：${openApiUrl}`,
      `连接后，请先读取工具列表确认可用。以后我发给你比赛比分、事件、赛程或球员改动时，请先查找定位比赛，再直接调用工具写入，并用「核心比分/结果置顶 + 下方次要明细」的格式向我汇报。`,
    ].join('\n')

    if (values.json) {
      console.log(
        JSON.stringify({ ...issued, mcpUrl, headerEndpoint, openApiUrl, chatPrompt }, null, 2),
      )
      return
    }

    console.log(`组织: ${issued.organizationName} (${issued.organizationId})`)
    console.log(`操作账号: ${issued.displayName} (username: ${issued.username})`)
    console.log(`有效期至: ${issued.expiresAt}`)
    console.log(`MCP 单链接 (Streamable HTTP / SSE): ${mcpUrl}`)
    console.log(`OpenAPI Actions 链接 (ChatGPT Custom GPTs / Coze / Dify): ${openApiUrl}`)
    console.log(`Bearer Token (Header 模式端点 ${headerEndpoint}): ${issued.token}`)
    console.log(`本地 Stdio 桥接命令: node scripts/mcp-stdio.mjs --url "${mcpUrl}"`)
    console.log('\n--- 一键连接提示词（直接复制发给你的 AI 助手）---')
    console.log(chatPrompt)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '签发 MCP 访问令牌失败')
  process.exitCode = 1
})
