import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { apply } from '../index.js'

// ---- 本地假端点：只回 /v1/models 与 /v2/models，记录被请求的路径 ----
const payload = {
  object: 'list',
  data: [
    {
      id: 'm-a',
      name: 'Model A',
      limit: { context: 1000, output: 100 },
      modalities: { input: ['text', 'image'] },
      reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
    },
    { id: 'm-b', limit: { context: 2000, output: 200 }, modalities: { input: ['text'] } },
  ],
}
const seen = []
const server = createServer((request, response) => {
  seen.push(request.url)
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(payload))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port

// ---- volatile ref：第二次调用前换掉，证明每次 execute 都重新读配置 ----
let baseURL = `http://127.0.0.1:${port}/v1`
const ref = (read) => ({ get: read })

const edits = []
const row = {
  entry: { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai' },
  inherited: { providers: { 'new-api': { models: [{ id: 'm-a', name: 'old A', maxTokens: 1 }] } } },
}
const editor = {
  configuration: () => [row],
  edit: async (entry, change) => {
    assert.equal(entry.id, 'llm-pi-ai')
    edits.push(change({ providers: { 'new-api': { models: [{ id: 'm-a', name: 'old A', maxTokens: 1 }] } } }))
  },
}

let tool
const ctx = {
  effect(fn) {
    fn()
    return () => {}
  },
  get(name) {
    if (name === 'credentials') return { resolve: async () => ({ value: 'sk-test', source: 'test-credential' }) }
    if (name === 'configEditor') return editor
    return undefined
  },
  tools: { register(definition) { tool = definition } },
}

apply(ctx, {
  baseURL: ref(() => baseURL),
  apiKeyEnv: ref(() => 'TEST_KEY'),
  provider: ref(() => 'new-api'),
  entryId: ref(() => 'llm-pi-ai'),
  prune: ref(() => false),
  write: ref(() => true),
})

try {
  assert.equal(tool.name, 'new_api_sync_models')

  const result = await tool.execute({}, {})
  assert.equal(result.applied, true)
  assert.deepEqual(seen, ['/v1/models'], '必须按配置里的 baseURL 请求 /v1/models')
  assert.equal(result.models.length, 2)
  assert.equal(result.diff.added.length, 1)
  assert.equal(result.diff.kept.length, 1)

  assert.equal(edits.length, 1, 'apply 默认要落盘一次')
  const written = edits[0].providers['new-api'].models
  assert.equal(written.length, 2)
  assert.equal(written[0].id, 'm-a')
  assert.equal(written[0].name, 'Model A', '端点字段覆盖旧值')
  assert.equal(written[0].contextWindow, 1000)
  assert.equal(written[0].maxTokens, 100)
  assert.deepEqual(written[0].input, ['text', 'image'])
  assert.deepEqual(written[0].reasoningEfforts, { low: 'low', high: 'high' })
  assert.equal(written[1].id, 'm-b')

  // apply: false 只报告，不落盘
  const preview = await tool.execute({ apply: false }, {})
  assert.equal(preview.applied, false)
  assert.equal(edits.length, 1, '预览不许写盘')
  assert.match(preview.summary, /Preview only/)

  // 换掉 volatile ref，下一次调用必须走新端点（证明 readConfig 每次都重新读）
  baseURL = `http://127.0.0.1:${port}/v2/v1`
  const second = await tool.execute({ apply: false }, {})
  assert.equal(second.url, `http://127.0.0.1:${port}/v2/v1/models`)
  assert.deepEqual(seen, ['/v1/models', '/v1/models', '/v2/v1/models'])

  // 行不存在时报错，不静默写坏
  const missing = await tool.execute({ entryId: 'no-such-row' }, {}).then(() => null, (error) => error)
  assert.ok(missing instanceof Error)
  assert.match(missing.message, /no profile row matches/)

  console.log('host tests passed: 端点请求路径、ref 热读、落盘内容与预览都符合预期')
} finally {
  server.close()
}
