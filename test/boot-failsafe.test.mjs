/**
 * 首帧熔断与异常矩阵（src/boot-failsafe.js）。
 *
 * 这个文件把 boot-failsafe.js 当成真实模块跑进 vm，给它假的 window / document /
 * fetch，把每一条失败路径都走一遍。它覆盖的是「翻车时会不会黑屏」这个每天都可能
 * 命中的问题，所以断言写成「必须有释放」，而不是「结构长这样」。
 *
 * 没有浏览器：这里验证的是状态机与调用顺序，真实页面上的观感仍需人工回归。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const SOURCE = readFileSync(resolve(root, 'src', 'boot-failsafe.js'), 'utf8')

/**
 * 装一个独立的模块实例。
 *
 * 每次都重新跑一遍脚本：`firstFrameReleaseReason` 是模块级状态，逐例隔离才可信。
 */
function load(options = {}) {
  const cover = new Set(options.cover === undefined ? ['dsh550c-first'] : options.cover)
  const handle = options.handle === undefined ? { end: (reason) => { ended.push(reason) } } : options.handle
  const ended = []
  const sandbox = {
    console: { debug() {}, error() {}, warn() {}, info() {} },
    URLSearchParams,
    window: {
      location: { search: options.search ?? '' },
      fetch: options.fetch,
    },
    document: {
      documentElement: {
        classList: {
          remove: (name) => cover.delete(name),
          contains: (name) => cover.has(name),
        },
      },
    },
  }
  if (handle !== null) sandbox.window.__dsh550cFirstFrame = handle
  sandbox.globalThis = sandbox
  const context = vm.createContext(sandbox)
  new vm.Script(
    SOURCE +
      '\n;globalThis.__api = {' +
      ' bootBypassFromSearch, bootBypassRequested, isBypassKey,' +
      ' releaseFirstFrame, endFirstFrame, firstFrameReleased, resetFirstFrameState,' +
      ' mountSplashSafely, createUegFirstFrameGuard, probeUegRoute,' +
      ' UEG_FIRST_FRAME_TIMEOUT_MS, FIRST_FRAME_CLASS };',
  ).runInContext(context)
  return { api: sandbox.__api, window: sandbox.window, cover, ended }
}

/* ── URL 旁路 ──────────────────────────────────────────────────────────── */

test('?dsh-no-boot 的四种写法都旁路，三种显式关闭都不旁路', () => {
  const { api } = load()
  for (const search of ['?dsh-no-boot', '?dsh-no-boot=1', '?dsh-no-boot=', '?a=1&dsh-no-boot=1']) {
    assert.equal(api.bootBypassFromSearch(search), true, `${search} 应当旁路`)
  }
  for (const search of ['', '?dsh-no-boot=0', '?dsh-no-boot=false', '?dsh-no-boot=off', '?other=1']) {
    assert.equal(api.bootBypassFromSearch(search), false, `${search} 不应当旁路`)
  }
})

test('拿不到 location 时不旁路：宁可多盖一帧，也不能把片头悄悄关掉', () => {
  const { api } = load()
  assert.equal(api.bootBypassFromSearch(undefined), false)
  assert.equal(api.bootBypassFromSearch(null), false)
})

/* ── Shift+Escape ──────────────────────────────────────────────────────── */

test('只有 Shift+Escape 是旁路键；普通 Escape 与其它组合都不是', () => {
  const { api } = load()
  assert.equal(api.isBypassKey({ key: 'Escape', shiftKey: true }), true)
  assert.equal(api.isBypassKey({ key: 'Escape', shiftKey: false }), false)
  assert.equal(api.isBypassKey({ key: 'Escape' }), false)
  assert.equal(api.isBypassKey({ key: 'Enter', shiftKey: true }), false)
  assert.equal(api.isBypassKey(null), false)
  assert.equal(api.isBypassKey('Escape'), false)
})

/* ── 释放状态机 ────────────────────────────────────────────────────────── */

test('释放会调用 handle.end 并移除 CSS cover，且幂等', () => {
  const { api, cover, ended, window } = load()
  assert.equal(api.firstFrameReleased(), null, '初始状态必须是未释放')
  assert.equal(api.releaseFirstFrame('test'), 'test')
  assert.deepEqual(ended, ['test'])
  assert.equal(cover.has('dsh550c-first'), false, 'cover 必须移除')
  assert.equal(window.__dsh550cFirstFrame, undefined, '成功后句柄必须清掉')

  // 幂等：第二次调用不再碰 handle，也不改写原因
  assert.equal(api.releaseFirstFrame('again'), 'test')
  assert.deepEqual(ended, ['test'], '第二次调用不许再调 handle.end')
})

test('handle.end 抛错时 cover 仍然移除，句柄保留一条重试路', () => {
  const { api, cover, window } = load({
    handle: {
      end: () => {
        throw new Error('boom')
      },
    },
  })
  assert.equal(api.releaseFirstFrame('throwing'), 'throwing')
  assert.equal(cover.has('dsh550c-first'), false, '即使 handle 抛错也不许留黑屏')
  assert.notEqual(window.__dsh550cFirstFrame, undefined, '句柄保留，便于重试')
})

test('从来没有注入过首帧时，释放也只是记账，不抛', () => {
  const { api, cover } = load({ handle: null, cover: [] })
  assert.equal(api.releaseFirstFrame('never-injected'), 'never-injected')
  assert.equal(cover.size, 0)
})

test('endFirstFrame 兼容旧调用点，默认原因是 splash-mounted', () => {
  const { api, ended } = load()
  api.endFirstFrame()
  assert.deepEqual(ended, ['splash-mounted'])
  const second = load()
  second.api.endFirstFrame('explicit')
  assert.deepEqual(second.ended, ['explicit'])
})

/* ── 挂载编排 ──────────────────────────────────────────────────────────── */

/** 一份全成功的 steps，外加记账。 */
function steps(overrides = {}) {
  const calls = []
  const record = { dispose: () => calls.push('disposeRecord') }
  const base = {
    buildShell: () => {
      calls.push('buildShell')
      return { host: { remove: () => calls.push('host.remove') }, dragBand: { remove: () => calls.push('dragBand.remove') } }
    },
    createSession: () => {
      calls.push('createSession')
      return record
    },
    adopt: () => calls.push('adopt'),
    startShow: () => {
      calls.push('startShow')
      return true
    },
    commit: () => calls.push('commit'),
    disposeRecord: () => calls.push('disposeRecord'),
    removeShell: () => calls.push('removeShell'),
    release: () => calls.push('release'),
  }
  return { steps: { ...base, ...overrides }, calls, record }
}

test('成功路径：先建 shell 再 commit，且只有成功才 commit', () => {
  const { api } = load()
  const { steps: s, calls } = steps()
  const result = api.mountSplashSafely(s)
  assert.equal(result.ok, true)
  assert.equal(result.reason, null)
  assert.deepEqual(calls, ['buildShell', 'createSession', 'adopt', 'startShow', 'commit'])
})

test('buildShell 抛错：释放首帧、拆 shell、不 commit', () => {
  const { api, cover, ended } = load()
  const { steps: s, calls } = steps({
    buildShell: () => {
      throw new Error('no body')
    },
  })
  const result = api.mountSplashSafely(s)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'mount-error')
  assert.deepEqual(ended, ['mount-error'], '必须主动释放宿主首帧')
  assert.equal(cover.has('dsh550c-first'), false)
  assert.deepEqual(calls, ['release'])
})

test('createSession 抛错：释放首帧并拆掉已挂载的 shell', () => {
  const { api, cover, ended } = load()
  const { steps: s, calls } = steps({
    createSession: () => {
      throw new Error('session')
    },
  })
  const result = api.mountSplashSafely(s)
  assert.equal(result.ok, false)
  assert.deepEqual(ended, ['mount-error'])
  assert.equal(cover.has('dsh550c-first'), false)
  assert.ok(calls.includes('removeShell'), 'shell 已经挂上屏，必须拆掉')
  assert.ok(!calls.includes('commit'), '失败不许置位 splashPlayed')
})

test('startShow 返回 false：释放首帧并拆 record', () => {
  const { api, cover, ended } = load()
  const { steps: s, calls } = steps({ startShow: () => false })
  const result = api.mountSplashSafely(s)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'show-start-failed')
  assert.deepEqual(ended, ['show-start-failed'])
  assert.equal(cover.has('dsh550c-first'), false)
  assert.ok(calls.includes('disposeRecord'))
  assert.ok(calls.includes('release'))
  assert.ok(!calls.includes('commit'))
})

test('startShow 抛错：同样释放首帧并拆 record', () => {
  const { api, cover, ended } = load()
  const { steps: s, calls } = steps({
    startShow: () => {
      throw new Error('attachShadow failed')
    },
  })
  assert.equal(api.mountSplashSafely(s).ok, false)
  assert.deepEqual(ended, ['mount-error'])
  assert.equal(cover.has('dsh550c-first'), false)
  assert.ok(calls.includes('disposeRecord'))
  assert.ok(!calls.includes('commit'))
})

test('拆 record 自己抛错也不能留黑屏：首帧已经在前面放掉了', () => {
  const { api, cover } = load()
  const { steps: s } = steps({
    startShow: () => false,
    disposeRecord: () => {
      throw new Error('dispose failed')
    },
  })
  assert.equal(api.mountSplashSafely(s).ok, false)
  assert.equal(cover.has('dsh550c-first'), false)
})

test('失败后 splashPlayed 不会被置位：本次文档还能安全重试', () => {
  const { api } = load()
  let committed = 0
  const { steps: s } = steps({
    startShow: () => false,
    commit: () => {
      committed += 1
    },
  })
  api.mountSplashSafely(s)
  assert.equal(committed, 0)
})

/* ── UEG 首帧守卫 ──────────────────────────────────────────────────────── */

test('UEG 守卫的五条路都释放，且只释放一次', () => {
  for (const path of ['load', 'error', 'timeout', 'routeMissing', 'teardown']) {
    const { api, cover, ended } = load()
    const guard = api.createUegFirstFrameGuard()
    assert.equal(guard[path](), true, `${path} 必须是第一个生效的`)
    assert.equal(guard.settled(), true)
    assert.deepEqual(ended, ['ueg-' + (path === 'load' ? 'iframe-load' : path === 'error' ? 'iframe-error' : path === 'timeout' ? 'iframe-timeout' : path === 'routeMissing' ? 'route-404' : 'teardown')])
    assert.equal(cover.has('dsh550c-first'), false, `${path} 必须移除 cover`)
    // 之后再走别的路都不再释放
    assert.equal(guard.load(), false)
    assert.equal(guard.teardown(), false)
    assert.equal(ended.length, 1, `${path} 之后不许重复释放`)
  }
})

test('UEG 守卫的释放函数自己抛错也不会把 iframe 挂死', () => {
  const { api } = load()
  const guard = api.createUegFirstFrameGuard(() => {
    throw new Error('release failed')
  })
  assert.equal(guard.load(), true)
  assert.equal(guard.settled(), true)
})

test('UEG 失败释放明显短于宿主 12 秒上限', () => {
  const { api } = load()
  assert.ok(api.UEG_FIRST_FRAME_TIMEOUT_MS > 0)
  assert.ok(api.UEG_FIRST_FRAME_TIMEOUT_MS < 12000, '失败释放必须比宿主兜底短')
})

/* ── UEG 路由探测 ──────────────────────────────────────────────────────── */

test('明确 404 才算路由缺失；405 与网络错误都不误判', async () => {
  const { api } = load()
  assert.equal(await api.probeUegRoute(async () => ({ ok: true, status: 200 }), '/ueg/'), 'ok')
  assert.equal(await api.probeUegRoute(async () => ({ ok: false, status: 404 }), '/ueg/'), 'missing')
  assert.equal(await api.probeUegRoute(async () => ({ ok: false, status: 405 }), '/ueg/'), 'ok', '不给 HEAD 的载体不算缺失')
  assert.equal(await api.probeUegRoute(async () => ({ ok: false, status: 500 }), '/ueg/'), 'unknown')
  assert.equal(
    await api.probeUegRoute(async () => {
      throw new Error('CSP')
    }, '/ueg/'),
    'unknown',
  )
  assert.equal(await api.probeUegRoute(null, '/ueg/'), 'unknown', '没有 fetch 就不许猜')
  assert.equal(
    await api.probeUegRoute(() => {
      throw new Error('sync throw')
    }, '/ueg/'),
    'unknown',
  )
})

/* ── 构建接线 ──────────────────────────────────────────────────────────── */

test('boot-failsafe 必须在 bundle 里，且排在 login-ueg / client 之前', () => {
  const build = readFileSync(resolve(root, 'scripts', 'build.mjs'), 'utf8')
  const parts = build.match(/const PARTS = \[([^\]]*)\]/)
  assert.ok(parts !== null, 'build.mjs 必须声明 PARTS')
  const list = parts[1].split(',').map((entry) => entry.trim().replace(/^'|'$/g, '')).filter(Boolean)
  assert.ok(list.includes('src/boot-failsafe.js'), 'bundle 必须包含 boot-failsafe')
  assert.ok(list.indexOf('src/boot-failsafe.js') < list.indexOf('src/login-ueg.js'), '必须早于 login-ueg')
  assert.ok(list.indexOf('src/boot-failsafe.js') < list.indexOf('src/client.js'), '必须早于 client')

  const bundle = readFileSync(resolve(root, 'lib', 'client.js'), 'utf8')
  assert.ok(bundle.includes('//#region src/boot-failsafe.js'), '构建产物必须含该区域')
  assert.ok(bundle.includes('function releaseFirstFrame'), '构建产物必须含释放入口')
})

test('mountOverlay 走统一编排，splashPlayed 只在成功后置位', () => {
  const client = readFileSync(resolve(root, 'src', 'client.js'), 'utf8')
  assert.ok(client.includes('mountSplashSafely('), 'mountOverlay 必须走统一编排')
  assert.ok(
    !/if \(force !== true\) dsh550cSet\('splashPlayed', true\)\s*\n\s*const shell/.test(client),
    '不许在挂载成功前永久置位 splashPlayed',
  )
  assert.ok(client.includes("releaseFirstFrame('show-start-failed')"), '启动失败必须主动释放首帧')
  assert.ok(client.includes("releaseFirstFrame('plugin-teardown')"), 'teardown 必须释放首帧')
  assert.ok(client.includes("releaseFirstFrame('url-bypass')"), 'URL 旁路必须释放首帧')
  assert.ok(client.includes('isBypassKey(event)'), 'Shift+Escape 旁路必须接上')
})

test('UEG 独立开场与 550C → UEG 连播的接线完整且急救旁路阻断连播', () => {
  const client = readFileSync(resolve(root, 'src', 'client.js'), 'utf8')
  const login = readFileSync(resolve(root, 'src', 'login.js'), 'utf8')
  const host = readFileSync(resolve(root, 'lib', 'index.js'), 'utf8')
  assert.ok(login.includes("const LOGIN_CHAIN_KEY = 'dsh-550c-boot:login-chain'"))
  assert.ok(login.includes('function readLoginChain()'))
  assert.ok(login.includes('function ChainRow('))
  assert.ok(client.includes("record.exitReason !== 'bypassed'"), 'Shift+Escape 急救旁路不得继续拉起 UEG')
  assert.ok(client.includes('const splashWillPlay = readMode() !== \'off\' && (!loginOn || chained)'), 'UEG 独立开场时必须由 installLoginWithoutSplash 拉起')
  assert.ok(host.includes('v!=="0"&&v!=="false"&&v!=="off"'), '宿主首帧 ?dsh-no-boot=0/false/off 判定必须与客户端一致')
})

test('550C → UEG 连播交接全程覆盖不露桌面，等 UEG 就位再溶出，且支持兜底超时与急救旁路 (issue #12)', () => {
  const clientSrc = readFileSync(resolve(root, 'src', 'client.js'), 'utf8')
  const start = clientSrc.indexOf('function createOverlaySession(')
  const end = clientSrc.indexOf('function startOverlayShow(', start)
  assert.ok(start >= 0 && end > start, '应能提取 createOverlaySession')
  const sessionCode = clientSrc.slice(start, end)

  function runScenario({ force = false, triggerReady = true, midBypass = false } = {}) {
    const timers = []
    let nextId = 1
    const events = []
    let readyCb = null
    let uegDisposed = false
    let uegMounted = false
    let startLoginCount = 0

    const makeClassList = (name) => {
      const set = new Set()
      return {
        add: (c) => { set.add(c); events.push(`${name}:+class:${c}`) },
        contains: (c) => set.has(c),
        list: () => [...set],
      }
    }

    const host = {
      connected: true,
      classList: makeClassList('host'),
      style: { props: {}, setProperty(k, v) { this.props[k] = v } },
      removeEventListener() {},
      remove() { this.connected = false; events.push('host:remove') },
    }
    const dragBand = {
      connected: true,
      remove() { this.connected = false; events.push('dragBand:remove') },
    }

    const sandbox = {
      window: {
        setTimeout(fn, delay) {
          const item = { id: nextId++, fn, delay, cleared: false }
          timers.push(item)
          return item.id
        },
        clearTimeout(id) {
          const hit = timers.find((t) => t.id === id)
          if (hit) hit.cleared = true
        },
        removeEventListener() {},
      },
      performance: { now: () => 5000 },
      DEFAULT_SPEED: 1,
      FADE_MS: 620,
      BOOT_TAIL_FADE_MS: 2500,
      CHAIN_STAGE_FADE_MS: 220,
      CHAIN_REVEAL_MS: 240,
      CHAIN_UEG_WAIT_MS: 1200,
      pluginTornDown: false,
      loginPhaseDone: false,
      liveOverlay: null,
      liveLogin: null,
      readLoginScreen: () => 'ueg',
      readLoginChain: () => 'on',
      rememberSplashMs() {},
      canHandoffBootToUegMusic: () => false,
      handoffBootMusicToUeg() { events.push('music:handoff') },
      fadeOutBootMusic(ms) { events.push(`music:fade:${ms}`) },
      isBypassKey: (e) => Boolean(e && e.shiftKey && e.key === 'Escape'),
      releaseFirstFrame(r) { events.push(`firstFrame:${r}`) },
      startLoginPhase() {
        startLoginCount += 1
        sandbox.loginPhaseDone = true
        uegMounted = true
        events.push(`ueg:mount:hostConnected=${host.connected}:hostOut=${host.classList.contains('dsh550c-out')}`)
        sandbox.liveLogin = {
          dispose() { uegDisposed = true; events.push('ueg:dispose') },
          whenReady(fn) { readyCb = fn },
        }
      },
    }
    const ctx = vm.createContext(sandbox)
    vm.runInContext(`${sessionCode}\nglobalThis.__create = createOverlaySession;`, ctx)
    const record = sandbox.__create('simple', host, dragBand, force)
    sandbox.liveOverlay = record

    record.finish('played')

    if (force) {
      return { host, dragBand, events, timers, startLoginCount, uegMounted, uegDisposed }
    }

    // 阶段 1：只加 dsh550c-chain，不加 dsh550c-out；此时 UEG 还没挂，host 必须还在且不透明
    assert.equal(host.classList.contains('dsh550c-chain'), true)
    assert.equal(host.classList.contains('dsh550c-out'), false)
    assert.equal(host.connected, true)

    if (midBypass) {
      record.onKey({ shiftKey: true, key: 'Escape' })
      return { host, dragBand, events, timers, startLoginCount, uegMounted, uegDisposed }
    }

    // 触发 220ms 前景收黑完成 → 在 host 覆盖下挂载 UEG
    const stageTimer = timers.find((t) => !t.cleared && t.delay === 220)
    assert.ok(stageTimer, '应排程 220ms 前景收黑定时器')
    stageTimer.fn()
    assert.equal(uegMounted, true, '220ms 后必须先挂起 UEG')
    assert.equal(host.connected, true, 'UEG 刚挂起时 host 必须仍在顶层盖住桌面')
    assert.equal(host.classList.contains('dsh550c-chain-reveal'), false, 'UEG iframe 尚未 load 时不得提前溶出 host')

    if (triggerReady) {
      assert.equal(typeof readyCb, 'function', '必须向 liveLogin.whenReady 注册回调')
      readyCb()
    } else {
      // 模拟 /ueg/ load 一直不触发：1200ms 兜底定时器必须拉起溶出，绝不卡死
      const waitTimer = timers.find((t) => !t.cleared && t.delay === 1200)
      assert.ok(waitTimer, '应排程 1200ms UEG 首帧兜底定时器')
      waitTimer.fn()
    }

    assert.equal(host.classList.contains('dsh550c-chain-reveal'), true, 'UEG 就位/兜底后才开始 240ms 交叉溶出')
    assert.equal(host.connected, true, '交叉溶出期间 host 仍在 DOM')

    const revealTimer = timers.find((t) => !t.cleared && t.delay === 280)
    assert.ok(revealTimer, '应排程 240+40ms 溶出销毁定时器')
    revealTimer.fn()
    assert.equal(host.connected, false, '溶出完毕后移除 host')
    assert.equal(dragBand.connected, false, '溶出完毕后移除 dragBand')
    assert.equal(startLoginCount, 1, 'startLoginPhase 只能调用一次')
    return { host, dragBand, events, timers, startLoginCount, uegMounted, uegDisposed }
  }

  // 场景 1：正常连播（iframe load 就位）
  const normal = runScenario({ triggerReady: true })
  assert.ok(normal.events.includes('ueg:mount:hostConnected=true:hostOut=false'))
  assert.ok(normal.events.includes('music:fade:220'), '不同曲目连播时应在 220ms 黑屏收尾内淡出 550C 音乐')

  // 场景 2：iframe load 卡住时的 1200ms 兜底
  runScenario({ triggerReady: false })

  // 场景 3：设置页预览按钮（force=true）绝不走连播，也不拉起 UEG
  const preview = runScenario({ force: true })
  assert.equal(preview.host.classList.contains('dsh550c-out'), true)
  assert.equal(preview.host.classList.contains('dsh550c-chain'), false)
  assert.equal(preview.uegMounted, false)

  // 场景 4：连播黑屏交接中途按 Shift+Escape 急救旁路，立刻清场且不挂 UEG
  const bypassed = runScenario({ midBypass: true })
  assert.equal(bypassed.host.connected, false)
  assert.equal(bypassed.uegMounted, false)
  assert.ok(bypassed.events.includes('firstFrame:shift-escape'))
})
