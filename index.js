/**
 * WorkBuddy 网页获取提供方。
 *
 * 把 DSH 的 web_fetch 接到自建网关的 POST /v1/tools/fetch 上：抓取、防 SSRF、
 * 编码推断、缓存都在网关侧完成，这里只做协议转换与错误映射。
 *
 * 线格式对齐上游 v2.3.8 的 web 网关：
 *   请求 {"url": "...", "max_chars": n?, "start_index": n?}
 *   成功 {"object": "web_search_result", "providers": [...], "results": [{content, ...}]}
 *   失败 {"error": {"code": "...", "message": "..."}}
 */

import z from '@deepseek-ai/schemastery'

export const name = 'web-fetch-workbuddy'

/** 这个提供方注册进的 seam。 */
export const inject = ['web']

/** 配置表：插件页的「配置」表单就是按它渲染的。 */
export const Config = z.object({
  /** 网关地址，末尾斜杠会被去掉。 */
  baseUrl: z.string().default('http://127.0.0.1:8788'),
  /** 从这个环境变量读 API Key；apiKey 为空时才看它。 */
  apiKeyEnv: z.string().default('WB_HUB_API_KEY'),
  /** 直接写死的 API Key，优先于 apiKeyEnv。 */
  apiKey: z.string().default(''),
  /** 单次抓取超时（毫秒）。 */
  timeoutMs: z.number().default(30000),
})

/** 去掉 baseUrl 末尾的斜杠。 */
function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

/** API Key：配置里写死的优先，否则读 apiKeyEnv 指定的环境变量。 */
function resolveKey(config) {
  if (config.apiKey) return String(config.apiKey).trim()
  const envName = String(config.apiKeyEnv || '').trim()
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

/** 注册提供方。 */
export function apply(ctx, config) {
  const cfg = config || {}

  ctx.web.registerFetchProvider({
    id: 'workbuddy',
    title: 'WorkBuddy 网页网关',
    description: {
      en: 'Fetches pages through a self-hosted WorkBuddy gateway (/v1/tools/fetch); needs the gateway API key.',
      zh: '经自建 WorkBuddy 网关（/v1/tools/fetch）抓取，复用网关的防 SSRF、编码推断与缓存；需要网关 API Key。',
    },
    // 只读配置，不发网络：seam 会在每个模型步调用它。
    available: () => Boolean(normalizeBaseUrl(cfg.baseUrl)) && Boolean(resolveKey(cfg)),
    async fetch(request, signal) {
      const baseUrl = normalizeBaseUrl(cfg.baseUrl)
      const key = resolveKey(cfg)
      if (!baseUrl || !key) {
        throw new Error('workbuddy: baseUrl 或 API Key 未配置，去插件页的「配置」里填')
      }
      const timeout = AbortSignal.timeout(Number(cfg.timeoutMs) || 30000)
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
}
