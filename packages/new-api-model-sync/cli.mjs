#!/usr/bin/env node
// cli.mjs — convert a new-api /v1/models listing into DSH model entries.
//
//   node cli.mjs                       # print a paste-ready profile patch snippet
//   node cli.mjs --json                # print the models[] array as JSON
//   node cli.mjs --out models.patch.yml
//
// Key resolution order: --api-key, --api-key-env, NEW_API_API_KEY, ~/.dsh/.credentials.yaml.

import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_API_KEY_ENV,
  DEFAULT_BASE_URL,
  DEFAULT_ENTRY_ID,
  DEFAULT_PROVIDER,
  fetchModels,
  renderModelsYaml,
  renderPatchSnippet,
} from './core.js'

function parseArgs(argv) {
  const args = { _: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      args._.push(token)
      continue
    }
    const [rawKey, inline] = token.slice(2).split('=', 2)
    const key = rawKey.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    if (inline !== undefined) {
      args[key] = inline
    } else if (argv[index + 1] !== undefined && !argv[index + 1].startsWith('--')) {
      args[key] = argv[index + 1]
      index += 1
    } else {
      args[key] = true
    }
  }
  return args
}

function keyFromCredentials(envName) {
  const path = join(homedir(), '.dsh', '.credentials.yaml')
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  const match = new RegExp(`^\\s*${envName}:\\s*(\\S+)\\s*$`, 'm').exec(text)
  return match?.[1]
}

const args = parseArgs(process.argv.slice(2))
const baseURL = args.baseUrl ?? args.baseURL ?? DEFAULT_BASE_URL
const provider = args.provider ?? DEFAULT_PROVIDER
const entryId = args.entry ?? DEFAULT_ENTRY_ID
const apiKeyEnv = args.apiKeyEnv ?? DEFAULT_API_KEY_ENV
const apiKey = args.apiKey ?? process.env[apiKeyEnv] ?? keyFromCredentials(apiKeyEnv)

const { url, payload, models } = await fetchModels({ baseURL, apiKey })

let text
if (args.json) {
  text = `${JSON.stringify(models, null, 2)}\n`
} else if (args.modelsOnly) {
  text = `${renderModelsYaml(models, '')}\n`
} else {
  text = renderPatchSnippet(models, { provider, entryId, baseURL })
}

if (args.out) {
  writeFileSync(args.out, text, 'utf8')
  process.stderr.write(`wrote ${args.out}\n`)
} else {
  process.stdout.write(text)
}

const endpoints = new Set()
for (const raw of Array.isArray(payload?.data) ? payload.data : []) {
  for (const type of raw?.supported_endpoint_types ?? []) endpoints.add(type)
}
process.stderr.write(
  `source ${url} -> ${models.length} models` +
    (endpoints.size ? ` (endpoints: ${[...endpoints].join(', ')})` : '') +
    (apiKey ? '' : ' [no api key]') +
    '\n',
)
