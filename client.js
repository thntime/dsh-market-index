/**
 * 插件的浏览器半边：在「插件」页的插件详情里挂一块配置表单。
 *
 * 注册进 plugins.bundle.config（键 = 包名），页面把它画在描述和行列表之间，
 * 和 dsh-recall-plugin 的位置一致。表单自己拿 ctx.configForms.get(行 id)，
 * 读 getSnapshot()、写 set(field, value)：行 id 就是 cordis 补丁里那条 id，
 * 也就是这块配置在 Host 上的设置命名空间。
 */
window.__ModuleLoader__.load({
  id: 'dsh-web-workbuddy',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect

    /** Host 上这一行的 id，同时也是它的设置命名空间。 */
    const ROW_ID = 'web-workbuddy'
    /** 必须和 package.json 的 name 一致。 */
    const PACKAGE_NAME = 'dsh-web-workbuddy'

    /** apply 里建好的配置表单，卡片组件直接用。 */
    let sharedForm = null

    const FIELDS = [
      { key: 'baseUrl', label: '网关地址', hint: '例如 http://thntime.fun:13001，末尾斜杠会被去掉', kind: 'text' },
      { key: 'apiKey', label: 'API Key', hint: '面板「设置」页里那个 key；留空则读下面的环境变量', kind: 'secret' },
      { key: 'apiKeyEnv', label: 'API Key 环境变量名', hint: 'apiKey 为空时从这个环境变量读', kind: 'text' },
      { key: 'timeoutMs', label: '超时（毫秒）', hint: '单次抓取的超时', kind: 'number' },
    ]

    const box = {
      display: 'flex',
      flexDirection: 'column',
      gap: '14px',
      padding: '8px 0 4px',
      color: 'inherit',
      fontSize: '13px',
    }
    const rowStyle = {
      display: 'grid',
      gridTemplateColumns: '150px minmax(0, 1fr)',
      gap: '12px',
      alignItems: 'center',
    }
    const labelStyle = { color: 'inherit', opacity: 0.75 }
    const inputStyle = {
      width: '100%',
      boxSizing: 'border-box',
      padding: '6px 9px',
      borderRadius: '7px',
      border: '1px solid rgba(127,127,127,0.45)',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      outline: 'none',
    }
    const hintStyle = { opacity: 0.55, fontSize: '12px', marginTop: '3px' }
    const buttonStyle = {
      alignSelf: 'flex-start',
      padding: '6px 16px',
      borderRadius: '7px',
      border: '1px solid rgba(127,127,127,0.45)',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      cursor: 'pointer',
    }

    /** 快照里的已接受值。 */
    function accepted(snapshot, key) {
      const value = snapshot && snapshot.value
      if (value && typeof value === 'object' && key in value) return value[key]
      return ''
    }

    /** 订阅一个 ConfigForm 的快照。 */
    function useFormSnapshot(form) {
      const [snapshot, setSnapshot] = useState(() => form.getSnapshot())
      useEffect(() => {
        setSnapshot(form.getSnapshot())
        return form.subscribe(() => { setSnapshot(form.getSnapshot()) })
      }, [])
      return snapshot
    }

    function ConfigCard() {
      const form = sharedForm
      const snapshot = useFormSnapshot(form)
      const revision = snapshot.revision
      const writable = Boolean(snapshot.writable) && snapshot.status === 'ready'
      const [draft, setDraft] = useState(null)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)

      useEffect(() => {
        const next = {}
        for (const field of FIELDS) next[field.key] = String(accepted(form.getSnapshot(), field.key) ?? '')
        setDraft(next)
        setNotice('')
      }, [revision])

      if (!draft) return h('div', { style: box }, '正在读取配置…')

      const edit = (key) => (event) => {
        const next = Object.assign({}, draft)
        next[key] = event.target.value
        setDraft(next)
      }

      const save = async () => {
        setBusy(true)
        setNotice('')
        try {
          let wrote = 0
          for (const field of FIELDS) {
            const raw = draft[field.key]
            const value = field.kind === 'number' ? Number(raw) : String(raw)
            if (field.kind === 'number' && !Number.isFinite(value)) {
              setNotice(field.label + ' 必须是一个数字')
              return
            }
            const before = accepted(form.getSnapshot(), field.key)
            const same = field.kind === 'number'
              ? Number(before) === value
              : String(before ?? '') === value
            if (same) continue
            const ok = await form.set(field.key, value)
            if (!ok) {
              setNotice('宿主拒绝了「' + field.label + '」')
              return
            }
            wrote += 1
          }
          setNotice(wrote === 0 ? '没有改动' : '已保存')
        } catch (error) {
          setNotice('保存失败：' + (error && error.message ? error.message : String(error)))
        } finally {
          setBusy(false)
        }
      }

      const rows = FIELDS.map((field) => h('div', { key: field.key, style: rowStyle },
        h('div', { style: labelStyle }, field.label),
        h('div', null,
          h('input', {
            type: field.kind === 'secret' ? 'password' : field.kind === 'number' ? 'number' : 'text',
            style: inputStyle,
            value: draft[field.key],
            disabled: !writable || busy,
            spellCheck: false,
            onChange: edit(field.key),
          }),
          h('div', { style: hintStyle }, field.hint))))

      return h('div', { style: box },
        rows,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
          h('button', { style: buttonStyle, disabled: !writable || busy, onClick: save },
            busy ? '保存中…' : '保存'),
          notice ? h('span', { style: { opacity: 0.7 } }, notice) : null),
        writable ? null : h('div', { style: hintStyle }, '当前配置不可写（宿主没有授予写入）。'))
    }

    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        sharedForm = ctx.configForms.get(ROW_ID)
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PACKAGE_NAME,
        }, ConfigCard))
      },
    }
  },
})
