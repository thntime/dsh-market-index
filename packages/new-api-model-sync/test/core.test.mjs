import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mapModels, mergeModels, diffModels, renderPatchSnippet, normalizeBaseURL } from '../core.js'

const fixture = fileURLToPath(new URL('./fixtures/models-raw.json', import.meta.url))
const raw = JSON.parse(readFileSync(fixture, 'utf8'))
const models = mapModels(raw)
assert.equal(models.length, 9)
const glm = models.find((m) => m.id === 'glm-5.2')
assert.deepEqual(glm, {
  id: 'glm-5.2',
  name: 'GLM-5.2',
  contextWindow: 1000000,
  maxTokens: 131072,
  input: ['text'],
  reasoningEfforts: { high: 'high', max: 'max' },
})
const kimi = models.find((m) => m.id === 'kimi-for-coding')
assert.deepEqual(kimi.input, ['text', 'image'])
assert.deepEqual(Object.keys(kimi.reasoningEfforts), ['off', 'low', 'high', 'max'])
assert.equal(kimi.reasoningEfforts.off, null)

// plain OpenAI shape degrades to id + name + text only
const plain = mapModels({ object: 'list', data: [{ id: 'x-1', object: 'model' }] })
assert.deepEqual(plain, [{ id: 'x-1', name: 'x-1', input: ['text'] }])

// hand-written extras survive a merge, unadvertised entries are kept by default
const previous = [
  { id: 'glm-5.2', name: 'GLM-5.2', maxTokens: 64000, compat: { supportsDeveloperRole: false } },
  { id: 'legacy-model', name: 'Legacy', maxTokens: 8000 },
]
const merged = mergeModels(previous, models)
assert.equal(merged.length, 10)
const mergedGlm = merged.find((m) => m.id === 'glm-5.2')
assert.deepEqual(mergedGlm.compat, { supportsDeveloperRole: false })
assert.equal(mergedGlm.maxTokens, 131072)
assert.ok(merged.some((m) => m.id === 'legacy-model'))

const pruned = mergeModels(previous, models, { prune: true })
assert.equal(pruned.length, 9)
assert.ok(!pruned.some((m) => m.id === 'legacy-model'))

const diff = diffModels(previous, pruned)
assert.deepEqual(diff.removed, ['legacy-model'])
assert.equal(diff.kept.length, 1)
assert.deepEqual(diff.changed, ['glm-5.2'])
assert.equal(diff.added.length, 8)

const richer = mergeModels(previous, models)
assert.ok(diffModels(previous, richer).changed.includes('glm-5.2'))
assert.deepEqual(diffModels([{ id: 'a' }], [{ id: 'a' }]).changed, [])

assert.equal(normalizeBaseURL('http://a:1/v1/'), 'http://a:1/v1')
assert.equal(normalizeBaseURL('http://a:1'), 'http://a:1/v1')

const yaml = renderPatchSnippet(merged.slice(0, 2), { provider: 'new-api', entryId: 'llm-pi-ai', baseURL: 'http://a:1/v1' })
assert.match(yaml, /- id: llm-pi-ai/)
assert.match(yaml, /      new-api:/)
assert.match(yaml, /          - id: glm-5.2/)
assert.match(yaml, /              off: null/)

console.log('core tests passed:', models.length, 'models mapped')
console.log(yaml)
