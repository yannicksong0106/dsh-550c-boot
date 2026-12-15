/**
 * IndexedDB 曲库存储 + 旧 localStorage 迁移 + 异步播控竞态回归单测。
 *
 * 零依赖、纯内存假 IndexedDB，覆盖：
 *   1. CRUD 与 IndexedDB 不可用时的安全降级
 *   2. 一次性幂等迁移（成功清旧键置标记；任意失败保留旧键且不置标记）
 *   3. 孤儿对账（只报告不删除）
 *   4. startBootMusic + scheduleBootFade 异步读盘后准确补挂淡出定时器
 *   5. 秒按 Esc / fadeOutBootMusic / liveOverlay.finished / 试听抢播时绝不漏音
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const STORE_SRC = readFileSync(resolve(root, 'src/music-store.js'), 'utf8')
const MUSIC_SRC = readFileSync(resolve(root, 'src/music.js'), 'utf8')

/** 极简内存 IndexedDB 实现：支持 open / onupgradeneeded / put / get / delete / getAllKeys。 */
function createFakeIndexedDb({ failPutIds = new Set(), failOpen = false } = {}) {
  const stores = new Map()
  return {
    stores,
    open(name, version) {
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null }
      queueMicrotask(() => {
        if (failOpen) {
          req.error = new Error('open-failed')
          if (typeof req.onerror === 'function') req.onerror()
          return
        }
        let table = stores.get(name)
        const needsUpgrade = table === undefined
        if (needsUpgrade) table = new Map()
        const db = {
          version,
          objectStoreNames: { contains: (s) => table.has(s) },
          createObjectStore: (s) => {
            if (!table.has(s)) table.set(s, new Map())
          },
          close() {},
          transaction(storeName) {
            const tx = { oncomplete: null, onerror: null, onabort: null, error: null, abort() { if (tx.onabort) tx.onabort() } }
            const bucket = table.get(storeName)
            const wrap = (fn) => {
              const r = { result: undefined, error: null, onsuccess: null, onerror: null }
              queueMicrotask(() => {
                try {
                  r.result = fn()
                  if (typeof r.onsuccess === 'function') r.onsuccess()
                  if (typeof tx.oncomplete === 'function') tx.oncomplete()
                } catch (err) {
                  r.error = err
                  tx.error = err
                  if (typeof r.onerror === 'function') r.onerror()
                  if (typeof tx.onerror === 'function') tx.onerror()
                }
              })
              return r
            }
            tx.objectStore = () => ({
              put(val, key) {
                return wrap(() => {
                  if (failPutIds.has(key)) throw new Error('quota-exceeded')
                  bucket.set(String(key), val)
                  return key
                })
              },
              get(key) {
                return wrap(() => bucket.get(String(key)))
              },
              delete(key) {
                return wrap(() => {
                  bucket.delete(String(key))
                  return undefined
                })
              },
              getAllKeys() {
                return wrap(() => Array.from(bucket.keys()))
              },
            })
            return tx
          },
        }
        req.result = db
        if (needsUpgrade) {
          stores.set(name, table)
          if (typeof req.onupgradeneeded === 'function') req.onupgradeneeded()
        }
        if (typeof req.onsuccess === 'function') req.onsuccess()
      })
      return req
    },
  }
}

function createFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
  }
}

function loadStoreEnv(opts = {}) {
  const storage = createFakeStorage(opts.storage)
  const idb = opts.noIndexedDb ? undefined : createFakeIndexedDb(opts.idb)
  const win = { localStorage: storage, indexedDB: idb }
  const ctx = createContext({
    window: win,
    console: { error() {}, info() {}, warn() {}, debug() {} },
    Blob,
    Uint8Array,
    Promise,
  })
  runInContext(
    STORE_SRC +
      `\nglobalThis.__s = { putBgmBlob, getBgmBlob, deleteBgmBlob, listBgmBlobIds, migrateLegacyBgmLibrary, findOrphanBgmBlobs, BGM_LEGACY_DATA_KEY, BGM_MIGRATED_KEY }`,
    ctx,
  )
  return { api: ctx.__s, storage, idb }
}

test('IndexedDB CRUD persists, reads, lists and deletes Blobs', async () => {
  const { api } = loadStoreEnv()
  const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/wav' })
  assert.equal(await api.putBgmBlob('t1', blob), true)
  const got = await api.getBgmBlob('t1')
  assert.ok(got instanceof Blob)
  assert.equal(got.size, 4)
  assert.deepEqual(await api.listBgmBlobIds(), ['t1'])
  assert.equal(await api.deleteBgmBlob('t1'), true)
  assert.equal(await api.getBgmBlob('t1'), null)
  assert.deepEqual(await api.listBgmBlobIds(), [])
})

test('missing or failing IndexedDB degrades gracefully without throwing', async () => {
  const noIdb = loadStoreEnv({ noIndexedDb: true })
  assert.equal(await noIdb.api.putBgmBlob('t1', new Blob(['a'])), false)
  assert.equal(await noIdb.api.getBgmBlob('t1'), null)
  assert.deepEqual(Array.from(await noIdb.api.listBgmBlobIds()), [])

  const failOpen = loadStoreEnv({ idb: { failOpen: true } })
  assert.equal(await failOpen.api.getBgmBlob('t1'), null)
})

test('legacy localStorage migration is idempotent and clears legacy keys only on success', async () => {
  const rawA = Buffer.from('RIFF....WAVE').toString('base64')
  const rawB = Buffer.from('ID3-mp3-data').toString('base64')
  const { api, storage } = loadStoreEnv({
    storage: {
      'dsh-550c-boot:bgm:data:a': rawA,
      'dsh-550c-boot:bgm:data:b': rawB,
    },
  })
  const toBytes = (b64) => new Uint8Array(Buffer.from(b64, 'base64'))
  const toBlob = (bytes) => new Blob([bytes], { type: 'audio/mpeg' })

  const first = await api.migrateLegacyBgmLibrary(['a', 'b'], toBytes, toBlob)
  assert.deepEqual({ moved: first.moved, failed: first.failed }, { moved: 2, failed: 0 })
  assert.equal(storage.getItem('dsh-550c-boot:bgm:migrated'), '1')
  assert.equal(storage.getItem('dsh-550c-boot:bgm:data:a'), null)
  assert.equal(storage.getItem('dsh-550c-boot:bgm:data:b'), null)
  assert.ok((await api.getBgmBlob('a')) instanceof Blob)
  assert.ok((await api.getBgmBlob('b')) instanceof Blob)

  // Second invocation must be a no-op
  const second = await api.migrateLegacyBgmLibrary(['a', 'b'], toBytes, toBlob)
  assert.deepEqual({ moved: second.moved, failed: second.failed }, { moved: 0, failed: 0 })
})

test('failed legacy migration keeps original localStorage key and omits migrated flag', async () => {
  const { api, storage } = loadStoreEnv({
    storage: {
      'dsh-550c-boot:bgm:data:ok1': Buffer.from('ok').toString('base64'),
      'dsh-550c-boot:bgm:data:bad1': Buffer.from('bad').toString('base64'),
    },
    idb: { failPutIds: new Set(['bad1']) },
  })
  const toBytes = (b64) => new Uint8Array(Buffer.from(b64, 'base64'))
  const toBlob = (bytes) => new Blob([bytes])

  const res = await api.migrateLegacyBgmLibrary(['ok1', 'bad1'], toBytes, toBlob)
  assert.deepEqual({ moved: res.moved, failed: res.failed }, { moved: 1, failed: 1 })
  assert.equal(storage.getItem('dsh-550c-boot:bgm:migrated'), null)
  assert.equal(storage.getItem('dsh-550c-boot:bgm:data:ok1'), null)
  assert.notEqual(storage.getItem('dsh-550c-boot:bgm:data:bad1'), null)
})

test('findOrphanBgmBlobs reports unindexed blobs without deleting them', async () => {
  const { api } = loadStoreEnv()
  await api.putBgmBlob('keep', new Blob(['k']))
  await api.putBgmBlob('orphan-1', new Blob(['o']))
  const orphans = Array.from(await api.findOrphanBgmBlobs(['keep']))
  assert.deepEqual(orphans, ['orphan-1'])
  // Must NOT delete orphans automatically
  assert.ok((await api.getBgmBlob('orphan-1')) instanceof Blob)
})

/** Harness for src/music.js async race verification (deferred IndexedDB reads). */
function loadMusicRaceEnv() {
  const storage = createFakeStorage({
    'dsh-550c-boot:bgm:enabled': '1',
    'dsh-550c-boot:bgm:current': 't1',
    'dsh-550c-boot:bgm:index': JSON.stringify([
      { id: 't1', name: 'Track 1', mime: 'audio/mpeg', bytes: 1024, duration: 22 },
      { id: 't2', name: 'Track 2', mime: 'audio/mpeg', bytes: 1024, duration: 22 },
    ]),
  })
  const timers = []
  const played = []
  let now = 1000
  const pendingReads = []
  const win = {
    localStorage: storage,
    setTimeout: (fn, delay) => {
      const id = timers.length + 1
      timers.push({ id, fn, delay, cleared: false })
      return id
    },
    clearTimeout: (id) => {
      const entry = timers.find((t) => t.id === id)
      if (entry) entry.cleared = true
    },
  }
  class FakeAudio {
    constructor(src = '') {
      this.src = src
      this.volume = 1
      this.loop = false
      this.paused = true
      this.ended = false
      this.events = {}
    }
    addEventListener(name, fn) { this.events[name] = fn }
    play() { this.paused = false; played.push(this); return Promise.resolve() }
    pause() { this.paused = true }
    removeAttribute() {}
    load() {}
  }
  const ctx = createContext({
    window: win,
    document: {
      getElementById: () => null,
      createElement: (tag) => (tag === 'audio' ? new FakeAudio() : {}),
      head: { appendChild() {} },
    },
    React: {},
    performance: { now: () => now },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    Audio: FakeAudio,
    console: { error() {}, info() {}, warn() {}, debug() {} },
    Blob,
    Uint8Array,
    Promise,
    Number,
    Math,
    Date,
    pluginTornDown: false,
    liveOverlay: { finished: false },
    liveLogin: { dispose() {} },
    readLoginScreen: () => 'off',
    readLoginChain: () => 'off',
  })
  runInContext(
    STORE_SRC +
      '\n' +
      MUSIC_SRC +
      `
      readBgmBlob = (id) => new Promise((resolve) => {
        __pendingReads.push({ id, resolve })
      })
      globalThis.__m = {
        startBootMusic,
        scheduleBootFade,
        fadeOutBootMusic,
        startUegMusic,
        duckUegMusic,
        pauseUegMusicForHidden,
        fadeOutUegMusic,
        canHandoffBootToUegMusic,
        handoffBootMusicToUeg,
        writeUegBgmEnabled,
        writeUegBgmCurrent,
        writeUegBgmVolume,
        writeUegBgmDuck,
        writeChainBgmEnabled,
        writeChainBgmCurrent,
        writeChainBgmVolume,
        writeChainBgmFade,
        writeChainBgmDuck,
        writeBgmEnabled,
        previewBgm,
        stopBgm,
        stopBgmImmediate,
        setOverlay: (o) => { liveOverlay = o },
        setLoginRecord: (r) => { liveLogin = r },
        setTornDown: (v) => { pluginTornDown = v },
        setLogin: (screen, chain) => { readLoginScreen = () => screen; readLoginChain = () => chain },
        getBootFadeTimer: () => bootFadeTimer,
        getPlayer: () => bgmPlayer,
      }
      `,
    Object.assign(ctx, { __pendingReads: pendingReads }),
  )
  return {
    api: ctx.__m,
    played,
    timers,
    pendingReads,
    advanceNow: (ms) => { now += ms },
  }
}

test('async startBootMusic + synchronous scheduleBootFade schedules remaining fade once Blob resolves', async () => {
  const { api, played, timers, pendingReads, advanceNow } = loadMusicRaceEnv()
  api.startBootMusic()
  api.scheduleBootFade(4000)
  assert.equal(played.length, 0)
  assert.equal(pendingReads.length, 1)

  // Simulate IndexedDB resolving 120ms later
  advanceNow(120)
  pendingReads[0].resolve(new Blob(['abc'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))

  assert.equal(played.length, 1, 'boot audio should start once Blob arrives')
  const activeFadeTimers = timers.filter((t) => !t.cleared)
  assert.equal(activeFadeTimers.length, 1, 'pending boot fade timer must be armed after async play starts')
  // 4000 - 120 elapsed + 2500 tail - 1500 default fade = 4880ms
  assert.equal(activeFadeTimers[0].delay, 4880)
})

test('fadeOutBootMusic or finished overlay before IndexedDB resolves prevents leaked audio', async () => {
  const env1 = loadMusicRaceEnv()
  env1.api.startBootMusic()
  env1.api.scheduleBootFade(4000)
  // User hits Esc immediately while IndexedDB is still reading
  env1.api.fadeOutBootMusic(620)
  env1.pendingReads[0].resolve(new Blob(['abc'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  assert.equal(env1.played.length, 0, 'audio must NOT play after fadeOutBootMusic invalidated the epoch')

  const env2 = loadMusicRaceEnv()
  env2.api.startBootMusic()
  env2.api.setOverlay({ finished: true })
  env2.pendingReads[0].resolve(new Blob(['abc'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  assert.equal(env2.played.length, 0, 'audio must NOT play once liveOverlay.finished is true')
})

test('previewBgm superseded by stopBgm or another preview never plays stale track', async () => {
  const { api, played, pendingReads } = loadMusicRaceEnv()
  const p1 = api.previewBgm({ id: 't1', name: 'Track 1', mime: 'audio/mpeg' })
  api.stopBgm()
  pendingReads[0].resolve(new Blob(['stale'], { type: 'audio/mpeg' }))
  assert.equal(await p1, false)
  assert.equal(played.length, 0)

  const pA = api.previewBgm({ id: 't1', name: 'Track 1', mime: 'audio/mpeg' })
  const pB = api.previewBgm({ id: 't2', name: 'Track 2', mime: 'audio/mpeg' })
  pendingReads[1].resolve(new Blob(['old'], { type: 'audio/mpeg' }))
  pendingReads[2].resolve(new Blob(['new'], { type: 'audio/mpeg' }))
  assert.equal(await pA, false)
  assert.equal(await pB, true)
  assert.equal(played.length, 1)
})

test('BGM yields to UEG standalone, but plays when 550C-to-UEG chain is enabled', async () => {
  const envOff = loadMusicRaceEnv()
  envOff.api.setLogin('ueg', 'off')
  envOff.api.startBootMusic()
  assert.equal(envOff.pendingReads.length, 0, 'UEG standalone suppresses boot BGM')

  const envChain = loadMusicRaceEnv()
  envChain.api.setLogin('ueg', 'on')
  envChain.api.startBootMusic()
  assert.equal(envChain.pendingReads.length, 1, '550C -> UEG chain allows boot BGM during splash')
})

test('UEG BGM ducks smoothly during voice-over and restores after voice ends', async () => {
  const { api, played, pendingReads, timers } = loadMusicRaceEnv()
  api.writeUegBgmEnabled(true)
  api.writeUegBgmCurrent('t2')
  api.writeUegBgmVolume(0.6)
  api.writeUegBgmDuck('on')

  api.startUegMusic()
  assert.equal(pendingReads.length, 1)
  assert.equal(pendingReads[0].id, 't2')
  pendingReads[0].resolve(new Blob(['ueg-track'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))

  assert.equal(played.length, 1)
  assert.equal(api.getPlayer().kind, 'ueg')
  assert.equal(api.getPlayer().ducked, false)

  api.duckUegMusic(true)
  assert.equal(api.getPlayer().ducked, true, 'voice-start must duck UEG BGM')

  api.duckUegMusic(false)
  // Release timer fires after 120ms debounce
  const release = timers.find((t) => !t.cleared && t.delay === 120)
  assert.ok(release, 'voice-end schedules 120ms debounced duck release')
  release.fn()
  assert.equal(api.getPlayer().ducked, false, 'ducking releases cleanly after voice ends')
})

test('UEG BGM skips cleanly when fadeOutUegMusic runs before IndexedDB resolves', async () => {
  const { api, played, pendingReads } = loadMusicRaceEnv()
  api.writeUegBgmEnabled(true)
  api.startUegMusic()
  api.fadeOutUegMusic(380)
  pendingReads[0].resolve(new Blob(['late'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  assert.equal(played.length, 0, 'skipped UEG must never leak late IndexedDB audio')
})

test('550C -> UEG chain seamlessly hands off same track without restarting, and cleanly switches different track', async () => {
  // Case A: Same track ('t1') -> seamless handoff, single Audio instance
  const same = loadMusicRaceEnv()
  same.api.setLogin('ueg', 'on')
  same.api.writeUegBgmEnabled(true)
  same.api.writeUegBgmCurrent('t1')
  same.api.startBootMusic()
  same.pendingReads[0].resolve(new Blob(['shared'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  assert.equal(same.played.length, 1)
  assert.equal(same.api.canHandoffBootToUegMusic(), true)

  same.api.handoffBootMusicToUeg()
  same.api.startUegMusic()
  assert.equal(same.pendingReads.length, 1, 'same-track handoff must NOT re-read IndexedDB')
  assert.equal(same.played.length, 1, 'same-track handoff must NOT restart or double-play Audio')
  assert.equal(same.api.getPlayer().kind, 'ueg')

  // Case B: Different track ('t1' -> 't2') -> old fading boot track is hard-stopped before new track starts
  const diff = loadMusicRaceEnv()
  diff.api.setLogin('ueg', 'on')
  diff.api.writeUegBgmEnabled(true)
  diff.api.writeUegBgmCurrent('t2')
  diff.api.startBootMusic()
  diff.pendingReads[0].resolve(new Blob(['boot'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  const bootAudio = diff.played[0]
  assert.equal(diff.api.canHandoffBootToUegMusic(), false)

  diff.api.fadeOutBootMusic(620)
  diff.api.startUegMusic()
  diff.pendingReads[1].resolve(new Blob(['ueg'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  assert.equal(bootAudio.paused, true, 'old fading boot audio must be stopped to prevent overlap')
  assert.equal(diff.played.length, 2)
  assert.equal(diff.api.getPlayer().kind, 'ueg')
  assert.equal(diff.api.getPlayer().trackId, 't2')
})

test('UEG BGM pauses when hidden and resumes cleanly when visible again', async () => {
  const { api, played, pendingReads } = loadMusicRaceEnv()
  api.writeUegBgmEnabled(true)
  api.startUegMusic()
  pendingReads[0].resolve(new Blob(['ueg'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  const audio = played[0]
  assert.equal(audio.paused, false)
  api.pauseUegMusicForHidden(true)
  assert.equal(audio.paused, true)
  api.pauseUegMusicForHidden(false)
  assert.equal(audio.paused, false)
})

test('Chain BGM spans 550C -> UEG uninterrupted, skips 550C fade, ducks on UEG voice, and does not hijack preview', async () => {
  const { api, played, pendingReads, timers } = loadMusicRaceEnv()
  api.setLogin('ueg', 'on')
  // Turn OFF standalone 550C & UEG BGMs; enable ONLY dedicated Chain BGM on t2
  api.writeBgmEnabled(false)
  api.writeUegBgmEnabled(false)
  api.writeChainBgmEnabled(true)
  api.writeChainBgmCurrent('t2')
  api.writeChainBgmVolume(0.55)
  api.writeChainBgmFade(1800)
  api.writeChainBgmDuck('on')

  // 1. Real chain boot starts Chain BGM with kind='chain'
  api.startBootMusic(false)
  assert.equal(pendingReads.length, 1)
  assert.equal(pendingReads[0].id, 't2')
  // scheduleBootFade during pending Chain BGM must be a no-op
  api.scheduleBootFade(4000)
  assert.equal(api.getBootFadeTimer(), null)

  pendingReads[0].resolve(new Blob(['chain-ost'], { type: 'audio/mpeg' }))
  await new Promise((r) => setImmediate(r))
  assert.equal(played.length, 1)
  assert.equal(api.getPlayer().kind, 'chain')
  assert.equal(api.getPlayer().trackId, 't2')

  // scheduleBootFade after Chain BGM started is still a no-op
  api.scheduleBootFade(4000)
  assert.equal(api.getBootFadeTimer(), null)

  // 2. Handoff from 550C to UEG keeps the EXACT same Audio instance without re-reading IDB
  assert.equal(api.canHandoffBootToUegMusic(), true)
  api.handoffBootMusicToUeg()
  api.startUegMusic()
  assert.equal(pendingReads.length, 1, 'chain handoff must not re-read IndexedDB')
  assert.equal(played.length, 1, 'chain handoff must not restart Audio')
  assert.equal(api.getPlayer().kind, 'chain')

  // 3. UEG voice ducking + visibility pause work seamlessly on kind='chain'
  api.duckUegMusic(true)
  assert.equal(api.getPlayer().ducked, true)
  api.duckUegMusic(false)
  const release = timers.find((t) => !t.cleared && t.delay === 120)
  assert.ok(release)
  release.fn()
  assert.equal(api.getPlayer().ducked, false)

  api.pauseUegMusicForHidden(true)
  assert.equal(played[0].paused, true)
  api.pauseUegMusicForHidden(false)
  assert.equal(played[0].paused, false)

  // 4. UEG end fades out the Chain BGM
  api.fadeOutUegMusic()
  assert.equal(api.getPlayer().fading, true)

  // 5. Settings preview (isPreview=true) must NOT trigger Chain BGM
  const prevEnv = loadMusicRaceEnv()
  prevEnv.api.setLogin('ueg', 'on')
  prevEnv.api.writeBgmEnabled(true)
  prevEnv.api.writeChainBgmEnabled(true)
  prevEnv.api.writeChainBgmCurrent('t2')
  prevEnv.api.startBootMusic(true)
  assert.equal(prevEnv.pendingReads.length, 1)
  assert.equal(prevEnv.pendingReads[0].id, 't1', '550C preview must play 550C track, not Chain track')
})
