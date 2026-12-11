# dsh-web-workbuddy

在 DSH 的「网页搜索提供方」和「网页获取提供方」下拉里各加一项 **WorkBuddy 网页网关**，
选中后模型的 `web_search` / `web_fetch` 不再直连目标站点，而是走你自建的 workbuddy 网关。

## 它做什么

DSH 的 web 能力是一个 seam（`ctx.web`）：搜索与抓取动作本身由「提供方」插件完成，seam
只负责选谁去做。本插件注册两个提供方：

- `workbuddy`（抓取）：把 `web_fetch` 转成网关的 `POST /v1/tools/fetch`，再把正文交回 seam。
- `workbuddy-search`（搜索）：把 `web_search` 转成网关的 `POST /v1/tools/search`，把
  `results[]` 映射成 seam 的 `sources[]`（url、title、snippet、publishedAt）。

能力全部复用网关：防 SSRF 的 URL 守卫、编码推断、二进制拒收、结果缓存、多引擎调度；
走 WorkBuddy 官方 `/agenttool` 后端时还会把页面转成带标题的 markdown。

## 装法

插件市场（Discover，索引源 `https://thntime.github.io/dsh-market-index/index.json`）
里搜 **WorkBuddy 网页获取** 直接装。或者从 npm 装：

```
dsh plugin --profile <你的 profile> add dsh-web-workbuddy
```

也可以手动指到本仓的子目录（git 源）：

```
dsh plugin --profile desktop add "git+https://github.com/thntime/dsh-market-index.git#main&path:/packages/web-workbuddy"
```

或者把仓库克隆到本地，用插件页的「添加插件」选 `packages/web-workbuddy` 目录。

## 配置

插件页 → 本插件 → **配置**，四个字段：

| 字段 | 默认值 | 含义 |
|---|---|---|
| 网关地址 | `http://127.0.0.1:8788` | 末尾斜杠会被去掉 |
| API Key | 空 | 直接填网关的 key；优先于下面那个环境变量 |
| API Key 环境变量名 | `WB_HUB_API_KEY` | API Key 留空时从这个环境变量读 |
| 超时（毫秒） | `30000` | 单次搜索或抓取超时 |

写进去的是配置的「用户层」，覆盖插件自带的默认值；在插件页保存即生效，不需要重启。

搜索默认不会自己生效：DSH 的「网页搜索提供方」还是「自动选择」时按模型路由挑，非
DeepSeek 模型会落到 DeepSeek Search API。要么在「设置 → 网页搜索与获取」里把它选成
**WorkBuddy 网页网关**，要么在 profile 的 `web` 行写 `searchProvider: workbuddy-search`。

## 网关侧要求

网关必须提供 `POST /v1/tools/fetch`（上游 v2.1.4 起）和 `POST /v1/tools/search`
（上游 v2.3.8 起），并且面板「设置 → 网页工具网关」里的 **启用网页工具网关** 要打开，
否则回 `404 endpoint_disabled: web gateway is turned off`。

搜索还要求网关至少有一个可用的 search provider：面板里 `local-engines`（多引擎，
不需要账号）或 `workbuddy` / `agentic`（需要账号池里有可用账号）。一个都没有时网关回
`502 all_providers_failed: no web provider could serve this request`。

搜索请求只发 `query` 与 `max_results`（1..50，缺省 5）：网关按白名单校验字段，
多一个字段就回 `400 unexpected_field`。

## 已知边界

- 搜索结果是网关归一后的形状：没有 url 的行直接丢掉，`content` 不转给 DSH（seam 的
  source 只有 snippet / summary 两种摘录），`degraded`、`elapsed_ms` 也一并丢弃。
- 网关不返回目标站的 HTTP 状态码：非 2xx 在网关侧就变成 502，所以抓取的
  `statusCode` 恒为 200。
- 正文统一按纯文本交给 DSH（seam 的 body 只有 `html` / `text` 两种）。
- 网关每次抓取前会解析目标域名，那台机器的 DNS 不稳时表现为
  `400 blocked_url: could not resolve <host> (gaierror)`。

## 许可

MIT
