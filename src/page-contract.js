/**
 * 550C 设置页 —— 跨仓库稳定契约区（boot ↔ skin 逐字相同）。
 *
 * 这个文件在两个包里各存一份，【内容必须逐字一致】：
 * scripts/check-skin-contract.mjs（两边都有）会比对 sha 与关键结构。
 *
 * 契约内容：
 *   PANEL_TABS / PANEL_SLOTS  页面 tabs 与三个子 slot（第三方可按 slot 挂载）
 *   PANEL_SHELL_CSS           页壳样式（视觉与可访问性不许漂移）
 *   Panel550c                 页壳组件（tablist / tab / tabpanel）
 *   dsh550cClaimPage 等       平等幂等的页面协调协议（window 公共协调对象）
 *
 * 协调协议（谁先加载谁创建页面）：
 *   window.__dsh550cSettingsPage = { owner, claimants }
 *   · claim：把自己登记成 claimant；若当前没有 owner，立刻选举自己并注册页面
 *   · 页面注册走 ctx.slots.inject('settings.section', …)，插槽未声明时自然等待
 *   · 同一 id 重复 claim（重复 apply / 热重载）只更新自己那一条，不重复注册
 *   · release（owner disposer / 插件 teardown）：摘掉自己；若自己是 owner，
 *     释放页面并立刻重新选举下一个存活 claimant —— 页面不会永久空白
 *   · 两个插件同时 claim：JS 单线程，先到先得，后者待命
 *
 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
 * 所以【绝对不能出现反引号或美元加大括号】。
 */

/** window 上唯一的页面协调对象。 */
const DSH550C_PAGE_KEY = '__dsh550cSettingsPage'

/** 页面 id：两边注册的是同一页。 */
const PANEL_ID = '550c'

/** 顶部筛选条：id 同时决定渲染哪个子插槽。 */
const PANEL_TABS = [
  { id: 'look', label: '外观', slot: 'settings.550c.item' },
  { id: 'boot550c', label: '550C 片头', slot: 'settings.550c.anim.550c' },
  { id: 'ueg', label: 'UEG 授权', slot: 'settings.550c.anim.ueg' },
]

/** 子插槽声明表：谁注册「550C」这一页，谁就把它原样放进 children。 */
const PANEL_SLOTS = {
  'settings.550c.item': { kind: 'list', scope: 'root' },
  'settings.550c.anim.550c': { kind: 'list', scope: 'root' },
  'settings.550c.anim.ueg': { kind: 'list', scope: 'root' },
}

/** 页壳样式：与两侧 ROW_CSS 拼接后一起注入，视觉由这一份决定。 */
const PANEL_SHELL_CSS = [
  '.dsh550c-panel-frame{display:flex;flex-direction:column;gap:14px;padding-bottom:12px;width:100%;min-width:0;max-width:100%;box-sizing:border-box}',
  '.dsh550c-summary{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding:14px 18px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18));background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.05))}',
  '.dsh550c-summary-brand{display:flex;flex-direction:column;gap:2px}',
  '.dsh550c-summary-title{font-size:15px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-primary,#191919)}',
  '.dsh550c-summary-sub{font-size:12px;color:var(--dsw-alias-label-secondary,#666)}',
  '.dsh550c-summary-pills{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
  '.dsh550c-badge{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;color:var(--dsw-alias-label-primary,#191919);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1));border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18))}',
  '.dsh550c-badge i{font-style:normal;font-size:11px;color:var(--dsw-alias-label-tertiary,#888)}',
  '.dsh550c-tabbar{position:sticky;top:8px;z-index:3;align-self:flex-start;display:flex;flex-wrap:wrap;gap:4px;padding:4px;border-radius:999px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.1));border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.22));box-shadow:0 4px 18px rgba(0,0,0,.14);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}',
  '.dsh550c-tabbar button{appearance:none;border:0;cursor:pointer;padding:6px 15px;border-radius:999px;font:inherit;font-size:13px;letter-spacing:.02em;background:transparent;color:var(--dsw-alias-label-secondary,#666);transition:background .15s ease,color .15s ease}',
  '.dsh550c-tabbar button:hover{color:var(--dsw-alias-label-primary,#191919);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}',
  '.dsh550c-tabbar button.on{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.22));color:var(--dsw-alias-label-primary,#191919);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.12)}',
  '.dsh550c-panel-card{width:100%;min-width:0;max-width:100%;box-sizing:border-box;overflow:hidden;border-radius:16px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18));background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.04));padding:18px 22px 20px}',
  '@media (max-width: 620px){.dsh550c-panel-card{padding:14px 16px}}',
].join('\n')

/**
 * 页壳：顶部状态摘要 + 吸顶胶囊筛选条 + 内容卡片。
 *
 * 摘要与默认页签由 owner 通过 props 提供（boot 报「皮肤 / 启动」，
 * skin 报「皮肤 / 版本」），所以这个函数在两个包里逐字相同。
 *
 * props.summary   () => [{ label, value }]
 * props.defaultTab () => tab id
 * props.subscribe (refresh) => disposer | undefined
 * props.renderSlot slot 渲染器（由宿主插槽系统提供）
 */
function Panel550c(props) {
  if (typeof ensureRowStyle === 'function') ensureRowStyle()
  const readSummary = () => (typeof props.summary === 'function' ? props.summary() : [])
  const [tab, setTab] = React.useState(() =>
    typeof props.defaultTab === 'function' ? props.defaultTab() : PANEL_TABS[0].id,
  )
  const [pills, setPills] = React.useState(readSummary)

  React.useEffect(() => {
    if (typeof props.subscribe !== 'function') return undefined
    const refresh = () => setPills(readSummary())
    const stop = props.subscribe(refresh)
    return () => {
      if (typeof stop === 'function') stop()
    }
  }, [])

  const active = PANEL_TABS.find((item) => item.id === tab) ?? PANEL_TABS[0]
  return React.createElement(
    'div',
    { className: 'dsh550c-panel-frame' },
    React.createElement(
      'div',
      { className: 'dsh550c-summary' },
      React.createElement(
        'div',
        { className: 'dsh550c-summary-brand' },
        React.createElement('span', { className: 'dsh550c-summary-title' }, '550C 套件'),
        React.createElement('span', { className: 'dsh550c-summary-sub' }, '外观皮肤 · 启动演出 · 登录授权'),
      ),
      React.createElement(
        'div',
        { className: 'dsh550c-summary-pills' },
        pills.map((pill) =>
          React.createElement(
            'span',
            { key: pill.label, className: 'dsh550c-badge' },
            React.createElement('i', null, pill.label),
            pill.value,
          ),
        ),
      ),
    ),
    React.createElement(
      'div',
      { className: 'dsh550c-tabbar', role: 'tablist', 'aria-label': '550C 设置分组' },
      PANEL_TABS.map((item) =>
        React.createElement(
          'button',
          {
            key: item.id,
            type: 'button',
            role: 'tab',
            'aria-selected': tab === item.id,
            className: tab === item.id ? 'on' : '',
            onClick: () => setTab(item.id),
          },
          item.label,
        ),
      ),
    ),
    React.createElement(
      'div',
      { className: 'dsh550c-panel-card', role: 'tabpanel' },
      props.renderSlot(active.slot, {}),
    ),
  )
}

/** 取协调对象；第一次调用时在 window 上建一个。 */
function dsh550cPageCoordinator() {
  const existing = window[DSH550C_PAGE_KEY]
  if (existing !== undefined && existing !== null) return existing
  const created = { owner: null, claimants: [] }
  window[DSH550C_PAGE_KEY] = created
  return created
}

/**
 * 注册一行/一个页面贡献，但【同一个 id 重复注册不许抛错】。
 *
 * 重复 apply / 热重载时旧实例可能还占着这个 id；抛错会让整批注册中断，
 * 表现就是「设置里 550C 那个按键不见了」。所以这里吞掉重复注册，
 * 返回一个空 disposer —— 幂等优先于报错。
 */
function dsh550cSafeRegister(ctx, spec, Component) {
  try {
    const dispose = ctx.slots.register(spec, Component)
    return typeof dispose === 'function' ? dispose : () => {}
  } catch (error) {
    console.warn('[dsh-550c] 重复注册已忽略：' + String(spec.name) + ' / ' + String(spec.id), error)
    return () => {}
  }
}

/** 把一个 claimant 真正挂成页面：settings.section 未声明时 inject 会等。 */
function dsh550cMountClaim(claim) {
  const ctx = claim.ctx
  return ctx.slots.inject('settings.section', () =>
    dsh550cSafeRegister(
      ctx,
      {
        name: 'settings.section',
        id: PANEL_ID,
        order: claim.order,
        label: claim.label,
        children: Object.assign({}, PANEL_SLOTS),
      },
      claim.Component,
    ),
  )
}

/** 选举：当前无 owner 时，从存活的 claimant 里挑第一个挂上页面。 */
function dsh550cPageElect() {
  const coord = dsh550cPageCoordinator()
  if (coord.owner !== null) return
  for (let index = 0; index < coord.claimants.length; index += 1) {
    const candidate = coord.claimants[index]
    if (candidate === undefined || candidate.ctx === null) continue
    let dispose = null
    try {
      dispose = dsh550cMountClaim(candidate)
    } catch (error) {
      console.error('[dsh-550c] 页面注册失败：' + String(candidate.id), error)
      continue
    }
    candidate.registered = dispose
    coord.owner = candidate
    return
  }
}

/**
 * 登记自己为「550C」设置页的 claimant，并立刻参与选举。
 *
 * @returns release()：owner disposer / 插件 teardown 时调用；幂等。
 */
function dsh550cClaimPage(ctx, claim) {
  const coord = dsh550cPageCoordinator()
  const id = String(claim.id)
  let entry = coord.claimants.filter((candidate) => candidate.id === id)[0]
  if (entry === undefined) {
    entry = { id: id, ctx: ctx, registered: null, dispose: null }
    coord.claimants.push(entry)
    entry.dispose = () => {
      const at = coord.claimants.indexOf(entry)
      if (at >= 0) coord.claimants.splice(at, 1)
      if (coord.owner === entry) {
        coord.owner = null
        const dispose = entry.registered
        entry.registered = null
        if (typeof dispose === 'function') {
          try {
            dispose()
          } catch (error) {
            console.error('[dsh-550c] 页面释放失败：' + id, error)
          }
        }
      }
      entry.ctx = null
      // owner 走了：还活着的插件立刻重建页面，别让入口永久空白。
      dsh550cPageElect()
    }
  }
  entry.ctx = ctx
  entry.order = claim.order
  entry.label = claim.label
  entry.Component = claim.Component
  // 重复 apply：已经是 owner 就原地刷新，不重复注册。
  if (coord.owner !== entry) dsh550cPageElect()
  return entry.dispose
}
