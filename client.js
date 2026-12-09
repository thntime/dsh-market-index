/**
 * 插件的浏览器半边：给「插件」页的这个条目挂一个「配置」页。
 *
 * 注册进 plugins.row.config（键 = 包名#行 id），页面因此给这个行一个
 * Configure 控件。表单直接读写这一行的 Host 配置：form.state 是已接受值，
 * form.mutate([...ops], revision) 提交。
 */
window.__ModuleLoader__.load({
  id: 'dsh-web-workbuddy',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect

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
      padding: '4px 0',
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

    /** 从快照里取一个字段的已接受值。 */
    function accepted(snapshot, key) {
      const value = snapshot && snapshot.value
      if (value && typeof value === 'object' && key in value) return value[key]
      return ''
    }

    function ConfigPage(props) {
      const form = props && props.form
      const view = props && props.view
      const snapshot = form ? form.state : null
      const revision = snapshot ? snapshot.revision : undefined
      const writable = Boolean(snapshot && snapshot.writable)
      const [draft, setDraft] = useState(null)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)

      useEffect(() => {
        if (!form) return
        const next = {}
        for (const field of FIELDS) next[field.key] = String(accepted(form.state, field.key) ?? '')
        setDraft(next)
        setNotice('')
      }, [revision])

      if (view === 'summary') return '经自建 WorkBuddy 网关（/v1/tools/fetch）抓取网页'
      if (!form || !draft) {
        return h('div', { style: box }, '这个条目没有可编辑的配置。')
      }

      const edit = (key) => (event) => {
        const next = Object.assign({}, draft)
        next[key] = event.target.value
        setDraft(next)
      }

      const save = async () => {
        setBusy(true)
        setNotice('')
        const ops = []
        for (const field of FIELDS) {
          const raw = draft[field.key]
          const value = field.kind === 'number' ? Number(raw) : String(raw)
          if (field.kind === 'number' && !Number.isFinite(value)) {
            setBusy(false)
            setNotice(field.label + ' 必须是一个数字')
            return
          }
          ops.push({ op: 'set', path: [field.key], value })
        }
        try {
          const acceptedWrite = await form.mutate(ops, revision)
          setNotice(acceptedWrite ? '已保存' : '宿主拒绝了这次修改')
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
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: 'dsh-web-workbuddy#web-workbuddy',
        }, ConfigPage))
      },
    }
  },
})
