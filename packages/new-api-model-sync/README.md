# dsh-new-api-model-sync

把 new-api 的 `GET /v1/models` 清单，转成 DSH 的模型写法（`providers.<provider>.models[]`），
并直接写进当前配置档。端点、凭据名、目标行都能在插件页里改，页面上还能看到目标行现在配了哪些模型。

## 安装

插件市场（Discover）里搜 `dsh-new-api-model-sync`，点安装。或者：

```bash
dsh plugin --profile <你的 profile> add dsh-new-api-model-sync
```

装完重启 DSH（Host 半边的新配置表要重新加载），侧栏 **插件** 里点开这个插件就有配置卡片。

## 插件页（1.1.0 起）

插件详情页的描述下面有一块配置卡片：

| 区域 | 作用 |
| --- | --- |
| 配置表单 | 端点地址、凭据名、provider key、目标行 id、下架即删；点「保存」立即生效，下一次同步就用新值 |
| 当前模型 | 目标行里这个 provider 现在配了哪些模型，逐条列出 id / 名称 / 上下文 / 输出上限 / 输入模态 / 思考档位 |
| 立即同步 | 让 Host 去问端点，合并后写回 `providers.<provider>.models`，并显示新增 / 删除 / 保留的差异 |

「立即同步」走 DSH 的模型发现接口（`llm.discoverModels`），凭据由 Host 侧按 `apiKeyEnv` 解析，
页面不接触密钥。代价是这条接口只回 `id`、名称、上下文、输出上限、输入模态：**新增的模型不会带
`reasoningEfforts`**，需要完整元数据时用下面的 agent 工具。

## 两种用法

### 1. 插件（会话里直接调）

```
new_api_sync_models()
new_api_sync_models({ apply: false })      // 只看 diff + YAML，不落盘
new_api_sync_models({ prune: true })       // 端点已下架的模型也一起删掉
new_api_sync_models({ provider: 'new-api', entryId: 'llm-pi-ai', baseURL: 'http://127.0.0.1:3000/v1' })
```

写入走 `configEditor`，只改 `providers.<provider>.models` 这一项，配置档里别的行、注释、`!!js` 都保留，
改完由 Loader 正常校验并生效，不用重启。这条路径读端点的完整元数据，字段保真（含 `reasoningEfforts`）。

### 2. 命令行（不装插件也能用）

```bash
node cli.mjs                     # 打印可直接粘贴的 profile patch 片段
node cli.mjs --json              # 打印 models[] JSON
node cli.mjs --out models.patch.yml
node cli.mjs --prune --provider new-api --entry llm-pi-ai
```

API Key 解析顺序：`--api-key` → `--api-key-env` → 环境变量 `NEW_API_API_KEY` → `~/.dsh/.credentials.yaml`。

## 字段映射

| new-api `/v1/models` | DSH 模型写法 | 说明 |
| --- | --- | --- |
| `id` | `id` | 必填，原样透传 |
| `name` | `name` | 缺失时退回 `id` |
| `limit.context` | `contextWindow` | 正整数才写 |
| `limit.output` | `maxTokens` | 正整数才写 |
| `modalities.input` | `input: [text, image]` | DSH 只认 `text` / `image`，`video`、`pdf` 丢弃 |
| `reasoning_options[].values`（`type: effort`） | `reasoningEfforts` | `none` → `off: null`，其余同名透传 |
| `reasoning: false` | `reasoningEfforts: false` | 明确关掉推理档位 |
| `compat` 等手写字段 | 原样保留 | 合并时以新发现字段为准，其余键不丢 |

合并规则：发现到的模型按端点顺序排前面，同 id 的旧条目保留手写扩展键，但端点广告的字段（`name`、
`contextWindow`、`maxTokens`、`input`、`reasoningEfforts`）以端点为准覆盖；
端点没再返回的旧模型默认保留（`prune: true` 才删）。

`entryId` 三种写法都能命中运行期 Loader 行：`llm-pi-ai`、`include:llm-pi-ai`、
`@deepseek-ai/dsh-llm-pi-ai`。预览（`apply: false`）会报 `added / removed / kept / changed`
四类计数，`changed` 列出字段会被改写的模型 id。

## 配置项

| 键 | 默认值 | 作用 | 插件页可改 |
| --- | --- | --- | --- |
| `baseURL` | `http://127.0.0.1:3000/v1` | 端点根，带不带 `/v1` 都行 | 是 |
| `apiKeyEnv` | `NEW_API_API_KEY` | 凭据引用名（走 credentials 服务解析） | 是 |
| `provider` | `new-api` | pi-ai 行里的 provider key | 是 |
| `entryId` | `llm-pi-ai` | 承载 providers 的 Loader 行 id | 是 |
| `prune` | `false` | 是否删除端点已下架的模型 | 是 |
| `write` | `true` | 是否落盘（false 只报告） | 否，内部开关 |

页面上能改的五个字段是 volatile：改完立即生效，不用重启插件；`write` 是普通字段，只能写在
`cordis.patch.yml` 的 `config` 里。两种写法都行，配置档里已有的值优先于 schema 默认值。

## 兼容性

`engines.dsh` 声明 `>=0.2.1-rc.1 <0.3.0`。低于 0.2.1 的 DSH 没有 `configEditor`，写入会失败，
但 `apply: false` 的预览和命令行仍然可用。插件页的配置卡片需要 0.2.2 起的
`plugins.bundle.config` 槽位与 `configForms` 服务。

## 文件

- `core.js` — 纯函数：`mapModel` / `mapModels` / `mergeModels` / `renderPatchSnippet` / `fetchModels`
- `index.js` — Host 插件：`Config` 字段表、`readConfig`、注册 `new_api_sync_models`
- `client.js` — 浏览器半边：插件页配置卡片 + 当前模型 + 立即同步（自包含，独立实现合并规则）
- `cli.mjs` — 命令行
- `icon.png` — 图标，取自 `http://thntime.fun:13000/logo.png`（new-api 的 logo）

`test/client.test.mjs` 用同一份夹具断言 `client.js` 的 `planSync` 与 `core.js` 的 `mergeModels`
逐字段一致，防止两边规则漂移。

市场索引条目在仓库根的 `index.json`，不在包内。

## 许可

MIT
