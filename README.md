# dsh-market-index

thntime 的 DSH（DeepSeek Harness）插件仓库：一个市场索引，加上所有自建插件的源码。

索引给插件管理器的「发现」（Discover）用，源码按 monorepo 组织，一个插件一个目录。

## 怎么用

1. 打开 **Plugins**，在 **Experimental plugins** 旁点 **More**，打开 **Custom plugin markets**
2. 进 **Discover** 标签，选 **Add index source**，填：

```
https://thntime.github.io/dsh-market-index/index.json
```

3. 列表里出现插件后点 **Install**，DSH 会自己检查兼容性再装

## 结构

```
index.json                  市场索引（GitHub Pages 从 main 根目录发布）
packages/
  new-api-model-sync/       dsh-new-api-model-sync
  web-workbuddy/            dsh-web-workbuddy
```

## 收录

| 目录 | 包名 | 安装来源 | 说明 |
| --- | --- | --- | --- |
| [packages/new-api-model-sync](packages/new-api-model-sync) | `dsh-new-api-model-sync` | npm | 把 new-api 的 `/v1/models` 清单同步成 DSH 模型条目，写入走 configEditor，不用重启 |
| [packages/web-workbuddy](packages/web-workbuddy) | `dsh-web-workbuddy` | npm | 注册网页获取与搜索两个提供方，抓取走 `/v1/tools/fetch`、搜索走 `/v1/tools/search`，都经自建 WorkBuddy 网关 |

## 加一个插件

1. 在 `packages/<目录名>/` 建包，`package.json` 里声明 `dsh.bundle`，写 `cordis.patch.yml` 和入口模块
2. 在 `index.json` 的 `plugins` 数组里加一条，`source` 二选一：
   - npm 发布：`{ "type": "npm" }`
   - 留在本仓：`{ "type": "git", "url": "https://github.com/thntime/dsh-market-index", "commit": "<40 位 sha>", "path": "packages/<目录名>" }`
3. 提交推送，等 Pages 重建（约一分钟）

新增目录不需要改任何构建配置：DSH 直接从 git 的 `path` 子目录安装，`pnpm` 会自己装子包的依赖。

## 发版

- **npm 型**：`cd packages/<目录名> && pnpm publish`。包名不变，`repository.directory` 已指向本仓子目录；新包首次发布会先出现 `0.0.0-stage` 占位，审核放行后才变正式版本
- **git 型**：代码提交后，把 `index.json` 里该版本的 `commit` 换成新提交的 sha。两次提交是有意的——索引里钉的 commit 必须已经包含 `packages/` 下的代码
- 版本号按 SemVer 走，`engines.dsh` 要和包自身 `package.json` 的声明一致

## 索引格式

`index.json` 是市场索引，`format: 1`。每条插件带 `name`（npm 包名）、`repository`、`versions[].source` 和 `engines.dsh` 兼容区间；图标目前内联成 `data:` URL。

完整字段说明见 DSH 文档 `docs/user/guide/plugin-market.zh.md`。

## 许可

MIT
