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
