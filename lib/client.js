window.__ModuleLoader__.load({
	id: "dsh-550c-boot",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		//#region src/state.js
		/**
		 * 系列共享状态：跨插件、跨渲染的标记一律放这里，不再往 window 上随手挂。
		 *
		 * 为什么要有这个文件（两次真故障的代价）：
		 *
		 *   ① boot 曾经读一个「页面归属」旗子判断皮肤是否在场，而皮肤写的是版本号，
		 *      没人写那个旗子 —— 于是判定永远为假：推荐行不消失，550C 页也会被 boot 抢走。
		 *   ② window 上的变量变了不会触发 React 重渲染，于是有人加了 1.2 秒轮询兜底，
		 *      而那个值在页面生命周期里根本不会变 —— 轮询纯属白烧。
		 *
		 * 规则：
		 *   · 键名只在本文件登记，业务代码一律 dsh550cGet / dsh550cSet
		 *   · 判断"皮肤在不在"只准调 dsh550cSkinInstalled()，别处不许再读 window 旗子
		 *   · skin 是独立包，不 import 本文件；它由宿主半边注入版本号（见下），
		 *     本文件把那个注入值当作唯一事实来源
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】—— 那会把外层字符串当场撕开。
		 */

		/** window 上唯一的状态根。 */
		const DSH550C_STATE_KEY = '__dsh550cState'

		/**
		 * 皮肤版本号：由皮肤的【宿主半边】经 webserver/index-inject 注入
		 * （dsh-550c-skin/lib/index.js，VERSION_GLOBAL）。
		 * 它在文档解析阶段就写好，所以客户端半边读到的值在整个页面生命周期里是稳定的 ——
		 * 这也是"这里不需要订阅/轮询"的原因。
		 */
		const DSH550C_SKIN_VERSION_GLOBAL = '__dsh550cSkinVersion'

		/**
		 * 状态对象的初始值。
		 *
		 * 键名集中登记是刻意的：以前的死键与名字错位都发生在"两边各写一个字符串"的时候。
		 */
		function dsh550cDefaults() {
		  return {
		    /** apply() 是否已经跑过：重复 register 同一个 slot id 会抛错。 */
		    applied: false,
		    /** 本页面是否已经自动播过片头：客户端重渲染时不许重播。 */
		    splashPlayed: false,
		  }
		}

		/** 取状态对象；第一次调用时在 window 上建一个。 */
		function dsh550cState() {
		  const existing = window[DSH550C_STATE_KEY]
		  if (existing !== undefined && existing !== null) return existing
		  const created = dsh550cDefaults()
		  window[DSH550C_STATE_KEY] = created
		  return created
		}

		/** 读一个键。 */
		function dsh550cGet(key) {
		  return dsh550cState()[key]
		}

		/** 写一个键。只放标记位，不放需要 React 感知的数据（那类状态归组件自己）。 */
		function dsh550cSet(key, value) {
		  dsh550cState()[key] = value
		}

		/**
		 * 皮肤是否在场 —— 唯一判定入口。
		 *
		 * 读的是注入的版本号字符串：空/未定义就是没装。boot 与 skin 之外的代码
		 * 只准调这个函数，不许自己去看 window 上有没有某个旗子。
		 */
		function dsh550cSkinInstalled() {
		  try {
		    const injected = window[DSH550C_SKIN_VERSION_GLOBAL]
		    return typeof injected === 'string' && injected !== ''
		  } catch (error) {
		    return false
		  }
		}
		//#endregion

		//#region src/page-contract.js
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
		//#endregion

		//#region src/boot-failsafe.js
		/**
		 * 首帧熔断与异常矩阵（纯前端、零依赖）。
		 *
		 * 这个文件只做三件事，且全部可以脱离浏览器单测（node:test + vm）：
		 *
		 *   ① 释放宿主首帧的唯一入口 releaseFirstFrame() —— 幂等、先 handle.end() 再清句柄、
		 *      handle.end() 抛错也保证 CSS cover 最终移除，并记录释放原因（只记原因字符串，
		 *      不记 URL / storage / 任何用户数据）。
		 *   ② mountSplashSafely() —— 把「建 DOM shell / 建 session / 启动 show」三步收进
		 *      同一个 try/catch/finally：任何一步抛错都主动释放宿主首帧 + 已挂载遮罩，
		 *      绝不留下黑屏。
		 *   ③ 旁路与 UEG 兜底的纯判定：URL ?dsh-no-boot、Shift+Escape、UEG 路由 404 /
		 *      iframe error / 永不 load / teardown。
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】—— 那会把外层字符串当场撕开。
		 */

		/** URL 旁路参数名（?dsh-no-boot=1，兼容裸 ?dsh-no-boot）。 */
		const BOOT_BYPASS_PARAM = 'dsh-no-boot'
		/** 宿主首帧的 CSS cover 类（lib/index.js FIRST_FRAME_CSS）。 */
		const FIRST_FRAME_CLASS = 'dsh550c-first'
		/** 宿主首帧的握手句柄（lib/index.js FIRST_FRAME_GLOBAL）。 */
		const FIRST_FRAME_GLOBAL_KEY = '__dsh550cFirstFrame'
		/** UEG iframe 迟迟不 load 时的较短失败释放（宿主侧 12 秒上限仍然保留）。 */
		const UEG_FIRST_FRAME_TIMEOUT_MS = 4000

		/**
		 * 纯函数：这段 query 是否要求「不注入首帧 / 不自动挂片头」。
		 *
		 * 兼容三种写法：?dsh-no-boot、?dsh-no-boot=1、?dsh-no-boot=（空值）。
		 * 明确写 0 / false / off 视为【不】旁路，方便链接里带默认值。
		 */
		function bootBypassFromSearch(search) {
		  try {
		    const params = new URLSearchParams(String(search === undefined || search === null ? '' : search))
		    if (!params.has(BOOT_BYPASS_PARAM)) return false
		    const raw = params.get(BOOT_BYPASS_PARAM)
		    if (raw === null) return true
		    const value = String(raw).trim().toLowerCase()
		    return value !== '0' && value !== 'false' && value !== 'off'
		  } catch (error) {
		    return false
		  }
		}

		/** 读当前文档的 query；拿不到 location 就当没有旁路。 */
		function bootBypassRequested() {
		  try {
		    return bootBypassFromSearch(window.location.search)
		  } catch (error) {
		    return false
		  }
		}

		/**
		 * 纯函数：这次按键是否要「立即跳过并释放」。
		 *
		 * 克制到只有 Shift+Escape：普通 Escape 仍然是片头自己的跳过（走淡出），
		 * 不劫持任何其它按键。
		 */
		function isBypassKey(event) {
		  if (event === null || typeof event !== 'object') return false
		  return event.key === 'Escape' && event.shiftKey === true
		}

		/** 已释放的原因；null 表示宿主首帧还在（或者从来没注入过）。 */
		let firstFrameReleaseReason = null

		/** 记一条释放原因：只有原因字符串，不带任何敏感信息。 */
		function logFirstFrameRelease(reason) {
		  try {
		    console.debug('[dsh-550c-boot] first frame released: ' + String(reason))
		  } catch (error) {
		    /* console 不可用就算了 */
		  }
		}

		/** 兜底：直接把 CSS cover 拿掉（handle.end 抛错时也必须走到这里）。 */
		function forceRemoveFirstFrameCover() {
		  try {
		    document.documentElement.classList.remove(FIRST_FRAME_CLASS)
		  } catch (error) {
		    /* 文档都没了，无所谓 */
		  }
		}

		/**
		 * 释放宿主首帧 —— 唯一入口，幂等。
		 *
		 * 顺序是硬要求：
		 *   ① 先成功调用 handle.end()（宿主侧会清掉自己的 watch / timeout）
		 *   ② 再清句柄（window.__dsh550cFirstFrame）
		 *   ③ handle.end() 抛错时句柄保留（留一条重试路），但 CSS cover 仍然必须移除
		 * 重复调用直接返回第一次记录的原因，不再碰 handle。
		 *
		 * @param reason - 释放原因（仅用于 debug 日志）
		 * @returns 记录下来的释放原因
		 */
		function releaseFirstFrame(reason) {
		  if (firstFrameReleaseReason !== null) return firstFrameReleaseReason
		  firstFrameReleaseReason = String(reason === undefined || reason === null ? 'unspecified' : reason)
		  let handle = null
		  try {
		    handle = window[FIRST_FRAME_GLOBAL_KEY]
		  } catch (error) {
		    handle = null
		  }
		  let ended = false
		  if (handle !== null && handle !== undefined && typeof handle.end === 'function') {
		    try {
		      handle.end(firstFrameReleaseReason)
		      ended = true
		    } catch (error) {
		      try {
		        console.error('[dsh-550c-boot] first frame handle.end failed', error)
		      } catch (ignored) {
		        /* ignore */
		      }
		    }
		  } else {
		    ended = true
		  }
		  if (ended) {
		    try {
		      delete window[FIRST_FRAME_GLOBAL_KEY]
		    } catch (error) {
		      /* 句柄删不掉也不影响 cover */
		    }
		  }
		  // 无论 handle.end 成功与否，CSS cover 都必须最终移除 —— 这是「不留黑屏」的最后一道。
		  forceRemoveFirstFrameCover()
		  logFirstFrameRelease(firstFrameReleaseReason)
		  return firstFrameReleaseReason
		}

		/** 测试用：重置释放状态机（仅供 node:test 逐例隔离）。 */
		function resetFirstFrameState() {
		  firstFrameReleaseReason = null
		}

		/** 兼容旧调用点：endFirstFrame() 语义与 releaseFirstFrame() 完全一致。 */
		function endFirstFrame(reason) {
		  return releaseFirstFrame(reason === undefined ? 'splash-mounted' : reason)
		}

		/** 当前是否已经释放过（测试与调试用）。 */
		function firstFrameReleased() {
		  return firstFrameReleaseReason
		}

		/**
		 * 片头挂载的统一 try/catch/finally。
		 *
		 * steps 全部由调用方注入，所以这个函数本身是纯编排，可以在 node:test 里用
		 * 会抛错的假实现把每一条失败路径都跑一遍：
		 *
		 *   buildShell()            → { host, dragBand }
		 *   createSession(shell)    → record
		 *   adopt(record)           → 记录 liveOverlay
		 *   startShow(record)       → true = 启动成功；false = 自己已经收干净了
		 *   commit()                → 只有启动成功才调用（splashPlayed 置位）
		 *   disposeRecord(record)   → 幂等拆遮罩
		 *   removeShell(shell)      → session 都没建起来时，直接拆 DOM shell
		 *   release(record)         → 清 live 句柄
		 *
		 * @returns {{ ok: boolean, record: any, reason: string|null }}
		 */
		function mountSplashSafely(steps) {
		  let shell = null
		  let record = null
		  try {
		    shell = steps.buildShell()
		    record = steps.createSession(shell)
		    steps.adopt(record)
		    const started = steps.startShow(record) === true
		    if (!started) {
		      const failure = new Error('splash show did not start')
		      failure.dshReason = 'show-start-failed'
		      throw failure
		    }
		    // 只有初始化成功才置位 splashPlayed：失败时保持 false，本次文档还能安全重试。
		    steps.commit()
		    return { ok: true, record: record, reason: null }
		  } catch (error) {
		    const tagged = error !== null && typeof error === 'object' && typeof error.dshReason === 'string'
		    const reason = tagged ? error.dshReason : 'mount-error'
		    try {
		      console.error('[dsh-550c-boot] splash mount failed', error)
		    } catch (ignored) {
		      /* ignore */
		    }
		    // 任何异常：先放宿主首帧，再拆已挂载的遮罩，最后清 live 句柄。
		    releaseFirstFrame(reason)
		    if (record !== null) {
		      try {
		        steps.disposeRecord(record)
		      } catch (ignored) {
		        /* 拆不掉也不能留着黑屏：下面再兜一次 DOM */
		      }
		    } else if (shell !== null) {
		      try {
		        steps.removeShell(shell)
		      } catch (ignored) {
		        /* ignore */
		      }
		    }
		    try {
		      steps.release(record)
		    } catch (ignored) {
		      /* ignore */
		    }
		    return { ok: false, record: null, reason: reason }
		  }
		}

		/**
		 * UEG 首帧守卫：route 404 / iframe error / 永不 load / teardown 四条路都释放首帧。
		 *
		 * 每一条都幂等；先到先得的原因会被记下来。
		 *
		 * @param release - 释放实现（默认 releaseFirstFrame）
		 */
		function createUegFirstFrameGuard(release) {
		  const releaseFn = typeof release === 'function' ? release : releaseFirstFrame
		  let settled = false
		  const finish = (reason) => {
		    if (settled) return false
		    settled = true
		    try {
		      releaseFn(reason)
		    } catch (error) {
		      /* 释放本身失败也不能把 UEG 挂死 */
		    }
		    return true
		  }
		  return {
		    load: () => finish('ueg-iframe-load'),
		    error: () => finish('ueg-iframe-error'),
		    timeout: () => finish('ueg-iframe-timeout'),
		    routeMissing: () => finish('ueg-route-404'),
		    teardown: () => finish('ueg-teardown'),
		    settled: () => settled,
		  }
		}

		/**
		 * 探测 UEG 路由是否存在（route 404 必须在挂 iframe 之前就放掉首帧）。
		 *
		 * 同源请求，零依赖。三态：
		 *   'ok'       路由在
		 *   'missing'  明确 404 —— 立刻释放首帧
		 *   'unknown'  网络层抛错 / CSP 拦了 / 载体不给 HEAD —— 一律不释放，
		 *              交给 iframe 自己的 error 事件与 4 秒超时兜底
		 *
		 * 只有「明确 404」才允许提前放帧：误判会把 DSH 原生加载卡提前露出来。
		 *
		 * @returns {Promise<'ok'|'missing'|'unknown'>}
		 */
		function probeUegRoute(fetchImpl, url) {
		  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : null
		  if (doFetch === null) return Promise.resolve('unknown')
		  let pending
		  try {
		    pending = doFetch(url, { method: 'HEAD', cache: 'no-store' })
		  } catch (error) {
		    return Promise.resolve('unknown')
		  }
		  return Promise.resolve(pending).then(
		    (response) => {
		      if (response === null || response === undefined) return 'unknown'
		      if (response.ok === true) return 'ok'
		      // 有些载体不给 HEAD：405 也当「路由在」，交给 iframe 自己报错。
		      if (response.status === 405) return 'ok'
		      return response.status === 404 ? 'missing' : 'unknown'
		    },
		    () => 'unknown',
		  )
		}
		//#endregion

		//#region src/assets.js
		/* assets — stylesheet + markup extracted from the original page */
		/* Generated by scripts/extract.mjs from assets/550C-source.html. */
		const CSS_550C = "\n  :host{--amber:#e8a020;--amber-b:#ffc043;--amber-d:#8a5e10;--amber-fade:rgba(232,160,32,.35);--text:#d8c090;--text-dim:#8a7248;--text-faint:#4a3f28;--bg:#050403;--bg-panel:#0a0805;--bg-win:#0d0a06;--red:#e05030;--red-b:#ff7050;--green:#b8c840;--cyan:#4fd1c5;}\n  *{box-sizing:border-box;margin:0;padding:0;}\n  :host{height:100%;}\n  :host{background:var(--bg);color:var(--text);font-family:\"SF Mono\",Menlo,Monaco,Consolas,\"Courier New\",monospace;font-size:12px;line-height:1.55;overflow:hidden;-webkit-font-smoothing:antialiased;}\n  :host::before{content:\"\";position:fixed;inset:0;pointer-events:none;z-index:900;background:repeating-linear-gradient(to bottom,rgba(232,160,32,.04) 0,rgba(232,160,32,.04) 1px,transparent 1px,transparent 3px);}\n  :host::after{content:\"\";position:fixed;inset:0;pointer-events:none;z-index:899;background:radial-gradient(ellipse at center,transparent 45%,rgba(0,0,0,.85) 100%);}\n\n  /* ===== 开机动画 ===== */\n  #boot{position:fixed;inset:0;z-index:2000;background:#000;transition:opacity .55s ease;}\n  #boot.fade{opacity:0;pointer-events:none;}\n  #boot::before{content:\"\";position:fixed;inset:0;background:repeating-linear-gradient(to bottom,rgba(255,255,255,.025) 0,rgba(255,255,255,.025) 1px,transparent 1px,transparent 4px);pointer-events:none;z-index:2;}\n  .boot-stage{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;z-index:1;}\n  .boot-stage svg{width:min(680px,90vw);height:auto;overflow:visible;}\n  .white{fill:#fff;stroke:none;}\n  .red{fill:#ff2d2d;stroke:none;}\n  #logo.finished .white{animation:glowW 2.6s ease-in-out infinite;}\n  #logo.finished .red{animation:glowR 2.6s ease-in-out infinite;}\n  @keyframes glowW{0%,100%{filter:drop-shadow(0 0 6px rgba(255,255,255,.5));}50%{filter:drop-shadow(0 0 14px rgba(255,255,255,.9));}}\n  @keyframes glowR{0%,100%{filter:drop-shadow(0 0 8px rgba(255,45,45,.6));}50%{filter:drop-shadow(0 0 18px rgba(255,45,45,1));}}\n  .boot-text{position:absolute;left:0;right:0;bottom:12%;text-align:center;color:rgba(255,255,255,.35);font-family:\"Courier New\",Consolas,monospace;font-size:12px;letter-spacing:.4em;padding-left:.4em;opacity:0;}\n  .boot-text.show{animation:fadeIn .6s ease forwards;}\n  .boot-text .cursor{display:inline-block;width:6px;height:12px;background:#fff;margin-left:8px;vertical-align:-2px;animation:blink 1s steps(1) infinite;}\n  @keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}\n  @keyframes fadeIn{to{opacity:1;}}\n\n  /* ===== 主界面 ===== */\n  #app{height:100%;display:grid;grid-template-rows:26px 1fr 24px;padding:6px;gap:5px;opacity:0;transition:opacity .5s ease;}\n  #app.visible{opacity:1;}\n  #hud-top{display:flex;align-items:center;gap:14px;padding:0 10px;background:linear-gradient(180deg,#141008,#0a0805);border:1px solid var(--amber-d);font-size:10.5px;letter-spacing:.15em;text-transform:uppercase;color:var(--amber);}\n  #hud-top .brand{font-weight:700;letter-spacing:.2em;text-shadow:0 0 8px var(--amber-fade);}\n  #hud-top .sep{color:var(--text-faint);}\n  #hud-top .item{color:var(--text-dim);}\n  #hud-top .item b{color:var(--amber);font-weight:400;}\n  #hud-top .spacer{flex:1;}\n  #hud-top .live{color:var(--red);animation:blink 1s steps(1) infinite;}\n  #workspace{display:grid;grid-template-columns:1fr 1.7fr 1fr;grid-template-rows:1.1fr 1fr;grid-template-areas:\"tele main code\" \"tele main node\";gap:5px;min-height:0;}\n  .w{position:relative;display:flex;flex-direction:column;overflow:hidden;background:var(--bg-panel);border:1px solid var(--amber-d);box-shadow:inset 0 0 30px rgba(232,160,32,.03);}\n  .w::before,.w::after{content:\"\";position:absolute;width:8px;height:8px;border-color:var(--amber);z-index:5;pointer-events:none;}\n  .w::before{top:-1px;left:-1px;border-top:2px solid;border-left:2px solid;}\n  .w::after{bottom:-1px;right:-1px;border-bottom:2px solid;border-right:2px solid;}\n  #w-tele{grid-area:tele;}#w-main{grid-area:main;}#w-code{grid-area:code;}#w-node{grid-area:node;}\n  .w-head{flex:none;display:flex;align-items:center;gap:8px;padding:4px 8px;background:linear-gradient(180deg,#161006,#0a0805);border-bottom:1px solid var(--amber-d);font-size:9.5px;letter-spacing:.2em;text-transform:uppercase;color:var(--amber);}\n  .w-head .led{width:6px;height:6px;border-radius:50%;background:var(--green);box-shadow:0 0 6px var(--green);animation:pulse 1.2s infinite;}\n  .w-head .led.red{background:var(--red);box-shadow:0 0 6px var(--red);}\n  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.25}}\n  .w-head .tag{margin-left:auto;color:var(--text-faint);font-size:9px;letter-spacing:.1em;}\n  .w-body{flex:1;overflow:auto;padding:6px 8px;min-height:0;font-size:11px;line-height:1.55;scrollbar-width:thin;scrollbar-color:rgba(232,160,32,.3) transparent;}\n  .w-body::-webkit-scrollbar{width:5px;height:5px;}\n  .w-body::-webkit-scrollbar-thumb{background:rgba(232,160,32,.25);}\n  .dt{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;padding:1px 0;font-variant-numeric:tabular-nums;font-size:10.5px;}\n  .dt .k{color:var(--text-faint);letter-spacing:.05em;}\n  .dt .v{color:var(--text);text-align:right;}\n  .dt .v.ok{color:var(--green);}.dt .v.warn{color:var(--amber-b);}.dt .v.bad{color:var(--red);}.dt .v.dim{color:var(--text-dim);}\n  .sect{font-size:9px;letter-spacing:.2em;text-transform:uppercase;color:var(--amber-d);padding:6px 0 3px;border-bottom:1px dotted var(--amber-fade);margin-bottom:3px;}\n  .sect:first-child{padding-top:0;}\n  #mainBody{font-size:11.5px;line-height:1.6;}\n  .ln{white-space:pre-wrap;word-break:break-word;}\n  .ln.sys{color:var(--amber);}.ln.inf{color:var(--text-dim);}.ln.ok{color:var(--green);}\n  .ln.warn{color:var(--amber-b);}.ln.bad{color:var(--red);}.ln.cmd{color:#fff;font-weight:500;}\n  .ln.t{color:var(--red);font-weight:700;letter-spacing:.1em;}.ln.sub{color:var(--text-faint);padding-left:3ch;}\n  #codeBody{font-size:10.5px;line-height:1.45;font-variant-numeric:tabular-nums;}\n  .cln{white-space:pre;color:#a88c50;}.cln.cm{color:var(--text-faint);}\n  #nodeGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(46px,1fr));gap:6px 4px;padding:2px;}\n  .uav{display:flex;flex-direction:column;align-items:center;gap:1px;transition:all .3s;padding:2px 0;}\n  .uav svg{width:34px;height:34px;transition:filter .3s,opacity .3s;filter:drop-shadow(0 0 3px rgba(224,80,48,.6));}\n  .uav .id{font-size:7.5px;color:var(--text-faint);letter-spacing:.05em;transition:color .3s;}\n  .uav .st{font-size:6.5px;letter-spacing:.05em;color:var(--red);transition:color .3s;}\n  .uav.done svg{filter:drop-shadow(0 0 6px rgba(184,200,64,.8));}\n  .uav.done .id{color:var(--green);}.uav.done .st{color:var(--green);}\n  .uav.writing svg{animation:uavPulse .5s infinite alternate;filter:drop-shadow(0 0 7px rgba(255,192,67,1));}\n  @keyframes uavPulse{from{opacity:.4}to{opacity:1}}\n  #hud-bot{display:flex;align-items:center;gap:12px;padding:0 10px;background:linear-gradient(180deg,#0d0a06,#050403);border:1px solid var(--amber-d);font-size:9.5px;letter-spacing:.15em;text-transform:uppercase;color:var(--text-dim);font-variant-numeric:tabular-nums;}\n  #hud-bot .item b{color:var(--amber);font-weight:400;}\n  #hud-bot .spacer{flex:1;}\n  #hud-bot .prog{flex:0 0 220px;height:8px;background:#050403;border:1px solid var(--amber-d);position:relative;overflow:hidden;}\n  #hud-bot .prog .fill{height:100%;width:0%;background:linear-gradient(90deg,var(--amber-d),var(--amber-b));box-shadow:0 0 8px var(--amber-fade);transition:width .15s linear;}\n  #hud-bot .pct{color:var(--amber);font-weight:400;}\n  #dim{position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.15);opacity:0;pointer-events:none;transition:opacity .4s;}\n  #dim.show{opacity:1;}\n  .win-popup{--win-gutter:clamp(8px,2vw,20px);--win-top:clamp(8px,10vh,44px);position:fixed;z-index:500;left:var(--win-gutter);top:var(--win-top);display:flex;flex-direction:column;width:min(700px,calc(100% - 2 * var(--win-gutter)));max-height:calc(100% - var(--win-top) - var(--win-gutter));background:var(--bg-win);border:1px solid var(--amber-d);box-shadow:0 24px 70px rgba(0,0,0,.78),0 0 0 1px rgba(0,0,0,.9),0 0 50px rgba(232,160,32,.1),inset 0 0 24px rgba(232,160,32,.02);opacity:0;transform:translateY(5px) scale(.992);transform-origin:50% 12px;transition:opacity 135ms ease-out,transform 155ms cubic-bezier(.2,.7,.25,1);overflow:hidden;pointer-events:none;}\n  .win-popup[data-pos=\"tr\"]{left:auto;right:var(--win-gutter);transform-origin:90% 12px;}\n  .win-popup[data-pos=\"br\"]{left:auto;right:var(--win-gutter);top:auto;bottom:var(--win-gutter);transform-origin:90% 100%;}\n  .win-popup[data-pos=\"l\"]{--win-y:max(var(--win-top),calc(50vh - 180px));top:var(--win-y);max-height:calc(100% - var(--win-y) - var(--win-gutter));}\n  .win-popup[data-pos=\"center\"]{inset:var(--win-top) var(--win-gutter) var(--win-gutter);height:max-content;margin:auto;}\n  .win-popup.show{opacity:1;transform:none;pointer-events:auto;}\n  .win-popup.closing{transform:translateY(-3px) scale(.996);transition-duration:95ms,110ms;}\n  .win-popup.danger{border-color:var(--red);box-shadow:0 24px 70px rgba(0,0,0,.85),0 0 0 1px rgba(0,0,0,.9),0 0 60px rgba(224,80,48,.22),inset 0 0 24px rgba(224,80,48,.03);}\n  .win-popup.info{border-color:var(--cyan);box-shadow:0 24px 70px rgba(0,0,0,.78),0 0 0 1px rgba(0,0,0,.9),0 0 50px rgba(79,209,197,.14);}\n  .wp-title{flex:none;display:flex;align-items:center;gap:8px;padding:8px 14px;background:linear-gradient(180deg,#1a1208,#0e0a06);border-bottom:1px solid var(--amber-d);font-size:12px;letter-spacing:.12em;color:var(--amber);user-select:none;}\n  .win-popup.danger .wp-title{background:linear-gradient(180deg,#2a0e08,#150805);border-bottom-color:rgba(224,80,48,.6);color:var(--red-b);}\n  .win-popup.info .wp-title{background:linear-gradient(180deg,#08201c,#051210);border-bottom-color:rgba(79,209,197,.5);color:var(--cyan);}\n  .wp-title .wp-ico{width:14px;height:14px;flex:none;display:flex;align-items:center;justify-content:center;font-size:11px;}\n  .wp-title .wp-name{flex:1;font-weight:500;letter-spacing:.16em;text-transform:uppercase;}\n  .wp-title .wp-controls{display:flex;gap:2px;}\n  .wp-title .wp-btn{width:20px;height:18px;display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--text-dim);border:1px solid transparent;cursor:default;transition:all .15s;}\n  .wp-title .wp-btn:hover{background:rgba(232,160,32,.15);color:var(--amber-b);border-color:var(--amber-d);}\n  .win-popup.danger .wp-btn:hover{background:rgba(224,80,48,.2);color:var(--red-b);border-color:rgba(224,80,48,.5);}\n  .wp-body{min-height:0;padding:18px 22px;font-size:13px;line-height:1.65;color:var(--text);max-height:56vh;overflow:auto;overflow-wrap:anywhere;}\n  .wp-body::-webkit-scrollbar{width:6px;}\n  .wp-body::-webkit-scrollbar-thumb{background:rgba(232,160,32,.25);}\n  .wp-row{display:grid;grid-template-columns:auto 1fr;gap:8px 22px;padding:6px 0;font-size:12.5px;font-variant-numeric:tabular-nums;border-bottom:1px dotted rgba(232,160,32,.12);}\n  .wp-row:last-child{border-bottom:none;}\n  .wp-row .k{color:var(--text-faint);letter-spacing:.08em;text-transform:uppercase;font-size:11px;}\n  .wp-row .v{color:var(--text);text-align:right;letter-spacing:.02em;}\n  .wp-row .v.ok{color:var(--green);}.wp-row .v.warn{color:var(--amber-b);}.wp-row .v.bad{color:var(--red);}\n  .wp-div{height:1px;margin:12px 0;background:linear-gradient(90deg,transparent,var(--amber-fade),transparent);}\n  .wp-note{margin-top:14px;padding:10px 14px;background:rgba(232,160,32,.06);border-left:3px solid var(--amber);color:var(--amber-b);font-size:12px;line-height:1.65;}\n  .win-popup.danger .wp-note{background:rgba(224,80,48,.08);border-left-color:var(--red);color:#f0b090;}\n  .wp-log{background:#040302;border:1px solid var(--text-faint);padding:10px 12px;max-height:150px;overflow-y:auto;font-size:11.5px;line-height:1.6;color:var(--text-dim);}\n  .wp-log::-webkit-scrollbar{width:5px;}\n  .wp-log::-webkit-scrollbar-thumb{background:rgba(232,160,32,.2);}\n  .wp-log .ll{white-space:pre-wrap;word-break:break-word;}\n  .wp-log .ll.ok{color:var(--green);}.wp-log .ll.warn{color:var(--amber-b);}.wp-log .ll.bad{color:var(--red);}.wp-log .ll.hl{color:var(--amber);}\n  .wp-prog{height:8px;background:#040302;border:1px solid var(--text-faint);position:relative;overflow:hidden;margin:8px 0;}\n  .wp-prog .f{height:100%;width:0%;background:linear-gradient(90deg,var(--amber-d),var(--amber-b));box-shadow:0 0 8px var(--amber-fade);transition:width .2s linear;}\n  .win-popup.danger .wp-prog .f{background:linear-gradient(90deg,#8a2010,var(--red-b));box-shadow:0 0 8px rgba(224,80,48,.5);}\n  .wp-btns{display:flex;gap:8px;margin-top:16px;justify-content:flex-end;}\n  .wp-btn-b{padding:6px 20px;background:linear-gradient(180deg,#1a1208,#0a0805);border:1px solid var(--amber-d);color:var(--amber);font-family:inherit;font-size:12px;letter-spacing:.15em;text-transform:uppercase;cursor:default;transition:all .15s;}\n  .wp-btn-b:hover{background:rgba(232,160,32,.15);border-color:var(--amber);color:var(--amber-b);box-shadow:0 0 14px rgba(232,160,32,.22);}\n  .wp-btn-b.primary{background:linear-gradient(180deg,#3a2408,#1a1005);border-color:var(--amber);color:var(--amber-b);}\n  .wp-btn-b.primary:hover{background:rgba(232,160,32,.25);box-shadow:0 0 18px rgba(232,160,32,.42);}\n  .win-popup.danger .wp-btn-b{border-color:rgba(224,80,48,.6);color:var(--red-b);}\n  .win-popup.danger .wp-btn-b:hover{background:rgba(224,80,48,.2);border-color:var(--red);box-shadow:0 0 14px rgba(224,80,48,.4);}\n  .win-popup.danger .wp-btn-b.primary{background:linear-gradient(180deg,#3a0e08,#1a0505);border-color:var(--red);color:#ffb090;}\n  .win-popup.danger .wp-btn-b.primary:hover{background:rgba(224,80,48,.35);box-shadow:0 0 22px rgba(224,80,48,.6);}\n  .wp-status{flex:none;display:flex;align-items:center;gap:10px;padding:6px 14px;background:linear-gradient(180deg,#0e0a06,#080604);border-top:1px solid var(--amber-d);font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--text-faint);font-variant-numeric:tabular-nums;}\n  .win-popup.danger .wp-status{border-top-color:rgba(224,80,48,.4);}\n  .wp-status .spacer{flex:1;}\n  .wp-alert-strip{height:2px;width:100%;background:repeating-linear-gradient(90deg,var(--red) 0 10px, transparent 10px 20px);animation:alertMove 1s linear infinite;}\n  @keyframes alertMove{from{background-position:0 0;}to{background-position:20px 0;}}\n  .wp-meter{display:flex;align-items:baseline;gap:10px;padding:8px 0;font-variant-numeric:tabular-nums;}\n  .wp-meter .big{font-size:34px;color:var(--amber-b);letter-spacing:.02em;text-shadow:0 0 14px rgba(232,160,32,.5);}\n  .wp-meter .unit{font-size:12px;color:var(--text-dim);letter-spacing:.06em;text-transform:uppercase;}\n  .win-popup.danger .wp-meter .big{color:var(--red-b);text-shadow:0 0 14px rgba(224,80,48,.6);}\n  .wp-wave{display:flex;align-items:flex-end;gap:1px;height:44px;padding:4px;background:#040302;border:1px solid var(--text-faint);}\n  .wp-wave i{flex:1;background:linear-gradient(180deg,var(--amber),var(--amber-d));height:10%;transition:height .1s linear;}\n  #app.handoff{opacity:.23;transition:opacity .52s ease;}\n#final{position:fixed;left:50%;top:50%;transform:translate(-50%,calc(-50% + 7px));z-index:800;width:max-content;max-width:calc(100% - 28px);padding:clamp(18px,5vh,48px) clamp(14px,5vw,84px);background:var(--bg-panel);border-block:1px solid var(--amber);color:var(--amber-b);font-size:48px;line-height:1.15;text-align:center;text-wrap:balance;font-weight:500;opacity:0;pointer-events:none;transition:transform .52s cubic-bezier(.2,.7,.2,1),opacity .44s ease;}\n  #final.show{transform:translate(-50%,-50%);opacity:1;}\n  #final::before{content:\"\";position:absolute;inset:-1px 0 auto;height:2px;background:var(--amber-b);transform:scaleX(0);opacity:0;}\n  #final.show::before{animation:final-signal .62s cubic-bezier(.2,.7,.2,1) both;}\n  @keyframes final-signal{0%{transform:scaleX(0);opacity:1;}75%{opacity:.65;}100%{transform:scaleX(1);opacity:0;}}\n  @media(max-width:700px){#final{font-size:32px;}}\n  @media(max-width:430px){#final{font-size:24px;}}\n  #hint{position:fixed;left:0;right:0;bottom:8px;z-index:700;text-align:center;font-size:10px;letter-spacing:.25em;color:var(--text-faint);opacity:0;transition:opacity .6s;pointer-events:none;text-transform:uppercase;}\n  #hint.show{opacity:.7;}\n/* Once writing starts, the swarm is the primary display; logs remain visible below it. */\n#workspace.rewrite-out{animation:rewrite-undock var(--rewrite-out-ms) ease-out both}\n@keyframes rewrite-undock{from{opacity:1}to{opacity:.45}}\n@keyframes rewrite-dock{from{opacity:var(--rewrite-from,.45);transform:translateY(3px)}to{opacity:1;transform:none}}\n#workspace.rewriting{grid-template-columns:minmax(156px,1fr) minmax(0,1.65fr) minmax(0,1fr);grid-template-rows:minmax(0,1.25fr) minmax(0,1fr);grid-template-areas:\"tele node node\" \"tele main code\";animation:rewrite-dock 155ms cubic-bezier(.2,.7,.25,1) both}\n.rewriting #teleBody{display:none}\n.rewriting #w-node{border-color:var(--amber);}\n@keyframes override-in{from{opacity:0}to{opacity:1}}\n#override-board{padding:clamp(9px,1.4vw,24px);font-variant-numeric:tabular-nums}\n#override-board h2{font-size:18px;line-height:1.2;color:var(--amber-b);margin:7px 0 15px}\n.ov-kicker,.ov-focus span{font-size:10px;color:var(--text-dim)}\n.ov-meter{display:flex;align-items:baseline;gap:8px;color:var(--text);font-size:10px}\n.ov-meter strong{font-size:36px;line-height:1;color:var(--amber-b)}\n.ov-track{height:4px;margin:10px 0 16px;background:var(--phos-off,rgba(232,160,32,.18))}\n.ov-track i{display:block;height:100%;background:var(--amber-b);transform:scaleX(0);transform-origin:left;transition:transform 100ms ease-out}\n.ov-focus{display:grid;gap:2px;padding:7px 0 7px 8px;border-left:2px solid currentColor;margin-bottom:18px;color:var(--amber-b);overflow-wrap:anywhere;transition:color .16s}\n[data-state=\"fault\"] .ov-focus{color:var(--red-b)}\n[data-state=\"retry\"] .ov-focus{color:var(--amber-b)}\n.ov-focus b{min-block-size:2lh}\n.ov-events{list-style:none;display:grid;gap:6px;margin-top:7px}\n.ov-events li{min-width:0;display:grid;gap:2px;padding:6px 8px;border-left:1px solid currentColor;background:var(--bg-win);color:var(--red-b);font-size:10px;overflow-wrap:anywhere;animation:override-in .22s ease-out both;transition:color .18s}\n.ov-events li b{font-weight:600;color:var(--text)}\n.ov-events .recovered,.complete .ov-meter strong,.complete .ov-focus{color:var(--green)}\n.complete .ov-track i{background:var(--green)}\n.rewriting #nodeGrid{grid-template-columns:repeat(12,minmax(0,1fr));grid-auto-rows:minmax(26px,1fr);height:100%;max-height:300px;gap:4px;padding:0}\n.rewriting .uav{align-items:center;justify-content:center;gap:1px;min-width:0;padding:2px 1px;border:1px solid var(--phos-off,rgba(232,160,32,.18));background:var(--bg-win);transition:background-color .18s,border-color .18s}\n.rewriting .uav svg{display:block;width:24px;height:24px;filter:none}\n.rewriting .uav :is(.sig,.ver){display:none}\n.rewriting .uav .id{font-size:11px;color:var(--text)}\n.rewriting .uav .st{line-height:1.05;color:var(--text-dim);font-size:8px}\n.rewriting .uav.writing{border-color:var(--amber-b);background:color-mix(in srgb,var(--amber) 18%,var(--bg-win))}\n.rewriting .uav.writing .st{color:var(--amber-b)}\n.rewriting .uav.fault{border-color:var(--red-b);background:color-mix(in srgb,var(--red-b) 16%,var(--bg-win))}\n.rewriting .uav.fault .st{color:var(--red-b)}\n.rewriting .uav.done .st{color:var(--green)}\n.rewriting .uav.recovered{border-color:var(--green)}\n@media(max-width:720px){\n  #workspace.rewriting{grid-template-columns:minmax(108px,.43fr) minmax(0,1fr);grid-template-areas:\"tele node\" \"tele main\"}\n  .rewriting #w-code{display:none}\n}\n@media(max-width:900px),(max-height:580px){\n  #workspace.rewriting{grid-template-rows:minmax(0,1.75fr) minmax(0,1fr)}\n  .rewriting #nodeGrid{gap:3px}\n  .rewriting .uav svg{width:15px;height:15px}\n  .rewriting .uav .id{font-size:9px;line-height:1.1}\n  .rewriting .uav .st{font-size:7px}\n  #override-board h2{margin-bottom:9px}\n  .ov-track{margin:7px 0 9px}\n  .ov-focus{margin-bottom:10px}\n}\n@media(max-width:590px){\n  .rewriting #nodeGrid{grid-template-columns:repeat(8,minmax(0,1fr))}\n  .rewriting #w-node .w-head .tag,.rewriting .uav svg{display:none}\n  #override-board h2{font-size:13px}\n  .ov-meter strong{font-size:28px}\n}\n@media(max-width:375px){\n  .rewriting #nodeGrid{grid-template-columns:repeat(6,minmax(0,1fr))}\n}\n@media(max-height:440px){\n  #workspace.rewriting{grid-template-columns:minmax(108px,.44fr) minmax(0,1fr);grid-template-rows:minmax(0,1fr);grid-template-areas:\"tele node\"}\n  .rewriting :is(#w-code,#w-main){display:none}\n  .rewriting #w-node .w-body{padding:3px 4px}\n  .rewriting #nodeGrid{grid-auto-rows:minmax(18px,1fr);gap:2px}\n  .rewriting .uav svg{display:none}\n  .rewriting .uav{padding:0;gap:0}\n  #override-board{padding:4px 5px;line-height:1.15}\n  #override-board > .ov-kicker:first-child{display:none}\n  #override-board h2{font-size:12px;margin:0 0 4px}\n  .ov-meter strong{font-size:20px}\n  .ov-track{height:2px;margin:3px 0}\n  .ov-focus{padding:0 0 0 4px;margin-bottom:3px;gap:0}\n  .ov-focus span{display:none}\n  .ov-focus b{font-size:10px;min-block-size:1lh}\n  .ov-events{gap:2px;margin-top:2px}\n  .ov-events li{padding:2px 4px;gap:0;font-size:9px}\n}\n@media(max-width:720px){\n  #hud-top,#hud-bot{gap:6px;letter-spacing:0;white-space:nowrap;overflow:hidden}\n  #hud-bot .prog{flex:1 1 0;min-width:22px}\n  #hud-bot .item:nth-last-child(-n+2),#hud-top .sep{display:none}\n}\n@media(max-width:440px){\n  #hud-top .item:has(#h-session),#hud-bot .item:nth-last-child(3),#hud-bot .item:nth-child(4){display:none}\n}\n@media(prefers-reduced-motion:reduce){\n  #workspace.rewriting,#workspace.rewrite-out,.ov-events li,#final.show::before,.wp-alert-strip{animation:none}\n  .win-popup,.win-popup.show,.win-popup.closing{transform:none;transition:opacity 65ms linear}\n  #final,#final.show{transform:translate(-50%,-50%);transition:opacity .2s ease}\n  .ov-track i,.rewriting .uav{transition:none}\n}\n\n#boot { transition-duration: calc(.55s / var(--dsh550c-speed, 1)); }\n#logo.finished .white, #logo.finished .red { animation-duration: calc(2.6s / var(--dsh550c-speed, 1)); }\n#app { transition-duration: calc(.5s / var(--dsh550c-speed, 1)); }\n.boot-text.show { animation-duration: calc(.6s / var(--dsh550c-speed, 1)); }\n#final { transition-duration: calc(.52s / var(--dsh550c-speed, 1)), calc(.44s / var(--dsh550c-speed, 1)); }\n";

		const BOOT_MARKUP = "<div id=\"boot\">\n  <div class=\"boot-stage\">\n    <svg viewBox=\"0 0 800 230\" xmlns=\"http://www.w3.org/2000/svg\">\n      <defs>\n        <filter id=\"despike\" x=\"-10%\" y=\"-10%\" width=\"120%\" height=\"120%\">\n          <feGaussianBlur in=\"SourceGraphic\" stdDeviation=\"2.2\" result=\"b\"/>\n          <feComponentTransfer in=\"b\"><feFuncA type=\"linear\" slope=\"5\" intercept=\"-2\"/></feComponentTransfer>\n        </filter>\n      </defs>\n      <g id=\"logo\" filter=\"url(#despike)\">\n        <g id=\"five1\">\n          <path class=\"white\" d=\"M164 34.8C164 34.3 180 34 199.5 34L235 34L235 42C235 46.5 234.6 50.1 234 50.3C233.5 50.4 221.1 50.7 206.5 51C181.7 51.5 179.9 51.6 178 53.5C176.9 54.6 176 56.4 176 57.5C176 58.6 175.6 60 175 60.5C174.5 61.1 174 62.5 174 63.8C174 65 173.6 66 173 66C172.5 66 171.9 67.1 171.8 68.5C171.6 69.9 171.3 71.7 171 72.5C168.4 80.3 168 81.7 168 82.8C168 84.2 172.1 84.4 173.5 83C174.1 82.4 175.6 82 177 82C178.4 82 180 81.5 180.5 81C182.6 78.9 212.4 78.9 214.5 81C215.1 81.5 217 82 218.8 82C220.6 82 222 82.4 222 83C222 83.5 223.4 84 225 84C226.7 84 228 84.4 228 85C228 85.5 228.8 86 229.8 86C230.7 86 232.1 86.4 232.8 87C234.8 88.7 235.5 89 236.5 89C237.1 89 238.3 89.9 239.3 91C240.3 92.1 242 93.7 243.1 94.5C250.1 100 256 105.6 256 106.7C256 107.1 256.5 108.1 257 108.8C257.6 109.4 258.2 110.5 258.5 111C258.8 111.6 259.9 113.2 261 114.6C262.1 116 263 117.7 263 118.4C263 119 263.5 120 264 120.5C264.6 121.1 265.1 122.3 265.3 123.3C265.4 124.2 266.1 126.7 266.8 128.8C267.5 130.8 268.1 133.5 268.3 134.8C268.4 136 268.7 137.9 269 139C269.3 140.1 269.6 144.9 269.8 149.8C269.9 154.6 270.5 159 271 159.5C271.6 160.1 272 161.4 272 162.5C272 163.6 272.5 165 273 165.5C273.6 166.1 274 167.2 274 168C274 168.8 274.5 170.1 275 170.8C275.6 171.4 276.2 172.5 276.5 173C276.8 173.6 277.5 174.6 278 175.3C278.6 175.9 279 177 279 177.5C279 178.1 281 180.6 283.5 183.2C286 185.7 288 188 288 188.2C288 188.6 288.4 189 289 189C289.6 189 290 189.4 290 190C290 190.7 290.4 191 291.5 191C292.1 191 293.2 191.7 294 192.5C294.8 193.3 295.7 194 296 194C296.3 194 297 194.4 297.5 195C298.1 195.5 298.7 196 299 196C299.3 196 299.7 196.2 300 196.5C300.3 196.8 300.7 197 301 197C301.3 197 301.7 197.2 302 197.5C302.3 197.8 303.2 198 304 198C305.6 198 306 198.2 306 199C306 199.8 306.4 200 308.5 200C309.6 200 310.7 200.2 311 200.5C311.3 200.8 312 201 312.5 201C313.1 201 313.7 201.2 314 201.5C314.3 201.8 315.2 202 316 202C316.8 202 317.7 202.2 318 202.5C318.7 203.1 327.4 203.1 328 202.5C328.3 202.2 329.6 202 331 202C332.4 202 333.7 201.8 334 201.5C334.3 201.2 334.7 201 335 201C335.3 201 335.7 200.8 336 200.5C336.3 200.2 337.9 200 339.5 200C342.6 200 343 199.9 343 199C343 198.2 343.4 198 345.5 198C347.6 198 348 197.8 348 197C348 196.2 348.4 196 350 196C351.6 196 352 195.8 352 195C352 194.4 352.4 194 353 194C353.3 194 353.7 193.8 354 193.5C354.3 193.2 354.7 193 355 193C355.6 193 356 192.6 356 192C356 191.3 356.4 191 357.5 191C358.6 191 359 190.7 359 190C359 189.4 359.4 189 360 189C360.7 189 366 183.7 366 183C366 182.4 366.4 182 367 182C367.6 182 368 181.6 368 181C368 180.7 368.4 180.1 369 179.5C369.5 179 370 178.3 370 178C370 177.2 370.4 177 372.5 177C374.9 177 375 177.1 375 179C375 179.8 375.5 181 376 181.5C376.6 182.1 377 182.7 377 183C377 183.3 377.5 184 378 184.5C378.6 185.1 379 185.7 379 186C379 186.3 379.2 186.7 379.5 187C379.8 187.3 380 187.7 380 188C380 188.6 380.4 189 381 189C381.8 189 382 189.4 382 191.5C382 193.6 381.8 194 381 194C380.4 194 380 194.4 380 195C380 195.6 379.6 196 379 196C378.4 196 378 196.4 378 197C378 197.7 374.7 201 374 201C373.4 201 373 201.4 373 202C373 202.6 372.6 203 372 203C371.7 203 371.1 203.5 370.5 204C370 204.6 369.3 205 369 205C368.4 205 368 205.4 368 206C368 206.6 367.6 207 367 207C366.7 207 366.3 207.2 366 207.5C365.7 207.8 365.3 208 365 208C364.4 208 364 208.4 364 209C364 209.7 363.6 210 362.5 210C361.4 210 361 210.3 361 211C361 211.8 360.6 212 359 212C357.4 212 357 212.2 357 213C357 213.8 356.6 214 354.5 214C353.4 214 352.1 214.5 351.5 215C351 215.6 349.8 216 349 216C348.2 216 347.3 216.2 347 216.5C346.7 216.8 346.3 217 346 217C345.7 217 345.3 217.2 345 217.5C344.7 217.8 344.1 218 343.5 218C343 218 342.3 218.2 342 218.5C341.7 218.8 339.9 219 338 219C336.1 219 334.3 219.2 334 219.5C333.7 219.8 333.1 220 332.5 220C332 220 331.3 220.2 331 220.5C330.4 221.2 318.7 221.2 318 220.5C317.7 220.2 317.3 220 317 220C316.7 220 316.3 219.8 316 219.5C315.7 219.2 313.5 219 311 219C308.5 219 306.3 218.8 306 218.5C305.7 218.2 305.3 218 305 218C304.7 218 304.3 217.8 304 217.5C303.7 217.2 303.3 217 303 217C302.7 217 302.3 216.8 302 216.5C301.7 216.2 300.8 216 300 216C299.2 216 298.1 215.6 297.5 215C297 214.5 295.8 214 295 214C294.2 214 293.1 213.6 292.5 213C292 212.5 291.3 212 291 212C290.7 212 290.3 211.8 290 211.5C289.7 211.2 289.3 211 289 211C288.7 211 288.3 210.8 288 210.5C287.7 210.2 287.3 210 287 210C286.7 210 285.8 209.3 285 208.5C284.2 207.7 283.1 207 282.5 207C281.4 207 281 206.7 281 206C281 205.4 280.6 205 280 205C279.4 205 279 204.6 279 204C279 203.3 278.6 203 277.5 203C276.4 203 276 202.7 276 202C276 201.4 275.6 201 275 201C274.4 201 274 200.6 274 200C274 199.4 273.6 199 273 199C272.4 199 272 198.6 272 198C272 197.7 271.5 197.1 271 196.5C270.4 196 270 195.3 270 195C270 194.4 269.6 194 269 194C268.4 194 267 192.6 267 192C267 191.4 266.6 191 266 191C265.4 191 265 190.6 265 190C265 189.7 264.8 189.3 264.5 189C264.2 188.7 264 188.3 264 188C264 187.7 263.3 186.8 262.5 186C261.7 185.2 261 184.3 261 184C261 183.7 260.8 183.3 260.5 183C260.2 182.7 260 182.1 260 181.5C260 180.4 259.7 180 259 180C258.2 180 258 179.6 258 177.5C258 175.4 257.8 175 257 175C256.2 175 256 174.6 256 173C256 172.2 255.5 171.1 255 170.5C254.4 170 254 168.4 254 167C254 165.6 253.8 164.3 253.5 164C253.2 163.7 253 163.3 253 163C253 162.7 252.8 162.3 252.5 162C252.2 161.7 252 160.8 252 160C252 159.2 251.8 158.3 251.5 158C251.2 157.7 251 153.9 251 149.5C251 145.1 250.8 141.3 250.5 141C250.2 140.7 250 140.1 250 139.5C250 139 249.8 138.3 249.5 138C249.2 137.7 249 136.2 249 134.5C249 132.9 248.5 131.1 248 130.5C247.4 130 247 128.8 247 128C247 127.2 246.3 125.8 245.5 125C244.7 124.2 244 123.1 244 122.5C244 121.4 243.7 121 243 121C242.3 121 242 120.6 242 119.5C242 118.4 241.7 118 241 118C240.4 118 240 117.6 240 117C240 116.7 239.3 115.8 238.5 115C237.7 114.2 237 113.3 237 113C237 112.4 236.6 112 236 112C235.7 112 234.4 110.9 233 109.5C231.6 108.1 230.1 107 229.5 107C228.4 107 228 106.7 228 106C228 105.2 227.6 105 226 105C224.4 105 224 104.8 224 104C224 103.4 223.6 103 223 103C222.7 103 222.3 102.8 222 102.5C221.7 102.2 221.3 102 221 102C220.7 102 220.3 101.8 220 101.5C219.7 101.2 219.3 101 219 101C218.7 101 218.3 100.8 218 100.5C217.7 100.2 216.8 100 216 100C215.2 100 214.1 99.6 213.5 99C213 98.5 210.7 98 208.5 98C206.3 98 204.3 97.8 204 97.5C203.4 96.9 192.7 96.9 192 97.5C191.7 97.8 189.7 98 187.5 98C185.3 98 183.3 98.2 183 98.5C182.7 98.8 182.3 99 182 99C181.7 99 181.3 99.2 181 99.5C180.7 99.8 180.1 100 179.5 100C179 100 178.3 100.2 178 100.5C177.7 100.8 177.3 101 177 101C176.7 101 176.3 101.2 176 101.5C175.7 101.8 175.3 102 175 102C174.7 102 174.3 102.2 174 102.5C173.7 102.8 173.1 103 172.5 103C171.4 103 171 103.3 171 104C171 104.8 170.6 105 169 105C167.4 105 167 105.2 167 106C167 106.6 166.6 107 166 107C165.7 107 165.1 107.5 164.5 108C164 108.6 163.3 109 163 109C162.4 109 160 111.4 160 112C160 112.6 159.6 113 159 113C158.7 113 158.1 113.5 157.5 114C156.5 115.1 153.8 115.4 153 114.5C152.7 114.2 152.3 114 152 114C151.7 114 151.1 113.6 150.5 113C150 112.5 149.3 112 149 112C148.7 112 148.3 111.8 148 111.5C147.7 111.2 147.3 111 147 111C146.7 111 146.1 110.6 145.5 110C145 109.5 144.3 109 144 109C143.4 109 141 106.7 141 106C141 105.7 141.2 105.3 141.5 105C141.8 104.7 142 103.6 142 102.5C142 101.4 142.2 100.3 142.5 100C142.8 99.7 143 99.3 143 99C143 98.7 143.2 98.3 143.5 98C143.8 97.7 144 96.6 144 95.5C144 94.4 144.2 93.3 144.5 93C144.8 92.7 145 92.3 145 92C145 91.7 145.2 91.3 145.5 91C145.8 90.7 146 89.6 146 88.5C146 87.4 146.2 86.3 146.5 86C146.8 85.7 147 85.3 147 85C147 84.7 147.2 84.3 147.5 84C147.8 83.7 148 83.3 148 83C148 82.7 148.2 82.3 148.5 82C148.8 81.7 149 80.8 149 80C149 79.2 149.2 78.3 149.5 78C149.8 77.7 150 77.1 150 76.5C150 76 150.2 75.3 150.5 75C150.8 74.7 151 73.8 151 73C151 72.2 151.4 71.1 152 70.5C152.5 70 153 68.8 153 68C153 67.2 153.2 66.3 153.5 66C153.8 65.7 154 65.3 154 65C154 64.7 154.2 64.3 154.5 64C154.8 63.7 155 62.8 155 62C155 61.2 155.2 60.3 155.5 60C155.8 59.7 156 59.1 156 58.5C156 58 156.2 57.3 156.5 57C156.8 56.7 157 56.3 157 56C157 55.7 157.2 55.3 157.5 55C157.8 54.7 158 53.6 158 52.5C158 51.4 158.2 50.3 158.5 50C158.8 49.7 159 49.3 159 49C159 48.7 159.2 48.3 159.5 48C159.8 47.7 160 46.6 160 45.5C160 44.4 160.4 43.1 161 42.5C161.5 42 162 40.6 162 39.5C162 38.4 162.4 37.1 163 36.5C163.5 36 164 35.2 164 34.8Z\"/>\n          <path class=\"white\" d=\"M138.8 168.5C138.9 168.8 139.2 169.5 139.5 170C139.8 170.6 140.5 171.6 141 172.3C141.6 172.9 142 174 142 174.5C142 175.7 142.4 176.2 149.8 184.5C153 188.1 156 191 156.5 191C157.1 191 158.6 192.1 160 193.5C161.4 194.9 163 196 163.5 196C164.1 196 165 196.4 165.5 197C166.1 197.5 167.2 198 168 198C168.8 198 170 198.4 170.5 199C171.1 199.5 172.5 200.1 173.8 200.2C175 200.4 177 200.8 178.3 201.2C181.7 202.4 182.6 202.5 188.5 202.5C194.4 202.5 198.6 201.9 202.3 200.7C203.5 200.3 205 200 205.5 200C206.1 200 207 199.5 207.5 199C208.1 198.4 209.2 198 210 198C210.8 198 212.1 197.5 212.8 197C213.9 196.1 214.2 195.9 217 194.5C220.1 192.9 227.4 186.6 230.9 182.5C232.5 180.6 234.8 179 235.9 179C237.1 179 238 179.3 238 179.8C238 180.2 238.5 181 239 181.5C239.6 182.1 240 183.2 240 184C240 184.8 240.5 186.1 241 186.8C241.6 187.4 242.2 188.5 242.5 189C242.8 189.6 243.2 190.3 243.5 190.6C243.8 191 244 192.2 244 193.4C244 195.6 238.8 201.6 234 205C232.5 206.1 230.4 207.7 229.3 208.5C228.3 209.3 227.1 210 226.5 210C226 210 225.1 210.5 224.5 211C224 211.6 223.3 212 223 212C222.7 212 222.3 212.2 222 212.5C221.7 212.8 221.3 213 221 213C220.7 213 220.3 213.2 220 213.5C219.7 213.8 219.1 214 218.5 214C218 214 217.3 214.2 217 214.5C216.7 214.8 216.3 215 216 215C215.7 215 215.3 215.2 215 215.5C214.7 215.8 213.8 216 213 216C212.2 216 211.3 216.2 211 216.5C210.7 216.8 210.1 217 209.5 217C209 217 208.1 217.5 207.5 218C207 218.6 204.5 219 202 219C199.5 219 197.3 219.2 197 219.5C196.7 219.8 196.1 220 195.5 220C195 220 194.3 220.2 194 220.5C193.4 221.2 182.7 221.2 182 220.5C181.7 220.2 181.3 220 181 220C180.7 220 180.3 219.8 180 219.5C179.7 219.2 177.7 219 175.5 219C173.3 219 171.3 218.8 171 218.5C170.7 218.2 170.3 218 170 218C169.7 218 169.3 217.8 169 217.5C168.7 217.2 168.1 217 167.5 217C167 217 166.3 216.8 166 216.5C165.7 216.2 164.8 216 164 216C162.4 216 162 215.8 162 215C162 214.2 161.6 214 160 214C158.4 214 158 213.8 158 213C158 212.2 157.6 212 155.5 212C153.4 212 153 211.8 153 211C153 210.3 152.6 210 151.5 210C151 210 149.8 209.3 149 208.5C148.2 207.7 147.3 207 147 207C146.4 207 146 206.6 146 206C146 205.3 145.6 205 144.5 205C143.4 205 143 204.7 143 204C143 203.4 142.6 203 142 203C141.4 203 141 202.6 141 202C141 201.4 140.6 201 140 201C139.4 201 134 195.7 134 195C134 194.4 133.6 194 133 194C132.4 194 132 193.6 132 193C132 192.7 131.5 192.1 131 191.5C130.4 191 130 190.3 130 190C130 189.4 129.6 189 129 189C128.3 189 128 188.6 128 187.5C128 187 127.5 186.1 127 185.5C126.4 185 126 184.3 126 184C126 183.7 125.5 183.1 125 182.5C124.4 182 124 181.3 124 181C124 180.7 123.8 180.3 123.5 180C123.2 179.7 123 179.1 123 178.5C123 178 122.8 177.3 122.5 177C122.2 176.7 122 176.3 122 176C122 175.7 121.8 175.3 121.5 175C120.6 174.2 120.9 173 122 173C122.3 173 123 172.5 123.5 172C124.1 171.4 125.2 171 126 171C126.8 171 127.7 170.8 128 170.5C128.3 170.2 128.7 170 129 170C129.3 170 129.7 169.8 130 169.5C130.3 169.2 130.7 169 131 169C131.3 169 131.7 168.8 132 168.5C132.7 167.8 138.4 167.8 138.8 168.5Z\"/>\n        </g>\n        <g id=\"five2\">\n          <path class=\"white\" d=\"M372 49.3C371.5 49.7 370.7 50.2 370.3 50.5C369.8 50.8 357 51.1 341.8 51.3C326.5 51.4 313.7 51.6 313.3 51.8C311.9 52.2 311 53.5 311 55C311 55.8 310.6 57 310 57.5C309.5 58.1 308.9 59.3 308.8 60.3C308.3 63.2 307.6 65.7 304.5 75L301.5 84L304 84C305.4 84 307 83.5 307.5 83C308.1 82.4 309.9 82 311.5 82C313.2 82 315 81.5 315.5 81C317.6 78.9 348.4 78.9 350.5 81C351.1 81.5 352.6 82 354 82C355.4 82 357 82.4 357.5 83C358.1 83.5 359.4 84 360.5 84C361.6 84 363.1 84.4 363.8 85C364.4 85.5 365.5 86.2 366 86.5C366.6 86.8 368 87.9 369.3 89C370.5 90.1 372.2 91 373 91C373.8 91 375.1 91.7 375.8 92.5C376.5 93.3 377.5 94.5 378 95C387.4 104.4 391.7 109.4 393.5 113C394.2 114.3 395.7 116.7 397 118.3C397.6 118.9 398 120.2 398 121C398 121.8 398.5 123 399 123.5C399.6 124.1 400 125.4 400 126.5C400 127.6 400.5 129 401 129.5C401.6 130.1 402.1 131.3 402.3 132.3C402.4 133.2 402.7 134.7 403 135.5C403.9 138.3 404.5 141 404.8 143.8C404.9 145.3 405.5 147 406 147.5C406.6 148.1 407 149.4 407 150.5C407 151.6 407.5 153 408 153.5C408.6 154.1 409.1 155.1 409.3 155.8C409.7 157.8 410 158.5 411 159.5C411.6 160.1 412 161 412 161.5C412 162.1 412.9 163.5 414 164.7C415.1 165.9 416 167.5 416 168.2C416 168.9 417.2 170.6 418.6 172C420 173.4 422.8 176.2 424.7 178.3C426.6 180.3 429.7 183.3 431.6 184.9C433.5 186.5 435 188 435 188.2C435 188.7 435.5 189 436.5 189C437.6 189 438 189.3 438 190C438 190.8 438.4 191 440 191C441.6 191 442 191.2 442 192C442 192.7 442.4 193 443.5 193C444.1 193 445 193.4 445.5 194C446.1 194.5 446.7 195 447 195C447.3 195 447.7 195.2 448 195.5C448.3 195.8 449 196 449.5 196C450.1 196 451 196.4 451.5 197C452.1 197.5 453.4 198 454.5 198C455.6 198 456.7 198.2 457 198.5C457.3 198.8 457.7 199 458 199C458.3 199 458.7 199.2 459 199.5C459.3 199.8 460.9 200 462.5 200C464.2 200 465.7 200.2 466 200.5C466.3 200.8 466.7 201 467 201C467.3 201 467.7 201.2 468 201.5C468.3 201.8 469.6 202 471 202C472.4 202 473.7 202.2 474 202.5C474.7 203.1 484.4 203.1 485 202.5C485.3 202.2 487.1 202 489 202C490.9 202 492.7 201.8 493 201.5C493.3 201.2 493.7 201 494 201C494.3 201 494.7 200.8 495 200.5C495.3 200.2 496.6 200 498 200C499.4 200 500.7 199.8 501 199.5C501.3 199.2 501.7 199 502 199C502.3 199 502.7 198.8 503 198.5C503.3 198.2 504.4 198 505.5 198C506.6 198 508 197.5 508.5 197C509.1 196.4 510 196 510.5 196C511.1 196 511.7 195.8 512 195.5C512.3 195.2 512.7 195 513 195C513.6 195 514 194.6 514 194C514 193.1 514.5 193 517.5 193C519.2 193 520.7 193.2 521 193.5C521.3 193.8 521.7 194 522 194C522.6 194 523 194.4 523 195C523 195.3 523.2 195.7 523.5 196C523.8 196.3 524 196.7 524 197C524 197.6 524.4 198 525 198C525.6 198 526 198.4 526 199C526 199.6 526.4 200 527 200C527.6 200 528 200.4 528 201C528 201.3 528.5 202 529 202.5C529.6 203.1 530 204.2 530 205C530 206.9 529.9 207 528 207C526.4 207 526 207.2 526 208C526 208.6 525.6 209 525 209C524.7 209 524.3 209.2 524 209.5C523.7 209.8 523.1 210 522.5 210C521.4 210 521 210.3 521 211C521 211.8 520.6 212 519 212C518.2 212 517.1 212.5 516.5 213C516 213.6 514.8 214 514 214C512.4 214 512 214.2 512 215C512 215.9 511.6 216 509 216C507.6 216 506.3 216.2 506 216.5C505.7 216.8 505.1 217 504.5 217C504 217 503.3 217.2 503 217.5C502.7 217.8 502.3 218 502 218C501.7 218 501.3 218.2 501 218.5C500.7 218.8 498.5 219 496 219C493.5 219 491.3 219.2 491 219.5C490.7 219.8 490.3 220 490 220C489.7 220 489.3 220.2 489 220.5C488.4 221.2 472.7 221.2 472 220.5C471.7 220.2 471.3 220 471 220C470.7 220 470.3 219.8 470 219.5C469.7 219.2 467.5 219 465 219C462.5 219 460.3 218.8 460 218.5C459.7 218.2 459.1 218 458.5 218C458 218 457.3 217.8 457 217.5C456.7 217.2 456.1 217 455.5 217C455 217 454.3 216.8 454 216.5C453.7 216.2 452.6 216 451.5 216C450.4 216 449.1 215.6 448.5 215C448 214.5 446.6 214 445.5 214C443.4 214 443 213.8 443 213C443 212.2 442.6 212 441 212C440.2 212 439.1 211.6 438.5 211C438 210.5 437.1 210 436.5 210C436 210 435.1 209.6 434.5 209C434 208.5 433.3 208 433 208C432.7 208 432.3 207.8 432 207.5C431.7 207.2 431.3 207 431 207C430.4 207 430 206.6 430 206C430 205.3 429.6 205 428.5 205C428 205 427.1 204.6 426.5 204C426 203.5 425.1 203 424.5 203C423.4 203 423 202.7 423 202C423 201.4 422.6 201 422 201C421.4 201 420 199.6 420 199C420 198.4 419.6 198 419 198C418.7 198 418.3 197.8 418 197.5C417.7 197.2 417.3 197 417 197C416.4 197 416 196.6 416 196C416 195.4 411.7 191 411 191C410.4 191 408 188.7 408 188C408 187.4 407.6 187 407 187C406.4 187 406 186.6 406 186C406 185.7 405.5 185.1 405 184.5C404.4 184 404 183.3 404 183C404 182.4 403.6 182 403 182C402.3 182 402 181.6 402 180.5C402 179.4 401.7 179 401 179C400.3 179 400 178.6 400 177.5C400 177 399.5 176.1 399 175.5C398.4 175 398 174.3 398 174C398 173.7 397.3 172.8 396.5 172C395.7 171.2 395 169.8 395 169C395 168.2 394.5 167.1 394 166.5C393.4 166 393 165.1 393 164.5C393 164 392.5 163.1 392 162.5C391.4 162 391 160.8 391 160C391 159.2 390.5 158.1 390 157.5C389.4 157 389 156.1 389 155.5C389 155 388.8 154.3 388.5 154C388.2 153.7 388 152.4 388 151C388 148.4 387.9 148 387 148C386.1 148 386 147.5 386 144C386 142.1 385.5 140.1 385 139.5C384.4 139 384 137.6 384 136.5C384 135.4 383.5 134.1 383 133.5C382.4 133 382 131.8 382 131C382 130.2 381.5 129.1 381 128.5C380.4 128 380 127.3 380 127C380 126.7 379.8 126.3 379.5 126C379.2 125.7 379 125.1 379 124.5C379 123.4 378.7 123 378 123C377.4 123 377 122.6 377 122C377 121.7 376.5 121.1 376 120.5C375.4 120 375 119.3 375 119C375 118.7 374.3 117.8 373.5 117C372.7 116.2 372 115.3 372 115C372 114.4 371.6 114 371 114C370.4 114 370 113.6 370 113C370 112.4 369.6 112 369 112C368.4 112 368 111.6 368 111C368 110.1 364.5 107 363.5 107C362.4 107 362 106.7 362 106C362 105.3 361.6 105 360.5 105C359.4 105 359 104.7 359 104C359 103.3 358.6 103 357.5 103C357 103 356.3 102.8 356 102.5C355.7 102.2 355.3 102 355 102C354.7 102 354.1 101.6 353.5 101C353 100.5 351.8 100 351 100C350.2 100 349.3 99.8 349 99.5C348.7 99.2 348.3 99 348 99C347.7 99 347.3 98.8 347 98.5C346.7 98.2 344.7 98 342.5 98C340.3 98 338.3 97.8 338 97.5C337.4 96.9 327.7 96.9 327 97.5C326.7 97.8 324.7 98 322.5 98C320.3 98 318.3 98.2 318 98.5C317.7 98.8 317.3 99 317 99C316.7 99 316.3 99.2 316 99.5C315.7 99.8 314.8 100 314 100C313.2 100 312.3 100.2 312 100.5C311.7 100.8 311.3 101 311 101C310.7 101 310.1 101.5 309.5 102C309 102.6 307.8 103 307 103C306.2 103 305.1 103.5 304.5 104C304 104.6 303.3 105 303 105C302.4 105 302 105.4 302 106C302 106.7 301.6 107 300.5 107C299.5 107 297 109.1 297 110C297 110.6 296.6 111 296 111C295.7 111 295.3 111.2 295 111.5C294.7 111.8 294.3 112 294 112C293.4 112 293 112.4 293 113C293 113.7 292.6 114 291.5 114C290.4 114 290 114.3 290 115C290 116 289.5 116 288.5 115C288 114.5 287.1 114 286.5 114C286 114 285.1 113.6 284.5 113C284 112.5 283.3 112 283 112C282.7 112 281.8 111.3 281 110.5C280.2 109.7 279.3 109 279 109C278.7 109 278.1 108.6 277.5 108C277 107.5 276.3 107 276 107C274.9 107 274.6 105.9 275.5 105C275.8 104.7 276 103.6 276 102.5C276 101.4 276.2 100.3 276.5 100C276.8 99.7 277 99.3 277 99C277 98.7 277.2 98.3 277.5 98C277.8 97.7 278 97.3 278 97C278 96.7 278.2 96.3 278.5 96C278.8 95.7 279 94.6 279 93.5C279 91.4 279.2 91 280 91C280.9 91 281 90.6 281 87.5C281 85.9 281.4 84.1 282 83.5C282.5 83 283 81.6 283 80.5C283 79.4 283.4 78.1 284 77.5C284.5 77 285 76.3 285 76C285 75.7 285.2 75.3 285.5 75C285.8 74.7 286 73.4 286 72C286 70.6 286.4 69.1 287 68.5C287.5 68 288 66.6 288 65.5C288 64.4 288.4 63.1 289 62.5C289.5 62 290 60.4 290 59C290 57.6 290.4 56.1 291 55.5C291.5 55 292 53.6 292 52.5C292 51.4 292.2 50.3 292.5 50C292.8 49.7 293 49.3 293 49C293 48.7 293.4 48.1 294 47.5C294.5 47 295 45.4 295 44C295 41.4 295.1 41 296 41C296.9 41 297 40.6 297 38C297 36.6 297.3 35.2 297.8 34.8C298.7 33.8 371.3 33.8 372.3 34.8C372.7 35.2 372.8 35.7 372.5 36C371.9 36.6 371.9 38.4 372.5 39C373.4 39.9 373 48.5 372 49.3Z\"/>\n        </g>\n        <g id=\"red0\">\n          <path class=\"red\" d=\"M508.5 33C509.1 33.5 510.5 34 511.8 34C513 34 514 34.4 514 35C514 35.5 515 36 516.3 36C517.5 36 519.2 36.7 520 37.5C520.8 38.3 522.2 39 523 39C523.8 39 525.5 39.9 526.7 41C527.9 42.1 529.6 43 530.5 43C531.3 43 532 43.4 532 44C532 44.5 532.6 45 533.3 45C533.9 45 535.7 46.1 537.2 47.5C538.7 48.9 540.3 50 540.7 50C541.1 50 542.1 50.7 542.8 51.5C543.5 52.3 546 55.1 548.5 57.6C554.2 63.4 557.6 68 556.3 68C554.3 68 548.5 74.8 543 83.4C542.5 84.3 541.6 85.6 541 86.3C540.5 86.9 540 88 540 88.5C540 89.1 539.3 90.2 538.5 91C537.7 91.8 536.9 93.3 536.8 94.3C536.6 95.2 535.7 98.4 534.8 101.3C533.8 104.1 532.9 107.5 532.8 108.8C532.6 110 532.3 112.1 532 113.5C531.4 116.4 530.5 124.4 530.5 126.5C530.5 128.4 531.4 134.4 532 137C532.3 138.1 532.6 140.2 532.7 141.7C532.8 143.2 533.4 144.9 534 145.5C534.5 146 535 147.6 535 149C535 150.4 535.5 152 536 152.5C536.6 153.1 537 154.2 537 155C537 155.8 537.5 157.1 538 157.8C538.6 158.4 539.4 159.7 539.8 160.5C540.2 161.3 540.7 162 541 162C541.8 162 542 162.4 542 164C542 165.9 542.2 166 544 166C545.6 166 546 165.8 546 165C546 164.7 546.4 164.1 547 163.5C547.5 163 548 162.1 548 161.5C548 161 548.2 160.3 548.5 160C548.8 159.7 549 159.3 549 159C549 158.7 549.4 158.1 550 157.5C550.5 157 551 155.8 551 155C551 154.2 551.4 153.1 552 152.5C552.5 152 553 150.6 553 149.5C553 148.4 553.4 147.1 554 146.5C554.5 146 555 144.6 555 143.5C555 142.4 555.2 141.3 555.5 141C555.8 140.7 556 139.2 556 137.5C556 135.9 556.2 134.3 556.5 134C556.8 133.7 557 132.2 557 130.5C557 128.9 557.2 127.3 557.5 127C558.1 126.4 558.1 125.6 557.5 125C557.2 124.7 557 122.3 557 119.5C557 116.8 556.8 114.3 556.5 114C556.2 113.7 556 112.4 556 111C556 109.6 555.8 108.3 555.5 108C555.2 107.7 555 106.8 555 106C555 105.2 554.8 104.3 554.5 104C554.2 103.7 554 103.3 554 103C554 102.7 553.8 102.3 553.5 102C553.2 101.7 553 100.6 553 99.5C553 98.4 552.8 97.3 552.5 97C552.2 96.7 552.2 96.3 552.5 96C552.8 95.7 553 95.1 553 94.5C553 94 553.7 92.8 554.5 92C555.3 91.2 556 90.3 556 90C556 89.7 556.4 89.1 557 88.5C557.5 88 558 87.3 558 87C558 86.4 558.4 86 559 86C559.7 86 560 85.6 560 84.5C560 83.4 560.3 83 561 83C561.3 83 561.7 82.8 562 82.5C563.5 81 567 82.5 567 84.5C567 85.1 567.5 86 568 86.5C568.6 87.1 569 88.2 569 89C569 89.8 569.2 90.7 569.5 91C569.8 91.3 570 91.7 570 92C570 92.3 570.2 92.7 570.5 93C570.8 93.3 571 93.7 571 94C571 94.3 571.2 94.7 571.5 95C571.8 95.3 572 96.4 572 97.5C572 98.6 572.5 100 573 100.5C573.6 101.1 574 103.1 574 105C574 106.9 574.2 108.7 574.5 109C574.8 109.3 575 110 575 110.5C575 111.1 575.2 111.7 575.5 112C576.5 113 576 137.5 575 138.5C574.5 139.1 574 141.3 574 143.5C574 145.7 573.8 147.7 573.5 148C573.2 148.3 573 148.7 573 149C573 149.3 572.8 149.7 572.5 150C572.2 150.3 572 151.2 572 152C572 152.8 571.8 153.7 571.5 154C571.2 154.3 571 155 571 155.5C571 156.1 570.6 157 570 157.5C569.5 158.1 569 159.2 569 160C569 160.8 568.6 162 568 162.5C567.5 163.1 567 164.2 567 165C567 165.8 566.6 167 566 167.5C565.5 168.1 565 169 565 169.5C565 170.1 564.3 171.2 563.5 172C562.7 172.8 562 173.7 562 174C562 174.3 561.6 175 561 175.5C560.5 176.1 560 177 560 177.5C560 178.1 559.6 179 559 179.5C558.5 180.1 558 180.7 558 181C558 181.6 557.6 182 557 182C556.4 182 556 182.4 556 183C556 183.3 554.9 184.6 553.5 186C552.1 187.4 551 188.7 551 189C551 189.6 549.6 191 549 191C548.4 191 548 191.4 548 192C548 192.6 547.6 193 547 193C546.7 193 546.3 193.2 546 193.5C545.4 194.2 542.6 194.2 542 193.5C541.7 193.2 541.3 193 541 193C540.4 193 540 192.6 540 192C540 191.4 539.6 191 539 191C538.4 191 538 190.6 538 190C538 189.7 536.6 188.2 535 186.5C533.3 184.9 532 183.3 532 183C532 182.4 531.6 182 531 182C530.3 182 530 181.6 530 180.5C530 180 529.5 179.1 529 178.5C528.4 178 528 177.3 528 177C528 176.7 527.5 176.1 527 175.5C526.4 175 526 174.3 526 174C526 173.7 525.8 173.3 525.5 173C525.2 172.7 525 172.3 525 172C525 171.7 524.5 171.1 524 170.5C523.4 170 523 169.1 523 168.5C523 168 522.5 167.1 522 166.5C521.4 166 521 165.3 521 165C521 164.7 520.8 164.3 520.5 164C520.2 163.7 520 163.3 520 163C520 162.7 519.8 162.3 519.5 162C519.2 161.7 519 161.1 519 160.5C519 160 518.8 159.3 518.5 159C518.2 158.7 518 158.1 518 157.5C518 157 517.8 156.3 517.5 156C517.2 155.7 517 155.1 517 154.5C517 154 516.8 153.3 516.5 153C516.2 152.7 516 151.6 516 150.5C516 149.4 515.8 148.3 515.5 148C515.2 147.7 515 147.3 515 147C515 146.7 514.8 146.3 514.5 146C514.2 145.7 514 144.2 514 142.5C514 140.9 513.8 139.3 513.5 139C513.2 138.7 513 137.6 513 136.5C513 135.4 512.8 134.3 512.5 134C511.8 133.4 511.8 116.7 512.5 116C512.8 115.7 513 114.6 513 113.5C513 112.4 513.2 111.3 513.5 111C513.8 110.7 514 108.7 514 106.5C514 104.3 514.2 102.3 514.5 102C514.8 101.7 515 101.3 515 101C515 100.7 515.2 100.3 515.5 100C515.8 99.7 516 98.8 516 98C516 97.2 516.2 96.3 516.5 96C516.8 95.7 517 95.3 517 95C517 94.7 517.2 94.3 517.5 94C517.8 93.7 518 93.1 518 92.5C518 92 518.2 91.3 518.5 91C518.8 90.7 519 89.8 519 89C519 88.2 519.4 87.1 520 86.5C520.5 86 521 84.8 521 84C521 82.4 521.2 82 522 82C522.7 82 523 81.6 523 80.5C523 80 523.7 78.8 524.5 78C525.3 77.2 526 76.1 526 75.5C526 75 526.4 74.1 527 73.5C527.5 73 528 72.1 528 71.5C528 70.4 528.3 70 529 70C529.9 70 530 69.6 530 67C530 64.4 529.9 64 529 64C528.7 64 528.1 63.6 527.5 63C527 62.5 526.3 62 526 62C525.7 62 525.3 61.8 525 61.5C524.7 61.2 524.3 61 524 61C523.7 61 522.8 60.3 522 59.5C521.2 58.7 520.3 58 520 58C519.7 58 519.3 57.8 519 57.5C518.7 57.2 518.1 57 517.5 57C516.4 57 516 56.7 516 56C516 55.2 515.6 55 514 55C512.4 55 512 54.8 512 54C512 53.2 511.6 53 510 53C509.2 53 508.3 52.8 508 52.5C507.7 52.2 507.3 52 507 52C506.7 52 506.3 51.8 506 51.5C505.7 51.2 505.1 51 504.5 51C504 51 503.3 50.8 503 50.5C502.7 50.2 501.6 50 500.5 50C499.4 50 498.3 49.8 498 49.5C497.7 49.2 497.3 49 497 49C496.7 49 496.3 48.8 496 48.5C495.7 48.2 493 48 490 48C487 48 484.3 47.8 484 47.5C483.4 46.9 478.7 46.9 478 47.5C477.7 47.8 474.4 48 470.5 48C466.7 48 463.1 48.5 462.5 49C462 49.6 460.4 50 459 50C457.6 50 456.3 50.2 456 50.5C455.7 50.8 455.3 51 455 51C454.7 51 454.1 51.5 453.5 52C453 52.6 451.6 53 450.5 53C448.4 53 448 53.2 448 54C448 54.8 447.6 55 446 55C444.4 55 444 55.2 444 56C444 56.7 443.6 57 442.5 57C442 57 441.1 57.5 440.5 58C440 58.6 439.1 59 438.5 59C438 59 436.8 59.7 436 60.5C435.2 61.3 434.3 62 434 62C433.7 62 433.1 62.5 432.5 63C432 63.6 431.3 64 431 64C430.4 64 430 64.4 430 65C430 65.6 429.6 66 429 66C428.4 66 428 66.4 428 67C428 67.6 427.6 68 427 68C426.4 68 425 69.4 425 70C425 70.6 424.6 71 424 71C423.4 71 423 71.4 423 72C423 72.6 422.6 73 422 73C421.4 73 421 73.4 421 74C421 74.3 420.3 75.2 419.5 76C418.7 76.8 418 78 418 78.5C418 79.6 417.7 80 417 80C416.4 80 416 80.4 416 81C416 81.6 415.6 82 415 82C414.2 82 414 82.4 414 84C414 85.6 413.8 86 413 86C412.3 86 412 86.4 412 87.5C412 88.1 411.8 88.7 411.5 89C411.2 89.3 411 89.7 411 90C411 90.3 410.8 90.7 410.5 91C410.2 91.3 410 91.7 410 92C410 92.3 409.8 92.7 409.5 93C409.2 93.3 409 93.7 409 94C409 94.3 408.6 95 408 95.5C407.5 96.1 407 97.2 407 98C407 99.9 406.9 100 404.5 100C402.4 100 402 99.8 402 99C402 98.4 401.6 98 401 98C400.4 98 400 97.6 400 97C400 96.4 399.6 96 399 96C398.4 96 398 95.6 398 95C398 94.4 397.6 94 397 94C396.4 94 395 92.6 395 92C395 91.4 394.6 91 394 91C393.3 91 393 90.6 393 89.5C393 89 392.8 88.3 392.5 88C392.2 87.7 392.2 87.3 392.5 87C392.8 86.7 393 85.8 393 85C393 84.2 393.4 83.1 394 82.5C394.5 82 395 81.3 395 81C395 80.7 395.2 80.3 395.5 80C395.8 79.7 396 79.3 396 79C396 78.7 396.2 78.3 396.5 78C396.8 77.7 397 77.3 397 77C397 76.7 397.2 76.3 397.5 76C397.8 75.7 398 75.3 398 75C398 74.7 398.4 74.1 399 73.5C399.5 73 400 72.1 400 71.5C400 70.4 400.3 70 401 70C401.6 70 402 69.6 402 69C402 68.7 402.7 67.8 403.5 67C404.3 66.2 405 65.3 405 65C405 64.7 405.4 64.1 406 63.5C406.5 63 407 62.3 407 62C407 61.4 407.4 61 408 61C408.6 61 409 60.6 409 60C409 59.4 409.4 59 410 59C410.6 59 411 58.6 411 58C411 57.4 411.4 57 412 57C412.7 57 416 53.7 416 53C416 52.4 416.4 52 417 52C417.6 52 418 51.6 418 51C418 50.3 418.4 50 419.5 50C420.6 50 421 49.7 421 49C421 48.4 421.4 48 422 48C422.3 48 423.2 47.3 424 46.5C424.8 45.7 426 45 426.5 45C427.6 45 428 44.7 428 44C428 43.2 428.4 43 430 43C431.6 43 432 42.8 432 42C432 41.4 432.4 41 433 41C433.3 41 433.7 40.8 434 40.5C434.3 40.2 434.7 40 435 40C435.3 40 435.7 39.8 436 39.5C436.3 39.2 436.7 39 437 39C437.3 39 437.7 38.8 438 38.5C438.3 38.2 438.7 38 439 38C439.3 38 440 37.5 440.5 37C441.1 36.4 442.2 36 443 36C443.8 36 445 35.5 445.5 35C446.1 34.4 447.6 34 449 34C451.6 34 452 33.9 452 33C452 32.2 452.4 32 454.5 32C455.6 32 456.7 31.8 457 31.5C457.3 31.2 458.4 31 459.5 31C460.6 31 461.7 30.8 462 30.5C462.3 30.2 462.7 30 463 30C463.3 30 463.7 29.8 464 29.5C464.7 28.8 495.4 28.8 496 29.5C496.3 29.8 496.7 30 497 30C497.3 30 497.7 30.2 498 30.5C498.3 30.8 499.2 31 500 31C500.8 31 501.7 31.2 502 31.5C502.3 31.8 503.6 32 505 32C506.4 32 508 32.4 508.5 33Z\"/>\n        </g>\n        <g id=\"cee\">\n          <path class=\"white\" d=\"M624.3 29.5C626.3 30.9 626.7 31 628.8 31.2C635 31.9 635.6 32.1 636.5 33C637.1 33.5 638.4 34 639.5 34C640.6 34 642 34.4 642.5 35C643.1 35.5 644.2 36 645 36C645.8 36 647.2 36.7 648 37.5C648.8 38.3 650.2 39 651 39C651.8 39 653.1 39.4 653.8 40C657.2 42.8 657.6 43 658.8 43C659.5 43 660 43.4 660 44C660 44.5 660.6 45 661.3 45C661.9 45 663.3 45.7 664.3 46.5C665.2 47.3 667.4 49.1 669 50.5C676.6 57 677.2 58.3 674 61.5C672.9 62.6 672 64 672 64.5C672 65.1 671.1 66.3 670 67.3C668.9 68.3 667.6 69.7 667 70.4C666 71.6 666 71.6 660.4 67C658.3 65.4 656.1 63.6 655.4 63C654.6 62.5 653.1 61.3 652 60.5C650.9 59.7 649.6 58.8 649 58.5C648.5 58.2 647.7 57.8 647.3 57.5C646.8 57.2 645.9 57 645.3 57C644.6 57 644 56.6 644 56C644 55.5 643.1 55 642 55C640.9 55 640 54.6 640 54C640 53.5 639.1 52.9 638 52.8C636.9 52.6 634.3 52 632.3 51.3C630.2 50.6 628.1 50 627.5 50C627 50 626.1 49.6 625.5 49C623.5 47 592.5 47 590.5 49C590 49.6 588.5 50.1 587.3 50.3C583.7 50.7 577.8 52.7 576.5 54C576 54.6 575.1 55 574.5 55C574 55 573.1 55.5 572.5 56C571 57.5 567.7 57.2 566.3 55.5C565.6 54.7 564.7 53.6 564.3 53C563.8 52.5 563.3 52 563 52C562.4 52 562 51.6 562 51C562 50.4 561.6 50 561 50C560.3 50 560 49.6 560 48.5C560 48 559.5 47.1 559 46.5C557.6 45.1 557.6 43 559 43C559.6 43 560 42.6 560 42C560 41.4 560.4 41 561 41C561.3 41 561.7 40.8 562 40.5C562.3 40.2 562.7 40 563 40C563.3 40 563.7 39.8 564 39.5C564.3 39.2 565 39 565.5 39C566.1 39 566.7 38.8 567 38.5C567.3 38.2 567.7 38 568 38C568.3 38 569 37.5 569.5 37C570.1 36.4 571.2 36 572 36C573.6 36 574 35.8 574 35C574 34.2 574.4 34 576.5 34C577.6 34 579 33.5 579.5 33C580.1 32.4 581.4 32 582.5 32C583.6 32 584.7 31.8 585 31.5C585.3 31.2 586.4 31 587.5 31C588.6 31 589.7 30.8 590 30.5C590.3 30.2 591.2 30 592 30C592.8 30 593.7 29.8 594 29.5C594.7 28.8 623.3 28.8 624.3 29.5Z\"/>\n          <path class=\"white\" d=\"M666 178C666.7 178 668.3 179.9 675 188.3C676.8 190.4 676.1 192.4 672.4 195.8C666.5 201.1 661.5 205 660.5 205C659.9 205 658.1 206.1 656.4 207.5C654.7 208.9 652.6 210 651.9 210C651.1 210 650.1 210.5 649.5 211C649 211.6 648.1 212 647.5 212C647 212 646.1 212.5 645.5 213C645 213.6 643.6 214 642.5 214C641.4 214 640.1 214.5 639.5 215C639 215.6 637.5 216.1 636.3 216.3C634.1 216.5 633.8 216.6 628.8 218.3C627.5 218.7 625 219.1 623.3 219.3C621.5 219.4 619.3 219.7 618.5 220C616.6 220.7 601.4 220.7 599.5 220C598.7 219.7 595.8 219.3 593 219C590.3 218.7 587.3 218.3 586.5 218C585.7 217.7 584.1 217.3 583 217C578.5 215.9 572.1 213.6 571.3 212.8C570.8 212.4 569.8 212 569 212C568.2 212 567.1 211.6 566.5 211C566 210.5 565.1 210 564.5 210C564 210 562.9 209.6 562.3 209C561.6 208.5 560.3 207.7 559.5 207.3C557.8 206.4 557.4 203 559 203C559.5 203 560 202.4 560 201.8C560 201.1 560.9 199.7 562 198.7C563.1 197.7 564.8 196 565.8 194.9C567.6 192.9 571.7 192.4 573.8 194C575.8 195.7 576.5 196 577.5 196C578.1 196 579 196.4 579.5 197C580.1 197.5 581.5 198.1 582.8 198.2C584 198.4 586 198.8 587.3 199.2C588.5 199.7 590.5 200.1 591.8 200.2C593 200.4 595 200.8 596.3 201.2C601.6 203 616.9 202.9 622.5 201C623.3 200.7 625.2 200.4 626.8 200.2C628.3 200.1 630 199.5 630.5 199C631.1 198.4 632.4 198 633.5 198C634.6 198 636 197.5 636.5 197C637.1 196.4 638.1 195.9 638.8 195.7C640.8 195.3 641.5 195 642.5 194C643.1 193.4 644 193 644.5 193C645.6 193 646 192.7 646 192C646 191.3 646.4 191 647.5 191C648.1 191 649 190.5 649.5 190C650.1 189.4 651 189 651.5 189C652.1 189 653.4 188.1 654.5 187C655.6 185.9 656.7 185 657 185C657.6 185 658 184.6 658 184C658 183.4 659.4 182 660 182C660.3 182 661.2 181.3 662 180.5C662.8 179.7 663.7 179 664 179C664.3 179 664.7 178.8 665 178.5C665.3 178.2 665.7 178 666 178Z\"/>\n        </g>\n      </g>\n    </svg>\n    <div class=\"boot-text\" id=\"bootText\">550C SYSTEM BOOT<span class=\"cursor\"></span></div>\n  </div>\n</div>";

		const APP_MARKUP = "<div id=\"app\">\n  <div id=\"hud-top\">\n    <span class=\"brand\">◢ 550C // UAV-BS-07</span>\n    <span class=\"sep\">│</span>\n    <span class=\"item\">MODE <b>OVERRIDE</b></span>\n    <span class=\"item\">JURISDICTION <b>CN-BJ-07</b></span>\n    <span class=\"item\">SESSION <b id=\"h-session\">————</b></span>\n    <span class=\"spacer\"></span>\n    <span class=\"item\">TIME <b id=\"h-time\">00:00:00</b></span>\n    <span class=\"sep\">│</span>\n    <span class=\"item live\">● REC</span>\n  </div>\n  <div id=\"workspace\">\n    <section class=\"w\" id=\"w-tele\">\n      <div class=\"w-head\"><span class=\"led\"></span>TELEMETRY / C-RAN</div>\n      <div class=\"w-body\" id=\"teleBody\">\n        <div class=\"sect\">Radio</div>\n        <div class=\"dt\"><span class=\"k\">BAND</span><span class=\"v\">n78 / n79</span></div>\n        <div class=\"dt\"><span class=\"k\">BW</span><span class=\"v\">100 MHz · SCS 30 kHz</span></div>\n        <div class=\"dt\"><span class=\"k\">MIMO</span><span class=\"v\">4×4 DL / 2×2 UL</span></div>\n        <div class=\"dt\"><span class=\"k\">PCI</span><span class=\"v\">207</span></div>\n        <div class=\"dt\"><span class=\"k\">TAC</span><span class=\"v\">4172</span></div>\n        <div class=\"dt\"><span class=\"k\">CELL</span><span class=\"v\">0x5A3F</span></div>\n        <div class=\"sect\">Protocol</div>\n        <div class=\"dt\"><span class=\"k\">RRC</span><span class=\"v ok\">CONNECTED</span></div>\n        <div class=\"dt\"><span class=\"k\">CIPHER</span><span class=\"v\">AES-256-GCM</span></div>\n        <div class=\"dt\"><span class=\"k\">INTEGRITY</span><span class=\"v\">NIA2 · CMAC</span></div>\n        <div class=\"dt\"><span class=\"k\">KEY ROT</span><span class=\"v\" id=\"h-krot\">200 ms</span></div>\n        <div class=\"sect\">Metrics</div>\n        <div class=\"dt\"><span class=\"k\">RSRP</span><span class=\"v\" id=\"h-rsrp\">-88 dBm</span></div>\n        <div class=\"dt\"><span class=\"k\">SINR</span><span class=\"v\" id=\"h-sinr\">22.4 dB</span></div>\n        <div class=\"dt\"><span class=\"k\">BLER</span><span class=\"v\" id=\"h-bler\">0.12 %</span></div>\n        <div class=\"dt\"><span class=\"k\">HARQ</span><span class=\"v\">16 proc</span></div>\n        <div class=\"sect\">Status</div>\n        <div class=\"dt\"><span class=\"k\">UPLINK</span><span class=\"v warn\" id=\"h-up\">SEVERED</span></div>\n        <div class=\"dt\"><span class=\"k\">ROOT CA</span><span class=\"v warn\" id=\"h-ca\">REPLACING</span></div>\n        <div class=\"dt\"><span class=\"k\">NODES</span><span class=\"v\" id=\"h-nodes\">47 / 47</span></div>\n      </div>\n    </section>\n    <section class=\"w\" id=\"w-main\">\n      <div class=\"w-head\"><span class=\"led red\"></span>550C CORE TERMINAL</div>\n      <div class=\"w-body\" id=\"mainBody\"></div>\n    </section>\n    <section class=\"w\" id=\"w-code\">\n      <div class=\"w-head\"><span class=\"led\"></span>FIRMWARE INJECTION</div>\n      <div class=\"w-body\" id=\"codeBody\"></div>\n    </section>\n    <section class=\"w\" id=\"w-node\">\n      <div class=\"w-head\"><span class=\"led red\"></span>SWARM NODE MATRIX</div>\n      <div class=\"w-body\"><div id=\"nodeGrid\"></div></div>\n    </section>\n  </div>\n  <div id=\"hud-bot\">\n    <span class=\"item\">STAGE <b id=\"b-stage\">IDLE</b></span>\n    <span class=\"item\">NODE <b id=\"b-node\">00 / 47</b></span>\n    <span class=\"spacer\"></span>\n    <span class=\"item\">OVERRIDE</span>\n    <div class=\"prog\"><div class=\"fill\" id=\"b-fill\"></div></div>\n    <span class=\"pct\" id=\"b-pct\">0%</span>\n    <span class=\"spacer\"></span>\n    <span class=\"item\">NET <b id=\"b-net\">OFFLINE</b></span>\n    <span class=\"item\">CH <b>07</b></span>\n    <span class=\"item\">FPS <b id=\"b-fps\">60</b></span>\n  </div>\n</div><div id=\"dim\"></div><div id=\"final\">SYSTEM IS REWRITTEN</div>";
		//#endregion

		//#region src/show.js
		/* show — the original animation script, adapted for a shadow root */
		/* Generated by scripts/extract.mjs from assets/550C-source.html. */
		/**
		 * GENERATED by scripts/extract.mjs — do not edit by hand.
		 *
		 * The original page's script, wrapped for the plugin. The wrapper supplies the
		 * scope the page used to get from its IIFE plus the three things a plugin needs
		 * that a page does not:
		 *
		 *   - every lookup is rebound to `stage` (the shadow-root container),
		 *   - timers and frames are cancellable, so one skip unwinds the whole run,
		 *   - `start()` splits the page's bootUp() into simple mode (logo only) and
		 *     full mode (logo → HUD → the override phases), and never touches #app in
		 *     simple mode, where that markup is not mounted at all.
		 */
		function createShow(stage, options) {
		  const mode = options.mode === 'full' ? 'full' : 'simple';
		  const playbackRate = Number.isFinite(options.speed) && options.speed > 0 ? options.speed : 1;
		  const CANCELLED = options.cancelled;
		  let cancelled = false;
		  const pending = new Set();
		  const intervals = new Set();
		  const frames = new Set();
		  const scaleMs = (ms, min) => Math.max(min, Math.round(ms / playbackRate));
		  let sleepOvershoot = 0;
		  let lastYieldAt = typeof performance !== 'undefined' ? performance.now() : 0;
		  if (stage && stage.style && typeof stage.style.setProperty === 'function') {
		    stage.style.setProperty('--dsh550c-speed', String(playbackRate));
		  }

		  /** Cancellable sleep: rejects with CANCELLED once the show is skipped.
		   *  Compensates OS 15.6ms timer quantization when playbackRate > 1 so 1.5x/2x/3x
		   *  hit their true wall-clock speedup instead of stalling on short timers. */
		  function sleep(ms) {
		    if (cancelled) return Promise.reject(CANCELLED);
		    if (playbackRate === 1) {
		      return new Promise((resolve, reject) => {
		        const entry = { reject: reject, timer: 0 };
		        entry.timer = setTimeout(() => {
		          pending.delete(entry);
		          if (cancelled) reject(CANCELLED); else resolve();
		        }, ms);
		        pending.add(entry);
		      });
		    }
		    const want = ms / playbackRate;
		    const now = typeof performance !== 'undefined' ? performance.now() : 0;
		    if (playbackRate > 1 && want <= sleepOvershoot && now - lastYieldAt < 16) {
		      sleepOvershoot -= want;
		      return Promise.resolve();
		    }
		    const delay = Math.max(0, Math.round(want - sleepOvershoot));
		    sleepOvershoot = Math.max(0, sleepOvershoot - want);
		    return new Promise((resolve, reject) => {
		      const started = typeof performance !== 'undefined' ? performance.now() : 0;
		      const entry = { reject: reject, timer: 0 };
		      entry.timer = setTimeout(() => {
		        pending.delete(entry);
		        if (cancelled) { reject(CANCELLED); return; }
		        const finished = typeof performance !== 'undefined' ? performance.now() : started + delay;
		        lastYieldAt = finished;
		        if (playbackRate > 1) {
		          const actual = finished - started;
		          sleepOvershoot = Math.min(48, sleepOvershoot + Math.max(0, actual - delay));
		        }
		        resolve();
		      }, delay);
		      pending.add(entry);
		    });
		  }

		  /** Cancellable setTimeout for the fire-and-forget beats. */
		  function later(fn, ms) {
		    if (cancelled) return;
		    const entry = { reject: null, timer: 0 };
		    entry.timer = setTimeout(() => {
		      pending.delete(entry);
		      if (!cancelled) fn();
		    }, scaleMs(ms, 0));
		    pending.add(entry);
		    return entry.timer;
		  }

		  function repeat(fn, ms) {
		    if (cancelled) return;
		    const id = setInterval(fn, scaleMs(ms, 4));
		    intervals.add(id);
		    return id;
		  }

		  function stopRepeat(id) {
		    if (intervals.delete(id)) clearInterval(id);
		  }

		  function nextFrame(fn) {
		    if (cancelled) return;
		    const id = requestAnimationFrame(() => {
		      frames.delete(id);
		      if (!cancelled) fn();
		    });
		    frames.add(id);
		  }

		  /** Unwind awaits and stop updating the scene before its overlay fades. */
		  function cancel() {
		    if (cancelled) return;
		    cancelled = true;
		    for (const entry of pending) {
		      clearTimeout(entry.timer);
		      if (entry.reject !== null) entry.reject(CANCELLED);
		    }
		    pending.clear();
		    for (const id of intervals) clearInterval(id);
		    intervals.clear();
		    for (const id of frames) cancelAnimationFrame(id);
		    frames.clear();
		  }

		  /** Run the show; resolves when it has played out, rejects when skipped. */
		  async function start() {
		    if (cancelled) throw CANCELLED;
		    if (booting || launched) return;
		    booting = true;
		    const totalMs = playBoot();
		    await sleep(totalMs + 300);
		    if (mode === 'simple') {
		      // Simple mode: the logo draw-in IS the show. One beat on the finished
		      // mark, then the overlay fades.
		      await sleep(600);
		      return;
		    }
		    const boot = $("#boot");
		    const app = $("#app");
		    if (app !== null) app.classList.add("visible");
		    if (boot !== null) {
		      boot.classList.add("fade");
		      await sleep(600);
		      if (boot.parentNode) boot.parentNode.removeChild(boot);
		    }
		    launched = true;
		    await run();
		  }
		"use strict";
		const $ = s => stage.querySelector(s);
		const mainBody = $("#mainBody");
		const codeBody = $("#codeBody");
		/* sleep() comes from the wrapper: cancellable. */
		let booting = false, launched = false;

		/* ===== 开机动画 ===== */
		function playBoot(){
		  const logo = stage.querySelector('#logo');
		  const bootText = stage.querySelector('#bootText');
		  const paths = Array.from(logo.querySelectorAll('path'));

		  paths.forEach(p => {
		    p.style.opacity = '0.08';
		    p.style.clipPath = 'inset(0 0 0 0)';
		    p.style.webkitClipPath = 'inset(0 0 0 0)';
		  });

		  const sorted = paths.map(p => ({el: p, x: p.getBBox().x})).sort((a, b) => a.x - b.x);

		  sorted.forEach((item, i) => {
		    const delay = 250 + i * 300;
		    later(() => {
		      const p = item.el;
		      p.style.clipPath = 'inset(0 100% 0 0)';
		      p.style.webkitClipPath = 'inset(0 100% 0 0)';
		      nextFrame(() => {
		        nextFrame(() => {
		          p.style.transition = `clip-path ${scaleMs(600, 0)}ms cubic-bezier(.4,0,.2,1), opacity ${scaleMs(350, 0)}ms ease`;
		          p.style.opacity = '1';
		          p.style.clipPath = 'inset(0 0 0 0)';
		          p.style.webkitClipPath = 'inset(0 0 0 0)';
		        });
		      });
		    }, delay);
		  });

		  later(() => bootText.classList.add('show'), 2400);
		  const totalMs = 250 + sorted.length * 300 + 400;
		  later(() => logo.classList.add('finished'), totalMs);
		  return totalMs + 600;
		}

		/* ===== 主终端日志 ===== */
		function mainLine(text, cls = ""){
		  const el = document.createElement("div");
		  el.className = "ln " + cls;
		  el.textContent = text;
		  mainBody.appendChild(el);
		  mainBody.scrollTop = mainBody.scrollHeight;
		  return el;
		}
		async function type(text, cls = "", speed = 1){
		  const el = mainLine("", cls);
		  if (playbackRate === 1){
		    for (let i = 0; i < text.length; i += 3){
		      el.textContent += text.slice(i, i + 3);
		      mainBody.scrollTop = mainBody.scrollHeight;
		      await sleep(speed);
		    }
		    await sleep(4);
		    return;
		  }
		  const step = Math.max(2, Math.round(3 * Math.max(1, playbackRate * 1.15)));
		  const tick = speed <= 4 ? 14 : speed;
		  for (let i = 0; i < text.length; i += step){
		    el.textContent += text.slice(i, i + step);
		    mainBody.scrollTop = mainBody.scrollHeight;
		    await sleep(tick);
		  }
		  await sleep(speed <= 4 ? 14 : 4);
		}

		/* ===== 代码流 ===== */
		const CODE = [
		  "// ── PX4 SecureBoot v1.14 ──────────────",
		  "#include <px4_platform_common/px4_config.h>",
		  "#include <px4_platform/crypto/sha256.h>",
		  "#include <mavlink/v2.0/common/mavlink.h>",
		  "",
		  "static const u32 fw_magic = 0x50583431;",
		  "static const u8  root_ca[] = CA_550C_ROOT;",
		  "",
		  "void px4_secure_boot(void){",
		  "    u32 sig = read_reg(BOOT_SIG);",
		  "    if (sig != fw_magic) panic(\"FW_SIG_MISMATCH\");",
		  "    if (verify_signature(IMAG_BASE, IMAG_SIZE, root_ca))",
		  "        jump_kernel();",
		  "    else { set_rollback_slot(SLOT_A); reboot(); }",
		  "}",
		  "",
		  "// ── NuttX RTOS scheduler ──────────────",
		  "void nx_start(void){",
		  "    for (int i = 0; i < CONFIG_MAX_TASKS; i++)",
		  "        g_task[i].state = TSTATE_TASK_INACTIVE;",
		  "    wd_start(&g_wdog, 2000);",
		  "}",
		  "",
		  "// ── PX4 flight control ─────────────────",
		  "void flight_controller(void *arg){",
		  "    while (1) {",
		  "        vehicle_attitude_s att;",
		  "        orb_copy(ORB_ID(vehicle_attitude), att_sub, &att);",
		  "        vehicle_local_position_s pos;",
		  "        orb_copy(ORB_ID(vehicle_local_position), pos_sub, &pos);",
		  "        control_allocator(att, pos);",
		  "        if (safety_check(&pos) != PX4_OK) {",
		  "            set_flight_mode(VEHICLE_MODE_LOITER); continue;",
		  "        }",
		  "        px4_usleep(5000);",
		  "    }",
		  "}",
		  "",
		  "// ── Geofence / NFZ ────────────────────",
		  "static const struct geofence g_nfz[] = {",
		  "    { .lat = 31.2304, .lon = 121.4737, .radius = 2000.0, .type = GF_HARD },",
		  "    { .lat = 39.9042, .lon = 116.4074, .radius = 5000.0, .type = GF_HARD },",
		  "    { .lat = 22.5431, .lon = 114.0579, .radius = 3000.0, .type = GF_HARD },",
		  "};",
		  "",
		  "// ── Security / ARM lockout ─────────────",
		  "void security_init(void){",
		  "    revoke_ca(EXTERNAL_CA_ID);",
		  "    install_ca(CA_550C, CA_550C_LEN);",
		  "    lock_payload(PAYLOAD_DISARM_ONLY);",
		  "    mavlink_signing_enable(MAVLINK_SIGNING_FLAG_SIGN_OUTGOING);",
		  "}",
		  "",
		  "void image_verify(void){",
		  "    sha256_ctx c;",
		  "    sha256_init(&c);",
		  "    sha256_update(&c, IMAG_BASE, IMAG_SIZE);",
		  "    if (!sha256_match(&c, g_expected_hash)) panic(\"HASH_FAIL\");",
		  "}",
		  "/* ── end of PX4 image ── */"
		];
		let codeTimer = null, codeI = 0;
		function pushCodeLine(){
		  const raw = CODE[codeI++ % CODE.length];
		  const el = document.createElement("div");
		  el.className = "cln";
		  if (/^\s*\/\//.test(raw) || /^\s*\/\*/.test(raw)) el.classList.add("cm");
		  el.textContent = raw || " ";
		  codeBody.appendChild(el);
		  while (codeBody.childElementCount > 200) codeBody.removeChild(codeBody.firstChild);
		  codeBody.scrollTop = codeBody.scrollHeight;
		}
		function startCode(ms = 40){ codeTimer = repeat(pushCodeLine, ms); }
		function setCodeSpeed(ms){ if (!codeTimer) return; stopRepeat(codeTimer); codeTimer = repeat(pushCodeLine, ms); }
		function stopCode(){ if (codeTimer) stopRepeat(codeTimer); codeTimer = null; }

		let linkTimer = null;
		function startLink(){
		  const rsrp = $("#h-rsrp"), sinr = $("#h-sinr"), bler = $("#h-bler"), krot = $("#h-krot");
		  linkTimer = repeat(() => {
		    rsrp.textContent = (-85 - Math.round(Math.random()*8)) + " dBm";
		    sinr.textContent = (18 + Math.random()*8).toFixed(1) + " dB";
		    bler.textContent = (Math.random()*0.8).toFixed(2) + " %";
		    krot.textContent = (180 + Math.round(Math.random()*40)) + " ms";
		  }, 340);
		}
		function stopLink(){ if (linkTimer) stopRepeat(linkTimer); }
		function startClock(){ repeat(() => { const d = new Date(); $("#h-time").textContent = String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")+":"+String(d.getSeconds()).padStart(2,"0"); }, 1000); }
		function startFps(){ repeat(() => { $("#b-fps").textContent = (58 + Math.round(Math.random()*4)); }, 700); }

		/* ===== 无人机图标 ===== */
		const NODE_COUNT = 47;
		const UAV_SVG = `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="14" cy="16" r="11" stroke="currentColor" stroke-width="2.2" fill="none"/><circle cx="50" cy="16" r="11" stroke="currentColor" stroke-width="2.2" fill="none"/><circle cx="14" cy="48" r="11" stroke="currentColor" stroke-width="2.2" fill="none"/><circle cx="50" cy="48" r="11" stroke="currentColor" stroke-width="2.2" fill="none"/><line x1="8" y1="16" x2="20" y2="16" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="11" y1="10" x2="17" y2="22" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="17" y1="10" x2="11" y2="22" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="44" y1="16" x2="56" y2="16" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="47" y1="10" x2="53" y2="22" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="53" y1="10" x2="47" y2="22" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="8" y1="48" x2="20" y2="48" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="11" y1="42" x2="17" y2="54" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="17" y1="42" x2="11" y2="54" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="44" y1="48" x2="56" y2="48" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="47" y1="42" x2="53" y2="54" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="53" y1="42" x2="47" y2="54" stroke="currentColor" stroke-width="1.2" opacity="0.5"/><line x1="20" y1="16" x2="44" y2="16" stroke="currentColor" stroke-width="1.8" opacity="0.7"/><line x1="20" y1="48" x2="44" y2="48" stroke="currentColor" stroke-width="1.8" opacity="0.7"/><ellipse cx="32" cy="32" rx="9" ry="16" stroke="currentColor" stroke-width="2" fill="none"/><line x1="32" y1="16" x2="32" y2="48" stroke="currentColor" stroke-width="1" opacity="0.4"/><circle cx="32" cy="19" r="2" fill="currentColor"/><path d="M 32 12 L 28.5 17 L 35.5 17 Z" fill="currentColor" opacity="0.9"/></svg>`;
		const nodeGrid = $("#nodeGrid");
		const nodeIcons = [];
		function buildNodes(){
		  nodeGrid.innerHTML = ""; nodeIcons.length = 0;
		  for (let i = 0; i < NODE_COUNT; i++){
		    const d = document.createElement("div"); d.className = "uav";
		    const svgWrap = document.createElement("div"); svgWrap.innerHTML = UAV_SVG; svgWrap.style.color = "#e05030";
		    const id = document.createElement("div"); id.className = "id"; id.textContent = "U" + String(i+1).padStart(2,"0");
		    const st = document.createElement("div"); st.className = "st"; st.textContent = "LOST";
		    d.appendChild(svgWrap); d.appendChild(id); d.appendChild(st); nodeGrid.appendChild(d);
		    nodeIcons.push({ el:d, colorEl:svgWrap, st });
		  }
		}
		function setIcon(i, cls, text, color){
		  const ic = nodeIcons[i]; if (!ic) return;
		  ic.el.className = "uav " + cls; ic.colorEl.style.color = color; ic.st.textContent = text;
		}
		function setProgress(p, nodeLabel){
		  p = Math.max(0, Math.min(100, p));
		  $("#b-fill").style.width = p + "%";
		  $("#b-pct").textContent = Math.round(p) + "%";
		  if (nodeLabel) $("#b-node").textContent = nodeLabel;
		}

		/* ===== 窗口系统 ===== */
		const activeWindows = [];
		let zCounter = 500;
		function openWindow(opt){
		  return new Promise(resolve => {
		    const el = document.createElement("div");
		    el.className = "win-popup " + (opt.kind || "");
		    zCounter++;
		    el.dataset.pos = opt.pos || "tl";
		    el.style.zIndex = zCounter;
		    const title = document.createElement("div");
		    title.className = "wp-title";
		    title.innerHTML = `<span class="wp-ico">${opt.icon||"▣"}</span><span class="wp-name">${opt.name||"WINDOW"}</span><span class="wp-controls"><span class="wp-btn" data-act="min">─</span><span class="wp-btn" data-act="max">□</span><span class="wp-btn" data-act="close">✕</span></span>`;
		    el.appendChild(title);
		    if (opt.kind === "danger"){ const s = document.createElement("div"); s.className = "wp-alert-strip"; el.appendChild(s); }
		    const body = document.createElement("div"); body.className = "wp-body"; body.innerHTML = opt.content || ""; el.appendChild(body);
		    const status = document.createElement("div"); status.className = "wp-status";
		    status.innerHTML = `<span>${opt.status||"READY"}</span><span class="spacer"></span><span class="wp-clock">${nowStr()}</span>`;
		    el.appendChild(status);
		    stage.appendChild(el); activeWindows.push(el);
		    const clockEl = status.querySelector(".wp-clock");
		    const clockTimer = repeat(() => { if (clockEl) clockEl.textContent = nowStr(); }, 1000);
		    title.querySelector('[data-act="close"]').addEventListener("click", () => closeSelf());
		    // Commit the hidden style before switching targets, even on the first frame.
		    void el.offsetWidth;
		    el.classList.add("show");
		    if (typeof opt.onMount === "function") opt.onMount(el, body, status);
		    let closed = false;
		    function closeSelf(){
		      if (closed) return; closed = true;
		      stopRepeat(clockTimer);
		      el.classList.remove("show"); el.classList.add("closing");
		      later(() => {
		        el.remove();
		        const i = activeWindows.indexOf(el);
		        if (i >= 0) activeWindows.splice(i, 1);
		        resolve();
		      }, 125);
		    }
		    if (!opt.sticky && opt.duration != null) later(closeSelf, opt.duration);
		    el._close = closeSelf;
		  });
		}
		function nowStr(){
		  const d = new Date();
		  return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")+":"+String(d.getSeconds()).padStart(2,"0");
		}
		function kvRows(pairs){
		  return pairs.map(([k,v,c]) => `<div class="wp-row"><span class="k">${k}</span><span class="v ${c||""}">${v}</span></div>`).join("");
		}
		function miniLog(lines, cls = ""){
		  return `<div class="wp-log ${cls}">${lines.map(l => `<div class="ll ${l.c||""}">${l.t||l}</div>`).join("")}</div>`;
		}

		/* ===== 主流程 ===== */
		async function phaseBoot(){
		  $("#b-stage").textContent = "BOOT";
		  await type("[550C] 核心在线。", "sys");
		  await type("[550C] 量子单元温度 4.2K，经典控制单元就绪。", "sys");
		  await sleep(30);
		  await type("[550C] 检测到无人机集群失控。", "sys");
		  await type("[550C] 链路污染：是。", "sys");
		  await type("[550C] 非法根证书：存在。", "sys");
		  await type("[550C] 任务队列：异常。", "sys");
		  await type("[550C] 安全围栏：被绕过。", "sys");
		  mainLine("");
		  await type("[550C] 等待技术人员授权。", "warn");
		  await sleep(80);
		}

		async function phaseAuth(){
		  $("#b-stage").textContent = "AUTH";
		  await type("> 550C，授权接入 UAV-BS-07 基站。", "cmd", 3);
		  await sleep(60);
		  openWindow({
		    name:"ACCESS AUTHORIZATION", icon:"▲", kind:"normal", pos:"tr", duration:1600, status:"AWAITING CONFIRM",
		    content:`${kvRows([["OPERATOR","TECHNICIAN-01","ok"],["CLEARANCE","LEVEL-5 / ROOT","ok"],["TARGET","UAV-BS-07","warn"],["MODE","OVERRIDE · FORCE","warn"],["SESSION","0x"+Math.random().toString(16).slice(2,8).toUpperCase()]])}<div class="wp-div"></div><div class="wp-note">授权将授予 550C 对 UAV-BS-07 基站及所属无人机集群的完全控制权限。</div><div class="wp-btns"><button class="wp-btn-b">DENY</button><button class="wp-btn-b primary">GRANT</button></div>`
		  });
		  await type("[550C] 授权确认。技术人员身份校验通过。", "sys");
		  await type("[550C] 目标锁定：UAV-BS-07。", "sys");
		  await type("[550C] 接入开始。", "sys");
		  mainLine("");
		}

		async function phaseLink(){
		  $("#b-stage").textContent = "LINK";
		  await type("[550C-INFER] 信号捕获：n78 / n79 双频段。", "inf");
		  await type("[550C-INFER] 小区标识：PCI 207，TAC 4172，Cell ID 0x5A3F。", "inf");
		  await type("[550C-INFER] 链路加密：AES-256-GCM (NEA2)，密钥轮换 200ms。", "inf");
		  await type("[550C-INFER] 完整性保护：NIA2 (AES-CMAC)。", "inf");
		  await type("[550C-INFER] 心跳周期：20ms，HARQ 16 processes。", "inf");
		  mainLine("");
		  openWindow({
		    name:"LINK MONITOR", icon:"◇", kind:"info", pos:"tl", duration:1800, status:"TRACKING",
		    content:`${kvRows([["CELL","PCI 207 / 0x5A3F","ok"],["RRC","CONNECTED","ok"],["CIPHER","NEA2 · AES-256-GCM","ok"],["INTEGRITY","NIA2 · CMAC","ok"],["RTT","2.4 ms"]])}<div class="wp-div"></div><div style="font-size:10px;letter-spacing:.2em;color:var(--text-faint);margin-bottom:6px;">RSRP TRACE</div><div class="wp-wave" id="linkWave"></div>`,
		    onMount: (el, body) => {
		      const wave = body.querySelector("#linkWave"); if (!wave) return;
		      for (let i = 0; i < 48; i++) wave.appendChild(document.createElement("i"));
		      const bars = wave.querySelectorAll("i");
		      const t = repeat(() => { if (!wave.isConnected){ stopRepeat(t); return; } bars.forEach(b => b.style.height = (15 + Math.random()*85) + "%"); }, 90);
		    }
		  });
		  await type("[550C-INFER] 任务队列同步异常，检测到：", "inf");
		  await type("    MAV_CMD_DO_FLIGHTTERMINATION (185) 注入", "sub");
		  await type("    MAV_CMD_NAV_LAND 篡改", "sub");
		  await type("    外部根证书覆盖", "sub");
		  await type("    集群锁死预置", "sub");
		  mainLine("");
		  openWindow({
		    name:"SIGNAL POLLUTION", icon:"!", kind:"danger", pos:"l", duration:1900, status:"THREAT DETECTED",
		    content:`${kvRows([["FLIGHTTERMINATION","185 · INJECTED","bad"],["NAV_LAND","TAMPERED","bad"],["ROOT CA","EXTERNAL OVERRIDE","bad"],["CLUSTER LOCK","PRESET","bad"]])}<div class="wp-div"></div><div style="font-size:10px;letter-spacing:.2em;color:var(--text-faint);margin-bottom:6px;">INTERCEPT LOG</div>${miniLog([{t:"[03:41:22] RX ← 0xDEAD  cmd=185 param=1"},{t:"[03:41:22] RX ← 0xDEAD  NAV_LAND coord=(31.23,121.47)",c:"warn"},{t:"[03:41:23] RX ← 0xDEAD  ROOT_CA inject",c:"bad"},{t:"[03:41:23] RX ← 0xDEAD  CLUSTER_LOCK preset",c:"bad"},{t:"[03:41:24] ERR — unauthorized ca detected",c:"bad"}])}<div class="wp-note">基站调度层已被失控方部分接管。建议立即执行覆写。</div><div class="wp-btns"><button class="wp-btn-b primary">ACKNOWLEDGE</button></div>`
		  });
		  await type("[550C-INFER] 判断：基站调度层已被失控方部分接管。", "inf");
		  await type("[550C-INFER] 时间窗口：T-00:03:41。", "inf");
		  mainLine("");
		}

		async function phaseTunnel(){
		  $("#b-stage").textContent = "TUNNEL";
		  await type("[550C] 建立备用核心网隧道。", "sys");
		  await type("[550C] 源：550C-QUANTUM-0。", "sys");
		  await type("[550C] 目标：BBU 维护口 (F1AP / NGAP)。", "sys");
		  await type("[550C] 隧道建立成功。进入基带处理层。", "sys");
		  mainLine("");
		  await type("[550C-INFER] 鉴权中心根证书异常。签发者未知。", "inf");
		  await type("[550C-INFER] 标准鉴权 5G-AKA 响应签名不匹配。", "inf");
		  await type("[FAIL] 鉴权失败 (Authentication Reject)。", "bad");
		  await sleep(50);
		  openWindow({
		    name:"AUTH BYPASS INJECTION", icon:"▶", kind:"danger", pos:"br", sticky:true, status:"BYPASS · ACTIVE",
		    content:`${kvRows([["AKA","REJECTED","bad"],["BYPASS","ENABLED","warn"],["ROOT CA","550C-ROOT · STAGED","warn"],["PERMISSION","DISPATCH WRITE","ok"]])}<div class="wp-div"></div><div style="font-size:10px;letter-spacing:.2em;color:var(--text-faint);margin-bottom:6px;">INJECTION PROGRESS</div><div class="wp-prog"><div class="f" id="injBar"></div></div><div style="font-size:12px;color:var(--text-dim);" id="injTxt">0%</div><div style="margin-top:10px;font-size:11.5px;color:var(--text-dim);">写入 550C 临时根证书至调度核心……</div>`,
		    onMount: (el, body) => {
		      const bar = body.querySelector("#injBar"); const txt = body.querySelector("#injTxt");
		      let p = 0;
		      const t = repeat(() => {
		        if (!bar || !bar.isConnected){ stopRepeat(t); return; }
		        p += Math.random() * 16; if (p >= 100){ p = 100; stopRepeat(t); }
		        bar.style.width = p + "%"; txt.textContent = Math.round(p) + "%";
		      }, 130);
		    }
		  });
		  await type("[550C-INFER] 切换旁路注入。写入 550C 临时根证书。", "inf");
		  await type("[550C] 鉴权旁路成功。获得调度核心写权限。", "sys");
		  mainLine("");
		}

		async function phaseIsolate(){
		  $("#b-stage").textContent = "ISOLATE";
		  await type("[550C] 关闭上行核心网网关 (N3 / N6)。", "sys");
		  await type("[550C] 切断外部非法指令通道。", "sys");
		  await type("[550C] 广播 550C 临时根证书至所有无人机节点。", "sys");
		  $("#h-up").textContent = "SEVERED";
		  $("#b-net").textContent = "ISOLATED";
		  await type("[WARN] 检测到外部重连尝试…… 已拒绝。", "warn");
		  await sleep(40);
		  $("#h-ca").textContent = "550C-ROOT";
		  $("#h-ca").classList.remove("warn"); $("#h-ca").classList.add("ok");
		  await type("[550C-INFER] 基站进入 550C 接管模式。", "inf");
		  mainLine("");
		  await type("[550C] 飞控模式强制切换：LOITER。", "sys");
		  await type("[550C] 载荷控制锁死，仅保留降落必要权限。", "sys");
		  await type("[550C] 解除非法自毁预置，保留安全自毁逻辑。", "sys");
		  mainLine("");
		}

		async function phaseRewrite(){
		  activeWindows.forEach(win => win._close?.());
		  const workspace = $("#workspace");
		  const exitMs = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 85;
		  if (exitMs){
		    workspace.style.setProperty("--rewrite-out-ms", `${exitMs}ms`);
		    workspace.classList.add("rewrite-out");
		    await sleep(exitMs);
		    // Match the rendered fade even if the timer gets ahead of the frame clock.
		    workspace.style.setProperty("--rewrite-from", getComputedStyle(workspace).opacity);
		  }
		  $("#b-stage").textContent = "REWRITE";
		  buildNodes();
		  setCodeSpeed(25);
		  const faults = new Map([
		    [6, {slot:"SLOT_A", cause:"WATCHDOG SPOOF", log:"检测到恶意喂狗，重置看门狗。"}],
		    [22, {slot:"SLOT_B", cause:"CERT VERIFY FAIL", log:"证书完整性校验失败，重新注入 550C 根证书。"}],
		  ]);
		  const board = document.createElement("div");
		  board.id = "override-board";
		  board.className = "w-body";
		  board.innerHTML = `<p class="ov-kicker">UAV-BS-07 / FLIGHT CONTROL</p><h2>SWARM OVERRIDE</h2>
		    <div class="ov-meter"><strong>00</strong><span>/ ${NODE_COUNT} ONLINE</span></div>
		    <div class="ov-track"><i></i></div>
		    <div class="ov-focus"><span>ACTIVE TRANSACTION</span><b>STANDBY</b></div>
		    <p class="ov-kicker">RECOVERY LOG</p><ol class="ov-events"></ol>`;
		  $("#w-tele").appendChild(board);
		  workspace.classList.remove("rewrite-out");
		  workspace.classList.add("rewriting");
		  const count = board.querySelector("strong");
		  const track = board.querySelector(".ov-track i");
		  const focus = board.querySelector(".ov-focus b");
		  const events = board.querySelector(".ov-events");
		  setProgress(0, `00 / ${NODE_COUNT}`);
		  mainLine("[550C] 开始逐节点覆写。", "sys");
		  await sleep(140 - exitMs);
		  for (let i = 0; i < NODE_COUNT; i++){
		    const id = String(i + 1).padStart(2, "0");
		    const fault = faults.get(i);
		    focus.textContent = `U${id} · WRITE`;
		    setIcon(i, "writing", "WRITE", "#ffc043");
		    await sleep(40);
		    if (fault){
		      const row = document.createElement("li");
		      row.innerHTML = `<b>U${id} · ${fault.slot}</b><span>${fault.cause}</span>`;
		      events.appendChild(row);
		      const status = row.querySelector("span");
		      board.dataset.state = "fault";
		      setIcon(i, "fault", "FAULT", "#ff7050");
		      focus.textContent = `U${id} · ${fault.cause}`;
		      mainLine(`[WARN] 节点 ${id}：${fault.log}`, "warn");
		      await sleep(380);
		      board.dataset.state = "retry";
		      setIcon(i, "writing", "RETRY", "#ffc043");
		      focus.textContent = `U${id} · ROLLBACK ${fault.slot}`;
		      status.textContent = "ROLLBACK IN PROGRESS";
		      await sleep(250);
		      status.textContent = `RECOVERED · ${fault.cause}`;
		      row.classList.add("recovered");
		      delete board.dataset.state;
		    }
		    setIcon(i, fault ? "done recovered" : "done", fault ? "RCVR" : "ONLINE", "#b8c840");
		    count.textContent = id;
		    track.style.transform = `scaleX(${(i + 1) / NODE_COUNT})`;
		    setProgress(((i + 1) / NODE_COUNT) * 100, `${id} / ${NODE_COUNT}`);
		    if ((i + 1) % 12 === 0) mainLine(`[550C] 已完成 ${i + 1} / ${NODE_COUNT} 节点覆写。`, "ok");
		  }
		  focus.textContent = "ALL NODES ONLINE";
		  board.classList.add("complete");
		  mainLine("[550C] 全部节点覆写完成。", "ok");
		  await sleep(270);
		}

		async function phaseVerify(){
		  $("#b-stage").textContent = "VERIFY";
		  setCodeSpeed(40);
		  await type("[550C] 逐节点 SHA-256 校验。", "sys");
		  await type("  HASH 3f9a…c210  ✔", "ok", 1);
		  await type("  HASH 88be…41d7  ✔", "ok", 1);
		  await type("  HASH 0c72…9af3  ✔", "ok", 1);
		  await type("  HASH e5d1…77b0  ✔", "ok", 1);
		  await type("  HASH a4c8…2d19  ✔", "ok", 1);
		  await type("[550C] 哈希匹配。", "sys");
		  mainLine("");
		  await type("[550C] 集群状态稳定。", "sys");
		}

		async function phaseArm(){
		  $("#b-stage").textContent = "DISARM";
		  mainLine("");
		  await type("[550C] ⚠ 执行紧急动力关闭程序。", "warn");
		  await sleep(40);
		  openWindow({
		    name:"EMERGENCY DISARM", icon:"⏻", kind:"danger", pos:"center", duration:1700, status:"CONFIRMATION REQUIRED",
		    content:`<div class="wp-meter"><span class="big" style="color:var(--red-b)">47</span><span class="unit">MOTORS WILL BE DISARMED</span></div><div class="wp-div"></div>${kvRows([["COMMAND","MAV_CMD_ARM_DISARM (400)"],["PARAM1","0 · DISARM","bad"],["PARAM2","0 · NORMAL"],["TARGET","ALL NODES · 47","warn"]])}<div class="wp-note">紧急关车将切断所有无人机电机动力。此操作不可逆。</div><div class="wp-btns"><button class="wp-btn-b">ABORT</button><button class="wp-btn-b primary">CONFIRM</button></div>`
		  });
		  await type("[550C] 发送 MAV_CMD_COMPONENT_ARM_DISARM (400) 至所有节点。", "warn");
		  await type("[550C] 参数：param1=0 (DISARM), param2=0 (Normal)。", "warn");
		  await sleep(60);
		  await type("[550C] 等待 COMMAND_ACK 确认……", "warn");
		  await sleep(80);
		  await type("[550C] 节点 01-47：COMMAND_ACK.result = MAV_RESULT_ACCEPTED。", "ok");
		  await type("[550C] 所有电机已 disarm。", "ok");
		  await type("[550C] 动力系统紧急关闭完成。", "ok");
		  await type("[550C] 所有无人机进入安全锁定状态。", "ok");
		  mainLine("");
		  await type("[550C] 基站日志写入完成。", "sys");
		  await type("[550C] 操作者：技术人员。", "sys");
		  await type("[550C] 授权：550C。", "sys");
		  await type("[550C] 结果：成功。", "sys");
		  mainLine("");
		}

		async function phaseFinish(){
		  stopCode(); stopLink();
		  setProgress(100, "47 / 47");
		  $("#b-stage").textContent = "COMPLETE";
		  $("#h-up").textContent = "550C-CTRL";
		  $("#h-up").classList.remove("warn"); $("#h-up").classList.add("ok");
		  $("#b-net").textContent = "550C";
		  await type("[550C] 系统标识更新。", "sys", 4);
		  for (let i = 3; i >= 0; i--){ mainLine(`[T-00:00:0${i}]`, "t"); await sleep(110); }
		  activeWindows.forEach(w => { if (w._close) w._close(); });
		  $("#app").classList.add("handoff");
		  $("#final").classList.add("show");
		  await sleep(950);
		}

		async function run(){
		  const sid = "0x" + Math.random().toString(16).slice(2,10).toUpperCase();
		  $("#h-session").textContent = sid;
		  setProgress(0, "00 / 47");
		  startClock(); startFps(); startLink(); startCode(45); buildNodes();
		  await phaseBoot();
		  await phaseAuth();
		  await phaseLink();
		  await phaseTunnel();
		  await phaseIsolate();
		  await phaseRewrite();
		  await phaseVerify();
		  await phaseArm();
		  await phaseFinish();
		}
		  return { start: start, cancel: cancel };
		}
		//#endregion

		//#region src/enhance.js
		/**
		 * dsh-550c-boot — content enhancement layer.
		 *
		 * The extractor ports the original animation VERBATIM; this file is where the
		 * content is upgraded, deliberately kept out of the extraction so the port stays
		 * a faithful copy of what the author tuned. Nothing here reaches into the
		 * generated code: it adds a stylesheet and observes the mounted stage, so the
		 * show can be re-extracted at any time without losing these changes.
		 *
		 * The three axes of this pass:
		 *
		 *   终端质感  a monospace CJK stack (Windows has no CJK mono font, but NSimSun
		 *             is fixed-pitch per glyph, which is what makes mixed text line up),
		 *             character-cell progress bars, a block cursor, a real clock stamp on
		 *             every log line, inverted key lines.
		 *   数据自洽  the popup logs' hardcoded [14:22:07] stamps are remapped onto the
		 *             real clock with their relative spacing preserved; ELAPSED becomes
		 *             the real elapsed time; the T-00:03:41 window ticks for real.
		 *   面板深度  firmware injection gains a line-number/address gutter, a live
		 *             write-progress + CRC32 + hex-tail footer; every swarm node gains
		 *             signal bars and a firmware version.
		 */

		/** Terminal texture + the new panel furniture. Injected after the ported CSS. */
		const ENHANCE_CSS = `
		/* ── 终端质感 ─────────────────────────────────────────────────────────── */
		/* Cascadia Mono for Latin, NSimSun for CJK: the Windows fixed-pitch pair. */
		:host{font-family:"Cascadia Mono",Consolas,NSimSun,"新宋体","Microsoft YaHei UI",monospace}
		#mainBody .ln[data-ts]::before{content:attr(data-ts);color:var(--phos-dim);margin-right:1ch}
		#mainBody::after{content:"▊";display:block;color:var(--phos);animation:blink 1.06s steps(1) infinite}
		/* Progress bars as character cells rather than a smooth gradient. */
		#hud-bot .prog{background-image:repeating-linear-gradient(90deg,var(--phos-off) 0 4px,transparent 4px 7px)}
		#hud-bot .prog .fill{background-image:repeating-linear-gradient(90deg,var(--phos) 0 4px,transparent 4px 7px);box-shadow:none}
		.wp-prog{background-image:repeating-linear-gradient(90deg,var(--phos-off) 0 4px,transparent 4px 7px)}
		.wp-prog .f{background-image:repeating-linear-gradient(90deg,var(--phos) 0 4px,transparent 4px 7px);box-shadow:none}
		.win-popup.danger .wp-prog .f{background-image:repeating-linear-gradient(90deg,var(--phos-lit) 0 4px,transparent 4px 7px)}

		/* ── 面板深度：固件注入 ───────────────────────────────────────────────── */
		#codeBody .cln::before{content:attr(data-ln) " " attr(data-addr);color:var(--phos-off);margin-right:1ch}
		#w-code .w-head .tag{font-variant-numeric:tabular-nums}
		.w-foot{flex:none;display:flex;align-items:center;gap:12px;padding:3px 8px;
		  border-top:1px solid var(--phos-off);background:var(--bg-win);
		  font-size:9px;letter-spacing:.1em;color:var(--phos-off);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden}
		.w-foot b{color:var(--phos-dim);font-weight:400}
		.w-foot .hex{color:var(--phos-dim);letter-spacing:.06em}

		/* ── 面板深度：集群节点 ───────────────────────────────────────────────── */
		.uav .sig{display:flex;align-items:flex-end;gap:1px;height:9px;margin-bottom:1px}
		.uav .sig i{width:2px;background:var(--phos-off);opacity:.85}
		.uav.done .sig i{background:var(--phos)}
		.uav.writing .sig i{background:var(--phos)}
		.uav .ver{font-size:5.5px;color:var(--text-faint);letter-spacing:.02em;margin-left:2px}

		/* ── 配色：默认即原作，方案可选 ────────────────────────────────────────
		   The port's palette was never the problem. The author's amber CRT IS the
		   terminal look, and four rounds of "improving" it only carried it further away.
		   So the default here overrides NOTHING: the texture and panel work borrow the
		   ported tokens (the --phos* ladder below resolves to the original amber), and
		   every structural colour the port hardcoded is lifted into a variable whose
		   default is its original literal. The default rendering is the author's own.

		   The schemes at the bottom are opt-in and chosen in Settings. Each is one block
		   of variable overrides — which is the whole point of the indirection: a colour
		   scheme is data now, not another rewrite of the animation.

		   NOTE: never put a backtick in this block. The whole sheet is one template
		   literal, so a single backtick ends it early; scripts/build.mjs refuses to
		   emit a bundle that does not parse, which is what caught this. */
		/* The texture rules speak in --phos*. With no scheme selected these ARE the
		   ported ladder, so none of them changes a thing. */
		:host{
		  --phos:var(--amber);
		  --phos-lit:var(--amber-b);
		  --phos-dim:var(--text-dim);
		  --phos-off:var(--text-faint);
		  /* The Desktop window's caption strip, in this scheme. Literals on purpose:
		     client.js reads them off :host and pushes them into the two DSH tokens the
		     Desktop preload measures, and a var() chain would come back unresolved. */
		  --caption-fill:#141008; --caption-symbol:#e8a020;
		  /* Structural colours the port hardcoded, as variables whose defaults are the
		     port's own literals. --glow-rgb is the one triple every tint derives from. */
		  --glow-rgb:232,160,32;
		  --head-top:#141008; --head-top-2:#161006;
		  --title-top:#1a1208; --title-bottom:#0e0a06;
		  --btn-top:#3a2408; --btn-bottom:#1a1005;
		  --uav-glow:drop-shadow(0 0 3px rgba(224,80,48,.6));
		  --uav-done-glow:drop-shadow(0 0 6px rgba(184,200,64,.8));
		  --uav-write-glow:drop-shadow(0 0 7px rgba(255,192,67,1));
		}
		/* The port's own rules, restated through those variables: identical output. */
		#hud-top{background:linear-gradient(180deg,var(--head-top),var(--bg-panel))}
		.w{box-shadow:inset 0 0 30px rgba(var(--glow-rgb),.03)}
		.w-head{background:linear-gradient(180deg,var(--head-top-2),var(--bg-panel))}
		.w-body{scrollbar-color:rgba(var(--glow-rgb),.3) transparent}
		.w-body::-webkit-scrollbar-thumb{background:rgba(var(--glow-rgb),.25)}
		#hud-bot{background:linear-gradient(180deg,var(--bg-win),var(--bg))}
		.win-popup{box-shadow:0 24px 70px rgba(0,0,0,.78),0 0 0 1px rgba(0,0,0,.9),0 0 50px rgba(var(--glow-rgb),.1),inset 0 0 24px rgba(var(--glow-rgb),.02)}
		.wp-title{background:linear-gradient(180deg,var(--title-top),var(--title-bottom))}
		.wp-title .wp-btn:hover{background:rgba(var(--glow-rgb),.15);color:var(--amber-b);border-color:var(--amber-d)}
		.wp-body::-webkit-scrollbar-thumb{background:rgba(var(--glow-rgb),.25)}
		.wp-row{border-bottom:1px dotted rgba(var(--glow-rgb),.12)}
		.wp-note{background:rgba(var(--glow-rgb),.06)}
		.wp-log::-webkit-scrollbar-thumb{background:rgba(var(--glow-rgb),.2)}
		.wp-btn-b{background:linear-gradient(180deg,var(--title-top),var(--bg-panel))}
		.wp-btn-b:hover{background:rgba(var(--glow-rgb),.15);border-color:var(--amber);color:var(--amber-b);box-shadow:0 0 14px rgba(var(--glow-rgb),.22)}
		.wp-btn-b.primary{background:linear-gradient(180deg,var(--btn-top),var(--btn-bottom))}
		.wp-btn-b.primary:hover{background:rgba(var(--glow-rgb),.25);box-shadow:0 0 18px rgba(var(--glow-rgb),.42)}
		.wp-meter .big{text-shadow:0 0 14px rgba(var(--glow-rgb),.5)}
		.wp-wave i{background:linear-gradient(180deg,var(--amber),var(--amber-d))}
		.uav svg{filter:var(--uav-glow)}
		.uav.done svg{filter:var(--uav-done-glow)}
		.uav.writing svg{filter:var(--uav-write-glow)}
		#final{box-shadow:0 0 44px rgba(var(--glow-rgb),.18);text-shadow:0 0 10px rgba(var(--glow-rgb),.32)}
		#final::before{box-shadow:0 0 10px rgba(var(--glow-rgb),.42)}

		/* ── 配色方案（可选）────────────────────────────────────────────────────
		   Opt-in, chosen in Settings, applied as data-scheme on the overlay host.
		   Amber is the author's own and deliberately has no block: selecting it clears
		   the attribute and the defaults above take over again. */
		:host([data-scheme="green"]){
		  --amber:#4ad46a; --amber-b:#a6ffbb; --amber-d:#1d5a2c; --amber-fade:rgba(74,212,106,.3);
		  --text:#8fe0a4; --text-dim:#4e8a5e; --text-faint:#27452f;
		  --bg:#010601; --bg-panel:#041007; --bg-win:#06160c;
		  --red:#ff7043; --red-b:#ffa07a; --green:#a6ffbb; --cyan:#7fe0d0;
		  --glow-rgb:74,212,106;
		  --caption-fill:#08180c; --caption-symbol:#4ad46a;
		  --head-top:#08180c; --head-top-2:#0a1c0f; --title-top:#0b1e12; --title-bottom:#05120a;
		  --btn-top:#123a1c; --btn-bottom:#08180c;
		  --uav-glow:drop-shadow(0 0 3px rgba(255,112,67,.6));
		  --uav-done-glow:drop-shadow(0 0 6px rgba(166,255,187,.8));
		  --uav-write-glow:drop-shadow(0 0 7px rgba(166,255,187,1));
		}
		:host([data-scheme="cyan"]){
		  --amber:#3fc8dc; --amber-b:#a6f0ff; --amber-d:#17515e; --amber-fade:rgba(63,200,220,.3);
		  --text:#8fd4e2; --text-dim:#4d8291; --text-faint:#26454e;
		  --bg:#010608; --bg-panel:#041013; --bg-win:#06161a;
		  --red:#ff5c7a; --red-b:#ff8fa3; --green:#7ff0d0; --cyan:#a6f0ff;
		  --glow-rgb:63,200,220;
		  --caption-fill:#08181d; --caption-symbol:#3fc8dc;
		  --head-top:#08181d; --head-top-2:#0a1c22; --title-top:#0b1e24; --title-bottom:#051216;
		  --btn-top:#12383f; --btn-bottom:#08181d;
		  --uav-glow:drop-shadow(0 0 3px rgba(255,92,122,.6));
		  --uav-done-glow:drop-shadow(0 0 6px rgba(127,240,208,.8));
		  --uav-write-glow:drop-shadow(0 0 7px rgba(166,240,255,1));
		}
		:host([data-scheme="white"]){
		  --amber:#c9c9c9; --amber-b:#ffffff; --amber-d:#4a4a4a; --amber-fade:rgba(255,255,255,.25);
		  --text:#c0c0c0; --text-dim:#7a7a7a; --text-faint:#3d3d3d;
		  --bg:#010101; --bg-panel:#070707; --bg-win:#0c0c0c;
		  --red:#ff5a5a; --red-b:#ff8f8f; --green:#dcdcdc; --cyan:#d0d0d0;
		  --glow-rgb:255,255,255;
		  --caption-fill:#141414; --caption-symbol:#c9c9c9;
		  --head-top:#141414; --head-top-2:#161616; --title-top:#1a1a1a; --title-bottom:#0e0e0e;
		  --btn-top:#3a3a3a; --btn-bottom:#1a1a1a;
		  --uav-glow:drop-shadow(0 0 3px rgba(255,90,90,.6));
		  --uav-done-glow:drop-shadow(0 0 6px rgba(255,255,255,.8));
		  --uav-write-glow:drop-shadow(0 0 7px rgba(255,255,255,1));
		}
		/* ── 桌面窗口的原生按钮（Desktop 专属）──────────────────────────────────
		   The Desktop shell hands Electron titleBarStyle:'hidden' plus a 40px
		   titleBarOverlay, and the OS draws the caption buttons ─ □ ✕ in the window's
		   top-right corner ABOVE the page — no z-index in this document can reach them,
		   which is why the splash adopts them instead of covering them:

		     footprint  the strip is reserved inside #hud-top, so the HUD's own
		                TIME / ● REC are not shoved under the buttons;
		     strip      client.js points the Desktop preload's probe element at a
		                transparent background, so the OS-drawn strip lets the animation
		                show through instead of sitting on an opaque bar.

		   Windows geometry comes from env(titlebar-area-width) — Chromium's reported
		   strip width (~138px at 100%) — and collapses to zero where the overlay is
		   absent. macOS has NO titleBarOverlay (the whole shell contains zero
		   "titlebar-area" hits), so the traffic lights have to be cleared with the
		   shell's own numbers: trafficLightPosition is {x:16,y:18} and the shell's own
		   darwin chrome uses a 52px strip for them, so 16 + 52 + 8px of breathing room
		   = 76px. In fullscreen macOS hides the traffic lights (and Windows hides the
		   overlay buttons), which the preload reports as html[data-fullscreen]; the
		   reservation collapses then too, mirrored onto the host by client.js.

		   A browser tab never sets data-caption at all: its window buttons live outside
		   the viewport. */
		:host([data-mode="simple"]){--caption-fill:#050403}
		:host([data-caption="windows"]) #hud-top{padding-right:calc(100% - env(titlebar-area-width, 100%))}
		:host([data-caption="windows"][data-fullscreen]) #hud-top{padding-right:0}
		:host([data-caption="darwin"]) #hud-top{padding-left:76px}
		:host([data-caption="darwin"][data-fullscreen]) #hud-top{padding-left:0}
		`

		const pad2 = (value) => String(value).padStart(2, '0')

		function clockText(date) {
		  return pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds())
		}

		function secondsOf(stamp) {
		  const [h, m, s] = stamp.split(':').map(Number)
		  return h * 3600 + m * 60 + s
		}

		function elapsedText(seconds) {
		  const clamped = Math.max(0, Math.floor(seconds))
		  return (
		    pad2(Math.floor(clamped / 3600)) + ':' + pad2(Math.floor((clamped % 3600) / 60)) + ':' + pad2(clamped % 60)
		  )
		}

		/* CRC32 over the streamed source, so the footer's checksum is really computed
		 * from what has been written rather than invented. */
		let crcTable = null
		function crc32(text, seed) {
		  if (crcTable === null) {
		    crcTable = new Uint32Array(256)
		    for (let i = 0; i < 256; i++) {
		      let value = i
		      for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
		      crcTable[i] = value >>> 0
		    }
		  }
		  let crc = (seed ^ 0xffffffff) >>> 0
		  for (let i = 0; i < text.length; i++) crc = (crcTable[(crc ^ text.charCodeAt(i)) & 0xff] ^ (crc >>> 8)) >>> 0
		  return (crc ^ 0xffffffff) >>> 0
		}

		function hex(value, width) {
		  return value.toString(16).toUpperCase().padStart(width, '0')
		}

		/**
		 * Install the enhancement layer over one mounted show.
		 *
		 * @param stage - the shadow-root container holding the ported markup
		 * @param options.mode - 'simple' or 'full'; simple mode has no HUD, so the
		 *   panel work is skipped entirely
		 * @returns a disposer that disconnects the observer and clears pending timers
		 */
		function enhanceShow(stage, options) {
		  const startedAt = Date.now()
		  const full = options.mode === 'full'
		  const root = stage.getRootNode()

		  const style = document.createElement('style')
		  style.textContent = ENHANCE_CSS
		  root.appendChild(style)

		  /* ── 数据自洽 ──────────────────────────────────────────────────────── */
		  // The popup logs carry stamps frozen at authoring time ([03:41:22] in the
		  // intercept log, [14:22:07] in the anomaly logs). Remap them onto the real
		  // clock PER LOG CONTAINER: each incident's log starts when its window appears
		  // and advances in real seconds. A single global origin would instead splice
		  // two unrelated fictional timelines together and land hours away from now.
		  const timelines = new WeakMap()
		  function remapStamp(container, original) {
		    let timeline = timelines.get(container)
		    if (timeline === undefined) {
		      timeline = { originSeconds: null, originRealMs: Date.now(), map: new Map() }
		      timelines.set(container, timeline)
		    }
		    const existing = timeline.map.get(original)
		    if (existing !== undefined) return existing
		    const seconds = secondsOf(original)
		    if (timeline.originSeconds === null) timeline.originSeconds = seconds
		    const mapped = clockText(new Date(timeline.originRealMs + (seconds - timeline.originSeconds) * 1000))
		    timeline.map.set(original, mapped)
		    return mapped
		  }

		  const DEADLINE = /T-00:03:41/g

		  /* ── 面板深度：固件注入 ────────────────────────────────────────────── */
		  const IMAGE_BYTES = 0x0012c000
		  const BASE_ADDRESS = 0x08000000
		  const LINE_BYTES = 32
		  let codeLines = 0
		  let crc = 0
		  let codeFoot = null
		  let writeAddress = null

		  function buildCodeFooter() {
		    const panel = stage.querySelector('#w-code')
		    if (panel === null) return
		    const head = panel.querySelector('.w-head')
		    if (head !== null && head.querySelector('.tag') === null) {
		      const tag = document.createElement('span')
		      tag.className = 'tag'
		      tag.textContent = '0x' + hex(BASE_ADDRESS, 8) + ' · ' + hex(IMAGE_BYTES, 8) + ' B'
		      head.appendChild(tag)
		    }
		    codeFoot = document.createElement('div')
		    codeFoot.className = 'w-foot'
		    codeFoot.innerHTML =
		      '<span>WROTE <b data-wrote>0x00000000</b> / 0x' +
		      hex(IMAGE_BYTES, 8) +
		      '</span><span>CRC32 <b data-crc>00000000</b></span><span class="hex" data-hex></span>'
		    panel.appendChild(codeFoot)
		    writeAddress = codeFoot.querySelector('[data-wrote]')
		  }

		  function noteCodeLine(text) {
		    codeLines++
		    crc = crc32(text, crc)
		    if (codeFoot === null) return
		    const written = Math.min(IMAGE_BYTES, codeLines * LINE_BYTES)
		    writeAddress.textContent = '0x' + hex(written, 8)
		    codeFoot.querySelector('[data-crc]').textContent = hex(crc, 8)
		    // Eight bytes of digest for the line just pushed. Hashing rather than
		    // slicing the text: a source line starts with indentation, so slicing gave
		    // eight 0x20s and the field read as broken.
		    const digest = crc32(text, crc)
		    const tail = []
		    for (let shift = 24; shift >= 0; shift -= 8) tail.push(hex((digest >>> shift) & 0xff, 2))
		    for (let shift = 24; shift >= 0; shift -= 8) tail.push(hex((crc >>> shift) & 0xff, 2))
		    codeFoot.querySelector('[data-hex]').textContent = tail.join(' ')
		  }

		  /* ── decorators ────────────────────────────────────────────────────── */
		  function stampLine(el) {
		    // The finale countdown lines are already real; a second stamp would only add
		    // noise to the one moment the screen should read as a single beat.
		    if (el.classList.contains('t') || el.dataset.ts !== undefined) return
		    el.dataset.ts = clockText(new Date())
		  }

		  function gutterLine(el) {
		    if (el.dataset.ln !== undefined) return
		    codeLines++
		    const address = BASE_ADDRESS + (codeLines - 1) * LINE_BYTES
		    el.dataset.ln = String(codeLines).padStart(4, '0')
		    el.dataset.addr = hex(address, 8)
		    noteCodeLine(el.textContent ?? '')
		  }

		  function deepenNode(el) {
		    if (el.dataset.deep !== undefined) return
		    el.dataset.deep = '1'
		    const idEl = el.querySelector('.id')
		    const index = Number((idEl?.textContent ?? '').replace(/\D/g, '')) || 1

		    const bars = document.createElement('div')
		    bars.className = 'sig'
		    // Deterministic per node: the same node always shows the same link, which is
		    // what a real matrix does — only its state colour changes.
		    const strength = 2 + ((index * 7 + 3) % 4)
		    for (let i = 0; i < 5; i++) {
		      const bar = document.createElement('i')
		      bar.style.height = (i < strength ? 3 + i * 1.5 : 2) + 'px'
		      bar.style.opacity = i < strength ? '0.9' : '0.22'
		      bars.appendChild(bar)
		    }
		    el.insertBefore(bars, idEl ?? null)

		    if (idEl !== null && idEl.querySelector('.ver') === null) {
		      const version = document.createElement('span')
		      version.className = 'ver'
		      version.textContent = 'v1.14'
		      idEl.appendChild(version)
		    }
		  }

		  function remapLogLine(el) {
		    if (el.dataset.remapped !== undefined) return
		    const container = el.parentElement
		    if (container === null) return
		    el.dataset.remapped = '1'
		    el.textContent = (el.textContent ?? '').replace(
		      /^\[(\d{2}:\d{2}:\d{2})\]/,
		      (match, stamp) => '[' + remapStamp(container, stamp) + ']',
		    )
		  }

		  function fixRow(el) {
		    if (el.dataset.fixed !== undefined) return
		    const key = el.querySelector('.k')
		    const value = el.querySelector('.v')
		    if (key === null || value === null) return
		    if (key.textContent.trim() !== 'ELAPSED') return
		    el.dataset.fixed = '1'
		    value.textContent = 'T-' + elapsedText((Date.now() - startedAt) / 1000)
		  }

		  function decorate(node) {
		    if (node.nodeType !== 1) return
		    const el = node
		    const cls = el.classList
		    if (cls.contains('ln')) stampLine(el)
		    else if (cls.contains('cln')) gutterLine(el)
		    else if (cls.contains('uav')) deepenNode(el)
		    else if (cls.contains('ll')) remapLogLine(el)
		    else if (cls.contains('wp-row')) fixRow(el)
		    for (const child of el.children) decorate(child)
		  }

		  /* ── why #hud-top is NOT marked as window chrome ───────────────────── */
		  // 0.1.4 marked #hud-top with `data-window-drag`, which looked right and did
		  // nothing: the official rule is
		  // `html[data-platform=darwin] [data-window-drag]{-webkit-app-region:drag}`, and
		  // both it and the shell's own queries live in the DOCUMENT tree — neither can
		  // see an attribute set inside this shadow root. The draggable strip is a
		  // document-level band owned by client.js instead (HOST_SHEET_CSS,
		  // `body>.dsh550c-dragband`), which is in the tree the rule reaches and declares
		  // `-webkit-app-region: drag` explicitly so Windows drags too.

		  /* ── the ticking deadline ──────────────────────────────────────────── */
		  // T-00:03:41 is a deadline frozen at authoring time. Rewrite it once, at the
		  // moment the full pattern exists: type() appends in order, so anything still
		  // untyped after that point is the sentence's final character and lands after
		  // the rewrite unharmed.
		  function tickDeadline(el) {
		    if (el.dataset.deadline !== undefined) return
		    const text = el.textContent ?? ''
		    if (!DEADLINE.test(text)) {
		      DEADLINE.lastIndex = 0
		      return
		    }
		    DEADLINE.lastIndex = 0
		    el.dataset.deadline = '1'
		    const remaining = Math.max(0, 221 - (Date.now() - startedAt) / 1000)
		    el.textContent = text.replace(DEADLINE, 'T-' + elapsedText(remaining))
		  }

		  /* ── observer ──────────────────────────────────────────────────────── */
		  // type() writes with `el.textContent += chunk`, which REPLACES the text node
		  // rather than mutating it — so progress arrives as childList mutations, not
		  // characterData ones. Both are handled: the childList branch is the one that
		  // actually fires for the typed log lines.
		  const observer = new MutationObserver((records) => {
		    for (const record of records) {
		      if (record.type === 'characterData') {
		        const parent = record.target.parentElement
		        if (parent !== null && parent.classList.contains('ln')) tickDeadline(parent)
		        continue
		      }
		      for (const added of record.addedNodes) {
		        if (added.nodeType === 1) {
		          decorate(added)
		        } else if (added.nodeType === 3) {
		          const parent = added.parentElement
		          if (parent !== null && parent.classList.contains('ln')) tickDeadline(parent)
		        }
		      }
		    }
		  })
		  observer.observe(stage, { childList: true, subtree: true, characterData: true })

		  // The static markup is already mounted: decorate it once up front.
		  decorate(stage)
		  if (full) buildCodeFooter()

		  return function stop() {
		    observer.disconnect()
		  }
		}
		//#endregion

		//#region src/panel.js
		/**
		 * 「550C」设置页的 boot 侧外壳。
		 *
		 * 页面壳、tabs、子 slot 声明与选举协议都在 src/page-contract.js（与 skin 逐字相同）；
		 * 这里只提供 boot 自己的两件事：
		 *
		 *   SectionHead   统一的分组标题线（与 dsh-550c-skin 视觉完全对齐）
		 *   Panel550cBoot 把 boot 的状态摘要与默认页签喂给共享页壳
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】—— 那会把外层字符串当场撕开。
		 */

		/** 统一分组标题线：小字标签 + 发丝线，与 dsh-550c-skin 的 SectionRow 完全对齐。 */
		function SectionHead(props) {
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-section-head' },
		    React.createElement('span', { className: 'dsh550c-section-name' }, props.title),
		    React.createElement('span', { className: 'dsh550c-section-rule' }),
		  )
		}

		/** 读取当前生效的开机演出摘要，显示在页壳顶部。 */
		function activeBootLabel() {
		  const login = typeof readLoginScreen === 'function' ? readLoginScreen() : 'off'
		  const boot = typeof readMode === 'function' ? readMode() : 'simple'
		  const chained = typeof readLoginChain === 'function' && readLoginChain() === 'on'
		  if (login === 'ueg' && chained && boot !== 'off') return '550C 片头 → UEG'
		  if (login === 'ueg') return 'UEG 登录授权'
		  if (boot === 'full') return '550C 片头 · 完整'
		  if (boot === 'simple') return '550C 片头 · 简易'
		  return '已关闭'
		}

		/** 读取当前皮肤方案名称，供顶部摘要展示。 */
		function activeSkinLabel() {
		  if (!dsh550cSkinInstalled()) return '未安装皮肤'
		  const id = document.documentElement.dataset['550c'] || ''
		  const map = {
		    amber: '550C · 琥珀',
		    green: '550C · 绿',
		    cyan: '550C · 青',
		    white: '550C · 白',
		    paper: '550C · 纸白',
		  }
		  return map[id] || 'DSH 默认'
		}

		/** 默认停在哪个页签：有皮肤停外观，没皮肤看哪个演出开着。 */
		function defaultPanelTab() {
		  if (dsh550cSkinInstalled()) return 'look'
		  return 'boot550c'
		}

		/** boot 登记页面时用的组件：共享页壳 + boot 的摘要。 */
		function Panel550cBoot(props) {
		  return React.createElement(
		    Panel550c,
		    Object.assign({}, props, {
		      summary: () => [
		        { label: '皮肤', value: activeSkinLabel() },
		        { label: '启动', value: activeBootLabel() },
		      ],
		      defaultTab: defaultPanelTab,
		      subscribe: (refresh) => {
		        window.addEventListener('dsh550c:boot-mode-changed', refresh)
		        const obs = new MutationObserver(refresh)
		        obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-550c'] })
		        return () => {
		          window.removeEventListener('dsh550c:boot-mode-changed', refresh)
		          obs.disconnect()
		        }
		      },
		    }),
		  )
		}
		//#endregion

		//#region src/music-store.js
		/**
		 * 开机音乐曲库的二进制存储：IndexedDB（Blob），外加一次性 localStorage 迁移。
		 *
		 * 为什么换掉 localStorage：
		 *
		 *   旧方案把音频转成 base64 字符串塞进 localStorage，代价是三条：
		 *     · 膨胀 8/3 倍（3 个原始字节 → 4 个字符，每个字符在存储里占 2 个字节）
		 *     · 和 DSH 自己、同源的其它插件抢同一个 5M 字符配额
		 *     · 用户被迫「提前裁剪到 19 秒」，因为存不下更长的曲子
		 *
		 *   IndexedDB 直接存 Blob：没有 base64 膨胀，不占 localStorage 配额，
		 *   上限只受磁盘约束。所以这里不再需要「裁剪」这个使用门槛 ——
		 *   曲子按片头时长自动淡出截断（见 src/music.js scheduleBootFade），
		 *   原始文件一个字节都不改。
		 *
		 * 迁移是必须的，不是可选的：老用户升级后曲库不能凭空消失。
		 * 规则是「IndexedDB 里没有这首歌，才去 localStorage 搬」，
		 * 搬完删掉 localStorage 那份并置迁移标记 —— 反复执行是幂等的。
		 *
		 * 失败一律降级而不抛：存储是配菜，绝不能把开机片头带下去。
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】。
		 */

		/** 数据库与对象仓库名。改这两个值等于让老用户丢曲库。 */
		const BGM_DB_NAME = 'dsh-550c-boot'
		const BGM_DB_VERSION = 1
		const BGM_STORE_NAME = 'bgm'
		/** 旧方案里 base64 音频的键前缀（src/music.js BGM_DATA_KEY）。 */
		const BGM_LEGACY_DATA_KEY = 'dsh-550c-boot:bgm:data:'
		/** 迁移完成标记：存在就说明 localStorage 里那份已经搬完。 */
		const BGM_MIGRATED_KEY = 'dsh-550c-boot:bgm:migrated'

		/** 打开数据库；拿不到 IndexedDB（隐私模式 / 老环境）时返回 null。 */
		function openBgmDb() {
		  return new Promise((resolve) => {
		    let request = null
		    try {
		      const factory = window.indexedDB
		      if (factory === undefined || factory === null || typeof factory.open !== 'function') {
		        resolve(null)
		        return
		      }
		      request = factory.open(BGM_DB_NAME, BGM_DB_VERSION)
		    } catch (error) {
		      console.error('[dsh-550c-boot] IndexedDB 打不开', error)
		      resolve(null)
		      return
		    }
		    request.onupgradeneeded = () => {
		      const db = request.result
		      if (db.objectStoreNames.contains(BGM_STORE_NAME)) return
		      db.createObjectStore(BGM_STORE_NAME)
		    }
		    request.onsuccess = () => resolve(request.result)
		    request.onerror = () => {
		      console.error('[dsh-550c-boot] IndexedDB 打开失败', request.error)
		      resolve(null)
		    }
		    request.onblocked = () => resolve(null)
		  })
		}

		/** 在一个事务里跑 fn(store)，把结果或失败都收敛成一个 Promise。 */
		function withBgmStore(mode, run) {
		  return openBgmDb().then((db) => {
		    if (db === null) return null
		    return new Promise((resolve) => {
		      let settled = false
		      const finish = (value) => {
		        if (settled) return
		        settled = true
		        try {
		          db.close()
		        } catch (error) {
		          /* 已经关了 */
		        }
		        resolve(value)
		      }
		      let tx = null
		      let store = null
		      try {
		        tx = db.transaction(BGM_STORE_NAME, mode)
		        store = tx.objectStore(BGM_STORE_NAME)
		      } catch (error) {
		        console.error('[dsh-550c-boot] IndexedDB 事务建不起来', error)
		        finish(null)
		        return
		      }
		      let answer = null
		      try {
		        answer = run(store)
		      } catch (error) {
		        console.error('[dsh-550c-boot] IndexedDB 操作抛错', error)
		        try {
		          tx.abort()
		        } catch (ignored) {
		          /* 已经结束 */
		        }
		        finish(null)
		        return
		      }
		      if (answer !== null && typeof answer === 'object' && typeof answer.onsuccess !== 'undefined') {
		        answer.onsuccess = () => {
		          finish(answer.result === undefined ? null : answer.result)
		        }
		        answer.onerror = () => {
		          console.error('[dsh-550c-boot] IndexedDB 请求失败', answer.error)
		          finish(null)
		        }
		      }
		      tx.oncomplete = () => finish(answer === null ? true : (answer.result === undefined ? true : answer.result))
		      tx.onerror = () => {
		        console.error('[dsh-550c-boot] IndexedDB 事务失败', tx.error)
		        finish(null)
		      }
		      tx.onabort = () => finish(null)
		    })
		  })
		}

		/** 存一首曲子的原始 Blob。返回是否真的存进去了。 */
		function putBgmBlob(id, blob) {
		  return withBgmStore('readwrite', (store) => store.put(blob, id)).then((result) => result !== null)
		}

		/** 读一首曲子的 Blob；没有或读失败时是 null。 */
		function getBgmBlob(id) {
		  return withBgmStore('readonly', (store) => store.get(id))
		}

		/** 删一首曲子的 Blob。删失败不算错误（最多留一点垃圾，不影响功能）。 */
		function deleteBgmBlob(id) {
		  return withBgmStore('readwrite', (store) => store.delete(id)).then(() => true)
		}

		/** 列出现在存着的所有曲目 id（用于对账孤儿数据）。 */
		function listBgmBlobIds() {
		  return withBgmStore('readonly', (store) => store.getAllKeys()).then((keys) =>
		    Array.isArray(keys) ? keys.map((key) => String(key)) : [],
		  )
		}

		/**
		 * 把一条 legacy base64 音频搬进 IndexedDB。
		 *
		 * @returns 'moved' 搬成功并删掉了旧键 / 'absent' 本来就没有 / 'failed' 搬不动（保留旧键）
		 */
		function migrateLegacyBgmTrack(id, toBytes, toBlob) {
		  let raw = null
		  try {
		    raw = window.localStorage.getItem(BGM_LEGACY_DATA_KEY + id)
		  } catch (error) {
		    return Promise.resolve('failed')
		  }
		  if (raw === null || raw === '') return Promise.resolve('absent')
		  let blob = null
		  try {
		    const bytes = toBytes(raw)
		    blob = toBlob(bytes)
		  } catch (error) {
		    console.error('[dsh-550c-boot] 旧曲目解码失败，保留原数据', error)
		    return Promise.resolve('failed')
		  }
		  return putBgmBlob(id, blob).then((ok) => {
		    if (!ok) return 'failed'
		    try {
		      window.localStorage.removeItem(BGM_LEGACY_DATA_KEY + id)
		    } catch (error) {
		      /* 删不掉也只是白占配额，标记照样置位 */
		    }
		    return 'moved'
		  })
		}

		/**
		 * 一次性迁移整个曲库。
		 *
		 * @param ids      索引里的所有曲目 id
		 * @param toBytes  base64 → Uint8Array
		 * @param toBlob   Uint8Array + mime → Blob
		 * @returns {moved: number, failed: number}
		 */
		function migrateLegacyBgmLibrary(ids, toBytes, toBlob) {
		  let already = false
		  try {
		    already = window.localStorage.getItem(BGM_MIGRATED_KEY) === '1'
		  } catch (error) {
		    already = false
		  }
		  if (already) return Promise.resolve({ moved: 0, failed: 0 })
		  const tally = { moved: 0, failed: 0 }
		  let chain = Promise.resolve()
		  for (const id of ids) {
		    chain = chain.then(() =>
		      migrateLegacyBgmTrack(id, toBytes, toBlob).then((verdict) => {
		        if (verdict === 'moved') tally.moved += 1
		        else if (verdict === 'failed') tally.failed += 1
		      }),
		    )
		  }
		  return chain.then(() => {
		    // 只有全部搬完才置位：留一条失败就下次再试，不让用户悄悄丢歌。
		    if (tally.failed === 0) {
		      try {
		        window.localStorage.setItem(BGM_MIGRATED_KEY, '1')
		      } catch (error) {
		        /* 标记写不进去就下次再搬一遍，幂等 */
		      }
		    }
		    return tally
		  })
		}

		/**
		 * 孤儿对账：IndexedDB 里存在、但索引里已经没有的曲目 id。
		 *
		 * 索引写失败 / 进程中途被杀都会留下这种垃圾。返回 id 列表，由调用方决定删不删
		 * —— 删除是不可逆的，所以这一步只报告，不动手。
		 */
		function findOrphanBgmBlobs(indexIds) {
		  const known = {}
		  for (const id of indexIds) known[String(id)] = true
		  return listBgmBlobIds().then((stored) => stored.filter((id) => known[id] !== true))
		}
		//#endregion

		//#region src/music.js
		/**
		 * 开机音乐：本地曲库 + 片头配乐。
		 *
		 * 两块东西：
		 *
		 *   曲库   把用户自己的音频文件原样存进 IndexedDB（Blob，不转码、不裁剪、不降采样），
		 *          设置页里可以试听、改名、删除、选一首作为开机曲目。
		 *   配乐   550C 片头播放时同时放这首曲子。片头先结束就渐弱淡出，
		 *          曲子先结束就短促地淡一下再停 —— 谁先到谁触发，两边都不硬切。
		 *
		 * 为什么原样存字节：转码要引依赖（这个仓库刻意零依赖），降采样会丢音质。
		 * 存不下就明确拒绝，是这里唯一诚实的做法。
		 *
		 * 【为什么是 IndexedDB，不是 localStorage】
		 *
		 * 旧方案把音频 base64 之后塞进 localStorage，三条硬代价：
		 *   · 膨胀 8/3 倍（3 原始字节 → 4 字符，每个字符在存储里占 2 字节）
		 *   · 和 DSH 自己、同源的其它插件抢同一个 5M 字符配额
		 *   · 用户被迫「提前裁剪到 19 秒」才存得下
		 *
		 * 换成 IndexedDB 直接存 Blob 后这三条都消失了，所以这里【不再需要裁剪】：
		 * 曲子按片头时长自动淡出截断（scheduleBootFade），原始文件一个字节都不改。
		 * 存储层在 src/music-store.js，含一次性 localStorage 迁移。
		 *
		 * 曲库上限因此从 3.6MB 放宽到 200MB —— 仍然留一个硬上限，
		 * 因为「无限」会让用户导入一个 2GB 的 WAV 然后再也删不掉（配额是按源计的）。
		 *
		 * 支持 550C 片头、UEG 登录与连播三套独立配置（共用 IndexedDB 曲库，支持语音闪避与无缝接力）。
		 * 设置页 React UI 组件已拆到 src/music-ui.js；本文件保持纯音频引擎与存储读写，不依赖 React。
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】。
		 */

		/* 存储键：索引、当前曲目、开关、音量、淡出时长。
		   音频二进制不再走 localStorage（旧键 dsh-550c-boot:bgm:data:<id> 只在迁移时读）。 */
		const BGM_INDEX_KEY = 'dsh-550c-boot:bgm:index'
		const BGM_CURRENT_KEY = 'dsh-550c-boot:bgm:current'
		const BGM_ENABLED_KEY = 'dsh-550c-boot:bgm:enabled'
		const BGM_VOLUME_KEY = 'dsh-550c-boot:bgm:volume'
		const BGM_FADE_KEY = 'dsh-550c-boot:bgm:fade'
		/* UEG 背景音乐：复用同一个 IndexedDB 曲库，但拥有独立开关 / 选曲 / 音量 / 淡出 / 语音闪避。 */
		const UEG_BGM_ENABLED_KEY = 'dsh-550c-boot:ueg-bgm:enabled'
		const UEG_BGM_CURRENT_KEY = 'dsh-550c-boot:ueg-bgm:current'
		const UEG_BGM_VOLUME_KEY = 'dsh-550c-boot:ueg-bgm:volume'
		const UEG_BGM_FADE_KEY = 'dsh-550c-boot:ueg-bgm:fade'
		const UEG_BGM_DUCK_KEY = 'dsh-550c-boot:ueg-bgm:duck'
		const UEG_BGM_DEFAULT_VOLUME = 0.45
		const UEG_BGM_DUCK_FACTOR = 0.25
		const UEG_BGM_DUCK_DOWN_MS = 160
		const UEG_BGM_DUCK_UP_MS = 380
		const UEG_BGM_DUCK_RELEASE_DELAY_MS = 120
		const UEG_BGM_FADE_IN_MS = 320
		/* 连播模式自定义音频（550C → UEG 全程贯通配乐）：复用同一 IndexedDB 曲库，
		   开启且处于连播模式时覆盖 550C / UEG 各自配乐，从 550C 首帧一直播到 UEG 收尾并支持人声闪避。 */
		const CHAIN_BGM_ENABLED_KEY = 'dsh-550c-boot:chain-bgm:enabled'
		const CHAIN_BGM_CURRENT_KEY = 'dsh-550c-boot:chain-bgm:current'
		const CHAIN_BGM_VOLUME_KEY = 'dsh-550c-boot:chain-bgm:volume'
		const CHAIN_BGM_FADE_KEY = 'dsh-550c-boot:chain-bgm:fade'
		const CHAIN_BGM_DUCK_KEY = 'dsh-550c-boot:chain-bgm:duck'
		const CHAIN_BGM_DEFAULT_VOLUME = 0.55

		/**
		 * 曲库容量上限（原始字节）：200 MB。
		 *
		 * 旧值 3.6MB 是从 localStorage 配额反推的（见文件头），IndexedDB 之后这个约束不存在了。
		 * 仍然留一个数：单曲和曲库同限，但用户导入一个远超片头长度的文件时我们要能拒绝，
		 * 而不是把一个 2GB 的 WAV 默默塞进磁盘。
		 */
		const BGM_CAP_BYTES = 200 * 1024 * 1024
		/** 单曲上限 = 曲库上限：一首就占满。别名保留，外部/测试可能引用旧名。 */
		const BGM_SINGLE_MAX_BYTES = BGM_CAP_BYTES
		/** 曲库总上限。别名保留，同上。 */
		const BGM_TOTAL_MAX_BYTES = BGM_CAP_BYTES
		/** 默认音量 0.6。 */
		const BGM_DEFAULT_VOLUME = 0.6
		/** 默认淡出时长 1500ms。 */
		const BGM_DEFAULT_FADE_MS = 1500
		/**
		 * 淡出比画面多收 2.5 秒（issue #10）。
		 *
		 * 排程公式：delay = 片头时长 + TAIL - 淡出时长。
		 *
		 * 原来这里是 0.5 秒：画面一结束，音乐也跟着收干净，听感是"戛然而止"。
		 * 用户要的是**画面先走完、声音再慢慢退**——像机器关机后余响还在。
		 * 2.5 秒是实听值：短了像是没接上，长了会挡住后面的操作。
		 */
		const BGM_TAIL_MS = 2500
		/** 曲子先播完时的短淡出：直接切会爆音。 */
		const BGM_END_FADE_MS = 400
		/** 淡出时长的可调范围（毫秒）。 */
		const BGM_FADE_MIN_MS = 300
		const BGM_FADE_MAX_MS = 4000

		/** MIME → 人话标签，错误提示里用。 */
		const BGM_FORMAT_LABELS = {
		  'audio/mpeg': 'MP3',
		  'audio/wav': 'WAV',
		  'audio/ogg': 'OGG',
		  'audio/ogg;codecs=opus': 'Opus',
		  'audio/flac': 'FLAC',
		  'audio/mp4': 'M4A',
		  'audio/aac': 'AAC',
		  'audio/webm': 'WebM',
		  'audio/aiff': 'AIFF',
		}

		/**
		 * 魔数嗅探：不信扩展名，也不信 file.type（用户从别处拷来的文件常带错类型）。
		 *
		 * 映射表（实测 10 个真实 wav + 8 个合成文件头全部正确）：
		 *   RIFF....WAVE → audio/wav
		 *   OggS         → audio/ogg
		 *   fLaC         → audio/flac
		 *   ftyp（偏移 4）→ audio/mp4
		 *   ID3          → audio/mpeg
		 *   FF Ex        → audio/mpeg
		 *   1A 45 DF A3  → audio/webm
		 *   FORM....AIFF → audio/aiff
		 *
		 * Ogg 有两个候选（audio/ogg 与 audio/ogg;codecs=opus），取环境支持得更好的那个：
		 * MIME 字符串本身很敏感 —— audio/opus → no，audio/ogg;codecs=opus → probably。
		 *
		 * @param bytes   文件头（至少 12 字节）
		 * @param canPlay 可选的 canPlayType 探针；没有它时 Ogg 一律按 audio/ogg 处理
		 * @returns 规范 MIME，识别不出来时是 null
		 */
		function sniffAudioMime(bytes, canPlay) {
		  const probe = typeof canPlay === 'function' ? canPlay : () => ''
		  const at = (offset, text) => {
		    if (bytes.length < offset + text.length) return false
		    for (let i = 0; i < text.length; i += 1) {
		      if (bytes[offset + i] !== text.charCodeAt(i)) return false
		    }
		    return true
		  }
		  const rank = (mime) => {
		    const answer = probe(mime)
		    if (answer === 'probably') return 2
		    if (answer === 'maybe') return 1
		    if (answer === 'no') return -1
		    return 0
		  }
		  if (at(0, 'RIFF') && at(8, 'WAVE')) return 'audio/wav'
		  if (at(0, 'OggS')) {
		    const plain = rank('audio/ogg')
		    const opus = rank('audio/ogg;codecs=opus')
		    return opus > plain ? 'audio/ogg;codecs=opus' : 'audio/ogg'
		  }
		  if (at(0, 'fLaC')) return 'audio/flac'
		  // ftyp 在偏移 4（ISO BMFF 的固定位置），后面的品牌字节是什么都算 MP4 家族。
		  if (at(4, 'ftyp')) return 'audio/mp4'
		  if (at(0, 'ID3')) return 'audio/mpeg'
		  // MP3 帧头：0xFF 后面那字节的高 3 位是同步位。
		  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg'
		  // WebM / Matroska 的 EBML 头。
		  if (at(0, '\x1a\x45\xdf\xa3')) return 'audio/webm'
		  if (at(0, 'FORM') && at(8, 'AIFF')) return 'audio/aiff'
		  return null
		}

		/**
		 * canPlayType 探针：复用一个 audio 元素，别每次都新建。
		 *
		 * 返回值按规范只有三种：'probably' / 'maybe' / ''（空串 = 不支持）。
		 * 实测 Chrome 对 audio/aiff 返回的是空串而不是 'no' —— 只认 'no' 的写法
		 * 会把 AIFF 放过去，拖到解码那一步才炸，提示就变成"无法解码"而不是人话。
		 * 探针自己坏掉时返回 null：那说明我们不知道，别替用户做决定。
		 */
		let bgmProbeAudio = null

		function bgmCanPlayType(mime) {
		  try {
		    if (bgmProbeAudio === null) bgmProbeAudio = document.createElement('audio')
		    return bgmProbeAudio.canPlayType(mime)
		  } catch (error) {
		    return null
		  }
		}

		/** 读曲库索引。存储被外部改坏时返回空数组，不往上抛。 */
		function readBgmIndex() {
		  try {
		    const raw = window.localStorage.getItem(BGM_INDEX_KEY)
		    if (raw === null || raw === '') return []
		    const parsed = JSON.parse(raw)
		    if (!Array.isArray(parsed)) return []
		    return parsed.filter((item) => item !== null && typeof item === 'object' && typeof item.id === 'string')
		  } catch (error) {
		    console.error('[dsh-550c-boot] 曲库索引读不出来', error)
		    return []
		  }
		}

		function writeBgmIndex(index) {
		  try {
		    window.localStorage.setItem(BGM_INDEX_KEY, JSON.stringify(index))
		    return true
		  } catch (error) {
		    console.error('[dsh-550c-boot] 曲库索引写不进去', error)
		    return false
		  }
		}

		function readBgmCurrent() {
		  try {
		    const raw = window.localStorage.getItem(BGM_CURRENT_KEY)
		    return raw === null ? '' : raw
		  } catch (error) {
		    return ''
		  }
		}

		function writeBgmCurrent(id) {
		  try {
		    window.localStorage.setItem(BGM_CURRENT_KEY, id)
		  } catch (error) {
		    /* private mode: 选中的曲目不持久 */
		  }
		}

		function readBgmEnabled() {
		  try {
		    return window.localStorage.getItem(BGM_ENABLED_KEY) === '1'
		  } catch (error) {
		    return false
		  }
		}

		function writeBgmEnabled(on) {
		  try {
		    window.localStorage.setItem(BGM_ENABLED_KEY, on ? '1' : '0')
		  } catch (error) {
		    /* private mode */
		  }
		}

		/** 读音量。空值走默认值 —— Number(null) 是 0，不能直接当音量用。 */
		function readBgmVolume() {
		  try {
		    const raw = window.localStorage.getItem(BGM_VOLUME_KEY)
		    if (raw === null || raw === '') return BGM_DEFAULT_VOLUME
		    const value = Number(raw)
		    if (!Number.isFinite(value)) return BGM_DEFAULT_VOLUME
		    return Math.min(1, Math.max(0, value))
		  } catch (error) {
		    return BGM_DEFAULT_VOLUME
		  }
		}

		function writeBgmVolume(value) {
		  try {
		    window.localStorage.setItem(BGM_VOLUME_KEY, String(value))
		  } catch (error) {
		    /* private mode */
		  }
		}

		/** 读淡出时长（毫秒）。 */
		function readBgmFade() {
		  try {
		    const raw = window.localStorage.getItem(BGM_FADE_KEY)
		    if (raw === null || raw === '') return BGM_DEFAULT_FADE_MS
		    const value = Number(raw)
		    if (!Number.isFinite(value)) return BGM_DEFAULT_FADE_MS
		    // 单位兼容：滑块存的是【秒】（0.5–4），老版本存的是【毫秒】（500–4000）。
		    // <=10 一律当秒处理，否则 4 会被当成 4 毫秒 —— 那就是"瞬间静音"，
		    // 表现上就是"没有任何淡出"✗（这就是之前一直查不出来的原因）
		    const ms = value > 0 && value <= 10 ? value * 1000 : value
		    if (ms <= 0) return BGM_DEFAULT_FADE_MS
		    return Math.min(BGM_FADE_MAX_MS, Math.max(BGM_FADE_MIN_MS, ms))
		  } catch (error) {
		    return BGM_DEFAULT_FADE_MS
		  }
		}

		function writeBgmFade(value) {
		  try {
		    // 写入端也做单位归一：滑块的秒值（0.5–4）先乘 1000 再落库，
		    // 否则存的 "4" 会被读端当成 4 毫秒 → 瞬间静音 ✗
		    const raw = Number(value)
		    const ms = Number.isFinite(raw) && raw > 0 && raw <= 10 ? raw * 1000 : raw
		    const safe = Math.min(BGM_FADE_MAX_MS, Math.max(BGM_FADE_MIN_MS, Number.isFinite(ms) ? ms : BGM_DEFAULT_FADE_MS))
		    window.localStorage.setItem(BGM_FADE_KEY, String(safe))
		  } catch (error) {
		    console.error('[dsh-550c-boot] 淡出时长写入失败', error)
		  }
		}

		/* ── UEG 背景音乐偏好读写 ───────────────────────────────────────────────── */

		function readUegBgmEnabled() {
		  try {
		    return window.localStorage.getItem(UEG_BGM_ENABLED_KEY) === '1'
		  } catch (error) {
		    return false
		  }
		}

		function writeUegBgmEnabled(on) {
		  try {
		    window.localStorage.setItem(UEG_BGM_ENABLED_KEY, on ? '1' : '0')
		  } catch (error) {
		    /* private mode */
		  }
		}

		function readUegBgmCurrent() {
		  try {
		    const raw = window.localStorage.getItem(UEG_BGM_CURRENT_KEY)
		    if (raw !== null && raw !== '') return raw
		  } catch (error) {
		    /* fallback below */
		  }
		  const fallback = readBgmCurrent()
		  if (fallback !== '') return fallback
		  const first = readBgmIndex()[0]
		  return first ? first.id : ''
		}

		function writeUegBgmCurrent(id) {
		  try {
		    window.localStorage.setItem(UEG_BGM_CURRENT_KEY, id)
		  } catch (error) {
		    /* private mode */
		  }
		}

		function readUegBgmVolume() {
		  try {
		    const raw = window.localStorage.getItem(UEG_BGM_VOLUME_KEY)
		    if (raw === null || raw === '') return UEG_BGM_DEFAULT_VOLUME
		    const value = Number(raw)
		    if (!Number.isFinite(value)) return UEG_BGM_DEFAULT_VOLUME
		    return Math.min(1, Math.max(0, value))
		  } catch (error) {
		    return UEG_BGM_DEFAULT_VOLUME
		  }
		}

		function writeUegBgmVolume(value) {
		  try {
		    window.localStorage.setItem(UEG_BGM_VOLUME_KEY, String(value))
		  } catch (error) {
		    /* private mode */
		  }
		}

		function readUegBgmFade() {
		  try {
		    const raw = window.localStorage.getItem(UEG_BGM_FADE_KEY)
		    if (raw === null || raw === '') return BGM_DEFAULT_FADE_MS
		    const value = Number(raw)
		    if (!Number.isFinite(value)) return BGM_DEFAULT_FADE_MS
		    const ms = value > 0 && value <= 10 ? value * 1000 : value
		    if (ms <= 0) return BGM_DEFAULT_FADE_MS
		    return Math.min(BGM_FADE_MAX_MS, Math.max(BGM_FADE_MIN_MS, ms))
		  } catch (error) {
		    return BGM_DEFAULT_FADE_MS
		  }
		}

		function writeUegBgmFade(value) {
		  try {
		    const raw = Number(value)
		    const ms = Number.isFinite(raw) && raw > 0 && raw <= 10 ? raw * 1000 : raw
		    const safe = Math.min(BGM_FADE_MAX_MS, Math.max(BGM_FADE_MIN_MS, Number.isFinite(ms) ? ms : BGM_DEFAULT_FADE_MS))
		    window.localStorage.setItem(UEG_BGM_FADE_KEY, String(safe))
		  } catch (error) {
		    console.error('[dsh-550c-boot] UEG 淡出时长写入失败', error)
		  }
		}

		/** 语音闪避开关：'on' = UEG 人声播报时自动压低背景音乐至 25%；'off' = 保持原音量。 */
		function readUegBgmDuck() {
		  try {
		    return window.localStorage.getItem(UEG_BGM_DUCK_KEY) === 'off' ? 'off' : 'on'
		  } catch (error) {
		    return 'on'
		  }
		}

		function writeUegBgmDuck(value) {
		  try {
		    window.localStorage.setItem(UEG_BGM_DUCK_KEY, value === 'off' ? 'off' : 'on')
		  } catch (error) {
		    /* private mode */
		  }
		}

		/* ── 连播模式背景音乐偏好读写 ───────────────────────────────────────────── */

		function readChainBgmEnabled() {
		  try {
		    return window.localStorage.getItem(CHAIN_BGM_ENABLED_KEY) === '1'
		  } catch (error) {
		    return false
		  }
		}

		function writeChainBgmEnabled(on) {
		  try {
		    window.localStorage.setItem(CHAIN_BGM_ENABLED_KEY, on ? '1' : '0')
		  } catch (error) {
		    /* private mode */
		  }
		}

		function readChainBgmCurrent() {
		  try {
		    const raw = window.localStorage.getItem(CHAIN_BGM_CURRENT_KEY)
		    if (raw !== null && raw !== '') return raw
		  } catch (error) {
		    /* fallback below */
		  }
		  const fallback = readBgmCurrent()
		  if (fallback !== '') return fallback
		  const first = readBgmIndex()[0]
		  return first ? first.id : ''
		}

		function writeChainBgmCurrent(id) {
		  try {
		    window.localStorage.setItem(CHAIN_BGM_CURRENT_KEY, id)
		  } catch (error) {
		    /* private mode */
		  }
		}

		function readChainBgmVolume() {
		  try {
		    const raw = window.localStorage.getItem(CHAIN_BGM_VOLUME_KEY)
		    if (raw === null || raw === '') return CHAIN_BGM_DEFAULT_VOLUME
		    const value = Number(raw)
		    if (!Number.isFinite(value)) return CHAIN_BGM_DEFAULT_VOLUME
		    return Math.min(1, Math.max(0, value))
		  } catch (error) {
		    return CHAIN_BGM_DEFAULT_VOLUME
		  }
		}

		function writeChainBgmVolume(value) {
		  try {
		    window.localStorage.setItem(CHAIN_BGM_VOLUME_KEY, String(value))
		  } catch (error) {
		    /* private mode */
		  }
		}

		function readChainBgmFade() {
		  try {
		    const raw = window.localStorage.getItem(CHAIN_BGM_FADE_KEY)
		    if (raw === null || raw === '') return BGM_DEFAULT_FADE_MS
		    const value = Number(raw)
		    if (!Number.isFinite(value)) return BGM_DEFAULT_FADE_MS
		    const ms = value > 0 && value <= 10 ? value * 1000 : value
		    if (ms <= 0) return BGM_DEFAULT_FADE_MS
		    return Math.min(BGM_FADE_MAX_MS, Math.max(BGM_FADE_MIN_MS, ms))
		  } catch (error) {
		    return BGM_DEFAULT_FADE_MS
		  }
		}

		function writeChainBgmFade(value) {
		  try {
		    const raw = Number(value)
		    const ms = Number.isFinite(raw) && raw > 0 && raw <= 10 ? raw * 1000 : raw
		    const safe = Math.min(BGM_FADE_MAX_MS, Math.max(BGM_FADE_MIN_MS, Number.isFinite(ms) ? ms : BGM_DEFAULT_FADE_MS))
		    window.localStorage.setItem(CHAIN_BGM_FADE_KEY, String(safe))
		  } catch (error) {
		    console.error('[dsh-550c-boot] 连播淡出时长写入失败', error)
		  }
		}

		function readChainBgmDuck() {
		  try {
		    return window.localStorage.getItem(CHAIN_BGM_DUCK_KEY) === 'off' ? 'off' : 'on'
		  } catch (error) {
		    return 'on'
		  }
		}

		function writeChainBgmDuck(value) {
		  try {
		    window.localStorage.setItem(CHAIN_BGM_DUCK_KEY, value === 'off' ? 'off' : 'on')
		  } catch (error) {
		    /* private mode */
		  }
		}

		/** base64 → Uint8Array。只在迁移老曲库时用。 */
		function base64ToBytes(text) {
		  const binary = window.atob(text)
		  const bytes = new Uint8Array(binary.length)
		  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
		  return bytes
		}

		/**
		 * 读单曲的 Blob：先查 IndexedDB，没有再回落到 localStorage 里的旧 base64。
		 *
		 * 回落是迁移的一部分而不是历史包袱：老用户升级后的第一次开机可能还没跑迁移
		 * （迁移在设置页打开时才触发），此时片头必须还能放出他选的那首歌。
		 *
		 * @returns Promise<Blob|null>
		 */
		async function readBgmBlob(id) {
		  const stored = await getBgmBlob(id)
		  if (stored instanceof Blob) return stored
		  let raw = null
		  try {
		    raw = window.localStorage.getItem('dsh-550c-boot:bgm:data:' + id)
		  } catch (error) {
		    return null
		  }
		  if (raw === null || raw === '') return null
		  try {
		    const bytes = base64ToBytes(raw)
		    const mime = readBgmIndex().find((item) => item.id === id)?.mime ?? 'audio/mpeg'
		    return new Blob([bytes], { type: mime })
		  } catch (error) {
		    console.error('[dsh-550c-boot] 旧曲目数据读不出来', error)
		    return null
		  }
		}

		/**
		 * 把 localStorage 里的老曲库搬进 IndexedDB。
		 *
		 * 幂等：已搬完的曲目在 IndexedDB 里已经有 Blob，migrateLegacyBgmLibrary 会跳过。
		 * 失败不抛 —— 存储是配菜，不能把设置页带下去。
		 */
		function migrateBgmLibrary() {
		  const ids = readBgmIndex().map((item) => item.id)
		  return migrateLegacyBgmLibrary(
		    ids,
		    base64ToBytes,
		    (bytes) => {
		      const first = readBgmIndex()[0]
		      return new Blob([bytes], { type: first?.mime ?? 'audio/mpeg' })
		    },
		  ).catch((error) => {
		    console.error('[dsh-550c-boot] 曲库迁移失败', error)
		    return { moved: 0, failed: 0 }
		  })
		}

		/** 秒 → m:ss。 */
		function formatBgmDuration(seconds) {
		  const total = Math.max(0, Math.round(Number(seconds) || 0))
		  const minutes = Math.floor(total / 60)
		  const rest = total % 60
		  return String(minutes) + ':' + (rest < 10 ? '0' : '') + String(rest)
		}

		/** 字节 → MB（一位小数）。 */
		function formatBgmSize(bytes) {
		  return (Math.max(0, Number(bytes) || 0) / 1024 / 1024).toFixed(1)
		}

		/**
		 * 真实解码验证：建一个 blob URL 让 <audio> 读一次 metadata。
		 *
		 * 能读出时长才算这个文件真的能被环境解出来 —— 光看魔数不够，
		 * 一个套着 WAV 头、内容却是垃圾的假文件在这一步会被拦下。
		 *
		 * @returns 时长（秒），解不出来时是 null
		 */
		function probeBgmDuration(bytes, mime) {
		  return new Promise((resolve) => {
		    let url = null
		    try {
		      url = URL.createObjectURL(new Blob([bytes], { type: mime }))
		    } catch (error) {
		      console.error('[dsh-550c-boot] 音频 blob 建不出来', error)
		      resolve(null)
		      return
		    }
		    const audio = document.createElement('audio')
		    let settled = false
		    const finish = (value) => {
		      if (settled) return
		      settled = true
		      window.clearTimeout(timer)
		      try {
		        URL.revokeObjectURL(url)
		      } catch (error) {
		        /* 已经释放过 */
		      }
		      resolve(value)
		    }
		    // 兜底：有些环境既不报 error 也不报 metadata，别让导入界面一直转。
		    const timer = window.setTimeout(() => finish(null), 8000)
		    audio.preload = 'metadata'
		    audio.addEventListener('loadedmetadata', () => {
		      const duration = Number(audio.duration)
		      finish(Number.isFinite(duration) && duration > 0 ? duration : null)
		    })
		    audio.addEventListener('error', () => finish(null))
		    audio.src = url
		  })
		}

		/**
		 * 导入一个本地音频文件。
		 *
		 * 三道关，顺序固定：
		 *   ① 魔数嗅探 —— 不信扩展名，也不信 file.type
		 *   ② canPlayType —— 环境根本解不了这个格式就别装进来
		 *   ③ 真实解码 —— blob 交给 <audio> 读一次 metadata，能读出时长才算数
		 *
		 * @returns {ok: boolean, text: string}
		 */
		async function importBgmFile(file) {
		  const size = Number(file && file.size) || 0
		  if (size > BGM_SINGLE_MAX_BYTES) {
		    return {
		      ok: false,
		      text: '文件 ' + formatBgmSize(size) + ' MB，超出 ' + String(BGM_SINGLE_MAX_BYTES / 1024 / 1024) + ' MB 上限。',
		    }
		  }
		  const index = readBgmIndex()
		  const used = index.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0)
		  if (used + size > BGM_TOTAL_MAX_BYTES) {
		    return { ok: false, text: '曲库已满，请先删除一首。' }
		  }
		  let bytes = null
		  try {
		    bytes = new Uint8Array(await file.arrayBuffer())
		  } catch (error) {
		    console.error('[dsh-550c-boot] 文件读不出来', error)
		    return { ok: false, text: '文件读不出来，请重试。' }
		  }
		  const mime = sniffAudioMime(bytes, bgmCanPlayType)
		  if (mime === null) {
		    return { ok: false, text: '无法识别音频格式，只支持 MP3 / WAV / OGG / FLAC / M4A。' }
		  }
		  const support = bgmCanPlayType(mime)
		  if (support === 'no' || support === '') {
		    // AIFF 是 Mac 录音的默认格式，撞上的人不少，单独说一句人话。
		    if (mime === 'audio/aiff') {
		      return { ok: false, text: 'AIFF 不受支持（Mac 录音默认格式），请转成 WAV 或 MP3。' }
		    }
		    const label = BGM_FORMAT_LABELS[mime] ?? mime
		    return { ok: false, text: '当前环境不支持 ' + label + ' 格式，请转成 MP3 / WAV / OGG。' }
		  }
		  const duration = await probeBgmDuration(bytes, mime)
		  if (duration === null) {
		    return { ok: false, text: '文件无法解码，换一个文件试试。' }
		  }
		  const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
		  const name = typeof file.name === 'string' && file.name !== '' ? file.name : '未命名'
		  // 直接存 Blob：没有 base64 膨胀，也不占 localStorage 配额。
		  // 先写音频再写索引；索引写失败就把刚写的 Blob 收掉，不留孤儿。
		  let blob = null
		  try {
		    blob = new Blob([bytes], { type: mime })
		  } catch (error) {
		    console.error('[dsh-550c-boot] 音频 blob 建不出来', error)
		    return { ok: false, text: '文件装不进内存，请换一个更小的文件。' }
		  }
		  const stored = await putBgmBlob(id, blob)
		  if (!stored) {
		    return { ok: false, text: '浏览器存储写不下了，请先删除一首再试。' }
		  }
		  const next = index.concat([{ id: id, name: name, mime: mime, bytes: size, duration: duration, createdAt: Date.now() }])
		  if (!writeBgmIndex(next)) {
		    await deleteBgmBlob(id)
		    return { ok: false, text: '曲库索引写不进去，请重试。' }
		  }
		  // 第一首曲子直接设为开机曲目：曲库里没有别的东西可播。
		  if (readBgmCurrent() === '') writeBgmCurrent(id)
		  return { ok: true, text: '已导入 ' + name + '（' + formatBgmDuration(duration) + '）。', id: id }
		}

		/* ── 播放器 ────────────────────────────────────────────────────────────── */

		/**
		 * 正在放的东西。开机配乐和设置页试听共用一套播放器，
		 * 所以它们天然互斥 —— 新的一个开播之前，旧的一定先停。
		 */
		const bgmPlayer = {
		  audio: null,
		  url: null,
		  context: null,
		  gain: null,
		  source: null,
		  kind: null,
		  trackId: null,
		  baseVolume: 0,
		  fading: false,
		  ducked: false,
		  hiddenPaused: false,
		  fadeTimer: null,
		  levelTimer: null,
		  duckReleaseTimer: null,
		  handoffTimer: null,
		}

		/** 播放状态变化的订阅者（设置页靠它把「试听」按钮切成「停止」）。 */
		const bgmListeners = new Set()
		/** 曲库索引变化的订阅者（550C 页签与 UEG 页签共用同一本机曲库，一边导入/改名/删歌另一边实时同步）。 */
		const bgmLibraryListeners = new Set()

		function notifyBgm() {
		  for (const listener of bgmListeners) {
		    try {
		      listener()
		    } catch (error) {
		      console.error('[dsh-550c-boot] 播放状态回调出错', error)
		    }
		  }
		}

		function notifyBgmLibrary() {
		  for (const listener of bgmLibraryListeners) {
		    try {
		      listener()
		    } catch (error) {
		      console.error('[dsh-550c-boot] 曲库同步回调出错', error)
		    }
		  }
		}

		/** 当前正在试听的曲目 id（不在试听时是 null）。 */
		function readPreviewTrackId() {
		  return bgmPlayer.kind === 'preview' ? bgmPlayer.trackId : null
		}

		/**
		 * 把音轨接进 AudioContext 的增益节点。
		 *
		 * 只有 context 真的在跑（state 是 running）才接：接上的那一刻元素的声音
		 * 就被重定向进图里，context 若是挂起状态，声音会直接消失。
		 * 没有可用 context 时退回 element.volume。
		 */
		function attachBgmGain(audio, volume) {
		  const Ctor = window.AudioContext ?? window.webkitAudioContext
		  if (typeof Ctor !== 'function') return null
		  let context = null
		  try {
		    context = new Ctor()
		  } catch (error) {
		    console.error('[dsh-550c-boot] AudioContext 建不出来，退回 element.volume', error)
		    return null
		  }
		  if (context.state !== 'running') {
		    // context 挂起时不能接增益图（接上的那一刻元素的声音就被重定向进图里，
		    // 挂起的图等于把声音吞了）。但它已经开着了，不关掉就是白占一个 context
		    // ——浏览器给每个页面的 AudioContext 数量是有上限的。
		    try {
		      context.close()
		    } catch (error) {
		      /* 关不掉就算了，它没接上任何东西 */
		    }
		    return null
		  }
		  try {
		    const source = context.createMediaElementSource(audio)
		    const gain = context.createGain()
		    gain.gain.value = volume
		    source.connect(gain)
		    gain.connect(context.destination)
		    bgmPlayer.context = context
		    bgmPlayer.source = source
		    bgmPlayer.gain = gain
		    return gain
		  } catch (error) {
		    console.error('[dsh-550c-boot] 音频图接不上，退回 element.volume', error)
		    return null
		  }
		}

		/**
		 * 把音量线性拉到 target，耗时 ms。
		 *
		 * 有增益节点就走 linearRampToValueAtTime（采样点之间是连续的，没有爆音）；
		 * 没有就退回 element.volume，按 40ms 一档慢慢降 —— 效果糙一点，但不会硬切。
		 */
		function rampBgmLevel(target, ms) {
		  const audio = bgmPlayer.audio
		  if (audio === null) return
		  if (bgmPlayer.gain !== null && bgmPlayer.context !== null) {
		    try {
		      const now = bgmPlayer.context.currentTime
		      const gain = bgmPlayer.gain.gain
		      gain.cancelScheduledValues(now)
		      gain.setValueAtTime(gain.value, now)
		      gain.linearRampToValueAtTime(target, now + ms / 1000)
		      return
		    } catch (error) {
		      /* context 已经没了，落到下面的 element 兜底 */
		    }
		  }
		  if (bgmPlayer.levelTimer !== null) window.clearTimeout(bgmPlayer.levelTimer)
		  const from = audio.volume
		  const started = Date.now()
		  const step = () => {
		    const ratio = ms <= 0 ? 1 : Math.min(1, (Date.now() - started) / ms)
		    audio.volume = Math.max(0, from + (target - from) * ratio)
		    if (ratio < 1) {
		      bgmPlayer.levelTimer = window.setTimeout(step, 40)
		    } else {
		      bgmPlayer.levelTimer = null
		    }
		  }
		  step()
		}

		/** 放一首曲子。kind 是 'boot'（550C 片头）、'ueg'（UEG 授权）或 'preview'（设置页试听）。 */
		function playBgmTrack(track, blob, kind, options) {
		  const opts = options || {}
		  // 任何新曲开播前必须强制清掉旧曲（含正在淡出的旧曲），从物理上杜绝双音轨叠播。
		  stopBgmImmediate()
		  let url = null
		  try {
		    url = URL.createObjectURL(blob)
		  } catch (error) {
		    console.error('[dsh-550c-boot] 音频 blob 建不出来', error)
		    return
		  }
		  const audio = document.createElement('audio')
		  audio.preload = 'auto'
		  // 只播一遍，绝不循环。
		  audio.loop = false
		  const baseVolume = typeof opts.volume === 'number' ? Math.min(1, Math.max(0, opts.volume)) : readBgmVolume()
		  const duckOn = kind === 'chain' ? readChainBgmDuck() === 'on' : readUegBgmDuck() === 'on'
		  const initialDuck = (kind === 'ueg' || kind === 'chain') && uegVoiceSpeaking && duckOn
		  const targetVolume = initialDuck ? baseVolume * UEG_BGM_DUCK_FACTOR : baseVolume
		  const fadeInMs = typeof opts.fadeInMs === 'number' && opts.fadeInMs > 0 ? opts.fadeInMs : 0
		  const startVolume = fadeInMs > 0 ? Math.min(targetVolume, 0.001) : targetVolume
		  audio.volume = startVolume
		  const gain = attachBgmGain(audio, startVolume)
		  if (gain !== null) audio.volume = 1
		  // 接增益图必须在给 src 之前：createMediaElementSource 之后元素的声音
		  // 就被重定向进图里了，顺序反了会丢头一段。
		  audio.src = url
		  bgmPlayer.audio = audio
		  bgmPlayer.url = url
		  bgmPlayer.kind = kind
		  bgmPlayer.trackId = track.id
		  bgmPlayer.baseVolume = baseVolume
		  bgmPlayer.ducked = initialDuck
		  bgmPlayer.hiddenPaused = false
		  audio.addEventListener('ended', () => {
		    if (bgmPlayer.audio !== audio) return
		    // 曲子先播完：短淡一下再停，直接切会爆音。
		    fadeBgm(BGM_END_FADE_MS)
		  })
		  audio.addEventListener('error', () => {
		    if (bgmPlayer.audio !== audio) return
		    console.error('[dsh-550c-boot] 音频播放出错', audio.error)
		    stopBgm()
		  })
		  const startPlayback = () => {
		    if (bgmPlayer.audio !== audio) return
		    let started = null
		    try {
		      started = audio.play()
		    } catch (error) {
		      console.error('[dsh-550c-boot] 音频起不来', error)
		      stopBgm()
		      return
		    }
		    if (fadeInMs > 0) {
		      const dest = bgmPlayer.ducked ? bgmPlayer.baseVolume * UEG_BGM_DUCK_FACTOR : bgmPlayer.baseVolume
		      rampBgmLevel(dest, fadeInMs)
		    }
		    if (started !== undefined && typeof started.catch === 'function') {
		      started.catch((error) => {
		        if (bgmPlayer.audio !== audio) return
		        // UEG / 连播遇浏览器自动播放拦截（NotAllowedError）：挂起等待用户首次点击再补播，不报错。
		        if ((kind === 'ueg' || kind === 'chain') && error && error.name === 'NotAllowedError' && typeof opts.onBlocked === 'function') {
		          opts.onBlocked(startPlayback)
		          return
		        }
		        console.error('[dsh-550c-boot] 音频自动播放被拒绝', error)
		        stopBgm()
		      })
		    }
		  }
		  startPlayback()
		  notifyBgm()
		}

		/** 淡出到 0 然后停下。 */
		function fadeBgm(ms) {
		  if (bgmPlayer.audio === null) return
		  // 已经在淡出：不要重开一条斜坡（否则收口/拆除阶段会把正在跑的淡出打断重来）✗
		  if (bgmPlayer.fading === true) return
		  bgmPlayer.fading = true

		  if (bgmPlayer.fadeTimer !== null) window.clearTimeout(bgmPlayer.fadeTimer)
		  const duration = Math.max(0, ms)
		  rampBgmLevel(0, duration)
		  // 双保险：GainNode 可能因为 AudioContext 挂起/没连上而根本不生效，
		  // 那种情况下声音会在 duration 结束后被 stopBgm 硬切 —— 听感就是"戛然而止" ✗
		  // 所以这里同时把【元素音量】也按同样的时长降下来，两条任一生效都能听见淡出 ✓
		  const audio = bgmPlayer.audio
		  if (bgmPlayer.levelTimer !== null) window.clearTimeout(bgmPlayer.levelTimer)
		  const from = audio.volume
		  const started = Date.now()
		  const step = () => {
		    const ratio = duration <= 0 ? 1 : Math.min(1, (Date.now() - started) / duration)
		    audio.volume = Math.max(0, from * (1 - ratio))
		    if (ratio < 1) { bgmPlayer.levelTimer = window.setTimeout(step, 40) } else { bgmPlayer.levelTimer = null }
		  }
		  step()
		  bgmPlayer.fadeTimer = window.setTimeout(() => {
		    bgmPlayer.fadeTimer = null
		    bgmPlayer.fading = false
		    stopBgmNow()
		  }, duration + 180)
		}

		/** 停：先淡出再真正停。同时递增代次，作废任何在途的 IndexedDB 异步读盘。 */
		function stopBgm() {
		  bgmPlayEpoch += 1
		  pendingBootFade = null
		  if (bootFadeTimer !== null) {
		    window.clearTimeout(bootFadeTimer)
		    bootFadeTimer = null
		  }
		  if (bgmPlayer.audio === null) { stopBgmNow(); return }
		  fadeBgm(Math.max(120, readBgmFade()))
		}
		/** 强制立刻停：无视 fading，专供新曲接管或插件卸载时彻底清场。 */
		function stopBgmImmediate() {
		  bgmPlayer.fading = false
		  stopBgmNow()
		}

		/** 立刻停：暂停、释放 blob URL、断开增益图。 */
		function stopBgmNow() {
		  // 淡出还在跑：不要抢停（桌面端拆除脚手架时会调到这里，
		  // 一停就是"淡到一半突然没了"，正是用户听到的那一帧）✗
		  if (bgmPlayer.fading === true) return
		  bgmPlayer.fading = false
		  bgmPlayer.ducked = false
		  bgmPlayer.hiddenPaused = false
		  chainBgmActiveEpoch = 0
		  chainHandedToUeg = false
		  if (bgmPlayer.fadeTimer !== null) {
		    window.clearTimeout(bgmPlayer.fadeTimer)
		    bgmPlayer.fadeTimer = null
		  }
		  if (bgmPlayer.levelTimer !== null) {
		    window.clearTimeout(bgmPlayer.levelTimer)
		    bgmPlayer.levelTimer = null
		  }
		  if (bgmPlayer.duckReleaseTimer !== null) {
		    window.clearTimeout(bgmPlayer.duckReleaseTimer)
		    bgmPlayer.duckReleaseTimer = null
		  }
		  if (bgmPlayer.handoffTimer !== null) {
		    window.clearTimeout(bgmPlayer.handoffTimer)
		    bgmPlayer.handoffTimer = null
		  }
		  const audio = bgmPlayer.audio
		  const ctx = bgmPlayer.context
		  // 先把状态清掉再动元素：load() 会抛一个 error 事件，
		  // 那时如果还认得这个 audio，处理器会再停一次。
		  bgmPlayer.audio = null
		  bgmPlayer.gain = null
		  bgmPlayer.source = null
		  bgmPlayer.context = null
		  bgmPlayer.kind = null
		  bgmPlayer.trackId = null
		  bgmPlayer.baseVolume = 0
		  if (audio !== null) {
		    try {
		      audio.pause()
		      audio.removeAttribute('src')
		      audio.load()
		    } catch (error) {
		      /* 元素已经不在了 */
		    }
		  }
		  if (ctx !== null) {
		    try {
		      ctx.close()
		    } catch (error) {
		      /* 已经关了 */
		    }
		  }
		  if (bgmPlayer.url !== null) {
		    try {
		      URL.revokeObjectURL(bgmPlayer.url)
		    } catch (error) {
		      /* 已经释放过 */
		    }
		    bgmPlayer.url = null
		  }
		  notifyBgm()
		}

		/**
		 * 单调递增的播放代次：IndexedDB 读 Blob 是异步的，每次发起新播放 / 淡出 / 停止
		 * 都推进代次，旧请求回调醒来发现代次不对就立刻退场 —— 绝不漏音、绝不抢播。
		 */
		let bgmPlayEpoch = 0
		/** 在途的开机淡出排程：scheduleBootFade 早于 Blob 读完时暂存，起播瞬间立刻补挂。 */
		let pendingBootFade = null
		/** 当前处于连播模式全程配乐的代次号（>0 时不按 550C 片头时长提前截断，由 UEG 接管收尾）。 */
		let chainBgmActiveEpoch = 0
		/** 连播音频是否已移交给 UEG 接管（供 2 秒交接兜底计时器判断是否超时）。 */
		let chainHandedToUeg = false

		/** 当前是否处于「550C → UEG 连播」设置组合。 */
		function isChainBootScenario() {
		  try {
		    if (typeof readLoginScreen !== 'function' || readLoginScreen() !== 'ueg') return false
		    if (typeof readLoginChain !== 'function' || readLoginChain() !== 'on') return false
		    return true
		  } catch (error) {
		    return false
		  }
		}

		/** 当前生效的连播模式背景曲目。 */
		function currentChainBgmTrack() {
		  const id = readChainBgmCurrent()
		  if (id === '') return null
		  const found = readBgmIndex().find((item) => item.id === id)
		  return found === undefined ? null : found
		}

		/** 是否启用了连播模式专属配乐（设置页单独预览 550C 时绝不抢用连播音轨）。 */
		function shouldUseChainBgm(isPreview) {
		  if (isPreview === true) return false
		  if (!isChainBootScenario()) return false
		  return readChainBgmEnabled() && currentChainBgmTrack() !== null
		}

		/** UEG 独占开场（未开连播）时自带独立声景与配音，开机音乐自动让位避免撞声。 */
		function isUegLoginScreen() {
		  try {
		    if (typeof readLoginScreen !== 'function' || readLoginScreen() !== 'ueg') return false
		    if (typeof readLoginChain === 'function' && readLoginChain() === 'on') return false
		    return true
		  } catch (error) {
		    return false
		  }
		}

		/**
		 * 开机配乐：片头一开始就放。
		 *   · 若当前是真实连播启动且开启了「连播背景音乐」→ 播连播专属音轨（kind = 'chain'），
		 *     全程贯通 550C → UEG，不按 550C 片头时长提前淡出，由 UEG 接管人声闪避与片尾收尾。
		 *   · 否则按 550C 自己的开机音乐播放，片头结束由 finish() 收。
		 *
		 * 整个函数吞掉自己的异常：音乐是配菜，片头是主菜 ——
		 * 配菜出问题绝不能把主菜带下去。
		 */
		function startBootMusic(isPreview) {
		  try {
		    if (isUegLoginScreen()) return
		    const useChain = shouldUseChainBgm(isPreview)
		    if (!useChain && !readBgmEnabled()) return
		    const track = useChain ? currentChainBgmTrack() : currentBgmTrack()
		    if (track === null) return
		    const epoch = ++bgmPlayEpoch
		    pendingBootFade = null
		    chainBgmActiveEpoch = useChain ? epoch : 0
		    chainHandedToUeg = false
		    // 读 Blob 是异步的；片头不等音乐，但也不能因为「还没读出来」就永远静默。
		    readBgmBlob(track.id).then((blob) => {
		      // 读回来时片头可能已收口/跳过/被新请求顶掉：
		      // 普通 boot 只要 liveOverlay.finished 就不再漏音；
		      // 连播专属音轨若正从 550C 切往 UEG（非 bypassed 且非 teardown），仍允许平稳起播。
		      const bootClosed = liveOverlay === null || liveOverlay.finished === true
		      const chainStillAlive =
		        useChain &&
		        !pluginTornDown &&
		        !(liveOverlay !== null && liveOverlay.exitReason === 'bypassed') &&
		        (chainHandedToUeg || liveOverlay !== null)
		      if (
		        epoch !== bgmPlayEpoch ||
		        blob === null ||
		        pluginTornDown ||
		        (useChain ? !chainStillAlive : bootClosed)
		      ) {
		        if (chainBgmActiveEpoch === epoch) chainBgmActiveEpoch = 0
		        return
		      }
		      try {
		        if (useChain) {
		          playBgmTrack(track, blob, 'chain', {
		            volume: readChainBgmVolume(),
		            onBlocked: (retry) => {
		              pendingUegMusicRetry = { epoch: epoch, retry: retry, until: performance.now() + 8000 }
		            },
		          })
		          return
		        }
		        playBgmTrack(track, blob, 'boot')
		        // scheduleBootFade 往往在 Blob 读完前就已同步调用；这里按已流逝时长补挂定时淡出。
		        if (pendingBootFade !== null && pendingBootFade.epoch === epoch) {
		          const elapsed = Math.max(0, performance.now() - pendingBootFade.startedAt)
		          const remaining = Math.max(0, pendingBootFade.totalMs - elapsed)
		          pendingBootFade = null
		          scheduleBootFade(remaining)
		        }
		      } catch (error) {
		        console.error('[dsh-550c-boot] 开机音乐起不来', error)
		      }
		    })
		  } catch (error) {
		    console.error('[dsh-550c-boot] 开机音乐起不来', error)
		  }
		}

		/** 当前生效的 UEG 背景曲目。 */
		function currentUegBgmTrack() {
		  const id = readUegBgmCurrent()
		  if (id === '') return null
		  const found = readBgmIndex().find((item) => item.id === id)
		  return found === undefined ? null : found
		}

		/** UEG 人声是否正在播报（父页通过 iframe postMessage 同步）。 */
		let uegVoiceSpeaking = false
		/** 浏览器拦截自动播放时挂起的 UEG 音乐补播句柄。 */
		let pendingUegMusicRetry = null

		/**
		 * 550C → UEG 连播接力判断：
		 *   ① 正在播放（或读取中）连播专属自定义音轨（kind = 'chain'）→ 必须无缝延续到 UEG；
		 *   ② 或者 550C 与 UEG 各自选了同一首歌 → 平滑滑向 UEG 音量无缝接管。
		 */
		function canHandoffBootToUegMusic() {
		  try {
		    if (bgmPlayer.audio !== null && bgmPlayer.kind === 'chain' && !bgmPlayer.audio.ended) return true
		    if (chainBgmActiveEpoch > 0 && chainBgmActiveEpoch === bgmPlayEpoch) return true
		    if (!readUegBgmEnabled()) return false
		    if (bgmPlayer.audio === null || bgmPlayer.kind !== 'boot' || bgmPlayer.audio.ended) return false
		    const uegTrack = currentUegBgmTrack()
		    return uegTrack !== null && bgmPlayer.trackId === uegTrack.id
		  } catch (error) {
		    return false
		  }
		}

		function handoffBootMusicToUeg() {
		  try {
		    if (bootFadeTimer !== null) {
		      window.clearTimeout(bootFadeTimer)
		      bootFadeTimer = null
		    }
		    pendingBootFade = null
		    const isChainTrack =
		      bgmPlayer.kind === 'chain' || (chainBgmActiveEpoch > 0 && chainBgmActiveEpoch === bgmPlayEpoch)
		    if (isChainTrack) {
		      if (bgmPlayer.handoffTimer !== null) window.clearTimeout(bgmPlayer.handoffTimer)
		      // 兜底：若 UEG 因任何异常未能接管，2 秒后自动淡出，绝不永久空放。
		      bgmPlayer.handoffTimer = window.setTimeout(() => {
		        bgmPlayer.handoffTimer = null
		        if (bgmPlayer.kind === 'chain' && !chainHandedToUeg) fadeBgm(readChainBgmFade())
		      }, 2000)
		      return
		    }
		    if (bgmPlayer.audio === null) return
		    const dest = readUegBgmVolume()
		    bgmPlayer.baseVolume = dest
		    rampBgmLevel(dest, 420)
		    if (bgmPlayer.handoffTimer !== null) window.clearTimeout(bgmPlayer.handoffTimer)
		    // 兜底：若 UEG 因任何异常未能接管，2 秒后自动淡出，绝不永久空放。
		    bgmPlayer.handoffTimer = window.setTimeout(() => {
		      bgmPlayer.handoffTimer = null
		      if (bgmPlayer.kind === 'boot') fadeBgm(readBgmFade())
		    }, 2000)
		  } catch (error) {
		    console.error('[dsh-550c-boot] 连播音乐接力失败', error)
		  }
		}

		/**
		 * UEG 背景音乐启动：
		 *   ① 若刚从 550C 连播切入且正在播/加载「连播专属音频」→ 无缝接管（取消兜底定时器并接上人声闪避）；
		 *   ② 若刚从 550C 连播切入且同曲正在播 → 取消淡出、无缝接管为 'ueg' 声道；
		 *   ③ 若 UEG 关了背景音乐 → 顺手把连播残留的 550C 音乐短淡收掉，绝不撞 UEG 语音；
		 *   ④ 否则异步读 IndexedDB Blob，用代次锁防漏音，并以淡入 + 语音闪避平稳起播。
		 */
		function startUegMusic() {
		  try {
		    uegVoiceSpeaking = false
		    pendingUegMusicRetry = null
		    if (pluginTornDown) return
		    // 连播专属音轨（已起播或在途读取中）：原音轨不断，由 UEG 接管人声闪避与收尾淡出。
		    if (bgmPlayer.audio !== null && bgmPlayer.kind === 'chain' && !bgmPlayer.audio.ended) {
		      chainHandedToUeg = true
		      if (bgmPlayer.handoffTimer !== null) {
		        window.clearTimeout(bgmPlayer.handoffTimer)
		        bgmPlayer.handoffTimer = null
		      }
		      if (bgmPlayer.fadeTimer !== null) {
		        window.clearTimeout(bgmPlayer.fadeTimer)
		        bgmPlayer.fadeTimer = null
		      }
		      if (bootFadeTimer !== null) {
		        window.clearTimeout(bootFadeTimer)
		        bootFadeTimer = null
		      }
		      bgmPlayer.fading = false
		      bgmPlayer.baseVolume = readChainBgmVolume()
		      const duckChain = uegVoiceSpeaking && readChainBgmDuck() === 'on'
		      bgmPlayer.ducked = duckChain
		      rampBgmLevel(duckChain ? bgmPlayer.baseVolume * UEG_BGM_DUCK_FACTOR : bgmPlayer.baseVolume, 220)
		      notifyBgm()
		      return
		    }
		    if (chainBgmActiveEpoch > 0 && chainBgmActiveEpoch === bgmPlayEpoch) {
		      chainHandedToUeg = true
		      if (bgmPlayer.handoffTimer !== null) {
		        window.clearTimeout(bgmPlayer.handoffTimer)
		        bgmPlayer.handoffTimer = null
		      }
		      return
		    }
		    if (!readUegBgmEnabled()) {
		      if (bgmPlayer.kind === 'boot' && bgmPlayer.audio !== null) fadeBgm(320)
		      return
		    }
		    const track = currentUegBgmTrack()
		    if (track === null) {
		      if (bgmPlayer.kind === 'boot' && bgmPlayer.audio !== null) fadeBgm(320)
		      return
		    }
		    if (bgmPlayer.audio !== null && bgmPlayer.kind === 'boot' && bgmPlayer.trackId === track.id && !bgmPlayer.audio.ended) {
		      if (bgmPlayer.handoffTimer !== null) {
		        window.clearTimeout(bgmPlayer.handoffTimer)
		        bgmPlayer.handoffTimer = null
		      }
		      if (bgmPlayer.fadeTimer !== null) {
		        window.clearTimeout(bgmPlayer.fadeTimer)
		        bgmPlayer.fadeTimer = null
		      }
		      if (bootFadeTimer !== null) {
		        window.clearTimeout(bootFadeTimer)
		        bootFadeTimer = null
		      }
		      bgmPlayer.fading = false
		      bgmPlayer.kind = 'ueg'
		      bgmPlayer.baseVolume = readUegBgmVolume()
		      const want = uegVoiceSpeaking && readUegBgmDuck() === 'on'
		        ? bgmPlayer.baseVolume * UEG_BGM_DUCK_FACTOR
		        : bgmPlayer.baseVolume
		      bgmPlayer.ducked = uegVoiceSpeaking && readUegBgmDuck() === 'on'
		      rampBgmLevel(want, 260)
		      notifyBgm()
		      return
		    }
		    // 不同曲或独立进入 UEG：停掉试听/550C 残留，递增代次后读盘起播。
		    const epoch = ++bgmPlayEpoch
		    pendingBootFade = null
		    if (bootFadeTimer !== null) {
		      window.clearTimeout(bootFadeTimer)
		      bootFadeTimer = null
		    }
		    if (bgmPlayer.audio !== null) fadeBgm(260)
		    readBgmBlob(track.id).then((blob) => {
		      if (
		        epoch !== bgmPlayEpoch ||
		        blob === null ||
		        pluginTornDown ||
		        (typeof liveLogin !== 'undefined' && liveLogin === null)
		      ) {
		        return
		      }
		      try {
		        playBgmTrack(track, blob, 'ueg', {
		          volume: readUegBgmVolume(),
		          fadeInMs: UEG_BGM_FADE_IN_MS,
		          onBlocked: (retry) => {
		            pendingUegMusicRetry = { epoch: epoch, retry: retry, until: performance.now() + 8000 }
		          },
		        })
		      } catch (error) {
		        console.error('[dsh-550c-boot] UEG 背景音乐起不来', error)
		      }
		    })
		  } catch (error) {
		    console.error('[dsh-550c-boot] UEG 背景音乐起不来', error)
		  }
		}

		/** 语音闪避（Ducking）：UEG 播报人声时把背景音乐（含连播专属音轨）平滑压到 25%，说完后延迟 120ms 回升。 */
		function duckUegMusic(speaking) {
		  try {
		    uegVoiceSpeaking = speaking === true
		    const activeKind = bgmPlayer.kind
		    if ((activeKind !== 'ueg' && activeKind !== 'chain') || bgmPlayer.audio === null || bgmPlayer.fading) return
		    const duckEnabled = activeKind === 'chain' ? readChainBgmDuck() === 'on' : readUegBgmDuck() === 'on'
		    if (!duckEnabled) return
		    if (bgmPlayer.duckReleaseTimer !== null) {
		      window.clearTimeout(bgmPlayer.duckReleaseTimer)
		      bgmPlayer.duckReleaseTimer = null
		    }
		    if (speaking) {
		      bgmPlayer.ducked = true
		      rampBgmLevel(bgmPlayer.baseVolume * UEG_BGM_DUCK_FACTOR, UEG_BGM_DUCK_DOWN_MS)
		      return
		    }
		    bgmPlayer.duckReleaseTimer = window.setTimeout(() => {
		      bgmPlayer.duckReleaseTimer = null
		      if ((bgmPlayer.kind !== 'ueg' && bgmPlayer.kind !== 'chain') || bgmPlayer.audio === null || bgmPlayer.fading || uegVoiceSpeaking) return
		      bgmPlayer.ducked = false
		      rampBgmLevel(bgmPlayer.baseVolume, UEG_BGM_DUCK_UP_MS)
		    }, UEG_BGM_DUCK_RELEASE_DELAY_MS)
		  } catch (error) {
		    /* 闪避失败不影响主流程 */
		  }
		}

		/** 用户点击/按键后，若之前 UEG / 连播背景音乐被自动播放策略拦截，立即补播。 */
		function resumePendingUegMusic() {
		  try {
		    if (pendingUegMusicRetry === null) return
		    const task = pendingUegMusicRetry
		    pendingUegMusicRetry = null
		    if (task.epoch !== bgmPlayEpoch || performance.now() > task.until) return
		    task.retry()
		  } catch (error) {
		    /* 静默跳过 */
		  }
		}

		/** 窗口切到后台时同步暂停 UEG / 连播背景音乐，避免画面停住但音乐独奏。 */
		function pauseUegMusicForHidden(hidden) {
		  try {
		    if ((bgmPlayer.kind !== 'ueg' && bgmPlayer.kind !== 'chain') || bgmPlayer.audio === null || bgmPlayer.fading) return
		    if (hidden) {
		      if (!bgmPlayer.audio.paused) {
		        bgmPlayer.hiddenPaused = true
		        bgmPlayer.audio.pause()
		      }
		      return
		    }
		    if (bgmPlayer.hiddenPaused) {
		      bgmPlayer.hiddenPaused = false
		      bgmPlayer.audio.play().catch(() => {})
		    }
		  } catch (error) {
		    /* 忽略 */
		  }
		}

		/** UEG 结束或跳过：平滑淡出并失效所有在途读取（兼容 UEG 独立配乐与连播专属音轨）。 */
		function fadeOutUegMusic(overrideMs) {
		  try {
		    uegVoiceSpeaking = false
		    pendingUegMusicRetry = null
		    bgmPlayEpoch += 1
		    chainBgmActiveEpoch = 0
		    chainHandedToUeg = false
		    if (bgmPlayer.duckReleaseTimer !== null) {
		      window.clearTimeout(bgmPlayer.duckReleaseTimer)
		      bgmPlayer.duckReleaseTimer = null
		    }
		    if ((bgmPlayer.kind !== 'ueg' && bgmPlayer.kind !== 'chain') || bgmPlayer.audio === null) return
		    const defaultFade = bgmPlayer.kind === 'chain' ? readChainBgmFade() : readUegBgmFade()
		    const ms = typeof overrideMs === 'number' ? overrideMs : defaultFade
		    fadeBgm(ms)
		  } catch (error) {
		    console.error('[dsh-550c-boot] UEG 背景音乐淡出失败', error)
		  }
		}

		/** 当前生效的曲目。 */
		function currentBgmTrack() {
		  const id = readBgmCurrent()
		  if (id === '') return null
		  const found = readBgmIndex().find((item) => item.id === id)
		  return found === undefined ? null : found
		}

		/**
		 * 片头结束：音乐开始淡出。
		 *
		 * 这条路径在 finish() 里，而 finish() 是片头唯一的收口 —— 它要是抛出去，
		 * 遮罩就永远退不掉了（用户会卡在一块黑屏前，连设置都进不去）。所以这里
		 * 同样吞掉自己的异常。
		 */
		function fadeOutBootMusic(overrideMs) {
		  try {
		    // 无论当前音频是否已从 IndexedDB 读出，先作废在途读盘并清掉排程定时器：
		    // 避免秒按 Esc 跳过后，几十毫秒后 Blob 读完反而冒出声音。
		    bgmPlayEpoch += 1
		    pendingBootFade = null
		    chainBgmActiveEpoch = 0
		    chainHandedToUeg = false
		    if (bootFadeTimer !== null) {
		      window.clearTimeout(bootFadeTimer)
		      bootFadeTimer = null
		    }
		    // 不再用 kind 做门禁：片头收口时不管当前是哪条路径起的，都要淡出，
		    // 否则一旦 kind 不是 'boot'，这里直接 return，音乐就被后续 stopBgm 硬切 ✗
		    if (bgmPlayer.audio === null) return
		    // 优先用设置里的淡出时长（用户可调 0.3–4 秒）；只有显式传参时才覆盖 ✓
		    const ms = typeof overrideMs === 'number' ? overrideMs : readBgmFade()
		    fadeBgm(ms)
		  } catch (error) {
		    console.error('[dsh-550c-boot] 开机音乐淡出失败', error)
		  }
		}
		/** 按片头总时长提前排好淡出：淡出正好收在画面结束后的余韵里 ✓ */
		let bootFadeTimer = null
		function scheduleBootFade(splashTotalMs) {
		  try {
		    if (bootFadeTimer !== null) window.clearTimeout(bootFadeTimer)
		    bootFadeTimer = null
		    // 连播专属音轨要全程贯通到 UEG 结束，绝不按 550C 片头时长提前截断。
		    if (bgmPlayer.kind === 'chain' || (chainBgmActiveEpoch > 0 && chainBgmActiveEpoch === bgmPlayEpoch)) return
		    const total = Number(splashTotalMs)
		    if (!Number.isFinite(total)) return
		    if (bgmPlayer.audio === null) {
		      // Blob 还在异步从 IndexedDB 读取中：记下代次与起点，起播时立刻补挂定时淡出。
		      if (bgmPlayEpoch > 0) {
		        pendingBootFade = { epoch: bgmPlayEpoch, startedAt: performance.now(), totalMs: total }
		      }
		      return
		    }
		    pendingBootFade = null
		    const fade = Math.max(BGM_FADE_MIN_MS, readBgmFade())
		    // 让淡出在【画面结束后约 2.5 秒】才收完，听感上更自然 ✓（见 BGM_TAIL_MS）
		    const delay = Math.max(0, total + BGM_TAIL_MS - fade)
		    bootFadeTimer = window.setTimeout(() => {
		      bootFadeTimer = null
		      fadeBgm(fade)
		    }, delay)
		  } catch (error) {
		    console.error('[dsh-550c-boot] 排程淡出失败', error)
		  }
		}

		/**
		 * 试听一首曲子（设置页用）。与开机配乐互斥：这里先把正在放的停掉。
		 *
		 * 返回值变成 Promise<boolean>：Blob 要从 IndexedDB 读，是异步的。
		 */
		async function previewBgm(track) {
		  stopBgm()
		  const epoch = ++bgmPlayEpoch
		  const blob = await readBgmBlob(track.id)
		  if (epoch !== bgmPlayEpoch || blob === null) return false
		  playBgmTrack(track, blob, 'preview')
		  return true
		}

		/** 停掉正在试听的曲子。 */
		function stopPreviewBgm() {
		  if (bgmPlayer.kind !== 'preview') return
		  stopBgm()
		}
		//#endregion

		//#region src/music-ui.js
		/**
		 * 开机 / UEG / 连播背景音乐设置页 UI（React 组件与样式）。
		 *
		 * 与 src/music.js 的职责分工：
		 *   src/music.js     纯音频引擎、存储读写、闪避与跨阶段无缝接力（零 React 依赖）
		 *   src/music-ui.js  设置页组件树（useMusicLibrary / MusicRow / UegMusicRow / ChainMusicRow）
		 *
		 * 依赖关系：由 scripts/build.mjs 紧接在 src/music.js 之后拼入同一模块作用域。
		 * 注意：不得出现反引号或模板插值符号。
		 */
		/**
		 * 把连续变化的值延迟写进存储（滑杆拖动时别每像素写一次）。
		 *
		 * 依赖数组只放 value：write 是模块级函数，换它没有意义 —— 这一点和原来的两段
		 * useEffect 完全一致，只是把重复的两份合成一份。
		 */
		function useDebouncedWrite(value, write) {
		  React.useEffect(() => {
		    const timer = window.setTimeout(() => write(value), 200)
		    return () => window.clearTimeout(timer)
		  }, [value])
		}

		/**
		 * 重命名后的新索引；名字为空 / 没变化 / 找不到 id 都返回 null（调用方据此不落盘）。
		 *
		 * 抽成纯函数的理由：这段判断是曲库唯一有点分支的地方，留在回调里只能靠手点验。
		 */
		function renameInIndex(index, id, name) {
		  const track = index.find((item) => item.id === id)
		  if (track === undefined || name === '' || name === track.name) return null
		  return index.map((item) => (item.id === id ? Object.assign({}, item, { name: name }) : item))
		}

		/* ── 设置页组件 ────────────────────────────────────────────────────────── */

		const MUSIC_STYLE_ID = 'dsh550c-boot-music-style'

		/** 开机音乐区块自己的样式表：跟随 DSH 的明暗主题，只用中性底 + 一处强调色。 */
		const MUSIC_CSS = [
		  '.dsh550c-music{display:flex;flex-direction:column;gap:10px;padding:12px 0 4px;min-width:0}',
		  '.dsh550c-music-controls{display:flex;align-items:center;gap:16px;flex-wrap:wrap;min-width:0}',
		  '.dsh550c-music-slider{display:flex;align-items:center;gap:8px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#666);white-space:nowrap}',
		  '.dsh550c-music-slider input[type=range]{width:120px;accent-color:var(--dsw-alias-brand-primary,#4d6bfe)}',
		  '.dsh550c-music-value{font-variant-numeric:tabular-nums;min-width:40px;text-align:right;color:var(--dsw-alias-label-primary,#191919)}',
		  '.dsh550c-music-list{display:flex;flex-direction:column;gap:8px;min-width:0}',
		  '.dsh550c-music-item{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35));border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0}',
		  '.dsh550c-music-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;min-width:0}',
		  '.dsh550c-music-name{font-size:13px;line-height:1.5;font-weight:600;color:var(--dsw-alias-label-primary,#191919);word-break:break-all;min-width:0}',
		  '.dsh550c-music-meta{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#666);white-space:nowrap;margin-left:auto}',
		  '.dsh550c-music-tag{font-size:11px;line-height:1.6;color:var(--dsw-alias-brand-primary,#4d6bfe);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35));border-radius:4px;padding:0 5px}',
		  '.dsh550c-music-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
		  '.dsh550c-music-empty{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#666)}',
		].join('\n')

		function ensureMusicStyle() {
		  if (document.getElementById(MUSIC_STYLE_ID) !== null) return
		  const style = document.createElement('style')
		  style.id = MUSIC_STYLE_ID
		  style.textContent = MUSIC_CSS
		  document.head.appendChild(style)
		}

		/** 文件选择框的 id 序号：同一个设置页可能同时挂着两份（通用页 + 550C 页）。 */
		let bgmFileSeq = 0

		/**
		 * 「开机音乐」区块的组件树。
		 *
		 * 这块原来是一个 295 行的函数：开关、导入、两个滑杆、曲库列表、每首曲目的
		 * 试听 / 重命名 / 删除、空库提示，全挤在一个闭包里 —— 改一处要顺着往下读两百行。
		 *
		 * 现在拆成六块，状态只留在外壳：
		 *
		 *   MusicRow         外壳：持有全部状态与副作用（存储去抖、播放状态订阅）
		 *   MusicToggle      开关（关闭 / 开启）
		 *   MusicTransport   导入按钮 + 音量 + 淡出
		 *   MusicLibrary     曲库容器（逐首下发）
		 *   MusicTrackItem   单首：试听 / 设为开机 / 重命名 / 删除
		 *   MusicEmptyHint   空库提示
		 *
		 * 规矩：子组件不读也不写 localStorage，一律由外壳通过 props 下发状态与回调。
		 * 以前"同一份状态被五处各自读一遍"，改一次要改五处 —— 别再退回去。
		 */
		/**
		 * 曲库的状态与写入口，一个自定义 hook。
		 *
		 * 为什么单独抽：这堆东西（9 个状态 / 4 个 effect / 9 个回调）跟渲染没有关系，
		 * 留在组件里只会让"外壳"重新长成两百行 —— 也就是这轮要消掉的那种结构。
		 * 抽出来之后，外壳只负责拼装，逻辑要单测也能单独喂。
		 */
		function useMusicLibrary(scope) {
		  const isUeg = scope === 'ueg'
		  const isChain = scope === 'chain'
		  const readEnabled = isChain ? readChainBgmEnabled : (isUeg ? readUegBgmEnabled : readBgmEnabled)
		  const writeEnabled = isChain ? writeChainBgmEnabled : (isUeg ? writeUegBgmEnabled : writeBgmEnabled)
		  const readCurrent = isChain ? readChainBgmCurrent : (isUeg ? readUegBgmCurrent : readBgmCurrent)
		  const writeCurrent = isChain ? writeChainBgmCurrent : (isUeg ? writeUegBgmCurrent : writeBgmCurrent)
		  const readVolume = isChain ? readChainBgmVolume : (isUeg ? readUegBgmVolume : readBgmVolume)
		  const writeVolume = isChain ? writeChainBgmVolume : (isUeg ? writeUegBgmVolume : writeBgmVolume)
		  const readFade = isChain ? readChainBgmFade : (isUeg ? readUegBgmFade : readBgmFade)
		  const writeFade = isChain ? writeChainBgmFade : (isUeg ? writeUegBgmFade : writeBgmFade)
		  const readDuck = isChain ? readChainBgmDuck : readUegBgmDuck
		  const writeDuck = isChain ? writeChainBgmDuck : writeUegBgmDuck

		  const [enabled, setEnabled] = React.useState(readEnabled)
		  const [volume, setVolume] = React.useState(readVolume)
		  const [fade, setFade] = React.useState(readFade)
		  const [duck, setDuck] = React.useState(readDuck)
		  const [index, setIndex] = React.useState(readBgmIndex)
		  const [current, setCurrent] = React.useState(readCurrent)
		  const [note, setNote] = React.useState(null)
		  const [editing, setEditing] = React.useState(null)
		  const [confirming, setConfirming] = React.useState(null)
		  const [previewing, setPreviewing] = React.useState(readPreviewTrackId)
		  const [fileId] = React.useState(() => 'dsh550c-bgm-file-' + String(++bgmFileSeq))

		  React.useEffect(() => {
		    ensureRowStyle()
		    ensureMusicStyle()
		  }, [])

		  // 老曲库搬进 IndexedDB：只在设置页打开时跑一次，幂等。
		  // 失败不提示（下次打开再试），成功也不提示（用户不需要知道存储层换了）。
		  React.useEffect(() => {
		    migrateBgmLibrary().then(() => {
		      // 搬完之后对一次账：IndexedDB 里有没有索引里已经没有的孤儿。
		      // 只读不删 —— 删除不可逆，宁可留一点垃圾也不误删用户的歌。
		      findOrphanBgmBlobs(readBgmIndex().map((item) => item.id)).then((orphans) => {
		        if (orphans.length === 0) return
		        console.info('[dsh-550c-boot] 发现 ' + String(orphans.length) + ' 首孤儿曲目，已保留未删')
		      })
		    })
		  }, [])

		  // 播放状态是模块里的，界面靠这个订阅跟着变（试听按钮在「试听 / 停止」之间切）。
		  React.useEffect(() => {
		    const listener = () => setPreviewing(readPreviewTrackId())
		    bgmListeners.add(listener)
		    return () => {
		      bgmListeners.delete(listener)
		    }
		  }, [])

		  // 550C 与 UEG 页签共享曲库：任一侧导入/改名/删歌后，另一侧立即刷新列表。
		  React.useEffect(() => {
		    const syncLib = () => {
		      setIndex(readBgmIndex())
		      setCurrent(readCurrent())
		    }
		    bgmLibraryListeners.add(syncLib)
		    return () => {
		      bgmLibraryListeners.delete(syncLib)
		    }
		  }, [])

		  // 滑杆是连续拖动的：写存储按 200ms 收一次，不然拖一次写几十次。
		  useDebouncedWrite(volume, writeVolume)
		  useDebouncedWrite(fade, writeFade)

		  /* ── 唯一的写入口：子组件只调这些，不碰存储 ───────────────────────── */

		  const toggleEnabled = (next) => {
		    writeEnabled(next)
		    setEnabled(next)
		  }

		  const toggleDuck = (next) => {
		    writeDuck(next)
		    setDuck(readDuck())
		  }

		  const pickFile = () => {
		    const input = document.getElementById(fileId)
		    if (input === null) return
		    input.click()
		  }

		  const onFilePicked = (event) => {
		    const input = event.target
		    const file = input.files && input.files[0]
		    // 选同一个文件不会再触发 change，先把值清空。
		    input.value = ''
		    if (!file) return
		    const wasEmpty = readBgmIndex().length === 0
		    const wasEnabled = readEnabled()
		    importBgmFile(file).then((result) => {
		      if (result.ok) {
		        if (isChain && result.id) writeChainBgmCurrent(result.id)
		        else if (isUeg && result.id) writeUegBgmCurrent(result.id)
		        if ((wasEmpty || isUeg || isChain) && !wasEnabled) {
		          writeEnabled(true)
		          setEnabled(true)
		          result.text = result.text + (
		            isChain
		              ? '已设为连播背景曲目并开启。'
		              : (isUeg ? '已设为 UEG 背景曲目并开启。' : '已设为开机曲目，开机音乐已打开。')
		          )
		        }
		        setIndex(readBgmIndex())
		        setCurrent(readCurrent())
		        notifyBgmLibrary()
		      }
		      setNote({ ok: result.ok, text: result.text })
		    })
		  }

		  const setCurrentTrack = (id) => {
		    writeCurrent(id)
		    setCurrent(id)
		    setNote({
		      ok: true,
		      text: isChain ? '已设为连播背景曲目。' : (isUeg ? '已设为 UEG 背景曲目。' : '已设为开机曲目。'),
		    })
		  }

		  const startRename = (id) => {
		    setConfirming(null)
		    setEditing(id)
		  }

		  const commitRename = (id, value) => {
		    const next = renameInIndex(readBgmIndex(), id, String(value ?? '').trim())
		    setEditing(null)
		    if (next !== null && writeBgmIndex(next)) {
		      setIndex(next)
		      notifyBgmLibrary()
		    }
		  }

		  const removeTrack = async (id) => {
		    const track = readBgmIndex().find((item) => item.id === id)
		    stopPreviewBgm()
		    // 索引先落盘，Blob 后删：反过来的话，索引写失败会留下悬空条目。
		    const next = readBgmIndex().filter((item) => item.id !== id)
		    writeBgmIndex(next)
		    if (readBgmCurrent() === id) writeBgmCurrent(next.length > 0 ? next[0].id : '')
		    try {
		      if (window.localStorage.getItem(UEG_BGM_CURRENT_KEY) === id) {
		        writeUegBgmCurrent(next.length > 0 ? next[0].id : '')
		      }
		      if (window.localStorage.getItem(CHAIN_BGM_CURRENT_KEY) === id) {
		        writeChainBgmCurrent(next.length > 0 ? next[0].id : '')
		      }
		    } catch (error) {
		      /* private mode */
		    }
		    try {
		      await deleteBgmBlob(id)
		    } catch (error) {
		      /* 删不掉最多留一点垃圾，不影响功能 */
		    }
		    setIndex(next)
		    setCurrent(readCurrent())
		    setConfirming(null)
		    notifyBgmLibrary()
		    setNote({ ok: true, text: '已删除' + (track === undefined ? '' : '「' + track.name + '」') + '。' })
		  }

		  const togglePreview = async (track) => {
		    if (previewing === track.id) {
		      stopPreviewBgm()
		      setPreviewing(null)
		      return
		    }
		    // 试听和开机配乐互斥：开新的之前先停旧的。
		    const started = await previewBgm(track)
		    if (!started) {
		      setNote({ ok: false, text: '这条曲目的音频数据读不出来，删掉重导一次。' })
		      return
		    }
		    setPreviewing(track.id)
		  }

		  const used = index.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0)

		  return {
		    enabled: enabled,
		    volume: volume,
		    fade: fade,
		    duck: duck,
		    index: index,
		    current: current,
		    note: note,
		    editing: editing,
		    confirming: confirming,
		    previewing: previewing,
		    fileId: fileId,
		    used: used,
		    setVolume: setVolume,
		    setFade: setFade,
		    toggleDuck: toggleDuck,
		    setConfirming: setConfirming,
		    toggleEnabled: toggleEnabled,
		    pickFile: pickFile,
		    onFilePicked: onFilePicked,
		    setCurrentTrack: setCurrentTrack,
		    startRename: startRename,
		    commitRename: commitRename,
		    removeTrack: removeTrack,
		    togglePreview: togglePreview,
		  }
		}

		function MusicRow() {
		  const music = useMusicLibrary()
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-music' },
		    React.createElement(MusicToggle, { enabled: music.enabled, onToggle: music.toggleEnabled }),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-note' },
		      '无需提前裁剪：完整档约 17 秒 · 简易档约 4 秒，完整音频可直接导入本机曲库（IndexedDB，上限 200 MB），超出片头部分自动渐弱淡出。',
		    ),
		    React.createElement(MusicTransport, {
		      fileId: music.fileId,
		      volume: music.volume,
		      fade: music.fade,
		      onPickFile: music.pickFile,
		      onFilePicked: music.onFilePicked,
		      onVolume: music.setVolume,
		      onFade: music.setFade,
		    }),
		    // 导入结果紧跟在操作行下面：反馈离动作越近越好，
		    // 隔着一行容量信息的话，导入失败时用户会先去找别的问题。
		    music.note === null
		      ? null
		      : React.createElement('div', { className: 'dsh550c-note ' + (music.note.ok ? 'up' : 'bad') }, music.note.text),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-note' },
		      '曲库已用 ' + formatBgmSize(music.used) + ' / ' + String(Math.round(BGM_TOTAL_MAX_BYTES / 1024 / 1024 * 10) / 10) + ' MB',
		    ),
		    music.index.length === 0
		      ? React.createElement(MusicEmptyHint)
		      : React.createElement(MusicLibrary, {
		          tracks: music.index,
		          current: music.current,
		          editing: music.editing,
		          confirming: music.confirming,
		          previewing: music.previewing,
		          onPreview: music.togglePreview,
		          onSetCurrent: music.setCurrentTrack,
		          onStartRename: music.startRename,
		          onCommitRename: music.commitRename,
		          onConfirm: music.setConfirming,
		          onRemove: music.removeTrack,
		        }),
		  )
		}

		/** 开关行：关闭 / 开启。 */
		function MusicToggle(props) {
		  const options = [
		    { value: false, label: '关闭' },
		    { value: true, label: '开启' },
		  ]
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-row' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-text' },
		      React.createElement('div', { className: 'dsh550c-row-title' }, '开机音乐'),
		      React.createElement('div', { className: 'dsh550c-row-desc' }, '片头播放时播放该音频，片头结束前渐弱淡出。音乐要比片头长 2 秒以上，否则会先播完。'),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-ctrl' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-seg' },
		        options.map((option) =>
		          React.createElement(
		            'button',
		            {
		              key: String(option.value),
		              type: 'button',
		              className: props.enabled === option.value ? 'on' : '',
		              onClick: () => props.onToggle(option.value),
		            },
		            option.label,
		          ),
		        ),
		      ),
		    ),
		  )
		}

		/** 操作行：导入按钮（+ 隐藏的文件框）、音量、淡出。 */
		function MusicTransport(props) {
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-row' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-music-controls' },
		      React.createElement('button', { type: 'button', className: 'dsh550c-preview', onClick: props.onPickFile }, '导入音频'),
		      React.createElement('input', {
		        type: 'file',
		        id: props.fileId,
		        accept: 'audio/*',
		        style: { display: 'none' },
		        onChange: props.onFilePicked,
		      }),
		      React.createElement(
		        'label',
		        { className: 'dsh550c-music-slider' },
		        '音量',
		        React.createElement('input', {
		          type: 'range',
		          min: 0,
		          max: 1,
		          step: 0.05,
		          value: props.volume,
		          onChange: (event) => props.onVolume(Number(event.target.value)),
		        }),
		        React.createElement('span', { className: 'dsh550c-music-value' }, Math.round(props.volume * 100) + '%'),
		      ),
		      React.createElement(
		        'label',
		        { className: 'dsh550c-music-slider' },
		        '淡出',
		        React.createElement('input', {
		          type: 'range',
		          min: BGM_FADE_MIN_MS,
		          max: BGM_FADE_MAX_MS,
		          step: 100,
		          value: props.fade,
		          onChange: (event) => props.onFade(Number(event.target.value)),
		        }),
		        React.createElement('span', { className: 'dsh550c-music-value' }, (props.fade / 1000).toFixed(1) + 's'),
		      ),
		    ),
		  )
		}

		/** 曲库容器：只管遍历，不持有状态。 */
		function MusicLibrary(props) {
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-music-list' },
		    props.tracks.map((track) =>
		      React.createElement(MusicTrackItem, {
		        key: track.id,
		        track: track,
		        isCurrent: props.current === track.id,
		        selectLabel: props.selectLabel || '设为开机',
		        isEditing: props.editing === track.id,
		        isConfirming: props.confirming === track.id,
		        isPreviewing: props.previewing === track.id,
		        onPreview: props.onPreview,
		        onSetCurrent: props.onSetCurrent,
		        onStartRename: props.onStartRename,
		        onCommitRename: props.onCommitRename,
		        onConfirm: props.onConfirm,
		        onRemove: props.onRemove,
		      }),
		    ),
		  )
		}

		/** 单首曲目：试听 / 设为当前 / 重命名（Enter 或失焦提交）/ 删除（二次确认）。 */
		function MusicTrackItem(props) {
		  const track = props.track
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-music-item' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-music-head' },
		      props.isEditing
		        ? React.createElement('input', {
		            className: 'dsh550c-input',
		            type: 'text',
		            defaultValue: track.name,
		            autoFocus: true,
		            onKeyDown: (event) => {
		              if (event.key === 'Enter') props.onCommitRename(track.id, event.target.value)
		            },
		            onBlur: (event) => props.onCommitRename(track.id, event.target.value),
		          })
		        : React.createElement('span', { className: 'dsh550c-music-name' }, track.name),
		      React.createElement(
		        'span',
		        { className: 'dsh550c-music-meta' },
		        formatBgmDuration(track.duration) + ' · ' + formatBgmSize(track.bytes) + ' MB',
		      ),
		      props.isCurrent ? React.createElement('span', { className: 'dsh550c-music-tag' }, '当前') : null,
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-music-acts' },
		      React.createElement(
		        'button',
		        { type: 'button', className: 'dsh550c-preview', onClick: () => props.onPreview(track) },
		        props.isPreviewing ? '停止' : '试听',
		      ),
		      props.isCurrent
		        ? null
		        : React.createElement(
		            'button',
		            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onSetCurrent(track.id) },
		            props.selectLabel || '设为开机',
		          ),
		      props.isEditing
		        ? null
		        : React.createElement(
		            'button',
		            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onStartRename(track.id) },
		            '重命名',
		          ),
		      props.isConfirming
		        ? React.createElement(
		            'button',
		            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onRemove(track.id) },
		            '确认删除？',
		          )
		        : React.createElement(
		            'button',
		            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onConfirm(track.id) },
		            '删除',
		          ),
		    ),
		  )
		}

		/** 空库提示。 */
		function MusicEmptyHint() {
		  return React.createElement('div', { className: 'dsh550c-music-empty' }, '曲库为空。点「导入音频」选一个本地音频文件。')
		}

		/** UEG 背景音乐区块：与 550C 共用本机 IndexedDB 曲库，但拥有独立开关 / 选曲 / 音量 / 淡出 / 语音闪避。 */
		function UegMusicRow() {
		  const music = useMusicLibrary('ueg')
		  const toggleOptions = [
		    { value: false, label: '关闭' },
		    { value: true, label: '开启' },
		  ]
		  const duckOptions = [
		    { value: 'on', label: '自动压低' },
		    { value: 'off', label: '保持原音量' },
		  ]
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-music' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, 'UEG 背景音乐'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, '与 550C 共享本地曲库，可独立选曲、调音量与淡出；与 550C 连播同曲时无缝衔接，不同曲自动切换。'),
		      ),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-ctrl' },
		        React.createElement(
		          'div',
		          { className: 'dsh550c-seg' },
		          toggleOptions.map((option) =>
		            React.createElement(
		              'button',
		              {
		                key: String(option.value),
		                type: 'button',
		                className: music.enabled === option.value ? 'on' : '',
		                onClick: () => music.toggleEnabled(option.value),
		              },
		              option.label,
		            ),
		          ),
		        ),
		      ),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, '人声闪避'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, 'UEG 语音播报时自动把背景音乐平滑压低至 25%，说完自动回升，防止与人声冲突。'),
		      ),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-ctrl' },
		        React.createElement(
		          'div',
		          { className: 'dsh550c-seg' },
		          duckOptions.map((option) =>
		            React.createElement(
		              'button',
		              {
		                key: option.value,
		                type: 'button',
		                className: music.duck === option.value ? 'on' : '',
		                onClick: () => music.toggleDuck(option.value),
		              },
		              option.label,
		            ),
		          ),
		        ),
		      ),
		    ),
		    React.createElement(MusicTransport, {
		      fileId: music.fileId,
		      volume: music.volume,
		      fade: music.fade,
		      onPickFile: music.pickFile,
		      onFilePicked: music.onFilePicked,
		      onVolume: music.setVolume,
		      onFade: music.setFade,
		    }),
		    music.note === null
		      ? null
		      : React.createElement('div', { className: 'dsh550c-note ' + (music.note.ok ? 'up' : 'bad') }, music.note.text),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-note' },
		      '共享曲库已用 ' + formatBgmSize(music.used) + ' / ' + String(Math.round(BGM_TOTAL_MAX_BYTES / 1024 / 1024 * 10) / 10) + ' MB',
		    ),
		    music.index.length === 0
		      ? React.createElement(MusicEmptyHint)
		      : React.createElement(MusicLibrary, {
		          tracks: music.index,
		          current: music.current,
		          selectLabel: '设为 UEG',
		          editing: music.editing,
		          confirming: music.confirming,
		          previewing: music.previewing,
		          onPreview: music.togglePreview,
		          onSetCurrent: music.setCurrentTrack,
		          onStartRename: music.startRename,
		          onCommitRename: music.commitRename,
		          onConfirm: music.setConfirming,
		          onRemove: music.removeTrack,
		        }),
		  )
		}

		/** 连播模式背景音乐区块：550C → UEG 连播全程一首贯通配乐，共享本机 IndexedDB 曲库。 */
		function ChainMusicRow() {
		  const music = useMusicLibrary('chain')
		  const [chainMode, setChainMode] = React.useState(() =>
		    typeof readLoginChain === 'function' ? readLoginChain() : 'off',
		  )
		  React.useEffect(() => {
		    const sync = () => {
		      if (typeof readLoginChain === 'function') setChainMode(readLoginChain())
		    }
		    window.addEventListener('dsh550c:boot-mode-changed', sync)
		    return () => window.removeEventListener('dsh550c:boot-mode-changed', sync)
		  }, [])
		  const toggleOptions = [
		    { value: false, label: '关闭' },
		    { value: true, label: '开启' },
		  ]
		  const duckOptions = [
		    { value: 'on', label: '自动压低' },
		    { value: 'off', label: '保持原音量' },
		  ]
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-music' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, '连播背景音乐'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, '开启「550C → UEG 连播」时从 550C 首帧一路贯通播到 UEG 收尾，优先于两段各自的背景音乐；关闭则沿用原各自配乐。'),
		      ),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-ctrl' },
		        React.createElement(
		          'div',
		          { className: 'dsh550c-seg' },
		          toggleOptions.map((option) =>
		            React.createElement(
		              'button',
		              {
		                key: String(option.value),
		                type: 'button',
		                className: music.enabled === option.value ? 'on' : '',
		                onClick: () => music.toggleEnabled(option.value),
		              },
		              option.label,
		            ),
		          ),
		        ),
		      ),
		    ),
		    chainMode !== 'on'
		      ? React.createElement(
		          'div',
		          { className: 'dsh550c-note' },
		          '当前衔接模式为「独立」；将上方「与 550C 片头衔接」切为「连播」后，启动时自动播放此处指定的连播音轨。',
		        )
		      : null,
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, '连播人声闪避'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, '连播进入 UEG 语音播报时自动将背景音乐平滑压低至 25%，说完自动回升。'),
		      ),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-ctrl' },
		        React.createElement(
		          'div',
		          { className: 'dsh550c-seg' },
		          duckOptions.map((option) =>
		            React.createElement(
		              'button',
		              {
		                key: option.value,
		                type: 'button',
		                className: music.duck === option.value ? 'on' : '',
		                onClick: () => music.toggleDuck(option.value),
		              },
		              option.label,
		            ),
		          ),
		        ),
		      ),
		    ),
		    React.createElement(MusicTransport, {
		      fileId: music.fileId,
		      volume: music.volume,
		      fade: music.fade,
		      onPickFile: music.pickFile,
		      onFilePicked: music.onFilePicked,
		      onVolume: music.setVolume,
		      onFade: music.setFade,
		    }),
		    music.note === null
		      ? null
		      : React.createElement('div', { className: 'dsh550c-note ' + (music.note.ok ? 'up' : 'bad') }, music.note.text),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-note' },
		      '共享曲库已用 ' + formatBgmSize(music.used) + ' / ' + String(Math.round(BGM_TOTAL_MAX_BYTES / 1024 / 1024 * 10) / 10) + ' MB',
		    ),
		    music.index.length === 0
		      ? React.createElement(MusicEmptyHint)
		      : React.createElement(MusicLibrary, {
		          tracks: music.index,
		          current: music.current,
		          selectLabel: '设为连播',
		          editing: music.editing,
		          confirming: music.confirming,
		          previewing: music.previewing,
		          onPreview: music.togglePreview,
		          onSetCurrent: music.setCurrentTrack,
		          onStartRename: music.startRename,
		          onCommitRename: music.commitRename,
		          onConfirm: music.setConfirming,
		          onRemove: music.removeTrack,
		        }),
		  )
		}
		//#endregion

		//#region src/login-css.js
		/**
		 * 「550C」设置行用到的样式表（在 shadow root 里注入）。
		 *
		 * 纯粹是字符串拼装，和编排逻辑分开 —— login.js 原本 969 行，
		 * 光这一个函数就占 189 行，混在一起看代码很累。
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】。
		 */

		function loginShadowCss() {
		  return `
		:host{all:initial}
		*{box-sizing:border-box;margin:0;padding:0}
		.screen{position:absolute;inset:0;overflow:hidden;font-family:var(--font);color:var(--ink);
		  background:var(--bg);-webkit-font-smoothing:antialiased}
		.screen *{color:inherit}

		/* ── atmosphere ─────────────────────────────────────────────────────────── */
		.grain,.scanlines,.vignette{position:absolute;inset:0;pointer-events:none}
		.grain{opacity:.5;background-image:
		  repeating-linear-gradient(0deg,rgba(255,255,255,.020) 0 1px,transparent 1px 2px),
		  repeating-linear-gradient(90deg,rgba(255,255,255,.014) 0 1px,transparent 1px 3px)}
		.scanlines{background:repeating-linear-gradient(180deg,transparent 0 2px,rgba(0,0,0,.16) 2px 3px)}
		.vignette{background:radial-gradient(120% 100% at 50% 50%,transparent 52%,rgba(0,0,0,.42) 100%)}
		.sweep{position:absolute;top:0;bottom:0;width:34%;pointer-events:none;opacity:0;
		  background:linear-gradient(100deg,transparent,var(--accent),transparent);filter:blur(2px)}
		.sweep.on{animation:l-sweep 1100ms cubic-bezier(.4,0,.2,1) both}
		@keyframes l-sweep{from{left:-40%;opacity:0}30%{opacity:.35}to{left:112%;opacity:0}}
		.scanline{position:absolute;left:0;right:0;height:2px;top:-14%;pointer-events:none;opacity:0;
		  background:linear-gradient(90deg,transparent,var(--accent),transparent);filter:blur(.4px)}
		.scanline.on{animation:l-scan 3.6s linear infinite}
		@keyframes l-scan{0%{top:-14%;opacity:0}10%{opacity:.85}86%{opacity:.85}100%{top:102%;opacity:0}}

		/* ── the over-exposure wash ─────────────────────────────────────────────── */
		.wash{position:absolute;inset:0;pointer-events:none;background:var(--wash,#fff);opacity:0}
		.wash.on{animation:l-wash 900ms cubic-bezier(.22,.9,.28,1) both}
		@keyframes l-wash{0%{opacity:0}22%{opacity:1}55%{opacity:.86}100%{opacity:0}}

		/* ── the board, wiped on left to right ──────────────────────────────────── */
		.board{position:absolute;inset:0;display:flex;flex-direction:column;opacity:0;
		  clip-path:inset(0 100% 0 0)}
		.board.on{animation:l-board 900ms cubic-bezier(.16,1,.3,1) 120ms both}
		@keyframes l-board{0%{opacity:0;clip-path:inset(0 100% 0 0)}12%{opacity:1}
		  100%{opacity:1;clip-path:inset(0 0 0 0)}}
		.frame{position:absolute;inset:26px;border:1px solid var(--line)}
		.corner{position:absolute;width:22px;height:22px;border:2px solid var(--accent);opacity:0}
		.board.on .corner{animation:l-fade 520ms ease-out 520ms both}
		.corner.tl{top:26px;left:26px;border-right:0;border-bottom:0}
		.corner.tr{top:26px;right:26px;border-left:0;border-bottom:0}
		.corner.bl{bottom:26px;left:26px;border-right:0;border-top:0}
		.corner.br{bottom:26px;right:26px;border-left:0;border-top:0}
		@keyframes l-fade{from{opacity:0}to{opacity:1}}

		.head{display:flex;justify-content:space-between;align-items:flex-start;padding:46px 58px 0;
		  font-family:var(--mono,var(--font));font-size:11px;letter-spacing:var(--letter);text-transform:uppercase;
		  color:var(--ink-dim);opacity:0}
		.board.on .head{animation:l-fade 600ms ease-out 420ms both}
		.head b{color:var(--ink);font-weight:600}
		.brandline{position:absolute;left:58px;top:26px;display:flex;align-items:center;gap:12px;
		  font-family:var(--mono,var(--font));font-size:11px;letter-spacing:var(--letter);color:var(--ink-dim)}
		.mark{width:26px;height:26px;color:var(--accent)}
		.mark path{fill:none;stroke:currentColor;stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round;
		  stroke-dasharray:320;stroke-dashoffset:320}
		.board.on .mark path{animation:l-draw 1500ms cubic-bezier(.5,0,.2,1) 240ms both}
		@keyframes l-draw{to{stroke-dashoffset:0}}

		/* ── the title: letter-spacing draws it in, the sweep glints across ──────── */
		.body{flex:1;display:flex;flex-direction:column;justify-content:center;gap:24px;padding:0 58px;
		  position:relative;z-index:2}
		.kicker{font-family:var(--mono,var(--font));font-size:11px;letter-spacing:var(--letter);color:var(--accent);
		  text-transform:uppercase;display:flex;align-items:center;gap:12px;opacity:0}
		.kicker::before{content:"";width:0;height:1px;background:var(--accent)}
		.step.on .kicker{animation:l-fade 420ms ease-out both}
		.step.on .kicker::before{animation:l-rule 520ms cubic-bezier(.16,1,.3,1) 60ms both}
		@keyframes l-rule{to{width:34px}}
		h1{font-size:clamp(30px,5.4vw,62px);line-height:1.03;font-weight:600;letter-spacing:.34em;
		  white-space:pre-wrap;opacity:1}
		.step.on h1{animation:l-title 900ms cubic-bezier(.16,1,.3,1) both}
		@keyframes l-title{0%{opacity:0;letter-spacing:.44em;filter:blur(6px)}
		  55%{opacity:1;filter:blur(0)}100%{opacity:1;letter-spacing:.02em;filter:blur(0)}}
		.sub{font-family:var(--mono,var(--font));font-size:clamp(11px,1.3vw,14px);letter-spacing:var(--letter);
		  color:var(--ink-dim);text-transform:uppercase;min-height:1.4em;white-space:pre}
		.cursor{display:inline-block;width:8px;height:1em;vertical-align:-2px;background:var(--accent);
		  margin-left:4px;animation:l-blink 1s steps(1) infinite}
		@keyframes l-blink{50%{opacity:0}}
		ul{list-style:none;display:flex;flex-direction:column;gap:8px;font-family:var(--mono,var(--font));
		  font-size:clamp(11px,1.35vw,14px);color:var(--ink-dim);letter-spacing:.04em}
		li{opacity:0;clip-path:inset(0 100% 0 0)}
		.step.on li{animation:l-wipe 560ms cubic-bezier(.16,1,.3,1) both}
		.step.on li:nth-child(1){animation-delay:260ms}
		.step.on li:nth-child(2){animation-delay:400ms}
		.step.on li:nth-child(3){animation-delay:540ms}
		@keyframes l-wipe{0%{opacity:0;clip-path:inset(0 100% 0 0)}60%{opacity:1}
		  100%{opacity:1;clip-path:inset(0 0 0 0)}}

		/* ── the identity card, wiped in as a plate ─────────────────────────────── */
		.card{display:flex;flex-direction:column;gap:10px;padding:18px 20px;border:1px solid var(--line);
		  background:var(--bg-deep);opacity:0;clip-path:inset(0 0 100% 0);max-width:520px;
		  font-family:var(--mono,var(--font));font-size:clamp(11px,1.35vw,14px);color:var(--ink-dim)}
		.card:empty{display:none}
		.step.on .card{animation:l-plate 620ms cubic-bezier(.16,1,.3,1) 320ms both}
		@keyframes l-plate{from{opacity:0;clip-path:inset(0 0 100% 0)}to{opacity:1;clip-path:inset(0 0 0 0)}}

		/* ── the ring reticle: blooms on every step change, spins throughout ─────── */
		.reticle{position:absolute;right:74px;bottom:74px;width:150px;height:150px;pointer-events:none;opacity:0}
		.reticle.on{animation:l-fade 700ms ease-out both}
		.reticle::before,.reticle::after{content:"";position:absolute;border-radius:50%}
		.reticle::before{inset:0;border:1px solid var(--line)}
		.reticle::after{inset:16px;border:1px dashed var(--accent);opacity:.6;animation:l-spin 11s linear infinite}
		.reticle i{position:absolute;left:50%;top:-4px;width:8px;height:8px;margin-left:-4px;background:var(--accent);
		  box-shadow:0 0 12px var(--glow)}
		.reticle i:nth-child(2){top:auto;bottom:-4px;opacity:.6}
		@keyframes l-spin{to{transform:rotate(360deg)}}
		.bloom{position:absolute;inset:0;pointer-events:none;opacity:0;border-radius:50%;
		  border:1px solid var(--accent)}
		.bloom.on{animation:l-bloom 900ms cubic-bezier(.2,.8,.2,1) both}
		@keyframes l-bloom{0%{opacity:0;transform:scale(.08)}20%{opacity:.9;transform:scale(.42)}
		  58%{opacity:.7;transform:scale(.96)}100%{opacity:0;transform:scale(1.42)}}
		.streak{position:absolute;left:50%;top:50%;height:2px;background:var(--accent);opacity:0;
		  transform:translate(-50%,-50%);box-shadow:0 0 18px var(--glow)}
		.streak.on{animation:l-streak 1000ms cubic-bezier(.16,1,.3,1) both}
		@keyframes l-streak{0%{opacity:0;width:0;height:1px}26%{opacity:1;width:62vw;height:3px}
		  60%{opacity:.6;width:96vw;height:2px}100%{opacity:0;width:132vw;height:1px}}

		/* ── progress pips and footer ───────────────────────────────────────────── */
		.progress{display:flex;gap:10px;align-items:center}
		.pip{width:28px;height:3px;background:var(--line);transform-origin:left center}
		.pip.on{background:var(--accent);box-shadow:0 0 12px var(--glow);animation:l-pip 420ms ease-out both}
		.pip.now{background:var(--accent);box-shadow:0 0 18px var(--glow);animation:l-pulse 1.5s ease-in-out infinite}
		@keyframes l-pip{from{transform:scaleX(0)}to{transform:scaleX(1)}}
		@keyframes l-pulse{0%,100%{opacity:1}50%{opacity:.45}}
		.foot{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:0 58px 46px;
		  font-family:var(--mono,var(--font));font-size:11px;letter-spacing:var(--letter);color:var(--ink-dim);
		  text-transform:uppercase;opacity:0}
		.board.on .foot{animation:l-fade 600ms ease-out 600ms both}
		.hint{color:var(--accent)}
		button.skip{font:inherit;font-family:var(--mono,var(--font));letter-spacing:var(--letter);
		  text-transform:uppercase;color:var(--ink);background:transparent;border:1px solid var(--line);
		  padding:9px 16px;cursor:pointer;pointer-events:auto;position:relative;overflow:hidden;
		  transition:border-color 180ms ease,box-shadow 180ms ease}
		button.skip:hover{border-color:var(--accent);box-shadow:0 0 16px var(--glow)}
		button.skip:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

		/* ── the hex waterfall ─────────────────────────────────────────────────── */
		.waterfall{position:absolute;inset:0;pointer-events:none;overflow:hidden;opacity:0}
		.waterfall.on{animation:l-fade 500ms ease-out both}
		.waterfall i{position:absolute;top:-30%;font-family:var(--mono,var(--font));font-size:11px;line-height:1.7;
		  color:var(--accent);opacity:.5;white-space:pre;animation:l-fall 1.6s linear infinite}
		@keyframes l-fall{to{transform:translateY(150vh)}}

		/* ── the verdict seal ──────────────────────────────────────────────────── */
		.seal{position:absolute;right:74px;top:46%;border:2px solid var(--accent);color:var(--accent);
		  font-family:var(--mono,var(--font));letter-spacing:var(--letter);padding:12px 18px;font-size:13px;
		  text-transform:uppercase;box-shadow:0 0 30px var(--glow);opacity:0}
		.seal.on{animation:l-stamp 460ms cubic-bezier(.2,1.7,.4,1) both}
		@keyframes l-stamp{0%{opacity:0;transform:rotate(-14deg) scale(1.7)}60%{opacity:1}
		  100%{opacity:1;transform:rotate(-8deg) scale(1)}}

		/* ── the chromatic aberration, ported from upstream ────────────────────── */
		.glitch{position:relative;display:inline-block}
		.glitch[data-text]::before,.glitch[data-text]::after{content:attr(data-text);position:absolute;left:0;top:0;
		  width:100%;opacity:0;pointer-events:none;filter:blur(.5px)}
		.glitch[data-text]::before{color:var(--glitch-1)}
		.glitch[data-text]::after{color:var(--glitch-2)}
		.glitch.on::before{animation:l-gx 430ms steps(3,end) 2 both}
		.glitch.on::after{animation:l-gy 430ms steps(3,end) 2 both}
		@keyframes l-gx{0%{transform:translate(0,0);opacity:0;clip-path:inset(0 0 100% 0)}
		  14%{transform:translate(-3px,0);opacity:.7;clip-path:inset(6% 0 68% 0)}
		  34%{transform:translate(2px,0);opacity:.5;clip-path:inset(54% 0 28% 0)}
		  56%{transform:translate(-2px,0);opacity:.6;clip-path:inset(22% 0 56% 0)}
		  100%{transform:translate(0,0);opacity:0;clip-path:inset(0 0 100% 0)}}
		@keyframes l-gy{0%{transform:translate(0,0);opacity:0;clip-path:inset(0 0 100% 0)}
		  14%{transform:translate(3px,0);opacity:.7;clip-path:inset(62% 0 14% 0)}
		  34%{transform:translate(-2px,0);opacity:.5;clip-path:inset(8% 0 74% 0)}
		  56%{transform:translate(2px,0);opacity:.6;clip-path:inset(44% 0 34% 0)}
		  100%{transform:translate(0,0);opacity:0;clip-path:inset(0 0 100% 0)}}
		.reveal{position:absolute;inset:0;background:var(--bg);clip-path:inset(0 0 0 0);pointer-events:none}
		.reveal.on{animation:l-reveal 900ms cubic-bezier(.7,0,.2,1) 260ms both}
		@keyframes l-reveal{from{clip-path:inset(0 0 0 0)}to{clip-path:inset(0 0 0 100%)}}

		@media (prefers-reduced-motion: reduce){
		  .sweep.on,.scanline.on,.wash.on,.board.on,.step.on *,.reticle::after,.pip.now,.waterfall i,
		  .bloom.on,.streak.on,.seal.on,.glitch.on::before,.glitch.on::after,.reveal.on{animation:none !important}
		  .board,.head,.foot,.kicker,h1,li,.card,.mark path,.reticle,.seal{opacity:1 !important;
		    clip-path:none !important;stroke-dashoffset:0 !important}
		}
		`
		}
		//#endregion

		//#region src/login-ueg.js
		/**
		 * UEG 档：三幕登入动画（自包含的一页，由宿主以同源 iframe 提供 /ueg/）。
		 *
		 * 这一段原来塞在 mountLoginGate 里，跟终端档共用同一个 450 行的闭包 ——
		 * 但两条路没有任何共享状态：UEG 这边只有一个 iframe 加几个 postMessage，
		 * 终端档那边是五步时间轴加语音时序。拆开是纯搬家，收益是可读性。
		 *
		 * 与父页的三条约定（改动时三条都要一起看）：
		 *   ① 头像/二维码绝不放进 query：base64 会把 URL 撑爆（实测 431），改由 postMessage 递
		 *   ② iframe load 之后才撤退宿主黑帧：早撤会露出 DSH 原生加载卡
		 *   ③ 收场时【不】清空 liveLogin：清了会让下一次相位钩子再挂一个 iframe，动画从头重播
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】—— 那会把外层字符串当场撕开。
		 */

		/** 挂 UEG 三幕动画。返回 disposer 记录；已挂过时由调用方负责先收旧。 */
		function mountUegCinema() {
		  // 首帧守卫：load / error / 永不 load / route 404 / teardown 五条路都必须放掉宿主首帧。
		  // 宿主侧自己的 12 秒上限仍然保留；这里只是把「失败」从 12 秒缩到 4 秒。
		  const firstFrameGuard = createUegFirstFrameGuard(releaseFirstFrame)
		  const failTimer = window.setTimeout(() => {
		    firstFrameGuard.timeout()
		  }, UEG_FIRST_FRAME_TIMEOUT_MS)
		  const clearFailTimer = () => window.clearTimeout(failTimer)
		  let uegReady = false
		  const readyListeners = []
		  const notifyReady = () => {
		    if (uegReady) return
		    uegReady = true
		    while (readyListeners.length > 0) {
		      const listener = readyListeners.shift()
		      try {
		        listener()
		      } catch (error) {
		        /* 回调异常不影响 UEG 自身 */
		      }
		    }
		  }
		  // 路由不存在（route 404）时 iframe 一样画不出来：先探测，探测失败立刻释放，
		  // 不让用户对着宿主黑帧等到 12 秒。
		  try {
		    probeUegRoute(window.fetch ? window.fetch.bind(window) : null, '/ueg/').then((verdict) => {
		      if (verdict === 'missing') {
		        clearFailTimer()
		        firstFrameGuard.routeMissing()
		        notifyReady()
		      }
		    })
		  } catch (error) {
		    /* 探测本身抛错：不算 404，交给 iframe error + 4 秒超时 */
		  }

		  const frame = document.createElement('div')
		  frame.className = 'dsh550c-ueg-cinema'
		  // 让窗口右上角那三个原生按钮也「浮」在这次动画上 —— 和片头用的是同一套：
		  // adaptCaption 会注入一段 CSS 把 DSH 的探针 span 背景改成 transparent，
		  // Desktop 的 preload 重新测量后经 IPC 把 titleBarOverlay 也设成透明。
		  // 浏览器标签里没有 data-platform，这个调用天然是 no-op。
		  let captionDispose = null
		  try {
		    if (typeof adaptCaption === 'function') captionDispose = adaptCaption(document.body)
		  } catch (error) {
		    console.error('[dsh-550c-boot] caption adapt failed', error)
		  }
		  frame.style.cssText =
		    'position:fixed;inset:0;z-index:2147483000;background:#05060a;opacity:1;transition:opacity 650ms ease'
		  const inner = document.createElement('iframe')
		  // 把设置里的 DIY 项与配音开关（音色 + 语言）一起带进动画页。
		  // 头像不在这里 —— 见下面那条注释。
		  const params = new URLSearchParams()
		  const operator = readLoginPref(LOGIN_USER_KEY, '')
		  const voiceChoice = readLoginVoice()
		  const voiceLang = typeof readLoginVoiceLang === 'function' ? readLoginVoiceLang() : 'en'
		  if (operator !== '') params.set('name', operator)
		  // 头像【绝不放进 query】：base64 太长会把 URL 撑爆 —— 实测直接 431（请求头过大），
		  // iframe 就加载失败，表现正是"进得去网页、打不开 DSH"。
		  // 动画页改成自己从 localStorage 读那张图（同源，读得到）；桌面端读不到时由 postMessage 递。
		  for (const [key] of LOGIN_CARD_KEYS) {
		    const value = readLoginPref(LOGIN_CARD_KEY(key), '')
		    if (value !== '') params.set(key, value)
		  }
		  if (readLoginPref(LOGIN_AUTOPLAY_KEY, 'on') === 'off') params.set('auto', '0')
		  if (voiceChoice === 'off') {
		    params.set('audio', '0')
		  } else {
		    params.set('voice', voiceChoice)
		    if (voiceLang === 'zh') params.set('lang', 'zh')
		  }
		  inner.src = '/ueg/' + (params.size === 0 ? '' : '?' + params.toString())
		  // 动画页画出来之后再撤退宿主的首帧黑帧 —— 这样从开机到 UEG 第一帧没有空档。
		  inner.addEventListener('load', () => {
		    clearFailTimer()
		    // 头像主动推一次：桌面端 iframe 读不到 localStorage（主窗口被宿主代理接管了），
		    // 只能由父页递进去；iframe 自己也会发 ueg:need-photo 来要，两条路都通。
		    try {
		      const photoNow = readLoginPref(LOGIN_PHOTO_KEY, '')
		      if (photoNow !== '') inner.contentWindow.postMessage({ type: 'ueg:photo', photo: photoNow }, '*')
		      // 二维码同理：动画页自己会读 localStorage，但桌面端 iframe 读不到代理层，
		      // 所以父页主动递一次；动画页发 ueg:need-qr 时再补一次。
		      const qrNow = readLoginPref(LOGIN_QR_KEY, '')
		      if (qrNow !== '') inner.contentWindow.postMessage({ type: 'ueg:qr', qr: qrNow }, '*')
		    } catch (error) {
		      /* 窗口还没就绪，等它来要 */
		    }
		    firstFrameGuard.load()
		    notifyReady()
		  }, { once: true })
		  // iframe 自己报错（404 / 跨域被拦 / 文档损坏）：不能等 4 秒，立刻放掉宿主首帧。
		  inner.addEventListener('error', () => {
		    clearFailTimer()
		    firstFrameGuard.error()
		    notifyReady()
		  }, { once: true })
		  inner.setAttribute('title', 'UEG 访问终端')
		  inner.setAttribute('allowtransparency', 'true')
		  inner.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#05060a;color-scheme:dark'
		  frame.appendChild(inner)
		  document.body.appendChild(frame)

		  let uegAudioClosed = false
		  let uegDissolved = false
		  const closeUegMusic = (overrideMs) => {
		    if (uegAudioClosed) return
		    uegAudioClosed = true
		    if (typeof fadeOutUegMusic === 'function') fadeOutUegMusic(overrideMs)
		  }

		  const dismiss = () => {
		    clearFailTimer()
		    notifyReady()
		    closeUegMusic(pluginTornDown ? 120 : 380)
		    // teardown：iframe 被摘掉（插件禁用 / 收场）时首帧必须已经放掉。
		    firstFrameGuard.teardown()
		    if (captionDispose !== null) {
		      try {
		        captionDispose()
		      } catch (error) {
		        /* 已经收掉了 */
		      }
		      captionDispose = null
		    }
		    window.removeEventListener('message', onMessage)
		    if (uegDissolved) {
		      // 终幕全屏粒子消散已把整屏揭透，直接干脆卸载外壳，不再拖 650ms 二次淡出
		      frame.style.transition = 'opacity 140ms ease'
		      frame.style.opacity = '0'
		      window.setTimeout(() => frame.remove(), 160)
		      return
		    }
		    frame.style.opacity = '0'
		    window.setTimeout(() => frame.remove(), 700)
		    // 这里【刻意不清空 liveLogin】，理由见文件头第 ③ 条。
		  }

		  const onMessage = (event) => {
		    if (event.source !== inner.contentWindow) return
		    if (event.data === 'ueg:voice-start') {
		      if (typeof duckUegMusic === 'function') duckUegMusic(true)
		      return
		    }
		    if (event.data === 'ueg:voice-end') {
		      if (typeof duckUegMusic === 'function') duckUegMusic(false)
		      return
		    }
		    if (event.data === 'ueg:gesture') {
		      if (typeof resumePendingUegMusic === 'function') resumePendingUegMusic()
		      return
		    }
		    if (event.data === 'ueg:hidden') {
		      if (typeof pauseUegMusicForHidden === 'function') pauseUegMusicForHidden(true)
		      return
		    }
		    if (event.data === 'ueg:visible') {
		      if (typeof pauseUegMusicForHidden === 'function') pauseUegMusicForHidden(false)
		      return
		    }
		    if (event.data === 'ueg:skip') {
		      closeUegMusic(380)
		      return
		    }
		    if (event.data === 'ueg:finale-ready') {
		      // 终幕启动阶段提前把外壳与 iframe 底色切到透明（iframe 内 .stage 仍有暗幕遮挡，此时不漏底），
		      // 必须保持 inner.style.colorScheme = 'dark' 与 ueg.html 内 <meta name="color-scheme" content="dark"> 一致，
		      // 否则 Chromium/Electron 会因色域不匹配强制刷一层纯白不透明底色，导致破幕划过变白屏！
		      frame.style.background = 'transparent'
		      inner.style.background = 'transparent'
		      inner.style.colorScheme = 'dark'
		      return
		    }
		    if (event.data === 'ueg:dissolve-start') {
		      // 终幕流浪地球左至右破幕消散开始：锁定色域一致为 dark 以保证 iframe 100% 真透明，
		      // 撤掉事件拦截让下方实时 DSH 对话页面顺着破碎晶面与飞掠的地球同步浮现。
		      uegDissolved = true
		      frame.style.background = 'transparent'
		      frame.style.pointerEvents = 'none'
		      inner.style.background = 'transparent'
		      inner.style.colorScheme = 'dark'
		      return
		    }
		    if (event.data === 'ueg:done') {
		      // 正常播完按 UEG 设置里的淡出时长收尾；若此前已收到 ueg:skip 则保留短淡出。
		      closeUegMusic()
		      dismiss()
		      return
		    }
		    // 桌面端（DSH Desktop）把主窗口的 localStorage 换成了宿主存储代理，
		    // iframe 是独立 realm，拿不到那层覆写 —— 读原生存储是空的，头像就永远是占位符。
		    // 所以头像既不塞 URL（base64 会撞 431），也不指望 localStorage，改由这里递进去。
		    if (event.data === 'ueg:need-qr') {
		      let qrPayload = ''
		      try {
		        qrPayload = readLoginPref(LOGIN_QR_KEY, '')
		      } catch (error) {
		        qrPayload = ''
		      }
		      try {
		        inner.contentWindow.postMessage({ type: 'ueg:qr', qr: qrPayload }, '*')
		      } catch (error) {
		        /* 窗口已关闭 */
		      }
		      return
		    }
		    if (event.data === 'ueg:need-photo') {
		      let photo = ''
		      try {
		        photo = readLoginPref(LOGIN_PHOTO_KEY, '')
		      } catch (error) {
		        photo = ''
		      }
		      if (photo !== '') {
		        try {
		          inner.contentWindow.postMessage({ type: 'ueg:photo', photo: photo }, '*')
		        } catch (error) {
		          /* 窗口已关闭 */
		        }
		      }
		    }
		  }

		  const record = {
		    dispose: dismiss,
		    dismiss: dismiss,
		    whenReady: (listener) => {
		      if (typeof listener !== 'function') return
		      if (uegReady) {
		        listener()
		        return
		      }
		      readyListeners.push(listener)
		    },
		  }
		  window.addEventListener('message', onMessage)
		  liveLogin = record
		  if (typeof startUegMusic === 'function') startUegMusic()
		  return record
		}
		//#endregion

		//#region src/login-gate.js
		/**
		 * 登录相位的调度与终端档实现。
		 *
		 *   mountLoginGate(force)   调度器：ueg → src/login-ueg.js，off → 不放，其余 → 终端档
		 *   mountTerminalGate(s)    终端档：五步授权 → 打字机 → 逐句配音 → 收尾
		 *
		 * 两条实现没有任何共享状态，所以 UEG 那条搬进了独立文件 —— 这个文件原来
		 * 450 行里有一半是 iframe 与 postMessage，跟终端档的五步时间轴混在一起，
		 * 想改其中一条得先读完另一条。
		 *
		 * 终端档本身仍是一个闭包（时间轴 / 打字机 / 配音 / 清理共享同一批状态）：
		 * 硬拆成"状态机"只会把状态搬来搬去，风险远大于收益 —— 本轮只挪位置，逻辑一行未改。
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】。
		 */

		/** 归一化档位 → 收掉上一条 → 分派；语义见文件头。 */
		function mountLoginGate(force) {
		  if (liveLogin !== null) {
		    if ((force ?? null) === null) return liveLogin
		    try {
		      liveLogin.dispose()
		    } catch (error) {
		      /* 已经收掉了 */
		    }
		    liveLogin = null
		  }

		  const screen = force ?? readLoginScreen()
		  if (screen === 'ueg') return mountUegCinema()
		  if (screen === 'off') return null
		  return mountTerminalGate(screen)
		}

		/**
		 * 终端档：五步授权（洗白 → 擦出 → 五步 → 色散）。
		 *
		 * 【当前不可达 —— 2026-10-24 实测】设置里的档位白名单只剩 'off' / 'ueg'
		 * （见 src/login.js 的 LOGIN_VALUES），预览按钮也只会传 'ueg'，所以调度器
		 * 走不到这里的 terminal 分支。它是 0.4 之前的「550C 控制终端」登录档遗留实现。
		 *
		 * 为什么留着而不是删掉：这是一整块可见的产品能力（五步授权 + 打字机 + 语音），
		 * 删它属于产品决定，不属于代码清理。留着就一件事要注意 —— 它没有运行时断言，
		 * 真要重新开放这一档，先补一条"全流程走完"的探针再改它。
		 *
		 * 这里是一个闭包：时间轴、打字机、配音、清理共享同一批状态，
		 * 硬拆成"状态机"只会把状态搬来搬去，风险远大于收益。
		 */
		function mountTerminalGate(screen) {
		  ensureLoginSheet()


		  const schemeId = readScheme()
		  const theme = loginTheme(screen, schemeId)
		  const speedId = LOGIN_SPEEDS.some((candidate) => candidate.id === readLoginPref(LOGIN_SPEED_KEY, 'normal'))
		    ? readLoginPref(LOGIN_SPEED_KEY, 'normal')
		    : 'normal'
		  const user = readLoginPref(LOGIN_USER_KEY, '操作员')

		  const host = document.createElement('div')
		  host.className = 'dsh550c-login'
		  host.dataset.dsh550cLogin = ''
		  host.setAttribute('aria-hidden', 'true')
		  for (const [name, value] of Object.entries(theme.vars)) host.style.setProperty(name, value)
		  host.style.setProperty('--wash', theme.wash)

		  const shadow = host.attachShadow({ mode: 'open' })
		  const sheet = document.createElement('style')
		  sheet.textContent = loginShadowCss()
		  shadow.appendChild(sheet)

		  const element = document.createElement('div')
		  element.className = 'screen'
		  element.innerHTML = [
		    '<div class="grain"></div>',
		    '<div class="scanlines"></div>',
		    '<div class="vignette"></div>',
		    '<div class="scanline" data-login="scanline"></div>',
		    '<div class="board" data-login="board">',
		    '  <div class="frame"></div>',
		    '  <div class="corner tl"></div><div class="corner tr"></div>',
		    '  <div class="corner bl"></div><div class="corner br"></div>',
		    '  <div class="brandline">',
		    '    <svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path d="' + EMBLEM_PATH + '"></path></svg>',
		    '    <span data-login="brand"></span>',
		    '  </div>',
		    '  <div class="head"><span data-login="head-left"></span><b data-login="head-right"></b></div>',
		    '  <div class="body">',
		    '    <div class="step" data-login="step">',
		    '      <div class="kicker" data-login="kicker"></div>',
		    '      <h1 class="glitch" data-login="main"></h1>',
		    '      <div class="sub"><span data-login="sub"></span><span class="cursor"></span></div>',
		    '      <div class="card" data-login="card"></div>',
		    '      <ul data-login="detail"></ul>',
		    '      <div class="progress" data-login="progress"></div>',
		    '    </div>',
		    '  </div>',
		    '  <div class="foot">',
		    '    <span data-login="foot-left"></span>',
		    '    <span class="hint" data-login="action"></span>',
		    '    <button class="skip" type="button" data-login="skip">跳过 / SKIP</button>',
		    '  </div>',
		    '</div>',
		    '<div class="reticle" data-login="reticle"><i></i><i></i><span class="bloom" data-login="bloom"></span></div>',
		    '<div class="streak" data-login="streak"></div>',
		    '<div class="waterfall" data-login="waterfall"></div>',
		    '<div class="seal" data-login="seal"></div>',
		    '<div class="sweep" data-login="sweep"></div>',
		    '<div class="wash" data-login="wash"></div>',
		    '<div class="reveal" data-login="reveal"></div>',
		  ].join('')
		  shadow.appendChild(element)

		  const ui = {}
		  for (const node of element.querySelectorAll('[data-login]')) ui[node.dataset.login] = node

		  const ticket = String(Math.floor(Math.random() * 900000) + 100000)
		  const clearance = readLoginPref('dsh-550c-boot:login-clearance', 'LEVEL-2 / 观察员')
		  const fill = (text) =>
		    String(text).replaceAll('{user}', user).replaceAll('{clearance}', clearance).replaceAll('{ticket}', ticket)

		  ui.brand.textContent = theme.brand
		  ui['head-left'].textContent = theme.head
		  ui['head-right'].textContent = new Date().toISOString().slice(0, 19).replace('T', ' ') + 'Z'
		  ui['foot-left'].textContent = theme.id === 'ueg' ? '授权范围：本机会话' : 'SESSION LOCAL ONLY'

		  let index = -1
		  let timer = null
		  let typed = []
		  let finished = false
		  let disposed = false
		  let audio = null

		  const record = {
		    dispose() {
		      disposed = true
		      finished = true
		      stopTimers()
		      stopVoice()
		      document.removeEventListener('keydown', onKey, true)
		      host.remove()
		      if (liveLogin === record) liveLogin = null
		    },
		  }

		  function stopTimers() {
		    if (timer !== null) window.clearTimeout(timer)
		    timer = null
		    for (const id of typed) window.clearTimeout(id)
		    typed = []
		  }

		  function stopVoice() {
		    try {
		      window.speechSynthesis?.cancel()
		    } catch {
		      /* no speech API */
		    }
		  }

		  function blip(frequency, durationMs) {
		    try {
		      audio ??= new (window.AudioContext ?? window.webkitAudioContext)()
		      const oscillator = audio.createOscillator()
		      const gain = audio.createGain()
		      oscillator.type = theme.id === 'ueg' ? 'sine' : 'square'
		      oscillator.frequency.value = frequency
		      gain.gain.value = 0.05
		      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + durationMs / 1000)
		      oscillator.connect(gain).connect(audio.destination)
		      oscillator.start()
		      oscillator.stop(audio.currentTime + durationMs / 1000)
		    } catch {
		      /* audio is a bonus */
		    }
		  }

		  /** Play a one-shot animation by class, restarting it if it is already running. */
		  function play(role, className = 'on') {
		    const node = ui[role]
		    if (node === undefined) return
		    node.classList.remove(className)
		    void node.offsetWidth
		    node.classList.add(className)
		  }

		  const stepMs = () => LOGIN_STEP_MS[speedId] ?? LOGIN_STEP_MS.normal

		  function typeSubtitle(text) {
		    ui.sub.textContent = ''
		    for (let position = 0; position < text.length; position += 1) {
		      typed.push(
		        window.setTimeout(
		          () => {
		            ui.sub.textContent = text.slice(0, position + 1)
		          },
		          position * (theme.id === 'ueg' ? 20 : 30),
		        ),
		      )
		    }
		  }

		  function paint() {
		    const step = theme.steps[index]
		    ui.kicker.textContent =
		      index === 0 && theme.id === 'ueg'
		        ? '访问授权 / ACCESS CONTROL'
		        : 'STEP ' + String(index + 1) + ' / ' + String(theme.steps.length)
		    ui.main.textContent = fill(step.main)
		    ui.main.dataset.text = fill(step.main)
		    typeSubtitle(step.sub)
		    ui.detail.textContent = ''
		    for (const line of step.detail) {
		      const item = document.createElement('li')
		      item.textContent = fill(line)
		      ui.detail.appendChild(item)
		    }
		    ui.card.textContent = ''
		    ui.detail.style.display = step.card === true ? 'none' : ''
		    if (step.card === true) {
		      for (const line of step.detail) {
		        const row = document.createElement('div')
		        row.textContent = fill(line)
		        ui.card.appendChild(row)
		      }
		    }
		    ui.action.textContent = step.action === null ? '' : fill(step.action) + ' ▸'
		    ui.progress.textContent = ''
		    for (let position = 0; position < theme.steps.length; position += 1) {
		      const pip = document.createElement('span')
		      pip.className = position < index ? 'pip on' : position === index ? 'pip now' : 'pip'
		      ui.progress.appendChild(pip)
		    }

		    // Every step plays the same motion kit. The class is removed and re-added so the
		    // CSS animation restarts even when the same step is painted twice.
		    ui.step.classList.remove('on')
		    void ui.step.offsetWidth
		    ui.step.classList.add('on')

		    ui.waterfall.textContent = ''
		    ui.waterfall.classList.toggle('on', step.waterfall === true)
		    if (step.waterfall === true) {
		      for (let column = 0; column < 7; column += 1) {
		        const stream = document.createElement('i')
		        stream.style.left = String(6 + column * 13) + '%'
		        stream.style.animationDelay = String(column * 0.17) + 's'
		        let dump = ''
		        for (let row = 0; row < 16; row += 1) {
		          dump += Math.floor(Math.random() * 65535)
		            .toString(16)
		            .toUpperCase()
		            .padStart(4, '0')
		          dump += '\n'
		        }
		        stream.textContent = dump
		        ui.waterfall.appendChild(stream)
		      }
		    }

		    play('bloom')
		    play('streak')
		    play('sweep')
		    if (step.seal === true) {
		      ui.seal.textContent = theme.id === 'ueg' ? '核验通过 · VERIFIED' : 'VERIFIED'
		      play('seal')
		    }
		    blip(theme.id === 'ueg' ? 620 : 880, 90)
		  }

		  function advance() {
		    stopTimers()
		    index += 1
		    if (index >= theme.steps.length) {
		      finish()
		      return
		    }
		    present()
		  }

		  function speak(text, onDone) {
		    if (typeof window.SpeechSynthesisUtterance !== 'function') {
		      timer = window.setTimeout(onDone, stepMs())
		      return
		    }
		    try {
		      const utterance = new window.SpeechSynthesisUtterance(text)
		      utterance.lang = 'zh-CN'
		      utterance.rate = speedId === 'slow' ? 0.9 : speedId === 'fast' ? 1.25 : 1.05
		      let settled = false
		      const settle = () => {
		        if (settled || disposed) return
		        settled = true
		        onDone()
		      }
		      utterance.onend = settle
		      utterance.onerror = settle
		      timer = window.setTimeout(settle, stepMs() * 4)
		      window.speechSynthesis.speak(utterance)
		    } catch {
		      timer = window.setTimeout(onDone, stepMs())
		    }
		  }

		  function present() {
		    const step = theme.steps[index]
		    paint()
		    if (step.finale === true) {
		      // The finale glitches, then the curtain wipes away.
		      play('main', 'on')
		      speak(fill(step.say), () => {
		        play('main', 'on')
		        timer = window.setTimeout(finish, 900)
		      })
		      return
		    }
		    speak(fill(step.say), advance)
		  }

		  function hurry() {
		    if (finished) return
		    stopVoice()
		    advance()
		  }

		  function skip() {
		    if (finished) return
		    stopTimers()
		    stopVoice()
		    index = theme.steps.length - 1
		    paint()
		    timer = window.setTimeout(finish, 520)
		  }

		  function finish() {
		    if (finished) return
		    finished = true
		    stopTimers()
		    document.removeEventListener('keydown', onKey, true)
		    play('reveal')
		    host.classList.add('dsh550c-login-out')
		    timer = window.setTimeout(() => {
		      record.dispose()
		      document.dispatchEvent(new CustomEvent(LOGIN_DONE_EVENT, { detail: { theme: theme.id } }))
		    }, 560)
		  }

		  function onKey(event) {
		    if (event.key === 'Escape') {
		      event.preventDefault()
		      skip()
		      return
		    }
		    if (event.key === 'Enter' || event.key === ' ') {
		      event.preventDefault()
		      hurry()
		    }
		  }

		  document.addEventListener('keydown', onKey, true)
		  host.addEventListener('click', (event) => {
		    if (event.target instanceof Element && event.target.closest('button.skip') !== null) return
		    hurry()
		  })
		  ui.skip.addEventListener('click', (event) => {
		    event.stopPropagation()
		    skip()
		  })

		  /** Act 0: the wash blows out, the board wipes on underneath it. */
		  function start() {
		    play('wash')
		    play('sweep')
		    timer = window.setTimeout(
		      () => {
		        play('board')
		        play('scanline')
		        play('reticle')
		        timer = window.setTimeout(advance, Math.round(stepMs() * 0.35))
		      },
		      Math.round((WASH_MS[speedId] ?? WASH_MS.normal) * 0.55),
		    )
		  }

		  document.body.appendChild(host)
		  start()
		  liveLogin = record
		  return record
		}
		//#endregion

		//#region src/login-themes.js
		/**
		 * 「550C」登录阶段用的主题表：每个主题一套配色与一段文案。
		 *
		 * 纯数据，和编排逻辑分开放 —— login.js 已经太长了（一千多行、其中 mountLoginGate
		 * 一个函数就占四成），把它挪出来至少让配色改动不必在大文件里翻。
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】。
		 */

		const LOGIN_THEMES = [
		  {
		    id: 'ueg',
		    label: 'UEG 联合政府',
		    wash: '#ffffff',
		    brand: 'UEG · 联合政府 · 访问终端',
		    head: 'UEG INFORMATION SYSTEM',
		    vars: {
		      '--bg': '#e7ebef',
		      '--bg-deep': '#f7fafc',
		      '--ink': '#101d29',
		      '--ink-dim': '#5b6f80',
		      '--accent': '#2f6fb3',
		      '--line': 'rgba(16, 29, 41, 0.18)',
		      '--glow': 'rgba(47, 111, 179, 0.35)',
		      '--font': '"Inter", "Noto Sans SC", "Segoe UI", system-ui, sans-serif',
		      '--letter': '0.10em',
		      '--glitch-1': '#e8342f',
		      '--glitch-2': '#1f8fd8',
		    },
		    steps: [
		      {
		        main: '需要访问许可',
		        sub: 'ACCESS PERMISSION REQUIRED',
		        say: '需要访问许可。',
		        detail: ['本终端受 UEG 联合政府信息系统管辖', '继续操作即表示你已阅读并同意访问条款'],
		        action: '点击以继续',
		      },
		      {
		        main: '身份资料确认',
		        sub: 'IDENTITY VERIFICATION',
		        say: '身份资料确认。',
		        detail: ['姓名：{user}', '权限等级：{clearance}', '凭据来源：本机 profile'],
		        action: '确认',
		        card: true,
		      },
		      {
		        main: '接收访问需求',
		        sub: 'ACCESS REQUEST RECEIVED',
		        say: '已接收访问需求。',
		        detail: ['需求编号：{ticket}', '受理节点：550C 控制终端', '正在分配核验通道'],
		        action: null,
		      },
		      {
		        main: '开始读取权限',
		        sub: 'PERMISSION READ STARTED',
		        say: '开始读取权限。',
		        detail: ['逐项比对授权清单', '只读取本机 DSH 会话所需的权限'],
		        action: null,
		        waterfall: true,
		      },
		      {
		        main: '读取完毕 · 核验通过',
		        sub: 'READ COMPLETE · VERIFIED',
		        say: '读取完毕，核验通过。',
		        detail: ['授权范围已写入本机会话', '欢迎访问，{user}'],
		        action: null,
		        seal: true,
		        finale: true,
		      },
		    ],
		  },
		  {
		    id: '550c',
		    label: '550C 控制终端',
		    wash: '#fff3d6',
		    brand: '550C · CONTROL TERMINAL',
		    head: '550C CONTROL TERMINAL',
		    vars: {
		      '--bg': '#050403',
		      '--bg-deep': '#0b0906',
		      '--ink': '#e8a020',
		      '--ink-dim': '#8a6a24',
		      '--accent': '#e8a020',
		      '--line': 'rgba(232, 160, 32, 0.28)',
		      '--glow': 'rgba(232, 160, 32, 0.45)',
		      '--font': '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
		      '--letter': '0.16em',
		      '--glitch-1': '#e8342f',
		      '--glitch-2': '#3fd8e0',
		    },
		    steps: [
		      {
		        main: '550C · POST',
		        sub: 'POWER ON SELF TEST',
		        say: '五百五十C，开机自检完成，等待操作员接入。',
		        detail: ['内存校验 …………… OK', '光路阵列 …………… OK', '等待操作员接入'],
		        action: '点击以接入',
		      },
		      {
		        main: '操作员身份',
		        sub: 'OPERATOR IDENTITY',
		        say: '请确认操作员身份。',
		        detail: ['操作员：{user}', '权限：{clearance}', '工作站：本机 DSH profile'],
		        action: '确认',
		        card: true,
		      },
		      {
		        main: '接入请求已受理',
		        sub: 'REQUEST ACCEPTED',
		        say: '接入请求已受理。',
		        detail: ['工单：{ticket}', '通道：550C-0', '正在装载授权表'],
		        action: null,
		      },
		      {
		        main: '读取授权表',
		        sub: 'READING PERMISSION TABLE',
		        say: '正在读取授权表。',
		        detail: ['逐扇区比对', '不写入任何未授权区域'],
		        action: null,
		        waterfall: true,
		      },
		      {
		        main: '核验通过',
		        sub: 'VERIFIED',
		        say: '核验通过。欢迎回来。',
		        detail: ['会话已建立', '欢迎回来，{user}'],
		        action: null,
		        seal: true,
		        finale: true,
		      },
		    ],
		  },
		]
		//#endregion

		//#region src/login.js
		/**
		 * The login / access-authorization phase — the middle act of this plugin.
		 *
		 *   boot (src/show.js)  →  LOGIN (this file)  →  the real UI
		 *
		 * Two themes share one timeline:
		 *
		 *   ueg   — UEG 联合政府：暖白、全息、官样文书
		 *   550c  — 550C 控制终端：磷光 CRT；配色跟随设置里已选的磷光方案
		 *
		 * MOTION, not slides. The first version swapped text and called it a login; it read
		 * as a slide deck because nothing moved. The animation vocabulary here is ported
		 * from `6shenhonghong9/dsh-startup-screen` (MIT © 沈宏宏) — see CREDITS.md:
		 *
		 *   over-exposure wash   the screen blows out to white, then settles on the board
		 *   letter-spacing draw  the title tightens as it fades in, with a light sweep
		 *   clip-path wipes      every line is wiped on, left to right or top to bottom
		 *   bloom + streak       a ring blooms and a streak crosses on each step change
		 *   scan line            a thin bright line sweeps the whole screen, always running
		 *   stroke-draw mark     the emblem is an SVG path drawn by stroke-dashoffset
		 *   chromatic glitch     the finale duplicates the text twice, blurs 0.5px and
		 *                        slices it with clip-path in steps(3) — so it reads as a
		 *                        lens aberration rather than three copies of a word
		 *
		 * The acts are driven by CLASSES and every animation is declared in CSS. That is the
		 * whole trick: JS decides *when*, CSS decides *how*, and nothing is a hard cut.
		 *
		 * No bundled media: TTS for speech, WebAudio for the blips.
		 */

		const LOGIN_KEY = 'dsh-550c-boot:login'

		/* 界面档位白名单：读/写都会拿它归一化 —— 少了它，读写都会抛错并被 catch 吞掉，
		   表现就是「点 UEG 高亮不动」。550C 那一档已删，只剩关闭 / UEG。 */
		const LOGIN_VALUES = ['off', 'ueg']
		/* 配音：关闭 / 女声 / 男声 + 语言：英文 / 中文 —— 映射到 UEG 动画页的 ?voice=、?lang= 与 ?audio=0。 */
		const LOGIN_VOICES = [
		  { id: 'off', label: '关闭' },
		  { id: 'female', label: '女声' },
		  { id: 'male', label: '男声' },
		]
		const LOGIN_VOICE_KEY = 'dsh-550c-boot:login-voice'
		const LOGIN_VOICE_LANGS = [
		  { id: 'en', label: '英文' },
		  { id: 'zh', label: '中文' },
		]
		const LOGIN_VOICE_LANG_KEY = 'dsh-550c-boot:login-voice-lang'
		/* 自动播放：由用户决定要不要自动进入第二幕（默认开） */
		const LOGIN_AUTOPLAY_KEY = 'dsh-550c-boot:login-autoplay'
		const LOGIN_AUTOPLAYS = [
		  { id: 'on', label: '自动' },
		  { id: 'off', label: '手动' },
		]
		/* 片头连播：默认关闭（UEG 独立开场）；开启后先播 550C 片头再无缝接 UEG 授权。 */
		const LOGIN_CHAIN_KEY = 'dsh-550c-boot:login-chain'
		const LOGIN_CHAINS = [
		  { id: 'off', label: '独立' },
		  { id: 'on', label: '连播' },
		]
		const LOGIN_PHOTO_KEY = 'dsh-550c-boot:login-photo'
		// 身份卡二维码：存的是【位矩阵载荷】（模块数:base64 的位），不是图片。
		// 这样一是不占空间（25x25 只有 110 个字符），二是动画页不用带编码器。
		const LOGIN_QR_KEY = 'dsh-550c-boot:login-qr'
		const LOGIN_QR_TEXT_KEY = 'dsh-550c-boot:login-qr-text'
		/* 身份卡上还能 DIY 的字段：[参数名, 标签, 默认值] */
		const LOGIN_CARD_KEYS = [
		  ['en', '英文名 / 拼音', ''],
		  ['post', '职务 / 所属单位', ''],
		  ['level', '授权等级', 'LEVEL 3 · 生活区通行'],
		  ['issuer', '签发机构', 'UEG 联合政府 · 身份管理局'],
		  ['valid', '有效期', '本次会话 · 随登出失效'],
		  ['scope', '许可范围', '550C 终端 · 只读查询'],
		  ['bio', '生物特征', '虹膜 · 指纹'],
		]
		const LOGIN_CARD_KEY = (name) => 'dsh-550c-boot:login-card:' + name   // 模板字符串不能用：build 会把 src/*.js 插进模板字符串
		const LOGIN_USER_KEY = 'dsh-550c-boot:login-user'
		const LOGIN_SPEED_KEY = 'dsh-550c-boot:login-speed'
		const LOGIN_DONE_EVENT = 'dsh550c:login-done'
		const LOGIN_SHEET_ID = 'dsh-550c-boot-login-sheet'

		/** Per-step ceiling when there is no voice to wait for. */
		const LOGIN_STEP_MS = { slow: 3400, normal: 2200, fast: 1200 }
		/** How long the wash holds before the board wipes on. */
		const WASH_MS = { slow: 1500, normal: 1100, fast: 750 }

		const LOGIN_SPEEDS = [
		  { id: 'slow', label: '慢' },
		  { id: 'normal', label: '标准' },
		  { id: 'fast', label: '快' },
		]

		/** The four phosphor schemes, mirroring the splash so the two read as one machine. */
		const LOGIN_SCHEMES = {
		  amber: { ink: '#e8a020', dim: '#8a6a24', bg: '#050403', deep: '#0b0906' },
		  green: { ink: '#3ddc84', dim: '#25764a', bg: '#030604', deep: '#08120c' },
		  cyan: { ink: '#3fd8e0', dim: '#1f6f76', bg: '#020607', deep: '#07131a' },
		  white: { ink: '#e8eef4', dim: '#8b98a6', bg: '#04050a', deep: '#0b0f18' },
		}

		/** An abstract emblem, drawn as one continuous path so it can be stroke-drawn. */
		const EMBLEM_PATH =
		  'M32 4 L58 18 L58 46 L32 60 L6 46 L6 18 Z M32 14 L18 22 L18 42 L32 50 L46 42 L46 22 Z M32 24 L32 40 M24 32 L40 32'


		function readLoginScreen() {
		  try {
		    const raw = window.localStorage.getItem(LOGIN_KEY)
		    return LOGIN_VALUES.includes(raw) ? raw : 'off'
		  } catch {
		    return 'off'
		  }
		}

		function writeLoginScreen(screen) {
		  try {
		    window.localStorage.setItem(LOGIN_KEY, LOGIN_VALUES.includes(screen) ? screen : 'off')
		  } catch {
		    /* private mode */
		  }
		}

		function readLoginVoice() {
		  const stored = readLoginPref(LOGIN_VOICE_KEY, 'off')
		  if (stored === 'off' || stored === 'female' || stored === 'male') return stored
		  // 过渡版本留下的 system 档位平滑迁回女声。
		  return 'female'
		}

		function readLoginVoiceLang() {
		  return readLoginPref(LOGIN_VOICE_LANG_KEY, 'en') === 'zh' ? 'zh' : 'en'
		}

		function readLoginChain() {
		  return readLoginPref(LOGIN_CHAIN_KEY, 'off') === 'on' ? 'on' : 'off'
		}

		function writeLoginChain(value) {
		  writeLoginPref(LOGIN_CHAIN_KEY, value === 'on' ? 'on' : 'off')
		}

		function readLoginPref(key, fallback) {
		  try {
		    const raw = window.localStorage.getItem(key)
		    return raw === null || raw === '' ? fallback : raw
		  } catch {
		    return fallback
		  }
		}

		function writeLoginPref(key, value) {
		  try {
		    window.localStorage.setItem(key, String(value))
		  } catch {
		    /* private mode */
		  }
		}

		function loginTheme(id, schemeId) {
		  const theme = LOGIN_THEMES.find((candidate) => candidate.id === id) ?? LOGIN_THEMES[0]
		  if (theme.id !== '550c') return theme
		  const scheme = LOGIN_SCHEMES[schemeId] ?? LOGIN_SCHEMES.amber
		  return {
		    ...theme,
		    vars: {
		      ...theme.vars,
		      '--bg': scheme.bg,
		      '--bg-deep': scheme.deep,
		      '--ink': scheme.ink,
		      '--ink-dim': scheme.dim,
		      '--accent': scheme.ink,
		      '--line': scheme.ink + '47',
		      '--glow': scheme.ink + '73',
		    },
		  }
		}

		function ensureLoginSheet() {
		  if (document.getElementById(LOGIN_SHEET_ID) !== null) return
		  const style = document.createElement('style')
		  style.id = LOGIN_SHEET_ID
		  style.textContent = [
		    'body>.dsh550c-login{position:fixed !important;inset:0 !important;z-index:2147483085 !important;',
		    'background:var(--bg,#050403) !important;pointer-events:auto !important;opacity:1;',
		    'transition:opacity 420ms cubic-bezier(.4,0,.2,1)}',
		    'body>.dsh550c-login.dsh550c-login-out{opacity:0;pointer-events:none !important}',
		    '@media (prefers-reduced-motion: reduce){body>.dsh550c-login{transition:none}}',
		  ].join('')
		  document.head.appendChild(style)
		}


		let liveLogin = null
		// 登录相位只走一次。splash 被摘掉或重复触发时，UEG 否则会一遍遍重播，
		// 表现就是进不去对话界面、动画循环播放。
		let loginPhaseDone = false

		/**
		 * Mount the login phase. Returns a disposer, or null when it is switched off.
		 * `force` is what the settings preview button uses.
		 */

		/** The settings row: which login screen, speed, operator name and a preview. */
		/**
		 * 「550C」设置页的外壳：这个系列（boot / skin / …）共用同一个入口。
		 * 页与子插槽都由本插件声明，所以 skin 没装 / 被关掉时，boot 的设置行照样在。
		 * skin 也注册同一个 id（550c）—— 插槽按 id 唯一，同时在场也只会有一个标签。
		 */
		/** 页面顶部可选的分组：以后再加启动动画，就往这里加一项 + 一个插槽。 */


		/**
		 * jsQR 的多尺度重试目标（长边像素）。
		 *
		 * 为什么要试这么多档：同一张微信二维码，原尺寸（968×1433）解不出，
		 * 缩到约 900px 才成功；太小的图又需要放大。命中即止，最后再补一次原尺寸。
		 * 删档之前先拿真图各试一遍 —— 这几个数是实测出来的，不是凑的。
		 */
		const QR_DECODE_TARGETS = [900, 700, 1100, 1400]

		/** 头像控件插在哪个字段之后（保持原来的视觉顺序：姓名 → 拼音 → 职务 → 头像）。 */
		const CARD_PHOTO_AFTER = 'post'

		/**
		 * 按需加载插件自己的二维码脚本（编码器 / 解码器）。
		 *
		 * 这两个脚本住在插件静态目录里（宿主以 /ueg/assets/ 提供），登录动画页不会加载它们，
		 * 只有设置页真的要用时才拉。同一个脚本只插一次：`data-dsh550c-qr` 是去重标记。
		 *
		 * 【回归记录 2026-10-26】0.5.2 拆 LoginRow 时，这个函数原本是组件内的 const，
		 * 被整段删掉却没搬到模块级 —— 结果链接生成与图片识别全废（调用点还在，定义没了）。
		 * 现在放在模块级；test-host 有一条断言钉着"定义必须存在"。
		 */
		function loadQrScript(name) {
		  return new Promise((resolve, reject) => {
		    const url = '/ueg/assets/' + name
		    const exist = document.querySelector('script[data-dsh550c-qr="' + name + '"]')
		    if (exist) {
		      resolve()
		      return
		    }
		    const el = document.createElement('script')
		    el.src = url
		    el.async = true
		    el.setAttribute('data-dsh550c-qr', name)
		    el.onload = () => resolve()
		    el.onerror = () => reject(new Error('加载失败：' + url))
		    document.head.appendChild(el)
		  })
		}

		/**
		 * 从一张图片里识别二维码。**不碰组件状态**：输入 File，返回结果。
		 *
		 * 抽出来的原因：多尺度重试是本文件最值得单测的一段逻辑
		 * （同一张微信二维码，原尺寸解不出、缩到约 900px 才成功），
		 * 而它原来内联在 LoginRow 里，只能靠手点界面验。
		 *
		 * @returns Promise<{ ok: true, text: string } | { ok: false, reason: string }>
		 */
		async function decodeQrImage(file) {
		  try {
		    if (typeof window.jsQR !== 'function') await loadQrScript('jsqr.js')
		    const dataUrl = await new Promise((resolve, reject) => {
		      const reader = new FileReader()
		      reader.onload = () => resolve(String(reader.result))
		      reader.onerror = () => reject(new Error('读取图片失败'))
		      reader.readAsDataURL(file)
		    })
		    const image = await new Promise((resolve, reject) => {
		      const img = new Image()
		      img.onload = () => resolve(img)
		      img.onerror = () => reject(new Error('图片解析失败'))
		      img.src = dataUrl
		    })
		    // jsQR 对图片尺寸很敏感：按几个不同的长边尺寸各试一次，命中即止；都不行再提示。
		    const longSide = Math.max(image.width, image.height)
		    const targets = QR_DECODE_TARGETS.concat([longSide])
		    for (const target of targets) {
		      const scale = Math.min(3, target / longSide)
		      const w = Math.max(1, Math.round(image.width * scale))
		      const h = Math.max(1, Math.round(image.height * scale))
		      const canvas = document.createElement('canvas')
		      canvas.width = w
		      canvas.height = h
		      const context = canvas.getContext('2d')
		      context.drawImage(image, 0, 0, w, h)
		      const pixels = context.getImageData(0, 0, w, h)
		      let result = null
		      try {
		        result = window.jsQR(pixels.data, w, h, { inversionAttempts: 'attemptBoth' })
		      } catch (error) {
		        result = null
		      }
		      if (result !== null && result.data) return { ok: true, text: result.data }
		    }
		    return { ok: false, reason: '没识别出二维码，换一张清晰、四周留白的图试试' }
		  } catch (error) {
		    return { ok: false, reason: '识别失败：' + error.message }
		  }
		}

		/** 把一张文本编码成位矩阵载荷（模块数:base64 的位），存进 localStorage 而不是存图片。 */
		function makeQrPayload(text) {
		  const qr = window.qrcode(0, 'M')
		  qr.addData(text, 'Byte')
		  qr.make()
		  const count = qr.getModuleCount()
		  const bytes = new Uint8Array(Math.ceil((count * count) / 8))
		  for (let y = 0; y < count; y += 1) {
		    for (let x = 0; x < count; x += 1) {
		      if (!qr.isDark(y, x)) continue
		      const index = y * count + x
		      bytes[index >> 3] |= 1 << (7 - (index & 7))
		    }
		  }
		  let binary = ''
		  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
		  return count + ':' + window.btoa(binary)
		}

		/**
		 * 「登录授权界面」设置行。
		 *
		 * 原来是一个 340 行的函数：三组胶囊、二维码（生成 / 清除 / 识别）、七个卡片字段、
		 * 头像，全挤在一起。现在拆成外壳 + 五个子组件：
		 *
		 *   LoginRow        外壳：三组档位与头像的状态、拼装
		 *   ScreenModeRow   关闭 / UEG
		 *   AutoplayRow     自动 / 手动
		 *   VoiceRow        关闭 / 女声 / 男声
		 *   QrRow           二维码：生成 / 清除 / 选图识别（状态自带，外壳不需要知道）
		 *   CardFields      姓名 + 七个卡片字段 + 头像 + 预览按钮
		 *
		 * 规矩同 music：子组件不各自读存储，值由外壳下发、写入由外壳的回调完成。
		 */
		function LoginRow() {
		  const [screen, setScreen] = React.useState(readLoginScreen)
		  const [user, setUser] = React.useState(() => readLoginPref(LOGIN_USER_KEY, ''))
		  const [voice, setVoice] = React.useState(readLoginVoice)
		  const [voiceLang, setVoiceLang] = React.useState(readLoginVoiceLang)
		  const [photo, setPhoto] = React.useState(() => readLoginPref(LOGIN_PHOTO_KEY, ''))
		  const [autoplay, setAutoplay] = React.useState(() => readLoginPref(LOGIN_AUTOPLAY_KEY, 'on'))
		  const [chain, setChain] = React.useState(readLoginChain)
		  const [hint, setHint] = React.useState('')

		  React.useEffect(() => {
		    const sync = () => {
		      setScreen(readLoginScreen())
		      setChain(readLoginChain())
		    }
		    window.addEventListener('dsh550c:boot-mode-changed', sync)
		    return () => window.removeEventListener('dsh550c:boot-mode-changed', sync)
		  }, [])

		  const choose = (next) => {
		    const notes = []
		    if (next !== 'off' && readLoginChain() !== 'on') {
		      if (typeof readMode === 'function' && readMode() !== 'off') {
		        writeMode('off')
		        notes.push('550C 片头')
		      }
		    }
		    writeLoginScreen(next)
		    setScreen(readLoginScreen())
		    setHint(notes.length > 0 ? '已自动关闭 ' + notes.join('、') + '，避免开机重复播放。' : '')
		    if (typeof notifyBootSummary === 'function') notifyBootSummary()
		  }
		  const chooseAutoplay = (next) => {
		    writeLoginPref(LOGIN_AUTOPLAY_KEY, next)
		    setAutoplay(next)
		  }
		  const chooseChain = (next) => {
		    writeLoginChain(next)
		    setChain(readLoginChain())
		    if (next === 'on' && screen === 'ueg' && typeof readMode === 'function' && readMode() === 'off') {
		      writeMode('simple')
		      setHint('已开启连播并自动恢复 550C 简易片头，启动时将先播片头再接 UEG 授权。')
		    } else if (next === 'off' && screen === 'ueg' && typeof readMode === 'function' && readMode() !== 'off') {
		      writeMode('off')
		      setHint('已切回独立模式并关闭 550C 片头，避免重复播放。')
		    } else {
		      setHint('')
		    }
		    if (typeof notifyBootSummary === 'function') notifyBootSummary()
		  }
		  const chooseVoice = (next) => {
		    writeLoginPref(LOGIN_VOICE_KEY, next)
		    setVoice(next)
		  }
		  const chooseVoiceLang = (next) => {
		    writeLoginPref(LOGIN_VOICE_LANG_KEY, next)
		    setVoiceLang(next)
		  }
		  const preview = () => mountLoginGate(screen === 'off' ? 'ueg' : screen)

		  return React.createElement(
		    'div',
		    { className: 'dsh550c-stack' },
		    React.createElement(SectionHead, { title: 'UEG 访问授权' }),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, '登录授权界面'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, '过曝洗白 → 底板擦出 → 五步授权 → 色散揭幕；点击或 Enter 推进，Esc 跳过。'),
		        hint !== '' ? React.createElement('div', { className: 'dsh550c-note up' }, hint) : null,
		      ),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-ctrl dsh550c-boot-controls' },
		        React.createElement(ScreenModeRow, { screen: screen, onChoose: choose }),
		        React.createElement('button', { type: 'button', className: 'dsh550c-preview primary', onClick: preview }, '预览'),
		      ),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, '播放节奏'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, '选择自动推进或每幕手动点击确认。'),
		      ),
		      React.createElement('div', { className: 'dsh550c-row-ctrl' }, React.createElement(AutoplayRow, { autoplay: autoplay, onChoose: chooseAutoplay })),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, '与 550C 片头衔接'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, '默认仅播 UEG；选「连播」可先播 550C 片头，收尾后自动衔接 UEG 授权。'),
		      ),
		      React.createElement('div', { className: 'dsh550c-row-ctrl' }, React.createElement(ChainRow, { chain: chain, onChoose: chooseChain })),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-text' },
		        React.createElement('div', { className: 'dsh550c-row-title' }, '授权播报配音'),
		        React.createElement('div', { className: 'dsh550c-row-desc' }, '内置 MiMo 合成中/英双语与女/男双音色配音；离线异常时自动回落系统语音。'),
		      ),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-ctrl dsh550c-boot-controls' },
		        React.createElement(VoiceRow, { voice: voice, onChoose: chooseVoice }),
		        React.createElement(VoiceLangRow, { lang: voiceLang, onChoose: chooseVoiceLang }),
		      ),
		    ),
		    React.createElement(SectionHead, { title: '身份卡二维码' }),
		    React.createElement(QrRow),
		    React.createElement(SectionHead, { title: '身份卡信息 DIY' }),
		    React.createElement(CardFields, { user: user, onUser: setUser, photo: photo, onPhoto: setPhoto, onPreview: preview }),
		  )
		}

		/** 档位胶囊：关闭 / UEG（550C 那一档已删，LOGIN_THEMES 里仍留着主题定义）。 */
		function ScreenModeRow(props) {
		  const options = [
		    { value: 'off', label: '关闭' },
		    ...LOGIN_THEMES.filter((theme) => theme.id !== '550c').map((theme) => ({ value: theme.id, label: theme.label.split(' ')[0] })),
		  ]
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-seg' },
		    options.map((option) =>
		      React.createElement(
		        'button',
		        {
		          key: option.value,
		          type: 'button',
		          className: props.screen === option.value ? 'on' : '',
		          // 不禁用，只在该拦的时候拦 —— 禁用会让「当前档位明明是关闭」的人也点不动这一档。
		          onClick: () => props.onChoose(option.value),
		        },
		        option.label,
		      ),
		    ),
		  )
		}

		/** 自动播放：自动 / 手动 —— 有人不想点第一幕那个按钮，这个开关交给他决定。 */
		function AutoplayRow(props) {
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-seg' },
		    LOGIN_AUTOPLAYS.map((option) =>
		      React.createElement(
		        'button',
		        {
		          key: option.id,
		          type: 'button',
		          className: props.autoplay === option.id ? 'on' : '',
		          onClick: () => props.onChoose(option.id),
		        },
		        option.label,
		      ),
		    ),
		  )
		}

		/** 片头衔接：独立（默认，只播 UEG）/ 连播（先播 550C 片头再无缝进 UEG）。 */
		function ChainRow(props) {
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-seg' },
		    LOGIN_CHAINS.map((option) =>
		      React.createElement(
		        'button',
		        {
		          key: option.id,
		          type: 'button',
		          className: props.chain === option.id ? 'on' : '',
		          onClick: () => props.onChoose(option.id),
		        },
		        option.label,
		      ),
		    ),
		  )
		}

		/** 配音：关闭 / 女声 / 男声。 */
		function VoiceRow(props) {
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-seg' },
		    LOGIN_VOICES.map((option) =>
		      React.createElement(
		        'button',
		        {
		          key: option.id,
		          type: 'button',
		          className: props.voice === option.id ? 'on' : '',
		          onClick: () => props.onChoose(option.id),
		        },
		        option.label,
		      ),
		    ),
		  )
		}

		/** 配音语言：英文 / 中文。 */
		function VoiceLangRow(props) {
		  return React.createElement(
		    'div',
		    { className: 'dsh550c-seg' },
		    LOGIN_VOICE_LANGS.map((option) =>
		      React.createElement(
		        'button',
		        {
		          key: option.id,
		          type: 'button',
		          className: props.lang === option.id ? 'on' : '',
		          onClick: () => props.onChoose(option.id),
		        },
		        option.label,
		      ),
		    ),
		  )
		}

		/**
		 * 身份卡二维码：填内容 → 本机编码成位矩阵；也可以选一张现成的二维码图片本机识别。
		 * 两条路都不联网。状态是这一块自己的 —— 外壳不需要知道用户在输入什么。
		 */
		function QrRow() {
		  const [text, setText] = React.useState(() => readLoginPref(LOGIN_QR_TEXT_KEY, ''))
		  const [status, setStatus] = React.useState(() => {
		    const saved = readLoginPref(LOGIN_QR_KEY, '')
		    return saved === '' ? '未设置 · 用证件编号生成装饰点阵' : '已设置 · ' + saved.split(':')[0] + '×' + saved.split(':')[0]
		  })

		  const apply = async () => {
		    const next = text.trim()
		    if (next === '') {
		      writeLoginPref(LOGIN_QR_KEY, '')
		      writeLoginPref(LOGIN_QR_TEXT_KEY, '')
		      setStatus('未设置：用证件编号生成的装饰点阵')
		      return
		    }
		    if (next.length > 400) {
		      window.alert('内容太长了，二维码会太密扫不出，建议 80 个字符以内')
		      return
		    }
		    setStatus('正在生成…')
		    try {
		      if (typeof window.qrcode !== 'function') await loadQrScript('qrcode-gen.js')
		      const payload = makeQrPayload(next)
		      writeLoginPref(LOGIN_QR_KEY, payload)
		      writeLoginPref(LOGIN_QR_TEXT_KEY, next)
		      const count = payload.split(':')[0]
		      setStatus('已生成 ' + count + 'x' + count + '，共 ' + text.length + ' 个字符')
		    } catch (error) {
		      setStatus('生成失败：' + error.message)
		    }
		  }

		  const clear = () => {
		    writeLoginPref(LOGIN_QR_KEY, '')
		    writeLoginPref(LOGIN_QR_TEXT_KEY, '')
		    setText('')
		    setStatus('未设置：用证件编号生成的装饰点阵')
		  }

		  const pickImage = async (event) => {
		    const file = event.target.files && event.target.files[0]
		    if (!file) return
		    setStatus('正在识别图片…')
		    const result = await decodeQrImage(file)
		    if (!result.ok) {
		      setStatus(result.reason)
		      return
		    }
		    setText(result.text)
		    setStatus('识别成功，点「生成」生效')
		  }

		  return React.createElement(
		    'div',
		    { className: 'dsh550c-row' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-text' },
		      React.createElement('div', { className: 'dsh550c-row-title' }, '二维码内容'),
		      React.createElement('div', { className: 'dsh550c-row-desc' }, status),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-ctrl', style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', flex: '1 1 320px', minWidth: 0 } },
		      React.createElement('input', {
		        className: 'dsh550c-input',
		        style: { flex: '1 1 200px', minWidth: 0 },
		        type: 'text',
		        value: text,
		        placeholder: '链接 / 文本，留空＝默认装饰码',
		        onChange: (event) => setText(event.target.value),
		      }),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-seg' },
		        React.createElement('button', { type: 'button', onClick: () => { apply() } }, '生成'),
		        React.createElement('button', { type: 'button', onClick: clear }, '清除'),
		      ),
		      React.createElement('input', {
		        className: 'dsh550c-input',
		        type: 'file',
		        accept: 'image/*',
		        title: '选一张二维码图片，本地识别出内容',
		        onChange: pickImage,
		      }),
		    ),
		  )
		}

		/**
		 * 身份卡字段：姓名 + LOGIN_CARD_KEYS 里的七项 + 头像，每格带独立标题标签。
		 */
		function CardFields(props) {
		  const children = []

		  children.push(
		    React.createElement(
		      'label',
		      { key: 'name', className: 'dsh550c-field' },
		      React.createElement('span', { className: 'dsh550c-field-label' }, '操作员姓名'),
		      React.createElement('input', {
		        className: 'dsh550c-input',
		        type: 'text',
		        placeholder: '操作员姓名',
		        value: props.user,
		        onChange: (event) => {
		          props.onUser(event.target.value)
		          writeLoginPref(LOGIN_USER_KEY, event.target.value)
		        },
		      }),
		    ),
		  )

		  const photoPicked = (event) => {
		    const file = event.target.files && event.target.files[0]
		    if (!file) return
		    const reader = new FileReader()
		    reader.onload = () => {
		      const image = new Image()
		      image.onload = () => {
		        // 缩到 256px 再存 data URL：localStorage 装得下，也不必把长 base64 塞进 iframe 的 query。
		        const side = 256
		        const canvas = document.createElement('canvas')
		        canvas.width = side
		        canvas.height = side
		        const context = canvas.getContext('2d')
		        const scale = Math.max(side / image.width, side / image.height)
		        const w = image.width * scale
		        const h = image.height * scale
		        context.drawImage(image, (side - w) / 2, (side - h) / 2, w, h)
		        try {
		          const data = canvas.toDataURL('image/jpeg', 0.85)
		          writeLoginPref(LOGIN_PHOTO_KEY, data)
		          props.onPhoto(data)
		        } catch (error) {
		          /* 取图失败就不改 */
		        }
		      }
		      image.src = String(reader.result)
		    }
		    reader.readAsDataURL(file)
		  }

		  for (const field of LOGIN_CARD_KEYS) {
		    const name = field[0]
		    children.push(
		      React.createElement(
		        'label',
		        { key: name, className: 'dsh550c-field' },
		        React.createElement('span', { className: 'dsh550c-field-label' }, field[1]),
		        React.createElement('input', {
		          className: 'dsh550c-input',
		          type: 'text',
		          placeholder: field[2] !== '' ? field[2] : field[1],
		          defaultValue: readLoginPref(LOGIN_CARD_KEY(name), ''),
		          onChange: (event) => writeLoginPref(LOGIN_CARD_KEY(name), event.target.value),
		        }),
		      ),
		    )
		    // 头像保持在原来的位置（职务之后），并排带预览缩略图。
		    if (name === CARD_PHOTO_AFTER) {
		      children.push(
		        React.createElement(
		          'label',
		          { key: 'photo-file', className: 'dsh550c-field' },
		          React.createElement('span', { className: 'dsh550c-field-label' }, '证件头像'),
		          React.createElement(
		            'div',
		            { className: 'dsh550c-field-photo' },
		            React.createElement('input', {
		              className: 'dsh550c-input',
		              type: 'file',
		              accept: 'image/*',
		              onChange: photoPicked,
		            }),
		            props.photo !== ''
		              ? React.createElement('img', {
		                  key: 'photo-preview',
		                  src: props.photo,
		                  alt: '头像预览',
		                })
		              : null,
		          ),
		        ),
		      )
		    }
		  }

		  return React.createElement('div', { className: 'dsh550c-card-fields' }, children)
		}

		/**
		 * The phase hook the splash calls when it has finished fading out: this is what
		 * keeps the two acts from overlapping. Safe to call when nothing is enabled.
		 */
		function startLoginPhase() {
		  if (loginPhaseDone) return
		  loginPhaseDone = true
		  if (liveLogin !== null) return
		  mountLoginGate(null)
		  document.dispatchEvent(new CustomEvent('dsh550c:boot-done'))
		}
		//#endregion

		//#region src/rows.js
		/**
		 * 「550C」设置页里的三个行组件：外观行、版本行、配色行。
		 *
		 * 都是纯 UI，和插件装载逻辑（apply / mountOverlay / adaptCaption）分开 ——
		 * client.js 原本 971 行，这三兄弟就占了三分之一。
		 *
		 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
		 * 所以【绝对不能出现反引号或美元加大括号】。
		 */

		/** The General-settings row: mode segmented control + a preview button. */
		function SettingsRow() {
		  const [mode, setMode] = React.useState(readMode)
		  const [hint, setHint] = React.useState('')

		  React.useEffect(() => {
		    ensureRowStyle()
		    const sync = () => setMode(readMode())
		    window.addEventListener('dsh550c:boot-mode-changed', sync)
		    return () => window.removeEventListener('dsh550c:boot-mode-changed', sync)
		  }, [])

		  const choose = React.useCallback((next) => {
		    const notes = []
		    const chained = typeof readLoginChain === 'function' && readLoginChain() === 'on'
		    if (next !== 'off' && !chained) {
		      if (typeof readLoginScreen === 'function' && readLoginScreen() !== 'off') {
		        writeLoginScreen('off')
		        notes.push('UEG 授权')
		      }
		    }
		    writeMode(next)
		    setMode(next)
		    setHint(notes.length > 0 ? '已自动关闭 ' + notes.join('、') + '，避免开机重复播放。' : '')
		    if (typeof notifyBootSummary === 'function') notifyBootSummary()
		  }, [])

		  const options = [
		    { value: 'off', label: '关闭' },
		    { value: 'simple', label: '简易' },
		    { value: 'full', label: '完整' },
		  ]

		  return React.createElement(
		    'div',
		    { className: 'dsh550c-row' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-text' },
		      React.createElement('div', { className: 'dsh550c-row-title' }, '550C 开机动画'),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-desc' },
		        '启动时播放 550C 片头；完整模式可用点击或 Esc 跳过。',
		      ),
		      hint !== '' ? React.createElement('div', { className: 'dsh550c-note up' }, hint) : null,
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-ctrl dsh550c-boot-controls' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-seg', role: 'group', 'aria-label': '片头档位' },
		        options.map((option) =>
		          React.createElement(
		            'button',
		            {
		              key: option.value,
		              type: 'button',
		              className: mode === option.value ? 'on' : '',
		              'aria-pressed': mode === option.value,
		              onClick: () => choose(option.value),
		            },
		            option.label,
		          ),
		        ),
		      ),
		      React.createElement(
		        'button',
		        { type: 'button', className: 'dsh550c-preview primary', onClick: () => mountOverlay(true) },
		        '预览',
		      ),
		    ),
		  )
		}

		/** 550C 片头播放倍速行：0.75× / 1× / 1.5× / 2×，默认 1× 原作速度。 */
		function SpeedRow() {
		  const [speed, setSpeed] = React.useState(readSpeed)

		  React.useEffect(() => {
		    ensureRowStyle()
		  }, [])

		  const choose = React.useCallback((next) => {
		    writeSpeed(next)
		    setSpeed(readSpeed())
		  }, [])

		  return React.createElement(
		    'div',
		    { className: 'dsh550c-row' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-text' },
		      React.createElement('div', { className: 'dsh550c-row-title' }, '播放倍速'),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-desc' },
		        '调节 550C 片头的播放节奏；默认 1× 为原作速度，切换后点上方「预览」即可体验。',
		      ),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-ctrl' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-seg', role: 'group', 'aria-label': '550C 片头播放倍速' },
		        SPEED_VALUES.map((value) =>
		          React.createElement(
		            'button',
		            {
		              key: String(value),
		              type: 'button',
		              className: speed === value ? 'on' : '',
		              'aria-pressed': speed === value,
		              onClick: () => choose(value),
		            },
		            String(value) + '×',
		          ),
		        ),
		      ),
		    ),
		  )
		}

		/**
		 * The version row: what is installed, whether anything newer exists, and — when
		 * the host is allowed to do it — the update itself.
		 *
		 * DSH has no plugin updater of its own (the inventory surface is read-only), so
		 * this is the one place a user can ask. Both calls go to the HOST half's routes
		 * (`GET /dsh-550c-boot/update`, `POST /dsh-550c-boot/update/apply`), not to the
		 * registry: the served document's CSP is restrictive and the host process already
		 * owns outbound network access, so same-origin calls keep the client free of CORS
		 * and CSP questions. The check reads npm (the host tries the npmmirror mirror
		 * first, then the official registry); the update runs the profile's own package
		 * manager through the DSH CLI, which is the only supported way to change a
		 * profile's plugins. Nothing happens until a button is pressed.
		 */
		function VersionRow() {
		  const view = useVersionCheck()
		  const payload = view.state.payload
		  const outdated = view.state.status === 'done' && payload !== null && payload.state === 'outdated'
		  const canApply = payload?.canApply === true
		  // 宿主半边随进程启动加载，客户端半边随页面刷新加载 —— 刷新过页面但没重启客户端时，
		  // 这一行会显示出来，而宿主那边根本没有这两条路由。
		  const hostStale = view.current === null
		  const note = versionNote({
		    state: view.state,
		    applying: view.applying,
		    copied: view.copied,
		    payload: payload,
		    outdated: outdated,
		    canApply: canApply,
		    current: view.current,
		    onOpenPage: view.openPackagePage,
		    onCopy: view.copy,
		  })

		  return React.createElement(
		    'div',
		    { className: 'dsh550c-row' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-text' },
		      React.createElement('div', { className: 'dsh550c-row-title' }, '版本与更新'),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-desc' },
		        view.current === null ? '从 npm 查询最新版本。' : '当前 v' + view.current + '，从 npm 查询最新版本。',
		      ),
		      hostStale && view.state.status === 'idle'
		        ? React.createElement('div', { className: 'dsh550c-note bad' }, '宿主半边是旧版本，重启客户端后可用。')
		        : null,
		      note,
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-ctrl' },
		      React.createElement(
		        'button',
		        {
		          type: 'button',
		          className: 'dsh550c-preview',
		          disabled: view.state.status === 'checking',
		          onClick: view.check,
		        },
		        view.state.status === 'checking' ? '检查中…' : '检查更新',
		      ),
		      outdated && canApply && view.applying.status !== 'done'
		        ? React.createElement(
		            'button',
		            {
		              type: 'button',
		              className: 'dsh550c-preview',
		              disabled: view.applying.status === 'running',
		              onClick: view.apply,
		            },
		            view.applying.status === 'running' ? '更新中…' : '立即更新',
		          )
		        : null,
		    ),
		  )
		}

		/**
		 * 版本行的状态与动作。
		 *
		 * 抽出来的理由和 MusicRow 一样：一堆状态 + 四个回调留在渲染函数里，
		 * 外壳很快又会长回两百行。这里只管"状态怎么变"，不管"长什么样"。
		 */
		function useVersionCheck() {
		  const [current] = React.useState(() =>
		    typeof window[VERSION_GLOBAL] === 'string' && window[VERSION_GLOBAL] !== '' ? window[VERSION_GLOBAL] : null,
		  )
		  const [state, setState] = React.useState({ status: 'idle', payload: null, error: null })
		  const [applying, setApplying] = React.useState({ status: 'idle', result: null })
		  const [copied, setCopied] = React.useState(false)

		  React.useEffect(() => {
		    ensureRowStyle()
		  }, [])

		  const check = React.useCallback(() => {
		    setState({ status: 'checking', payload: null, error: null })
		    setApplying({ status: 'idle', result: null })
		    setCopied(false)
		    let failed = false
		    fetch(UPDATE_ROUTE, { headers: { accept: 'application/json' } })
		      .then((response) => {
		        if (!response.ok) throw new Error('HTTP ' + String(response.status))
		        return response.json()
		      })
		      .then((payload) => {
		        if (!failed) setState({ status: 'done', payload: payload, error: null })
		      })
		      .catch((error) => {
		        failed = true
		        setState({ status: 'failed', payload: null, error: String(error?.message ?? error) })
		      })
		  }, [])

		  const apply = React.useCallback(() => {
		    setApplying({ status: 'running', result: null })
		    fetch(APPLY_ROUTE, { method: 'POST', headers: { accept: 'application/json' } })
		      .then((response) => response.json().then((payload) => ({ ok: response.ok, payload: payload })))
		      .then((answer) => setApplying({ status: answer.payload?.ok === true ? 'done' : 'failed', result: answer.payload }))
		      .catch((error) => setApplying({ status: 'failed', result: { hint: String(error?.message ?? error) } }))
		  }, [])

		  const copy = React.useCallback((text) => {
		    setCopied(false)
		    try {
		      const clipboard = navigator.clipboard
		      if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
		        clipboard.writeText(text).then(
		          () => setCopied(true),
		          () => setCopied(false),
		        )
		      }
		    } catch (error) {
		      /* 剪贴板拒绝：页面上有明文可手动选中 */
		    }
		  }, [])

		  const openPackagePage = React.useCallback(() => {
		    const url = state.payload?.url ?? PACKAGE_URL
		    try {
		      window.open(url, '_blank', 'noopener,noreferrer')
		    } catch (error) {
		      /* 弹窗被拦不值得报错：URL 本来就是公开的 */
		    }
		  }, [state.payload])

		  return {
		    current: current,
		    state: state,
		    applying: applying,
		    copied: copied,
		    check: check,
		    apply: apply,
		    copy: copy,
		    openPackagePage: openPackagePage,
		  }
		}

		/**
		 * 版本行的说明文字：纯函数，同样的输入必然得到同样的输出。
		 *
		 * 八种形态，顺序就是优先级 —— 原来是一串 if/else if 嵌在渲染函数里，
		 * 既读不出"一共有几种状态"，也没法单独测。
		 */
		function versionNote(view) {
		  const state = view.state
		  const applying = view.applying
		  const payload = view.payload

		  if (state.status === 'checking') {
		    return React.createElement('div', { className: 'dsh550c-note' }, '检查中…')
		  }
		  if (state.status === 'failed') {
		    return React.createElement(
		      'div',
		      { className: 'dsh550c-note bad' },
		      /404/.test(state.error) ? '宿主半边是旧版本，重启客户端后可用。' : '检查失败：' + state.error,
		      React.createElement('button', { type: 'button', className: 'dsh550c-link', onClick: view.onOpenPage }, '打开 npm 页面'),
		    )
		  }
		  if (view.outdated && applying.status === 'running') {
		    return React.createElement('div', { className: 'dsh550c-note up' }, '更新中…')
		  }
		  if (view.outdated && applying.status === 'done') {
		    return React.createElement(
		      'div',
		      { className: 'dsh550c-note up' },
		      '已更新到 v' + String(applying.result?.version ?? payload.latest) + '，重启客户端生效。',
		    )
		  }
		  if (view.outdated && applying.status === 'failed') {
		    return React.createElement(
		      'div',
		      { className: 'dsh550c-note bad' },
		      String(applying.result?.hint ?? '更新失败。'),
		      React.createElement('button', { type: 'button', className: 'dsh550c-link', onClick: () => view.onCopy(INSTALL_SPEC) }, view.copied ? '已复制' : '复制包名'),
		    )
		  }
		  if (view.outdated) {
		    return React.createElement(
		      'div',
		      { className: 'dsh550c-note up' },
		      '有新版本 v' + String(payload.latest) + '。',
		      view.canApply
		        ? '点「立即更新」，然后重启客户端。'
		        : React.createElement(
		            'span',
		            null,
		            '在 设置 → 插件 里装 ',
		            React.createElement('span', { className: 'dsh550c-code' }, INSTALL_SPEC),
		            '，然后重启。',
		          ),
		      view.canApply
		        ? null
		        : React.createElement('button', { type: 'button', className: 'dsh550c-link', onClick: () => view.onCopy(INSTALL_SPEC) }, view.copied ? '已复制' : '复制包名'),
		    )
		  }
		  if (state.status === 'done') {
		    return React.createElement(
		      'div',
		      { className: 'dsh550c-note' },
		      payload !== null && payload.state === 'unknown'
		        ? '查不到最新版本。'
		        : '已是最新 v' + String(payload?.current ?? view.current ?? '?') + '。',
		      React.createElement('button', { type: 'button', className: 'dsh550c-link', onClick: view.onOpenPage }, '打开 npm 页面'),
		    )
		  }
		  return null
		}

		/**
		 * The colour-scheme row. Amber is the original author's palette — the default,
		 * and the only one that overrides nothing at all.
		 */
		function SchemeRow() {
		  const [scheme, setScheme] = React.useState(readScheme)

		  React.useEffect(() => {
		    ensureRowStyle()
		  }, [])

		  const choose = React.useCallback((next) => {
		    writeScheme(next)
		    setScheme(next)
		  }, [])

		  const options = [
		    { value: 'amber', label: '琥珀' },
		    { value: 'green', label: '绿' },
		    { value: 'cyan', label: '青' },
		    { value: 'white', label: '白' },
		  ]

		  return React.createElement(
		    'div',
		    { className: 'dsh550c-row' },
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-text' },
		      React.createElement('div', { className: 'dsh550c-row-title' }, '开机动画配色'),
		      React.createElement(
		        'div',
		        { className: 'dsh550c-row-desc' },
		        '琥珀是原作的配色，也是默认值。',
		      ),
		    ),
		    React.createElement(
		      'div',
		      { className: 'dsh550c-row-ctrl' },
		      React.createElement(
		        'div',
		        { className: 'dsh550c-seg' },
		        options.map((option) =>
		          React.createElement(
		            'button',
		            {
		              key: option.value,
		              type: 'button',
		              className: scheme === option.value ? 'on' : '',
		              onClick: () => choose(option.value),
		            },
		            option.label,
		          ),
		        ),
		      ),
		    ),
		  )
		}

		/**
		 * Mount both surfaces.
		 *
		 * Slot names are inlined as literals on purpose: the injector's pre-flight
		 * check reads register() calls statically and cannot follow a constant.
		 */
		//#endregion

		//#region src/client.js
		/**
		 * dsh-550c-boot — browser half.
		 *
		 * Two surfaces:
		 *
		 *   the splash            mounted IMPERATIVELY from apply(), not through a slot
		 *                         — see mountOverlay() for why that matters
		 *   550C 设置页           平等幂等注册（src/page-contract.js），行只落在三个子 slot
		 *
		 * The row is a plain React element (createElement, no JSX: the client loader
		 * hands this module `require`, and `react` is one of the externals it resolves —
		 * the same shape tsdown emits for the published client plugins). The splash is
		 * plain DOM in a shadow root, so the original page's generic class names
		 * (.w, .ln, .dt) cannot leak into DSH's own UI.
		 *
		 * The show plays once per client boot. `#app`'s markup is only mounted in full
		 * mode, and the splash never waits for anything: it plays to the end and then
		 * fades, whatever state the app behind it is in.
		 */

		const React = require('react')

		const MODE_KEY = 'dsh-550c-boot:mode'
		const MODE_VALUES = ['off', 'simple', 'full']
		const DEFAULT_MODE = 'simple'
		const SCHEME_KEY = 'dsh-550c-boot:scheme'
		/** Amber is the original author's palette and the default: choosing it clears
		 *  the data-scheme attribute entirely, so nothing is overridden. */
		const SCHEME_VALUES = ['amber', 'green', 'cyan', 'white']
		const DEFAULT_SCHEME = 'amber'
		const SPEED_KEY = 'dsh-550c-boot:speed'
		const SPEED_VALUES = [0.75, 1, 1.5, 2, 3]
		const DEFAULT_SPEED = 1
		/** Skip token: thrown through the show's awaits when the user skips. */
		const CANCELLED = Symbol('dsh-550c-cancelled')
		/** How long the whole hand-off takes: the content fade (200 ms) plus the delay
		 *  and the backdrop fade (200 + 420 ms). Must match :host(.dsh550c-out). */
		const FADE_MS = 620
		/**
		 * 550C → UEG 连播衔接时序（issue #12）：
		 *   ① 前景收黑（220ms）：只淡出 .dsh550c-stage，host 暗底保持 100% 不透明，绝不露出 DSH 桌面；
		 *   ② 底幕下挂 UEG（z-index 低一层）：等 UEG iframe load 完成首帧就位（上限 1200ms 兜底防卡死）；
		 *   ③ 交叉淡出（240ms）：把上层纯暗底平滑溶进 UEG 第一幕，全程 0ms 露桌面、0ms 白闪。
		 */
		const CHAIN_STAGE_FADE_MS = 220
		const CHAIN_REVEAL_MS = 240
		const CHAIN_UEG_WAIT_MS = 1200
		/**
		 * 片头**正常播完**时的音乐淡出时长（issue #10）。
		 *
		 * 比画面长得多：画面 620ms 收干净，声音再用 2.5 秒退场。跳过（Esc / 点击）
		 * 不适用——那时用户是要立刻进去，声音多留一秒都是干扰，仍旧 620ms。
		 */
		const BOOT_TAIL_FADE_MS = 2500
		const ROW_STYLE_ID = 'dsh-550c-boot-row-style'
		/** Handshake with the host half's first frame (see endFirstFrame + lib/index.js). */
		const FIRST_FRAME_GLOBAL = '__dsh550cFirstFrame'
		/** The host half's injected version (see lib/index.js VERSION_GLOBAL). */
		const VERSION_GLOBAL = '__dsh550cVersion'

		/**
		 * 片头时长的兜底值（毫秒）。这两个数不是拍的，也不是"哪个环境都能用"：
		 *
		 *   完整档  Web 端实测 14010ms、桌面端 17000ms
		 *           （同一个 bundle、同一份 CSS；差在窗口合成开销与 preload 的标题栏重测）
		 *   简易档  1× 时间线为 3950ms（Logo 3050ms + 停留 300ms + 收尾 600ms）
		 *
		 * 所以常量只当兜底：先按 dataset.platform 选载体，首次播完再把实测值写进
		 * localStorage，下次直接用实测值 —— 写死一边必然另一边偏（0.5.1 的教训）。
		 */
		const SPLASH_MS = {
		  simple: { web: 3950, desktop: 3950 },
		  full: { web: 14010, desktop: 17000 },
		}
		/** 实测时长的存储键前缀；完整键名 = 前缀 + 档位。 */
		const SPLASH_MS_KEY_PREFIX = 'dsh-550c-boot:splash-ms:'
		/** 只接受这个区间内的实测值：太小是跳过/异常，太大是看门狗，都不是"播完"。 */
		const SPLASH_MS_MIN = 1000
		const SPLASH_MS_MAX = 60000

		/** 桌面端才有 data-platform（Electron preload 写的），浏览器标签里没有。 */
		function meteredSplashMsDesktop() {
		  const platform = document.documentElement.dataset.platform
		  return platform !== undefined && platform !== ''
		}

		/** 读片头时长：上一轮实测 > 载体兜底。 */
		function readSplashMs(mode) {
		  const key = SPLASH_MS_KEY_PREFIX + mode
		  try {
		    const parsed = Number(window.localStorage.getItem(key))
		    if (Number.isFinite(parsed) && parsed >= SPLASH_MS_MIN && parsed <= SPLASH_MS_MAX) return parsed
		  } catch (error) {
		    /* private mode：读不到就用兜底 */
		  }
		  const table = SPLASH_MS[mode]
		  return meteredSplashMsDesktop() ? table.desktop : table.web
		}

		/** 写片头时长：只写合理值，写不进去就算了（下一轮继续用兜底）。 */
		function rememberSplashMs(mode, measured) {
		  if (!(Number.isFinite(measured) && measured >= SPLASH_MS_MIN && measured <= SPLASH_MS_MAX)) return
		  const key = SPLASH_MS_KEY_PREFIX + mode
		  try {
		    window.localStorage.setItem(key, String(Math.round(measured)))
		  } catch (error) {
		    /* private mode：这次学到的东西不留下来 */
		  }
		}
		/** The host half's update routes (see lib/index.js UPDATE_ROUTE / APPLY_ROUTE). */
		const UPDATE_ROUTE = '/dsh-550c-boot/update'
		const APPLY_ROUTE = '/dsh-550c-boot/update/apply'
		/** Where the row sends anyone the check cannot help. */
		const PACKAGE_URL = 'https://www.npmjs.com/package/dsh-550c-boot'
		/** What to install to get a newer build; works in the in-app box and in the CLI. */
		const INSTALL_SPEC = 'dsh-550c-boot@latest'
		/** The host-document sheet that makes the Desktop caption strip see-through. */
		const CAPTION_STYLE_ID = 'dsh-550c-boot-caption'
		/** The host-document sheet that owns the overlay's geometry, drag guard and band. */
		const HOST_SHEET_ID = 'dsh-550c-boot-host'

		/** The one live splash; the boot trigger and the preview button share it. */
		let liveOverlay = null
		/** Set while the plugin is being disabled, so the teardown does not start the login. */
		let pluginTornDown = false

		function readMode() {
		  try {
		    const raw = window.localStorage.getItem(MODE_KEY)
		    return MODE_VALUES.indexOf(raw) >= 0 ? raw : DEFAULT_MODE
		  } catch (error) {
		    return DEFAULT_MODE
		  }
		}

		function writeMode(mode) {
		  try {
		    window.localStorage.setItem(MODE_KEY, mode)
		  } catch (error) {
		    /* private mode: the choice simply does not persist */
		  }
		}

		function readScheme() {
		  try {
		    const raw = window.localStorage.getItem(SCHEME_KEY)
		    return SCHEME_VALUES.indexOf(raw) >= 0 ? raw : DEFAULT_SCHEME
		  } catch (error) {
		    return DEFAULT_SCHEME
		  }
		}

		function writeScheme(scheme) {
		  try {
		    window.localStorage.setItem(SCHEME_KEY, scheme)
		  } catch (error) {
		    /* private mode: the choice simply does not persist */
		  }
		}

		function readSpeed() {
		  try {
		    const parsed = Number(window.localStorage.getItem(SPEED_KEY))
		    return SPEED_VALUES.indexOf(parsed) >= 0 ? parsed : DEFAULT_SPEED
		  } catch (error) {
		    return DEFAULT_SPEED
		  }
		}

		function writeSpeed(speed) {
		  try {
		    const next = SPEED_VALUES.indexOf(Number(speed)) >= 0 ? Number(speed) : DEFAULT_SPEED
		    window.localStorage.setItem(SPEED_KEY, String(next))
		  } catch (error) {
		    /* private mode: the choice simply does not persist */
		  }
		}

		/** The overlay's own sheet: host geometry + the extracted animation styles. */
		const HOST_CSS = `
		:host{position:fixed;inset:0;display:block;box-sizing:border-box;z-index:2147483000;background:var(--bg,#050403)}
		/* The hand-off is deliberately two-phase, because a single cross-fade is ugly:
		   the port ends on a big, bright logo, and dissolving that straight into the
		   conversation page stamps a grey ghost of it over the UI for half a second
		   (measured frame by frame). So the CONTENT goes first — the logo and panels
		   fade into the splash's own background, which the host now paints itself — and
		   only then does that clean backdrop fade away to reveal the app. The backdrop
		   is read from the animation's own --bg, so both phases agree on the colour. */
		:host(.dsh550c-out){opacity:0;transition:opacity calc(420ms / var(--dsh550c-fade-rate, 1)) cubic-bezier(.4,0,.2,1) calc(200ms / var(--dsh550c-fade-rate, 1))}
		:host(.dsh550c-out) .dsh550c-stage{opacity:0;transition:opacity calc(200ms / var(--dsh550c-fade-rate, 1)) ease-out}
		:host(.dsh550c-out) .dsh550c-stage *,:host(.dsh550c-out) .dsh550c-stage *::after{animation-play-state:paused !important}
		/* 连播交接（issue #12）：只把前景收进纯暗底，host 自身绝不先透明 —— 等下层 UEG 就位再溶出。 */
		:host(.dsh550c-chain){opacity:1;transition:none}
		:host(.dsh550c-chain) .dsh550c-stage{opacity:0;transition:opacity calc(200ms / var(--dsh550c-fade-rate, 1)) ease-out}
		:host(.dsh550c-chain) .dsh550c-stage *,:host(.dsh550c-chain) .dsh550c-stage *::after{animation-play-state:paused !important}
		:host(.dsh550c-chain.dsh550c-chain-reveal){opacity:0;transition:opacity 240ms ease-out}
		/* Height only — deliberately NOT position:fixed. A fixed stage would create a
		   stacking context and trap #boot's z-index 2000 inside it, which lets the
		   ported vignette (z-index 899) and scanlines paint OVER the logo. In the
		   original page #boot was a direct child of body and nothing wrapped it. */
		.dsh550c-stage{height:100%}
		`

		/**
		 * 分段控件的选中态：固定黑底白字。
		 *
		 * 不能借用主题变量（brand-primary / brand-text）—— 那两个值在深浅主题里是翻面的，
		 * 皮肤还会改写它们，结果就是一会儿黑底黑字、一会儿白底白字（0.5.2 反复修过三次的那个 bug）。
		 *
		 * 皮肤仓库里有一份逐字相同的规则（dsh-550c-skin 的 .dsh550c-skin-seg button.on）。
		 * 【改这里必须同步改那边】，两个包各自独立发布，靠这条注释维持一致。
		 */
		const SEG_ACTIVE_RULE = '.dsh550c-seg button.on{background:#111;color:#fff;font-weight:600}'

		/** The General-settings row sheet; DSH tokens so it matches either theme. */
		const ROW_CSS = `
		.dsh550c-stack{display:flex;flex-direction:column;gap:2px;width:100%}
		.dsh550c-row{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:12px 0;flex-wrap:wrap;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.12))}
		.dsh550c-row:last-child{border-bottom:0}
		.dsh550c-row-text{flex:1;min-width:220px}
		.dsh550c-row-title{font-size:13.5px;font-weight:500;line-height:1.45;color:var(--dsw-alias-label-primary,#191919)}
		.dsh550c-row-desc{margin-top:3px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#666)}
		.dsh550c-row-ctrl{display:flex;align-items:center;gap:8px}
		.dsh550c-boot-controls{flex-wrap:wrap}
		.dsh550c-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35));border-radius:8px;overflow:hidden}
		.dsh550c-seg button{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#666);font-family:inherit;font-size:12.5px;line-height:1.4;padding:5px 14px;cursor:pointer}
		.dsh550c-seg button+button{border-left:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35))}
		.dsh550c-seg button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}
		${SEG_ACTIVE_RULE}
		/* 圆角胶囊造型与 dsh-550c-skin 保持一致，单独声明以免破坏 SEG_ACTIVE_RULE 逐字契约。 */
		.dsh550c-seg{border-radius:999px;padding:2px;gap:2px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06))}
		.dsh550c-seg button{border-radius:999px;padding:4px 12px;transition:background .12s ease,color .12s ease}
		.dsh550c-seg button+button{border-left:0}
		.dsh550c-seg button.on{box-shadow:0 1px 2px rgba(0,0,0,.18)}
		.dsh550c-preview{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35));background:transparent;color:var(--dsw-alias-label-primary,#191919);font-family:inherit;font-size:12.5px;line-height:1.4;padding:5px 14px;border-radius:999px;cursor:pointer;transition:background .12s ease,border-color .12s ease,opacity .12s ease}
		.dsh550c-preview:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}
		.dsh550c-preview.primary{background:var(--dsw-alias-brand-primary,#191919);border-color:transparent;color:#fff;font-weight:500}
		.dsh550c-preview.primary:hover{opacity:.88;background:var(--dsw-alias-brand-primary,#191919)}
		.dsh550c-preview[disabled]{opacity:.55;cursor:default}
		.dsh550c-input{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.32));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.04));color:var(--dsw-alias-label-primary,#111);border-radius:8px;padding:7px 10px;font:inherit;font-size:12.5px;min-width:120px}
		.dsh550c-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}
		.dsh550c-note{margin-top:6px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#666)}
		.dsh550c-note b{color:var(--dsw-alias-label-primary,#191919);font-weight:600}
		.dsh550c-note.up{color:var(--dsw-alias-brand-primary,#4d6bfe)}
		.dsh550c-note.bad{color:var(--dsw-alias-label-error,#d4380d)}
		.dsh550c-link{border:0;background:transparent;padding:0;margin:0 0 0 8px;font-family:inherit;font-size:12px;color:var(--dsw-alias-brand-primary,#4d6bfe);cursor:pointer;text-decoration:underline}
		.dsh550c-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));border-radius:6px;padding:2px 6px}
		.dsh550c-section-head{display:flex;align-items:center;gap:10px;margin:20px 0 4px;width:100%}
		.dsh550c-section-head:first-child{margin-top:2px}
		.dsh550c-section-name{font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#8a8a8a);white-space:nowrap}
		.dsh550c-section-rule{flex:1;height:1px;background:var(--dsw-alias-border-l2,rgba(127,127,127,.22))}
		/* 面板页壳（状态概览 + 吸顶胶囊切换条 + 卡片容器）来自 src/page-contract.js 的
		   PANEL_SHELL_CSS —— 那一段与 dsh-550c-skin 逐字相同，由契约检查钉住。 */
		/* 身份卡字段固定两列，每格带清晰标签，不再只靠 placeholder 猜字段 */
		.dsh550c-card-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 14px;align-items:end;width:100%;min-width:0;box-sizing:border-box;margin-top:8px}
		.dsh550c-field{display:flex;flex-direction:column;gap:4px;min-width:0}
		.dsh550c-field-label{font-size:11.5px;color:var(--dsw-alias-label-secondary,#666);letter-spacing:.02em}
		.dsh550c-field-photo{display:flex;align-items:center;gap:8px;min-width:0}
		.dsh550c-card-fields .dsh550c-input{width:100%;min-width:0;max-width:100%;box-sizing:border-box;flex:none}
		.dsh550c-card-fields .dsh550c-preview{justify-self:start}
		.dsh550c-card-fields input[type=file]{width:100%;min-width:0;max-width:100%;box-sizing:border-box;padding:5px 8px}
		.dsh550c-card-fields img{flex:none;width:34px;height:34px;object-fit:cover;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35))}
		@media (max-width: 620px){.dsh550c-card-fields{grid-template-columns:minmax(0,1fr)}}
		.dsh550c-row{min-width:0;max-width:100%}
		.dsh550c-row-text{min-width:0}
		.dsh550c-row-ctrl{min-width:0;max-width:100%;flex-wrap:wrap}
		.dsh550c-input{min-width:0;max-width:100%;box-sizing:border-box;flex:1 1 190px}
		`

		function ensureRowStyle() {
		  if (document.getElementById(ROW_STYLE_ID) !== null) return
		  const style = document.createElement('style')
		  style.id = ROW_STYLE_ID
		  // 页壳样式来自 src/page-contract.js（与 skin 逐字相同），拼在行样式后面。
		  style.textContent = ROW_CSS + '\n' + PANEL_SHELL_CSS
		  document.head.appendChild(style)
		}

		/**
		 * The host element's own sheet, in the DOCUMENT rather than the shadow root.
		 *
		 * Two separate reasons, both measured against real third-party sheets:
		 *
		 *   geometry   any document-level rule outranks a `:host` declaration, because
		 *              the shadow root cannot defend its host from outside. The dsh-web
		 *              family bundle ships exactly such a rule for a marker this plugin
		 *              used to borrow —
		 *              `[data-dsh-boot-splash]{position:fixed;inset:0;z-index:9999;
		 *              background:var(--dsw-alias-bg-base,#1e1e20);pointer-events:none;
		 *              transition:opacity 160ms …}` — which silently disabled
		 *              click-to-skip (`pointer-events:none`), dropped the overlay under
		 *              the app's own layers (9999), repainted it and replaced the
		 *              hand-off transition. The marker is now this plugin's own
		 *              (`data-dsh-550c-boot`, see mountOverlay) and these declarations
		 *              are `!important`, so no third-party sheet can take the overlay
		 *              over again.
		 *
		 *   drag       DSH's official base stylesheet turns every DIRECT body child into
		 *              a `-webkit-app-region: no-drag` region on darwin — its selector,
		 *              `html[data-platform=darwin] body>:not(#root)`, spares only the
		 *              app's own root element. A viewport-spanning body child therefore
		 *              subtracts the whole window from the draggable region: while the
		 *              splash is up the window cannot be dragged by its title area and
		 *              macOS stops running the system double-click action there.
		 *              `pointer-events: none` does not exempt an element from that
		 *              computation; only a declaration of its own does. `initial` is the
		 *              initial value (`none`), which takes the element OUT of the
		 *              computation instead of turning the whole overlay into a drag
		 *              handle — click-to-skip keeps working. `!important` is required
		 *              because the official selector outranks this one.
		 *
		 * `aria-hidden="true"` on the host is the second half of the drag story: the
		 * family bundle exempts that standard attribute too, so an install that ships it
		 * gets the same treatment without this plugin borrowing a family-private name.
		 */
		const HOST_SHEET_CSS = `
		body>.dsh550c-host{position:fixed;inset:0;display:block;box-sizing:border-box;z-index:2147483000 !important;background:var(--bg,#050403);pointer-events:auto !important}
		body>.dsh550c-host.dsh550c-out{opacity:0;transition:opacity 420ms cubic-bezier(.4,0,.2,1) 200ms !important}
		body>.dsh550c-host.dsh550c-chain{z-index:2147483002 !important;opacity:1 !important;transition:none !important}
		body>.dsh550c-host.dsh550c-chain.dsh550c-chain-reveal{opacity:0 !important;pointer-events:none !important;transition:opacity 240ms ease-out !important}
		html[data-platform="darwin"] body>.dsh550c-host{-webkit-app-region:initial !important}
		/* A real drag region for the window's top strip while the splash plays. The HUD
		   strip lives inside the shadow root, where the official rule
		   html[data-platform=darwin] [data-window-drag]{-webkit-app-region:drag} can
		   never match — the shell's own queries and that sheet are all in the document
		   tree — so the band is a document-level element instead, and the property is
		   declared explicitly so Windows (where that rule does not exist at all) drags
		   too. It sits above the overlay, which is why clicks inside the top 40px go to
		   the window rather than to skip-the-splash: press Esc, or click below the band. */
		body>.dsh550c-dragband{position:fixed;top:0;left:0;right:0;height:40px;z-index:2147483001;-webkit-app-region:drag}
		`

		function ensureHostSheet() {
		  if (document.getElementById(HOST_SHEET_ID) !== null) return
		  const style = document.createElement('style')
		  style.id = HOST_SHEET_ID
		  style.textContent = HOST_SHEET_CSS
		  document.head.appendChild(style)
		}

		/**
		 * Retire the host half's first frame.
		 *
		 * Defined in src/boot-failsafe.js (endFirstFrame → releaseFirstFrame), which owns
		 * the ordering contract: call handle.end() first, clear the handle only after it
		 * succeeded, and remove the CSS cover even when handle.end() threw. Idempotent —
		 * the second call is a no-op that returns the first recorded reason.
		 *
		 * 这里的注释只是说明「为什么这个文件里没有 endFirstFrame 的定义」：它必须只有一份，
		 * 否则拼接出来的 bundle 里会出现两个同名声明。
		 */

		/**
		 * Make the Desktop window's caption buttons belong to the splash.
		 *
		 * On Windows the shell hands Electron `titleBarStyle: 'hidden'` plus a
		 * `titleBarOverlay` 40 px tall and ~138 px wide, and the buttons are drawn by the
		 * browser process ABOVE the page: no z-index in this document can reach them
		 * (the ported UI keeps its own ─ □ ✕ inside the fake window titles, which is
		 * where the design wants them). Two things stop them reading as foreign chrome:
		 *
		 *   footprint  the stylesheet reserves the strip inside #hud-top, so the HUD's
		 *              TIME / ● REC are not pushed under the buttons (data-caption).
		 *   strip      the Desktop preload measures a probe element's computed
		 *              `background-color` / `color` and pushes them to
		 *              `setTitleBarOverlay({color, symbolColor})` over IPC, re-measuring
		 *              whenever <head> mutates. Both values accept alpha, so the strip is
		 *              made TRANSPARENT while the splash plays: the buttons float on the
		 *              animation instead of sitting on an opaque bar, and the symbols are
		 *              painted in the splash's accent so they stay legible on it.
		 *
		 * The colours are declared ON THE PROBE ELEMENT, not on :root. The probe is a
		 * body-level `<span>` whose inline style reads the app's two tokens, and the app
		 * defines them on `body`: custom properties resolve from the CLOSEST ancestor, so
		 * a `:root` override never reaches it — `!important` on `html` loses to a plain
		 * declaration on `body` (measured on the real window: the strip stayed opaque for
		 * the whole splash while the sheet looked correct). Declaring both colours on the
		 * probe sidesteps inheritance and leaves the app's own tokens — and its text
		 * colour — untouched. `transparent` is a real value here: the preload normalises
		 * it through a canvas to `rgba(0, 0, 0, 0)`, which the shell's own colour check
		 * accepts, so the strip really does become see-through.
		 *
		 * Removing the sheet afterwards puts the app's own colours back, because that
		 * mutation of <head> is itself the re-measure trigger.
		 *
		 * A browser tab has neither the strip nor `data-platform` (the Electron preload
		 * never runs), so this is a no-op outside the Desktop app.
		 *
		 * @returns a disposer, or null when there is nothing to adapt
		 */
		function adaptCaption(host) {
		  const platform = document.documentElement.dataset.platform
		  if (platform === undefined || platform === '') return null

		  const darwin = platform === 'darwin'
		  host.dataset.caption = darwin ? 'darwin' : 'windows'

		  // Mirror the shell's fullscreen flag onto the host, and keep it in sync: the
		  // HUD's caption reservation has to collapse in fullscreen, because macOS hides
		  // the traffic lights there and Windows hides the overlay buttons. The preload
		  // writes html[data-fullscreen] for both platforms (desktop main process ->
		  // dsh-desktop:window-fullscreen -> root.dataset.fullscreen), so watching that
		  // one attribute is enough — and it also covers the user entering fullscreen
		  // while the splash is on screen.
		  const mirrorFullscreen = () => {
		    if (document.documentElement.dataset.fullscreen === 'true') host.dataset.fullscreen = ''
		    else delete host.dataset.fullscreen
		  }
		  mirrorFullscreen()
		  const fullscreenObserver = new MutationObserver(mirrorFullscreen)
		  fullscreenObserver.observe(document.documentElement, {
		    attributes: true,
		    attributeFilter: ['data-fullscreen'],
		  })

		  const dispose = () => {
		    fullscreenObserver.disconnect()
		    delete host.dataset.caption
		    delete host.dataset.fullscreen
		  }

		  // macOS has no titleBarOverlay at all (the shell's whole bundle contains zero
		  // `titlebar-area` hits): the preload's probe is never created there either,
		  // because syncWindowsAppearance() returns early off win32. So the reservation
		  // above is the entire darwin story — nothing to repaint, nothing to inject.
		  if (darwin) return dispose

		  // The accent follows the scheme for free: `--caption-symbol` is a literal on
		  // :host (see ENHANCE_CSS), and the host's computed style is the scheme's answer.
		  const symbol = getComputedStyle(host).getPropertyValue('--caption-symbol').trim() || '#e8a020'

		  const style = document.createElement('style')
		  style.id = CAPTION_STYLE_ID
		  const probe = 'body>span[style*="dsw-specific-sidebar-fill"]'
		  style.textContent =
		    probe + '{background-color:transparent !important;color:' + symbol + ' !important}'
		  // Appending to <head> is itself the trigger: the preload's MutationObserver
		  // re-measures the probe and repaints the strip.
		  document.head.appendChild(style)

		  return () => {
		    style.remove()
		    dispose()
		  }
		}

		/**
		 * The splash, mounted imperatively into document.body.
		 *
		 * NOT through the `shell.overlay` slot: the shell — and with it every slot —
		 * renders only after the client module system has loaded every plugin, which is
		 * also the moment DSH's own boot card (`[data-dsh-boot]`, "HARNESS / Loading
		 * plugins…") is disposed. A slot-based splash therefore always comes AFTER that
		 * card, leaving a visible gap. apply() runs during the load phase instead, so
		 * this is as early as a client plugin can draw.
		 *
		 * Even that is ~271 ms too late for the card (67 ms card, 338 ms this bundle,
		 * 517 ms card disposal), which is why the frame on screen before this module
		 * ever runs comes from the host half (lib/index.js) — this mount retires it in
		 * the same task (endFirstFrame), so the two read as one animation.
		 *
		 * Every exit path — played out, skipped, or a throw inside the show — ends in
		 * the same fade, so a broken animation can never trap anyone behind a black
		 * screen.
		 *
		 * @param force - play even when the stored mode is 'off' (the preview button)
		 * @returns the live overlay record, or null when nothing was mounted
		 */
		function mountOverlay(force) {
		  // URL 旁路（?dsh-no-boot）：宿主半边已经不注入首帧，客户端也绝不自动挂片头。
		  // 预览按钮是显式动作，不受影响。
		  if (force !== true && bootBypassRequested()) {
		    releaseFirstFrame('url-bypass')
		    return null
		  }
		  // 非 force（自动播放）时每个文档只放一次：
		  // 思考/流式输出期间客户端会重渲染，原来每次都会把片头重新拉起来 ✗
		  if (force !== true) {
		    if (dsh550cGet('splashPlayed') === true) return null
		  }
		  if (liveOverlay !== null) return liveOverlay

		  const stored = readMode()
		  if (!force && stored === 'off') return null
		  if (!force) {
		    const uegOn = typeof readLoginScreen === 'function' && readLoginScreen() === 'ueg'
		    const chained = typeof readLoginChain === 'function' && readLoginChain() === 'on'
		    if (uegOn && !chained) return null
		  }
		  const mode = stored === 'full' ? 'full' : 'simple'

		  if (document.body === null) {
		    // The factory can be evaluated while the document is still parsing; the
		    // splash needs a body to attach to, so it waits for one.
		    document.addEventListener('DOMContentLoaded', () => mountOverlay(force), { once: true })
		    return null
		  }

		  // 三步挂载收进同一个 try/catch/finally（src/boot-failsafe.js）：任何一步抛错都
		  // 主动放掉宿主首帧并拆掉已挂载的遮罩，绝不留下黑屏。
		  // splashPlayed 只在启动成功后才置位 —— 失败时本次文档还能安全重试。
		  const attempt = mountSplashSafely(overlayMountSteps(mode, force))
		  return attempt.ok ? attempt.record : null
		}

		/**
		 * mountSplashSafely 的 steps：把「怎么挂」和「失败怎么收」分开写。
		 *
		 * 抽出来的理由和 createOverlaySession 一样：mountOverlay 只该回答「要不要挂」，
		 * 而这七个回调回答「挂的每一步做什么、失败时谁负责拆」。
		 */
		function overlayMountSteps(mode, force) {
		  return {
		    buildShell: () => buildOverlayShell(mode),
		    createSession: (shell) => createOverlaySession(mode, shell.host, shell.dragBand, force),
		    adopt: (record) => {
		      liveOverlay = record
		    },
		    startShow: (record) => {
		      startOverlayShow(record, mode, force)
		      return true
		    },
		    commit: () => {
		      if (force !== true) dsh550cSet('splashPlayed', true)
		    },
		    disposeRecord: (record) => record.dispose(),
		    removeShell: (shell) => {
		      shell.dragBand.remove()
		      shell.host.remove()
		    },
		    release: (record) => {
		      if (record !== null && liveOverlay === record) liveOverlay = null
		    },
		  }
		}

		/**
		 * 建遮罩的宿主元素与拖拽带 —— 只碰 DOM，不碰时间轴。
		 *
		 * 两个元素都直接挂在 body 上（不是槽位），原因见 mountOverlay 的注释。
		 * 返回 { host, dragBand }，由 createOverlaySession 持有并在卸载时删掉。
		 */
		function buildOverlayShell(mode) {
		  const host = document.createElement('div')
		  host.className = 'dsh550c-host'
		  // This plugin's OWN marker. It used to borrow the dsh-web family's
		  // `data-dsh-boot-splash`, which turned out to be a trap: that name is not an
		  // exemption but a contract — the family styles it (opaque background,
		  // pointer-events:none, z-index 9999, its own transition) and its boot shield
		  // reuses and then REMOVES any div carrying it. Carrying it meant the splash lost
		  // click-to-skip, its fade and its lifetime on every install that ships the family
		  // bundle. aria-hidden="true" is the standard attribute that earns the same drag
		  // exemption without borrowing a private name.
		  host.dataset.dsh550cBoot = ''
		  host.setAttribute('aria-hidden', 'true')
		  ensureHostSheet()
		  // The document-level drag band that makes the window draggable while the splash
		  // plays (the HUD strip is inside the shadow root, where the official rule cannot
		  // reach — see HOST_SHEET_CSS).
		  const dragBand = document.createElement('div')
		  dragBand.className = 'dsh550c-dragband'
		  dragBand.setAttribute('data-window-drag', '')
		  // The scheme is applied as data on the host, which is what the stylesheet's
		  // :host([data-scheme=…]) blocks key on. Amber sets nothing on purpose.
		  const scheme = readScheme()
		  if (scheme !== DEFAULT_SCHEME) host.dataset.scheme = scheme
		  // Recorded for the stylesheet: only the full mode mounts #hud-top, and the
		  // caption strip's fill has to match whichever surface is at the top.
		  host.dataset.mode = mode
		  // Recorded before anything else: did the splash beat DSH's own boot card to
		  // the screen? (Read by scripts/verify.mjs.)
		  host.dataset.sawBootCard = String(document.querySelector('[data-dsh-boot]') !== null)
		  document.body.appendChild(host)
		  // Above the overlay, so the window can still be dragged by its title strip.
		  document.body.appendChild(dragBand)
		  return { host: host, dragBand: dragBand }
		}

		/**
		 * 一次片头的生命周期记录：三条出口都集中在这里。
		 *
		 *   skip    点击 / Esc 走这条（取消 show，show 的 promise 随后 reject → finish）
		 *   finish  播完、跳过、看门狗、启动异常都汇到这里（唯一的收口）
		 *   dispose 淡出结束后真正拆 DOM，并把相位交给登录（唯一的出口）
		 *
		 * 拆出来的意义：原来这三条和 DOM 组装、时间轴启动混在一个 167 行的函数里，
		 * 想确认"到底有几条退出路径"得通读全文。
		 */
		function createOverlaySession(mode, host, dragBand, force) {
		  const record = {
		    host: host,
		    dragBand: dragBand,
		    show: null,
		    enhance: null,
		    caption: null,
		    finished: false,
		    disposed: false,
		    loginStarted: false,
		    exitReason: null,
		    fadeTimer: null,
		    chainTimer: null,
		    chainWaitTimer: null,
		    watchdog: null,
		    dispose: null,
		    startedAt: 0,
		    speed: DEFAULT_SPEED,
		  }

		  record.skip = () => {
		    if (record.show !== null) record.show.cancel()
		  }

		  record.onKey = (event) => {
		    // Shift+Escape = 一键旁路：立刻放掉宿主首帧并拆遮罩，不等淡出；即使正在连播交接也立刻放行。
		    // 普通 Escape 仍然是片头自己的跳过（走淡出），不劫持任何其它按键。
		    if (isBypassKey(event)) {
		      releaseFirstFrame('shift-escape')
		      record.exitReason = 'bypassed'
		      if (typeof liveLogin !== 'undefined' && liveLogin !== null && typeof liveLogin.dispose === 'function') {
		        try {
		          liveLogin.dispose()
		        } catch (error) {
		          /* ignore */
		        }
		      }
		      if (!record.finished) {
		        record.finish('bypassed')
		      } else {
		        record.dispose()
		      }
		      return
		    }
		    if (event.key === 'Escape') record.skip()
		  }

		  record.dispose = () => {
		    if (record.disposed) return
		    record.disposed = true
		    if (record.fadeTimer !== null) window.clearTimeout(record.fadeTimer)
		    if (record.chainTimer !== null) window.clearTimeout(record.chainTimer)
		    if (record.chainWaitTimer !== null) window.clearTimeout(record.chainWaitTimer)
		    if (record.watchdog !== null) window.clearTimeout(record.watchdog)
		    if (record.show !== null) record.show.cancel()
		    if (record.enhance !== null) record.enhance()
		    if (record.caption !== null) record.caption()
		    if (host && typeof host.removeEventListener === 'function') host.removeEventListener('click', record.skip)
		    window.removeEventListener('keydown', record.onKey, true)
		    if (dragBand && typeof dragBand.remove === 'function') dragBand.remove()
		    if (host && typeof host.remove === 'function') host.remove()
		    if (liveOverlay === record) liveOverlay = null
		    // The splash owns the first act and nothing else; the login phase (src/login.js)
		    // starts here, from the single exit every path already funnels through. It also
		    // announces the hand-off, so a separately installed login plugin can take over.
		    // Shift+Escape 急救旁路必须直接进工作区，绝不再拉起第二段动画。
		    if (!pluginTornDown && record.exitReason !== 'bypassed' && !record.loginStarted) {
		      record.loginStarted = true
		      startLoginPhase()
		    }
		  }

		  record.finish = (reason) => {
		    if (record.finished) return
		    record.finished = true
		    record.exitReason = reason ?? null
		    if (record.show !== null) record.show.cancel()
		    // 只有"片子自己播完"才是有效样本：按倍速归一化回 1× 基准再回写，
		    // 这样切倍速后开机音乐淡出依然按比例贴合片尾。
		    if (reason === 'played' && record.startedAt > 0) {
		      rememberSplashMs(mode, (performance.now() - record.startedAt) * (record.speed || DEFAULT_SPEED))
		    }
		    if (record.watchdog !== null) {
		      window.clearTimeout(record.watchdog)
		      record.watchdog = null
		    }
		    // 连播到 UEG（issue #12）：
		    //   · 独立 550C / 预览按钮 / 急救旁路 → 保持原两段式淡出露出 DSH 工作台；
		    //   · 真实启动连播到 UEG → 只把前景收进纯暗底，在底幕下方先挂好 UEG 并等 iframe 首帧就位，
		    //     再把暗底平滑溶进 UEG，全程 0ms 露出 DSH 桌面。
		    const chainingUeg =
		      force !== true &&
		      !pluginTornDown &&
		      reason !== 'bypassed' &&
		      !(typeof loginPhaseDone === 'boolean' && loginPhaseDone) &&
		      typeof readLoginScreen === 'function' &&
		      readLoginScreen() === 'ueg' &&
		      typeof readLoginChain === 'function' &&
		      readLoginChain() === 'on'
		    const fadeRate = Math.max(1, record.speed || DEFAULT_SPEED)
		    const fadeMs = Math.round(FADE_MS / fadeRate)
		    const stageFadeMs = Math.round(CHAIN_STAGE_FADE_MS / fadeRate)
		    if (host && host.style && typeof host.style.setProperty === 'function') {
		      host.style.setProperty('--dsh550c-fade-rate', String(fadeRate))
		    }
		    if (chainingUeg && typeof canHandoffBootToUegMusic === 'function' && canHandoffBootToUegMusic()) {
		      handoffBootMusicToUeg()
		    } else {
		      fadeOutBootMusic(chainingUeg ? stageFadeMs : (reason === 'played' ? BOOT_TAIL_FADE_MS : fadeMs))
		    }
		    // 异常早退（如宿主 DOM / ShadowRoot 异常或 Shift+Esc 旁路）直接拆场，绝不依赖动画淡出计时器。
		    if (reason === 'show-start-failed' || reason === 'bypassed' || !host || !host.classList) {
		      record.dispose()
		      return
		    }
		    if (chainingUeg) {
		      host.classList.add('dsh550c-chain')
		      record.chainTimer = window.setTimeout(() => {
		        record.chainTimer = null
		        if (record.disposed || pluginTornDown || record.exitReason === 'bypassed') return
		        record.loginStarted = true
		        startLoginPhase()
		        let revealed = false
		        const revealUeg = () => {
		          if (revealed || record.disposed) return
		          revealed = true
		          if (record.chainWaitTimer !== null) {
		            window.clearTimeout(record.chainWaitTimer)
		            record.chainWaitTimer = null
		          }
		          if (host && host.classList) host.classList.add('dsh550c-chain-reveal')
		          record.fadeTimer = window.setTimeout(record.dispose, CHAIN_REVEAL_MS + 40)
		        }
		        record.chainWaitTimer = window.setTimeout(revealUeg, CHAIN_UEG_WAIT_MS)
		        if (typeof liveLogin !== 'undefined' && liveLogin !== null && typeof liveLogin.whenReady === 'function') {
		          liveLogin.whenReady(revealUeg)
		        } else {
		          revealUeg()
		        }
		      }, stageFadeMs)
		      return
		    }
		    host.classList.add('dsh550c-out')
		    record.fadeTimer = window.setTimeout(record.dispose, fadeMs + 40)
		  }

		  return record
		}

		/**
		 * 挂动画内容并启动时间轴：watchdog、音乐、淡出排程、首帧交接。
		 *
		 * 顺序是有讲究的，别随手调：
		 *   ① enhanceShow 先跑 —— --caption-fill / --caption-symbol 由它定义，
		 *      早读会静默落到兜底值，整场片头的标题栏颜色都错
		 *   ② adaptCaption 再读那两个变量
		 *   ③ endFirstFrame 必须是"把遮罩放上屏的同一任务"的最后一句，
		 *      否则宿主黑帧和 shadow 根会在两帧里交接，看得见缝
		 */
		function startOverlayShow(record, mode, force) {
		  const host = record.host
		  const speed = readSpeed()
		  record.speed = speed

		  // Absolute watchdog. Scaled inversely with playback speed so 0.75x never
		  // trips early and 2x doesn't linger unnecessarily if anything stalls.
		  record.watchdog = window.setTimeout(() => {
		    console.error('[dsh-550c-boot] watchdog fired; dismissing the splash')
		    record.finish()
		  }, Math.max(8000, Math.round((mode === 'full' ? 30000 : 12000) / speed)))

		  try {
		    const shadow = host.attachShadow({ mode: 'open' })
		    const style = document.createElement('style')
		    style.textContent = HOST_CSS + CSS_550C
		    shadow.appendChild(style)

		    const stage = document.createElement('div')
		    stage.className = 'dsh550c-stage'
		    shadow.appendChild(stage)

		    stage.innerHTML = mode === 'full' ? BOOT_MARKUP + APP_MARKUP : BOOT_MARKUP
		    record.enhance = enhanceShow(stage, { mode: mode })
		    record.show = createShow(stage, { mode: mode, speed: speed, cancelled: CANCELLED })

		    // After enhanceShow: --caption-fill / --caption-symbol are defined by the
		    // enhancement sheet, so reading them any earlier silently falls back to the
		    // built-in default and the strip keeps the wrong colour for the whole splash.
		    record.caption = adaptCaption(host)

		    // 550C 片头既已上屏（无论是独立片头还是 550C → UEG 连播），立刻在同一任务内接管宿主黑帧，
		    // 避免任何情况下首帧黑屏盖在片头上面。
		    host.addEventListener('click', record.skip)
		    window.addEventListener('keydown', record.onKey, true)
		    startBootMusic(force === true)
		    // 片头总时长 = 上一轮 1× 实测 ÷ 当前倍速，淡出排程自动跟着倍速缩放。
		    record.startedAt = performance.now()
		    scheduleBootFade(Math.round(readSplashMs(mode) / speed))
		    // 第一个回调 = 播完（可回写时长），第二个 = 被跳过/取消（不回写）。
		    record.show.start().then(() => record.finish('played'), () => record.finish('skipped'))
		    // Last statement of the same task that put the overlay on screen: the host
		    // half's first frame and this shadow root swap inside one paint.
		    endFirstFrame('splash-mounted')
		  } catch (error) {
		    console.error('[dsh-550c-boot] show failed to start', error)
		    // 启动失败必须主动放掉宿主首帧：否则只能等宿主 12 秒兜底，
		    // 表现就是用户对着黑屏干等。releaseFirstFrame 幂等且必移除 CSS cover。
		    releaseFirstFrame('show-start-failed')
		    record.finish()
		  }
		}

		/**
		 * 推荐行：只在没装 dsh-550c-skin 时出现。
		 *
		 * 判定走 state.js 的 dsh550cSkinInstalled()。这里曾经挂过一个 1.2 秒的轮询，
		 * 理由是"window 上的旗子变了 React 不会重渲染" —— 但那个版本号是皮肤的宿主半边
		 * 在 index-inject 阶段一次性注入的，页面生命周期里根本不会变，轮询纯属白烧 CPU。
		 * 读一次就够；真要让它在运行时复活，那也得等插件启停机制先能热加载。
		 */
		function SkinPromoRow() {
		  const [installed] = React.useState(dsh550cSkinInstalled)
		  if (installed) return null
		  return React.createElement("div", { className: "dsh550c-row" },
		    React.createElement("div", { className: "dsh550c-row-text" },
		      React.createElement("b", { style: { display: "block", fontSize: "13px", fontWeight: 600 } }, "推荐搭配：550C 皮肤"),
		      React.createElement("span", null, "把整个 DSH 界面换成 550C 控制台配色 —— 磷光四色、扫描线、暗角、等宽字体。只改外观，不动布局。装上它之后这一行会自动消失。"),
		    ),
		    React.createElement("div", { className: "dsh550c-row-ctrl" },
		      React.createElement("button", {
		        type: "button",
		        className: "dsh550c-preview",
		        onClick: () => { try { window.open("https://www.npmjs.com/package/dsh-550c-skin", "_blank") } catch (error) { /* 打不开就算了 */ } },
		      }, "去安装"),
		    ),
		  )
		}

		/**
		 * 设置行：只往「550C」页的三个子 slot 里挂。
		 *
		 * 背景（实测）：两个插件曾经都往 `settings.general.item` 里插、还用了同一批 order 号
		 * （26/27/28）。同号在稳定排序里按注册顺序排，结果通用页变成两个插件逐行交替。
		 * 页面协调器（src/page-contract.js）保证「550C」页一定存在 —— 谁先加载谁创建 ——
		 * 所以这里不再需要「先落通用页、等页出现再搬」的主从 fallback。
		 *
		 * boot 的行只落在两个 anim slot 与一个兜底的 look slot；register 一律走
		 * dsh550cSafeRegister，重复 apply 不会抛。
		 */
		function installSettingsRows(ctx) {
		  const placed = [
		    ctx.slots.inject('settings.550c.anim.550c', () => {
		      const disposers = [
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-sec-main', order: 50 }, () => React.createElement(SectionHead, { title: '550C 片头' })),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c', order: 52 }, SettingsRow),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-speed', order: 56 }, SpeedRow),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-scheme', order: 60 }, SchemeRow),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-sec-music', order: 68 }, () => React.createElement(SectionHead, { title: '开机音乐' })),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-music', order: 70 }, MusicRow),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-sec-sys', order: 78 }, () => React.createElement(SectionHead, { title: '插件管理' })),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-update', order: 80 }, VersionRow),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c-skin-promo', order: 85 }, SkinPromoRow),
		      ]
		      return () => {
		        for (const dispose of disposers) dispose()
		      }
		    }),
		    ctx.slots.inject('settings.550c.anim.ueg', () => {
		      const disposers = [
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.ueg', id: 'boot-550c-login', order: 80 }, LoginRow),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.ueg', id: 'boot-550c-sec-ueg-music', order: 82 }, () => React.createElement(SectionHead, { title: 'UEG 背景音乐' })),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.ueg', id: 'boot-550c-ueg-music', order: 84 }, UegMusicRow),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.ueg', id: 'boot-550c-sec-chain-music', order: 86 }, () => React.createElement(SectionHead, { title: '连播背景音乐' })),
		        dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.ueg', id: 'boot-550c-chain-music', order: 88 }, ChainMusicRow),
		      ]
		      return () => {
		        for (const dispose of disposers) dispose()
		      }
		    }),
		    // 「外观」页是皮肤的地盘（10..59）；皮肤不在时这一行才有内容（SkinPromoRow 自己
		    // 会 return null），所以兜底行排到 90，别去挤别人的段位。
		    ctx.slots.inject('settings.550c.item', () =>
		      dsh550cSafeRegister(ctx, { name: 'settings.550c.item', id: 'boot-550c-skin-promo-look', order: 90 }, SkinPromoRow),
		    ),
		  ]
		  return () => {
		    for (const dispose of placed) {
		      if (typeof dispose === 'function') dispose()
		    }
		  }
		}

		/**
		 * 参与「550C」设置页的平等选举 —— 页面不是 boot 独占的。
		 *
		 * 协议在 src/page-contract.js：谁先 claim 谁创建页面，后到者只挂自己的行；
		 * owner 释放（disposer / 插件 teardown）时立刻重新选举，页面不会永久空白。
		 * 皮肤在场与否【不参与】判断：让位的结果是两边都装时整页消失。
		 */
		function installPageClaim(ctx) {
		  return dsh550cClaimPage(ctx, {
		    id: 'dsh-550c-boot',
		    order: 30,
		    label: () => '550C',
		    Component: Panel550cBoot,
		  })
		}

		/**
		 * 片头不播放、由登录授权独立开场时的入口。
		 *
		 * 两种情况都走这里：
		 *   ① 550C 片头关闭 + UEG 开启；
		 *   ② 550C 片头非关闭 + UEG 开启 + 连播关闭（UEG 独立开场，片头在 mountOverlay 阶段已让位）。
		 * URL ?dsh-no-boot 旁路时绝不自动拉起 UEG。
		 */
		function installLoginWithoutSplash(ctx) {
		  if (bootBypassRequested()) {
		    releaseFirstFrame('url-bypass')
		    return
		  }
		  const loginOn = readLoginScreen() !== 'off'
		  const chained = typeof readLoginChain === 'function' && readLoginChain() === 'on'
		  const splashWillPlay = readMode() !== 'off' && (!loginOn || chained)
		  if (splashWillPlay || !loginOn) return
		  ctx.effect(() => {
		    const delay = readLoginScreen() === 'ueg' ? 0 : 150
		    const timer = window.setTimeout(() => startLoginPhase(), delay)
		    return () => window.clearTimeout(timer)
		  }, 'dsh-550c-boot: login without the splash')
		}

		/**
		 * 卸载：插件被禁用时把片头、登录、音乐全部收掉。
		 *
		 * 片头故意不是槽位贡献（原因见 mountOverlay 的注释），所以它没有天然的
		 * 生命周期，只能由这个 effect 负责。
		 */
		function installTeardown(ctx, releaseRows, releasePage) {
		  ctx.effect(
		    () => () => {
		      pluginTornDown = true
		      // 页面与行的释放必须在最后：页面协调器在 owner 释放后会立刻重新选举，
		      // 存活的插件接手重建，页面不会永久空白。
		      releaseRows()
		      releasePage()
		      liveLogin?.dispose()
		      if (bootSplash !== null) bootSplash.dispose()
		      if (liveOverlay !== null) liveOverlay.dispose()
		      // 插件被关掉时音乐必须立刻停：清掉在途读盘与淡出定时器。
		      stopBgmImmediate()
		      // 卸载必须放掉宿主首帧：遮罩拆了而 cover 还在，用户看到的就是永久黑屏。
		      releaseFirstFrame('plugin-teardown')
		    },
		    'dsh-550c-boot: splash teardown',
		  )
		}

		/**
		 * 插件入口。
		 *
		 * 四件事分开装，各自能单独读：
		 *   设置行（只往 550C 页的三个子 slot 挂）
		 *   550C 页平等选举（谁先加载谁创建）
		 *   无片头时的登录相位
		 *   卸载清理（先释放行与页面，再拆片头）
		 */
		function apply(ctx) {
		  // 客户端重连 / 热重挂载会再次调用 apply：
		  // 重复 register 同一个 slot id 会抛错，抛错之后 550C 面板就注册不上了
		  // —— 表现就是"设置里 550C 那个按键不见了，只能重启找回来" ✗
		  // 所以：行与页面都走幂等注册（dsh550cSafeRegister / dsh550cClaimPage），
		  // 这里只挡住片头与登录相位的重复启动。
		  if (dsh550cGet('applied') === true) {
		    console.info('[dsh-550c-boot] apply 已执行过，跳过重复启动（设置行与页面仍幂等重挂）')
		  }
		  dsh550cSet('applied', true)

		  const releaseRows = installSettingsRows(ctx)
		  const releasePage = installPageClaim(ctx)
		  installLoginWithoutSplash(ctx)
		  installTeardown(ctx, releaseRows, releasePage)
		}

		/**
		 * Mount the boot splash at MODULE EVALUATION time.
		 *
		 * This is as early as a client plugin can possibly draw: the factory below runs
		 * while the module system is still draining, before cordis has resolved the
		 * service graph and called apply(). Every millisecond here is a millisecond of
		 * DSH's own "Loading plugins…" card that the splash covers instead.
		 *
		 * The lifecycle is still owned by the plugin: apply() registers the teardown
		 * effect, so disabling the plugin removes whatever this started.
		 */
		const bootSplash = mountOverlay(false)

		exports.name = 'boot-550c'
		exports.inject = ['slots']
		exports.apply = apply
		//#endregion
		return module.exports;
	}
});
