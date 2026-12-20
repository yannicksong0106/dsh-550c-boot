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
