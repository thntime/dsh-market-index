import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { diffModels, mapModels, mergeModels } from '../core.js'

const PACKAGE = 'dsh-new-api-model-sync'

// ---- 按 lazy-CJS 的约定加载浏览器半边：window.__ModuleLoader__.load 拿到工厂 ----
const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
let definition = null
const windowStub = { __ModuleLoader__: { load(entry) { definition = entry } } }
new Function('window', source)(windowStub)
assert.ok(definition, 'client.js 必须调用 window.__ModuleLoader__.load')
assert.equal(definition.id, PACKAGE, '工厂 id 必须等于包名')

const reactStub = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: () => [undefined, () => {}],
  useEffect: () => {},
}
const module_ = definition.factory((request) => {
  if (request === 'react') return reactStub
  throw new Error('client.js 只允许 require("react")，却要求了 ' + request)
})

// ---- 注册契约：注入的服务 + 注册到 plugins.bundle.config 且 key 是包名 ----
const injected = module_.inject
assert.ok(Array.isArray(injected), 'inject 必须是数组')
for (const service of ['slots', 'configForms', 'remote']) {
  assert.ok(injected.includes(service), '必须 inject ' + service + '（cordis 没 inject 就读 ctx.<服务> 会抛错）')
}

let registration = null
const services = {
  configForms: { get: () => ({ getSnapshot: () => ({ status: 'ready', value: {} }), subscribe: () => () => {} }) },
  // 命名空间属性挂在 remote 上，插件不再单独 inject remote.llm
  remote: { llm: { discoverModels: async () => ({ ok: true, value: [] }) } },
  slots: {
    inject(name, register) {
      assert.equal(name, 'plugins.bundle.config')
      register()
    },
    register(descriptor, component) {
      registration = { descriptor, component }
      return () => {}
    },
  },
}

// 按 cordis 的规矩造一个严格 ctx：没 inject 的服务一读就抛——正是线上那次
// "cannot get property \"remote\" without inject" 的复现条件。
const ctx = new Proxy(services, {
  get(target, key) {
    if (typeof key === 'string' && key in target && !injected.includes(key)) {
      throw new Error('cannot get property "' + key + '" without inject')
    }
    return target[key]
  },
})
module_.apply(ctx)
assert.ok(registration, '必须注册插件页配置卡片')
assert.equal(registration.descriptor.name, 'plugins.bundle.config')
assert.equal(registration.descriptor.key, PACKAGE, 'key 必须是包名，页面按包名找卡片')
assert.equal(typeof registration.component, 'function', '卡片必须是组件函数')

// ---- describeState：两份快照压成页面状态 ----
const ownSnapshot = {
  status: 'ready',
  revision: 3,
  writable: true,
  value: { baseURL: 'http://a:1/v1', apiKeyEnv: 'K', provider: 'new-api', entryId: 'llm-pi-ai', prune: true },
}
const targetSnapshot = {
  status: 'ready',
  revision: 7,
  writable: true,
  value: { providers: { 'new-api': { models: [{ id: 'm1' }, { id: 'm2' }] } } },
}
const state = module_.describeState(ownSnapshot, targetSnapshot)
assert.equal(state.provider, 'new-api')
assert.equal(state.entryId, 'llm-pi-ai')
assert.equal(state.fields.baseURL, 'http://a:1/v1')
assert.equal(state.fields.prune, true)
assert.equal(state.revision, 7, '写回要带目标行自己的 revision')
assert.equal(state.writable, true)
assert.deepEqual(state.models, [{ id: 'm1' }, { id: 'm2' }])

// 目标行读不到 / 还没配这个 provider：给空清单和状态，不许抛
const unavailable = module_.describeState(ownSnapshot, { status: 'unavailable', writable: false })
assert.deepEqual(unavailable.models, [])
assert.equal(unavailable.status, 'unavailable')
assert.equal(unavailable.writable, false)
const blankTarget = module_.describeState(ownSnapshot, { status: 'ready', revision: 1, value: {} })
assert.deepEqual(blankTarget.models, [])
// 自己这行还没有配置时回落默认
const fallback = module_.describeState({ status: 'ready', value: {} }, {})
assert.equal(fallback.provider, 'new-api')
assert.equal(fallback.entryId, 'llm-pi-ai')
assert.equal(fallback.fields.prune, false)

// ---- candidateToModel：发现接口的候选 → DSH 模型写法 ----
assert.deepEqual(
  module_.candidateToModel({ id: 'x', name: ' X ', contextWindow: 10, maxTokens: 5, inputModalities: ['image'] }),
  { id: 'x', name: 'X', contextWindow: 10, maxTokens: 5, input: ['text', 'image'] },
)
assert.deepEqual(module_.candidateToModel({ id: 'y' }), { id: 'y', name: 'y' })
assert.equal(module_.candidateToModel({ name: 'no id' }), undefined)
assert.equal(module_.candidateToModel(null), undefined)

// ---- planSync 必须与 core.js 的合并/差异规则逐字段一致（独立实现，不许复用 core） ----
const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/models-raw.json', import.meta.url)), 'utf8'))
const discovered = mapModels(fixture)
const previous = [
  { id: 'glm-5.2', name: 'GLM-5.2', maxTokens: 64000, compat: { supportsDeveloperRole: false } },
  { id: 'legacy-model', name: 'Legacy', maxTokens: 8000 },
]
for (const prune of [false, true]) {
  const expected = mergeModels(previous, discovered, { prune })
  const plan = module_.planSync({ current: previous, candidates: discovered, prune })
  assert.deepEqual(plan.merged, expected, 'prune=' + prune + ' 时合并结果必须与 core.mergeModels 一致')
  assert.deepEqual(plan.diff, diffModels(previous, expected), 'prune=' + prune + ' 时差异必须与 core.diffModels 一致')
}

// 边界：空清单、重复 id、缺字段候选
assert.deepEqual(module_.planSync({}).merged, [])
assert.deepEqual(module_.planSync({ current: [{ id: 'a' }] }).merged, [{ id: 'a' }])
assert.equal(module_.planSync({ candidates: [{ id: 'a' }, { id: 'a' }] }).merged.length, 1)
assert.deepEqual(module_.planSync({ candidates: [{ id: 'a' }], current: [{ id: 'b' }], prune: true }).diff.removed, ['b'])

console.log('client tests passed: 工厂/槽位注册、describeState、candidateToModel、planSync 与 core 逐字段一致')
