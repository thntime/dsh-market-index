/**
 * 搜索提供方的单测：请求体形状、结果映射、错误信封。
 *
 * 不联网、不碰线上网关：本地起一个 http 服务冒充 WorkBuddy 网关，
 * 用桩 ctx 接住 apply 注册出来的提供方对象。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { apply } from '../index.js'

/**
 * 起一个假网关。
 * @param handler 收到请求时返回 {status, payload}。
 * @returns baseUrl、收到的请求列表、关闭函数。
 */
async function startGateway(handler) {
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      requests.push({ url: req.url, method: req.method, headers: req.headers, body })
      const { status, payload } = handler(req, body)
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    baseUrl: 'http://127.0.0.1:' + port,
    requests,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

/** 用桩 ctx 跑 apply，取回注册的抓取与搜索提供方。 */
function loadProvider(baseUrl, overrides = {}) {
  const registered = {}
  const ctx = {
    web: {
      registerFetchProvider: provider => { registered.fetch = provider },
      registerSearchProvider: provider => { registered.search = provider },
    },
  }
  apply(ctx, { baseUrl, apiKey: 'test-key', apiKeyEnv: '', timeoutMs: 5000, ...overrides })
  return registered
}

/** 一条完整的成功响应，字段与网关 ir.py 对齐。 */
function successPayload(results) {
  return {
    object: 'web_search_result',
    providers: ['local-engines'],
    query: 'deepseek',
    results,
    elapsed_ms: 12,
    degraded: false,
    errors: [],
  }
}

test('搜索：结果映射成 sources，没有 url 的行丢掉', async () => {
  const gateway = await startGateway(() => ({
    status: 200,
    payload: successPayload([
      {
        title: ' 第一篇 ',
        url: 'https://example.com/a',
        snippet: '摘要 A',
        published_date: '2026-12-01T00:00:00+00:00',
      },
      { title: '没有链接', url: '', snippet: '摘要 B' },
    ]),
  }))
  try {
    const { search } = loadProvider(gateway.baseUrl)
    const result = await search.search({ query: 'deepseek', maxResults: 3 })

    assert.deepEqual(result, {
      sources: [{
        url: 'https://example.com/a',
        title: '第一篇',
        snippet: '摘要 A',
        publishedAt: '2026-12-01T00:00:00+00:00',
      }],
      truncated: false,
    })

    const [request] = gateway.requests
    assert.equal(request.method, 'POST')
    assert.equal(request.url, '/v1/tools/search')
    assert.equal(request.headers.authorization, 'Bearer test-key')
    assert.deepEqual(JSON.parse(request.body), { query: 'deepseek', max_results: 3 })
  } finally {
    await gateway.close()
  }
})

test('搜索：max_results 缺省 5，超过 50 压到 50', async () => {
  const gateway = await startGateway(() => ({ status: 200, payload: successPayload([]) }))
  try {
    const { search } = loadProvider(gateway.baseUrl)
    await search.search({ query: 'q' })
    await search.search({ query: 'q', maxResults: 99 })
    await search.search({ query: 'q', maxResults: 0 })

    const bodies = gateway.requests.map(request => JSON.parse(request.body))
    assert.deepEqual(bodies, [
      { query: 'q', max_results: 5 },
      { query: 'q', max_results: 50 },
      { query: 'q', max_results: 5 },
    ])
  } finally {
    await gateway.close()
  }
})

test('搜索：网关 502 错误信封要抛出，消息里带 HTTP 状态与 code', async () => {
  const gateway = await startGateway(() => ({
    status: 502,
    payload: { error: { code: 'all_providers_failed', message: 'no usable account is currently available' } },
  }))
  try {
    const { search } = loadProvider(gateway.baseUrl)
    await assert.rejects(
      () => search.search({ query: 'q' }),
      error => {
        assert.match(error.message, /HTTP 502/)
        assert.match(error.message, /all_providers_failed/)
        return true
      },
    )
  } finally {
    await gateway.close()
  }
})

test('可用性只看配置：没有 key 就不可用，有 key 才可用', () => {
  const missingKey = loadProvider('http://127.0.0.1:1', { apiKey: '', apiKeyEnv: 'WB_HUB_API_KEY_NOT_SET_IN_TEST' })
  assert.equal(missingKey.search.available(), false)
  assert.equal(missingKey.fetch.available(), false)

  const missingBase = loadProvider('', {})
  assert.equal(missingBase.search.available(), false)

  const ready = loadProvider('http://127.0.0.1:1')
  assert.equal(ready.search.available(), true)
  assert.equal(ready.fetch.available(), true)
})

test('搜索：连不上网关时错误里带地址，不是光秃秃的 fetch failed', async () => {
  const gateway = await startGateway(() => ({ status: 200, payload: successPayload([]) }))
  const deadUrl = gateway.baseUrl
  await gateway.close()

  const { search } = loadProvider(deadUrl)
  await assert.rejects(
    () => search.search({ query: 'q' }),
    error => {
      assert.match(error.message, /连不上/)
      assert.ok(error.message.includes(deadUrl), '消息里应带上网关地址：' + error.message)
      return true
    },
  )
})
