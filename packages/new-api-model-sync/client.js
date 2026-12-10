/**
 * 插件的浏览器半边：在「插件」页的插件详情里挂一块配置卡片。
 *
 * 注册进 plugins.bundle.config（key = 包名），页面把它画在描述和行列表之间。
 * 卡片做三件事：
 *   1. 改本插件那 5 个 volatile 配置字段（baseURL / apiKeyEnv / provider / entryId / prune）；
 *   2. 显示目标 pi-ai 行里这个 provider 现在配了哪些模型（只读，随配置档实时变）；
 *   3. 「立即同步」：让 Host 去问端点（凭据在 Host 侧解析，页面不碰密钥），
 *      按 core.js 同一套规则合并，再把 providers.<provider>.models 写回目标行。
 *
 * 这是自包含的 CJS 工厂（window.__ModuleLoader__ 的 lazy-CJS 模型），不能 import
 * 本地文件，所以合并规则在这里独立实现一份；test/client.test.mjs 用同一份夹具
 * 断言它与 core.js 的 mergeModels 逐字节一致。
 */
window.__ModuleLoader__.load({
  id: 'dsh-new-api-model-sync',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect

    /** 必须和 package.json 的 name 一致。 */
    const PACKAGE_NAME = 'dsh-new-api-model-sync'
    /** Host 上这一行的 id，也是它的设置命名空间。 */
    const ROW_ID = 'new-api-model-sync'
    /** 目标行 / 发现命名空间的兜底值，和 Host 侧默认一致。 */
    const FALLBACK_ENTRY = 'llm-pi-ai'
    const FALLBACK_PROVIDER = 'new-api'

    /** 页面上可改的字段；write 是内部开关，故意不出现。 */
    const FIELDS = [
      { key: 'baseURL', label: '端点地址', hint: '带不带末尾 /v1 都行，例如 http://thntime.fun:13000/v1', kind: 'text' },
      { key: 'apiKeyEnv', label: '凭据名', hint: '走 credentials 服务解析的引用名', kind: 'text' },
      { key: 'provider', label: 'provider key', hint: 'pi-ai 行里这个端点的名字', kind: 'text' },
      { key: 'entryId', label: '目标行 id', hint: '承载 providers 的 Loader 行，例如 llm-pi-ai', kind: 'text' },
      { key: 'prune', label: '下架即删', hint: '打开后，端点不再返回的模型会从配置里删掉', kind: 'boolean' },
    ]

    // ---------- 纯函数（导出给测试，页面只用它们） ----------

    /** 快照里的已接受配置段；读不到就是空对象。 */
    function sectionOf(snapshot) {
      const value = snapshot && snapshot.value
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    }

    /** 目标行快照里某个 provider 的 models 数组。 */
    function modelsOf(snapshot, provider) {
      const section = sectionOf(snapshot)
      const providers = section.providers
      const profile = providers && typeof providers === 'object' ? providers[provider] : undefined
      return profile && Array.isArray(profile.models) ? profile.models : []
    }

    /** 把两份快照压成页面要画的状态。 */
    function describeState(ownSnapshot, targetSnapshot) {
      const own = sectionOf(ownSnapshot)
      const provider = typeof own.provider === 'string' && own.provider.trim() ? own.provider.trim() : FALLBACK_PROVIDER
      const entryId = typeof own.entryId === 'string' && own.entryId.trim() ? own.entryId.trim() : FALLBACK_ENTRY
      const target = targetSnapshot || {}
      return {
        fields: {
          baseURL: typeof own.baseURL === 'string' ? own.baseURL : '',
          apiKeyEnv: typeof own.apiKeyEnv === 'string' ? own.apiKeyEnv : '',
          provider,
          entryId,
          prune: own.prune === true,
        },
        provider,
        entryId,
        status: typeof target.status === 'string' ? target.status : 'loading',
        writable: target.writable === true,
        revision: target.revision,
        models: modelsOf(target, provider),
      }
    }

    /** 把发现接口的一条候选换成 DSH 模型写法；端点没声明输入模态就不写 input。 */
    function candidateToModel(candidate) {
      if (!candidate || typeof candidate.id !== 'string' || !candidate.id) return undefined
      const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim() : candidate.id
      const entry = { id: candidate.id, name }
      if (Number.isInteger(candidate.contextWindow) && candidate.contextWindow > 0) entry.contextWindow = candidate.contextWindow
      if (Number.isInteger(candidate.maxTokens) && candidate.maxTokens > 0) entry.maxTokens = candidate.maxTokens
      const declared = Array.isArray(candidate.inputModalities) ? candidate.inputModalities : []
      // 和 core.js 的 mapModel 同规则：text 永远在，image 只在端点声明时加。
      if (declared.length) entry.input = ['text', ...(declared.includes('image') ? ['image'] : [])]
      return entry
    }

    /** core.js mergeModels / diffModels 的浏览器侧实现，规则与顺序必须一致。 */
    function planSync({ current = [], candidates = [], prune = false } = {}) {
      const existing = new Map()
      for (const model of Array.isArray(current) ? current : []) {
        if (model && typeof model.id === 'string') existing.set(model.id, model)
      }
      const merged = []
      const seen = new Set()
      for (const model of Array.isArray(candidates) ? candidates : []) {
        if (!model) continue
        if (seen.has(model.id)) continue
        seen.add(model.id)
        const before = existing.get(model.id)
        merged.push(before ? { ...before, ...model } : model)
      }
      if (!prune) {
        for (const [id, model] of existing) if (!seen.has(id)) merged.push(model)
      }
      const after = new Set(merged.map((model) => model.id))
      const kept = [...after].filter((id) => existing.has(id))
      const diff = {
        added: [...after].filter((id) => !existing.has(id)),
        removed: [...existing.keys()].filter((id) => !after.has(id)),
        kept,
        changed: kept.filter((id) => JSON.stringify(existing.get(id)) !== JSON.stringify(merged.find((model) => model.id === id))),
      }
      return { merged, diff }
    }

    // ---------- 页面 ----------

    /** apply 里抓到的服务，卡片组件直接用。 */
    let shared = null

    const box = { display: 'flex', flexDirection: 'column', gap: '14px', padding: '8px 0 4px', color: 'inherit', fontSize: '13px' }
    const rowStyle = { display: 'grid', gridTemplateColumns: '130px minmax(0, 1fr)', gap: '12px', alignItems: 'center' }
    const labelStyle = { color: 'inherit', opacity: 0.75 }
    const inputStyle = {
      width: '100%', boxSizing: 'border-box', padding: '6px 9px', borderRadius: '7px',
      border: '1px solid rgba(127,127,127,0.45)', background: 'transparent', color: 'inherit', font: 'inherit', outline: 'none',
    }
    const hintStyle = { opacity: 0.55, fontSize: '12px', marginTop: '3px' }
    const buttonStyle = {
      alignSelf: 'flex-start', padding: '6px 16px', borderRadius: '7px',
      border: '1px solid rgba(127,127,127,0.45)', background: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer',
    }
    const headStyle = { opacity: 0.75, fontSize: '12px', letterSpacing: '0.02em' }
    const listStyle = { display: 'flex', flexDirection: 'column', gap: '6px' }
    const itemStyle = {
      display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: '10px',
      padding: '6px 9px', borderRadius: '7px', border: '1px solid rgba(127,127,127,0.25)',
    }
    const monoStyle = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12px' }

    /** 订阅一个 ConfigForm 的快照。 */
    function useFormSnapshot(form) {
      const [snapshot, setSnapshot] = useState(() => (form ? form.getSnapshot() : { status: 'unavailable' }))
      useEffect(() => {
        if (!form) return undefined
        setSnapshot(form.getSnapshot())
        return form.subscribe(() => { setSnapshot(form.getSnapshot()) })
      }, [form])
      return snapshot
    }

    /** 一个模型一行摘要：上下文 / 输出上限 / 输入 / 思考档位。 */
    function modelFacts(model) {
      const facts = []
      if (model.contextWindow) facts.push('上下文 ' + model.contextWindow)
      if (model.maxTokens) facts.push('输出 ' + model.maxTokens)
      if (Array.isArray(model.input) && model.input.length) facts.push('输入 ' + model.input.join('/'))
      if (model.reasoningEfforts === false) facts.push('无思考档位')
      else if (model.reasoningEfforts && typeof model.reasoningEfforts === 'object') {
        const keys = Object.keys(model.reasoningEfforts)
        if (keys.length) facts.push('档位 ' + keys.join('/'))
      }
      return facts.join(' · ')
    }

    function ConfigCard() {
      const ownForm = shared.configForms.get(ROW_ID)
      const ownSnapshot = useFormSnapshot(ownForm)
      const state = describeState(ownSnapshot)
      const targetForm = shared.configForms.get(state.entryId)
      const targetSnapshot = useFormSnapshot(targetForm)
      const view = describeState(ownSnapshot, targetSnapshot)
      const revision = ownSnapshot && ownSnapshot.revision

      const [draft, setDraft] = useState(null)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const [syncing, setSyncing] = useState(false)
      const [diff, setDiff] = useState(null)

      useEffect(() => {
        const next = {}
        for (const field of FIELDS) {
          const value = view.fields[field.key]
          next[field.key] = field.kind === 'boolean' ? value === true : String(value === undefined ? '' : value)
        }
        setDraft(next)
        setNotice('')
        setDiff(null)
      }, [revision])

      if (!draft) return h('div', { style: box }, '正在读取配置…')

      const edit = (key) => (event) => {
        const next = Object.assign({}, draft)
        next[key] = event.target.value
        setDraft(next)
      }

      const toggle = (key) => () => {
        const next = Object.assign({}, draft)
        next[key] = !next[key]
        setDraft(next)
      }

      const save = async () => {
        setBusy(true)
        setNotice('')
        try {
          let wrote = 0
          for (const field of FIELDS) {
            const raw = draft[field.key]
            const value = field.kind === 'boolean' ? raw === true : String(raw)
            const before = view.fields[field.key]
            if (field.kind === 'boolean' ? before === value : String(before === undefined ? '' : before) === value) continue
            const ok = await ownForm.set(field.key, value)
            if (!ok) {
              setNotice('宿主拒绝了「' + field.label + '」')
              return
            }
            wrote += 1
          }
          setNotice(wrote === 0 ? '没有改动' : '已保存，下一次同步就用新配置')
        } catch (error) {
          setNotice('保存失败：' + (error && error.message ? error.message : String(error)))
        } finally {
          setBusy(false)
        }
      }

      const sync = async () => {
        setSyncing(true)
        setNotice('')
        setDiff(null)
        try {
          const now = describeState(ownForm.getSnapshot(), targetForm.getSnapshot())
          // 命名空间属性在这里才取：它可能比插件晚挂载。
          const llm = shared.remote && shared.remote.llm
          if (!llm || typeof llm.discoverModels !== 'function') {
            setNotice('这台 DSH 的模型发现接口还没就绪，稍后再点；也可以让 agent 调 new_api_sync_models')
            return
          }
          const answer = await llm.discoverModels(now.entryId, {
            provider: now.provider,
            baseURL: now.fields.baseURL,
            api: 'openai-completions',
          })
          if (!answer || !answer.ok) {
            setNotice('端点拒绝：' + (answer && answer.error ? answer.error.message : '未知原因'))
            return
          }
          const candidates = (Array.isArray(answer.value) ? answer.value : []).map(candidateToModel).filter(Boolean)
          const plan = planSync({ current: now.models, candidates, prune: now.fields.prune })
          setDiff(plan.diff)
          if (!now.writable) {
            setNotice('目标行当前不可写（可能被更高层配置覆盖），没有写回')
            return
          }
          const ok = await targetForm.mutate([
            { op: 'set', path: ['providers', now.provider, 'models'], value: plan.merged },
          ], now.revision)
          if (!ok) {
            setNotice('宿主拒绝了这次写入，目标行没有变化')
            return
          }
          setNotice('已写回 ' + now.entryId + '.providers.' + now.provider + '.models：新增 ' + plan.diff.added.length
            + '、删除 ' + plan.diff.removed.length + '、保留 ' + plan.diff.kept.length + '（立即生效，不用重启）')
        } catch (error) {
          setNotice('同步失败：' + (error && error.message ? error.message : String(error)))
        } finally {
          setSyncing(false)
        }
      }

      const rows = FIELDS.map((field) => h('div', { key: field.key, style: rowStyle },
        h('div', { style: labelStyle }, field.label),
        h('div', null,
          field.kind === 'boolean'
            ? h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: draft[field.key] === true, disabled: busy || syncing, onChange: toggle(field.key) }),
              h('span', { style: hintStyle }, field.hint))
            : h('input', {
              type: 'text',
              style: inputStyle,
              value: draft[field.key],
              disabled: busy || syncing,
              spellCheck: false,
              onChange: edit(field.key),
            }),
          field.kind === 'boolean' ? null : h('div', { style: hintStyle }, field.hint))))

      const modelRows = view.models.length === 0
        ? [h('div', { key: 'empty', style: hintStyle },
          view.status === 'unavailable'
            ? '读不到 ' + view.entryId + ' 这一行的配置（行 id 不对，或它没提供可读配置）'
            : '这一行现在还没有配 ' + view.provider + ' 的模型')]
        : view.models.map((model, index) => h('div', { key: model.id || String(index), style: itemStyle },
          h('div', null,
            h('div', { style: monoStyle }, String(model.id || '')),
            h('div', { style: hintStyle }, String(model.name || model.id || ''))),
          h('div', { style: hintStyle }, modelFacts(model) || '—')))

      const diffLine = diff
        ? '本次差异：新增 ' + diff.added.length + '（' + (diff.added.join(', ') || '无') + '）· 删除 '
          + diff.removed.length + '（' + (diff.removed.join(', ') || '无') + '）· 保留 ' + diff.kept.length
          + (diff.changed.length ? ' · 字段变化 ' + diff.changed.join(', ') : '')
        : ''

      return h('div', { style: box },
        rows,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
          h('button', { style: buttonStyle, disabled: busy || syncing, onClick: save }, busy ? '保存中…' : '保存'),
          notice ? h('span', { style: { opacity: 0.7 } }, notice) : null),
        h('div', { style: headStyle }, '当前模型（' + view.provider + ' @ ' + view.entryId + '，' + view.models.length + ' 个）'),
        h('div', { style: listStyle }, modelRows),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
          h('button', { style: buttonStyle, disabled: busy || syncing, onClick: sync },
            syncing ? '同步中…' : '立即同步'),
          h('span', { style: hintStyle }, '让 Host 去问端点，按端点广告的字段合并后写回上面这一行')),
        diffLine ? h('div', { style: hintStyle }, diffLine) : null,
        h('div', { style: hintStyle },
          '注意：这条路径用的是 DSH 的模型发现接口，只回 id / 名称 / 上下文 / 输出上限 / 输入模态；'
          + '新增模型不会带 reasoningEfforts，需要的话用 agent 工具 new_api_sync_models（它读完整元数据）。'))
    }

    return {
      // 只 inject `remote` 这个服务本身：`remote.llm` 是它上面的命名空间属性，
      // 可能比插件晚挂载，所以在点「立即同步」时才取（见 ConfigCard.sync）。
      // 注意：cordis 的服务代理在没 inject 的情况下读 ctx.remote 会直接抛错，
      // 一旦抛在这里，整块卡片就不会注册（页面只留一条 "entry did not activate"）。
      inject: ['slots', 'configForms', 'remote'],
      apply(ctx) {
        shared = { configForms: ctx.configForms, remote: ctx.remote }
        try {
          ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
            name: 'plugins.bundle.config',
            key: PACKAGE_NAME,
          }, ConfigCard))
          console.info('[dsh-new-api-model-sync] 插件页配置卡片已注册')
        } catch (error) {
          console.error('[dsh-new-api-model-sync] 注册插件页配置卡片失败', error)
        }
      },
      describeState,
      planSync,
      candidateToModel,
    }
  },
})
