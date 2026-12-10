// index.js — Host plugin: pull the model catalogue of a new-api deployment
// (`GET <baseURL>/models`) and write it into this profile as DSH model entries
// on the pi-ai provider row (`providers.<provider>.models[]`).
//
// The write goes through `configEditor`, so the profile patch keeps its other
// rows, comments and `!!js` expressions, and the change is validated and applied
// by the normal Loader path instead of an out-of-band file edit.
//
// 五个常用字段声明成 volatile：插件页的「配置」表单只暴露 volatile 字段，也只有
// 这样的字段能在页面上改完立即生效（读取时走 .get()，不用重启插件）。`write`
// 是内部开关，保持普通字段，因此不出现在页面上。

import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_API_KEY_ENV,
  DEFAULT_BASE_URL,
  DEFAULT_ENTRY_ID,
  DEFAULT_PROVIDER,
  diffModels,
  fetchModels,
  mergeModels,
  renderPatchSnippet,
} from './core.js'

export const name = 'dsh-new-api-model-sync'
export const inject = ['tools']

const DEFAULTS = {
  baseURL: DEFAULT_BASE_URL,
  apiKeyEnv: DEFAULT_API_KEY_ENV,
  provider: DEFAULT_PROVIDER,
  entryId: DEFAULT_ENTRY_ID,
  prune: false,
  write: true,
}

/** 插件页「配置」表单的字段表：前五个可热改，write 只在配置档里。 */
export const Config = z.object({
  /** 端点根，带不带末尾 /v1 都行。 */
  baseURL: z.string().default(DEFAULT_BASE_URL).volatile(),
  /** 凭据引用名，走 credentials 服务解析。 */
  apiKeyEnv: z.string().default(DEFAULT_API_KEY_ENV).volatile(),
  /** pi-ai 行里的 provider key。 */
  provider: z.string().default(DEFAULT_PROVIDER).volatile(),
  /** 承载 providers 的 Loader 行 id。 */
  entryId: z.string().default(DEFAULT_ENTRY_ID).volatile(),
  /** 是否删掉端点已下架的模型。 */
  prune: z.boolean().default(false).volatile(),
  /** 是否落盘；false 只报告。内部开关，不上页面。 */
  write: z.boolean().default(true),
})

/**
 * 读一份当前配置：volatile 字段在运行期是 ref（有 .get()），普通字段就是值。
 * 每次调用都重新读，这样插件页改完立即生效。
 */
export function readConfig(config) {
  const merged = { ...DEFAULTS }
  for (const [key, value] of Object.entries(config ?? {})) {
    const raw = value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
    if (raw !== undefined && raw !== null && raw !== '') merged[key] = raw
  }
  return merged
}

function findRow(editor, entryId) {
  const rows = editor.configuration?.() ?? []
  const bare = String(entryId ?? '').replace(/^include:/, '')
  for (const id of [entryId, `include:${bare}`, bare]) {
    const hit = rows.find((row) => row?.entry?.id === id)
    if (hit) return hit
  }
  return rows.find((row) => {
    const entryName = row?.entry?.name
    return typeof entryName === 'string' && bare && entryName.includes(bare)
  })
}

function modelsOf(row, provider) {
  const layers = [row?.inherited, row?.override]
  for (const layer of layers) {
    const models = layer?.providers?.[provider]?.models
    if (Array.isArray(models)) return models
  }
  return []
}

async function resolveApiKey(ctx, envName, override) {
  if (override) return { value: override, source: 'argument' }
  const credentials = ctx.get('credentials')
  if (credentials) {
    const resolved = await credentials.resolve(envName).catch(() => undefined)
    if (resolved?.value) return { value: resolved.value, source: resolved.source ?? envName }
  }
  const ambient = globalThis.process?.env?.[envName]
  if (ambient) return { value: ambient, source: 'environment' }
  return { value: undefined, source: 'missing' }
}

export function apply(ctx, config) {
  ctx.effect(() =>
    ctx.tools.register({
      name: 'new_api_sync_models',
      description:
        'Sync the model catalogue of a new-api (OpenAI-compatible) deployment into this profile. ' +
        'Reads GET <baseURL>/models and converts each advertised model into a DSH model entry ' +
        '(id, name, contextWindow, maxTokens, input modalities, reasoningEfforts), merges it over the ' +
        'models already configured on the target pi-ai provider row, and persists the result through the ' +
        'config editor so it applies without a restart. Returns the merged entries plus a paste-ready ' +
        'YAML snippet.',
      parameters: {
        type: 'object',
        properties: {
          apply: {
            type: 'boolean',
            description: 'Persist the merged models into the profile row. false only reports the diff and YAML.',
          },
          prune: {
            type: 'boolean',
            description: 'Remove configured models the endpoint no longer advertises. Defaults to false (keep them).',
          },
          provider: {
            type: 'string',
            description: `Provider key inside the pi-ai row. Defaults to ${DEFAULTS.provider}.`,
          },
          entryId: {
            type: 'string',
            description: `Loader row id holding the provider. Defaults to ${DEFAULTS.entryId}.`,
          },
          baseURL: {
            type: 'string',
            description: `Endpoint root, with or without the trailing /v1. Defaults to ${DEFAULTS.baseURL}.`,
          },
          apiKeyEnv: {
            type: 'string',
            description: `Credential reference name used to authenticate the listing. Defaults to ${DEFAULTS.apiKeyEnv}.`,
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            applied: { type: 'boolean' },
            summary: { type: 'string' },
            url: { type: 'string' },
            provider: { type: 'string' },
            entryId: { type: 'string' },
            discovered: { type: 'array', items: { type: 'object' } },
            models: { type: 'array', items: { type: 'object' } },
            diff: { type: 'object' },
            yaml: { type: 'string' },
            error: { type: 'string' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: String(value?.summary ?? '') }],
      },
      async execute(args = {}, exec) {
        // 每次都重新读：插件页把 baseURL 改了，下一次调用就该走新端点。
        const options = { ...readConfig(config) }
        if (args.apply === false) options.write = false
        if (args.prune !== undefined) options.prune = args.prune === true
        for (const key of ['provider', 'entryId', 'baseURL', 'apiKeyEnv']) {
          if (typeof args[key] === 'string' && args[key].trim()) options[key] = args[key].trim()
        }

        const credential = await resolveApiKey(ctx, options.apiKeyEnv, args.apiKey)
        const listing = await fetchModels({
          baseURL: options.baseURL,
          apiKey: credential.value,
          signal: exec?.signal,
        })

        const editor = ctx.get('configEditor')
        if (!editor) throw new Error('configEditor is unavailable in this profile, so the sync cannot be persisted')
        const row = findRow(editor, options.entryId)
        if (!row) throw new Error(`no profile row matches "${options.entryId}"; pass entryId explicitly`)

        const before = modelsOf(row, options.provider)
        const merged = mergeModels(before, listing.models, { prune: options.prune })
        const diff = diffModels(before, merged)
        const yaml = renderPatchSnippet(merged, {
          provider: options.provider,
          entryId: row.entry?.id ?? options.entryId,
          baseURL: options.baseURL,
        })

        const result = {
          applied: false,
          summary: '',
          url: listing.url,
          provider: options.provider,
          entryId: row.entry?.id ?? options.entryId,
          discovered: listing.models,
          models: merged,
          diff,
          yaml,
        }

        const changedNote = diff.changed.length ? ` Fields would change on ${diff.changed.join(', ')}.` : ''

        if (!options.write) {
          result.summary =
            `Discovered ${listing.models.length} models from ${listing.url} (credential: ${credential.source}). ` +
            `Preview only: ${diff.added.length} added, ${diff.removed.length} removed, ${diff.kept.length} kept.${changedNote} ` +
            'Call again with apply=true to persist.'
          return result
        }

        try {
          await editor.edit(row.entry, (current) => {
            const providers = { ...(current?.providers ?? {}) }
            const profile = { ...(providers[options.provider] ?? {}) }
            profile.models = merged
            providers[options.provider] = profile
            return { ...current, providers }
          })
          result.applied = true
          result.summary =
            `Synced ${listing.models.length} models from ${listing.url} into ${result.entryId}.providers.${options.provider}.models ` +
            `(credential: ${credential.source}). Added ${diff.added.length}, removed ${diff.removed.length}, kept ${diff.kept.length}.` +
            `${diff.changed.length ? ` Updated fields on ${diff.changed.join(', ')}.` : ''} ` +
            'The profile row was updated through the config editor and applies without a restart.'
        } catch (error) {
          result.error = error instanceof Error ? error.message : String(error)
          result.summary =
            `Fetched ${listing.models.length} models from ${listing.url}, but persisting into ${result.entryId} failed: ` +
            `${result.error}. The YAML snippet in this result can be pasted into the profile patch instead.`
        }

        return result
      },
    }),
  )
}
