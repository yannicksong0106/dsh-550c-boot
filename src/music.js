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
