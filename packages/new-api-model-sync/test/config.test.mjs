import assert from 'node:assert/strict'
import { Config, readConfig } from '../index.js'
import { DEFAULT_API_KEY_ENV, DEFAULT_BASE_URL, DEFAULT_ENTRY_ID, DEFAULT_PROVIDER } from '../core.js'

// ---- 表单字段：五个 volatile 才会上插件页，write 保持普通字段 ----
const dict = Config.dict
assert.ok(dict, 'Config 必须是 object schema')
for (const key of ['baseURL', 'apiKeyEnv', 'provider', 'entryId', 'prune']) {
  assert.ok(dict[key], key + ' 必须出现在 Config 里')
  assert.equal(dict[key].meta.volatile, true, key + ' 必须是 volatile，否则插件页看不到')
}
assert.ok(dict.write, 'write 仍然要能被配置档写')
assert.notEqual(dict.write.meta.volatile, true, 'write 是内部开关，不该出现在插件页')

// ---- 默认值必须与 core.js 的常量一致 ----
assert.equal(dict.baseURL.meta.default, DEFAULT_BASE_URL)
assert.equal(dict.apiKeyEnv.meta.default, DEFAULT_API_KEY_ENV)
assert.equal(dict.provider.meta.default, DEFAULT_PROVIDER)
assert.equal(dict.entryId.meta.default, DEFAULT_ENTRY_ID)
assert.equal(dict.prune.meta.default, false)
assert.equal(dict.write.meta.default, true)
// volatile 字段解析出来是 ref（有 .get()），普通字段就是值——readConfig 必须两种都吃
const resolved = Config({})
for (const key of ['baseURL', 'apiKeyEnv', 'provider', 'entryId', 'prune']) {
  assert.equal(typeof resolved[key].get, 'function', key + ' 解析后应该是可读的 ref')
}
assert.equal(resolved.baseURL.get(), DEFAULT_BASE_URL)
assert.equal(resolved.apiKeyEnv.get(), DEFAULT_API_KEY_ENV)
assert.equal(resolved.provider.get(), DEFAULT_PROVIDER)
assert.equal(resolved.entryId.get(), DEFAULT_ENTRY_ID)
assert.equal(resolved.prune.get(), false)
assert.equal(resolved.write, true, '普通字段解析出来是值')

// ---- readConfig：普通值（配置档）与 volatile ref（运行期）都要读对 ----
const defaults = {
  baseURL: DEFAULT_BASE_URL,
  apiKeyEnv: DEFAULT_API_KEY_ENV,
  provider: DEFAULT_PROVIDER,
  entryId: DEFAULT_ENTRY_ID,
  prune: false,
  write: true,
}
assert.deepEqual(readConfig(), defaults)
assert.deepEqual(readConfig(undefined), defaults)
assert.deepEqual(readConfig({}), defaults)

const plain = readConfig({ baseURL: 'http://plain:1/v1', prune: true, write: false })
assert.equal(plain.baseURL, 'http://plain:1/v1')
assert.equal(plain.prune, true)
assert.equal(plain.write, false)
assert.equal(plain.provider, DEFAULT_PROVIDER)

const ref = (value) => ({ get: () => value })
const live = readConfig({
  baseURL: ref('http://ref:2/v1'),
  apiKeyEnv: ref('OTHER_KEY'),
  provider: ref('other'),
  entryId: ref('other-row'),
  prune: ref(true),
  write: ref(false),
})
assert.deepEqual(live, {
  baseURL: 'http://ref:2/v1',
  apiKeyEnv: 'OTHER_KEY',
  provider: 'other',
  entryId: 'other-row',
  prune: true,
  write: false,
})

// ---- 空值回落默认：ref 里是空串 / null 时不能把配置读成空 ----
assert.equal(readConfig({ baseURL: '', provider: null }).baseURL, DEFAULT_BASE_URL)
assert.equal(readConfig({ baseURL: ref(''), provider: ref(null) }).provider, DEFAULT_PROVIDER)
// false 不能被当成空值丢掉
assert.equal(readConfig({ prune: false }).prune, false)
assert.equal(readConfig({ prune: ref(false) }).prune, false)

console.log('config tests passed: 5 volatile fields, write stays ordinary, readConfig handles plain and ref values')
