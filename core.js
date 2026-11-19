// core.js — pure conversion between a new-api `/v1/models` payload and the
// DSH model-entry shape used by `@deepseek-ai/dsh-llm-pi-ai` (providers.<id>.models[]).
//
// DSH entry fields (see the llm-pi-ai Config schema):
//   id               string   required, the exact provider model id
//   name             string   display name
//   contextWindow    integer  > 0
//   maxTokens        integer  > 0
//   input            ('text' | 'image')[]
//   reasoningEfforts false | { off|minimal|low|medium|high|xhigh|max: string | null }
//   compat           {...}    not derivable from discovery; preserved when already present
//
// new-api (Calcium-Ion/new-api) `GET /v1/models` answers:
//   { object, success, data: [{ id, name, description, created, owned_by,
//     supported_endpoint_types, attachment, reasoning, reasoning_options: [{ type: 'effort', values: [...] }],
//     modalities: { input: ['text','image','video','pdf'], output: [...] },
//     limit: { context, output }, cost, groups }] }
// A plain OpenAI-compatible endpoint answers only `{ id, object, created, owned_by }`,
// so every derived field below is optional and the mapping degrades to id + name.

/** new-api effort value -> DSH reasoningEfforts key. */
const EFFORT_KEY = {
  none: 'off',
  off: 'off',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
}

/** DSH accepts exactly these two input modalities. */
const DSH_MODALITIES = ['text', 'image']

export const DEFAULT_BASE_URL = 'http://127.0.0.1:3000/v1'
export const DEFAULT_PROVIDER = 'new-api'
export const DEFAULT_ENTRY_ID = 'llm-pi-ai'
export const DEFAULT_API_KEY_ENV = 'NEW_API_API_KEY'

/** `http://host:3000`, `http://host:3000/` and `http://host:3000/v1` all become the `/v1` root. */
export function normalizeBaseURL(baseURL) {
  const trimmed = String(baseURL ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('baseURL is required, e.g. http://127.0.0.1:3000/v1')
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`
}

export function modelsURL(baseURL) {
  return `${normalizeBaseURL(baseURL)}/models`
}

function positiveInteger(value) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : undefined
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function reasoningEfforts(raw) {
  if (raw?.reasoning === false) return false
  const options = Array.isArray(raw?.reasoning_options) ? raw.reasoning_options : []
  const efforts = {}
  for (const option of options) {
    if (!option || (option.type !== undefined && option.type !== 'effort')) continue
    const values = Array.isArray(option.values) ? option.values : []
    for (const value of values) {
      const key = EFFORT_KEY[String(value).toLowerCase()]
      if (!key) continue
      efforts[key] = key === 'off' ? null : key
    }
  }
  return Object.keys(efforts).length ? sortEfforts(efforts) : undefined
}

const EFFORT_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

function sortEfforts(efforts) {
  const ordered = {}
  for (const key of EFFORT_ORDER) if (key in efforts) ordered[key] = efforts[key]
  return ordered
}

/**
 * Convert one advertised model into a DSH model entry.
 * Returns `undefined` when the payload carries no usable id.
 */
export function mapModel(raw) {
  const id = nonEmptyString(raw?.id)
  if (!id) return undefined
  const entry = { id, name: nonEmptyString(raw?.name) ?? id }
  const contextWindow = positiveInteger(raw?.limit?.context)
  if (contextWindow) entry.contextWindow = contextWindow
  const maxTokens = positiveInteger(raw?.limit?.output)
  if (maxTokens) entry.maxTokens = maxTokens
  const declared = Array.isArray(raw?.modalities?.input) ? raw.modalities.input : []
  entry.input = DSH_MODALITIES.filter((modality) => modality === 'text' || declared.includes(modality))
  const efforts = reasoningEfforts(raw)
  if (efforts !== undefined) entry.reasoningEfforts = efforts
  return entry
}

/** Map a whole `/v1/models` payload (or a bare array), de-duplicated in endpoint order. */
export function mapModels(payload) {
  const list = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : []
  const models = []
  const seen = new Set()
  for (const raw of list) {
    const model = mapModel(raw)
    if (!model || seen.has(model.id)) continue
    seen.add(model.id)
    models.push(model)
  }
  return models
}

/**
 * Merge freshly discovered entries over the ones already configured.
 * Discovered fields win, hand-written extras (`compat`, custom `maxTokens`, ...) survive,
 * and entries the endpoint no longer advertises are kept unless `prune` is set.
 */
export function mergeModels(previous, discovered, { prune = false } = {}) {
  const existing = new Map()
  for (const model of Array.isArray(previous) ? previous : []) {
    if (model && typeof model.id === 'string') existing.set(model.id, model)
  }
  const merged = []
  const seen = new Set()
  for (const model of discovered) {
    if (seen.has(model.id)) continue
    seen.add(model.id)
    const before = existing.get(model.id)
    merged.push(before ? { ...before, ...model } : model)
  }
  if (!prune) {
    for (const [id, model] of existing) if (!seen.has(id)) merged.push(model)
  }
  return merged
}

/** Counts describing one merge, for reporting. */
export function diffModels(previous, merged) {
  const existing = new Map()
  for (const model of Array.isArray(previous) ? previous : []) {
    if (model && typeof model.id === 'string') existing.set(model.id, model)
  }
  const after = new Set(merged.map((model) => model.id))
  const kept = [...after].filter((id) => existing.has(id))
  return {
    added: [...after].filter((id) => !existing.has(id)),
    removed: [...existing.keys()].filter((id) => !after.has(id)),
    kept,
    changed: kept.filter((id) => JSON.stringify(existing.get(id)) !== JSON.stringify(merged.find((model) => model.id === id))),
  }
}

function yamlScalar(value) {
  if (value === null) return 'null'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  const text = String(value)
  return /^[A-Za-z0-9][A-Za-z0-9 ._+()/-]*$/.test(text) ? text : JSON.stringify(text)
}

/** Render one models[] array as YAML lines indented by `indent`. */
export function renderModelsYaml(models, indent = '        ') {
  const lines = []
  for (const model of models) {
    lines.push(`${indent}- id: ${yamlScalar(model.id)}`)
    const inner = `${indent}  `
    if (model.name !== undefined) lines.push(`${inner}name: ${yamlScalar(model.name)}`)
    if (model.contextWindow !== undefined) lines.push(`${inner}contextWindow: ${model.contextWindow}`)
    if (model.maxTokens !== undefined) lines.push(`${inner}maxTokens: ${model.maxTokens}`)
    if (Array.isArray(model.input) && model.input.length) {
      lines.push(`${inner}input:`)
      for (const modality of model.input) lines.push(`${inner}  - ${modality}`)
    }
    if (model.reasoningEfforts === false) {
      lines.push(`${inner}reasoningEfforts: false`)
    } else if (model.reasoningEfforts && typeof model.reasoningEfforts === 'object') {
      lines.push(`${inner}reasoningEfforts:`)
      for (const [key, value] of Object.entries(model.reasoningEfforts)) {
        lines.push(`${inner}  ${key}: ${yamlScalar(value)}`)
      }
    }
    for (const [key, value] of Object.entries(model)) {
      if (['id', 'name', 'contextWindow', 'maxTokens', 'input', 'reasoningEfforts'].includes(key)) continue
      lines.push(`${inner}${key}: ${JSON.stringify(value)}`)
    }
  }
  return lines.join('\n')
}

/** Render a paste-ready profile patch row for the pi-ai entry. */
export function renderPatchSnippet(models, { provider = DEFAULT_PROVIDER, entryId = DEFAULT_ENTRY_ID, baseURL } = {}) {
  const header = [
    '# Paste into the profile patch layer (cordis.patch.yml).',
    `- id: ${entryId}`,
    '  config:',
    '    providers:',
    `      ${provider}:`,
  ]
  if (baseURL) header.push(`        baseURL: ${yamlScalar(normalizeBaseURL(baseURL))}`)
  header.push('        models:')
  return `${header.join('\n')}\n${renderModelsYaml(models, '          ')}\n`
}

/**
 * GET <baseURL>/models and return the mapped DSH entries plus the raw payload.
 * `apiKey` may be omitted for endpoints that do not require auth.
 */
export async function fetchModels({ baseURL, apiKey, signal, fetchImpl = globalThis.fetch } = {}) {
  const url = modelsURL(baseURL)
  const headers = { Accept: 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  const response = await fetchImpl(url, { headers, signal })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`GET ${url} -> ${response.status} ${response.statusText}${body ? `: ${body.slice(0, 300)}` : ''}`)
  }
  const payload = await response.json()
  return { url, payload, models: mapModels(payload) }
}
