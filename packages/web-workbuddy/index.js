/**
 * WorkBuddy 网页工具提供方：抓取走 /v1/tools/fetch，搜索走 /v1/tools/search。
 *
 * 把 DSH 的 web_fetch 与 web_search 接到自建网关：抓取、防 SSRF、编码推断、
 * 缓存、多引擎调度都在网关侧完成，这里只做协议转换与错误映射。
 *
 * 四个配置字段都声明成 volatile：DSH 的设置表单只暴露 volatile 字段，也只有
 * 这样的字段能在插件页里改完立即生效（读取时走 .get()，不需要重启插件）。
 *
 * 线格式对齐上游 v2.3.8 的 web 网关：
 *   抓取请求 {"url": "...", "max_chars": n?, "start_index": n?}
 *   搜索请求 {"query": "...", "max_results": n?}   （网关按白名单校验，多一个字段就 400）
 *   成功 {"object": "web_search_result", "providers": [...], "results": [{...}]}
 *   失败 {"error": {"code": "...", "message": "..."}}
 */

import z from '@deepseek-ai/schemastery'

export const name = 'web-fetch-workbuddy'

/** 这个提供方注册进的 seam。 */
export const inject = ['web']

/** 配置表：插件页的「配置」表单按它渲染，四个字段都可热改。 */
export const Config = z.object({
  /** 网关地址，末尾斜杠会被去掉。 */
  baseUrl: z.string().default('http://127.0.0.1:8788').volatile(),
  /** 从这个环境变量读 API Key；apiKey 为空时才看它。 */
  apiKeyEnv: z.string().default('WB_HUB_API_KEY').volatile(),
  /** 直接写死的 API Key，优先于 apiKeyEnv。 */
  apiKey: z.string().default('').volatile(),
  /** 单次抓取超时（毫秒）。 */
  timeoutMs: z.number().default(30000).volatile(),
})

/** 取一个配置字段的当前值：volatile 字段是 ref，普通字段就是值。 */
function read(config, key, fallback) {
  const field = config ? config[key] : undefined
  if (field === undefined || field === null) return fallback
  if (typeof field.get === 'function') {
    const value = field.get()
    return value === undefined || value === null ? fallback : value
  }
  return field
}

/** 去掉 baseUrl 末尾的斜杠。 */
function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

/** API Key：配置里写死的优先，否则读 apiKeyEnv 指定的环境变量。 */
function resolveKey(config) {
  const apiKey = String(read(config, 'apiKey', '') || '').trim()
  if (apiKey) return apiKey
  const envName = String(read(config, 'apiKeyEnv', '') || '').trim()
  if (envName && process.env[envName]) return String(process.env[envName]).trim()
  return ''
}

/** 把网关的错误信封压成一句人能读的话。 */
function describeFailure(status, data, raw) {
  const error = data && data.error
  if (error && typeof error === 'object') {
    const message = error.message || error.code || 'unknown error'
    return 'HTTP ' + status + ' ' + message
  }
  const snippet = String(raw || '').trim().slice(0, 200)
  return 'HTTP ' + status + (snippet ? ' ' + snippet : '')
}

/** 搜索失败的一句话：比抓取多带一个网关的 code，便于一眼看出是哪个 provider 挂了。 */
function describeSearchFailure(status, data, raw) {
  const error = data && data.error
  if (error && typeof error === 'object') {
    const code = String(error.code || '').trim()
    const message = String(error.message || '').trim()
    const detail = [code, message].filter(Boolean).join(': ')
    return 'HTTP ' + status + ' ' + (detail || 'unknown error')
  }
  return describeFailure(status, data, raw)
}

/** 结果条数：网关只收 1..50，缺省 5。 */
function clampMaxResults(value) {
  const count = Number(value)
  if (!Number.isInteger(count) || count < 1) return 5
  return Math.min(count, 50)
}

/** 网关的一条结果转成 seam 的 source；没有 url 的行丢掉，seam 要求 source 必有 url。 */
function toSource(item) {
  if (!item || typeof item !== 'object') return null
  const url = String(item.url || '').trim()
  if (!url) return null
  const source = { url }
  const title = String(item.title || '').trim()
  if (title) source.title = title
  const snippet = String(item.snippet || '').trim()
  if (snippet) source.snippet = snippet
  const publishedAt = String(item.published_date || '').trim()
  if (publishedAt) source.publishedAt = publishedAt
  return source
}

/** 注册提供方。 */
export function apply(ctx, config) {
  ctx.web.registerFetchProvider({
    id: 'workbuddy',
    title: 'WorkBuddy 网页网关',
    description: {
      en: 'Fetches pages through a self-hosted WorkBuddy gateway (/v1/tools/fetch); needs the gateway API key.',
      zh: '经自建 WorkBuddy 网关（/v1/tools/fetch）抓取，复用网关的防 SSRF、编码推断与缓存；需要网关 API Key。',
    },
    // 只读配置，不发网络：seam 会在每个模型步调用它。
    available: () => Boolean(normalizeBaseUrl(read(config, 'baseUrl', '')))
      && Boolean(resolveKey(config)),
    async fetch(request, signal) {
      const baseUrl = normalizeBaseUrl(read(config, 'baseUrl', ''))
      const key = resolveKey(config)
      if (!baseUrl || !key) {
        throw new Error('workbuddy: baseUrl 或 API Key 未配置，去插件页的「配置」里填')
      }
      const timeoutMs = Number(read(config, 'timeoutMs', 30000)) || 30000
      const timeout = AbortSignal.timeout(timeoutMs)
      const combined = signal && AbortSignal.any
        ? AbortSignal.any([signal, timeout])
        : timeout

      const response = await globalThis.fetch(baseUrl + '/v1/tools/fetch', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + key,
        },
        body: JSON.stringify({ url: request.url }),
        signal: combined,
      })
      const raw = await response.text()
      let data = null
      try {
        data = JSON.parse(raw)
      } catch {
        data = null
      }
      if (!response.ok || !data || data.error) {
        throw new Error('workbuddy fetch failed: '
          + describeFailure(response.status, data, raw))
      }
      const item = (Array.isArray(data.results) && data.results[0]) || {}
      return {
        url: item.url || request.url,
        statusCode: 200,
        body: { kind: 'text', content: String(item.content || '') },
        truncated: Boolean(item.content_truncated),
      }
    },
  })

  ctx.web.registerSearchProvider({
    id: 'workbuddy-search',
    title: 'WorkBuddy 网页搜索',
    description: {
      en: 'Searches through a self-hosted WorkBuddy gateway (/v1/tools/search); needs the gateway API key.',
      zh: '经自建 WorkBuddy 网关（/v1/tools/search）搜索，多引擎与调度都在网关侧；需要网关 API Key。',
    },
    // 只读配置，不发网络：seam 会在每个模型步调用它。
    available: () => Boolean(normalizeBaseUrl(read(config, 'baseUrl', '')))
      && Boolean(resolveKey(config)),
    async search(request, signal) {
      const baseUrl = normalizeBaseUrl(read(config, 'baseUrl', ''))
      const key = resolveKey(config)
      if (!baseUrl || !key) {
        throw new Error('workbuddy: baseUrl 或 API Key 未配置，去插件页的「配置」里填')
      }
      const timeoutMs = Number(read(config, 'timeoutMs', 30000)) || 30000
      const timeout = AbortSignal.timeout(timeoutMs)
      const combined = signal && AbortSignal.any
        ? AbortSignal.any([signal, timeout])
        : timeout

      let response
      try {
        response = await globalThis.fetch(baseUrl + '/v1/tools/search', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + key,
          },
          body: JSON.stringify({
            query: String(request.query || ''),
            max_results: clampMaxResults(request.maxResults),
          }),
          signal: combined,
        })
      } catch (error) {
        // 调用方取消就原样抛，别包成网络错误
        if (signal?.aborted === true) throw error
        throw new Error('workbuddy search failed: 连不上 ' + baseUrl + '：'
          + (error instanceof Error ? error.message : String(error)))
      }
      const raw = await response.text()
      let data = null
      try {
        data = JSON.parse(raw)
      } catch {
        data = null
      }
      if (!response.ok || !data || data.error) {
        throw new Error('workbuddy search failed: '
          + describeSearchFailure(response.status, data, raw))
      }
      const rows = Array.isArray(data.results) ? data.results : []
      return { sources: rows.map(toSource).filter(Boolean), truncated: false }
    },
  })
}
