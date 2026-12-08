export interface ProxyRequest {
  url: string
  method?: string
  data?: unknown
  header?: Record<string, unknown>
  timeout?: number
}

let mediaOrigin = ''

// The proxy supplies its current upstream origin so tunnel rotation does not
// leave relative image URLs pointing at the URL embedded in an old build.
export function cloudApiMediaUrl(path: string | null | undefined): string | undefined {
  if (!mediaOrigin || !path || /^(?:data:|blob:)/i.test(path)) return undefined
  if (/^https?:\/\//i.test(path)) {
    return /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/api\/(?:media\/|media-assets\/)/i.test(path)
      ? path.replace(/^https:\/\/[^/]+/, mediaOrigin)
      : undefined
  }
  return path.startsWith('/api/')
    ? `${mediaOrigin}${path}`
    : `${mediaOrigin}/api/${path.replace(/^\/+/, '')}`
}

interface RequestChain {
  requestParams: ProxyRequest
  proceed: (request: ProxyRequest) => Promise<unknown>
}

export interface CloudCall {
  config: { env: string }
  path: string
  method: string
  header: Record<string, unknown>
  data?: unknown
  timeout: number
}

type CloudConfiguration = {
  env: string
  serviceName: string
  apiBaseUrl: string
  mediaOrigin?: string
}

export class CloudApiConnectionError extends Error {
  readonly cloudTransport = true
  constructor(error: unknown) {
    const failure = error && typeof error === 'object' ? error : {}
    const raw =
      'errMsg' in failure
        ? String(failure.errMsg)
        : error instanceof Error
          ? error.message
          : '云调用失败'
    const detail = raw
      .replace(/https?:\/\/\S+/g, '[地址]')
      .replace(/Bearer\s+\S+/gi, '[凭据]')
      .slice(0, 160)
    super(`云托管连接失败：${detail}`)
    this.name = 'CloudApiConnectionError'
  }
}

export function cloudApiFailureMessage(error: unknown): string | undefined {
  return error instanceof CloudApiConnectionError ? error.message : undefined
}

/** Reads may be repeated safely; writes are never replayed by the transport. */
const readMethods = new Set(['GET', 'HEAD', 'OPTIONS'])
export const cloudReadRetryDelays: readonly number[] = [800, 1600, 3000]

/** Timeouts and dropped connections are worth retrying; configuration or format errors are not. */
export function isTransientCloudFailure(error: unknown): boolean {
  const failure = error && typeof error === 'object' ? error : {}
  const message =
    'errMsg' in failure
      ? String(failure.errMsg)
      : error instanceof Error
        ? error.message
        : String(error ?? '')
  if (
    /请求不属于已配置|响应格式无效|forbidden|permission|denied|未配置|不支持|升级微信/i.test(
      message,
    )
  )
    return false
  return /超时|time\s?out|timed out|network|网络|断开|interrupted|abort|socket|ECONN|ENOTFOUND|EAI_AGAIN|disconnect|request:fail|callContainer:fail\s*$|system error|1020\d\d/i.test(
    message,
  )
}

type RetryOptions = {
  delays?: readonly number[]
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

// Repositories call this transport explicitly. No global Taro interceptor or
// direct HTTP fallback is involved when the cloud channel is configured.
export function createCloudApiRequester(
  callContainer: (options: CloudCall) => Promise<unknown>,
  configuration: CloudConfiguration,
  retry: RetryOptions = {},
) {
  const transport = createCloudApiInterceptor(callContainer, configuration)
  const delays = retry.delays ?? cloudReadRetryDelays,
    wait = retry.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  return async (options: ProxyRequest) => {
    const repeatable = readMethods.has((options.method || 'GET').toUpperCase())
    const now = retry.now ?? Date.now
    const budget = Math.max(500, Math.min(30000, options.timeout || 8000))
    const deadline = now() + budget
    const waitForRetry = async (attempt: number) => {
      const delay = delays[attempt]
      if (!repeatable || delay === undefined || deadline - now() - delay < 500) return false
      await wait(delay)
      return deadline - now() >= 500
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await transport({
          requestParams: { ...options, timeout: attempt === 0 ? budget : deadline - now() },
          proceed: async () => {
            throw new Error('请求不属于已配置的晓球 API')
          },
        })
        if (
          response &&
          typeof response === 'object' &&
          'statusCode' in response &&
          [502, 503, 504].includes(Number(response.statusCode)) &&
          (await waitForRetry(attempt))
        ) {
          continue
        }
        return response
      } catch (error) {
        /* Only idempotent reads are replayed, after a short growing pause (0.8s, 1.6s, 3s). */
        if (isTransientCloudFailure(error) && (await waitForRetry(attempt))) {
          continue
        }
        throw new CloudApiConnectionError(error)
      }
    }
  }
}

export function createCloudApiInterceptor(
  callContainer: (options: CloudCall) => Promise<unknown>,
  configuration: CloudConfiguration,
) {
  if (configuration.mediaOrigin) mediaOrigin = configuration.mediaOrigin.replace(/\/+$/, '')
  const configured = configuration.apiBaseUrl.trim().replace(/\/+$/, '')
  const apiBase = configured.endsWith('/api') ? configured : `${configured}/api`
  return async (chain: RequestChain) => {
    const options = chain.requestParams
    if (
      options.url !== apiBase &&
      !options.url.startsWith(`${apiBase}/`) &&
      !options.url.startsWith(`${apiBase}?`)
    )
      return chain.proceed(options)

    if (options.data !== undefined) {
      let bytes = 0
      for (const char of JSON.stringify(options.data)) {
        const value = char.codePointAt(0)!
        bytes += value <= 0x7f ? 1 : value <= 0x7ff ? 2 : value <= 0xffff ? 3 : 4
      }
      if (bytes > 96000) throw new Error('图片或内容过大，请减少图片后重试')
    }

    const timeout = Math.max(500, Math.min(30000, options.timeout || 8000))
    const header: Record<string, unknown> = {}
    for (const key of Object.keys(options.header || {})) {
      if (key.toLowerCase() !== 'x-wx-service') header[key] = options.header![key]
    }
    header['X-WX-SERVICE'] = configuration.serviceName
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const reply = await Promise.race([
        callContainer({
          config: { env: configuration.env },
          path: `/api${options.url.slice(apiBase.length)}`,
          method: options.method || 'GET',
          header,
          ...(options.data !== undefined ? { data: options.data } : {}),
          timeout,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('晓球云托管请求超时，请重试')), timeout)
        }),
      ])
      const result = reply
      if (
        !result ||
        typeof result !== 'object' ||
        !('statusCode' in result) ||
        typeof result.statusCode !== 'number' ||
        result.statusCode < 100 ||
        result.statusCode > 599 ||
        !('data' in result) ||
        !('header' in result)
      ) {
        throw new Error('晓球云托管响应格式无效，请联系管理员')
      }
      const replyHeader = result.header as Record<string, unknown>
      const nextOrigin = Object.entries(replyHeader).find(
        ([key]) => key.toLowerCase() === 'x-xiaoqiu-media-origin',
      )?.[1]
      if (typeof nextOrigin === 'string' && /^https:\/\/[a-z0-9.-]+(?::443)?$/i.test(nextOrigin))
        mediaOrigin = nextOrigin
      return {
        data: result.data,
        statusCode: result.statusCode,
        header: result.header,
        cookies: [],
        errMsg: 'request:ok',
      }
    } finally {
      clearTimeout(timer)
    }
  }
}
