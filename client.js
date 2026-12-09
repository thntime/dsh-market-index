/**
 * 鎻掍欢鐨勬祻瑙堝櫒鍗婅竟锛氱粰銆屾彃浠躲€嶉〉鐨勮繖涓潯鐩寕涓€涓€岄厤缃€嶉〉銆? *
 * 娉ㄥ唽杩?plugins.row.config锛堥敭 = 鍖呭悕#琛?id锛夛紝椤甸潰鍥犳缁欒繖涓涓€涓? * Configure 鎺т欢銆傝〃鍗曠洿鎺ヨ鍐欒繖涓€琛岀殑 Host 閰嶇疆锛歠orm.state 鏄凡鎺ュ彈鍊硷紝
 * form.mutate([...ops], revision) 鎻愪氦銆? */
window.__ModuleLoader__.load({
  id: 'dsh-web-workbuddy',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect

    const FIELDS = [
      { key: 'baseUrl', label: '缃戝叧鍦板潃', hint: '渚嬪 http://thntime.fun:13001锛屾湯灏炬枩鏉犱細琚幓鎺?, kind: 'text' },
      { key: 'apiKey', label: 'API Key', hint: '闈㈡澘銆岃缃€嶉〉閲岄偅涓?key锛涚暀绌哄垯璇讳笅闈㈢殑鐜鍙橀噺', kind: 'secret' },
      { key: 'apiKeyEnv', label: 'API Key 鐜鍙橀噺鍚?, hint: 'apiKey 涓虹┖鏃朵粠杩欎釜鐜鍙橀噺璇?, kind: 'text' },
      { key: 'timeoutMs', label: '瓒呮椂锛堟绉掞級', hint: '鍗曟鎶撳彇鐨勮秴鏃?, kind: 'number' },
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

    /** 浠庡揩鐓ч噷鍙栦竴涓瓧娈电殑宸叉帴鍙楀€笺€?*/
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

      if (view === 'summary') return '缁忚嚜寤?WorkBuddy 缃戝叧锛?v1/tools/fetch锛夋姄鍙栫綉椤?
      if (!form || !draft) {
        return h('div', { style: box }, '杩欎釜鏉＄洰娌℃湁鍙紪杈戠殑閰嶇疆銆?)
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
            setNotice(field.label + ' 蹇呴』鏄竴涓暟瀛?)
            return
          }
          ops.push({ op: 'set', path: [field.key], value })
        }
        try {
          const acceptedWrite = await form.mutate(ops, revision)
          setNotice(acceptedWrite ? '宸蹭繚瀛? : '瀹夸富鎷掔粷浜嗚繖娆′慨鏀?)
        } catch (error) {
          setNotice('淇濆瓨澶辫触锛? + (error && error.message ? error.message : String(error)))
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
            busy ? '淇濆瓨涓€? : '淇濆瓨'),
          notice ? h('span', { style: { opacity: 0.7 } }, notice) : null),
        writable ? null : h('div', { style: hintStyle }, '褰撳墠閰嶇疆涓嶅彲鍐欙紙瀹夸富娌℃湁鎺堜簣鍐欏叆锛夈€?))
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
