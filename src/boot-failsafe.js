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
